import assert from "node:assert/strict";
import { getApps, initializeApp as initializeAdminApp } from "firebase-admin/app";
import { getAuth as getAdminAuth } from "firebase-admin/auth";

/**
 * Phase 1 Emulator Verification Suite
 * Run against Firebase Emulator with DRAFT_firestore.rules (requires JDK 11+ & firebase-tools):
 *   bash scripts/cloudshell-phase1.sh
 * Or manually using a temporary config that points "firestore.rules" to "DRAFT_firestore.rules".
 */

const firestoreHost = process.env.FIRESTORE_EMULATOR_HOST || "127.0.0.1:8080";
const authHost = process.env.FIREBASE_AUTH_EMULATOR_HOST || "127.0.0.1:9099";
const projectId = process.env.GCLOUD_PROJECT || process.env.FIREBASE_PROJECT_ID || "ibra-production-web";

async function checkEmulatorReachable() {
  try {
    const res = await fetch(`http://${firestoreHost}/`);
    return res.ok || res.status === 404 || res.status === 200;
  } catch {
    return false;
  }
}

async function main() {
  const reachable = await checkEmulatorReachable();
  if (!reachable) {
    console.error(
      `Firestore Emulator is not running at http://${firestoreHost}. ` +
        'Run via Google Cloud Shell with: bash scripts/cloudshell-phase1.sh'
    );
    process.exit(2);
  }

  process.env.FIRESTORE_EMULATOR_HOST = firestoreHost;
  process.env.FIREBASE_AUTH_EMULATOR_HOST = authHost;

  console.log("Emulator detected at:", { firestoreHost, authHost, projectId });

  const adminApp = getApps().length ? getApps()[0] : initializeAdminApp({ projectId });
  const adminAuth = getAdminAuth(adminApp);

  const { initializeApp, deleteApp } = await import("firebase/app");
  const {
    getFirestore,
    connectFirestoreEmulator,
    doc,
    getDoc,
    getDocs,
    setDoc,
    updateDoc,
    collection,
    runTransaction,
    serverTimestamp,
  } = await import("firebase/firestore");
  const {
    getAuth,
    connectAuthEmulator,
    createUserWithEmailAndPassword,
    signInWithEmailAndPassword,
    signOut,
  } = await import("firebase/auth");

  const clientApp = initializeApp({
    apiKey: "demo-api-key",
    projectId,
  });
  const db = getFirestore(clientApp);
  const auth = getAuth(clientApp);
  connectFirestoreEmulator(db, firestoreHost.split(":")[0], Number(firestoreHost.split(":")[1]));
  connectAuthEmulator(auth, `http://${authHost}`, { disableWarnings: true });

  // 1. Unauthenticated PII isolation checks
  await signOut(auth).catch(() => {});

  let deniedRead = false;
  try {
    await getDocs(collection(db, "bookings"));
  } catch (err) {
    deniedRead = String(err?.code || "").includes("permission-denied");
  }
  assert.equal(deniedRead, true, "Public client MUST be denied reading bookings");
  console.log("[PASS] Unauthenticated bookings list denied.");

  let deniedLookups = false;
  try {
    await getDoc(doc(db, "bookingLookups", "deadbeef"));
  } catch (err) {
    deniedLookups = String(err?.code || "").includes("permission-denied");
  }
  assert.equal(deniedLookups, true, "Public client MUST be denied reading bookingLookups");
  console.log("[PASS] Unauthenticated bookingLookups read denied.");

  // publicAvailability read MUST be permitted without PII
  await getDoc(doc(db, "publicAvailability", "2026-10-15"));
  console.log("[PASS] Unauthenticated publicAvailability read allowed.");

  // 2. Concurrent atomic transaction test on same date (maxCapacity = 1)
  const testDate = "2026-10-15";
  const attemptBooking = (submissionId) =>
    runTransaction(db, async (tx) => {
      const bookingRef = doc(db, "bookings", submissionId);
      const availRef = doc(db, "publicAvailability", testDate);
      const lockRef = doc(db, "availabilityLocks", `${testDate}__s1`);

      const [bSnap, aSnap, lSnap] = await Promise.all([
        tx.get(bookingRef),
        tx.get(availRef),
        tx.get(lockRef),
      ]);
      if (bSnap.exists()) throw new Error("DUPLICATE_SUBMISSION");
      const bookedCount = aSnap.exists() ? Number(aSnap.data().bookedCount || 0) : 0;
      const maxCapacity = aSnap.exists() ? Number(aSnap.data().maxCapacity || 1) : 1;
      const blocked = aSnap.exists() ? Boolean(aSnap.data().blocked) : false;
      if (blocked || bookedCount >= maxCapacity || lSnap.exists()) {
        throw new Error("SLOT_UNAVAILABLE");
      }

      tx.set(bookingRef, {
        groomName: "Test Groom",
        brideName: "Test Bride",
        phone: "0550000001",
        eventDate: testDate,
        eventDates: [testDate],
        eventTime: "16:00",
        wilaya: "16",
        venue: "Test Venue",
        status: "new",
        submissionId,
        clientCode: `IBRA-C-${submissionId.slice(-8).toUpperCase()}`,
        schemaVersion: 1,
        createdAt: serverTimestamp(),
      });
      tx.set(lockRef, {
        date: testDate,
        wilaya: "16",
        slotIndex: 1,
        bookingId: submissionId,
        active: true,
        createdAt: serverTimestamp(),
      });
      tx.set(availRef, {
        date: testDate,
        bookedCount: 1,
        maxCapacity: 1,
        blocked: false,
        lastBookingId: submissionId,
        updatedAt: serverTimestamp(),
      });
    });

  const results = await Promise.allSettled([
    attemptBooking("sub_race_1"),
    attemptBooking("sub_race_2"),
  ]);
  const fulfilled = results.filter((r) => r.status === "fulfilled").length;
  const rejected = results.filter((r) => r.status === "rejected").length;
  assert.equal(fulfilled, 1, "Exactly 1 concurrent booking must succeed");
  assert.equal(rejected, 1, "Exactly 1 concurrent booking must fail atomically");
  console.log("[PASS] Concurrent double-booking prevented atomically (1 fulfilled, 1 rejected).");

  const winnerId = results[0].status === "fulfilled" ? "sub_race_1" : "sub_race_2";
  let deniedTamper = false;
  try {
    await updateDoc(doc(db, "bookings", winnerId), { status: "confirmed" });
  } catch (err) {
    deniedTamper = String(err?.code || "").includes("permission-denied");
  }
  assert.equal(deniedTamper, true, "Unauthenticated client MUST be denied updating booking status");
  console.log("[PASS] Unauthenticated booking status tamper denied.");

  // 3. Non-admin signed-in user MUST be denied admin operations
  const nonAdminCred = await createUserWithEmailAndPassword(auth, "visitor@example.com", "VisitorPass#123");
  assert.ok(nonAdminCred.user.uid);
  let deniedNonAdminBookingRead = false;
  try {
    await getDocs(collection(db, "bookings"));
  } catch (err) {
    deniedNonAdminBookingRead = String(err?.code || "").includes("permission-denied");
  }
  assert.equal(deniedNonAdminBookingRead, true, "Non-admin user MUST be denied reading bookings");

  let deniedNonAdminServiceWrite = false;
  try {
    await setDoc(doc(db, "services", "svc_test"), { title: "Unauthorized" });
  } catch (err) {
    deniedNonAdminServiceWrite = String(err?.code || "").includes("permission-denied");
  }
  assert.equal(deniedNonAdminServiceWrite, true, "Non-admin user MUST be denied writing services");
  console.log("[PASS] Non-admin authenticated user denied admin reads & writes.");
  await signOut(auth);

  // 4. Owner with Custom Claim admin == true MUST pass admin reads & writes
  const adminUser = await adminAuth.createUser({
    email: "admin@ibraprod.online",
    password: "EmulatorOnlyAdmin#2026",
  });
  await adminAuth.setCustomUserClaims(adminUser.uid, {
    admin: true,
    role: "Owner",
    claimsVersion: 1,
  });

  await signInWithEmailAndPassword(auth, "admin@ibraprod.online", "EmulatorOnlyAdmin#2026");
  const tokenRes = await auth.currentUser.getIdTokenResult(true);
  assert.equal(tokenRes.claims.admin, true, "Emulator admin user must carry admin: true claim");

  const adminBookingsSnap = await getDocs(collection(db, "bookings"));
  assert.equal(adminBookingsSnap.size, 1, "Admin MUST be able to read the atomic booking created earlier");
  await setDoc(doc(db, "services", "svc_test"), { title: "Verified Owner Service", active: true });
  console.log("[PASS] Owner with Custom Claim (admin: true) verified for bookings & services.");

  await deleteApp(clientApp);
  process.exit(0);
}

main().catch((err) => {
  console.error("Verification failed:", err);
  process.exit(1);
});
