import Link from "next/link";
import { requireUser } from "@/lib/auth/require-user";
import { readClientInvoice } from "@/lib/integrations/quickbooks/portal";

export const dynamic = "force-dynamic";
export const metadata = {
  title: "Invoice",
  robots: { index: false, follow: false },
  referrer: "no-referrer" as const,
};
const money = (cents: number) =>
  new Intl.NumberFormat("en-CA", { style: "currency", currency: "CAD" }).format(cents / 100);
const status = { open: "Open", partial: "Partially paid", paid: "Paid", void: "Void" };

export default async function ClientInvoice({ params }: { params: Promise<{ bookingId: string }> }) {
  const { bookingId } = await params;
  const user = await requireUser("/portal/invoices/" + encodeURIComponent(bookingId));
  const current = await readClientInvoice(user, bookingId).catch(() => null);
  if (!current)
    return (
      <section className="mx-auto max-w-lg space-y-4 rounded-2xl bg-white p-6">
        <h1 className="text-xl font-semibold">Invoice unavailable</h1>
        <p>
          Use the account on the invoice, or contact the studio for a copy. Your listing and downloads are still
          available.
        </p>
        <Link className="inline-flex min-h-11 items-center font-semibold underline" href="/portal">
          Back to listings
        </Link>
      </section>
    );
  const { receipt, link } = current;
  return (
    <section className="mx-auto max-w-lg space-y-6 rounded-2xl border border-realtor-primary/15 bg-white p-6 text-realtor-text">
      <div className="space-y-2">
        <p className="text-sm font-medium text-realtor-muted">QuickBooks Online</p>
        <h1 className="break-words text-2xl font-semibold">Invoice {receipt.invoiceNumber}</h1>
        <p className="font-medium">{status[receipt.status]}</p>
      </div>
      {receipt.status !== "void" && (
        <dl className="space-y-3 border-y border-realtor-primary/15 py-5 tabular-nums">
          <div className="flex justify-between">
            <dt>Total</dt>
            <dd>{money(receipt.totalCents)}</dd>
          </div>
          <div className="flex justify-between font-semibold">
            <dt>Balance due</dt>
            <dd>{money(receipt.balanceCents)} CAD</dd>
          </div>
        </dl>
      )}
      {receipt.balanceCents > 0 && (
        <p className="text-sm">
          Already sent an e-transfer? Allow time for the studio to match it to this invoice before paying again.
        </p>
      )}
      {link ? (
        <a
          href={link}
          referrerPolicy="no-referrer"
          rel="noopener noreferrer"
          className="inline-flex min-h-12 w-full items-center justify-center rounded-full bg-realtor-primary px-4 py-3 font-semibold text-white"
        >
          View invoice in QuickBooks
        </a>
      ) : (
        receipt.status !== "void" && (
          <p>QuickBooks hasn’t provided an online link. Contact the studio if you need a copy.</p>
        )
      )}
      <Link
        className="inline-flex min-h-11 items-center font-semibold underline"
        href={"/portal/" + current.propertyId + "?booking=" + bookingId}
      >
        Back to listing
      </Link>
    </section>
  );
}
