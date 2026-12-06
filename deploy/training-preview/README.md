# Hospital exchange training portal

The training chart uses Firestore for each staff member's saved copy. In this preview Cloud Run supplies the server's credentials through the attached service account. Google Identity-Aware Proxy (IAP) controls who can open the site. Heart and Soul still verifies each Firebase login and clinical role.

## One-time setup

1. Use a separate billed Firebase project for fictional records. Enable Cloud Build, Artifact Registry, Cloud Run, IAP, Firebase Authentication (Email/Password) and Firestore. Create the default Firestore database, register a web app and create a Docker repository named `portal` in the preview region. For testers in the project’s Google Workspace organization, use the Google-managed IAP client.
2. Apply the repository's Firestore rules and indexes to the preview project. Disable public sign-up. Create a test staff login in Firebase Authentication and its corresponding `users/{uid}` staff profile with `active: true`, `role: nurse` and a display name. Use synthetic staff and chart data.
3. Create the runtime service account `portal-training` in the preview project and grant it `roles/datastore.user` there. Create a separate build identity named `preview-build` with the Cloud Build Service Account role in the training project. The project operator deploys the resulting image. The service uses its attached identity without a key file.

## Release a committed version to training

From a checkout of the commit to release, set `PREVIEW_WEB_API_KEY` and `PREVIEW_WEB_APP_ID` to the public web configuration for Firebase project `heart-soul-training-716694`. Run `bash deploy/training-preview/build.sh`. The build takes its files from that commit and stamps the image with its Git revision. The script prints the command to update the existing training service's image, preserving its Epic settings and access controls. After deployment, open `/api/version` in the signed-in training session and compare the commit and build ID.

The existing training service uses IAP, the training runtime service account, and the training Firebase project and storage bucket. For initial provisioning, configure the production-independent service with IAP enabled and grant access as described below. Its runtime settings include `NEXT_PUBLIC_PREVIEW_IAP=true` and the training Firebase project ID and bucket.

## Epic test connection and chart filing

Set `EPIC_SANDBOX_CLIENT_ID` and `EPIC_SANDBOX_REDIRECT_URI` on the training service. Register the exact HTTPS address ending in `/admin/epic-notes` with the same non-production Epic application. Keep the existing values when updating an image.

An administrator can view the saved example under **Administration → Epic clinical notes**. To file retrieved records, start from **Clients → Import clinical notes from Epic** or from the selected chart’s **Documents** tab. After the patient approves sharing in Epic, the portal checks the patient identity, files readable text notes, and returns to Documents. An identical import reuses the filed notes. A changed note creates a separate version. **Recent imports** shows administrators the latest 20 successful filings with counts for new, previously filed, and unavailable attachments. Charts created by earlier versions retain their last recorded import.

## Grant access and verify the chart

In the preview project's Cloud Run console, grant the IAP service agent the **Cloud Run Invoker** role on this service. Under the service's IAP policy, give only the intended Google accounts or group **IAP-secured Web App User** access. For testers outside the Google Cloud organization, configure the IAP OAuth client for external users. Add the hosted service hostname to the preview project's Firebase Authentication authorized domains.

1. Open the service URL in a signed-out browser. Confirm Google requests sign-in and an uninvited account cannot reach the portal.
2. As an invited tester, sign into Heart and Soul with the preview staff login. Open `/admin/clients/training`, pull the fictional discharge summary and save it.
3. Reload the chart and open the saved summary. Confirm a second test nurse starts with a separate copy and that the saved document is in the preview project's `dischargeTrainingCharts` collection.

[Google's IAP configuration guide](https://docs.cloud.google.com/run/docs/securing/identity-aware-proxy-cloud-run) · [Cloud Run service identity](https://docs.cloud.google.com/run/docs/securing/service-identity)
