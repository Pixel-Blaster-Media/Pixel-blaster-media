"use client";

import { useActionState, useState, useSyncExternalStore } from "react";

import {
  companySlugDraft,
  normalizeCompanySlug,
} from "@/lib/platform/company-slug";
import { companySignInPath } from "@/lib/platform/company-welcome";

import { acceptBetaCompanyInvite } from "./actions";

// The server sends the form before React can keep its controlled inputs
// in sync. Wait for hydration so a fast tap or autofill cannot lose a name.
const subscribeToHydration = () => () => undefined;

export default function BetaCompanyForm({
  invitationId,
  email,
  expiresAt,
}: {
  invitationId: string;
  email: string;
  expiresAt: string;
}) {
  const [state, action, pending] = useActionState(
    acceptBetaCompanyInvite,
    null,
  );
  const ready = useSyncExternalStore(
    subscribeToHydration,
    () => true,
    () => false,
  );
  const [companyName, setCompanyName] = useState("");
  const [customSlug, setCustomSlug] = useState<string | null>(null);
  const [adminName, setAdminName] = useState("");
  const [primary, setPrimary] = useState("#3f7f5f");
  const [accent, setAccent] = useState("#c9a35b");
  const [copyCatalog, setCopyCatalog] = useState(true);
  const slug = customSlug ?? normalizeCompanySlug(companyName);
  const expiry = new Intl.DateTimeFormat("en-CA", {
    day: "numeric",
    month: "long",
    year: "numeric",
    timeZone: "America/Toronto",
  }).format(new Date(expiresAt));

  return (
    <form
      action={action}
      onReset={(event) => event.preventDefault()}
      className="realtor-elevated-panel space-y-5 rounded-2xl p-4 sm:p-7"
    >
      <input type="hidden" name="invitation_id" value={invitationId} />
      <section className="rounded-2xl bg-realtor-soft/35 p-4">
        <p className="text-xs font-semibold uppercase tracking-wider text-realtor-muted">
          Invitation email
        </p>
        <p className="mt-1 break-words text-base font-semibold text-realtor-text">
          {email}
        </p>
        <p className="mt-1 text-xs text-realtor-muted" role="status">
          {ready
            ? `Use this address to sign in. Invitation expires ${expiry}.`
            : "Preparing your setup form…"}
        </p>
        <noscript>
          Enable JavaScript in your browser and reopen your invitation.
        </noscript>
      </section>

      <fieldset
        className="min-w-0 space-y-5"
        aria-label="Company details"
        disabled={!ready || pending}
      >
        <div className="grid gap-4 sm:grid-cols-2">
          <Field
            label="Company name"
            name="company_name"
            value={companyName}
            onChange={setCompanyName}
            placeholder="Forest House Media"
            autoComplete="organization"
          />
          <Field
            label="Booking handle"
            name="slug"
            value={slug}
            onChange={(value) => setCustomSlug(companySlugDraft(value))}
            onBlur={() => {
              if (customSlug !== null)
                setCustomSlug(normalizeCompanySlug(customSlug) || null);
            }}
            placeholder="forest-house-media"
            helper={
              "/book?org=" + (normalizeCompanySlug(slug) || "company-handle")
            }
            autoComplete="off"
          />
          <Field
            label="Your name"
            name="admin_name"
            value={adminName}
            onChange={setAdminName}
            placeholder="Alex Morgan"
            autoComplete="name"
          />
          <div className="grid grid-cols-2 gap-3">
            <ColorField
              label="Primary"
              name="primary_color"
              value={primary}
              onChange={setPrimary}
            />
            <ColorField
              label="Accent"
              name="accent_color"
              value={accent}
              onChange={setAccent}
            />
          </div>
        </div>

        <label className="flex items-start gap-3 rounded-2xl border border-realtor-primary/15 bg-realtor-soft/25 p-4">
          <input
            type="checkbox"
            name="copy_catalog"
            checked={copyCatalog}
            onChange={(event) => setCopyCatalog(event.currentTarget.checked)}
            className="mt-1 h-5 w-5 shrink-0 rounded border-realtor-primary/25 text-realtor-primary"
          />
          <span>
            <span className="block text-sm font-semibold text-realtor-text">
              Start with a sample real-estate media catalogue
            </span>
            <span className="mt-1 block text-xs leading-5 text-realtor-muted">
              Includes active services, pricing, durations and booking rules.
              You can edit these later. Photos, videos, customers and
              integrations stay separate.
            </span>
          </span>
        </label>

        <div className="flex flex-wrap items-center justify-between gap-4 border-t border-realtor-primary/10 pt-5">
          <p className="max-w-sm text-sm leading-5 text-realtor-muted">
            Next, request a sign-in link using your invitation email address.
          </p>
          <button
            type="submit"
            disabled={pending}
            className="min-h-11 w-full rounded-full bg-realtor-primary px-5 py-2.5 text-sm font-semibold text-white transition hover:bg-realtor-primary/90 disabled:cursor-not-allowed disabled:opacity-55 sm:w-auto"
          >
            {pending ? "Creating company..." : "Create my company"}
          </button>
        </div>
      </fieldset>

      {state?.error ? (
        <div>
          <p
            role="alert"
            className="rounded-xl border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-800"
          >
            {state.error}
          </p>
          <a
            href={companySignInPath()}
            className="mt-2 inline-flex min-h-11 items-center text-sm font-semibold text-realtor-primary underline"
          >
            Already finished setup? Sign in to your company
          </a>
        </div>
      ) : null}
    </form>
  );
}

function Field({
  label,
  name,
  value,
  onChange,
  onBlur,
  placeholder,
  helper,
  autoComplete,
}: {
  label: string;
  name: string;
  value: string;
  onChange: (value: string) => void;
  onBlur?: () => void;
  placeholder: string;
  helper?: string;
  autoComplete: string;
}) {
  return (
    <label className="block min-w-0">
      <span className="text-xs font-semibold uppercase tracking-wider text-realtor-muted">
        {label}
      </span>
      <input
        name={name}
        value={value}
        onChange={(event) => onChange(event.currentTarget.value)}
        onBlur={onBlur}
        placeholder={placeholder}
        autoComplete={autoComplete}
        autoCapitalize={name === "slug" ? "none" : "words"}
        spellCheck={false}
        required
        minLength={name === "slug" ? 1 : 2}
        maxLength={name === "slug" ? 60 : 80}
        className="mt-1 box-border min-h-11 w-full rounded-xl border border-realtor-primary/15 bg-realtor-surface px-3 py-2.5 text-base text-realtor-text outline-none placeholder:text-realtor-muted/50 focus:border-realtor-primary/45"
      />
      {helper ? (
        <span className="mt-1 block break-all text-xs text-realtor-muted">
          {helper}
        </span>
      ) : null}
    </label>
  );
}

function ColorField({
  label,
  name,
  value,
  onChange,
}: {
  label: string;
  name: string;
  value: string;
  onChange: (value: string) => void;
}) {
  return (
    <label className="block min-w-0">
      <span className="text-xs font-semibold uppercase tracking-wider text-realtor-muted">
        {label}
      </span>
      <input
        type="color"
        name={name}
        value={value}
        onChange={(event) => onChange(event.currentTarget.value)}
        className="mt-1 h-11 w-full cursor-pointer rounded-xl border border-realtor-primary/15 bg-realtor-surface p-1"
      />
    </label>
  );
}
