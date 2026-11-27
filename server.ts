import express from "express";
import crypto from "node:crypto";
import path from "path";
import { createServer as createViteServer } from "vite";
import twilio from "twilio";
import { applicationDefault, cert, getApps, initializeApp } from "firebase-admin/app";
import { FieldValue, getFirestore } from "firebase-admin/firestore";
import { getAuth } from "firebase-admin/auth";

const app = express();
const PORT = 3000;
const FIREBASE_PROJECT_ID =
  String(
    process.env.FIREBASE_PROJECT_ID ||
      process.env.GOOGLE_CLOUD_PROJECT ||
      process.env.GCLOUD_PROJECT ||
      "ibra-production-web"
  ).trim() || "ibra-production-web";

app.use(express.json({ limit: "64kb" }));

// In-memory sliding-window rate limiter for booking lookup (max 5 requests per 15 min)
const LOOKUP_WINDOW_MS = 15 * 60 * 1000;
const LOOKUP_MAX_ATTEMPTS = 5;
const lookupRateStore = new Map<string, number[]>();

const normalizeDzPhoneDigits = (value: unknown): string => {
  if (typeof value !== "string") return "";
  const digits = value.replace(/[^0-9]/g, "");
  if (digits.startsWith("213") && digits.length >= 12) return "0" + digits.slice(3);
  if (digits.length === 9 && !digits.startsWith("0")) return "0" + digits;
  return digits;
};

let adminAuthMode: "emulator" | "service_account_json" | "adc" | "error" = "adc";

const getAdminFirestore = () => {
  try {
    if (!getApps().length) {
      const isEmulator = Boolean(
        process.env.FIRESTORE_EMULATOR_HOST || process.env.FIREBASE_AUTH_EMULATOR_HOST
      );
      const serviceAccountJson = String(process.env.FIREBASE_SERVICE_ACCOUNT_JSON || "").trim();

      if (isEmulator) {
        adminAuthMode = "emulator";
        initializeApp({ projectId: FIREBASE_PROJECT_ID });
      } else if (serviceAccountJson) {
        adminAuthMode = "service_account_json";
        initializeApp({
          credential: cert(JSON.parse(serviceAccountJson)),
          projectId: FIREBASE_PROJECT_ID,
        });
      } else {
        adminAuthMode = "adc";
        initializeApp({
          credential: applicationDefault(),
          projectId: FIREBASE_PROJECT_ID,
        });
      }
    }
    return getFirestore();
  } catch (error) {
    adminAuthMode = "error";
    console.error("Firebase Admin initialization error:", error);
    return null;
  }
};

const isCredentialOrPermissionError = (error: unknown): boolean => {
  const code = String((error as any)?.code ?? "");
  const msg = String((error as any)?.message ?? error ?? "");
  return (
    code === "7" ||
    code === "16" ||
    code === "permission-denied" ||
    code === "unauthenticated" ||
    msg.includes("PERMISSION_DENIED") ||
    msg.includes("UNAUTHENTICATED") ||
    msg.includes("Could not load the default credentials") ||
    msg.includes("Unable to detect a Project Id") ||
    msg.includes("Metadata")
  );
};

const isRateLimited = (bucketKey: string): { limited: boolean; retryAfterSec: number } => {
  const now = Date.now();
  const recent = (lookupRateStore.get(bucketKey) || []).filter((ts) => now - ts < LOOKUP_WINDOW_MS);
  if (recent.length >= LOOKUP_MAX_ATTEMPTS) {
    const oldest = recent[0];
    const retryAfterSec = Math.max(1, Math.ceil((LOOKUP_WINDOW_MS - (now - oldest)) / 1000));
    lookupRateStore.set(bucketKey, recent);
    return { limited: true, retryAfterSec };
  }
  recent.push(now);
  lookupRateStore.set(bucketKey, recent);
  if (lookupRateStore.size > 5000) {
    for (const [key, timestamps] of lookupRateStore.entries()) {
      if (!timestamps.some((ts) => now - ts < LOOKUP_WINDOW_MS)) {
        lookupRateStore.delete(key);
      }
    }
  }
  return { limited: false, retryAfterSec: 0 };
};

// Protected customer booking lookup via server-side HMAC-SHA256 + rate limit.
// Never exposes raw bookings collection or other customers' records.
app.post("/api/bookings/lookup", async (req, res) => {
  try {
    const rawPhone = req.body?.phone;
    const rawCode = req.body?.bookingCode;

    if (typeof rawPhone !== "string" || typeof rawCode !== "string") {
      return res.status(400).json({ success: false, error: "Invalid phone or bookingCode format." });
    }

    const cleanPhone = normalizeDzPhoneDigits(rawPhone);
    const cleanCode = rawCode.trim().toUpperCase();

    if (cleanPhone.length < 8 || cleanPhone.length > 15 || cleanCode.length < 4 || cleanCode.length > 64) {
      return res.status(400).json({ success: false, error: "يرجى إدخال رقم هاتف وكود حجز صحيحين." });
    }

    const clientIp =
      (typeof req.headers["x-forwarded-for"] === "string"
        ? req.headers["x-forwarded-for"].split(",")[0].trim()
        : "") || req.socket.remoteAddress || "unknown";

    const ipPhoneKey = crypto
      .createHash("sha256")
      .update(`${clientIp}:${cleanPhone}`)
      .digest("hex");

    const limitCheck = isRateLimited(ipPhoneKey);
    if (limitCheck.limited) {
      res.setHeader("Retry-After", String(limitCheck.retryAfterSec));
      return res.status(429).json({
        success: false,
        error: "تم تجاوز الحد المسموح لمحاولات الاستعلام. يرجى المحاولة بعد قليل.",
      });
    }

    const hmacSecret = String(process.env.LOOKUP_HMAC_SECRET || "").trim();
    const adminDb = getAdminFirestore();
    if (!hmacSecret || !adminDb) {
      return res.status(503).json({
        success: false,
        error: "خدمة التحقق السحابية غير مهيأة حالياً.",
      });
    }

    const digest = crypto
      .createHmac("sha256", hmacSecret)
      .update(`${cleanPhone}:${cleanCode}`)
      .digest("hex");

    const lookupSnap = await adminDb.collection("bookingLookups").doc(digest).get();
    if (!lookupSnap.exists) {
      return res.status(404).json({
        success: false,
        error: "لم يتم العثور على حجز مطابق لرقم الهاتف والكود المدخل.",
      });
    }

    const data = lookupSnap.data() || {};
    return res.json({
      success: true,
      booking: {
        bookingId: String(data.bookingId || ""),
        clientCode: String(data.clientCode || cleanCode),
        status: String(data.status || "new"),
        eventDates: Array.isArray(data.eventDates) ? data.eventDates : [],
        eventTime: String(data.eventTime || ""),
        wilaya: String(data.wilaya || ""),
        venue: String(data.venue || ""),
        notes: String(data.notes || ""),
        portalCode: String(data.portalCode || ""),
      },
    });
  } catch (error: any) {
    console.error(`Booking lookup error (authMode=${adminAuthMode}):`, error?.message || error);
    if (isCredentialOrPermissionError(error)) {
      return res.status(503).json({
        success: false,
        error: "خدمة التحقق السحابية غير مخولة حالياً في هذه البيئة.",
      });
    }
    return res.status(500).json({ success: false, error: "تعذر الاستعلام عن الحجز حالياً." });
  }
});

