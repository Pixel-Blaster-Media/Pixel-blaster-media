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
          Forgot your password?
        </p>
        <h1 className="mt-2 text-2xl font-bold text-realtor-text">
          Send yourself a reset link
        </h1>
        {!sent && <p className="mt-2 text-sm text-realtor-muted">
          Use your booking email. Open the link on this device in the same browser.
        </p>}
      </header>

      {params.error ? (
        <p className="rounded-xl border border-amber-400/40 bg-amber-400/10 p-4 text-sm text-amber-900">
          {params.error === "expired"
            ? "This link may be expired, already used or open in another browser. Open your newest email in the browser where you requested it, or request a new link below."
            : "We couldn't verify that password-reset link right now. Request a fresh link below."}
        </p>
      ) : null}

      {sent ? (
        <div className="space-y-4">
          <p className="rounded-xl border border-emerald-400/30 bg-emerald-400/10 p-4 text-sm text-emerald-800">
            If that email matches an account, a reset link is on its way.
            Open the newest link on this device in this same browser within an hour.
            If your email app opens its own browser, copy the link into this one.
          </p>
          <p className="text-xs text-realtor-muted">
            Didn&apos;t receive it? Double-check the address for typos and{" "}
            <Link href="/auth/reset" className="text-realtor-primary underline">
              try again
            </Link>
            .
          </p>
        </div>
      ) : (
        <ResetRequestForm initialEmail={params.email ?? ""} />
      )}

      <p className="border-t border-realtor-primary/10 pt-4 text-xs text-realtor-muted">
        Remembered it?{" "}
        <Link href="/auth/sign-in" className="text-realtor-primary underline">
          Sign in with your password
        </Link>
        .
      </p>
    </div>
  );
}
