import crypto from "node:crypto";
import { FieldValue, getFirestore } from "firebase-admin/firestore";
import { initFirebaseAdmin } from "./lib/firebase-admin.mjs";

const { app, projectId, mode } = initFirebaseAdmin();
console.error(`Automation runner initialized (${mode}) for ${projectId}`);

const db = getFirestore(app);

let sent = 0, failed = 0, waiting = 0, pushSent = 0, newBookings = 0, crmSynced = 0;

// =========================================================
// OWNER SMS VIA BAR9
// Bar9 requires an accepted template. Keep all credentials server-side.
// =========================================================
const bar9Key = process.env.BAR9_API_KEY;
const bar9TemplateId = process.env.BAR9_TEMPLATE_ID;
const bar9Language = process.env.BAR9_LANGUAGE || "ar";
const ownerPhone = String(process.env.IBRA_OWNER_PHONE || "").trim();
const lookupHmacSecret = String(process.env.LOOKUP_HMAC_SECRET || "").trim();

const bar9Ready = Boolean(bar9Key && bar9TemplateId && ownerPhone);

const normalizeDzPhone = (value) => {
  const raw = String(value || "").replace(/[^0-9+]/g, "");
  if (raw.startsWith("+213")) return raw;
  if (raw.startsWith("213")) return "+" + raw;
  if (raw.startsWith("0")) return "+213" + raw.slice(1);
  return raw;
};

const normalizePhoneKey = (value) => {
  const digits = String(value || "").replace(/[^0-9]/g, "");
  if (digits.startsWith("213") && digits.length >= 12) return "0" + digits.slice(3);
  if (digits.length === 9 && !digits.startsWith("0")) return "0" + digits;
  return digits;
};

const sendBar9 = async (message) => {
  if (!bar9Ready) return { ready: false };
  const response = await fetch("https://api.bar9.dev/v1/messages", {
    method: "POST",
    headers: {
      Authorization: `Bearer ${bar9Key}`,
      "Content-Type": "application/json"
    },
    body: JSON.stringify({
      to: normalizeDzPhone(ownerPhone),
      template_id: bar9TemplateId,
      language: bar9Language,
      variables: { message }
    })
  });
  const result = await response.json().catch(() => ({}));
  if (!response.ok) {
    throw new Error(result?.error?.message || `Bar9 HTTP ${response.status}`);
  }
  return { ready: true, data: result?.data || {} };
};

// =========================================================
// NEW BOOKING OWNER NOTIFICATION + CRM / HMAC LOOKUP SYNC
// =========================================================
const recentBookingsSnapshot = await db.collection("bookings")
  .limit(100)
  .get();

