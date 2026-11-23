import fs from "node:fs";
import { applicationDefault, cert, getApp, getApps, initializeApp } from "firebase-admin/app";
import { getAuth } from "firebase-admin/auth";
import { getFirestore } from "firebase-admin/firestore";

export const DEFAULT_FIREBASE_PROJECT_ID = "ibra-production-web";

/**
 * Resolves Firebase Admin SDK credentials WITHOUT requiring FIREBASE_SERVICE_ACCOUNT_JSON.
 * Priority:
 *   1. Firebase Emulator (FIRESTORE_EMULATOR_HOST / FIREBASE_AUTH_EMULATOR_HOST)
 *   2. Optional FIREBASE_SERVICE_ACCOUNT_JSON (only if explicitly provided)
 *   3. Google Application Default Credentials (ADC) — works with:
 *      - gcloud auth application-default login [--impersonate-service-account=...]
 *      - Workload Identity Federation (GOOGLE_APPLICATION_CREDENTIALS OIDC external_account)
 *      - Cloud Run / Cloud Functions attached Service Account in ibra-production-web
 */
export function resolveTargetProjectId() {
  return (
    String(
      process.env.FIREBASE_PROJECT_ID ||
        process.env.GOOGLE_CLOUD_PROJECT ||
        process.env.GCLOUD_PROJECT ||
        DEFAULT_FIREBASE_PROJECT_ID
    ).trim() || DEFAULT_FIREBASE_PROJECT_ID
  );
}

export function initFirebaseAdmin() {
  const projectId = resolveTargetProjectId();
  const isEmulator = Boolean(
    process.env.FIRESTORE_EMULATOR_HOST || process.env.FIREBASE_AUTH_EMULATOR_HOST
  );
  const rawServiceAccount = String(process.env.FIREBASE_SERVICE_ACCOUNT_JSON || "").trim();

  let mode = "adc";
  let credentialSourceDetail = "Google Application Default Credentials (ADC)";

  if (getApps().length > 0) {
    const existingApp = getApp();
    if (isEmulator) {
      mode = "emulator";
      credentialSourceDetail = `Firebase Emulator (${process.env.FIRESTORE_EMULATOR_HOST || process.env.FIREBASE_AUTH_EMULATOR_HOST})`;
    } else if (rawServiceAccount) {
      mode = "service_account_json";
      credentialSourceDetail = "Explicit FIREBASE_SERVICE_ACCOUNT_JSON";
    }
    return { app: existingApp, projectId, mode, credentialSourceDetail };
  }

  if (isEmulator) {
    mode = "emulator";
    credentialSourceDetail = `Firebase Emulator (${process.env.FIRESTORE_EMULATOR_HOST || process.env.FIREBASE_AUTH_EMULATOR_HOST})`;
    const app = initializeApp({ projectId });
    return { app, projectId, mode, credentialSourceDetail };
  }

  if (rawServiceAccount) {
    let parsed;
    try {
      parsed = JSON.parse(rawServiceAccount);
    } catch {
      throw new Error("FIREBASE_SERVICE_ACCOUNT_JSON is set but is not valid JSON.");
    }
    mode = "service_account_json";
    credentialSourceDetail = "Explicit FIREBASE_SERVICE_ACCOUNT_JSON";
    const app = initializeApp({
      credential: cert(parsed),
      projectId,
    });
    return { app, projectId, mode, credentialSourceDetail };
  }

  if (process.env.GOOGLE_APPLICATION_CREDENTIALS) {
    const credPath = process.env.GOOGLE_APPLICATION_CREDENTIALS;
    if (fs.existsSync(credPath)) {
      credentialSourceDetail = `GOOGLE_APPLICATION_CREDENTIALS (${credPath})`;
    } else {
      credentialSourceDetail = `GOOGLE_APPLICATION_CREDENTIALS (missing file: ${credPath})`;
    }
  } else if (process.env.K_SERVICE) {
    credentialSourceDetail = `Cloud Run ADC (${process.env.K_SERVICE})`;
  }

  const app = initializeApp({
    credential: applicationDefault(),
    projectId,
  });

  return { app, projectId, mode, credentialSourceDetail };
}

/**
 * Performs a real, read-only authentication & authorization probe against the target Firebase project.
 * Never claims success merely because initializeApp() did not throw.
 */
export async function verifyFirebaseAdminConnection({
  ownerEmail = String(process.env.ADMIN_OWNER_EMAIL || "admin@ibraprod.online").trim().toLowerCase(),
} = {}) {
  const result = {
    ok: false,
    mode: "uninitialized",
    projectId: resolveTargetProjectId(),
    credentialSourceDetail: "",
    adcTokenObtained: false,
    adcTokenError: null,
    authVerified: false,
    authError: null,
    firestoreVerified: false,
    firestoreError: null,
    ownerUid: null,
    ownerCustomClaims: null,
    runtimeHostProjectId: null,
  };

  try {
    const ctx = initFirebaseAdmin();
    result.mode = ctx.mode;
    result.projectId = ctx.projectId;
    result.credentialSourceDetail = ctx.credentialSourceDetail;

    // Detect Cloud Run / GCE metadata project if running in GCP (read-only metadata header)
    if (ctx.mode === "adc") {
      try {
        const controller = new AbortController();
        const timer = setTimeout(() => controller.abort(), 1200);
        const res = await fetch(
          "http://metadata.google.internal/computeMetadata/v1/project/project-id",
          {
            headers: { "Metadata-Flavor": "Google" },
            signal: controller.signal,
          }
        );
        clearTimeout(timer);
        if (res.ok) {
          result.runtimeHostProjectId = (await res.text()).trim();
        }
      } catch {
        // Not running on GCE/Cloud Run metadata server
      }
    }

    // 1) Test token acquisition from ADC / Service Account credential
    if (ctx.mode !== "emulator") {
      try {
        const cred = ctx.app.options.credential;
        const token = cred ? await cred.getAccessToken() : null;
        if (token?.access_token) {
          result.adcTokenObtained = true;
        } else {
          result.adcTokenError = "Credential returned an empty access token.";
        }
      } catch (err) {
        result.adcTokenError = err?.message || String(err);
      }
    }

    // 2) Test real Firebase Auth read against target project
    try {
      const user = await getAuth(ctx.app).getUserByEmail(ownerEmail);
      result.authVerified = true;
      result.ownerUid = user.uid;
      result.ownerCustomClaims = user.customClaims || {};
    } catch (err) {
      result.authError = `${err?.code ? err.code + ": " : ""}${err?.message || String(err)}`;
    }

    // 3) Test real Firestore read against target project
    try {
      await getFirestore(ctx.app).collection("bookings").limit(1).get();
      result.firestoreVerified = true;
    } catch (err) {
      result.firestoreError = `${err?.code ? err.code + ": " : ""}${err?.message || String(err)}`;
    }

    result.ok = result.authVerified && result.firestoreVerified;
    return result;
  } catch (err) {
    result.adcTokenError = result.adcTokenError || err?.message || String(err);
    return result;
  }
}
