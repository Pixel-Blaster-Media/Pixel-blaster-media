import type { Metadata } from "next";
import Link from "next/link";

import ResetRequestForm from "./ResetRequestForm";

export const metadata: Metadata = { title: "Reset password" };

export default async function ResetPage({
  searchParams,
}: {
  searchParams: Promise<{ sent?: string; email?: string; error?: string }>;
}) {
  const params = await searchParams;
  const sent = params.sent === "1";

  return (
    <div className="space-y-6">
      <header>
        <p className="text-xs uppercase tracking-[0.2em] text-realtor-primary">
          {sent ? "Password reset" : "Forgot your password?"}
        </p>
        <h1 className="mt-2 text-2xl font-bold text-realtor-text">
          {sent ? "Check your inbox" : "Send yourself a reset link"}
        </h1>
        {!sent && !params.error ? (
          <p className="mt-2 text-sm text-realtor-muted">
            Use your sign-in email. Open the link from your primary account inbox in this same browser.
          </p>
        ) : null}
      </header>

      {params.error && !sent ? (
        <p className="rounded-xl border border-amber-400/40 bg-amber-400/10 p-4 text-sm text-amber-900">
          {params.error === "expired"
            ? "This link may have expired or already been used. Open the newest link in the browser where you requested it, or get a new one below."
            : "We couldn't verify that password-reset link right now. Request a fresh link below."}
        </p>
      ) : null}

      {sent ? (
        <div className="space-y-4">
          <p className="text-sm leading-6 text-realtor-text">
            If that email matches an account, a reset link is on its way to the primary account inbox.
            Open the newest link in this browser within an hour. If your email
            app opens its own browser, copy the link into this one.
          </p>
          <aside className="rounded-xl border border-realtor-primary/20 bg-realtor-soft p-4 text-sm leading-6 text-realtor-text">
            <strong>Can’t find the email?</strong>
            <p className="mt-1">
              Check Spam or Junk for “Reset Your Password”. If you find it there,
              mark it as not spam.
            </p>
            <Link href="/auth/reset" className="mt-2 inline-flex min-h-11 items-center font-semibold text-realtor-primary-dark underline">
              Try another email or resend
            </Link>
          </aside>
        </div>
      ) : (
        <ResetRequestForm initialEmail={params.email ?? ""} />
      )}

      <p className="border-t border-realtor-primary/10 pt-3 text-sm text-realtor-muted">
        Remembered it?{" "}
        <Link href="/auth/sign-in" className="inline-flex min-h-11 items-center text-realtor-primary-dark underline">
          Sign in with your password
        </Link>
      </p>
    </div>
  );
}
