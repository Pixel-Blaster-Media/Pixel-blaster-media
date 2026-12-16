"use client";

import Link from "next/link";
import { useActionState, useEffect, useRef, useState } from "react";
import { useFormStatus } from "react-dom";

import { signInWithPassword, type PasswordSignInState } from "./actions";

const initial: PasswordSignInState | null = null;

export default function PasswordSignInForm({ next }: { next?: string }) {
  const realtor = next?.startsWith("/auth/continue?audience=realtor&");
  const field = useRef<HTMLInputElement>(null);
  const [identifier, setIdentifier] = useState("");
  const [retry, setRetry] = useState<"email" | "phone" | null>(null);
  const [state, formAction] = useActionState(signInWithPassword, initial);

  useEffect(() => {
    if (state?.redirectTo) window.location.replace(state.redirectTo);
  }, [state]);

  if (state?.redirectTo) {
    return (
      <p role="status">
        Signed in. <a href={state.redirectTo}>Continue to your account</a>
      </p>
    );
  }

  return (
    <form action={formAction} onSubmit={() => {
      if (realtor) setRetry(identifier.includes("@") ? "phone" : "email");
    }} className="space-y-4">
      <input type="hidden" name="next" value={next ?? "/admin"} />
      <label className="block">
        <span className="text-xs font-medium uppercase tracking-wider text-realtor-muted">
          {realtor ? "Phone number or email" : "Email"}
        </span>
        <input
          type={realtor ? "text" : "email"}
          name="email"
          ref={field}
          value={identifier}
          onChange={event => setIdentifier(event.target.value)}
          aria-describedby={realtor ? "portal-login-hint" : undefined}
          autoComplete={realtor ? "username" : "email"}
          autoCapitalize="none"
          spellCheck={false}
          required
          className="realtor-field mt-1 min-h-11 w-full rounded-xl px-3 py-2 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-realtor-primary"
        />
      </label>
      {realtor && <p id="portal-login-hint" className="text-sm text-realtor-muted">
        Sharing a phone number? Use your own sign-in email.
      </p>}
      <label className="block">
        <span className="flex items-center justify-between text-xs font-medium uppercase tracking-wider text-realtor-muted">
          <span>Password</span>
          <Link
            href="/auth/reset"
            className="-my-2 inline-flex min-h-11 items-center text-sm normal-case tracking-normal text-realtor-primary-dark underline underline-offset-2"
          >
            Forgot password?
          </Link>
        </span>
        <input
          type="password"
          name="password"
          autoComplete="current-password"
          required
          className="realtor-field mt-1 min-h-11 w-full rounded-xl px-3 py-2 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-realtor-primary"
        />
      </label>
      {state?.error && (!realtor || retry) && <div>
        <p role="alert" className="text-sm text-red-800">{state.error}</p>
        {retry && <button type="button" className="min-h-11 text-sm font-semibold text-realtor-primary-dark underline"
          onClick={() => { setIdentifier(""); setRetry(null); field.current?.focus(); }}>
          Try {retry} instead
        </button>}
      </div>}
      <SubmitButton />
    </form>
  );
}

function SubmitButton() {
  const { pending } = useFormStatus();
  return (
    <button
      type="submit"
      disabled={pending}
      className="min-h-11 w-full rounded-full bg-realtor-primary px-4 py-2 font-semibold text-white transition hover:bg-realtor-primary-light focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-realtor-primary disabled:cursor-not-allowed disabled:opacity-60"
    >
      {pending ? "Signing in…" : "Sign in"}
    </button>
  );
}
