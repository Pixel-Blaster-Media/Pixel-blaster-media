# iGUIDE uploads from a booking

## On shoot day

1. Choose **Today → Upload iGUIDE** or open **Bookings → Virtual tours**. This opens the correct booking without creating a tour or starting an upload. If a job is already linked, check its status and use it only if it is still waiting for this scan.
2. For a new job, choose **Set up iGUIDE**, check the address, unit, realtor, package and property type, then tap **Review iGUIDE**. Choose one method below. iGUIDE fees may apply. Empty jobs can expire after two weeks.
3. **PLANIX app** is the default for a project on the phone or camera. Tap **Create iGUIDE for PLANIX** once. This creates the linked job. In PLANIX, go to **Projects → ⋯ → Publish to Portal**. Sign in to the same account, choose **Existing** and match the address and unit. Keep the phone awake and PLANIX open on a reliable connection until the project shows **Uploaded**.
4. **From Files** is for an exported Stitch `.tar`. Choose the file on the review screen, then tap **Create iGUIDE & continue to upload**. Selecting a file keeps it in this tab. Verify the linked job and filename, then tap **Upload to this booking**. When the transfer finishes, check the confirmation and tap **Submit for processing** once. Do not also publish the project from PLANIX.
5. Return to **Check upload status**. This only reads the work order. Allow about ten minutes for a new upload to register. If the tour is missing or the result is uncertain, check the account and work order before doing anything else.
6. When iGUIDE publishes, its per-tour `ready` callback identifies the booking. Check **Virtual tours**, **Floor plans** and **Photos**. Add any missing finished photographs under **Photos → Add photos**. Existing delivery and visibility rules still apply. A completed job with a delayed notification has a manual **Sync from iGUIDE** option.

Already created the iGUIDE in PLANIX? Tap **Choose existing iGUIDE** on an unlinked booking and verify the address and account. Do not create another tour. Selecting an independently created tour saves the link and tries a sync. If publishing is still pending, sync again once the tour is ready. This path does not register a new account-wide notification subscription.

The phone instructions appear for confirmed, shot and editing bookings with an address and a booking-created tour and work order. The direct file option is unnecessary for the PLANIX path. A website cannot pull a scan from inside the camera app.

## Reviewing a release

The booking opens on **Photos**. Its header shows the shoot status separately from the iGUIDE connection. **iGUIDE linked** means the booking has a tour reference. **iGUIDE received** means ready iGUIDE media has been saved. A connected, pending media tab checks the booking about once a minute while visible. The server can receive an authenticated per-tour release even when the browser is closed.

| Section | What to check |
| --- | --- |
| Info | Property, realtor, services, appointment, notes, notifications and billing |
| Photos | Individual gallery images when available. A single cover is labelled as a preview. MLS and high-resolution ZIP buttons appear for supplied packages. Open **Your uploads & approvals** for private JPEGs. |
| Videos | Add video file or viewing links. Videos stay separate from the iGUIDE tour. |
| Virtual tours | Review the branded and unbranded tours. Use **Manage iGUIDE & sync again** for an existing release. |
| Floor plans | Available feet and metres PDFs, plus named floor images when supplied. Change units to see the other set. One authorized operator can also request [private 3D drafts](FLOOR_PLAN_3D.md) manually. |
| Website | Review gallery options and publish the property site separately. |
| Delivery | Review the links and recipients before sending. |

A release does not send a booking email or publish the property website. Existing iGUIDE direct report preferences and realtor portal visibility still apply. If photos are added to iGUIDE **after** release, use **Sync from iGUIDE**. Photos-only orders and Radix tours do not imply floor plans. A gallery ZIP remains a download and is never automatically unpacked on the phone.

## Choosing settings

**Standard residential** starts with RMS measurements, a public link and direct reports off. Check the package on the booking before confirming. iGUIDE pricing and account availability apply. No paid add-ons are requested.

| Package | When to choose it |
| --- | --- |
| Standard | 3D tour and drafted plans |
| Premium | More detailed plans and VR |
| Radix | 3D tour with point cloud and no drafted plans |
| Photos | Gallery only. Add photos in iGUIDE, then sync. Skip the PLANIX steps. |
| Express Sketch | Insurance and restoration only. Automated floor plans and 3D tour. |

**Edit address** changes only the provider order. Choose the parcel option for a property without a street number or name. Check the differences on the review screen before creating the job.

**Branding** shows existing banners from your iGUIDE organization. A single matching realtor email suggests a banner. Multiple matches need a choice. Open Branding to check the name, brokerage, phone, email, website and social links. Edit the original banner in iGUIDE. No match or missing banner permissions still allows a tour without branding.

**More options** holds the description, measurement standard, expiry at the end of the selected date in UTC, and public or private iGUIDE access. Commercial, insurance and construction jobs start private. A private viewer requires an iGUIDE sign-in. Visibility controls apply to the iGUIDE viewer. Check the booking's own delivery and public listing separately.

