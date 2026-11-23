import { getAuth } from "firebase-admin/auth";
import { initFirebaseAdmin } from "./lib/firebase-admin.mjs";

/**
 * Phase 1: Assign and verify Firebase Auth Custom Claims for the Studio Owner.
 * Uses Google ADC (gcloud auth application-default login / WIF / Cloud Run) by default,
 * Firebase Emulator when configured, or optional FIREBASE_SERVICE_ACCOUNT_JSON if provided.
 * Usage:
 *   node scripts/set-admin-claims.mjs
 */

const ownerEmail = String(process.env.ADMIN_OWNER_EMAIL || "admin@ibraprod.online")
  .trim()
  .toLowerCase();

const { app, projectId, mode } = initFirebaseAdmin();
console.log(`Initialized Firebase Admin (${mode}) for project ${projectId}`);

const auth = getAuth(app);

async function main() {
  console.log(`Looking up owner account: ${ownerEmail}`);
  const user = await auth.getUserByEmail(ownerEmail);

  const existingClaims = user.customClaims || {};
  const nextClaims = {
    ...existingClaims,
    admin: true,
    role: "Owner",
    claimsVersion: 1,
  };

  await auth.setCustomUserClaims(user.uid, nextClaims);
  // Revoke refresh tokens so the next sign-in or getIdToken(true) receives fresh claims immediately
  await auth.revokeRefreshTokens(user.uid);

  const verifiedUser = await auth.getUser(user.uid);
  console.log("Verified user UID:", verifiedUser.uid);
  console.log("Verified customClaims:", JSON.stringify(verifiedUser.customClaims));

  if (verifiedUser.customClaims?.admin !== true) {
    throw new Error("Custom claim verification failed: admin !== true");
  }

  console.log("SUCCESS: Admin custom claims assigned and verified.");
}

main().catch((err) => {
  console.error("FAILED to assign admin custom claims:", err?.message || err);
  process.exit(1);
});
