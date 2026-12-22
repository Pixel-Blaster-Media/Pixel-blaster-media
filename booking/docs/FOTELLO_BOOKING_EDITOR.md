# Fotello in Booking → Photos

This pilot is limited to Pixel Blaster Media studio admins on confirmed, shot or editing bookings. The server checks the current organization, booking, property, origin and access on every request. Browsing and selecting photos are private. Adding finished photos changes the shared gallery. Only the separate, confirmed Send action can order new edits. Neither action sends a delivery email or marks a listing delivered.

## Bringing finished photos into a booking

Open **Bookings → Photos** for a confirmed, shot or editing booking. Check the property address.

1. **From Fotello** shows completed edits from this booking. The picker loads small previews first. **Upload my photos** opens the JPEG or ZIP chooser on your device.
2. Tap a photo to skip or include it. Use **Clear** and check just a few, or expand a preview to inspect it. Check the count before pressing **Add to listing**. Only the chosen originals are transferred. The app checks each file, then adds the whole selection together.
3. Review the shared listing gallery. Customers with access can see the changes immediately. The current viewing and download rules still apply. **Undo** withdraws the last addition while its confirmation is on screen. Arrange or hide photos as usual. Delivery and email are separate.

For jobs linked by URL alone, Fotello supplies a ZIP. Use **Prepare full-size ZIP → Download ZIP → Choose ZIP or JPEGs**. The picker can read Fotello's uncompressed Original Size archive directly. Extract JPEGs on the device first if your ZIP uses compression. A manually chosen ZIP must match the property.

Use **Send originals to Fotello** for new editing orders. Billing confirmation stays in that section. **Lightroom Cloud** is optional. Its existing automatic import setting still applies to new orders.

## Finished photo setup

Apply `supabase/migrations/20261222001344_booking_listing_photos.sql` before deploying this version to an existing booking database. This is a new private library alongside the existing Lightroom jobs and Fotello sessions. The gallery and ZIP readers require it even when the picker is disabled. Keep the library and approved files in place on rollback.

The studio uses the existing `LIGHTROOM_OPERATOR_ID` by default. Set `STUDIO_PHOTO_OPERATOR_ID` to designate a photographer independently, or set it to an empty value to disable new direct additions. Keep the designated operator stable for active shoots. The route checks PBM membership, active admin access and the booking's property and owner. It runs without Adobe credentials. Use the JPEG-only private bucket and access checks from [Private review configuration](LIGHTROOM_CLOUD.md#private-review-configuration).

Each JPEG must be at most 32 MiB. The picker accepts up to 360 files per batch and the shared gallery supports up to 1,000 photos. Matching bytes in this booking’s direct additions are deduplicated. Original-size files are checked against their assigned booking, written to private storage and verified before publishing. Keep the immutable `picks/` files referenced by either library. Failed uploads can leave private working files. Investigate orphaned temporary `incoming/` files separately from retained gallery files.

## Fotello activation

1. Verify the Fotello session migration `supabase/migrations/20261218171000_booking_fotello_sessions.sql` is in place. The generated `supabase/setup.sql` is for empty databases.
2. Verify that the studio has a Fotello team key in the integration credential store. The PBM-only `FOTELLO_API_KEY` fallback applies if no key is stored. The strict lookup stops on a credential-store failure.
3. Choose the server setting before deploying the booking app. Use `FOTELLO_BOOKING_EDITOR=review` for existing listings only, or `FOTELLO_BOOKING_EDITOR=edit` for review and new uploads. Both modes keep ordering controls out of realtor accounts.
4. In Bookings, open a confirmed, shot or editing booking and select Photos. For an existing listing, compare its address in Fotello before linking. For new work, choose photos and verify the single and HDR counts. File selection and grouping stay local. Upload sends originals directly to Fotello. The separate confirmation and Send action starts a listing and orders edits. A listing uses one credit. Pay-as-you-go charges may apply when credits run out or a batch exceeds the plan limit. Never confirm a paid test without authorization.
5. To stop new work, switch to `review`. To hide Fotello and block its operations, clear `FOTELLO_BOOKING_EDITOR` and redeploy. The device uploader works independently. Provider work already accepted can continue. Keep the journal intact.

