import { initializeApp, getApps, cert } from "firebase-admin/app";
import { getFirestore } from "firebase-admin/firestore";
import { getAuth } from "firebase-admin/auth";

function getAdminApp() {
    if (getApps().length) return getApps()[0];
    const raw = process.env.FIREBASE_SERVICE_ACCOUNT_KEY;
    if (!raw) return null;
    const parsed = typeof raw === "string" ? JSON.parse(raw) : raw;
    return initializeApp({ credential: cert(parsed) });
}

export default async function handler(req, res) {
    if (req.method !== "POST") {
        return res.status(405).json({ valid: false, error: "Method not allowed." });
    }

    const authHeader = req.headers.authorization || "";
    if (!authHeader.startsWith("Bearer ")) {
        return res.status(401).json({ valid: false, error: "Missing auth token." });
    }
    const idToken = authHeader.slice(7).trim();

    let body = {};
    try {
        body = typeof req.body === "string" ? JSON.parse(req.body) : (req.body || {});
    } catch {
        return res.status(400).json({ valid: false, error: "Invalid JSON request body." });
    }

    const pin = String(body.pin || "").trim();
    if (!/^\d{4}$/.test(pin)) {
        return res.status(400).json({ valid: false, error: "PIN must be 4 digits." });
    }

    let storedMasterPin = "";
    let storedAdminPin = "";

    try {
        const adminApp = getAdminApp();
        if (adminApp) {
            await getAuth(adminApp).verifyIdToken(idToken);
            const snap = await getFirestore(adminApp).collection("settings").doc("security").get();
            if (!snap.exists) {
                return res.status(404).json({ valid: false, error: "Document settings/security does not exist." });
            }
            const data = snap.data() || {};
            storedMasterPin = String(data.masterPin || "").trim();
            storedAdminPin = String(data.adminPin || "").trim();
        } else {
            const projectId =
                process.env.FIREBASE_PROJECT_ID ||
                process.env.NEXT_PUBLIC_FIREBASE_PROJECT_ID ||
                "dbr-pos";
            const url = `https://firestore.googleapis.com/v1/projects/${projectId}/databases/(default)/documents/settings/security`;
            const fsRes = await fetch(url, {
                headers: { Authorization: `Bearer ${idToken}` }
            });
            const fsData = await fsRes.json().catch(() => ({}));
            if (!fsRes.ok) {
                return res.status(fsRes.status === 403 ? 403 : 401).json({
                    valid: false,
                    error: fsData?.error?.message || "Firestore denied reading settings/security."
                });
            }
            const fields = fsData?.fields || {};
            storedMasterPin = String(fields?.masterPin?.stringValue || "").trim();
            storedAdminPin = String(fields?.adminPin?.stringValue || "").trim();
        }
    } catch (err) {
        console.error("verify-pin server error:", err);
        return res.status(500).json({
            valid: false,
            error: err?.message || "Server failed while verifying PIN."
        });
    }

    if (!storedMasterPin && !storedAdminPin) {
        return res.status(400).json({ valid: false, error: "No masterPin or adminPin set in settings/security." });
    }

    if (storedMasterPin && pin === storedMasterPin) {
        return res.status(200).json({
            valid: true,
            authorizedBy: "Master Admin",
            role: "Master Admin"
        });
    }

    if (storedAdminPin && pin === storedAdminPin) {
        return res.status(200).json({
            valid: true,
            authorizedBy: "Manager",
            role: "Admin"
        });
    }

    return res.status(401).json({ valid: false, error: "Invalid PIN." });
}