// API route to send SMS notification to client
app.post("/api/send-sms", async (req, res) => {
  try {
    const { to, message, bookingId } = req.body;

    if (!to || !message) {
      return res.status(400).json({ success: false, error: "Missing phone number or message content." });
    }

    const accountSid = process.env.TWILIO_ACCOUNT_SID;
    const authToken = process.env.TWILIO_AUTH_TOKEN;
    const fromNumber = process.env.TWILIO_PHONE_NUMBER;

    // Check if Twilio is configured with valid credentials
    if (accountSid && authToken && fromNumber && !accountSid.includes("YOUR_")) {
      const client = twilio(accountSid, authToken);
      const response = await client.messages.create({
        body: message,
        from: fromNumber,
        to: to
      });

      console.log(`[Twilio SMS Sent] Message SID: ${response.sid} to ${to}`);
      return res.json({ 
        success: true, 
        provider: 'twilio', 
        messageSid: response.sid,
        info: `SMS successfully sent via Twilio to ${to}` 
      });
    } else {
      // Simulation / Local fallback mode when Twilio keys aren't set yet
      console.log(`[SMS API Simulation] Booking #${bookingId || 'N/A'} - To: ${to} - Message: ${message}`);
      return res.json({ 
        success: true, 
        provider: 'simulation',
        info: `Simulated SMS sent successfully to ${to}. To enable real Twilio SMS gateway, configure TWILIO_ACCOUNT_SID, TWILIO_AUTH_TOKEN, and TWILIO_PHONE_NUMBER in environment settings.` 
      });
    }
  } catch (error: any) {
    console.error("SMS API Error:", error);
    return res.status(500).json({ success: false, error: error.message || "Failed to send SMS." });
  }
});


// =========================================================
// Ibra Production — server-side automation runner
// Call POST /api/automation/run from a trusted scheduler.
// Never expose provider secrets to the browser.
// =========================================================
app.post("/api/automation/run", async (req, res) => {
  const expected = process.env.AUTOMATION_CRON_SECRET;
  if (!expected || req.headers.authorization !== `Bearer ${expected}`) {
    return res.status(401).json({ success: false, error: "Unauthorized" });
  }

  try {
    const db = getAdminFirestore();
    if (!db) {
      return res.status(503).json({
        success: false,
        error: "Firebase Admin credentials are not available in this runtime.",
      });
    }
    const snapshot = await db.collection("automationQueue")
      .where("status", "==", "queued")
      .limit(50)
      .get();

    let processed = 0;
    let failed = 0;

    for (const item of snapshot.docs) {
      const data = item.data();

      try {
        if (data.type === "whatsapp_manual") {
          await item.ref.update({
            status: "ready",
            processedAt: FieldValue.serverTimestamp(),
            processor: "server",
          });
          processed++;
          continue;
        }

        if (data.type === "status_change" || data.type === "event_reminder" || data.type === "payment_due") {
          const accountSid = process.env.TWILIO_ACCOUNT_SID;
          const authToken = process.env.TWILIO_AUTH_TOKEN;
          const fromNumber = process.env.TWILIO_PHONE_NUMBER;

          if (!accountSid || !authToken || !fromNumber) {
            await item.ref.update({
              status: "waiting_provider",
              lastError: "Twilio is not configured.",
              updatedAt: FieldValue.serverTimestamp(),
            });
            continue;
          }

          const to = String(data.phone || "").trim();
          const body = String(data.message || "").trim();

          if (!to || !body) {
            await item.ref.update({
              status: "failed",
              lastError: "Missing phone or message.",
              updatedAt: FieldValue.serverTimestamp(),
            });
            failed++;
            continue;
          }

          const client = twilio(accountSid, authToken);
          const response = await client.messages.create({ body, from: fromNumber, to });

          await item.ref.update({
            status: "sent",
            provider: "twilio",
            messageSid: response.sid,
            sentAt: FieldValue.serverTimestamp(),
          });
          processed++;
        }
      } catch (error: any) {
        failed++;
        await item.ref.update({
          status: "failed",
          lastError: error?.message || "Automation processing failed.",
          updatedAt: FieldValue.serverTimestamp(),
        });
      }
    }

    return res.json({
      success: true,
      processed,
      failed,
      checked: snapshot.size,
      timestamp: new Date().toISOString(),
    });
  } catch (error: any) {
    console.error("Automation runner error:", error);
    if (isCredentialOrPermissionError(error)) {
      return res.status(503).json({
        success: false,
        error: "Firebase Admin credentials lack authorization in this runtime.",
      });
    }
    return res.status(500).json({
      success: false,
      error: error?.message || "Automation runner failed.",
    });
  }
});

// Health check endpoint
app.get("/api/health", (req, res) => {
  res.json({ status: "ok", timestamp: new Date().toISOString() });
});

