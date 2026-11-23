import { verifyFirebaseAdminConnection } from "./lib/firebase-admin.mjs";

/**
 * Verifies actual Firebase Admin authentication & permissions against the target project
 * without requiring FIREBASE_SERVICE_ACCOUNT_JSON.
 */
async function main() {
  const report = await verifyFirebaseAdminConnection();
  console.log(JSON.stringify(report, null, 2));

  if (!report.ok) {
    console.error("\nFirebase Admin target-project verification FAILED.");
    if (report.runtimeHostProjectId && report.runtimeHostProjectId !== report.projectId) {
      console.error(
        `Hint: Runtime ADC belongs to host project "${report.runtimeHostProjectId}", which differs from target "${report.projectId}".`
      );
    }
    console.error(
      "On your authorized workstation/Cloud Shell (no Service Account JSON required), run:\n" +
        "  gcloud auth application-default login\n" +
        `  gcloud auth application-default set-quota-project ${report.projectId}\n` +
        "Or deploy Backend / Cloud Functions v2 inside project " +
        report.projectId +
        " or configure Workload Identity Federation."
    );
    process.exit(1);
  }
}

main().catch((err) => {
  console.error("Auth check failed:", err?.message || err);
  process.exit(1);
});
