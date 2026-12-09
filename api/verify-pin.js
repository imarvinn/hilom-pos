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

// Map your Firestore staff role values to the canonical POS roles.
// Any role not listed here is denied PIN authorization.
const ALLOWED_ROLE_MAP = {
  "master": "Master Admin",
  "master admin": "Master Admin",
  "owner": "Master Admin",
  "admin": "Admin",
  "manager": "Admin"
};

function resolveAuthorizedRole(rawRole) {
  const key = String(rawRole || "").trim().toLowerCase();
  return ALLOWED_ROLE_MAP[key] || null;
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
    // Query both "pinCode" (current standard) and "pin" (legacy fallback)
    const [pinCodeSnap, legacyPinSnap] = await Promise.all([
      db.collection("staff").where("pinCode", "==", pin).get(),
      db.collection("staff").where("pin", "==", pin).get()
    ]);

    // Merge and deduplicate by document ID
    const staffMap = new Map();
    [...pinCodeSnap.docs, ...legacyPinSnap.docs].forEach((doc) => {
      staffMap.set(doc.id, { id: doc.id, ...doc.data() });
    });

    if (staffMap.size === 0) {
      return res.status(401).json({ valid: false, error: "Invalid PIN." });
    }

    const matchingStaff = Array.from(staffMap.values())
      .filter((member) => member.active !== false);

    if (matchingStaff.length === 0) {
      return res.status(401).json({ valid: false, error: "Staff account is inactive." });
    }

    if (matchingStaff.length > 1) {
      return res.status(409).json({
        valid: false,
        error: "Duplicate PIN detected. Each admin or master must have a unique PIN."
      });
    }

    const staffMember = matchingStaff[0];
    const authorizedRole = resolveAuthorizedRole(staffMember.role);

    if (!authorizedRole) {
      return res.status(403).json({
        valid: false,
        error: "Your assigned role is not authorized to use an admin or master PIN."
      });
    }

    const staffName = String(staffMember.name || authorizedRole).trim();

    return res.status(200).json({
      valid: true,
      staffId: staffMember.id,
      authorizedBy: staffName,
      role: authorizedRole
    });
  } catch (err) {
    console.error("verify-pin error:", err);
    return res.status(500).json({
      valid: false,
      error: err?.message || "Server error while verifying PIN."
    });
  }
}