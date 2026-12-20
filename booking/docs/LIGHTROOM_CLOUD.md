# Lightroom Cloud for Pixel Blaster Media

The photographer can edit on an iPad while the booking system moves the JPEGs in both directions. This pilot is disabled by default. The offline demo does not contact Adobe, Fotello or the booking site.

## Private review for real shoots

Use `LIGHTROOM_SYNC_ENABLED=studio` to give the configured Pixel Blaster photographer a private Lightroom section on the booking’s **Photos** tab. The same operator can search Settings for Lightroom Cloud. The Adobe account and grant from the iPad test carry over.

1. Open a confirmed, shot or editing booking. Pick **one set per booking**. Select visible download-enabled iGUIDE photos, choose finished JPEGs on this device, or use the whole eligible Fotello batch ordered in the booking system. The source remains fixed once sent. Confirm the booking and your selection first. Keep the tab open during device uploads.
2. Tap **Send to Lightroom**. The background worker handles the transfer and checks for edits every five minutes. In **Recently Added** on the iPad edit the same photos, mark finished images as Picks and let Adobe sync. A custom folder is optional.
3. Return to **Photos → Lightroom Cloud**. **Check now** runs another pass. When the selected set is complete, review the thumbnails and download full-size JPEGs. Only currently linked Picks are available. Further edits can return a newer version. The client gallery, delivery, payments and notifications are unchanged. Download any edits you want to keep outside Lightroom before marking the booking delivered.
4. Automatic Fotello import is a separate opt-in in Settings for future orders and uses the whole batch. Leave it off to choose your own source. Lightroom never places a Fotello order.

### Private review configuration

Use the same Adobe configuration and existing Lightroom tables described below. For studio mode, provision a dedicated private Supabase Storage bucket named `pbm-lightroom-private-v1`, JPEG only, 33,554,432 bytes per object. Keep anonymous and authenticated access to its objects denied. Verify bucket privacy, signed create-only upload and CORS, a complete byte-for-byte read through the server, duplicate rejection and a failed anonymous download using temporary synthetic images before activation. The site checks the bucket settings before use. Only the server can read Picks, after validating the current operator, Adobe account, booking, property and owner. Device uploads use a signed PUT to a unique source path scoped to the same identities. Signed upload URLs must stay private until expiry.

This mode supports 100 photos per booking, each up to 32 MiB and subject to JPEG decoder limits. Lightroom receives the album address and the selected images, which can include EXIF. Private originals from device uploads and returned versions use Supabase space and remain stored until explicitly removed. Monitor storage usage and manage retention for abandoned uploads and prior edits. No automatic deletion runs. Pausing or switching back to `test` stops new sync work after any in-flight calls. It leaves stored files and existing grant in place. Use the same grant, environment and project on resumption.

The private review mode has no release or publishing operations. Leave all photo-finals flags and attestations unchanged. The separate `true` setting below is only for the independently certified photo-finals workflow.

## Photo-finals workflow

1. In **Settings → All connections → Lightroom Cloud**, connect the same Adobe account used by Lightroom on the iPad. Lightroom needs cloud sync and enough storage for full originals.
2. Choose **Turn on automatic import** once to include future eligible batches that you submit through the booking site's Fotello editor. The last confirmed shot queues the batch. Once Fotello has accepted all the orders, the booking page can close. The worker waits for the individual edits and copies their original-resolution JPEGs to a private album named for the property. Normal Fotello submission still has its own explicit charge confirmation.
3. For an earlier batch with individual edit receipts, open **Bookings → Photos → Your uploads & approvals** and choose **Sync Fotello shots**. For manual work, first upload finished JPEGs, select them and choose **Sync selected photos**. A booking uses a single source and one album. An old Fotello listing linked by URL alone has no individual edit receipts. Use its finished JPEGs for that case. iGUIDE preview images and RAW exposures are outside this flow.
4. Open **Recent Imports** on the iPad or find the linked project under **Connections** if Lightroom shows it. Retouch the original imported images and flag the finished ones as **Picks**. Custom order is optional and only the linked project’s order can sync. Allow the iPad to finish cloud sync. Only Picks among the exact photos sent by this booking return. Adding another camera roll image to the album does not import it.
5. The worker requests full-size JPEGs. **Select for review** loads the returned versions in Lightroom's saved custom order when available, with original order as the fallback. Check the order and content before preparing and approving the gallery. Delivery, publishing and notifications remain separate actions.

