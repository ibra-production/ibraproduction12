import crypto from "node:crypto";
import { FieldValue, getFirestore } from "firebase-admin/firestore";
import { initFirebaseAdmin } from "./lib/firebase-admin.mjs";

/**
 * Phase 1: Non-destructive backfill of:
 *   1. publicAvailability/{date}
 *   2. availabilityLocks/{date}__s{slotIndex}
 *   3. bookingLookups/{hmacDigest} (requires LOOKUP_HMAC_SECRET)
 *
 * Uses Google ADC by default (no Service Account JSON required), Firebase Emulator, or optional JSON.
 * Strictly read-only on `bookings` (never edits or deletes any existing booking).
 * Supports --dry-run flag to inspect planned writes without modifying Firestore.
 */

const isDryRun = process.argv.includes("--dry-run");
const hmacSecret = String(process.env.LOOKUP_HMAC_SECRET || "").trim();

const { app, projectId, mode } = initFirebaseAdmin();
console.log(`Initialized Firebase Admin (${mode}) for project ${projectId}`);

const db = getFirestore(app);

const normalizePhone = (value) => {
  const digits = String(value || "").replace(/[^0-9]/g, "");
  if (digits.startsWith("213") && digits.length >= 12) return "0" + digits.slice(3);
  if (digits.length === 9 && !digits.startsWith("0")) return "0" + digits;
  return digits;
};

const computeLookupDigest = (secret, phone, code) => {
  return crypto
    .createHmac("sha256", secret)
    .update(`${normalizePhone(phone)}:${String(code || "").trim().toUpperCase()}`)
    .digest("hex");
};

const extractDates = (booking) => {
  const raw = Array.isArray(booking.eventDates) && booking.eventDates.length > 0
    ? booking.eventDates
    : booking.eventDate
      ? [booking.eventDate]
      : [];
  return Array.from(
    new Set(
      raw
        .map((d) => String(d || "").trim())
        .filter((d) => /^\d{4}-\d{2}-\d{2}$/.test(d))
    )
  ).sort();
};

async function main() {
  console.log(`Starting Phase 1 safe backfill (dryRun=${isDryRun})...`);
  const bookingsSnap = await db.collection("bookings").get();
  console.log(`Loaded ${bookingsSnap.size} bookings.`);

  const dateMap = new Map();
  const locksToWrite = [];
  const lookupsToWrite = [];

  for (const docSnap of bookingsSnap.docs) {
    const b = docSnap.data();
    const bookingId = docSnap.id;
    const status = String(b.status || "new").trim();
    const wilaya = String(b.wilaya || "").trim();
    const dates = extractDates(b);

    // 1) Collect active availability slots (ignore cancelled bookings)
    if (status !== "cancelled") {
      for (const date of dates) {
        if (!dateMap.has(date)) {
          dateMap.set(date, {
            date,
            bookings: [],
            wilayaCounts: {},
          });
        }
        const entry = dateMap.get(date);
        const slotIndex = entry.bookings.length + 1;
        entry.bookings.push({ bookingId, wilaya, slotIndex });
        if (wilaya) {
          entry.wilayaCounts[wilaya] = (entry.wilayaCounts[wilaya] || 0) + 1;
        }
        locksToWrite.push({
          lockId: `${date}__s${slotIndex}`,
          data: {
            date,
            wilaya: wilaya || "",
            slotIndex,
            bookingId,
            active: true,
            createdAt: FieldValue.serverTimestamp(),
          },
        });
      }
    }

    // 2) Prepare HMAC bookingLookups if LOOKUP_HMAC_SECRET is configured
    if (hmacSecret) {
      const cleanPhone = normalizePhone(b.phone);
      const clientCode = String(b.clientCode || b.barcode || "").trim().toUpperCase();
      const shortCode = `IBRA-C-${bookingId.slice(-8).toUpperCase()}`;
      const candidateCodes = Array.from(new Set([clientCode, shortCode, bookingId.toUpperCase()].filter(Boolean)));

      if (cleanPhone.length >= 8) {
        for (const code of candidateCodes) {
          const digest = computeLookupDigest(hmacSecret, cleanPhone, code);
          lookupsToWrite.push({
            digest,
            data: {
              bookingId,
              clientCode: clientCode || shortCode,
              status,
              eventDates: dates,
              eventTime: String(b.eventTime || ""),
              wilaya,
              venue: String(b.venue || ""),
              notes: String(b.notes || ""),
              portalCode: String(b.portalCode || ""),
              updatedAt: FieldValue.serverTimestamp(),
            },
          });
        }
      }
    }
  }

  console.log(`Prepared ${dateMap.size} publicAvailability docs, ${locksToWrite.length} availabilityLocks docs, ${lookupsToWrite.length} bookingLookups docs.`);
  if (!hmacSecret) {
    console.warn("LOOKUP_HMAC_SECRET is not set: skipped generating bookingLookups digests.");
  }

  if (isDryRun) {
    console.log("Dry run complete. No Firestore documents were written.");
    return;
  }

  const batchSize = 400;
  let ops = [];

  const flushBatch = async () => {
    if (!ops.length) return;
    const batch = db.batch();
    for (const op of ops) {
      batch.set(op.ref, op.data, { merge: true });
    }
    await batch.commit();
    ops = [];
  };

  for (const [date, entry] of dateMap.entries()) {
    const existingAvail = await db.collection("publicAvailability").doc(date).get();
    const existingMax = existingAvail.exists ? Number(existingAvail.data()?.maxCapacity || 1) : 1;
    const existingBlocked = existingAvail.exists ? Boolean(existingAvail.data()?.blocked) : false;
    const bookedCount = entry.bookings.length;
    const maxCapacity = Math.max(existingMax, bookedCount, 1);

    ops.push({
      ref: db.collection("publicAvailability").doc(date),
      data: {
        date,
        bookedCount,
        maxCapacity,
        blocked: existingBlocked,
        wilayaCounts: entry.wilayaCounts,
        lastBookingId: entry.bookings[entry.bookings.length - 1]?.bookingId || "",
        updatedAt: FieldValue.serverTimestamp(),
      },
    });
    if (ops.length >= batchSize) await flushBatch();
  }

  for (const lock of locksToWrite) {
    ops.push({
      ref: db.collection("availabilityLocks").doc(lock.lockId),
      data: lock.data,
    });
    if (ops.length >= batchSize) await flushBatch();
  }

  for (const lookup of lookupsToWrite) {
    ops.push({
      ref: db.collection("bookingLookups").doc(lookup.digest),
      data: lookup.data,
    });
    if (ops.length >= batchSize) await flushBatch();
  }

  await flushBatch();
  console.log("SUCCESS: Safe Phase 1 backfill completed without modifying bookings.");
}

main().catch((err) => {
  console.error("Backfill failed:", err?.message || err);
  process.exit(1);
});
