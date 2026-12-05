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