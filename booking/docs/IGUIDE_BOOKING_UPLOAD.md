# iGUIDE uploads from a booking

## On shoot day

1. In **Admin → Bookings → Media**, confirm the street, unit and city. For a new Canadian Standard residential shoot, choose **Create iGUIDE** once. Use this on shoot day because iGUIDE can delete a tour after two weeks without scan data.
2. In PLANIX, finish or export the project as usual. Turn off the camera after exporting and use reliable Wi-Fi or cellular data. In **Projects**, tap **⋯ → Publish to Portal**. Sign into the same Portal account and select the existing iGUIDE for this property. Verify the address, unit and tour. If the tour is missing, check the account and work order before doing anything else.
3. Keep the phone awake and PLANIX open until the project moves to **Uploaded**. Return to **Media → Check upload status**. A status check only reads the work order. Allow about ten minutes for a new upload to register.
4. When iGUIDE publishes, its per-tour `ready` callback identifies the booking. Check the tour, floor plans and any supplied gallery or download links, then add the finished listing photographs in the normal workspace. Existing delivery and visibility rules still apply. A completed job with a delayed notification has a manual **Sync from iGUIDE** option.

Already created the iGUIDE in PLANIX or need a different package? Choose **Choose existing iGUIDE** on an unlinked booking and verify the address and account. Do not create another tour. Selecting an independently created tour saves the link and tries a sync. If publishing is still pending, sync again once the tour is ready. This path does not register a new account-wide notification subscription.

The phone instructions appear for confirmed, shot and editing bookings with an address and a booking-created tour and work order. The direct file option is unnecessary for the PLANIX path. A website cannot pull a scan from inside the camera app.

## Integration and verification

- The existing Portal integration needs the organization's app ID, token, webhook secret and a reachable HTTPS `NEXT_PUBLIC_APP_URL`. Use `iguide.write` for creating the tour, `iguide.read` for work orders and assets, and `iguide.list` for the tour picker. Verify permissions in the operator's actual account.
- Keep the webhook secret private. The per-tour callback uses the existing endpoint `/api/integrations/iguide/webhook`. Redact its query string in logs. An account-level `view.published` delivery uses a different receiver protocol and is outside this change.
- The booking ID reserves a unique job before creation. The first release must agree with the saved organization, property, tour and initial work order. A cancelled or relinked booking fails closed. The separate fallback for unlinked bookings requires one exact normalized address with postal code and verified Portal account access. No new tables or dependencies are needed.
- Validate with one authorized Standard residential shoot. Verify that the saved tour appears in PLANIX under the same account, then use it once. Check the work order, wait for the genuine release and reconcile available media on that booking. Check that no other property changed. Do not submit a second order to diagnose a delayed release.
- If creation is unconfirmed or processing reports `needs_review`, check Portal history before retrying. An administrator may need to reconcile the saved job after an interrupted operation. Verify the external result before clearing any reservation. A cancelled or rejected provider job needs operator review.

## Optional upload of an exported Stitch TAR

Leave `IGUIDE_STITCH_UPLOAD=false` for the app workflow. For a private direct-upload trial confirm the account has `iguide.process` and permits multipart transfers. Confirm iGUIDE's storage accepts cross-origin PUT requests from the intended booking origin. Use a separate secret `IGUIDE_STITCH_KEY_HEX` containing 32 random bytes encoded as 64 hex characters, held only by the server. Keep the key stable until transfers finish. Enable the flag only for that trial.

Use a real exported Stitch `.tar` accessible from Files or Downloads. Choose the file on the correct booking, keep the tab open, and verify the filename and property before confirming **Submit for processing**. Processing can incur fees. Never upload a second copy after publishing from PLANIX. Local validation checks file type, size and TAR header only. The provider validates scan contents.

Transfers are limited to 4 GiB, use 8 MiB parts and sign each part for ten minutes. The server seals temporary upload credentials in the private job record using AES-GCM and checks part sizes and identifiers with S3. Treat signed URLs as secrets. The session has a 23-hour application window. Use Pause and Resume in the original tab. After a reload, the same operator can find and discard an unfinished upload. If credentials expired, the tab closed during final submission, or a discard is unconfirmed, reconcile with iGUIDE before another transfer. Switching off the flag prevents new and pending site transfer operations. It does not recall a submitted order.

## References

- [iGUIDE phone publishing instructions](https://help.youriguide.com/hc/en-us/articles/27342235233042-How-to-Upload-and-Publish-an-iGuide)
- [Missing Stitch Data and export locations](https://help.youriguide.com/hc/en-us/articles/39614218157842-Understanding-the-Missing-Stitch-Data-Tag)
- [Create a tour and upload Stitch data](https://docs.youriguide.com/tutorials/your-first-iguide)
- [Storage permissions and multipart support](https://docs.youriguide.com/guides/s3-upload-pattern)
- [Work order lifecycle](https://docs.youriguide.com/guides/work-order-lifecycle)
- [Per-tour ready notifications](https://docs.youriguide.com/integrations/webhooks)
