import Link from "next/link";
import { verifiedReceipt } from "./receipt";

export const dynamic = "force-dynamic";

export default async function BookingSuccessPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const params = await searchParams;
  const completed = await verifiedReceipt(params.draft, params.org);
  if (!completed) {
    return (
      <section className="realtor-elevated-panel space-y-4 rounded-3xl p-6">
        <h1 className="text-2xl font-semibold">Check your booking status</h1>
        <p>This page has no verified receipt. Check your portal or contact the studio before submitting another request.</p>
        <Link className="font-semibold underline" href="/portal">Open client portal</Link>
        {" · "}<a className="font-semibold underline" href="https://www.pixelblastermedia.com/#contact">Contact the studio</a>
      </section>
    );
  }
  const { address, when, services, organizationName } = completed.receipt;
  const { start, end } = completed;
  const googleCalendarHref = start && end
    ? googleCalendarTemplateUrl({
        title: `${organizationName} — media shoot`,
        start: new Date(start),
        end: new Date(end),
      })
    : null;
  const icsHref = start && end ? `/book/success/ics?${completed.query}` : null;

  return (
    <section className="realtor-elevated-panel rounded-3xl p-5 md:p-8">
      <p className="text-xs font-semibold uppercase tracking-wider text-realtor-primary">
        Booking confirmed
      </p>
      <h1 className="mt-2 text-2xl font-semibold text-realtor-text md:text-3xl">
        You are on the calendar.
      </h1>
      <p className="mt-3 max-w-2xl text-sm leading-6 text-realtor-muted">
        {organizationName} · {services.join(", ")}
      </p>

      {address || when ? (
        <dl className="mt-6 grid gap-3 rounded-2xl border border-realtor-primary/15 bg-realtor-surface-muted/60 p-4 text-sm">
          {address ? (
            <div>
              <dt className="text-xs uppercase tracking-wider text-realtor-muted">
                Address
              </dt>
              <dd className="mt-1 font-medium text-realtor-text">{address}</dd>
            </div>
          ) : null}
          {when ? (
            <div>
              <dt className="text-xs uppercase tracking-wider text-realtor-muted">
                When
              </dt>
              <dd className="mt-1 font-medium text-realtor-text">{when} Eastern time</dd>
            </div>
          ) : null}
        </dl>
      ) : null}

      {googleCalendarHref && icsHref ? (
        <div className="mt-4 flex flex-wrap gap-2">
          <a
            href={googleCalendarHref}
            target="_blank"
            rel="noopener noreferrer"
            className="tap-target rounded-full border border-realtor-primary/25 bg-white px-4 py-2 text-sm font-semibold text-realtor-primary transition hover:border-realtor-primary/50 hover:bg-realtor-primary/5"
          >
            Add to Google Calendar
          </a>
          <a
            href={icsHref}
            className="tap-target rounded-full border border-realtor-primary/25 bg-white px-4 py-2 text-sm font-semibold text-realtor-primary transition hover:border-realtor-primary/50 hover:bg-realtor-primary/5"
          >
            Apple / Outlook (.ics)
          </a>
        </div>
      ) : null}

      <p className="mt-6 text-sm text-realtor-muted">
        To reschedule or cancel, use the private link in your confirmation email or contact the studio.
      </p>
      <div className="mt-6 flex flex-wrap gap-3">
        <Link
          href="/book"
          className="tap-target rounded-full bg-brand-light px-5 py-2.5 text-sm font-semibold text-white transition hover:bg-brand"
        >
          Book another shoot
        </Link>
        <Link
          href="/portal"
          className="tap-target rounded-full border border-realtor-primary/20 px-5 py-2.5 text-sm text-realtor-muted transition hover:border-realtor-primary/35 hover:bg-realtor-surface"
        >
          Open portal
        </Link>
      </div>

    </section>
  );
}

function googleCalendarTemplateUrl(args: {
  title: string;
  start: Date;
  end: Date;
}): string {
  const fmt = (d: Date) =>
    d.toISOString().replace(/[-:]/g, "").replace(/\.\d{3}/, "");
  const params = new URLSearchParams({
    action: "TEMPLATE",
    text: args.title,
    dates: `${fmt(args.start)}/${fmt(args.end)}`,
  });
  return `https://calendar.google.com/calendar/render?${params.toString()}`;
}
