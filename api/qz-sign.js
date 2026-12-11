const crypto = require("crypto");

function normalizePemKey(raw) {
    let key = String(raw || "").trim();
    if ((key.startsWith('"') && key.endsWith('"')) || (key.startsWith("'") && key.endsWith("'"))) {
        key = key.slice(1, -1).trim();
    }
    key = key.replace(/\\n/g, "\n").replace(/\r\n/g, "\n").replace(/\r/g, "\n");

    const pemMatch = key.match(/(-----BEGIN [A-Z0-9 ]+-----)([\s\S]+?)(-----END [A-Z0-9 ]+-----)/);
    if (pemMatch) {
        const body = pemMatch[2].replace(/\s+/g, "");
        const wrappedBody = body.match(/.{1,64}/g)?.join("\n") || body;
        return `${pemMatch[1]}\n${wrappedBody}\n${pemMatch[3]}\n`;
    }
    return key;
}

module.exports = async (req, res) => {
    const rawKey = process.env.QZ_PRIVATE_KEY;
    if (!rawKey) return res.status(500).send("QZ_PRIVATE_KEY is not configured");

    let keyObject;
    try {
        const privateKey = normalizePemKey(rawKey);
        if (privateKey.includes("BEGIN CERTIFICATE")) {
            return res.status(500).send("QZ_PRIVATE_KEY contains a certificate instead of private-key.pem");
        }
        keyObject = crypto.createPrivateKey(privateKey);
    } catch (err) {
        return res.status(500).send(`Invalid QZ_PRIVATE_KEY: ${err.code || err.message}`);
    }

    // Diagnostic mode: visit /api/qz-sign?check=1 to verify key vs live certificate
    if (req.query?.check === "1") {
        try {
            const certUrl = `https://${req.headers.host}/digital-certificate.txt?t=${Date.now()}`;
            const certRes = await fetch(certUrl, { cache: "no-store" });
            if (!certRes.ok) {
                return res.status(200).json({ certFound: false, certStatus: certRes.status, certUrl });
            }
            const liveCert = (await certRes.text()).trim();
            const derivedPub = crypto.createPublicKey(keyObject).export({ type: "spki", format: "pem" });
            const certPub = crypto.createPublicKey(liveCert).export({ type: "spki", format: "pem" });

            const testSigner = crypto.createSign("RSA-SHA512");
            testSigner.update("hilom-test");
            testSigner.end();
            const testSig = testSigner.sign(keyObject, "base64");

            const testVerifier = crypto.createVerify("RSA-SHA512");
            testVerifier.update("hilom-test");
            testVerifier.end();
            const verifyPassed = testVerifier.verify(liveCert, testSig, "base64");

            return res.status(200).json({
                certFound: true,
                keysMatch: derivedPub === certPub,
                verifyPassed
            });
        } catch (err) {
            return res.status(500).json({ error: err.message });
        }
    }

    if (req.method !== "POST" && req.method !== "GET") {
        return res.status(405).send("Method Not Allowed");
    }

    let toSign = "";
    if (req.method === "POST") {
        if (typeof req.body === "string") {
            try {
                const parsed = JSON.parse(req.body);
                toSign = parsed?.request ?? req.body;
            } catch {
                toSign = req.body;
            }
        } else {
            toSign = req.body?.request || "";
        }
    } else {
        toSign = req.query?.request || "";
    }

    if (!toSign) return res.status(400).send("Missing data to sign");

    try {
        const signer = crypto.createSign("RSA-SHA512");
        signer.update(String(toSign));
        signer.end();
        const signature = signer.sign(keyObject, "base64");

        res.setHeader("Content-Type", "text/plain");
        return res.status(200).send(signature);
    } catch (err) {
        return res.status(500).send(`Signing failed: ${err.code || err.message}`);
    }
};