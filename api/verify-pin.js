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

        const contentType = res.headers.get("content-type") || "";
        const data = contentType.includes("application/json") ? await res.json() : null;

        if (!res.ok) {
            return {
                valid: false,
                error: (data && data.error) || `PIN server error (${res.status}).`
            };
        }

        return data || { valid: false, error: "Invalid server response." };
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
        const body = typeof req.body === "string" ? JSON.parse(req.body) : (req.body || {});
        const pin = String(body.pin || "").trim();

        if (!/^\d{4}$/.test(pin)) {
            return res.status(400).json({ valid: false, error: "PIN must be 4 digits." });
        }

        // Replace this check with your actual PIN verification logic / env secret
        const expectedPin = process.env.MANAGER_PIN;
        if (!expectedPin) {
            return res.status(500).json({ valid: false, error: "Server PIN configuration missing." });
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
        console.error("verify-pin error:", err);
        return res.status(500).json({ valid: false, error: "Internal PIN verification error." });
    }
}