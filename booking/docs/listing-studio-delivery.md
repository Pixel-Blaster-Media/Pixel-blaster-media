# Booking photos and realtor delivery

See [From booking to delivery](listing-workflow.md) for the package checklist, scheduling, activity, photo feedback, suggested room groups, marketing exports and the latest migration.

This private build brings iGUIDE delivery and the photo studio into the same booking. It supersedes the realtor editing pilot described in [the original rollout notes](listing-studio-client-rollout.md). Paid editing is reserved for the approved studio administrator. Production activation is still pending.

## Photographer workflow

1. Open a booking and choose **Photos → Add photos**. Upload finished JPEGs. Select the photographs, put them in the right order, and use **Save review order**, **Approve selected finals** and **Prepare private packages**. Check that the gallery is ready. An uploaded draft stays private until the release is ready.
2. Open **Realtor access**. New bookings start in **View only**. Existing bookings keep downloads when the migration is applied. Staging requests start off for everyone. Choose the settings for this shoot, save, then reopen **Realtor access → Realtor view** to check the saved gallery. This preview uses the same gallery as the realtor portal. It cannot submit a request on the realtor’s behalf.
3. With studio editing enabled for this gallery, open an approved photo and choose **Edit with AI** for staging or decluttering. For one room from several viewpoints, use **Stage a Room** and select three to five photos. Check the reference image and the other angles for changes to fixed features, proportions and furniture. Save only the copies you approve. Saving makes the labeled copy visible in this release. Keep the original for comparison.
4. To accept requests, switch on **Allow staging requests**. The realtor can choose one original or three to five angles, a room and a style. Check **Photos** for the pending request. There is one pending request per release. A request does not send an email, start editing, issue an invoice or spend credits. Review and save the appropriate images, then **Mark complete**, or choose **Decline**. Marking complete only updates the status.
5. When the files are ready, choose **View & download** before sending a delivery email. Existing delivery billing rules still apply when sending. A separate shoot at the same address keeps its own gallery and permissions. Delivery links to the portal include the booking ID.

## Shared photo order and visibility

Both the studio and the booking’s realtor can use **Photos → Organize photos**. The photographer’s **Realtor view** preview stays read-only. The actual realtor can organize even with **View only** file access. This permission does not unlock downloads, change original files, start an edit, publish a website or update iGUIDE.

1. Select one or several thumbnails. Shift-click selects a range. Use **Select all** to select the visible group.
2. Drag a selected photo to move the group in its current gallery order. On a phone, drag the grip in the corner. **First**, **Last** and **Position → Move** are available with a keyboard or touch. Position is where the first photo in the group should land.
3. Choose **Hide** to take selected photos out of both main galleries. Use **Hidden → Restore** to bring them back. An original and its labeled edited copy can be hidden independently. Both people can still see the Hidden tab. Keep private files outside the approved delivery.
4. **Undo** reverses a change before saving. **Reset order** returns to source order and keeps the hidden list. **Cancel** discards this session’s changes. **Save changes** updates one shared layout. If another person saved first, load the latest layout before trying again.
5. A second open tab in the same browser can pick up saves immediately. Active pages also check on focus and every 30 seconds. Refresh pauses while organizing, selecting or viewing a photo. Neither side loses their draft to an incoming update.

The order applies to the grid and gallery preview. The first visible approved upload becomes the portal cover, with the first visible iGUIDE image as a fallback. Individual iGUIDE images and approved uploads have separate groups. Newly added photos appear at the end of their group. A replacement upload release has its own layout. The organizer handles up to 1,000 photos per group. Stored studio ZIPs, files already shared, published websites and staging source files keep their original contents. Both people can restore hidden photos. Hiding controls the gallery and new downloads. It cannot revoke earlier access.

## Download the saved order

1. Save your changes or cancel the draft. In Realtor view, choose **Download files** for the saved gallery. The full-resolution and provisional MLS ZIPs follow the same order. Each visible set starts at `001.jpg`. A hidden photo takes no number. If every photo is hidden, restore a photo to make that package available again.
2. Open a photo for one JPEG or choose **Select for download** for up to 50. A subset keeps the gallery numbers even if you select in a different order. Each approved edit uses its own position and retains a label such as `002-virtually-staged.jpg` or `003-ai-edited.jpg`. An edited version keeps its saved dimensions in the full-resolution ZIP.
3. To replace an original with its staged copy in downloads, put the reviewed copy in position, hide the original, then save. Leave both visible to include both. A gallery filter only changes what you are browsing.
4. Use the photographer workspace for the original archive. A customized ZIP is generated at download time. Resume is available only for an unchanged stored package. If access or the layout changes while a customized download is being prepared, refresh and restart the download.

