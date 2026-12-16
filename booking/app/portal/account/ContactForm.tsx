"use client";

import { useActionState, useState } from "react";
import type { Choice } from "@/lib/realtors/email-routes";
import { changeMethod, saveChoices, type MethodState } from "./actions";

const input = "realtor-field block w-full rounded-xl border px-3 text-base mt-1 min-h-12";
const button = "rounded-full min-h-12 px-5 py-2 font-semibold text-sm text-white bg-realtor-primary disabled:opacity-60";
const hint = "text-sm leading-relaxed text-realtor-muted";

export function CurrentPassword() {
  return <label className="block text-sm font-medium">Current account password
    <input className={input} required type="password" name="password" autoComplete="current-password" maxLength={4096} />
  </label>;
}

function Feedback({state}: {state: MethodState}) {
  return state.error ? <p role="alert" className="text-sm text-red-800">{state.error}</p> :
    state.success ? <p role="status" className="text-sm font-semibold">{state.success}</p> : null;
}

type ContactOptions = { phoneMode: "sms" | "review" | "off"; preferences: boolean };

export function AddContact({phoneMode, preferences}: ContactOptions) {
  const [version, setVersion] = useState(0);
  return <Enrollment key={version} phoneMode={phoneMode} preferences={preferences} restart={() => setVersion(version + 1)} />;
}

function Enrollment({phoneMode, preferences, restart}: ContactOptions & {restart:()=>void}) {
  const [kind, setKind] = useState("email");
  const manual = kind === "phone" && phoneMode === "review";
  const [value, setValue] = useState("");
  const [state, action, pending] = useActionState(changeMethod, {});
  if (state.challenge) return <form action={action} className="space-y-4">
    <input type="hidden" name="action" value="verify" />
    <input type="hidden" name="id" value={state.challenge} />
    <p className={hint} role="status">Enter the six-digit code sent to <strong className="break-all">{value}</strong>. It expires in 10 minutes.</p>
    <label className="block text-sm font-medium">Verification code
      <input className={input} inputMode="numeric" pattern="[0-9]{6}" autoComplete="one-time-code" required name="code" maxLength={6} />
    </label>
    <Feedback state={state} />
    <div className="flex flex-wrap gap-4">
      <button className={button} disabled={pending}>{pending ? "Checking…" : "Verify contact"}</button>
      <button className="min-h-11 text-sm underline" disabled={pending} type="button" onClick={restart}>Start over</button>
    </div>
  </form>;
  if (state.success) return <div className="space-y-4"><Feedback state={state} />
    <button type="button" className={button} onClick={restart}>Add another contact</button></div>;
  return <form action={action} className="space-y-4">
    <input type="hidden" name="action" value="start" />
    <label className="block text-sm font-medium">Contact type
      <select className={input} name="kind" value={kind} disabled={pending}
        onChange={e => { setKind(e.target.value); setValue(""); }}>
        <option value="email">Sign-in email</option>
        <option value="phone" disabled={phoneMode === "off"}>Sign-in phone</option>
        {preferences && <option value="notifications">Notification email only</option>}
      </select>
    </label>
    <p className={hint}>{manual ?
      "Enter a number you control. We’ll confirm it with you before you can use it with your existing password. Your primary number stays the same." :
      kind === "notifications" ? "For receiving messages only. This address won’t allow sign-in or password resets." :
      "Use a contact you control. Once verified, it works with your existing password."}</p>
    <label className="block text-sm font-medium">{kind === "phone" ? "Additional phone number" : "Email address"}
      <input className={input} name="identifier" type={kind === "phone" ? "tel" : "email"} autoComplete="off"
        maxLength={254} required value={value} readOnly={pending} onChange={e=>setValue(e.target.value)} />
    </label>
    <CurrentPassword />
    <Feedback state={state} />
    <button type="submit" className={button} disabled={pending}>{pending ? "Sending…" : manual ? "Request approval" : "Send verification code"}</button>
  </form>;
}