Changes to a picked photo can bring back another private version. Removing a flag excludes it from the next Lightroom selection. Earlier private versions and a selection already under review stay intact. After changing flags, wait for a fresh check and select the returned set again. Creating a release stops the pilot for that booking.

## Controls and limits

- Only the configured Pixel Blaster Media owner or admin can connect and sync. Bookings must be confirmed, shot or editing, with an active property and an eligible private photo workspace.
- Automatic import handles new submissions by that operator. It never scans historical bookings. Turning it off leaves current jobs alone. If the final receipt could not be queued, start sync manually from Photos. Do not resubmit a Fotello order to start Lightroom.
- The existing authenticated integration scheduler runs every five minutes. Each pass handles a bounded amount of work and up to four due bookings. Large batches, busy queues, Adobe rendering and device sync can take several passes. **Check now** schedules a pass for one booking. **Pause sync** stops future work. An in-flight operation may finish.
- A private batch allows up to 100 versions and 1 GiB in total, including source versions held by the site, returned edits and revisions. Each JPEG must be at most 32 MiB and pass the existing photo ingest checks. Keep headroom for edits. Fotello orders can exceed these pilot limits.
- Album and asset IDs are generated before the first upload. The service saves checkpoints, checks server-side membership, verifies the source and rereads picks after a render. Download URLs and access tokens stay out of the booking journal. The original JPEG can include EXIF metadata and the album title contains the address.
- A missing album, changed account or record, invalid JPEG, or access issue can pause a job. Repeated provider errors back off, then pause. Resolve the reported issue and resume with the same account. Disconnect clears the saved credentials and pauses syncs. Adobe retains its copies. Revoke the app in Adobe to remove its grant.

## Try it on the iPad with sample images

Use `LIGHTROOM_SYNC_ENABLED=test` for the initial Adobe connection. It requires the callback, private tables, operator and server credentials described below. The test can run before enabling private booking storage or the Fotello editor. Leave the booking and photo-storage flags off. With this value the booking endpoints and scheduled sync stay disabled. Neither a booking ID nor an image source can be supplied to the test.

1. Go to **Settings → All connections → Lightroom Cloud** and connect the iPad's Adobe account. Choose **Send 3 test images** once. The first click creates a real album in that Adobe account with three synthetic JPEGs (3200 × 2000). Retries resume the same album.
2. Open **Recent Imports** on the iPad. Crop a card and flag only green and blue as Picks. If you can see the linked project in **Connections**, you can also try moving green ahead of blue. Let Lightroom sync. Return to the test page. It checks while visible for up to 20 minutes. Use **Check for edits** if you closed the page or want to check again.
3. Confirm the previews show both Picks, the correct crop and new dimensions. Expect green first only if the linked project reports that custom order. The server validates the full-size JPEGs and sends small previews only to this page. The account row stores progress, never image bytes. Only the three generated asset IDs are eligible. Remove the sample album and originals in Lightroom yourself once finished. If you want to start over with a new album, disconnect and reconnect.

