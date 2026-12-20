# Pixel Blaster Media booking review

**Local candidate · 20 December 2026 · synthetic data only**

The fastest measured change is **Select batch in file order**. Selecting 32 verified JPEGs took one click instead of 32. That saves an estimated **15–46 seconds** if each avoided click takes 0.5–1.5 seconds. A photographer still has to check every picture, save the order and approve it. This applies to Booking’s optional finished JPEG workspace. If you keep uploading finals only to iGUIDE, **Ready-to-send review** is the improvement you will use on every delivery. It brings the visible order, cover, counts and links into the existing send step. No provider transfer disappeared.

## What was reviewed

- The canonical repository is [Pixel-Blaster-Media/Pixel-blaster-media](https://github.com/Pixel-Blaster-Media/Pixel-blaster-media), with Booking under `booking/`. The original checkout was clean on `main`. A detached checkout supplied the baseline. All work is on local branch `local/booking-shoot-review`, starting at `29dd7d982396ecbaf2e60b81277da8aa98471e19`. The separate release-review repository and staging branches were excluded.
- The deployment policy and read-only Vercel metadata identified `pixel-blaster-media`, alias `pixel-blaster-media.vercel.app`, READY production deployment `dpl_4QkNPnfqFjU2Tw3JFhxY6kAkd4E2`. The file listing was truncated at 466 of 1,685 entries. All 204 visible Booking source entries matched the baseline by content hash. The deployment supplied no Git SHA. Exact build parity, live flags, subscriptions and backing schema remain **unverified**. No customer account, booking, provider dashboard or live media was opened.
- The fictional shoot is Unit 3, 44 Sample Road, Burlington. A second owner has Unit 30. A third fixture has view-only access. The five final images are exterior, foyer, kitchen and two aerial examples, including a rotated JPEG. The portal and admin screenshots show the actual React components inside a small test shell. The test navigation, identity switcher, generated imagery, PDF, provider responses and mail transport are local. They do not represent the production shell, a real scan or a camera quality test.
- The checkout has no new migrations, dependencies, accounts, hosted previews, scheduled jobs or configuration changes. The test server binds to loopback and keeps state in memory. No pushes, publishing, paid calls or external delivery.

## From the booking to the realtor

**Working** means exercised locally, including mock integrations where noted. **Manual** means a person must still act. **Off** refers to the default or isolated test configuration. **Unverified** covers live settings and third-party outcomes.

| Step | What the photographer does and when to leave | Evidence and realtor result |
|---|---|---|
| Open one booking | **Working.** Use Today or Bookings, then Photos. Check the address, unit, agent and ordered package. The progress message points to setup, sync or review. | Existing booking and CC details carry forward. No second account or repeated listing fields in the tested Booking path. Production mail transport is unverified. |
| Start in Booking | **Working locally, manual capture.** Virtual tours → Set up iGUIDE → Review iGUIDE. Check prefilled values and the fee before creating once. In PLANIX, publish to the existing job. Wait for Uploaded before leaving PLANIX. For Stitch files keep the tab open through transfer and submission. | Tests cover work order, partial transfers, simultaneous starts, lost receipts, wrong jobs and cancellations. Check the saved order before retrying. No automatic delivery email. Camera and provider not run. |
| Start directly in iGUIDE | **Working locally.** An owned ready event uses a saved job, Portal ID or alias first. Address fallback requires one matching active shoot with separate street, unit, city and postal fields. A missing or ambiguous unit, linked repeat or truncated result gets no new automatic attachment. | Choose existing iGUIDE shows address, Portal ID and update date when supplied. An update date is not the capture date. Confirm the real job in Portal. The picker saves both identifiers together and rejects a stale selection. A webhook replay produced one job, one event and three deliverables. Direct provider notification setup remains unverified. |
| Send brackets | **Manual, optional integration off by default.** The PBM admin Fotello panel supports existing-listing review or the separately gated editing mode. Inspect exposure groups before confirming potential listing and edit charges. Keep the tab open through submission. | Both browser sizes used 15 synthetic .ARW placeholders in five groups of three. The actual editor and workflow ran against delayed responses. One simulated listing and five edits resulted from a double-click. No camera decoding, paid edit or provider acceptance was tested. |
| Recover or collect edits | **Working locally.** Reselect the same RAWs for an interrupted draft. An interrupted file may have to upload again. A missing paid receipt means check Fotello and reconcile before another order. Once processing, leaving is safe. Reopen and refresh, check the count, prepare ZIP and download. | Only the studio sees these results. The local output ZIP had five deliberately different proof files. The app expires its temporary display links after 50 minutes. Refresh the ZIP for a new link. Provider expiry and charges are unverified. |
| Finish locally | **Manual.** Keep local originals, finish in your editor and export the ordered JPEGs. Inspect the exterior, foyer and interiors. | Finishing was represented by a separate generated set. No automated substitution or visual judgement. Fotello rows are excluded from normal delivery. A manually selected wrong JPEG still requires human detection. |
| Route A, your iGUIDE gallery | **Manual.** Add the finished JPEGs to the confirmed iGUIDE, wait for upload, then use Manage iGUIDE & sync again. Keep the provider tab open during transfer. Recheck the gallery and both ZIP sources after a revision. | The app can deliver synced gallery images, provider ZIPs, a branded or unbranded interactive tour, PDFs and floor images. Tests cover sparse sync, repeat releases, removed links and individual downloads. The real iGUIDE transfer, its ordering, compression, costs and readiness were not run. |
| Route B, Booking finals | **Working in isolated tests, production activation unverified.** Select up to 32 finished JPEGs per pick, at most 32 MiB each. Keep open during upload. After a failure, refresh and reselect that set. Once verified, save the review order before leaving. | A content digest identifies repeated bytes. File order means the order supplied by the browser. Filename gaps are hints, never a claim that the set is complete. Same-name conflicts require inspection. Names are tab-local. Only accepted versions can be selected. |
| Revise and approve | **Working before approval.** Choose Replace #, then Use photo … instead. Other positions remain intact. Restore saved order after reopening a draft. Save again and approve explicitly. Verified packages are required before download. | A revised test pick reused three versions, skipped a duplicate and uploaded one new file. No resend occurred. **After approval** a changed file can start a new batch and interrupt downloads. A warning now precedes this. Old versions cannot be freely reused across releases. Check scheduled sends first. Retain the full local export and coordinate any replacement. |
| Review and send | **Working locally.** Check the first visible cover, expand the ordered thumbnails, confirm counts, open each applicable preview and try the actual links. Check To, CC, access, requests, billing and schedule. Confirm and send once. | Missing ordered assets and unresolved requests can hold delivery. A failed thumbnail raises a warning. Live availability is never certified by the thumbnail, a saved URL or a provider ZIP label. The email may use an iGUIDE cover. Changed approval data requires review. Wait for a recorded result. If uncertain, check the job and provider before retrying. |
| Realtor | **Working locally.** Open the existing listing link with the usual sign-in. Check the unit. Use Download Photos, View 3D Tour or View Floor Plans when available. | Both device sizes opened the tour and rendered a synthetic PDF. Full size and provisional MLS ZIPs each contained 001.jpg through 005.jpg. The five full-size entries matched their original bytes. Existing separate downloads, marketing kit and visibility rules remain. A locked tour needs photographer access. Other assets remain usable. |

## What already exists

| Capability | Studio | Realtor | Release status |
|---|---|---|---|
| Declutter and virtual staging | Eligible approved originals or individually synced iGUIDE photos, with separate permission, gallery and provider gates. Check consent, cost and the result before saving. Original remains separate. | Can see saved copies. Optional requests are reviewed by the studio. | Self-serve AI remains off. No live provider test. The older pilot was excluded. Saving a reviewed studio edit can expose a copy to the gallery. |
| Order, hidden photos and edits | Organize each source separately. A saved layout drives visible numbers and arranged exports. | Existing organize permissions remain. Preview is read-only. Original provider archives can have their own contents. | Local tests checked hidden items, staged labels, order, stale revisions and actual ZIP contents. No promise that a provider archive reflects a portal rearrangement. |
| Selects and notes | Favourite thumbnails and request thumbnails now open the matching photo. Mark complete or decline deliberately. | Favourite marks a keep. Request edit accepts a cover suggestion or retouch note. A favourite may influence the existing marketing kit. | Tested a cover request from phone to studio. Feedback does not change the gallery or trigger a paid operation. No structured cover vote or cross-gallery task queue. |
| Plans and tour | Check what the package supplied. A single cover is insufficient evidence of a gallery. | Interactive 3D tour, PDF plans, feet/metres images and measurements are distinct. | No dedicated 3D floor-plan viewer or export found. A plan inside a provider viewer is unverified. Radix or photos-only jobs need not include drafted plans. |
| Lightroom and other transfers | Private Lightroom Cloud review and Picks exist behind operator and runtime gates. A separate Autoenhance path contains an iGUIDE asset-upload client. | No unattended release from either workflow was added. | Local mock recovered two private versions without publication. No live Adobe, Autoenhance or Fotello-to-iGUIDE automation verified. |
| Mark Up Photo | Test gallery only. Tap, move, drag, use arrow keys, undo, reset, preview and save a separate JPEG. Add to gallery is separate. | Clean original remains available. Only an explicitly added copy appears as an extra download. | In-memory local prototype. No production route, AI, credits or persistence. Full dimensions, oriented point, original and archive entries verified. |

The integration notes in [iGUIDE booking upload](IGUIDE_BOOKING_UPLOAD.md), [Fotello](FOTELLO_BOOKING_EDITOR.md), [Lightroom](LIGHTROOM_CLOUD.md), [listing delivery](listing-studio-delivery.md), [workflow](listing-workflow.md) and [private finals](../PHOTO_FINALS_PRODUCTION.md) describe gates and references. The [Fotello specification](https://app.fotello.co/api-docs/api-spec.yaml) and [iGUIDE upload guide](https://docs.youriguide.com/guides/s3-upload-pattern) are references for a future provider review. The code alone does not establish entitlement, image fidelity, replacement semantics, filenames, order or price. **Retain every transfer** until those are verified with provider terms and an approved sample round trip, including full-size pixel dimensions, metadata, quality, duplicate charges and review before delivery.

## Measurements and timing

Same generated inputs, same local Chromium, desktop 1366 × 900 and phone 390 × 844 with touch emulation. The 32-file comparison ran on desktop. Separate PostgreSQL browser checks used 320, 390, 768 and 1440 px. Numbers below distinguish automation from estimates.

| Measured task | Before | Candidate |
|---|---|---|
| Choose 32 already verified photos in browser order | 32 clicks, 1.560 s automation | 1 click, 0.088 s automation |
| 32-file interrupted import, 2,730,892 bytes | 33 PUT attempts, 32 successful | 33 PUT attempts, 32 successful |
| Time to first failure + restart + resume | 2.613 + 1.498 + 5.703 = **9.814 s** | 2.341 + 1.780 + 5.520 = **9.641 s** |
| Inspect the five-photo cover and order from Delivery | 1 preview open, plus return | 1 expansion, no new tab. Cover already visible |
| Realtor opens tour, plan and full-size shortcut independently | 1 + 1 + 1 | 1 + 1 + 1. Clearer labels and placement |
| Repeated address, agent or property fields in Booking | 0 | 0 |
| External provider transfers removed | 0 | 0 |

One run used 80 ms per successful PUT, 25 ms per mock import operation and a forced disconnect on PUT 9. The browser process closed, restarted with stored browser state, and reselected the same 32 files. No claim of a network speedup. This models request delays and interruption, not a multi-gigabyte field connection. The saved 31 actions are the measurable improvement.

**Estimated full-shoot budget, both versions.** Starting at the open booking, allow about 18–30 actions outside the editor for choosing or confirming the tour, processing a batch, downloading, importing to iGUIDE, syncing, checking three destinations and sending. This planning range excludes sign-in, individual photo corrections and proprietary picker details. The observed direct picker took two actions. The mock Fotello path used Choose photos, group, upload, charge confirmation, submit, refresh, prepare and download. OS file picking is extra. The Booking finals alternative changes its 32 selection actions to one. Do not add this saving to an iGUIDE-only shoot.

For an illustrative five-final job, the direct route has four media handoffs including the scan, one RAW batch, one processed download and one final upload. The sample manual sequence Booking → PLANIX → Booking → Fotello → local editor → iGUIDE → Booking is six app changes both ways. Already-enabled in-app Fotello can avoid a separate dashboard visit. Allow roughly 3–6 minutes of administration plus your own finishing time. For planning only, five images at 1–3 minutes each adds 5–15 minutes. Actual operator speed, provider queue time and on-site bandwidth were **not measured**. For scale, 150 MB at 20 Mbps takes about 60 seconds one way before overhead. Your provider waits remain separate.

## Tests and limitations

- **Passed.** Original Booking suite 1,241/1,241. Candidate 1,249/1,249, zero skipped. Root marketing proxy 26, invoice 19, private notes 5, calendar picker 5. TypeScript, lint and a production-shaped local Next build using CI placeholders. Built HTTP checks covered booking submission, replay, receipt refresh, private rebooking, authentication request isolation and security.
- **Failed initially, corrected and rerun.** Twelve source-boundary checks caught the intentionally changed screens. A new snapshot layer pins the changed screens and then runs every historical comparison. The initial arrow’s antialiased tip missed solid red at the selected pixel. The same small centre mark is now rendered on screen and at export. All four final exports had red at the selected coordinate, including (1245, 1463) on the rotated phone example. No final test failures remained in the checks listed here. Local fixture setup and test dependencies required retries.
- **Passed.** Disposable PostgreSQL 17 atomic booking, ingest, packages, local HTTP, PostgREST and operator callback suites. Tested package recovery, approval versions, duplicate intents, retained expiry, grants, cancellations, withdrawal and authorization. Real JPEG transformations and ZIPs, simulated storage, identities and mail. No migration on a shared database.
- **Passed.** Both provider starts in functional tests, wrong unit and repeated address, stale picker, repeated callback, refreshed archives, linked website fallback scoped to its booking, delayed billing responses and no blind paid retries. Mail tests cover primary recipient, CC validation and deduplication, suppression, changed recipients, delayed jobs and reapproval. The double-click UI check saw one local mail action. It cannot prove exactly-once external delivery.
- **Passed.** Both browser sizes, partial, empty, missing cover, simulated locked tour, proof-only view, keyboard activation, focus and Escape. Each phone hero control measured 318 × 44 CSS pixels. Six targeted axe rules reported no violations. Image-backed contrast was marked incomplete for manual checking. The dark scrim and opaque buttons were inspected in the sample. Test custom branding and screen readers separately.
- **Passed.** Separate synthetic owners could open their own listing and were denied the other’s page, photos and full ZIP. Both were denied private markup. Only the matching owner could read the shared copy. The normal permission reader ran against a test database double. The role switcher is for loopback testing only.
- **Not run.** Physical phones, Safari, screen readers, camera/PLANIX, real cloud storage privacy and retention, fee or licensing checks, live provider lock and token renewal, external email delivery, production migrations and rollouts. Locked/expired screens simulate failure and cannot predict live reachability. No end-to-end shared production session was used.
- **Known limitations.** The loopback walkthrough has separate provider, review and delivered fixtures. The import tab stops at saving a draft. Approval and packaging were tested separately in the PostgreSQL harness. Older website records without a booking retain property-level behaviour, and custom hero URLs remain explicit. Audit those records before any release. A missing filename number is only a hint. A provider upload without a receipt may need human reconciliation.

## Priorities after this branch

These are per-use estimates, with zero measured provider or labour charges. Frequency is a planning assumption, not account analytics.

| Rank | Change | Frequency | Hands-on saving | Effort and ongoing cost |
|---|---|---|---|---|
| 1 | Use the delivery review with the existing iGUIDE sync | Every delivery | 15–45 s of navigation and fewer missed checks | Implemented. Normal thumbnail traffic |
| 2 | Use verified batch selection and saved order when Booking finals are enabled | Each Booking finals batch | 15–46 s for 32 files. More if restoring a draft | Implemented. No new paid API |
| 3 | Keep the current release available while preparing a replacement | Revised deliveries | 2–5 min when rebuilding would be necessary | Higher. Requires an explicit release pointer, old-version retention, package and mail tests, extra storage |
| 4 | Use favourites and notes, then consider a labelled cover suggestion if needed | Feedback jobs | 1–3 min of message sorting | Existing controls improved. Low incremental cost |
| 5 | Validate a reliable provider preflight for external links | Provider-heavy shoots | 10–30 s plus fewer access issues | Medium. Entitlements, rate limits and signed-link lifetimes unverified. No automated fetch added |
| 6 | Consider manual aerial annotation after approval | Occasional aerial jobs | 1–3 min if it avoids another export tool | Preview only. Production needs private storage, authorization and retention controls |

**Property outlines are deferred.** Require an authorized operator, a current reliable parcel reference, image and reference rights, written permission and brokerage/board review. Allow manual drawing only. Label every export “Approximate property boundary.” Include a clean download. It is not a survey and MLS acceptance cannot be promised.

## Local walkthrough

Use Node 24 and a checkout that includes the historical commits needed for the repository’s snapshot tests. A full clone is simplest. From the repository root run the following in a terminal. No .env file is needed for this preview. If the dependencies are already installed, start from the last two lines.

```sh
npm ci --ignore-scripts --no-audit --no-fund
cd booking
npm ci --no-audit --no-fund
node tests/shoot/preview.mjs
```

1. Open [the booking](http://127.0.0.1:8767/studio). Confirm Unit 3, the agent and CC, click **See all in order**, then try the three preview links. The test mail action is local only.
2. Open **JPEG import** and use **Try five sample JPEGs**. Use **Select batch in file order**, verify the sequence and choose **Save review order**. Reload and choose **Restore saved order**. Stop at the draft in this preview. Do not choose personal photos.
3. Open **Realtor view**. Try the full-size and MLS ZIP shortcuts, then the tour and plan. Visit [partial](http://127.0.0.1:8767/realtor?case=partial), [expired](http://127.0.0.1:8767/realtor?case=expired), [locked](http://127.0.0.1:8767/realtor?case=locked), [empty](http://127.0.0.1:8767/realtor?case=empty) or [view only](http://127.0.0.1:8767/view). For the second realtor use [Unit 30](http://127.0.0.1:8767/other) in a separate browser profile. The test links switch roles using local cookies.
4. Open [Unit 3](http://127.0.0.1:8767/realtor), enlarge photo 2 and choose **Favourite**, then **Request edit**. Suggest a new cover and send the test request. Open [Photos](http://127.0.0.1:8767/studio?tab=media) to inspect the thumbnail checklist.
5. In **Photos**, enlarge photo 4 or 5, choose **Mark Up Photo**, tap or drag, undo/reset and **Preview**. **Save privately** and compare both JPEGs. The realtor will see no copy yet. Choose **Add to gallery**, then reopen the realtor view. The extra JPEG appears separately. Stop the process with Ctrl+C to erase the test state.

For the automated checks, start with a fresh preview process. Use an installed Playwright Chromium or set `BOOKING_CHROME_PATH` to the local Chromium executable. Run from `booking/` in another terminal. Run the comparison first. Restart the preview before repeating a run that changes its fixtures.

```sh
export EVIDENCE_DIR=/tmp/pbm-review
node tests/shoot/compare.mjs
node tests/shoot/handoff.mjs
node tests/shoot/check.mjs
node tests/shoot/markup-check.mjs
npm test
npm run typecheck
npm run lint
```

For before/after captures, start the same preview script by absolute path from a second checkout of the baseline’s `booking/` directory with its dependencies installed and `SHOOT_PORT=8768`. Set `SHOOT_BASELINE_PORT=8768` in the check terminal. The preview resolves the product components from the current checkout. The comparison is intentionally local.

## Smallest safe release step and rollback

Review the patch locally first. No credential or migration is required for this review. With separate permission, obtain the production Git revision and a read-only confirmation of existing schema, storage certification, Fotello mode, iGUIDE scopes and enabled flags. Rebase only after checking drift. Rehearse the existing delivery path on a private synthetic clone. Leave optional pilots off. Test custom themes, live link lifetimes and billing only with explicit authorization. Any production release is a separate decision.

To discard this review, stop the local server and switch back to the unchanged base in a clean checkout. If a future release needs rollback, restore the prior known-good Booking artifact and original flags. Preserve job history, upload intents, private originals, approved releases and mail receipts. Reconcile pending provider orders and sends before replay. No schema reversal is required by these changes.
