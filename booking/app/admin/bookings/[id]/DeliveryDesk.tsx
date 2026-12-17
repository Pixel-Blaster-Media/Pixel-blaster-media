import Link from "next/link";
import { getServiceSupabase } from "@/lib/supabase/server";
import { reviewDelivery } from "@/lib/listing-workflow/review";
import { tomorrowMorning } from "@/lib/listing-workflow/checklist";
import DeliveryApproval from "./DeliveryApproval";

export default async function DeliveryDesk({
  organizationId: org,
  bookingId: id,
  actorId,
  testAddress,
}: {
  organizationId: string;
  bookingId: string;
  actorId: string;
  testAddress?: string;
}) {
  const db = getServiceSupabase();
  const [snapshot, history, job] = await Promise.all([
    reviewDelivery(org, id, actorId).catch(() => null),
    db
      .from("listing_activity")
      .select("id,actor,message,created_at")
      .eq("organization_id", org)
      .eq("booking_id", id)
      .order("created_at", { ascending: false })
      .limit(60),
    db
      .from("listing_delivery_jobs")
      .select("id,state,due_at,detail,release_downloads,photos_confirmed")
      .eq("organization_id", org)
      .eq("booking_id", id)
      .maybeSingle(),
  ]);
  const review = snapshot?.review;
  const cron = process.env.CRON_SECRET?.length ?? 0;
  return (
    <>
      <Link
        href="/admin/delivery"
        className="inline-flex text-sm font-semibold text-realtor-primary hover:underline"
      >
        ← All deliveries
      </Link>
      <div className="grid items-start gap-5 xl:grid-cols-[1.15fr_1fr]">
        <DeliveryApproval
          key={[review?.fingerprint, job.data?.id, job.data?.state].join("/")}
          bookingId={id}
          review={review ?? null}
          job={job.data}
          testAddress={testAddress}
          tomorrow={tomorrowMorning()}
          scheduleEnabled={process.env.LISTING_DELIVERY_AUTOMATION === "true" && cron >= 32 && cron <= 512}
        />
        <section className="studio-panel min-w-0 space-y-4 p-5">
          <h2 className="text-lg font-semibold">Listing activity</h2>
          {history.error ? (
            <p role="alert">Activity is unavailable.</p>
          ) : !history.data?.length ? (
            <p className="text-sm text-realtor-muted">
              Gallery visits, delivery updates and requests will appear here.
            </p>
          ) : (
            <ol className="max-h-[34rem] space-y-1 overflow-auto">
              {history.data.map((e) => (
                <li
                  key={e.id}
                  className="grid grid-cols-[10px_1fr] gap-3 border-b border-realtor-primary/10 py-3 text-sm"
                >
                  <span
                    className={
                      "mt-1.5 h-2 w-2 rounded-full " +
                      (e.actor === "studio"
                        ? "bg-amber-500"
                        : e.actor === "system"
                          ? "bg-slate-400"
                          : "bg-teal-600")
                    }
                  />
                  <div>
                    <p className="font-medium">{e.message}</p>
                    <p className="mt-1 text-xs text-realtor-muted">
                      {e.actor === "realtor"
                        ? snapshot?.b.profiles.full_name || "Realtor"
                        : e.actor === "studio"
                          ? "Studio"
                          : "System"}{" "}
                      ·{" "}
                      {new Date(e.created_at).toLocaleString("en-CA", {
                        dateStyle: "medium",
                        timeStyle: "short",
                        timeZone: "America/Toronto",
                      })}
                    </p>
                  </div>
                </li>
              ))}
            </ol>
          )}
          <p className="text-xs text-realtor-muted">
            Toronto time · Download requests show when a link was used. Saving a file to a device can’t be
            confirmed.
          </p>
        </section>
      </div>
    </>
  );
}
