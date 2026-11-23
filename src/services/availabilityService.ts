import {
  collection,
  doc,
  getDoc,
  runTransaction,
  serverTimestamp,
  setDoc,
} from "firebase/firestore";
import { db } from "../firebase";
import { BookingItem } from "../types";

export interface PublicAvailabilityDoc {
  date: string;
  bookedCount: number;
  maxCapacity: number;
  blocked: boolean;
  wilayaCounts?: Record<string, number>;
  lastBookingId?: string;
  updatedAt?: unknown;
}

export interface AvailabilityCheckResult {
  date: string;
  available: boolean;
  bookedCount: number;
  maxCapacity: number;
  remaining: number;
  blocked: boolean;
  source: "publicAvailability" | "bookings_fallback" | "uninitialized";
}

const STRICT_ATOMIC_AVAILABILITY =
  String(
    ((import.meta as ImportMeta & { env?: Record<string, string | undefined> }).env?.VITE_ATOMIC_AVAILABILITY_STRICT) || "false"
  ).toLowerCase() === "true";

export const generateSubmissionId = (): string => {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return `sub_${crypto.randomUUID().replace(/-/g, "")}`;
  }
  return `sub_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 12)}`;
};

export const normalizeDatesList = (
  eventDate?: string,
  eventDates?: string[]
): string[] => {
  const raw =
    Array.isArray(eventDates) && eventDates.length > 0
      ? eventDates
      : eventDate
        ? [eventDate]
        : [];
  return Array.from(
    new Set(
      raw
        .map((d) => String(d || "").trim())
        .filter((d) => /^\d{4}-\d{2}-\d{2}$/.test(d))
    )
  ).sort();
};

const isPermissionDenied = (err: any): boolean => {
  const code = String(err?.code || "").toLowerCase();
  const msg = String(err?.message || "").toLowerCase();
  return code.includes("permission-denied") || msg.includes("missing or insufficient permissions");
};

/**
 * Checks date availability using non-PII `publicAvailability/{date}`.
 * Never exposes customer bookings. Falls back to in-memory admin bookings only if
 * `publicAvailability` rules are not deployed yet during gradual rollout.
 */
export async function checkDateAvailability(
  date: string,
  wilaya?: string,
  adminBookingsFallback: BookingItem[] = []
): Promise<AvailabilityCheckResult> {
  const cleanDate = String(date || "").trim();
  if (!cleanDate) {
    return {
      date: cleanDate,
      available: false,
      bookedCount: 0,
      maxCapacity: 1,
      remaining: 0,
      blocked: false,
      source: "uninitialized",
    };
  }

  try {
    const snap = await getDoc(doc(db, "publicAvailability", cleanDate));
    if (snap.exists()) {
      const data = snap.data() as PublicAvailabilityDoc;
      const bookedCount = Math.max(0, Number(data.bookedCount || 0));
      const maxCapacity = Math.max(1, Number(data.maxCapacity || 1));
      const blocked = Boolean(data.blocked);
      const remaining = blocked ? 0 : Math.max(0, maxCapacity - bookedCount);
      return {
        date: cleanDate,
        available: !blocked && remaining > 0,
        bookedCount,
        maxCapacity,
        remaining,
        blocked,
        source: "publicAvailability",
      };
    }

    // If publicAvailability doc doesn't exist yet, check admin-only in-memory bookings if signed in
    if (adminBookingsFallback.length > 0) {
      const normalizedWilaya = String(wilaya || "").trim();
      const matching = adminBookingsFallback.filter((b) => {
        if (!b || b.status === "cancelled") return false;
        const bWilaya = String(b.wilaya || "").trim();
        if (normalizedWilaya && bWilaya && bWilaya !== normalizedWilaya) return false;
        return normalizeDatesList(b.eventDate, b.eventDates).includes(cleanDate);
      });
      const bookedCount = matching.length;
      return {
        date: cleanDate,
        available: bookedCount === 0,
        bookedCount,
        maxCapacity: 1,
        remaining: bookedCount === 0 ? 1 : 0,
        blocked: false,
        source: "bookings_fallback",
      };
    }

    return {
      date: cleanDate,
      available: true,
      bookedCount: 0,
      maxCapacity: 1,
      remaining: 1,
      blocked: false,
      source: "publicAvailability",
    };
  } catch (err) {
    // Graceful transition if new Firestore rules for `publicAvailability` are not deployed yet
    if (isPermissionDenied(err) && adminBookingsFallback.length > 0) {
      const normalizedWilaya = String(wilaya || "").trim();
      const booked = adminBookingsFallback.some((b) => {
        if (!b || b.status === "cancelled") return false;
        const bWilaya = String(b.wilaya || "").trim();
        if (normalizedWilaya && bWilaya && bWilaya !== normalizedWilaya) return false;
        return normalizeDatesList(b.eventDate, b.eventDates).includes(cleanDate);
      });
      return {
        date: cleanDate,
        available: !booked,
        bookedCount: booked ? 1 : 0,
        maxCapacity: 1,
        remaining: booked ? 0 : 1,
        blocked: false,
        source: "bookings_fallback",
      };
    }

    return {
      date: cleanDate,
      available: true,
      bookedCount: 0,
      maxCapacity: 1,
      remaining: 1,
      blocked: false,
      source: "uninitialized",
    };
  }
}

