# QuickBooks Online Canada

Booking can prepare a Canadian dollar invoice from a saved shoot and show
the balance from QuickBooks. **Connecting starts with invoicing paused.**
Booking never submits a charge, initiates an e-transfer, marks a payment
received, or asks QuickBooks to send an email. An existing Booking
confirmation or approved delivery can include a link to the signed-in portal.
Existing payment methods and fees stay with the provider.

## First connection

1. After the site owner has completed the setup below, open **Settings →
   Connections → QuickBooks → Manage connection & invoice mapping**.
   Select **Connect QuickBooks** and sign in to Intuit. Choose the company
   you use for invoices. Return to the same studio and browser.
2. Check the company name and whether you see a live company or sandbox.
   If either is wrong, leave invoicing paused and disconnect. A reconnection
   also starts paused and requires fresh selections.
3. Select the existing QuickBooks service that posts to the correct income
   account. This version uses that one service for all lines. Booking includes
   each booked service name, property address and full line amount. A quantity
   of two is billed as one line for the two units together.
4. Verify that your Booking prices are before tax. Choose the active sales
   code that applies to the shoot. For a taxable Ontario supply this could be
   HST ON at 13%. Confirm your own sales tax treatment. A zero-rated supply
   and an exempt supply can both have a zero rate. Leave **Hold for review**
   selected unless one verified zero rate code is right for all your items
   marked non-taxable. Combined rates and purchase-only codes are unavailable.
5. Select **Only when I approve each invoice**, confirm the company and tax
   choices, then select **Save manual approval**. This saves the configuration.
   It does not create a customer or invoice.

## Review the first shoot

Open a confirmed shoot and save any edits. Choose **Details → Invoice and
billing → Review invoice**. This looks up the customer by primary email and
checks the company and mappings. A preview does not create a customer or
invoice.

- Check the customer, whether the customer is new, billing email, address and
  unit, services, tax, and total. For a $350 taxable subtotal at 13% the
  example total is $395.50 CAD. QuickBooks provides the final total. Small
  differences from line-by-line versus grouped rounding are checked.
- New bookings retain their price and taxability. For older lines with no
  tax snapshot, verify the current catalogue against the original quote.
  If no saved items exist, manual review can use legacy service prices.
  An older booking without verified amounts should stay in manual billing.
- Search QuickBooks for any invoice already created outside Booking.
  **Do not confirm a second invoice.** The duplicate guard applies to
  Booking’s own request for this shoot. There is no bulk import or automatic
  match to unrelated existing invoices.
- Stop at **Cancel** to review without posting. Only select **Create invoice
  in QuickBooks** for a real, previously unbilled job you intend to invoice.
  An exact customer match is reused. A verified miss creates a new customer.
  Ambiguous matches require review. Use **Open in QuickBooks** to check
  the result and send it there if needed.

## Balances and delivery

Apply direct e-transfers to the correct invoice in QuickBooks. Booking does
not monitor your bank. **Refresh status** asks QuickBooks for the current
balance. The existing five-minute integration task takes up to eight due
invoices per run. Open and partial invoices are normally due again after
30 minutes. Paid and void invoices are checked again after a day. These are
target intervals, not a promise of real-time updates. A failed read keeps the
last verified balance. A reversal can reopen an invoice.

Only the signed-in realtor who owns the booking and matches its billing
address can open the production invoice page. The page rechecks the company,
customer and invoice with QuickBooks. When Intuit provides an eligible
client link, **View invoice in QuickBooks** opens it. Otherwise the balance
can still be shown and the studio can send a copy directly from QuickBooks.
The link for staff belongs inside the admin area. Clients never need an
admin login. Changes to billing preferences can suppress the email link.
An alternate billing contact may need their copy sent directly from QuickBooks.

Invoices never decide who can download photos. A pending bill or a recorded
billing exception can leave the approved delivery intact without an invoice
link. Changes to files, recipients or access, or an unverified in-progress
write can still require a fresh delivery review.

## Optional automatic creation

Only consider this after checking the manual workflow. Choose the timing
in **Settings → Business → Billing**, then confirm **Automatically for new
bookings** under QuickBooks. Only qualifying Ontario shoots with a 13%
tax setting, booked after activation with saved prices and tax flags, can
be invoiced automatically. The default timing is set by the studio. A change
of province, missing price, unsupported tax code, or unresolved customer match
needs manual review. Older shoots are never swept into a catch-up run.
Pausing and re-enabling starts a fresh cutoff. Check QuickBooks before
invoicing any previously billed job.

## If something gets stuck

| Symptom | What to do |
| --- | --- |
| Connection pending or disabled | Ask the site owner to verify the approved environment, studio and callback. Keep using QuickBooks normally. |
| Consent expired or denied | Start again in the same browser with the correct admin account. Denying consent leaves the existing connection unchanged. |
| Company cannot be verified | Check Canadian company, CAD, sales tax setup and the company previously linked to this studio. Use the original company for its invoice history. |
| No usable service or rate | In QuickBooks verify an active Service and a sales tax code with a single active sales rate. Reload Connections. |
| Two customers share the email | Identify the correct customer in QuickBooks and resolve the duplicate contact details there before reviewing again. |
| Booking changed | Save the edits and review the customer, address and totals again. |
| Balance could not be refreshed | Check the company and session, then use Refresh status. Verify the invoice directly in QuickBooks if necessary. |
| Invoice needs reconciliation | Stop. Do not retry creation. Look in QuickBooks and Integration jobs. Follow the recovery steps below. |

