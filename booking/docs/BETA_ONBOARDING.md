# Invite-only beta company onboarding

The private-beta path lets a platform owner invite a small number of business owners without opening unrestricted public company registration.

## Operator flow

1. Sign in as the configured platform owner.
2. Open **Settings → Companies**.
3. Under **Invite-only beta**, enter one email address that has never had an account here. Select **Invite beta company**. Check the result before entering another address.
4. Each owner gets a personal seven-day link. They should open **Set up my company** in their regular browser and keep the link private.
5. The owner chooses a company name, booking handle, colours and whether to start with sample services. A taken handle can be changed before any workspace is reserved.
6. After setup, the owner enters the same email on **Sign in to your workspace**. They can also reach sign-in through the welcome email. Only request one link at a time.
7. Open the newest one-time sign-in link in the same browser on the same device. Check the company name, pricing and working hours. Use fictional details for a trial and leave real customer and provider connections alone.
8. The public page stays private. When the company is ready for customers, the platform owner can choose **Activate booking link** under **Existing companies**. This makes the page public.

## When someone gets stuck

Open **Settings → Companies → Invitation help & tester guide** for the platform troubleshooting steps. Send testers the clean [Booking help page](https://pixelblastermedia.com/beta/help) or its [one-page PDF](https://pixelblastermedia.com/beta/booking-quick-start.pdf). Both are available before sign-in and neither grants access. After sign-in testers can find the page under **Settings → Help & troubleshooting**. Never share a personal setup or sign-in link as a help link.

- If an email is missing, check the spelling and the recipient’s spam folder. Sending to the same address again preserves the original link without sending another message. Use **Revoke** on the pending invitation before issuing a replacement. Check with the recipient first if delivery was unconfirmed.
- A used link offers company sign-in. Owners who have already finished setup should sign in with their original address. If a sign-in link opened in another browser, wait at least a minute after the last request and request one new link in the intended browser. The inbox screen never confirms whether an address is registered or promises that a rate-limited request sent email.
- If setup stops after the workspace is reserved, retry with the same details. A different name, handle, colour or catalogue choice cannot overwrite them. After the recovery window, use **Reconcile provisioning** on the original invitation. Avoid creating a second workspace or using a different address to recover it.

## Security boundaries

- Public Auth signup remains disabled. After a recipient submits their personal invitation, the server verifies the reserved email, company, deadline and private provisioning key. Only this path confirms the new beta address for Auth. Unconfirmed accounts cannot request a first magic link with signup disabled. Setup creates no password or signed-in session. The owner must still receive and open the one-time email to sign in.
- A valid 256-bit bearer token is required to reach company setup.
- Only the SHA-256 token hash is stored; the raw token exists only in the invitation link and a short-lived `HttpOnly`, `Secure`, `SameSite=Strict` cookie.
- The token-bearing route immediately redirects to a clean URL on the browser-facing domain with a no-referrer/no-store response. If webmail withheld the Strict cookie during the redirect, that page initiates one same-site navigation. Opening the email alone never consumes the invitation.
- A non-secret invitation ID binds a submitted form to the current cookie. A second browser tab cannot silently substitute a different owner.
- Invitations are bound to one normalized email, expire after seven days, and are consumed by one organization.
- Provisioning inputs are persisted on first use; identical retries resume the same organization and changed-input retries fail closed.
- New organizations start in `onboarding` and cannot resolve through any public booking page or booking action until the platform owner activates them.
- Company ownership is finalized only when that email is the new organization's owner.
- The recipient cannot choose an arbitrary owner email or existing organization.
- New tenants receive separate customers, bookings, branding, availability, and integration records.
- Beta starter services copy active service names, prices, durations and booking rules. Inactive services, promotional copy, linked examples, provider credentials, customer data, booking history and integration mappings stay with the original studio.
- Platform invite issuance and revocation remain behind the explicit platform-admin allowlist.

## Failure and retry behavior

- Invitation issuance is serialized per email. An ambiguous retry preserves the existing link; replacement requires an explicit successful revocation first.
- If invitation email delivery is uncertain, the invite is preserved and shown to the operator for revocation/replacement; the raw link is not logged or exposed in action state.
- Company provisioning is row-locked and first-write-wins. Retrying the same immutable details resumes the same reserved organization; different details cannot overwrite it.
- Invitation issuance and Auth identity insertion share the same database advisory lock. An issued email is reserved, and provisioning Auth creation requires the invitation's private one-time provisioning capability.
- Auth creation reuses the existing protected-marker recovery path, so an accepted-but-response-lost mutation does not create a second identity. The provisioning capability is removed after ownership is finalized.
- Owner instructions contain a stable sign-in-page URL rather than a pre-generated Auth token. Retries therefore cannot invalidate a previously delivered magic link; the owner requests a fresh one-time link when ready to sign in.
- Provisioning that exceeds its bounded attempt window becomes reconciliation-visible. Active provisioning cannot be reconciled early; after expiry the platform owner can safely reopen the same invitation, Auth identity, and hidden organization for an idempotent retry.
- Invitation completion is row-locked and idempotent for the same user and organization. It rejects revocation, identity/owner mismatch, and attempts to switch a completed invite.

## Production rollout

This feature is migration-first:

1. Run all Node, PostgreSQL, typecheck, lint, build, and setup-determinism gates.
2. Probe `20260720120000_beta_company_invitations.sql` against linked production inside a rollback-only transaction.
3. Apply and verify only that exact migration.
4. Configure `BETA_COMPANY_ONBOARDING_ENABLED=false` and deploy the compatible application build.
5. Verify `/api/health`, `/beta/join`, `/beta/onboarding`, the hidden-company booking denial, and the platform Companies page.
6. Set `BETA_COMPANY_ONBOARDING_ENABLED=true`, redeploy, and confirm the platform-only invitation form appears.
7. Issue the first real beta invitation only after those checks pass.

Do not use broad migration-history repair or `--include-all` operations for this rollout.