export interface SubmitAtomicBookingInput {
  submissionId?: string;
  bookingData: Omit<BookingItem, "id" | "createdAt" | "status">;
}

export interface SubmitAtomicBookingResult {
  bookingId: string;
  clientCode: string;
  mode: "atomic_availability" | "idempotent_booking_only";
}

/**
 * Atomically reserves availability slots (`publicAvailability` + `availabilityLocks`)
 * and creates `bookings/{submissionId}` in a single Firestore transaction.
 * Prevents duplicate submissions and concurrent double-booking.
 */
export async function submitAtomicBooking({
  submissionId,
  bookingData,
}: SubmitAtomicBookingInput): Promise<SubmitAtomicBookingResult> {
  const cleanSubmissionId =
    String(submissionId || bookingData.submissionId || "").trim() ||
    generateSubmissionId();
  const cleanDates = normalizeDatesList(bookingData.eventDate, bookingData.eventDates);

  if (cleanDates.length === 0) {
    throw new Error("يرجى تحديد تاريخ واحد صالح على الأقل للمناسبة.");
  }

  const clientCode =
    String(bookingData.clientCode || "").trim() ||
    `IBRA-C-${cleanSubmissionId.slice(-8).toUpperCase()}`;

  const cleanBookingData = Object.fromEntries(
    Object.entries({
      ...bookingData,
      eventDate: cleanDates[0],
      eventDates: cleanDates,
      submissionId: cleanSubmissionId,
      clientCode,
      source: bookingData.source || "web",
      schemaVersion: 1,
    }).filter(([, value]) => value !== undefined && value !== null)
  );

  const wilaya = String(bookingData.wilaya || "").trim();

  try {
    await runTransaction(db, async (tx) => {
      const bookingRef = doc(db, "bookings", cleanSubmissionId);
      const existingBooking = await tx.get(bookingRef);
      if (existingBooking.exists()) {
        // Idempotent success: booking with same submissionId already exists
        return;
      }

      // Read all date availability states first (Firestore transactions require all reads before writes)
      const dateStates: Array<{
        date: string;
        availRef: ReturnType<typeof doc>;
        availSnap: Awaited<ReturnType<typeof tx.get>>;
        nextBooked: number;
        maxCapacity: number;
        lockRef: ReturnType<typeof doc>;
        wilayaCounts: Record<string, number>;
      }> = [];

      for (const date of cleanDates) {
        const availRef = doc(db, "publicAvailability", date);
        const availSnap = await tx.get(availRef);
        const current = availSnap.exists() ? (availSnap.data() as PublicAvailabilityDoc) : null;
        const bookedCount = current ? Math.max(0, Number(current.bookedCount || 0)) : 0;
        const maxCapacity = current ? Math.max(1, Number(current.maxCapacity || 1)) : 1;
        const blocked = current ? Boolean(current.blocked) : false;

        if (blocked || bookedCount >= maxCapacity) {
          throw new Error(`SLOT_UNAVAILABLE:${date}`);
        }

        const nextSlotIndex = bookedCount + 1;
        const lockRef = doc(db, "availabilityLocks", `${date}__s${nextSlotIndex}`);
        const lockSnap = await tx.get(lockRef);
        if (lockSnap.exists()) {
          throw new Error(`SLOT_UNAVAILABLE:${date}`);
        }

        const wilayaCounts = { ...(current?.wilayaCounts || {}) };
        if (wilaya) {
          wilayaCounts[wilaya] = (Number(wilayaCounts[wilaya] || 0) || 0) + 1;
        }

        dateStates.push({
          date,
          availRef,
          availSnap,
          nextBooked: nextSlotIndex,
          maxCapacity,
          lockRef,
          wilayaCounts,
        });
      }

      // Write booking + availability locks + availability counters atomically
      tx.set(bookingRef, {
        ...cleanBookingData,
        status: "new",
        createdAt: serverTimestamp(),
      });

      for (const st of dateStates) {
        tx.set(st.lockRef, {
          date: st.date,
          wilaya,
          slotIndex: st.nextBooked,
          bookingId: cleanSubmissionId,
          active: true,
          createdAt: serverTimestamp(),
        });

        tx.set(
          st.availRef,
          {
            date: st.date,
            bookedCount: st.nextBooked,
            maxCapacity: st.maxCapacity,
            blocked: false,
            wilayaCounts: st.wilayaCounts,
            lastBookingId: cleanSubmissionId,
            updatedAt: serverTimestamp(),
          },
          { merge: true }
        );
      }
    });

    return {
      bookingId: cleanSubmissionId,
      clientCode,
      mode: "atomic_availability",
    };
  } catch (err: any) {
    const msg = String(err?.message || "");
    if (msg.startsWith("SLOT_UNAVAILABLE:")) {
      const takenDate = msg.split(":")[1] || cleanDates[0];
      throw new Error(`عذراً، التاريخ (${takenDate}) تم حجزه بالكامل للتو. يرجى اختيار موعد آخر.`);
    }

    // Gradual compatibility before DRAFT_firestore.rules is deployed:
    // If STRICT_ATOMIC_AVAILABILITY is false and `publicAvailability` returned permission-denied,
    // execute an idempotent booking-only transaction so live bookings do not fail pre-deploy.
    if (!STRICT_ATOMIC_AVAILABILITY && isPermissionDenied(err)) {
      console.warn(
        "publicAvailability rules not active yet; falling back to idempotent booking transaction."
      );
      await runTransaction(db, async (tx) => {
        const bookingRef = doc(db, "bookings", cleanSubmissionId);
        const snap = await tx.get(bookingRef);
        if (snap.exists()) return;
        tx.set(bookingRef, {
          ...cleanBookingData,
          status: "new",
          createdAt: serverTimestamp(),
        });
      });

      return {
        bookingId: cleanSubmissionId,
        clientCode,
        mode: "idempotent_booking_only",
      };
    }

    throw err;
  }
}

