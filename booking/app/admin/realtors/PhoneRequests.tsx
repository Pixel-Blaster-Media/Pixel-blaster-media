"use client";

import { useActionState, useState } from "react";
import { reviewPhoneRequest } from "./phone-actions";

type PhoneRequest = {
  id: string;
  phone: string;
  created_at: string;
  owner: { full_name: string | null; email: string; phone: string | null };
};

export default function PhoneRequests({requests, count}: {requests: PhoneRequest[]; count: number}) {
  const [state, action, pending] = useActionState(reviewPhoneRequest, {});
  const [confirmed, setConfirmed] = useState<string | null>(null);
  if (!requests.length && !state.success && !state.error) return null;

  return <section className="rounded-2xl border border-realtor-primary/20 bg-white p-4 sm:p-6" aria-label="Sign-in phone requests">
    {state.success && <p role="status" className="text-sm font-medium text-realtor-primary-dark">{state.success}</p>}
    {state.error && <p role="alert" className="text-sm text-red-800">{state.error}</p>}
    {requests.length > 0 && <>
      <div className="flex flex-wrap items-center gap-2">
        <h2 className="text-lg font-semibold tracking-tight">Sign-in phone requests</h2>
        <span className="rounded-full bg-realtor-primary/10 px-3 py-1 text-xs font-semibold">{count} pending</span>
      </div>
      <p className="mt-1 text-sm text-realtor-muted">
        Contact the realtor using the email or primary number already on file. Confirm they control the requested number before approving.
        {count > requests.length && " Showing the oldest requests first. More will appear as you review them."}
      </p>
      <div className="mt-3 max-h-[65svh] divide-y divide-realtor-primary/15 overflow-auto">
        {requests.map(({id, owner, phone, created_at}) => (
          <form key={id} action={action} className="grid items-center gap-4 py-4 md:grid-cols-2 xl:grid-cols-3">
            <input type="hidden" name="request" value={id} />
            <div className="min-w-0">
              <p className="break-words font-semibold">{owner.full_name || "Realtor"}</p>
              <a className="break-all text-sm underline" href={`mailto:${owner.email}`}>{owner.email}</a>
              <p className="text-sm text-realtor-muted">Primary phone</p>
              {owner.phone ? <a className="underline" href={`tel:${owner.phone.replace(/[^\d+]/g,"")}`}>{owner.phone}</a> : "None on file"}
            </div>
            <div>
              <p className="text-sm text-realtor-muted">Requested sign-in number</p>
              <p className="text-xl font-semibold tabular-nums">{phone.replace(/(\d{3})(\d{3})(\d{4})/, "($1) $2-$3")}</p>
              <time dateTime={created_at} className="text-xs text-realtor-muted">{new Date(created_at).toLocaleDateString("en-CA", {
                timeZone:"America/Toronto", day:"numeric", month:"short", year:"numeric",
              })}</time>
            </div>
            <div className="space-y-3 md:col-span-2 xl:col-span-1">
              <label className="flex cursor-pointer items-start gap-2 text-sm">
                <input className="mt-0.5 size-5 shrink-0 accent-realtor-primary" name="confirmed" type="checkbox" disabled={pending}
                  checked={confirmed === id} onChange={e=>setConfirmed(e.target.checked ? id : null)} />
                I confirmed this number with the realtor.
              </label>
              <div className="flex flex-wrap gap-2">
                <button className="min-h-11 rounded-full bg-realtor-primary px-5 text-sm font-semibold text-white disabled:opacity-50"
                  name="decision" value="approve" disabled={pending || confirmed !== id}>Approve</button>
                <button className="min-h-11 rounded-full border border-realtor-primary/25 px-5 text-sm font-semibold text-realtor-primary-dark"
                  name="decision" value="decline" disabled={pending}>Decline</button>
              </div>
            </div>
          </form>
        ))}
      </div>
    </>}
  </section>;
}
