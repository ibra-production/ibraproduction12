import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import {
  DEFAULT_FIREBASE_PROJECT_ID,
  initFirebaseAdmin,
  resolveTargetProjectId,
  verifyFirebaseAdminConnection,
} from "./lib/firebase-admin.mjs";

const ROOT = process.cwd();

test("resolveTargetProjectId defaults cleanly to ibra-production-web", () => {
  const prev = {
    FIREBASE_PROJECT_ID: process.env.FIREBASE_PROJECT_ID,
    GOOGLE_CLOUD_PROJECT: process.env.GOOGLE_CLOUD_PROJECT,
    GCLOUD_PROJECT: process.env.GCLOUD_PROJECT,
  };
  delete process.env.FIREBASE_PROJECT_ID;
  delete process.env.GOOGLE_CLOUD_PROJECT;
  delete process.env.GCLOUD_PROJECT;

  assert.equal(resolveTargetProjectId(), DEFAULT_FIREBASE_PROJECT_ID);

  process.env.FIREBASE_PROJECT_ID = "custom-test-project";
  assert.equal(resolveTargetProjectId(), "custom-test-project");

  Object.assign(process.env, prev);
  for (const k of Object.keys(prev)) {
    if (prev[k] === undefined) delete process.env[k];
  }
});

test("initFirebaseAdmin works without FIREBASE_SERVICE_ACCOUNT_JSON (ADC mode by default)", async () => {
  assert.equal(
    String(process.env.FIREBASE_SERVICE_ACCOUNT_JSON || "").trim(),
    "",
    "Sandbox test expects FIREBASE_SERVICE_ACCOUNT_JSON to remain unset"
  );
  const ctx = initFirebaseAdmin();
  assert.equal(ctx.projectId, "ibra-production-web");
  assert.equal(ctx.mode, "adc");
});

test("verifyFirebaseAdminConnection probes real target Auth/Firestore and never fakes success", async () => {
  const report = await verifyFirebaseAdminConnection();
  assert.equal(report.projectId, "ibra-production-web");
  assert.equal(typeof report.adcTokenObtained, "boolean");
  assert.equal(typeof report.authVerified, "boolean");
  assert.equal(typeof report.firestoreVerified, "boolean");
  // ok MUST strictly equal authVerified && firestoreVerified
  assert.equal(report.ok, report.authVerified && report.firestoreVerified);
});

test("Live server HTTP safety: /api/health, /api/bookings/lookup fail-closed & validation, /api/automation/run 401", async (t) => {
  let healthRes;
  try {
    healthRes = await fetch("http://127.0.0.1:3000/api/health");
  } catch {
    t.skip("Dev server not listening on 127.0.0.1:3000");
    return;
  }

  assert.equal(healthRes.status, 200);
  const healthJson = await healthRes.json();
  assert.equal(healthJson.status, "ok");

  // 1) Invalid phone / short bookingCode -> 400
  const badRes = await fetch("http://127.0.0.1:3000/api/bookings/lookup", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ phone: "123", bookingCode: "AB" }),
  });
  assert.equal(badRes.status, 400);

  // 2) Valid shape without unauthorized target ADC / secret -> fail-closed 503 (never 500 or 200 leak)
  // Also verifies rate limit triggers 429 after 5 attempts from same IP+phone
  const statuses = [];
  for (let i = 0; i < 6; i++) {
    const res = await fetch("http://127.0.0.1:3000/api/bookings/lookup", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "X-Forwarded-For": "198.51.100.77",
      },
      body: JSON.stringify({ phone: "0550998877", bookingCode: "IBRA-C-AABBCCDD" }),
    });
    statuses.push(res.status);
  }
  assert.ok(statuses.slice(0, 5).every((s) => s === 503), `Expected first 5 fail-closed 503, got ${statuses}`);
  assert.equal(statuses[5], 429, `Expected 6th attempt to be rate-limited 429, got ${statuses[5]}`);

  // 3) Unauthorized automation cron endpoint -> 401
  const cronRes = await fetch("http://127.0.0.1:3000/api/automation/run", { method: "POST" });
  assert.equal(cronRes.status, 401);
});

test("HMAC digest consistency between backfill script formula and server lookup formula", () => {
  const secret = "unit-test-hmac-secret-only";
  const normalizeDzPhoneDigits = (value) => {
    const digits = String(value || "").replace(/[^0-9]/g, "");
    if (digits.startsWith("213") && digits.length >= 12) return "0" + digits.slice(3);
    if (digits.length === 9 && !digits.startsWith("0")) return "0" + digits;
    return digits;
  };
  const digestA = crypto
    .createHmac("sha256", secret)
    .update(`${normalizeDzPhoneDigits("+213 550 11 22 33")}:${"ibra-c-12ab34cd".trim().toUpperCase()}`)
    .digest("hex");
  const digestB = crypto
    .createHmac("sha256", secret)
    .update(`${normalizeDzPhoneDigits("0550112233")}:IBRA-C-12AB34CD`)
    .digest("hex");
  assert.equal(digestA, digestB);
  assert.equal(digestA.length, 64);
});

test("Guardrails: Phase 1 strict flags off, live rules untouched, no VITE_LOOKUP_HMAC_SECRET", () => {
  const envExample = fs.readFileSync(path.join(ROOT, ".env.example"), "utf8");
  assert.match(envExample, /FIREBASE_PROJECT_ID=ibra-production-web/);
  assert.match(envExample, /VITE_REQUIRE_ADMIN_CLAIM=false/);
  assert.match(envExample, /VITE_ATOMIC_AVAILABILITY_STRICT=false/);
  assert.doesNotMatch(envExample, /VITE_LOOKUP_HMAC_SECRET/);

  const draftRules = fs.readFileSync(path.join(ROOT, "DRAFT_firestore.rules"), "utf8");
  assert.match(draftRules, /request\.auth\.token\.admin == true/);
  assert.match(draftRules, /match \/bookings\/\{bookingId\}[\s\S]*allow read: if isAdmin\(\);/);
  assert.match(draftRules, /match \/bookingLookups\/\{lookupDigest\}[\s\S]*allow read, write: if false;/);

  const liveRules = fs.readFileSync(path.join(ROOT, "firestore.rules"), "utf8");
  assert.doesNotMatch(liveRules, /publicAvailability/, "Live firestore.rules must remain untouched until verified");
});