Adobe displays [project albums](https://developer.adobe.com/lightroom/lightroom-api-docs/getting-started/manage-content/) for recognized partners under Connections. A development app may only surface the individual images in Recent Imports. Editing or flagging those same images works without a custom folder. Do not re-import them.

The app checks for a [current full-size JPEG](https://developer.adobe.com/lightroom/lightroom-api-docs/getting-started/read-generate-renditions/) before requesting a new one. Lightroom can update server metadata during generation. The sync uses user updates and develop settings to detect edits, rechecks flags and order before saving, and waits up to ten minutes before retrying a missing export.

This checks Adobe authorization and the two-way photo transfer. The private booking storage and scheduled workflow still require separate verification before enabling booking sync.

## Adobe setup and separate photo-finals activation

1. Confirm user-authenticated Lightroom API access in the [Adobe Developer Console](https://developer.adobe.com/console/). A Lightroom subscription alone does not establish API access. Request access from Adobe if Lightroom is absent. The integration needs album and asset creation, master upload, album reads with pick filtering and full-size rendition generation and retrieval.
2. Register the production callback `https://pixelblastermedia.com/api/admin/lightroom/callback` for a web OAuth client. It must match the canonical `NEXT_PUBLIC_APP_URL`. While the project is in development, save the iPad account's Adobe email under **Beta users**. Adobe sends no beta invitation. The booking app requests the five Lightroom Services permissions shown in the console, `offline_access`, `lr_partner_apis`, `lr_partner_rendition_apis`, `AdobeID` and `openid`. Do not paste keys, tokens or authorization URLs into chat or logs.
3. Verify the existing [private photo pipeline](../PHOTO_FINALS_PRODUCTION.md), private object storage, current schema, production checks, scope allowlist and authenticated cron. The operator attestation must reflect completed checks. Set the precise booking and property tuple for the first pilot. [Fotello setup](./FOTELLO_BOOKING_EDITOR.md) is required for that source.
4. On an existing database, apply just `supabase/migrations/20261219170000_lightroom_cloud.sql` after the earlier migrations. The generated setup file is for an empty database. The two new tables restrict reads and writes to the service backend. Store the encryption key independently from the database.
5. Set server variables `LIGHTROOM_CLIENT_ID`, `LIGHTROOM_CLIENT_SECRET`, `LIGHTROOM_OPERATOR_ID` (the studio admin's profile UUID) and `LIGHTROOM_TOKEN_KEY` (a private random 32-byte key encoded as 64 lower-case hex digits). Use the booking project's Production environment for the canonical callback and mark the secret and token key as Sensitive. Omit `LIGHTROOM_SCOPES`. An existing explicit list must match the five console permissions. Use `LIGHTROOM_SYNC_ENABLED=test` for sample images. Switch to `LIGHTROOM_SYNC_ENABLED=true` only after the private booking pipeline is ready and authorized. Use a separate app and key per environment. The scheduled route requires a 32–512 byte ASCII `CRON_SECRET`.
6. Deploy the booking app, authorize the iPad account and start a test with a private sample booking and three distinct, non-client JPEGs. Leave automatic Fotello import off until that test succeeds. Test an obvious crop and exposure change, reorder, flag two photos, close the website, wait for the scheduled worker and compare pixels, dimensions, order and counts in private review. Change a Pick and verify a new version. Confirm the realtor sees nothing and another booking cannot access either file. Run another scheduled pass to check idempotence. Test the Fotello path using already submitted individual edits when available.
7. For rollback, disable the flag and redeploy. Keep the journal for recovery. Disconnect before rotating the encryption key and reauthorize the same Adobe account afterward.

## Optional command-line rehearsal

Run `node scripts/verify-lightroom-cloud.mjs` for the offline rehearsal. The script generates three 3200 × 2000 colour cards. It writes two simulated cropped JPEGs, in a different order, to a new private temporary directory.

For an authorized live Adobe test, use the entitled client ID and a short-lived user access token for the test Lightroom account in the process environment as `LIGHTROOM_CLIENT_ID` and `LIGHTROOM_TEST_ACCESS_TOKEN`. Run `node scripts/verify-lightroom-cloud.mjs --adobe-test` once. It creates a real sample album in that account. Open the album on the iPad, crop one card, reorder and flag two cards. The script checks for up to 20 minutes and saves the returned JPEGs locally. Verify their order and the crops. This trial uses Adobe storage and leaves the album and originals in the test account. It does not use the booking database or Fotello. Production runs through OAuth and the durable queue separately.

## Local verification

Run from the booking app with its dependencies installed.

- `node --test tests/lightroom-cloud.test.mjs` exercises Adobe-shaped responses, simulated single and bracketed Fotello shots, real JPEG validation, interrupted uploads, selection changes, duplicates, order and OAuth protections.
- `npm run test:postgres:finals-postgrest` uses the existing disposable PostgreSQL 17 and PostgREST fixture. It tests the admin route, real job table, competing workers, pause and resume, new submission opt-in, disconnection, authorization and private review. The media bucket and Adobe and Fotello services are simulated. Set `POSTGRES_BIN`, `PF_CHROME_PATH` and `PF_PLAYWRIGHT_MODULE` for local tools. Put PostgREST on PATH.
- `npm run test:postgres:finals-http` also checks ingest, recovery and isolation through the local SQL adapter without PostgREST.

Adobe references include the [Lightroom v2 API specification](https://github.com/AdobeDocs/lightroom-public-apis/blob/main/static/swagger.json), [Lightroom API introduction](https://developer.adobe.com/lightroom/lightroom-api-docs/getting-started/) and [Adobe user authentication](https://developer.adobe.com/developer-console/docs/guides/authentication/UserAuthentication/ims).
