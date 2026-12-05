window.verifyManagerPinServer = async function (pin, context = "POS_AUTHORIZATION") {
    const user = (typeof firebase !== "undefined" && firebase.auth) ? firebase.auth().currentUser : null;
    if (!user) return { valid: false, error: "Not signed in." };

    try {
        const idToken = await user.getIdToken();
        const res = await fetch("/api/verify-pin", {
            method: "POST",
            headers: {
                "Content-Type": "application/json",
                "Authorization": `Bearer ${idToken}`
            },
            body: JSON.stringify({ pin: String(pin || "").trim(), context })
        });

        const rawText = await res.text();
        let data = null;
        try {
            data = rawText ? JSON.parse(rawText) : null;
        } catch (_) {
            data = null;
        }

        if (!res.ok) {
            return {
                valid: false,
                error: (data && data.error) || rawText.slice(0, 120) || `PIN server error (${res.status}).`
            };
        }

        if (!data || typeof data !== "object") {
            return { valid: false, error: "Invalid JSON response from PIN server." };
        }

        return data;
    } catch (err) {
        console.error("PIN verification request failed:", err);
        return { valid: false, error: "Unable to reach authorization server." };
    }
};

export default async function handler(req, res) {
    if (req.method !== "POST") {
        return res.status(405).json({ valid: false, error: "Method not allowed." });
    }

    try {
        const authHeader = req.headers.authorization || "";
        if (!authHeader.startsWith("Bearer ")) {
            return res.status(401).json({ valid: false, error: "Missing auth token." });
        }

        const body = typeof req.body === "string" ? JSON.parse(req.body) : (req.body || {});
        const pin = String(body.pin || "").trim();

        if (!/^\d{4}$/.test(pin)) {
            return res.status(400).json({ valid: false, error: "PIN must be 4 digits." });
        }

        const expectedPin = process.env.MANAGER_PIN;
        if (!expectedPin) {
            return res.status(500).json({ valid: false, error: "MANAGER_PIN is not set in Vercel env vars." });
        }

        if (pin !== expectedPin) {
            return res.status(401).json({ valid: false, error: "Invalid Manager PIN." });
        }

        return res.status(200).json({
            valid: true,
            authorizedBy: "Manager",
            role: "Admin"
        });
    } catch (err) {
        console.error("Error in /api/verify-pin:", err);
        return res.status(500).json({ valid: false, error: err.message || "Server error verifying PIN." });
    }
}