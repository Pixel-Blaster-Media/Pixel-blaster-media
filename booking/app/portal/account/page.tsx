import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { requireUser } from "@/lib/auth/require-user";
import { methodsEnabled, smsReady, verifiedMethods } from "@/lib/realtors/sign-in-methods";
import { loadChoices, routingEnabled } from "@/lib/realtors/email-routes";
import { getServiceSupabase } from "@/lib/supabase/server";
import { AddContact, RemoveContact, PhoneRequest, EmailPreferences } from "./ContactForm";

export const dynamic = "force-dynamic";
export const metadata: Metadata = {title:"Account settings", robots:{index:false,follow:false}};

export default async function AccountSettings() {
  const owner = await requireUser("/portal/account");
  if (owner.role !== "realtor" || !methodsEnabled()) notFound();
  const preferences = routingEnabled();
  const sms = smsReady();
  const [methods, choices, saved, requests] = await Promise.all([
    verifiedMethods(owner).catch(() => null),
    preferences ? loadChoices(owner.organizationId, owner.userId).catch(() => null) : null,
    preferences ? getServiceSupabase().from("profiles").select("delivery_cc_emails")
      .eq("id",owner.userId).eq("organization_id",owner.organizationId).eq("role","realtor").single() : null,
    getServiceSupabase().from("realtor_phone_requests")
      .select("id, phone, status").eq("organization_id", owner.organizationId)
      .eq("profile_id", owner.userId).in("status", ["pending","declined"]).order("created_at"),
  ]);
  const emails = methods?.filter(m=>m.kind==="email") ?? [];
  const panel = "realtor-elevated-panel rounded-3xl p-5 sm:p-7 space-y-4 min-w-0";
  const heading = "text-2xl font-semibold tracking-tight";
  return <div className="mx-auto max-w-4xl space-y-6 text-realtor-text">
    <Link className="inline-flex min-h-11 items-center text-sm font-semibold text-realtor-primary-dark" href="/portal">← My listings</Link>
    <h1 className="text-4xl tracking-tight font-semibold">Account <em>settings</em></h1>
    <div className="grid gap-5 md:grid-cols-2 items-start">
      <section className={panel}>
        <h2 className={heading}>Sign-in &amp; recovery</h2>
        <div className="divide-y divide-realtor-primary/15">
          <div className="py-3"><p className="text-sm text-realtor-muted">Primary email &amp; password recovery</p>
            <p className="font-medium break-all">{owner.email}</p></div>
          {owner.phone && <div className="py-3"><p className="text-sm text-realtor-muted">Primary phone</p>
            <p>{owner.phone}</p><p className="text-sm text-realtor-muted">If shared, use your own sign-in email.</p></div>}
          {methods?.map(m => <div key={m.id} className="pt-3">
            <p className="text-sm text-realtor-muted">{m.can_login ? "Verified sign-in " + m.kind : "Notifications only"}</p>
            <p className="font-medium break-all">{m.identifier}</p>
            <RemoveContact id={m.id} name={m.identifier} />
          </div>)}
          {requests.data?.map(r => r.phone && <PhoneRequest key={r.id} id={r.id} phone={r.phone} declined={r.status === "declined"} />)}
          {requests.error && <p role="alert" className="py-3 text-sm text-red-800">Phone requests couldn’t load. Refresh to try again.</p>}
        </div>
        <Link href="/auth/reset" className="inline-flex min-h-11 items-center text-sm underline font-semibold text-realtor-primary-dark">Reset password</Link>
      </section>
      <section className={panel}>
        <h2 className={heading}>Add a contact</h2>
        {methods ? <AddContact phoneMode={sms ? "sms" : requests.data ? "review" : "off"} preferences={preferences} /> :
          <p role="alert">Couldn’t load your contacts. Please refresh to try again.</p>}
      </section>
    </div>
    {preferences && <section className={panel}>
      <h2 className={heading}>Email preferences</h2>
      {methods && choices && saved?.data ?
        <EmailPreferences key={JSON.stringify(emails)} primary={owner.email}
          emails={emails} choices={choices} copies={saved.data.delivery_cc_emails ?? []} /> :
        <p role="alert">Couldn’t load email preferences. Please refresh to try again.</p>}
    </section>}
  </div>;
}
