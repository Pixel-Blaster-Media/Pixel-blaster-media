# Fotello in Booking → Photos

This pilot is limited to Pixel Blaster Media studio admins on confirmed, shot or editing bookings. The server checks the current organization, booking, property, origin and access on every request. It never writes to the realtor gallery, sends email, creates an order or marks a listing delivered. The older test client is independent.

## Activation

1. Apply only `supabase/migrations/20261218171000_booking_fotello_sessions.sql` to the target database. The generated `supabase/setup.sql` is for empty databases.
2. Verify that the studio's Fotello team key is available in Settings → Connections. The PBM-only `FOTELLO_API_KEY` fallback applies if no key is stored. The strict lookup stops on a credential-store failure.
3. Set server variable `FOTELLO_BOOKING_EDITOR=review` for the first deployment. Open an eligible test booking, link a finished Fotello listing using its dashboard URL or ID and check the reported count. Confirm the listing address in Fotello. Download links are private bearer links valid for about an hour. Do not paste them into public deliverables.
4. To allow new work, set `FOTELLO_BOOKING_EDITOR=edit` and redeploy. On an unlinked test booking, choose a small supported bracket. Confirm grouping and settings. Uploading sends originals directly to Fotello. Starting a listing uses a credit or pay-as-you-go billing, and edits are subject to plan limits. Only confirm a paid test when authorized.
5. To stop new work, switch to `review`. To hide the panel and block all operations, clear the variable and redeploy. Provider work already accepted can continue. Keep the journal intact.

## Using the pilot

- Link an existing listing for its ZIP and dashboard. A listing linked through the old booking field stays read-only. The v1 API needs a variant ID to retrieve a single finished edit. This pilot records those IDs only for edits it starts.
- New work uses one batch and one new listing per booking. Up to 360 files, 150 MiB each, with 1–20 originals per edit. The browser sorts filenames naturally, inspects local camera time and exposure compensation and suggests consistent brackets. Check every group. Supported camera formats depend on Fotello.
- Keep the tab open during submission. Reopening a draft and choosing the same originals resumes from the last confirmed file. Restarting an interrupted PUT can upload that file again. Discarding an unsent draft does not delete remote uploads. After a partial submission confirm only the unsent edits.
- Each paid call reserves a revision before submission. An unresolved receipt blocks more charges. Check the Fotello dashboard for the listing and edit before reconciling with support. Do not erase a reservation or retry a possibly successful charge. A locked edit stops further submissions. No automatic paid retries.
- While the panel is visible, it checks up to five outstanding edits every twelve seconds. Refresh manually after a provider or network error. Use the same Fotello key owner throughout. Finished photos use the final download endpoint to include team automations. Only completed items can be available in a ZIP. Compare the count with the expected edits.
- Download and review privately. To deliver, use the existing finished-photo and approval process separately. No API keys, signed URLs or image bytes are written to the editing journal. It stores filenames, sizes, hashes, settings, IDs and progress.

[Fotello API documentation](https://app.fotello.co/api-docs) · [v1 specification](https://app.fotello.co/api-docs/api-spec.yaml)
