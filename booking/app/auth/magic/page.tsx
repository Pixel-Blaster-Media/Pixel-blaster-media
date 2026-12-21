import Link from "next/link";

import {
  buildLoginContinuationPath,
  safePostAuthPath,
  type LoginAudience,
} from "@/lib/auth/account-destination";
import {
  COMPANY_WELCOME_PATH,
  companySignInPath,
} from "@/lib/platform/company-welcome";

import SignInForm from "../sign-in/SignInForm";

export default async function MagicLinkPage({
  searchParams,
}: {
  searchParams: Promise<{ audience?: string; next?: string; setup?: string }>;
}) {
  const params = await searchParams;
  const audience: LoginAudience =
    params.audience === "realtor" ? "realtor" : "company";
  const continuation = params.next
    ? safePostAuthPath(params.next)
    : buildLoginContinuationPath(audience, null);
  if (audience === "company" && continuation === COMPANY_WELCOME_PATH) {
    if (params.setup === "requested") {
      return (
        <div className="space-y-5">
          <h1 className="text-3xl font-bold text-realtor-text">
            Check your inbox
          </h1>
          <p className="leading-6 text-realtor-muted">
            If the address matches your company account, look for a sign-in
            email. Open the newest link in this browser on this device.
          </p>
          <p className="text-sm leading-6 text-realtor-muted">
            Check Spam or Junk too. Requests less than a minute apart may not
            send another email. Wait at least one minute, then try your invited
            address again.
          </p>
          <Link
            href={companySignInPath()}
            className="inline-flex min-h-11 items-center font-semibold text-realtor-primary underline"
          >
            Request a new sign-in link
          </Link>
          <CompanyHelpLink />
        </div>
      );
    }
    const created =
      params.setup === "created" || params.setup === "unconfirmed";
    return (
      <div className="space-y-5">
        <header>
          <p className="text-xs font-semibold uppercase tracking-[0.2em] text-realtor-primary">
            {created ? "Company created" : "Photography company"}
          </p>
          <h1 className="mt-2 text-3xl font-bold text-realtor-text">
            Sign in to your workspace
          </h1>
        </header>
        {params.setup === "retry" ? (
          <p
            role="alert"
            className="rounded-xl bg-amber-50 p-3 text-sm text-amber-900"
          >
            That link couldn&apos;t sign you in here. It may have expired or
            opened in a different browser. Your setup is saved. Wait at least
            one minute after your last request, then ask for a new link here.
          </p>
        ) : null}
        {params.setup === "unconfirmed" ? (
          <p
            role="status"
            className="rounded-xl bg-amber-50 p-3 text-sm text-amber-900"
          >
            We couldn&apos;t confirm delivery of the welcome email. You can
            still sign in here.
          </p>
        ) : null}
        <p className="text-sm leading-6 text-realtor-muted">
          Enter the email address that received your invitation. Open the newest
          sign-in link in this browser on this device.
        </p>
        <SignInForm next={continuation} />
        <CompanyHelpLink />
        {created ? (
          <p className="text-sm leading-6 text-realtor-muted">
            Your booking page stays private until the platform owner activates
            it.
          </p>
        ) : null}
      </div>
    );
  }

  const backParams = new URLSearchParams({
    audience,
    next: continuation,
  });

  return (
    <div className="space-y-6">
      <header>
        <p className="text-xs font-semibold uppercase tracking-[0.2em] text-realtor-primary">
          {audience === "company" ? "Photography company" : "Realtor or agent"}
        </p>
        <h1 className="mt-2 text-3xl font-bold text-realtor-text">
          Email me a sign-in link
        </h1>
        <p className="mt-2 text-sm leading-6 text-realtor-muted">
          Enter the email already linked to your workspace. Unknown emails do
          not create accounts.
        </p>
      </header>
      <SignInForm next={continuation} />
      <p className="text-xs text-realtor-muted">
        Prefer your password?{" "}
        <Link
          href={`/auth/sign-in?${backParams.toString()}`}
          className="font-semibold text-realtor-primary underline"
        >
          Return to login
        </Link>
        .
      </p>
    </div>
  );
}

function CompanyHelpLink() {
  return (
    <div>
      <a
        href="/beta/help"
        target="_blank"
        rel="noreferrer"
        className="inline-flex min-h-11 items-center text-sm font-semibold text-realtor-primary underline"
      >
        Sign-in help (opens in a new tab)
      </a>
    </div>
  );
}
