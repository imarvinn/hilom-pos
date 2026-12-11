const crypto = require("crypto");

function normalizePemKey(raw) {
    let key = String(raw || "").trim();

    // Strip accidental surrounding quotes from env var copy-paste
    if ((key.startsWith('"') && key.endsWith('"')) || (key.startsWith("'") && key.endsWith("'"))) {
        key = key.slice(1, -1).trim();
    }

    // Convert literal "\n" sequences and normalize Windows CRLF
    key = key.replace(/\\n/g, "\n").replace(/\r\n/g, "\n").replace(/\r/g, "\n");

    // Rebuild proper 64-char PEM lines if Vercel flattened newlines into spaces
    const pemMatch = key.match(/(-----BEGIN [A-Z0-9 ]+-----)([\s\S]+?)(-----END [A-Z0-9 ]+-----)/);
    if (pemMatch) {
        const header = pemMatch[1];
        const body = pemMatch[2].replace(/\s+/g, "");
        const footer = pemMatch[3];
        const wrappedBody = body.match(/.{1,64}/g)?.join("\n") || body;
        return `${header}\n${wrappedBody}\n${footer}\n`;
    }

    return key;
}

module.exports = (req, res) => {
    if (req.method !== "POST" && req.method !== "GET") {
        return res.status(405).send("Method Not Allowed");
    }

    const toSign = req.method === "POST"
        ? (typeof req.body === "string" ? req.body : req.body?.request)
        : req.query?.request;

    if (!toSign) {
        return res.status(400).send("Missing data to sign");
    }

    const rawKey = process.env.QZ_PRIVATE_KEY;
    if (!rawKey) {
        return res.status(500).send("QZ_PRIVATE_KEY is not configured");
    }

    try {
        const privateKey = normalizePemKey(rawKey);

        if (privateKey.includes("BEGIN CERTIFICATE")) {
            return res.status(500).send("QZ_PRIVATE_KEY contains a certificate instead of private-key.pem");
        }

        const keyObject = crypto.createPrivateKey(privateKey);
        const signer = crypto.createSign("RSA-SHA512");
        signer.update(String(toSign));
        signer.end();
        const signature = signer.sign(keyObject, "base64");

        res.setHeader("Content-Type", "text/plain");
        return res.status(200).send(signature);
    } catch (err) {
        console.error("QZ signing error:", err);
        return res.status(500).send(`Signing failed: ${err.code || err.message}`);
    }
};