for (const bookingDoc of recentBookingsSnapshot.docs) {
  const booking = bookingDoc.data();
  const bookingId = bookingDoc.id;
  const cleanPhone = normalizePhoneKey(booking.phone);
  const clientCode =
    String(booking.clientCode || booking.barcode || "").trim().toUpperCase() ||
    `IBRA-C-${bookingId.slice(-8).toUpperCase()}`;

  // Sync CRM clients collection server-side if missing
  if (cleanPhone.length >= 8 && !booking.crmSyncedAt) {
    try {
      const existing = await db.collection("clients").where("phone", "==", cleanPhone).limit(1).get();
      const clientRef = existing.empty ? db.collection("clients").doc(`client_${cleanPhone}`) : existing.docs[0].ref;
      const existingData = existing.empty ? {} : existing.docs[0].data();
      const resolvedCode = String(existingData.clientCode || existingData.barcode || clientCode).trim();
      await clientRef.set(
        {
          clientCode: resolvedCode,
          barcode: resolvedCode,
          fullName: booking.groomName || existingData.fullName || "",
          groomName: booking.groomName || existingData.groomName || "",
          brideName: booking.brideName || existingData.brideName || "",
          phone: cleanPhone,
          email: booking.email || existingData.email || "",
          address: booking.venue || existingData.address || "",
          active: true,
          lastBookingId: bookingId,
          lastEventDates: Array.isArray(booking.eventDates) && booking.eventDates.length ? booking.eventDates : [booking.eventDate].filter(Boolean),
          lastStatus: booking.status || "new",
          updatedAt: FieldValue.serverTimestamp(),
          createdAt: existingData.createdAt || FieldValue.serverTimestamp(),
          source: existingData.source || booking.source || "booking",
        },
        { merge: true }
      );
      await bookingDoc.ref.update({ crmSyncedAt: FieldValue.serverTimestamp(), clientId: clientRef.id });
      crmSynced++;
    } catch (crmErr) {
      console.warn("CRM sync notice for", bookingId, crmErr?.message || crmErr);
    }
  }

  // Keep HMAC-protected bookingLookups synced when secret is configured
  if (lookupHmacSecret && cleanPhone.length >= 8) {
    try {
      const codes = Array.from(new Set([clientCode, bookingId.toUpperCase()].filter(Boolean)));
      for (const code of codes) {
        const digest = crypto
          .createHmac("sha256", lookupHmacSecret)
          .update(`${cleanPhone}:${code}`)
          .digest("hex");
        await db.collection("bookingLookups").doc(digest).set(
          {
            bookingId,
            clientCode,
            status: String(booking.status || "new"),
            eventDates: Array.isArray(booking.eventDates) && booking.eventDates.length ? booking.eventDates : [booking.eventDate].filter(Boolean),
            eventTime: String(booking.eventTime || ""),
            wilaya: String(booking.wilaya || ""),
            venue: String(booking.venue || ""),
            notes: String(booking.notes || ""),
            portalCode: String(booking.portalCode || ""),
            updatedAt: FieldValue.serverTimestamp(),
          },
          { merge: true }
        );
      }
    } catch (lookupErr) {
      console.warn("Lookup digest sync notice:", lookupErr?.message || lookupErr);
    }
  }

  if (booking.status !== "new" || booking.ownerSmsNotifiedAt) continue;

  const dates = Array.isArray(booking.eventDates) && booking.eventDates.length
    ? booking.eventDates.join(" • ")
    : (booking.eventDate || "—");

  const body = [
    "Ibra Production — حجز جديد",
    `رقم الحجز: #${bookingId}`,
    `العريس: ${booking.groomName || "—"}`,
    `العروس: ${booking.brideName || "—"}`,
    `الهاتف: ${booking.phone || "—"}`,
    `الإيميل: ${booking.email || "—"}`,
    `المناسبة: ${booking.eventType || "—"}`,
    `التواريخ: ${dates}`,
    `الوقت: ${booking.eventTime || "—"}`,
    `الولاية: ${booking.wilaya || "—"}`,
    `المكان: ${booking.venue || "—"}`,
    `الخدمة: ${booking.serviceId || "—"}`,
    `الباقة: ${booking.packageId || "—"}`,
    `الملاحظات: ${booking.notes || "—"}`
  ].join("\n");

  if (!bar9Ready) {
    waiting++;
    await bookingDoc.ref.update({
      ownerSmsStatus: "waiting_provider",
      ownerSmsLastError: "Bar9 credentials/template/owner phone are not configured."
    });
    continue;
  }

  try {
    const result = await sendBar9(body);
    await bookingDoc.ref.update({
      ownerSmsNotifiedAt: FieldValue.serverTimestamp(),
      ownerSmsStatus: result.data?.status || "queued",
      ownerSmsMessageId: result.data?.id || null,
      ownerSmsCostCredits: result.data?.cost_credits ?? null,
      ownerSmsLastError: FieldValue.delete()
    });
    newBookings++;
  } catch (error) {
    failed++;
    await bookingDoc.ref.update({
      ownerSmsStatus: "failed",
      ownerSmsLastError: error?.message || "Bar9 send failed."
    });
  }
}

// =========================================================
// AUTOMATION QUEUE
// =========================================================
const snapshot = await db.collection("automationQueue")
  .where("status", "==", "queued")
  .limit(50)
  .get();

const smsReady = bar9Ready;

for (const item of snapshot.docs) {
  const data = item.data();

  if (data.type === "whatsapp_manual") {
    await item.ref.update({ status: "ready", processor: "github-actions", processedAt: FieldValue.serverTimestamp() });
    continue;
  }

  if (!["status_change", "event_reminder", "payment_due"].includes(data.type)) {
    await item.ref.update({ status: "ignored", processor: "github-actions", processedAt: FieldValue.serverTimestamp() });
    continue;
  }

  if (!smsReady) {
    waiting++;
    await item.ref.update({
      status: "queued",
      lastError: "Bar9 credentials/template/owner phone are not configured.",
      updatedAt: FieldValue.serverTimestamp()
    });
    continue;
  }

  const body = String(data.message || "").trim();

  if (!body) {
    failed++;
    await item.ref.update({ status: "failed", lastError: "Missing phone or message.", updatedAt: FieldValue.serverTimestamp() });
    continue;
  }

  try {
    const result = await sendBar9(body);
    sent++;
    await item.ref.update({
      status: result.data?.status || "queued",
      provider: "bar9",
      messageId: result.data?.id || null,
      costCredits: result.data?.cost_credits ?? null,
      sentAt: FieldValue.serverTimestamp()
    });
  } catch (error) {
    failed++;
    await item.ref.update({ status: "failed", provider: "bar9", lastError: error?.message || "SMS sending failed.", updatedAt: FieldValue.serverTimestamp() });
  }
}

console.log(JSON.stringify({
  newBookings,
  crmSynced,
  pushSent,
  checked: snapshot.size,
  sent,
  failed,
  waiting,
  timestamp: new Date().toISOString()
}));
