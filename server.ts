import express from "express";
import crypto from "node:crypto";
import path from "path";
import { createServer as createViteServer } from "vite";
import twilio from "twilio";
import { applicationDefault, cert, getApps, initializeApp } from "firebase-admin/app";
import { FieldValue, getFirestore } from "firebase-admin/firestore";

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

  app.listen(PORT, "0.0.0.0", () => {
    console.log(`Server running on http://0.0.0.0:${PORT}`);
  });
}

startServer();
