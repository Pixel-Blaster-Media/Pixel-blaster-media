# Fotello in Booking → Photos

This pilot is limited to Pixel Blaster Media studio admins on confirmed, shot or editing bookings. The server checks the current organization, booking, property, origin and access on every request. It never writes to the realtor gallery, sends email, creates an order or marks a listing delivered. The older test client is independent.

## Activation

1. Apply only `supabase/migrations/20261218171000_booking_fotello_sessions.sql` to the target database. The generated `supabase/setup.sql` is for empty databases.
2. Verify that the studio has a Fotello team key in the integration credential store. The PBM-only `FOTELLO_API_KEY` fallback applies if no key is stored. The strict lookup stops on a credential-store failure.
3. Choose the server setting before deploying the booking app. Use `FOTELLO_BOOKING_EDITOR=review` for existing listings only, or `FOTELLO_BOOKING_EDITOR=edit` for review and new uploads. Both modes keep ordering controls out of realtor accounts.
4. In Bookings, open a confirmed, shot or editing booking and select Photos. For an existing listing, compare its address in Fotello before linking. For new work, choose photos and verify the single and HDR counts. File selection and grouping stay local. Upload sends originals directly to Fotello. The separate confirmation and Send action starts a listing and orders edits. A listing uses one credit. Pay-as-you-go charges may apply when credits run out or a batch exceeds the plan limit. Never confirm a paid test without authorization.
5. To stop new work, switch to `review`. To hide the panel and block all operations, clear the variable and redeploy. Provider work already accepted can continue. Keep the journal intact.

## Choosing photos

1. Open **Bookings → Photos → Fotello → Choose photos**. The grid starts with everything checked. **Clear** starts a smaller selection. **Add photos** brings in another folder without changing earlier choices. **Cancel** clears the local selection.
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

From `booking`, run `node --test tests/fotello-editor.test.mjs` and `node tests/fotello-photos.browser.mjs`. The latter uses Playwright Chromium and intercepts all requests. For WebKit, run `FOTELLO_BROWSER=webkit node tests/fotello-photos.browser.mjs`. Set `BOOKING_CHROME_PATH` or `BOOKING_WEBKIT_PATH` for a custom browser binary.

[Fotello API documentation](https://app.fotello.co/api-docs) · [v1 specification](https://app.fotello.co/api-docs/api-spec.yaml)