## Realtor experience

- The gallery shows available media tabs for photos, video, virtual tours, floor plans and the published website. It keeps invoices and rebooking separate. Uploads, editing, publishing and internal notes stay with the studio.
- **View only** shows small marked previews for supported photographs and floor images. It blocks the booking site's file downloads and raw provider records. Public tours and streaming embeds may still be viewable. This setting cannot revoke earlier downloads, direct provider links, published sites or screenshots.
- **View & download** allows individual images and packages where available. Approved edits belong to one release. Review a replacement release separately.
- Each iGUIDE photo gallery has its own saved order and numbering. Its gallery ZIP uses the individual images provided by iGUIDE, which may be smaller than your finished uploads. If only an external ZIP is available, the **iGUIDE original** link retains the provider’s contents and filenames. In **Photos → Virtual staging** the photographer can select up to five visible iGUIDE photos of a room, choose a style or decluttering, and copy instructions. Where downloads are enabled, the ZIP includes the numbered JPEGs and instructions. The first selection is the reference. This is preparation only and uses no credits. When staging requests are enabled the realtor can open a photo and send the photographer a room and style for review. For in-app rendering, open **Virtual staging & decluttering** in an approved finished gallery with the studio pilot active. New delivery emails point back to the signed-in gallery for iGUIDE photos.

## Tour and floor plan previews

The Virtual tours tab frames the linked, released iGUIDE and keeps the original tour links. The photographer and authorized download recipients can copy its embed URL or iframe code. In Floor plans, open each page, switch measurements and zoom in. The viewer uses the booking site's signed-in PDF route. Other providers' links remain links. View-only recipients can see supplied watermarked floor images but never receive PDF files.

## Production rollout

1. Review the database migration ledger and backup. Apply only missing migrations in order, including `20261214200013_photo_finals_legacy_organization.sql` before `20261217174500_listing_delivery.sql`, followed by `20261217182500_shared_gallery_layouts.sql`. The generated `supabase/setup.sql` is for empty databases. Check an existing and a new booking, owner access, cancellation, another realtor, and a second organization before opening access.
2. Complete the [Finished Photos production verification](../PHOTO_FINALS_PRODUCTION.md), including the unresolved private storage cleanup and conditional write checks. Verify private storage, the real browser upload origin, authenticated reads, package preparation and recovery. Keep activation switches off until those checks pass. Use the exact approved organization, booking and property in `PHOTO_FINALS_ALLOWED_SCOPES`.
3. For the first approved trial, set `LISTING_STUDIO_PILOT_USERS` to a single `organizationId:photographerAdminId` pair and `LISTING_STUDIO_APPROVED_GALLERY` to `organizationId:bookingId:propertyId`. The old flag name `LISTING_STUDIO_CLIENT_PHOTOS` now controls administrator editing. It requires the production Finals configuration, a dedicated photo-only OpenAI key and project, and the separate private quota store. Review the checks in `lib/listing-studio/client-rollout.ts` and `lib/listing-studio/pilot.ts`.
4. Configure the dedicated private copy store and independent receipt key described in `lib/media/photo-studio/gallery-r2.ts`. Enable `LISTING_STUDIO_SAVE_COPIES` for reviewed edits and `LISTING_STUDIO_STAGE_ROOM` for multiple angles after verifying retention and receipts. The pilot allows ten photo attempts across the organization, including previous attempts. Each attempted angle consumes a slot, even if the provider later fails.
5. With permission to use the images, verify one real shoot from upload through realtor login, view-only proofs, download, a staged result, labels, and a withdrawal. Check local MLS rules before publishing. Validate the real iGUIDE release webhook separately. No live release, external mail, billing or paid edit was initiated for these local tests.

To pause paid edits, disable `LISTING_STUDIO_CLIENT_PHOTOS`. Leave the private gallery and copy store enabled to keep approved copies readable. Turn off staging requests separately for the shoot. Cancel or withdraw a gallery only when access to it should end.