## Choosing photos

1. Open **Bookings → Photos → Send originals to Fotello → Choose photos**. The grid starts with everything checked. **Clear** starts a smaller selection. **Add photos** brings in another folder without changing earlier choices. **Cancel** clears the local selection.
2. In **By edit**, tap a tile to include or skip an entire HDR set or a single shot. Use the expand button to inspect a larger preview. The arrows move between original exposures. The checkbox follows the current view.
3. Switch to **All files** to change individual exposures or use **Join previous** and **Split here**. The checked files stay inside their original groups. An empty set drops out and one remaining exposure becomes a single. Check partial sets before uploading.
4. Check the totals and editing settings. **Upload to Fotello** saves the checked files and groups, then sends only those originals. The upload grid shows which files finished. A separate approval and **Send to Fotello** are still required to order edits.

The browser reads JPEGs and looks for a JPEG preview near the start of RAW and TIFF files. If it cannot display a preview, the filename stays selectable. Preview images and selections stay in this tab while choosing. Reloading a saved draft restores the file list and progress. Reselect the original files to resume missing uploads. You can choose one folder at a time. Uploads resume once the contents of all missing files match the draft.

## Using the pilot

- Link an existing listing for its ZIP and dashboard. A listing linked through the old booking field stays read-only. The v1 API needs a variant ID to retrieve a single finished edit. This pilot records those IDs only for edits it starts.
- New work uses one batch and one new listing per booking. Up to 360 files, 150 MiB each, with 1–20 originals per edit. The browser sorts filenames within each selection, inspects local camera time and exposure compensation and suggests consistent brackets. Separate selections do not automatically form one bracket. Check every group. Supported camera formats depend on Fotello.
- Keep the tab open during submission. Reopening a draft and choosing the same originals resumes from the last confirmed file. Restarting an interrupted PUT can upload that file again. Discarding an unsent draft does not delete remote uploads. After a partial submission confirm only the unsent edits.
- Each paid call reserves a revision before submission. An unresolved receipt blocks more charges. Check the Fotello dashboard for the listing and edit before reconciling with support. Do not erase a reservation or retry a possibly successful charge. A locked edit stops further submissions. No automatic paid retries.
- While the panel is visible, it checks up to five outstanding edits every twelve seconds. Refresh manually after a provider or network error. Use the same Fotello key owner throughout. Finished photos use the final download endpoint to include team automations. Only completed items can be available in a ZIP. Compare the count with the expected edits.
- Download and review privately. Download links grant access for about an hour. To deliver, use the existing finished-photo and approval process separately. No API keys, signed URLs or image bytes are written to the editing journal. It stores filenames, sizes, hashes, settings, IDs and progress.

## Local checks

Use `node --test tests/finished-photos.test.mjs` for the local import, storage, proof and delivery checks. Run `node tests/finished-photos.browser.mjs` in Chromium or `FOTELLO_BROWSER=webkit node tests/finished-photos.browser.mjs` in WebKit. These tests use synthetic photos and intercept network calls.

From `booking`, run `node --test tests/fotello-editor.test.mjs` and `node tests/fotello-photos.browser.mjs`. The latter uses Playwright Chromium and intercepts all requests. For WebKit, run `FOTELLO_BROWSER=webkit node tests/fotello-photos.browser.mjs`. Set `BOOKING_CHROME_PATH` or `BOOKING_WEBKIT_PATH` for a custom browser binary.

[Fotello API documentation](https://app.fotello.co/api-docs) · [v1 specification](https://app.fotello.co/api-docs/api-spec.yaml)