/**
 * Releases availability counters when an admin cancels or deletes a booking.
 */
export async function releaseAvailabilityForBooking(
  booking: Pick<BookingItem, "id" | "eventDate" | "eventDates" | "wilaya">
): Promise<void> {
  const dates = normalizeDatesList(booking.eventDate, booking.eventDates);
  const wilaya = String(booking.wilaya || "").trim();

  for (const date of dates) {
    try {
      await runTransaction(db, async (tx) => {
        const availRef = doc(db, "publicAvailability", date);
        const availSnap = await tx.get(availRef);
        if (!availSnap.exists()) return;

        const data = availSnap.data() as PublicAvailabilityDoc;
        const currentBooked = Math.max(0, Number(data.bookedCount || 0));
        const maxCapacity = Math.max(1, Number(data.maxCapacity || 1));

        // Find matching lock slot created for this bookingId if any
        for (let slot = 1; slot <= Math.max(maxCapacity, currentBooked); slot++) {
          const lockRef = doc(db, "availabilityLocks", `${date}__s${slot}`);
          const lockSnap = await tx.get(lockRef);
          if (lockSnap.exists() && lockSnap.data()?.bookingId === booking.id) {
            tx.delete(lockRef);
          }
        }

        const nextBooked = Math.max(0, currentBooked - 1);
        const wilayaCounts = { ...(data.wilayaCounts || {}) };
        if (wilaya && wilayaCounts[wilaya]) {
          wilayaCounts[wilaya] = Math.max(0, Number(wilayaCounts[wilaya]) - 1);
        }

        tx.set(
          availRef,
          {
            bookedCount: nextBooked,
            wilayaCounts,
            updatedAt: serverTimestamp(),
          },
          { merge: true }
        );
      });
    } catch (err) {
      if (!isPermissionDenied(err)) {
        console.warn("Notice releasing availability for date", date, err);
      }
    }
  }
}

/**
 * Admin helper to adjust maxCapacity or blocked flag on a specific date.
 */
export async function updateDateCapacityAdmin(
  date: string,
  maxCapacity: number,
  blocked: boolean
): Promise<void> {
  const cleanDate = String(date || "").trim();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(cleanDate)) {
    throw new Error("تنسيق التاريخ غير صالح.");
  }
  const safeCap = Math.max(1, Math.min(50, Math.floor(maxCapacity)));
  await setDoc(
    doc(db, "publicAvailability", cleanDate),
    {
      date: cleanDate,
      maxCapacity: safeCap,
      blocked: Boolean(blocked),
      updatedAt: serverTimestamp(),
    },
    { merge: true }
  );
}
