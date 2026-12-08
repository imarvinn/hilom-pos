import { initializeApp, getApps, cert } from "firebase-admin/app";
import { getFirestore } from "firebase-admin/firestore";
import { getAuth } from "firebase-admin/auth";

function getAdminApp() {
  if (getApps().length) return getApps()[0];
  const raw = process.env.FIREBASE_SERVICE_ACCOUNT_KEY;
  if (!raw) {
    throw new Error("FIREBASE_SERVICE_ACCOUNT_KEY is not set on Vercel.");
  }
  const parsed = typeof raw === "string" ? JSON.parse(raw) : raw;
  return initializeApp({ credential: cert(parsed) });
}

export default async function handler(req, res) {
  if (req.method === "OPTIONS") {
    return res.status(200).end();
  }

  if (req.method !== "POST") {
    return res.status(405).json({
      valid: false,
      error: `Method not allowed (received ${req.method}).`
    });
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

  try {
    const adminApp = getAdminApp();
    await getAuth(adminApp).verifyIdToken(idToken);

    const db = getFirestore(adminApp);
    const snap = await db.collection("staff").where("pin", "==", pin).get();

    if (snap.empty) {
      return res.status(401).json({ valid: false, error: "Invalid PIN." });
    }

    const activeDoc = snap.docs.find((doc) => doc.data()?.active !== false);
    if (!activeDoc) {
      return res.status(401).json({ valid: false, error: "Staff account is inactive." });
    }

    const staffData = activeDoc.data() || {};
    const role = String(staffData.role || "Admin").trim();
    const name = String(staffData.name || role).trim();

    return res.status(200).json({
      valid: true,
      staffId: activeDoc.id,
      authorizedBy: name,
      role
    });
  } catch (err) {
    console.error("verify-pin staff lookup error:", err);
    return res.status(500).json({
      valid: false,
      error: err?.message || "Server error while verifying staff PIN."
    });
  }
}