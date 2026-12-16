"use client";

import { useActionState, useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { signInForBooking } from "./sign-in";

const fieldStyle = "realtor-field mt-1 min-h-12 w-full rounded-xl px-3 py-2.5 text-base focus:outline-none focus:ring-2 focus:ring-realtor-primary/35";

export default function ReturningClient({ draft, org, initialLogin }: {
  draft: string;
  org: string;
  initialLogin: string;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [identifier, setIdentifier] = useState("");
  const [login, setLogin] = useState("");
  const loginField = useRef<HTMLInputElement>(null);
  const [retry, setRetry] = useState<"email" | "phone" | null>(null);
  const [result, signIn, pending] = useActionState(signInForBooking, null);
  const router = useRouter();
  useEffect(() => {
    if (result?.ok) window.location.reload();
  }, [result]);
  useEffect(() => {
    if (typeof BroadcastChannel === "undefined") return;
    const channel = new BroadcastChannel("pb-booking-login");
    channel.onmessage = ({ data }) => {
      if (data === "password-updated") router.refresh();
    };
    return () => channel.close();
  }, [router]);

  return (
    <div className="realtor-warm-panel pbm-returning rounded-3xl p-4 md:p-5">
      <p className="font-semibold text-realtor-text">Booked with us before?</p>
      <p className="mt-1 text-sm text-realtor-muted">
        Sign in with your phone or email and password to use your saved details.
      </p>
      <form className="mt-3 flex flex-wrap items-end gap-2" onSubmit={event => {
        event.preventDefault();
        const value = identifier.trim() || initialLogin;
        setRetry(null);
        setLogin(value);
        dialog.current?.showModal();
        dialog.current?.querySelector<HTMLInputElement>(value ? "[name=login_password]" : "[name=login]")?.focus();
      }}>
        <label className="min-w-0 flex-auto text-sm">
          Phone number or email
          <input className={fieldStyle} type="text" autoComplete="username" autoCapitalize="none"
            maxLength={254} placeholder="Phone or email" value={identifier} onChange={event => setIdentifier(event.target.value)}/>
        </label>
        <button type="submit" className="min-h-12 grow rounded-full bg-realtor-primary px-4 py-3 text-sm font-semibold text-white">
          Sign in &amp; use my details
        </button>
      </form>
      <dialog ref={dialog} aria-labelledby="booking-sign-in" className="fixed inset-0 m-auto max-h-[90dvh] w-[calc(100%-2rem)] max-w-md overflow-y-auto rounded-3xl bg-realtor-surface p-5 text-realtor-text shadow-xl backdrop:bg-black/40"
        onClose={event => event.currentTarget.querySelector("form")?.reset()}>
        <form action={signIn} onSubmit={() => setRetry(login.includes("@") ? "phone" : "email")} className="space-y-4">
          <input type="hidden" name="org" value={org} />
          <input type="hidden" name="draft" value={draft} />
          <h2 id="booking-sign-in" className="text-xl font-bold">Use your saved details</h2>
          <p className="text-sm text-realtor-muted">Sharing a phone number? Use your own sign-in email. Your booking stays saved while you sign in.</p>
          <label className="block text-sm font-medium">
            Phone number or email
            <input className={fieldStyle} ref={loginField} required name="login" type="text" autoComplete="username"
              autoCapitalize="none" spellCheck={false} value={login} onChange={event => setLogin(event.target.value)} />
          </label>
          <label className="block text-sm font-medium">
            Password
            <input className={fieldStyle} required name="login_password" type="password" autoComplete="current-password" />
          </label>
          {result && !result.ok && retry && <div>
            <p role="alert" className="text-sm text-red-800">{result.error}</p>
            {!result.error.includes("draft expired") && <button type="button"
              className="min-h-11 text-sm font-semibold text-realtor-primary-dark underline"
              onClick={() => { setLogin(""); setRetry(null); loginField.current?.focus(); }}>
              Try {retry} instead
            </button>}
          </div>}
          <a href="/auth/reset" target="_blank" rel="noopener noreferrer" className="inline-flex min-h-11 items-center text-sm font-semibold text-realtor-primary underline">
            Reset password in a new tab
          </a>
          <button type="submit" disabled={pending} className="min-h-12 w-full rounded-full bg-realtor-primary px-4 py-3 font-semibold text-white disabled:opacity-60">
            {pending ? "Signing in…" : "Sign in"}
          </button>
          <button type="button" className="min-h-11 w-full text-sm font-semibold text-realtor-primary" onClick={() => dialog.current?.close()}>
            Back to my booking
          </button>
        </form>
      </dialog>
    </div>
  );
}
