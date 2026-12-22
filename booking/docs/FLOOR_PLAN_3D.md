# Private 3D floor plans

An approved studio operator can request two draft images per supported floor from **Shoot → Floor plans**. Standard shows the unfurnished layout. Premium adds illustrative furniture. The original iGUIDE plan stays available below the comparison. Check room boundaries, openings, stairs, fixtures and staging against that PDF before using any draft.

## Use

1. Start **Connect Mac mini.command** from the separately supplied Mac folder. Wait for the first download to finish.
2. Sign in to the approved account and open a confirmed, shot, editing or delivered booking with a synced iGUIDE floor plan. Choose **Connect Mac mini** and paste the five-minute code into the Mac prompt. Keep that code private.
3. Leave the Mac window open. Choose **Create 3D plans** for each booking you want rendered. You can close the browser after queueing. A connected Mac checks for work every minute. If it is offline, the request waits.
4. Use **Cancel render** to stop a request. The server immediately rejects further saves. The Mac checks for cancellation during long renders. Reopen the booking to select a floor, drag the comparison slider or download an individual JPEG. Save wanted copies before confirming **Regenerate…**.
5. In the Mac connection settings, choose **Disconnect Mac mini** to revoke the key. Cancel any unwanted pending requests before reconnecting. Disconnecting leaves completed drafts in private storage.

Importing, syncing, opening a booking, pairing a computer and viewing a plan never enqueue a render. Nothing is added to a client gallery, delivery, portal, invoice, email or property site. The worker uses local Blender. No AI image service, subscription credential or Lightroom token is involved.

## Access and deployment

Follow the [release procedure](PRODUCTION_RELEASE_EVIDENCE.md) and the [canonical project policy](../../DEPLOYMENT.md). Review the additive migration `20261222041400_floor_plan_renders.sql` against the live schema. Never run the bootstrap SQL on an existing project.

Two server-only settings are required together.

| Setting | Value |
| --- | --- |
| `FLOOR_PLAN_3D_MODE` | Exactly `manual`. Empty and all other values disable the feature. |
| `FLOOR_PLAN_3D_OPERATOR_ID` | The verified auth/profile UUID of the single approved studio owner or admin. Keep it outside the repository. |

The page and the private API both require the designated identity in the studio organization. The Mac also depends on that profile remaining active with owner or admin membership. Other admins cannot use a direct URL to retrieve a draft, generate a code or submit work. Both tables have row level security with no client grants or policies. Only the service role has application read, insert and update privileges. No renderer, listing, private identity or device token belongs in the public repository.

The first **Connect Mac mini** action creates the dedicated private bucket `pbm-floor-plans-private-v1` through the Storage API if it is absent. Existing buckets must already be private, JPEG only and limited to 3 MiB per file. Verify there is no general client policy on storage objects that permits access to this bucket. No signed public image links are generated. The admin endpoint checks the current source, account and revision before serving a private, uncached image.

Only the booking's managed, ready iGUIDE PDF is eligible. The alias, portal, property and booking must agree, including on old portal-based asset keys. Manual links and credential-bearing URLs are excluded. The renderer recognizes English vector detail pages with a scale, up to eight floors and a 4 MiB source. Unsupported plans require review. If the document changed in place at the same URL, request regeneration explicitly.

## Operation and recovery

- Pairing exchanges a random, single-use code for a revocable device key. Only hashes are stored server-side. The Mac stores its key in Keychain. Never copy a device key into project variables. The Mac needs outbound HTTPS only.
- Only an explicit request enters the queue. An interrupted request can be reclaimed after a 30-minute lease, up to three total attempts. Each saved image renews the lease. Expired, cancelled and superseded attempts cannot publish a result. Only a complete set becomes reviewable.
- JPEGs are decoded, checked and re-encoded before storage. A separate random path is used per attempt. Cancellation, replacement, failure and recovery attempt to remove the old files after access has been revoked. Storage failures, late uploads and deleted records can leave inaccessible objects. Reconcile those against active revisions before any manual removal using the Storage API.
- To disable, disconnect the Mac, unset the mode in the target environment and redeploy through the release procedure. The previous app ignores both additive tables. Retain private data for a reviewed cleanup. No change to iGUIDE sync is required.
- Run `node --test tests/floor-plans.test.mjs` from the booking directory for eligibility, account isolation, storage restrictions, pairing, cancellation, concurrency and downloads. Also run the full application checks and the PostgreSQL bootstrap check. Use test identities and local fixtures for rehearsals.
