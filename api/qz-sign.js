const crypto = require("crypto");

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
        const privateKey = rawKey.replace(/\\n/g, "\n");
        const signer = crypto.createSign("RSA-SHA512");
        signer.update(toSign);
        signer.end();
        const signature = signer.sign(privateKey, "base64");

        res.setHeader("Content-Type", "text/plain");
        return res.status(200).send(signature);
    } catch (err) {
        console.error("QZ signing error:", err);
        return res.status(500).send("Signing failed");
    }
};