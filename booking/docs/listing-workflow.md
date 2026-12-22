# From booking to delivery

This update builds on [Booking photos and realtor delivery](listing-studio-delivery.md). The same booking now connects the studio’s checklist with the realtor’s gallery, edit requests and marketing materials.

## A typical shoot

1. Open **Today → Deliveries**. Select **Review delivery** for the property. Current shoots shows confirmed bookings whose appointment has arrived and shoots in progress. Select **All bookings** to revisit a delivered shoot. Check the street and unit.
2. Upload the edited photographs and approve the private release as usual. For a scan, use the existing booking link and upload from the iGUIDE app. This checklist reads synced assets for the matched booking. It does not pair a phone upload by street address alone.
3. Check the ordered items. Blue Print includes photos, the tour and plans. Radix omits drafted plans unless separately ordered. The Ultimate also checks for two video links. Confirm each clip’s content, any special coverage, the iGUIDE address when flagged, and the expected number of photos yourself. A green photo check means at least one finished photo is visible. A cover alone does not count.
4. Open **Realtor view** to see what is accessible. Review the saved order, hidden photos, disclosures and open requests. The studio can complete or decline a request in **Photos**. Completing a request changes its status. Save the actual edited copy separately before completion.
5. In **Delivery**, review the included files and links. The visible photo count includes approved staged copies. Hidden images are excluded from arranged downloads. Review the destination, CC list and any additional recipients. Use **Send test to myself** to check the email at your signed-in studio address. The test skips CCs, extra addresses, invoices, payment links and client delivery records. The listing link opens the studio preview. A test leaves access and scheduled delivery unchanged.
6. For immediate delivery, set **Realtor access → View & download**. That access setting makes files available immediately. Confirm the selection, order and any flagged coverage in the review checkbox. Choose **Send delivery email** for a complete order, or **Send available media** if part of the order is still in progress.
7. To send later, select **Schedule**. Select **Hold downloads until delivery** to switch an open gallery to previews immediately. With **View only** access, scheduling already includes the hold. Leaving the hold off in an open gallery schedules only the email. A hold cannot recall previously downloaded files or disable links shared outside the booking site.
8. Follow **Listing activity** in the booking’s Delivery tab. Gallery opens, download requests and kit exports are useful signals. Browser events can be missed or grouped together, and they do not prove a file finished saving. A sent email means the mail service accepted it.

## Send the video later

When photos and iGUIDE are ready first, check **Ready now** and **Still to come**. Choose **Send available media**. The email links only to available items and tells the realtor what is coming later. You can also send photos while waiting for iGUIDE. At least one usable media item is required. Resolve any open photo requests before sending.

Add the finished video in **Videos** on the same booking. The link becomes available in the portal with the existing access settings. To notify the realtor, return to **Delivery**, check the links and recipients again, and choose **Send update**. This emails the current set of links, including the earlier media. Re-enter any one-time CCs you want to include. Uploading a video alone sends no email.

The usual billing settings apply to the first delivery. If the studio invoices on delivery, sending available media can request the invoice for the whole booking. Updates reuse an existing invoice. If the files change after scheduling, review the new selection before sending.

## What the delivery email includes

For a synced iGUIDE, use **Send test to myself** to check the email. Each available plan has **Feet** and **Metres** links for the units supplied. Look for the measurement report, custom PDF, ZIP of the custom plans and separate floor JPGs. The email also includes supplied room dimensions and area totals, tour links and iGUIDE sharing tools. Room areas come directly from iGUIDE. The app never estimates square footage by multiplying dimensions.

Download links open the selected file after the realtor signs in. Photos follow the gallery’s current order and visibility. Tours can include photo spheres and an offline copy when supplied. Offline copies can contain original photos, so the app withholds them when the gallery is hidden or edited, and checks for a matching published gallery at download time.

If iGUIDE is unavailable, the email can still go out with the synced files. If a release or format arrives later, use **Send update** to share it. Previous messages stay as sent.

## What the realtor can do

