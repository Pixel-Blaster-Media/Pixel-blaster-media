# Listing Studio client photo rollout (disabled candidate)

> Historical plan. Follow [Booking photos and realtor delivery](listing-studio-delivery.md) for the current admin-only editor and optional realtor requests.

Client scope is Declutter and Virtual Stage on photos from an approved Finished Photos release. It does not cover uploads, freeform prompts, twilight, copy generation, older iGUIDE ZIPs, or client notifications. Results remain separate JPEGs; review is required before the download link is enabled. No existing files or MLS packages are changed.

## Current blockers
- Live web deliveries are predominantly iGUIDE ZIP links and zero to two individual preview images per delivery. They do not constitute a complete approved photo gallery.
- The production Finished Photos runtime is not enabled. See ../PHOTO_FINALS_PRODUCTION.md for the independent activation checklist and failed wrong-ETag storage cleanup test. Do not set the production attestation to work around this.
- The existing private quota bucket passed a synthetic conditional race and the isolated AI project already shows its agreed limit enforced. Production credentials are not configured. The existing edit key is restricted to the private preview. Do not repurpose or expose it, or fall back to the shared production OpenAI key.

## Controlled first release
1. On an isolated synthetic release, prove approved gallery loading and tenant rejection, edit consent and result labeling, review, download, no changes to originals/ZIPs, and rollback. The dedicated storage browser probe passed in the protected preview; verify production origin, resource wiring and lifecycle readback before enabling. The finished-photo bucket is separate, with only quarantine/ under the seven-day deletion rule. Use no client image for certification.
2. Match the separately scoped quota credentials to the private quota bucket; check public access, lack of object expiration on quota keys and conditional create under concurrent issuance. Verify a capped photo-only key and actual provider spend behavior without relying solely on provider budget warnings.
3. On the live candidate require the existing exact organization, booking, property gallery scope and an explicit opted-in realtor allowlist, a separately scoped photo key with the exact LISTING_STUDIO_CLIENT_OPENAI_PROJECT_ID, LISTING_STUDIO_APPROVED_GALLERY as organization:booking:property, and LISTING_STUDIO_CLIENT_PHOTOS=true. Expose only the selected approved gallery photo. Verify authorization again at request time and fail without debiting on invalid scope.
4. Start with a single opted-in realtor and approved gallery. Verify the applicable board/brokerage rules and image permissions before a real gallery is connected. Remove LISTING_STUDIO_CLIENT_PHOTOS or the realtor allowlist entry and redeploy to stop new requests; do not rewrite or delete original photos or quota records. Keep existing iGUIDE delivery in place.

For the review deployment, leave all Finals and Listing Studio activation flags unset. Do not include private-preview auth routes, synthetic credentials, preview assets, multi-angle entry points or staging environment changes. Test the same-org wrong gallery, invalid storage capability, and provider missing/disabled states without allowing a client or spending credits.
