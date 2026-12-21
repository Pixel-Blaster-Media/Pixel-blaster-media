import type { Metadata } from "next";
import { cookies } from "next/headers";

import { companySignInPath } from "@/lib/platform/company-welcome";
import {
  BETA_INVITE_COOKIE,
  getActiveBetaCompanyInvite,
} from "@/lib/platform/beta-invites";

import BetaCompanyForm from "./BetaCompanyForm";

export const dynamic = "force-dynamic";
export const metadata: Metadata = {
  title: "Private beta company setup",
  robots: { index: false, follow: false },
  referrer: "no-referrer",
};

export default async function BetaCompanyOnboardingPage({
  searchParams,
}: {
  searchParams: Promise<{ open?: string; invalid?: string }>;
}) {
  const params = await searchParams;
  const cookieStore = await cookies();
  const token = cookieStore.get(BETA_INVITE_COOKIE)?.value ?? "";
  // Cross-site webmail navigations can omit a Strict cookie for the entire
  // redirect chain. Start a single same-site navigation from this clean URL.
  if (!token && params.open === "1" && !params.invalid) {
    return (
      <div className="realtor-theme mx-auto max-w-lg py-16 text-realtor-text">
        <meta httpEquiv="refresh" content="0;url=/beta/onboarding" />
        <h1 className="text-2xl font-semibold">Opening your invitation…</h1>
        <a
          href="/beta/onboarding"
          className="mt-4 inline-block font-semibold text-realtor-primary underline"
        >
          Continue to company setup
        </a>
      </div>
    );
  }
  const invite = params.invalid
    ? null
    : await getActiveBetaCompanyInvite(token);

  if (!invite) {
    return (
      <div className="pixel-app-skin realtor-theme realtor-backdrop flex min-h-[calc(100svh-13rem)] items-center py-6">
        <section className="realtor-elevated-panel mx-auto w-full max-w-lg rounded-2xl p-6">
          <p className="text-xs font-semibold uppercase tracking-[0.24em] text-realtor-primary">
            Private beta
          </p>
          <h1 className="mt-3 text-2xl font-semibold">
            This setup link is no longer available
          </h1>
          <p className="mt-3 text-sm leading-6 text-realtor-muted">
            If you haven&apos;t finished setup, open the newest invitation in
            your browser with cookies enabled or ask for a fresh link.
          </p>
          <a
            className="mt-5 inline-block font-semibold text-realtor-primary underline"
            href={companySignInPath()}
          >
            Already set up? Sign in to your company
          </a>
          <div>
            <a
              href="/beta/help"
              className="mt-2 inline-flex min-h-11 items-center text-sm font-semibold text-realtor-primary underline"
            >
              Get invitation help
            </a>
          </div>
        </section>
      </div>
    );
  }

  return (
    <div className="pixel-app-skin realtor-theme realtor-backdrop py-5 sm:py-8">
      <div className="mx-auto max-w-3xl">
        <header className="mb-6 px-1">
          <p className="text-xs font-semibold uppercase tracking-[0.26em] text-realtor-primary">
            Invite-only beta
          </p>
          <h1 className="mt-3 text-3xl font-semibold tracking-tight sm:text-4xl">
            Set up your company
          </h1>
          <p className="mt-3 max-w-2xl text-sm leading-6 text-realtor-muted sm:text-base">
            Choose your name, colours and services. Your booking page stays
            private until activation.
          </p>
        </header>
        <BetaCompanyForm
          key={invite.id}
          invitationId={invite.id}
          email={invite.email}
          expiresAt={invite.expiresAt}
        />
        <a
          href="/beta/help"
          target="_blank"
          rel="noreferrer"
          className="mt-2 inline-flex min-h-11 items-center px-1 text-sm font-semibold text-realtor-primary underline"
        >
          Setup help (opens in a new tab)
        </a>
      </div>
    </div>
  );
}