export function PhoneRequest({id, phone, declined}: {id: string; phone: string; declined: boolean}) {
  const [state, action, pending] = useActionState(changeMethod, {});
  const label = declined ? "Dismiss" : "Cancel request";
  return <div className="pt-4">
    <div className="flex flex-wrap items-center justify-between gap-2">
      <span className="font-medium">{phone.replace(/(\d{3})(\d{3})(\d{4})/, "($1) $2-$3")}</span>
      <span className="rounded-full bg-realtor-primary/10 px-3 py-1 text-xs font-semibold">
        {declined ? "Declined" : "Pending approval"}
      </span>
    </div>
    <p className={hint}>{declined ? "This number wasn’t added. Check the number or contact us for help." :
      "We’ll confirm this number with you. It can’t be used for sign-in yet."}</p>
    <details>
      <summary className="cursor-pointer py-3 text-sm underline text-realtor-primary-dark">
        {label}<span className="sr-only"> for {phone}</span>
      </summary>
      <form action={action} className="space-y-3 pb-3">
        <input type="hidden" name="action" value="cancel-phone" />
        <input type="hidden" name="id" value={id} />
        <CurrentPassword />
        <Feedback state={state} />
        <button className={button} disabled={pending}>{pending ? "Updating…" : declined ? "Confirm dismissal" : "Confirm cancellation"}</button>
      </form>
    </details>
  </div>;
}

export function RemoveContact({id, name}: {id:string; name:string}) {
  const [state, action, pending] = useActionState(changeMethod, {});
  return <details>
    <summary className="cursor-pointer text-sm underline py-3 text-realtor-primary-dark">Remove<span className="sr-only"> {name}</span></summary>
    <form action={action} className="space-y-3 pb-3">
      <p className={hint}>{name.includes("@") ? "Removing this contact also returns any email preferences that use it to your primary inbox." : "You’ll no longer be able to sign in with this number. Your primary contact stays the same."}</p>
      <input type="hidden" name="id" value={id} />
      <input type="hidden" name="action" value="remove" />
      <CurrentPassword />
      <Feedback state={state} />
      <button className={button} disabled={pending}>Confirm removal</button>
    </form>
  </details>;
}

export function EmailPreferences({primary, emails, choices, copies}: {
  primary:string; emails:{id:string;identifier:string}[]; choices:Choice[]; copies:string[];
}) {
  const [state, action, pending] = useActionState(saveChoices, {});
  const initial = (channel:Choice["channel"]) => choices.find(c=>c.channel===channel)?.method_id ?? "";
  const [values, setValues] = useState({
    booking:initial("booking"), delivery:initial("delivery"), billing:initial("billing"),
  });
  const [selected, setSelected] = useState(choices.filter(c=>c.channel==="delivery_cc").map(c=>c.method_id));
  return <form action={action} className="space-y-5">
    <p className={hint}>Choose where each type of email goes. Your password resets always go to your primary account inbox.</p>
    {!emails.length && <p className={hint}>To use a different inbox, add and verify an email above.</p>}
    <div className="grid gap-4 md:grid-cols-3">
      {([["booking", "Bookings & reminders"], ["delivery", "Media deliveries"], ["billing", "New invoices"]] as const).map(([key,label]) =>
        <label className="block min-w-0 text-sm font-medium" key={key}>{label}
          <select className={input} name={key} value={values[key]} onChange={e=>{
            setValues({...values, [key]:e.target.value});
            if (key === "delivery") {
              setSelected(selected.filter(id=>id!==e.target.value));
            }
          }}>
            <option value="">{primary}</option>
            {emails.map(m=><option key={m.id} value={m.id}>{m.identifier}</option>)}
          </select>
        </label>)}
    </div>
    <fieldset className="space-y-1">
      <legend className="text-sm font-semibold mb-1">Media delivery copies</legend>
      <p className={hint}>These people can receive property media. Copies don’t grant account access.</p>
      {copies.length>0 && <p className="break-all text-sm">Copies managed by our team · {copies.join(", ")}</p>}
      {emails.filter(m=>m.id !== values.delivery && !copies.includes(m.identifier)).map(m=>
        <label key={m.id} className="flex min-h-11 items-center gap-3 text-sm break-all">
          <input type="checkbox" className="size-5 shrink-0" name="delivery_cc" value={m.id} checked={selected.includes(m.id)}
            onChange={e=>setSelected(e.target.checked?[...selected,m.id]:selected.filter(id=>id!==m.id))}/>
          {m.identifier}
        </label>)}
    </fieldset>
    <p className={hint}>The invoice address is used on new QuickBooks invoices. Our team controls when invoices are sent.</p>
    <CurrentPassword />
    <Feedback state={state} />
    <button type="submit" className={button} disabled={pending || !emails.length}>{pending ? "Saving…" : "Save email preferences"}</button>
  </form>;
}