For an interrupted creation, inspect the QuickBooks invoice and compare its
private Booking reference, customer, lines, taxes and amounts. **Verify and
adopt existing invoice** takes a numeric transaction ID and an investigation
note. This reads the invoice and saves only an exact match after the active
claim expires. A display invoice number is different from the transaction ID.
If there is no exact match or saved request, keep the hold in place and
escalate to the site owner. Do not clear the database claim or replay an
unknown request. Customer creation alone may have succeeded.

## Site owner setup

Use the [Intuit Developer portal](https://developer.intuit.com/) and a
QuickBooks Online app with scope `com.intuit.quickbooks.accounting`.
Intuit may require additional company information and production review.
The connection in another product, including a bookkeeping assistant, does
not authorize Booking.

Booking uses its own sign-in. Set these production values in Intuit Developer.

| Intuit field | Value |
| --- | --- |
| Host domain | `pixelblastermedia.com` |
| Launch URL | `https://pixelblastermedia.com/auth/sign-in` |
| Connect or reconnect URL | `https://pixelblastermedia.com/admin/settings/integrations` |
| Disconnect URL | `https://pixelblastermedia.com/auth/quickbooks-disconnected.html` |
| OAuth redirect URI | `https://pixelblastermedia.com/api/integrations/quickbooks/callback` |

The disconnect page explains how to remove the saved connection after
revoking access in Intuit. Opening the page never modifies an account.
Only an authenticated studio administrator can disconnect in Booking.
Use the operator's approved public privacy policy and licence agreement.
Intuit must approve the production assessment before issuing live keys.
[Review Intuit's production checklist](https://developer.intuit.com/app/developer/qbo/docs/go-live/publish-app).

Use separate development keys, an isolated database and a Canadian sandbox
for testing. Never point a sandbox at the live database. A company’s invoice
history binds the studio to that environment and company.

Use a server-side secret store. Do not put credentials in Git, screenshots,
logs, tickets, or chat. Configure only the intended deployment target.

| Setting | Value |
| --- | --- |
| `NEXT_PUBLIC_APP_URL` | Canonical HTTPS origin without a subpath, matching the Intuit callback |
| `QUICKBOOKS_CLIENT_ID`, `QUICKBOOKS_CLIENT_SECRET` | Intuit keys for the selected environment, server only |
| `QUICKBOOKS_TOKEN_KEY` | Private random 32-byte key, hex encoded. Encrypts the company ID and both OAuth tokens together with AES-256-GCM. |
| `QUICKBOOKS_COMPANY_KEY` | Separate private random 32-byte key, hex encoded. Maintains the company reference across reconnects. |
| `QUICKBOOKS_ENVIRONMENT` | Explicitly `production` for real books or `sandbox` for tests. Defaults to sandbox |
| `QUICKBOOKS_ORGANIZATION_ID` | For the first rollout, the approved studio UUID. Omit only for a deliberate multi-studio rollout. A blank or invalid value disables connections |
| `CRON_SECRET` | Existing protected scheduler secret, 32 to 512 characters, for scheduled balance checks |

Keep both keys in the server secret store, separate from the database.
Use different keys for each environment. Missing, malformed or reused keys
block consent. Never expose them through a public client variable.

The private connection row stores an authenticated encrypted record in
`refresh_token`. Its `access_token` column stays empty. The numeric
`realm_id` on connections and invoice history holds a stable keyed reference
to the company. Staff invoice links resolve the real company ID only after
checking the administrator, booking, confirmed invoice and connection.
A production upgrade with existing plain-text connections or company-bound
history needs a separate reviewed conversion before release. Never silently
replace an existing company reference. A pending request with no company,
payload or provider activity needs no conversion.

Keep the company key for the full life of invoice history. Changing it
requires a coordinated migration of the references. To replace a token key,
pause creation and disconnect while the old key still works. Rotate the token
key in the secret store, deploy, then reconnect and verify the same company
and mappings. If a key is lost, revoke the app in Intuit before reconnecting.

1. Follow the [production release process](PRODUCTION_RELEASE_EVIDENCE.md).
   Verify the migration ledger, actual schema, service-only grants and any
   existing company links. Check for duplicate company links before the
   unique index. Keep creation paused. Apply the reviewed
   `20261221203000_quickbooks_canada.sql` only after approval. Never apply
   the full generated setup to a running site.
2. Deploy the reviewed code with the correct environment. Confirm the callback,
   scope, site origin, and scheduler authorization. Link one approved studio.
   Before a live write, confirm the company, active service and tax code,
   preview a shoot and stop without creating an invoice.
3. For local regression checks, use Node 24 from `booking`. Run `npm ci`,
   `npm run test:invoice`, `npm test`, `npm run typecheck` and `npm run lint`.
   With PostgreSQL 17, set `POSTGRES_BIN` to its bin directory and run
   `npm run test:postgres:invoice`. These checks require no live Intuit keys.

## Pause and rollback

Select **Pause new invoices** to stop new creation and keep balance checks.
This cannot recall a request already sent to Intuit. **Disconnect** removes
the local connection and attempts to revoke Intuit access. If revocation
cannot be confirmed, remove the app in QuickBooks too. Existing invoices
remain in QuickBooks. For application rollback, pause and disconnect first,
remove the Intuit keys from the affected deployment and restore the previous
approved version through the release process. Preserve the additive schema,
invoice history and unresolved claims. Never delete or void invoices as part
of a code rollback.