async function startServer() {
  // Vite middleware for development or static serving for production
  if (process.env.NODE_ENV !== "production") {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: "spa",
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.join(process.cwd(), "dist");
    app.use(express.static(distPath));
    app.get("*", (req, res) => {
      res.sendFile(path.join(distPath, "index.html"));
    });
  }

  const adminUids = () => String(process.env.ADMIN_UIDS || "").split(",").map((x) => x.trim()).filter(Boolean);

async function verifyAdmin(req: any) {
  const authHeader = String(req.headers.authorization || "");
  const token = authHeader.startsWith("Bearer ") ? authHeader.slice(7) : "";
  if (!token) throw new Error("missing_token");
  const decoded = await getAuth().verifyIdToken(token);
  if (!adminUids().includes(decoded.uid)) throw new Error("not_admin");
  return decoded;
}

app.get("/api/wedding/admin/applications", async (req, res) => {
  try {
    await verifyAdmin(req);
    const db = getAdminFirestore();
    const snap = await db.collection("weddingProviderApplications").where("status", "==", "pending").get();
    res.json({ items: snap.docs.map((d) => ({ id: d.id, ...d.data() })) });
  } catch (e: any) {
    res.status(403).json({ error: e?.message || "forbidden" });
  }
});

app.post("/api/wedding/admin/applications/:id/approve", async (req, res) => {
  try {
    const admin = await verifyAdmin(req);
    const db = getAdminFirestore();
    const appRef = db.collection("weddingProviderApplications").doc(req.params.id);
    await db.runTransaction(async (tx) => {
      const appSnap = await tx.get(appRef);
      if (!appSnap.exists) throw new Error("not_found");
      const appData: any = appSnap.data();
      if (appData.status !== "pending") throw new Error("not_pending");
      if (appData.ownerUid === admin.uid) throw new Error("self_approval");
      const providerRef = db.collection("weddingProviders").doc(appData.ownerUid);
      const provSnap = await tx.get(providerRef);
      if (provSnap.exists) throw new Error("provider_exists");
      tx.set(providerRef, {
        businessName: appData.businessName,
        ownerUid: appData.ownerUid,
        phone: appData.phone,
        wilaya: appData.wilaya,
        commune: appData.commune,
        categoryId: appData.categoryId,
        priceDZD: appData.priceDZD,
        isActive: true,
        isVerified: true,
        portfolioImages: [],
        videos: [],
        ratingAvg: 0,
        ratingCount: 0,
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
      });
      tx.update(appRef, { status: "approved", approvedBy: admin.uid, approvedAt: new Date().toISOString() });
    });
    const appSnap2 = await db.collection("weddingProviderApplications").doc(req.params.id).get();
    if (appSnap2.exists) {
      const ad = appSnap2.data() as any;
      if (ad.ownerUid) await createNotification(db, ad.ownerUid, "provider_application_approved", "Application approved", "Your provider application was approved.", undefined, req.params.id);
    }
    res.json({ ok: true });
  } catch (e: any) {
    res.status(400).json({ error: e?.message || "failed" });
  }
});

app.post("/api/wedding/admin/applications/:id/reject", async (req, res) => {
  try {
    const admin = await verifyAdmin(req);
    const db = getAdminFirestore();
    const appRef = db.collection("weddingProviderApplications").doc(req.params.id);
    await db.runTransaction(async (tx) => {
      const appSnap = await tx.get(appRef);
      if (!appSnap.exists) throw new Error("not_found");
      const appData: any = appSnap.data();
      if (appData.status !== "pending") throw new Error("not_pending");
      tx.update(appRef, { status: "rejected", rejectedBy: admin.uid, rejectedAt: new Date().toISOString(), rejectionReason: String((req.body && req.body.reason) || "") });
    });
    const appSnap3 = await db.collection("weddingProviderApplications").doc(req.params.id).get();
    if (appSnap3.exists) {
      const ad3 = appSnap3.data() as any;
      if (ad3.ownerUid) await createNotification(db, ad3.ownerUid, "provider_application_rejected", "Application rejected", "Your provider application was rejected.", undefined, req.params.id);
    }
    res.json({ ok: true });
  } catch (e: any) {
    res.status(400).json({ error: e?.message || "failed" });
  }
});

app.get("/api/wedding/provider/me", async (req, res) => {
  try {
    const authHeader = String(req.headers.authorization || "");
    const token = authHeader.startsWith("Bearer ") ? authHeader.slice(7) : "";
    if (!token) throw new Error("missing_token");
    const decoded = await getAuth().verifyIdToken(token);
    const db = getAdminFirestore();
    const snap = await db.collection("weddingProviders").where("ownerUid", "==", decoded.uid).limit(1).get();
    if (snap.empty) throw new Error("not_provider");
    const doc = snap.docs[0];
    res.json({ id: doc.id, ...doc.data() });
  } catch (e: any) {
    res.status(403).json({ error: e?.message || "forbidden" });
  }
});

app.patch("/api/wedding/provider/me", async (req, res) => {
  try {
    const authHeader = String(req.headers.authorization || "");
    const token = authHeader.startsWith("Bearer ") ? authHeader.slice(7) : "";
    if (!token) throw new Error("missing_token");
    const decoded = await getAuth().verifyIdToken(token);
    const db = getAdminFirestore();
    const snap = await db.collection("weddingProviders").where("ownerUid", "==", decoded.uid).limit(1).get();
    if (snap.empty) throw new Error("not_provider");
    const docRef = snap.docs[0].ref;
    const data: any = req.body || {};
    const allowed: any = {};
    if (typeof data.businessName === "string") allowed.businessName = data.businessName.slice(0, 120);
    if (typeof data.description === "string") allowed.description = data.description.slice(0, 2000);
    if (typeof data.phone === "string") allowed.phone = data.phone.slice(0, 40);
    if (typeof data.wilaya === "string") allowed.wilaya = data.wilaya.slice(0, 80);
    if (typeof data.commune === "string") allowed.commune = data.commune.slice(0, 80);
    if (typeof data.conditions === "string") allowed.conditions = data.conditions.slice(0, 2000);
    if (typeof data.priceDZD === "number" && data.priceDZD > 0) allowed.priceDZD = Math.round(data.priceDZD);
    allowed.updatedAt = new Date().toISOString();
    await docRef.update(allowed);
    res.json({ ok: true });
  } catch (e: any) {
    res.status(400).json({ error: e?.message || "failed" });
  }
});

app.get("/api/wedding/provider/availability", async (req, res) => {
  try {
    const authHeader = String(req.headers.authorization || "");
    const token = authHeader.startsWith("Bearer ") ? authHeader.slice(7) : "";
    if (!token) throw new Error("missing_token");
    const decoded = await getAuth().verifyIdToken(token);
    const db = getAdminFirestore();
    const snap = await db.collection("weddingProviders").where("ownerUid", "==", decoded.uid).limit(1).get();
    if (snap.empty) throw new Error("not_provider");
    const providerId = snap.docs[0].id;
    const date = String(req.query.date || "");
    const docId = `${providerId}_${date}`;
    const d = await db.collection("weddingAvailabilityDays").doc(docId).get();
    res.json({ availability: d.exists ? d.data() : { providerId, date, slots: [] } });
  } catch (e: any) {
    res.status(400).json({ error: e?.message || "failed" });
  }
});

app.put("/api/wedding/provider/availability", async (req, res) => {
  try {
    const authHeader = String(req.headers.authorization || "");
    const token = authHeader.startsWith("Bearer ") ? authHeader.slice(7) : "";
    if (!token) throw new Error("missing_token");
    const decoded = await getAuth().verifyIdToken(token);
    const db = getAdminFirestore();
    const snap = await db.collection("weddingProviders").where("ownerUid", "==", decoded.uid).limit(1).get();
    if (snap.empty) throw new Error("not_provider");
    const providerId = snap.docs[0].id;
    const { date, slots } = req.body || {};
    if (typeof date !== "string" || !Array.isArray(slots)) throw new Error("invalid_input");
    const docId = `${providerId}_${date}`;
    await db.collection("weddingAvailabilityDays").doc(docId).set({ providerId, date, slots, updatedAt: new Date().toISOString() }, { merge: true });
    res.json({ ok: true });
  } catch (e: any) {
    res.status(400).json({ error: e?.message || "failed" });
  }
});

app.get("/api/wedding/provider/:id/availability", async (req, res) => {
  try {
    const providerId = req.params.id;
    const date = String(req.query.date || "");
    const db = getAdminFirestore();
    const docId = `${providerId}_${date}`;
    const d = await db.collection("weddingAvailabilityDays").doc(docId).get();
    res.json({ availability: d.exists ? d.data() : { providerId, date, slots: [] } });
  } catch (e: any) {
    res.status(400).json({ error: e?.message || "failed" });
  }
});

app.post("/api/wedding/bookings", async (req, res) => {
  try {
    const authHeader = String(req.headers.authorization || "");
    const token = authHeader.startsWith("Bearer ") ? authHeader.slice(7) : "";
    if (!token) throw new Error("missing_token");
    const decoded = await getAuth().verifyIdToken(token);
    const db = getAdminFirestore();
    const { providerId, date, start, end, idempotencyKey, budgetId } = req.body || {};
    if (!providerId || !date || !start || !end || !idempotencyKey) throw new Error("missing_fields");
    const startUtc = new Date(`${date}T${start}:00+01:00`).toISOString();
    const endUtc = new Date(`${date}T${end}:00+01:00`).toISOString();
    // check provider approved
    const provSnap = await db.collection("weddingProviders").doc(providerId).get();
    if (!provSnap.exists) throw new Error("provider_not_found");
    const prov = provSnap.data() as any;
    if (!prov.isActive || !prov.isVerified) throw new Error("provider_not_available");

    const existing = await db.collection("weddingProviderReservations").where("idempotencyKey", "==", idempotencyKey).limit(1).get();
    if (!existing.empty) {
      return res.json({ bookingId: existing.docs[0].id, status: existing.docs[0].data().status });
    }

    await db.runTransaction(async (tx) => {
      const q = db.collection("weddingProviderReservations").where("providerId", "==", providerId).where("date", "==", date);
      const snap = await tx.get(q);
      for (const d of snap.docs) {
        const r = d.data() as any;
        if (r.status === "cancelled" || r.status === "rejected" || r.status === "expired") continue;
        const rStart = r.startUtc || r.start;
        const rEnd = r.endUtc || r.end;
        if (rStart < endUtc && rEnd > startUtc) throw new Error("conflict");
      }
      const ref = db.collection("weddingProviderReservations").doc();
      tx.set(ref, {
        providerId,
        customerUid: decoded.uid,
        date,
        start,
        end,
        startUtc,
        endUtc,
        timezone: "Africa/Algiers",
        status: "pending",
        idempotencyKey,
        budgetId: budgetId || null,
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
      });
    });
    // notify provider
    const provDoc = await db.collection("weddingProviders").doc(providerId).get();
    if (provDoc.exists) {
      const owner = (provDoc.data() as any).ownerUid;
      if (owner) await createNotification(db, owner, "booking_request", "New booking request", "A customer requested a booking.", null, null);
    }
    res.json({ ok: true });
  } catch (e: any) {
    res.status(400).json({ error: e?.message || "failed" });
  }
});

app.get("/api/wedding/provider/bookings", async (req, res) => {
  try {
    const authHeader = String(req.headers.authorization || "");
    const token = authHeader.startsWith("Bearer ") ? authHeader.slice(7) : "";
    if (!token) throw new Error("missing_token");
    const decoded = await getAuth().verifyIdToken(token);
    const db = getAdminFirestore();
    const snap = await db.collection("weddingProviders").where("ownerUid", "==", decoded.uid).limit(1).get();
    if (snap.empty) throw new Error("not_provider");
    const providerId = snap.docs[0].id;
    const bookings = await db.collection("weddingProviderReservations").where("providerId", "==", providerId).get();
    const now = Date.now();
    const items = [];
    for (const d of bookings.docs) {
      const data: any = d.data();
      if (data.status === "pending" && data.createdAt && now - new Date(data.createdAt).getTime() > 24 * 60 * 60 * 1000) {
        await d.ref.update({ status: "expired", expiredAt: new Date().toISOString(), updatedAt: new Date().toISOString() });
        data.status = "expired";
      }
      items.push({ id: d.id, ...data });
    }
    res.json({ items });
  } catch (e: any) {
    res.status(400).json({ error: e?.message || "failed" });
  }
});

app.post("/api/wedding/provider/bookings/:id/accept", async (req, res) => {
  try {
    const authHeader = String(req.headers.authorization || "");
    const token = authHeader.startsWith("Bearer ") ? authHeader.slice(7) : "";
    if (!token) throw new Error("missing_token");
    const decoded = await getAuth().verifyIdToken(token);
    const db = getAdminFirestore();
    const provSnap = await db.collection("weddingProviders").where("ownerUid", "==", decoded.uid).limit(1).get();
    if (provSnap.empty) throw new Error("not_provider");
    const providerId = provSnap.docs[0].id;
    const ref = db.collection("weddingProviderReservations").doc(req.params.id);
    await db.runTransaction(async (tx) => {
      const snap = await tx.get(ref);
      if (!snap.exists) throw new Error("not_found");
      const data: any = snap.data();
      if (data.providerId !== providerId) throw new Error("forbidden");
      if (data.status !== "pending") throw new Error("not_pending");
      tx.update(ref, { status: "accepted", updatedAt: new Date().toISOString() });
    });
    // sync expense if budget linked
    const snap = await db.collection("weddingProviderReservations").doc(req.params.id).get();
    const r = snap.data() as any;
    if (r && r.budgetId && r.customerUid) {
      const id = `booking_${r.budgetId}_${req.params.id}`;
      const exists = await db.collection("weddingExpenses").doc(id).get();
      if (!exists.exists) {
        const prov = await db.collection("weddingProviders").doc(r.providerId).get();
        const price = prov.exists ? (prov.data() as any).priceDZD : 0;
        await db.collection("weddingExpenses").doc(id).set({
          budgetId: r.budgetId,
          customerUid: r.customerUid,
          bookingId: req.params.id,
          source: "booking",
          category: prov.exists ? (prov.data() as any).categoryId : "unknown",
          providerId: r.providerId,
          description: "Booking expense",
          amountDZD: typeof price === "number" ? price : 0,
          currency: "DZD",
          status: "committed",
          createdAt: new Date().toISOString(),
          updatedAt: new Date().toISOString(),
        });
      }
    }
    res.json({ ok: true });
  } catch (e: any) {
    res.status(400).json({ error: e?.message || "failed" });
  }
});

app.post("/api/wedding/provider/bookings/:id/reject", async (req, res) => {
  try {
    const authHeader = String(req.headers.authorization || "");
    const token = authHeader.startsWith("Bearer ") ? authHeader.slice(7) : "";
    if (!token) throw new Error("missing_token");
    const decoded = await getAuth().verifyIdToken(token);
    const db = getAdminFirestore();
    const provSnap = await db.collection("weddingProviders").where("ownerUid", "==", decoded.uid).limit(1).get();
    if (provSnap.empty) throw new Error("not_provider");
    const providerId = provSnap.docs[0].id;
    const ref = db.collection("weddingProviderReservations").doc(req.params.id);
    await db.runTransaction(async (tx) => {
      const snap = await tx.get(ref);
      if (!snap.exists) throw new Error("not_found");
      const data: any = snap.data();
      if (data.providerId !== providerId) throw new Error("forbidden");
      if (data.status !== "pending") throw new Error("not_pending");
      tx.update(ref, { status: "rejected", rejectionReason: String((req.body && req.body.reason) || ""), updatedAt: new Date().toISOString() });
    });
    const r2 = await db.collection("weddingProviderReservations").doc(req.params.id).get();
    const rd2 = r2.data() as any;
    if (rd2 && rd2.customerUid) await createNotification(db, rd2.customerUid, "booking_rejected", "Booking rejected", "Your booking was rejected.", req.params.id);
    // cancel expense
    if (rd2 && rd2.budgetId) {
      const eid = `booking_${rd2.budgetId}_${req.params.id}`;
      const e = await db.collection("weddingExpenses").doc(eid).get();
      if (e.exists) await db.collection("weddingExpenses").doc(eid).update({ status: "cancelled", updatedAt: new Date().toISOString() });
    }
    // notify customer
    if (rd2 && rd2.customerUid) await createNotification(db, rd2.customerUid, "booking_cancelled", "Booking cancelled", "A provider cancelled a booking.", req.params.id);
    res.json({ ok: true });
  } catch (e: any) {
    res.status(400).json({ error: e?.message || "failed" });
  }
});

app.get("/api/wedding/customer/bookings", async (req, res) => {
  try {
    const authHeader = String(req.headers.authorization || "");
    const token = authHeader.startsWith("Bearer ") ? authHeader.slice(7) : "";
    if (!token) throw new Error("missing_token");
    const decoded = await getAuth().verifyIdToken(token);
    const db = getAdminFirestore();
    const snap = await db.collection("weddingProviderReservations").where("customerUid", "==", decoded.uid).get();
    const now = Date.now();
    const items = [];
    for (const d of snap.docs) {
      const data: any = d.data();
      if (data.status === "pending" && data.createdAt && now - new Date(data.createdAt).getTime() > 24 * 60 * 60 * 1000) {
        await d.ref.update({ status: "expired", expiredAt: new Date().toISOString(), updatedAt: new Date().toISOString() });
        data.status = "expired";
      }
      items.push({ id: d.id, ...data });
    }
    res.json({ items });
  } catch (e: any) {
    res.status(400).json({ error: e?.message || "failed" });
  }
});

app.post("/api/wedding/bookings/:id/cancel", async (req, res) => {
  try {
    const authHeader = String(req.headers.authorization || "");
    const token = authHeader.startsWith("Bearer ") ? authHeader.slice(7) : "";
    if (!token) throw new Error("missing_token");
    const decoded = await getAuth().verifyIdToken(token);
    const db = getAdminFirestore();
    const ref = db.collection("weddingProviderReservations").doc(req.params.id);
    await db.runTransaction(async (tx) => {
      const snap = await tx.get(ref);
      if (!snap.exists) throw new Error("not_found");
      const data: any = snap.data();
      if (data.customerUid !== decoded.uid) throw new Error("forbidden");
      if (["completed", "rejected", "cancelled"].includes(data.status)) throw new Error("not_cancellable");
      tx.update(ref, { status: "cancelled", cancelledBy: decoded.uid, cancelledAt: new Date().toISOString(), cancellationReason: String((req.body && req.body.reason) || ""), updatedAt: new Date().toISOString() });
      tx.set(db.collection("weddingBookingEvents").doc(), { reservationId: req.params.id, actorUid: decoded.uid, action: "cancel", previousStatus: data.status, newStatus: "cancelled", timestamp: new Date().toISOString(), reason: String((req.body && req.body.reason) || "") });
    });
    // cancel expense
    const r = await db.collection("weddingProviderReservations").doc(req.params.id).get();
    const rd = r.data() as any;
    if (rd && rd.budgetId) {
      const eid = `booking_${rd.budgetId}_${req.params.id}`;
      const e = await db.collection("weddingExpenses").doc(eid).get();
      if (e.exists) await db.collection("weddingExpenses").doc(eid).update({ status: "cancelled", updatedAt: new Date().toISOString() });
    }
    // notify provider of customer cancellation
    try {
      if (rd && rd.providerId) {
        const provDoc = await db.collection("weddingProviders").doc(rd.providerId).get();
        if (provDoc.exists) {
          const owner = (provDoc.data() as any).ownerUid;
          if (owner) await createNotification(db, owner, "booking_cancelled_by_customer", "Booking cancelled by customer", "The customer cancelled a booking.", req.params.id);
        }
      }
    } catch {}
    res.json({ ok: true });
  } catch (e: any) {
    res.status(400).json({ error: e?.message || "failed" });
  }
});

app.post("/api/wedding/provider/bookings/:id/cancel", async (req, res) => {
  try {
    const authHeader = String(req.headers.authorization || "");
    const token = authHeader.startsWith("Bearer ") ? authHeader.slice(7) : "";
    if (!token) throw new Error("missing_token");
    const decoded = await getAuth().verifyIdToken(token);
    const db = getAdminFirestore();
    const provSnap = await db.collection("weddingProviders").where("ownerUid", "==", decoded.uid).limit(1).get();
    if (provSnap.empty) throw new Error("not_provider");
    const providerId = provSnap.docs[0].id;
    const ref = db.collection("weddingProviderReservations").doc(req.params.id);
    await db.runTransaction(async (tx) => {
      const snap = await tx.get(ref);
      if (!snap.exists) throw new Error("not_found");
      const data: any = snap.data();
      if (data.providerId !== providerId) throw new Error("forbidden");
      if (["completed", "rejected", "cancelled"].includes(data.status)) throw new Error("not_cancellable");
      tx.update(ref, { status: "cancelled", cancelledBy: decoded.uid, cancelledAt: new Date().toISOString(), cancellationReason: String((req.body && req.body.reason) || ""), updatedAt: new Date().toISOString() });
      tx.set(db.collection("weddingBookingEvents").doc(), { reservationId: req.params.id, actorUid: decoded.uid, action: "cancel", previousStatus: data.status, newStatus: "cancelled", timestamp: new Date().toISOString(), reason: String((req.body && req.body.reason) || "") });
    });
    // cancel expense
    const r = await db.collection("weddingProviderReservations").doc(req.params.id).get();
    const rd = r.data() as any;
    if (rd && rd.budgetId) {
      const eid = `booking_${rd.budgetId}_${req.params.id}`;
      const e = await db.collection("weddingExpenses").doc(eid).get();
      if (e.exists) await db.collection("weddingExpenses").doc(eid).update({ status: "cancelled", updatedAt: new Date().toISOString() });
    }
    res.json({ ok: true });
  } catch (e: any) {
    res.status(400).json({ error: e?.message || "failed" });
  }
});

app.post("/api/wedding/bookings/:id/complete", async (req, res) => {
  try {
    const authHeader = String(req.headers.authorization || "");
    const token = authHeader.startsWith("Bearer ") ? authHeader.slice(7) : "";
    if (!token) throw new Error("missing_token");
    const decoded = await getAuth().verifyIdToken(token);
    const db = getAdminFirestore();
    const provSnap = await db.collection("weddingProviders").where("ownerUid", "==", decoded.uid).limit(1).get();
    if (provSnap.empty) throw new Error("not_provider");
    const providerId = provSnap.docs[0].id;
    const ref = db.collection("weddingProviderReservations").doc(req.params.id);
    let transitioned = false;
    await db.runTransaction(async (tx) => {
      const snap = await tx.get(ref);
      if (!snap.exists) throw new Error("not_found");
      const data: any = snap.data();
      if (data.providerId !== providerId) throw new Error("forbidden");
      if (data.status === "completed") return; // idempotent: already completed
      if (data.status !== "accepted") throw new Error("not_completable");
      tx.update(ref, { status: "completed", updatedAt: new Date().toISOString() });
      transitioned = true;
    });
    const r = await db.collection("weddingProviderReservations").doc(req.params.id).get();
    const rd = r.data() as any;
    if (transitioned && rd && rd.customerUid) {
      try {
        await createNotification(db, rd.customerUid, "booking_completed", "Booking completed", "Your booking was completed.", req.params.id);
      } catch {}
    }
    res.json({ ok: true });
  } catch (e: any) {
    res.status(400).json({ error: e?.message || "failed" });
  }
});

app.post("/api/wedding/holds", async (req, res) => {
  try {
    const authHeader = String(req.headers.authorization || "");
    const token = authHeader.startsWith("Bearer ") ? authHeader.slice(7) : "";
    if (!token) throw new Error("missing_token");
    const decoded = await getAuth().verifyIdToken(token);
    const db = getAdminFirestore();
    const { providerId, date, start, end } = req.body || {};
    if (!providerId || !date || !start || !end) throw new Error("missing_fields");
    const now = Date.now();
    const expiresAt = new Date(now + 15 * 60 * 1000).toISOString();
    const startUtc = new Date(`${date}T${start}:00+01:00`).toISOString();
    const endUtc = new Date(`${date}T${end}:00+01:00`).toISOString();
    let holdId = "";
    await db.runTransaction(async (tx) => {
      // check reservations
      const rSnap = await tx.get(db.collection("weddingProviderReservations").where("providerId", "==", providerId).where("date", "==", date));
      for (const d of rSnap.docs) {
        const r = d.data() as any;
        if (["cancelled","rejected","expired"].includes(r.status)) continue;
        const rStart = r.startUtc || r.start;
        const rEnd = r.endUtc || r.end;
        if (rStart < endUtc && rEnd > startUtc) throw new Error("conflict_reservation");
      }
      // check active holds
      const hSnap = await tx.get(db.collection("weddingBookingHolds").where("providerId", "==", providerId).where("date", "==", date));
      for (const d of hSnap.docs) {
        const h = d.data() as any;
        if (new Date(h.expiresAt).getTime() <= now) continue;
        const hStart = h.startUtc || h.start;
        const hEnd = h.endUtc || h.end;
        if (hStart < endUtc && hEnd > startUtc) throw new Error("conflict_hold");
      }
      const ref = db.collection("weddingBookingHolds").doc();
      tx.set(ref, { providerId, customerUid: decoded.uid, date, start, end, startUtc, endUtc, timezone: "Africa/Algiers", expiresAt, createdAt: new Date().toISOString() });
      holdId = ref.id;
    });
    res.json({ ok: true, holdId, expiresAt });
    await createNotification(db, decoded.uid, "hold_created", "Hold created", "A temporary hold was created.", undefined, holdId);
  } catch (e: any) {
    res.status(400).json({ error: e?.message || "failed" });
  }
});

app.post("/api/wedding/holds/:id/confirm", async (req, res) => {
  try {
    const authHeader = String(req.headers.authorization || "");
    const token = authHeader.startsWith("Bearer ") ? authHeader.slice(7) : "";
    if (!token) throw new Error("missing_token");
    const decoded = await getAuth().verifyIdToken(token);
    const db = getAdminFirestore();
    const holdRef = db.collection("weddingBookingHolds").doc(req.params.id);
    let holdExpired = false;
    let holdCustomerUid: string | undefined;
    await db.runTransaction(async (tx) => {
      const holdSnap = await tx.get(holdRef);
      if (!holdSnap.exists) throw new Error("not_found");
      const hold: any = holdSnap.data();
      holdCustomerUid = hold.customerUid;
      if (hold.customerUid !== decoded.uid) throw new Error("forbidden");
      if (new Date(hold.expiresAt).getTime() <= Date.now()) {
        tx.update(holdRef, { status: "expired", expiredAt: new Date().toISOString(), updatedAt: new Date().toISOString() });
        holdExpired = true;
        return;
      }
      // check provider approved
      const provSnap = await tx.get(db.collection("weddingProviders").doc(hold.providerId));
      if (!provSnap.exists) throw new Error("provider_not_found");
      const prov = provSnap.data() as any;
      if (!prov.isActive || !prov.isVerified) throw new Error("provider_not_available");
      // overlap check
      const rSnap = await tx.get(db.collection("weddingProviderReservations").where("providerId", "==", hold.providerId).where("date", "==", hold.date));
      for (const d of rSnap.docs) {
        const r = d.data() as any;
        if (["cancelled","rejected","expired"].includes(r.status)) continue;
        const rStart = r.startUtc || r.start;
        const rEnd = r.endUtc || r.end;
        const hStart = hold.startUtc || hold.start;
        const hEnd = hold.endUtc || hold.end;
        if (rStart < hEnd && rEnd > hStart) throw new Error("conflict");
      }
      const ref = db.collection("weddingProviderReservations").doc();
      tx.set(ref, {
        providerId: hold.providerId,
        customerUid: hold.customerUid,
        date: hold.date,
        start: hold.start,
        end: hold.end,
        status: "pending",
        idempotencyKey: `hold-${req.params.id}`,
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
      });
      tx.update(holdRef, { status: "confirmed", confirmedAt: new Date().toISOString() });
    });
    if (holdExpired) {
      if (holdCustomerUid) {
        try {
          await createNotification(db, holdCustomerUid, "hold_expired", "Hold expired", "Your temporary hold has expired.", req.params.id);
        } catch {}
      }
      return res.status(400).json({ success: false, error: "expired" });
    }
    // notify customer of hold confirmation
    try {
      await createNotification(db, decoded.uid, "hold_confirmed", "Hold confirmed", "Your hold was confirmed and converted to a booking.", req.params.id);
    } catch {}
    res.json({ ok: true });
  } catch (e: any) {
    res.status(400).json({ error: e?.message || "failed" });
  }
});

app.post("/api/wedding/holds/:id/release", async (req, res) => {
  try {
    const authHeader = String(req.headers.authorization || "");
    const token = authHeader.startsWith("Bearer ") ? authHeader.slice(7) : "";
    if (!token) throw new Error("missing_token");
    const decoded = await getAuth().verifyIdToken(token);
    const db = getAdminFirestore();
    const holdRef = db.collection("weddingBookingHolds").doc(req.params.id);
    await db.runTransaction(async (tx) => {
      const holdSnap = await tx.get(holdRef);
      if (!holdSnap.exists) throw new Error("not_found");
      const hold: any = holdSnap.data();
      if (hold.customerUid !== decoded.uid) throw new Error("forbidden");
      tx.update(holdRef, { status: "released", releasedAt: new Date().toISOString() });
    });
    // notify customer of hold release (deduplicated by createNotification)
    try {
      await createNotification(db, decoded.uid, "hold_released", "Hold released", "Your hold was released.", req.params.id);
    } catch {}
    res.json({ ok: true });
  } catch (e: any) {
    res.status(400).json({ error: e?.message || "failed" });
  }
});

app.post("/api/wedding/expenses/manual", async (req, res) => {
  try {
    const authHeader = String(req.headers.authorization || "");
    const token = authHeader.startsWith("Bearer ") ? authHeader.slice(7) : "";
    if (!token) throw new Error("missing_token");
    const decoded = await getAuth().verifyIdToken(token);
    const db = getAdminFirestore();
    const { budgetId, category, description, amountDZD } = req.body || {};
    if (!budgetId || typeof category !== "string" || typeof description !== "string") throw new Error("invalid_input");
    const amt = Number(amountDZD);
    if (!Number.isInteger(amt) || amt < 0) throw new Error("invalid_amount");
    const budgetSnap = await db.collection("weddingBudgets").doc(budgetId).get();
    if (!budgetSnap.exists) throw new Error("budget_not_found");
    const budget = budgetSnap.data() as any;
    if (budget.userId !== decoded.uid) throw new Error("forbidden");
    const id = `manual_${budgetId}_${Date.now()}`;
    await db.collection("weddingExpenses").doc(id).set({
      budgetId,
      customerUid: decoded.uid,
      source: "manual",
      category: category.slice(0, 120),
      description: description.slice(0, 500),
      amountDZD: amt,
      currency: "DZD",
      status: "committed",
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    });
    res.json({ ok: true, id });
  } catch (e: any) {
    res.status(400).json({ error: e?.message || "failed" });
  }
});

app.get("/api/wedding/expenses", async (req, res) => {
  try {
    const authHeader = String(req.headers.authorization || "");
    const token = authHeader.startsWith("Bearer ") ? authHeader.slice(7) : "";
    if (!token) throw new Error("missing_token");
    const decoded = await getAuth().verifyIdToken(token);
    const db = getAdminFirestore();
    const snap = await db.collection("weddingExpenses").where("customerUid", "==", decoded.uid).get();
    res.json({ items: snap.docs.map(d => ({ id: d.id, ...d.data() })) });
  } catch (e: any) {
    res.status(400).json({ error: e?.message || "failed" });
  }
});

async function createNotification(db: any, recipientUid: string, type: string, title: string, message: string, relatedBookingId?: string, relatedApplicationId?: string) {
  const id = `notif_${recipientUid}_${type}_${relatedBookingId || relatedApplicationId || Date.now()}`;
  const ref = db.collection("weddingNotifications").doc(id);
  const snap = await ref.get();
  if (snap.exists) return;
  await ref.set({ recipientUid, type, title, message, relatedBookingId: relatedBookingId || null, relatedApplicationId: relatedApplicationId || null, readAt: null, createdAt: new Date().toISOString(), metadata: {} });
}

app.get("/api/wedding/notifications", async (req, res) => {
  try {
    const authHeader = String(req.headers.authorization || "");
    const token = authHeader.startsWith("Bearer ") ? authHeader.slice(7) : "";
    if (!token) throw new Error("missing_token");
    const decoded = await getAuth().verifyIdToken(token);
    const db = getAdminFirestore();
    const snap = await db.collection("weddingNotifications").where("recipientUid", "==", decoded.uid).orderBy("createdAt", "desc").limit(50).get();
    res.json({ items: snap.docs.map(d => ({ id: d.id, ...d.data() })) });
  } catch (e: any) {
    res.status(400).json({ error: e?.message || "failed" });
  }
});

app.post("/api/wedding/notifications/:id/read", async (req, res) => {
  try {
    const authHeader = String(req.headers.authorization || "");
    const token = authHeader.startsWith("Bearer ") ? authHeader.slice(7) : "";
    if (!token) throw new Error("missing_token");
    const decoded = await getAuth().verifyIdToken(token);
    const db = getAdminFirestore();
    const ref = db.collection("weddingNotifications").doc(req.params.id);
    const snap = await ref.get();
    if (!snap.exists) throw new Error("not_found");
    const data: any = snap.data();
    if (data.recipientUid !== decoded.uid) throw new Error("forbidden");
    await ref.update({ readAt: new Date().toISOString() });
    res.json({ ok: true });
  } catch (e: any) {
    res.status(400).json({ error: e?.message || "failed" });
  }
});

app.post("/api/wedding/notifications/read-all", async (req, res) => {
  try {
    const authHeader = String(req.headers.authorization || "");
    const token = authHeader.startsWith("Bearer ") ? authHeader.slice(7) : "";
    if (!token) throw new Error("missing_token");
    const decoded = await getAuth().verifyIdToken(token);
    const db = getAdminFirestore();
    const snap = await db.collection("weddingNotifications").where("recipientUid", "==", decoded.uid).where("readAt", "==", null).get();
    const batch = db.batch();
    snap.docs.forEach(d => batch.update(d.ref, { readAt: new Date().toISOString() }));
    await batch.commit();
    res.json({ ok: true });
  } catch (e: any) {
    res.status(400).json({ error: e?.message || "failed" });
  }
});

app.post("/api/wedding/provider/register", async (req, res) => {
  try {
    const authHeader = String(req.headers.authorization || "");
    const token = authHeader.startsWith("Bearer ") ? authHeader.slice(7) : "";
    if (!token) throw new Error("missing_token");
    const decoded = await getAuth().verifyIdToken(token);
    const db = getAdminFirestore();
    const { businessName, phone, wilaya, commune, categoryId, priceDZD } = req.body || {};
    if (typeof businessName !== "string" || !businessName.trim()) throw new Error("invalid_business_name");
    const appRef = db.collection("weddingProviderApplications").doc();
    await appRef.set({
      ownerUid: decoded.uid,
      businessName: businessName.slice(0, 120),
      phone: typeof phone === "string" ? phone.slice(0, 40) : "",
      wilaya: typeof wilaya === "string" ? wilaya.slice(0, 80) : "",
      commune: typeof commune === "string" ? commune.slice(0, 80) : "",
      categoryId: typeof categoryId === "string" ? categoryId.slice(0, 80) : "",
      priceDZD: typeof priceDZD === "number" && priceDZD > 0 ? Math.round(priceDZD) : 0,
      status: "pending",
      createdAt: new Date().toISOString(),
    });
    // notify admins
    for (const adminUid of adminUids()) {
      await createNotification(db, adminUid, "provider_application_new", "New provider application", "A new provider application was submitted.", undefined, appRef.id);
    }
    res.json({ ok: true, id: appRef.id });
  } catch (e: any) {
    res.status(400).json({ error: e?.message || "failed" });
  }
});

app.listen(PORT, "0.0.0.0", () => {
    console.log(`Server running on http://0.0.0.0:${PORT}`);
  });
}

startServer();
