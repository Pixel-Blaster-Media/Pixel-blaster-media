# Deliver videos from a booking

Open **Bookings → the shoot → Videos**. Use **Add video** as often as you need.

## Send separate Dropbox downloads in one email

1. Copy the Dropbox share link for each individual file. A folder gives the client one ZIP link.
2. Choose **Dropbox**, paste the first link and enter **Carousel** as the **Display name**. If you leave it blank, Booking uses the filename when available.
3. Leave **Download link** checked and select **Save and add another**. Paste the second link, name it **Walkthrough** and select **Add to delivery**.
4. Check both titles under **Delivery**. With **View & download** enabled, use **Send test to myself** to check the links before sending the client email.

In new delivery emails, videos appear immediately below photos, or first when there are no photos. Clients click **Carousel** or **Walkthrough** to download that file. For individual files, Booking asks Dropbox for a fresh download address when the client clicks a link in the email or portal. Safari may still ask to confirm the download. Dropbox permissions and passwords still apply. If you also check **Play in page**, clients can watch the MP4 in the portal.

File links in sent messages keep the same sharing permissions as the original Dropbox link. To withdraw access to an already emailed file, revoke its link in Dropbox. Booking uses the existing booking signing secret to protect the original link. Rotating that secret invalidates these email links. If Dropbox does not return a temporary download address, Booking opens the file directly, which some browsers may play.

## Choose a video source

| Choice | What the realtor gets |
| --- | --- |
| **MP4 file** | A private player in Booking. Select one or several MP4s, up to 5 GB and 20 minutes each. Keep the originals. Streaming does not include a master file download. |
| **Dropbox** | Choose a download, in-page playback, or both. A folder is a download link. Playback needs a shared link to one unrestricted MP4. Anyone who can play that file can also access the original. |
| **YouTube** or **Vimeo** | An embedded player with an option to open the provider. Paste the video URL, including the privacy code for an unlisted Vimeo film. |
| **Other link** | A link to download or view files on another service. The site's own permissions still apply. |

Choose a film in the list and select **Make main video** to put it first. **Keep as main** pins the current first film before you add more. Use **Rename** to distinguish the tour, social reel and original files. Check **Realtor view** before sending.

**Adding a ready video makes it available in the portal. It does not send an email.** Use the existing delivery review to send the first message or an update. Recheck scheduled deliveries after changing a title, link, main film or release. Previously sent messages cannot be changed.

## Control who can watch

- **View only** lets the booking's realtor watch hosted films and supported provider videos. Direct files, Dropbox previews and hosted public playback are withheld. An external provider controls access to its own video independently of Booking.
- With **View & download** enabled, select **Create public link** for a hosted film if anyone with the link should be able to watch it. **Copy link** gives you a watch page. **Embed video** gives you code for a website. The realtor gets the same tools for shared films in the portal.
- **Show on listing** is a separate choice. The booking must have a published website with its Video section enabled. New videos start off the listing. Provider videos already shown on an existing site keep their prior setting.
- **Hide from listing** keeps the public link working. **Revoke public link** removes the hosted film from the listing and stops new public viewing sessions. Previously granted playback may last up to an hour. Sharing again issues a new link. Switching to view-only pauses hosted public links until downloads are re-enabled. Revoke a link to retire it permanently.
- **Remove** deletes a hosted copy permanently after confirmation. For external links, the original stays with the provider.

## Troubleshooting

| What happened | What to try |
| --- | --- |
| Upload interrupted | Keep the tab open during transfer. Select the same unchanged MP4 within six hours to resume. If it expired, check its status before removing the unfinished upload and starting again. |
| Processing after upload | Booking checks while the tab is open and again in the existing five-minute integration worker. Come back to **Videos → Check status**. Six active reservations are available at once. |
| A Dropbox film won't play | Use a single MP4 link with permission for the viewer. A folder, password or sign-in requirement can prevent playback. Open Dropbox or provide a hosted copy. |
| A provider blocks the player | Check embedding permissions and allowed domains at YouTube or Vimeo, including the site where the embed code is used. Try opening the provider directly. |
| No public link button | Enable downloads and select a processed hosted film. YouTube and Vimeo use their provider links. Dropbox files have no public embed code. |
| Removed from delivery, cleanup pending | Use **Retry cleanup**. The withdrawn link no longer issues playback access. Confirm cleanup before assuming hosting usage has stopped. |

## Operations

The default Pixel Blaster studio uses the existing Cloudflare Stream account and its server-only configuration. Other studios can add provider links. Stream usage counts toward storage and delivery billing. No raw uploads pass through the web server.

Deploy the booking videos migration before the app. The private upload table and mutation routine are service-role only. Completed rows are ordinary booking deliverables with stable authenticated links. The app verifies provider ownership, signed playback, processing status, booking ownership and membership before releasing a film. The existing integration worker checks recent transfers for up to eight hours after reservation. Manual checks still work afterward. A rollback to the previous UI cannot play the new hosted URLs. Keep the additive schema and uploaded files intact when rolling back.

Run the video unit and integration tests with `node --test tests/booking-videos.test.mjs`. Run `node tests/booking-videos.browser.mjs` with Playwright Chromium installed. Set `BOOKING_TEST_WEBKIT=1` for WebKit. The browser fixtures use local images, fake bookings and simulated transfers. The clean PostgreSQL bootstrapping test also exercises authorization, upload state changes, replay, main selection, publishing and revocation.