- **Get ready to list** shows the available ZIPs, unbranded tour link, plans and published website. Numbered downloads follow each gallery’s saved order and skip hidden photos. MLS sizing remains provisional. An external ZIP with no individual photographs retains its provider’s filenames.
- Open a photo to mark it as a favourite or request an edit. The request stays with the image across reordering. Restore a hidden photo to see its preview. A replacement release has its own photo IDs.
- If staging requests are enabled, use **Suggest room groups** on the approved gallery. The browser compares colours and visual patterns locally. Check the suggested angles, select three to five views of the same room and choose the room and style. A single image is also supported. Saving a style is optional. Only the authorized studio operator can spend credits and approve copies.
- **Marketing kit** uses up to five visible favourites, falling back to visible gallery order if none are selected. Pick the lead photo, colour and occasion. Add date and time for an open house. Check the contact information, any published highlights and the staging labels in the preview. The kit supports Instagram and Facebook images, a story, a letter-size PDF and a silent vertical slideshow. Use at least two pictures for a reel. Keep the page open while it records. The browser chooses MP4 or WebM when supported.
- Exports run on the device and require current download access. The site rechecks the saved selection before export. Nothing posts to social media automatically. View-only access keeps the existing proof and request controls without enabling downloads or the kit.

## Scheduling and recovery

The scheduler uses Toronto time with a default of 8 AM tomorrow. It rejects ambiguous and missing times around daylight saving changes. The existing cron runs every five minutes. An approved delivery is eligible at or after its chosen time. A busy queue can add delay.

A booking has one active delivery. Before sending, the worker checks the approver, order, recipients, permissions, outstanding requests, gallery release, layout and linked assets. A change that invalidates approval pauses delivery. Cancel a pending schedule before changing it. A paused delivery needs fresh approval. Emails link to the booking and authenticated downloads, so a later layout change affects subsequent downloads.

A hold keeps downloads closed if you cancel or the checks fail before release. Cancel a scheduled hold before opening downloads manually. After a pause, review the files and schedule again, or explicitly reopen access to send now.

The worker checks the app URL, organization mail settings, sender, reply-to address if supplied, and presence of mail credentials. It also prepares the message before starting delivery billing. These checks cannot verify provider acceptance. Existing billing timing and verified email routes still apply. The invoice can be created and downloads opened before the email provider responds. If sending then fails, check both access and billing before retrying. If a provider outcome is uncertain, check the provider’s records in the correct account before marking **Verified sent** or **Verified unsent**. The worker quarantines abandoned sends after 15 minutes. It does not automatically retry uncertain sends.

Pixel Assistant prepares its own review from the saved booking. A gallery needing confirmation, a missing item, a pending send or a coverage question takes the operator to Delivery. A changed confirmation cannot send an older selection.

## Rollout

1. Follow the existing private media, iGUIDE, approved editing and shared gallery setup. On an existing database apply missing migrations in order after the earlier migrations, including `supabase/migrations/20261217194000_listing_workflow.sql` and then `20261217203000_delivery_approval.sql`. Review any pending sends again after the update. The generated `supabase/setup.sql` is for a fresh database. The new tables are private to the server. Keep the service key server-side.
2. Verify the HTTPS `NEXT_PUBLIC_APP_URL`, organization email settings, Resend credentials and `EMAIL_FROM`, and the organization’s billing configuration. Check the iGUIDE booking link and release sync separately. Existing media and paid editing controls remain in effect.
3. For studio push alerts, configure the existing VAPID keys and subscribe the studio devices. With automation enabled the worker checks recent confirmed and active shoots in small batches and alerts the studio once when media is ready for review. Availability of files never authorizes an email.
4. The default is `LISTING_DELIVERY_AUTOMATION=false`. For scheduling and readiness checks, verify the existing five-minute `/api/cron/integration-outbox` job and a random server-side `CRON_SECRET` of 32–512 characters. Enable `LISTING_DELIVERY_AUTOMATION=true` after verification. Disabling it stops the worker. Cancel pending deliveries before an extended pause so old approvals do not resume unexpectedly.
5. Rehearse an internal booking first. Verify a matched iGUIDE release, a photos-only order, a hidden image, an open request, a view-only gallery, a changed layout after scheduling and a scheduled hold and cancellation, and the studio-only test email. Then verify the actual delivery and invoice routing with authorized test recipients and a sandbox billing account. Check a full-size shoot and the destination MLS requirements before client rollout.

## Local checks

Run `npm test`, `npm run test:invoice`, `node --import tsx --test tests/*.behavior.mjs`, `npm run typecheck`, `npm run lint` and `npm run build` in the booking project. The historical source checks use the repository's Git history. The workflow tests use isolated accounts and simulated delivery, email and billing services. The standalone migration test runs with `node tests/listing-workflow.pg.mjs` when `@electric-sql/pglite` 0.3.14 is available to Node. It creates an in-memory test database.