Direct report emails, prepublication bypass and operator presets start off. A direct report could reach a realtor before the edited photos are ready. If you enable presets, iGUIDE may add recipients, viewers and editors from the account or banner. **Contacts, editors & viewers** offers team suggestions and accepts Portal IDs. Only private tours have a viewer list.

**Remember for this realtor** saves the package, property type, measurement standard, visibility and banner on the job when you create it. The next setup uses the newest opted-in job for this organization and profile. Removing that job can remove the saved choice. Each job starts with fresh access lists, report settings, address, description, expiry and publishing options.

## Integration and verification

- The existing Portal integration needs the organization's app ID, token, webhook secret and a reachable HTTPS `NEXT_PUBLIC_APP_URL`. Use `iguide.write` for creating the tour, `iguide.read` for work orders and assets, and `iguide.list` for the tour picker. Verify permissions in the operator's actual account.
- Banner lookup uses `banner.list` with `filter.org=true`. Optional team suggestions use `user.account`. Verify the available branding, editor IDs, primary contact and report routing with the actual account before rollout.
- Keep the webhook secret private. The per-tour callback uses the existing endpoint `/api/integrations/iguide/webhook`. Redact its query string in logs. An account-level `view.published` delivery uses a different receiver protocol and is outside this change.
- The booking ID reserves a unique job before creation. The first release must agree with the saved organization, property, tour and initial work order. A cancelled or relinked booking fails closed. The separate fallback for unlinked bookings requires one exact normalized address with postal code and verified Portal account access. No new tables or dependencies are needed.
- Validate with one authorized Standard residential shoot. Verify that the saved tour appears in PLANIX under the same account, then use it once. Check the work order, wait for the genuine release and reconcile available media on that booking. Check that no other property changed. Do not submit a second order to diagnose a delayed release.
- If creation is unconfirmed or processing reports `needs_review`, check Portal history before retrying. An administrator may need to reconcile the saved job after an interrupted operation. Verify the external result before clearing any reservation. A cancelled or rejected provider job needs operator review.

## Optional upload of an exported Stitch TAR

PLANIX works independently of the optional file transfer. The iGUIDE account needs `iguide.process` and multipart permissions for file submission. Use a separate server-only `IGUIDE_STITCH_KEY_HEX` containing 32 random bytes encoded as 64 hex characters. Keep this key stable until transfers finish.

Deploy `supabase/functions/iguide-stitch-part` in the booking Supabase project. This function uses its own per-part authorization with `verify_jwt=false`. Set the verifier in `index.ts` to the base64url-encoded raw Ed25519 public key corresponding to `stitchSigningKey` in `lib/integrations/iguide/stitch-ticket.ts`. Update both sides together when rotating. Verify the allowed booking origins, browser preflight and rejection of unsigned requests before enabling `IGUIDE_STITCH_UPLOAD=true` on that deployment.

The authenticated booking route signs a short-lived ticket binding a single part's length, SHA-256 digest and exact presigned destination. The transfer service verifies it before forwarding the bytes to the permitted iGUIDE storage path. It keeps no copy of the files. Never log request bodies, signed URLs or tickets. Direct browser PUT access to the provider's storage is unnecessary.

Use a real exported Stitch `.tar` accessible from Files or Downloads. Choose the file on the correct booking, keep the tab open, and verify the filename and property before confirming **Submit for processing**. Processing can incur fees. Never upload a second copy after publishing from PLANIX. Local validation checks file type, size and TAR header only. The provider validates scan contents.

Transfers are limited to 4 GiB, use 8 MiB parts and sign each part for ten minutes. The server seals temporary upload credentials in the private job record using AES-GCM and checks part sizes and identifiers with S3. Treat signed URLs as secrets. The session has a 23-hour application window. Use Pause and Resume in the original tab. After a reload, the same operator can find and discard an unfinished upload. If credentials expired, the tab closed during final submission, or a discard is unconfirmed, reconcile with iGUIDE before another transfer. Switching off the flag prevents new and pending site transfer operations. It does not recall a submitted order.

## References

- [Accepted creation settings](https://docs.youriguide.com/api/schemas/iguidecreateinput)
- [Packages and industry types](https://docs.youriguide.com/guides/packages-and-industries)
- [Organization banners](https://docs.youriguide.com/api/list-banners)
- [Team lookup](https://docs.youriguide.com/api/list-subaccounts)

- [iGUIDE phone publishing instructions](https://help.youriguide.com/hc/en-us/articles/27342235233042-How-to-Upload-and-Publish-an-iGuide)
- [Missing Stitch Data and export locations](https://help.youriguide.com/hc/en-us/articles/39614218157842-Understanding-the-Missing-Stitch-Data-Tag)
- [Create a tour and upload Stitch data](https://docs.youriguide.com/tutorials/your-first-iguide)
- [Storage permissions and multipart support](https://docs.youriguide.com/guides/s3-upload-pattern)
- [Work order lifecycle](https://docs.youriguide.com/guides/work-order-lifecycle)
- [Per-tour ready notifications](https://docs.youriguide.com/integrations/webhooks)
