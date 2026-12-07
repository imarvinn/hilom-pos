import { initializeApp, getApps, cert } from "firebase-admin/app";
import { getFirestore } from "firebase-admin/firestore";
import { getAuth } from "firebase-admin/auth";

function initAdmin() {
    if (getApps().length) return getApps()[0];
    const rawKey = process.env.FIREBASE_SERVICE_ACCOUNT_KEY;
    if (!rawKey) return null;
    const serviceAccount = typeof rawKey === "string" ? JSON.parse(rawKey) : rawKey;
    return initializeApp({ credential: cert(serviceAccount) });
}

export default async function handler(req, res) {
    if (req.method !== "POST") {
        return res.status(405).json({ valid: false, error: "Method not allowed." });
    }

    try {
        const authHeader = req.headers.authorization || "";
        if (!authHeader.startsWith("Bearer ")) {
            return res.status(401).json({ valid: false, error: "Missing auth token." });
        }
        const idToken = authHeader.slice(7).trim();

        const body = typeof req.body === "string" ? JSON.parse(req.body) : (req.body || {});
        const pin = String(body.pin || "").trim();

        if (!/^\d{4}$/.test(pin)) {
            return res.status(400).json({ valid: false, error: "PIN must be 4 digits." });
        }

        const adminApp = initAdmin();
        let storedMasterPin = "";
        let storedAdminPin = "";

        if (adminApp) {
            await getAuth(adminApp).verifyIdToken(idToken);
            const snap = await getFirestore(adminApp).collection("settings").doc("security").get();
            if (!snap.exists) {
                return res.status(400).json({ valid: false, error: "No settings/security document found." });
            }
            const data = snap.data() || {};
            storedMasterPin = String(data.masterPin || "").trim();
            storedAdminPin = String(data.adminPin || "").trim();
        } else {
            const projectId = process.env.FIREBASE_PROJECT_ID || process.env.NEXT_PUBLIC_FIREBASE_PROJECT_ID;
            if (!projectId) {
                return res.status(500).json({ valid: false, error: "Firebase project ID not configured." });
            }
            const url = `https://firestore.googleapis.com/v1/projects/${projectId}/databases/(default)/documents/settings/security`;
            const fsRes = await fetch(url, {
                headers: { Authorization: `Bearer ${idToken}` }
            });
            if (!fsRes.ok) {
                return res.status(401).json({ valid: false, error: "Unable to read security PINs from Firebase." });
            }
            const fsDoc = await fsRes.json();
            const fields = fsDoc?.fields || {};
            storedMasterPin = String(fields?.masterPin?.stringValue || "").trim();
            storedAdminPin = String(fields?.adminPin?.stringValue || "").trim();
        }

        if (!storedMasterPin && !storedAdminPin) {
            return res.status(400).json({ valid: false, error: "No PINs set in Firebase settings/security." });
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
    } catch (err) {
        console.error("Error in /api/verify-pin:", err);
        return res.status(401).json({ valid: false, error: err.message || "Unauthorized." });
    }
}