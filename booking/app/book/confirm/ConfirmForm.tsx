"use client";

import Link from "next/link";
import { useBookingContact } from "../_components/BookingContact";
import { useActionState, useEffect, useRef, useState } from "react";
import { useFormStatus } from "react-dom";

import ReturningClient from "./ReturningClient";
import { createPublicBooking, type BookResult } from "../actions";
import { BOOKING_QUOTE_POLICY_VERSION } from "@/lib/booking/quote";
import {
  serializeWizardState,
  type WizardState,
} from "@/lib/booking/wizard-state";
import BookingTotalBar, {
  type BookingTotalItem,
} from "../_components/BookingTotalBar";

const initial: BookResult | null = null;

interface ProfileLite {
  id: string;
  email: string;
  fullName: string | null;
  phone: string | null;
  brokerage: string | null;
}

/**
 * Step 4 form — hidden inputs carry forward the wizard state (services,
 * property details, slot), plus a neutral account section. The browser is
 * deliberately not told whether an email already exists.
 */
export default function ConfirmForm({
  requestId,
  state,
  profile,
  items,
  children,
  completedResult,
}: {
  requestId: string;
  state: WizardState;
  profile: ProfileLite | null;
  items: BookingTotalItem[];
  children?: React.ReactNode;
  completedResult?: Pick<BookResult, "redirectTo" | "receipt">;
}) {
  const [formState, formAction] = useActionState(createPublicBooking, completedResult ? { ok: true, ...completedResult } : initial);
  // Server Action re-renders can supply a fresh page UUID. Keep the challenge
  // scope for this mounted draft, just like its contact details and password.
  const [draftRequestId] = useState(requestId);

  const { fields, change } = useBookingContact(
    state.draftId ?? null,
    JSON.stringify([state.organizationSlug, profile?.id ?? null]),
    Boolean(formState?.ok),
    {
      contactName: profile?.fullName ?? "",
      email: profile?.email ?? "",
      phone: profile?.phone ?? "",
      brokerage: profile?.brokerage ?? "",
      notes: "",
    },
  );
  const { contactName, email, phone, brokerage, notes } = fields;
  // Credentials belong to this mounted challenge only.
  const [password, setPassword] = useState("");
  const [code, setCode] = useState("");
  const summary = useRef<HTMLDivElement>(null);
  const receiptHeading = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    if (formState?.ok) receiptHeading.current?.focus();
    if (formState?.errors || formState?.verificationRequired)
      summary.current?.focus();
  }, [formState]);

  if (formState?.ok && formState.redirectTo) {
    return (
      <section
        aria-labelledby="booking-confirmed-heading"
        className="overflow-hidden rounded-3xl border border-realtor-primary/15 bg-[#fbf8f1] shadow-sm"
      >
        <div className="px-5 pb-6 pt-7 text-center sm:px-8 sm:pt-8">
          <span
            aria-hidden="true"
            className="mx-auto mb-4 flex h-14 w-14 items-center justify-center rounded-full bg-realtor-primary/10 text-realtor-primary"
          >
            <svg
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="2"
              className="h-7 w-7"
            >
              <path
                strokeLinecap="round"
                strokeLinejoin="round"
                d="m5 12 4 4L19 6"
              />
            </svg>
          </span>
          <p className="text-[11px] font-semibold uppercase tracking-[0.18em] text-realtor-primary">
            {formState.receipt?.organizationName ?? "Pixel Blaster Media"}
          </p>
          <h1
            id="booking-confirmed-heading"
            ref={receiptHeading}
            tabIndex={-1}
            className="mt-2 text-3xl font-semibold tracking-tight text-realtor-text focus:outline-none"
            aria-live="polite"
          >
            Booking confirmed
          </h1>
          <p className="mt-3 text-sm leading-6 text-realtor-muted">
            You’re on the calendar. We’ll take it from here.
          </p>
        </div>
        {formState.receipt ? (
          <dl className="space-y-5 border-y border-realtor-primary/10 bg-realtor-surface-muted/60 px-5 py-6 text-sm sm:px-8">
            <div>
              <dt className="text-[11px] font-semibold uppercase tracking-wider text-realtor-muted">
                Where
              </dt>
              <dd className="mt-1 break-words text-base font-medium text-realtor-text">
                {formState.receipt.address}
              </dd>
            </div>
            <div>
              <dt className="text-[11px] font-semibold uppercase tracking-wider text-realtor-muted">
                When
              </dt>
              <dd className="mt-1 leading-6 text-realtor-text">
                {formState.receipt.when}
                <span className="block text-xs text-realtor-muted">
                  Eastern time · America/Toronto
                </span>
              </dd>
            </div>
            <div>
              <dt className="text-[11px] font-semibold uppercase tracking-wider text-realtor-muted">
                Your shoot
              </dt>
              <dd className="mt-1 break-words leading-6 text-realtor-text">
                {formState.receipt.services.join(" · ")}
              </dd>
            </div>
          </dl>
        ) : null}
        <div className="space-y-4 px-5 py-6 sm:px-8">
          <p className="text-sm leading-6 text-realtor-muted">
            Your shoot is booked. You do not need to submit it again. Keep an
            eye on your inbox for the confirmation details.
          </p>
          {/* A document request sends the installed cookies before rendering.
              Keep this a plain anchor, not a prefetched Next Link. */}
          <a
            href={formState.redirectTo}
            className="flex min-h-12 w-full items-center justify-center rounded-full bg-realtor-primary px-5 py-3 text-sm font-semibold text-white transition hover:bg-realtor-primary-light focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-realtor-primary"
          >
            View booking
          </a>
          <p className="text-center text-xs leading-5 text-realtor-muted">
            Your client portal keeps your shoot details and delivered media
            together.
          </p>
        </div>
      </section>
    );
  }

  return (
    <>
      {children}
      {!profile && state.draftId && !formState?.verificationRequired && (
        <ReturningClient draft={state.draftId} org={state.organizationSlug ?? ""} initialLogin={email || phone} />
      )}
      <form action={formAction} noValidate className="space-y-5 pbm-contact-form">
        {formState?.errors || formState?.verificationRequired ? (
          <div
            ref={summary}
            role="alert"
            tabIndex={-1}
            className="rounded-xl border border-realtor-primary/20 p-4 text-sm"
          >
            {formState.verificationRequired ? (
              <p>
                {formState.verificationStatus === "cooldown"
                  ? "No new code was sent. For security, you can request another code 10 minutes after the last code was sent. Check your inbox and spam folder for that email."
                  : formState.verificationStatus === "sent"
                    ? "We sent a new verification code. Check your inbox and spam folder for the latest 8-digit code."
                    : "Check your email for the latest 8-digit code."}{" "}
                No booking has been made yet. Your details stay on this page.
                Codes expire after 10 minutes. Keep this page open while checking
                your email; use Resend code if you need another.
              </p>
            ) : (
              <p>Please correct the following before confirming:</p>
            )}
            {formState.errors ? (
              <ul className="mt-2 list-disc pl-5">
                {Object.entries(formState.errors).map(([name, message]) => (
                  <li key={name}>
                    {message}{" "}
                    {name !== "_form" ? (
                      <a className="underline" href={`#${name}`}>
                        Review {name.replaceAll("_", " ")}
                      </a>
                    ) : null}
                  </li>
                ))}
              </ul>
            ) : null}
          </div>
        ) : null}
        {/* Carry wizard state into the action */}
        <input type="hidden" name="public_request_id" value={draftRequestId} />
        <input type="hidden" name="quote_policy_version" value={BOOKING_QUOTE_POLICY_VERSION} />
        <input type="hidden" name="wizard_draft" value={state.draftId ?? ""} />
        {state.organizationSlug ? (
          <input type="hidden" name="org" value={state.organizationSlug} />
        ) : null}
        {state.services.map((s) => (
          <input key={s} type="hidden" name="services" value={s} />
        ))}
        {state.addOns.map((a) => (
          <input key={a} type="hidden" name="add_ons" value={a} />
        ))}
        <input type="hidden" name="slot" value={state.slot ?? ""} />
        <input type="hidden" name="street_address" value={state.streetAddress} />
        <input type="hidden" name="unit_number" value={state.unitNumber} />
        <input type="hidden" name="city" value={state.city} />
        <input type="hidden" name="postal_code" value={state.postalCode} />
        <input
          type="hidden"
          name="square_footage"
          value={state.squareFootage == null ? "" : String(state.squareFootage)}
        />
        <input type="hidden" name="is_vacant" value={state.isVacant ?? ""} />
        <input
          type="hidden"
          name="include_basement"
          value={
            state.includeBasement == null ? "" : state.includeBasement ? "1" : "0"
          }
        />
        {state.shotRequests.map((s) => (
          <input key={s} type="hidden" name="must_have_shots" value={s} />
        ))}
        <input type="hidden" name="shoot_notes" value={state.shootNotes} />

        {profile ? null : (
          <fieldset className="realtor-warm-panel rounded-3xl p-4 md:p-5">
            <legend className="sr-only">Your contact info</legend>
            <div className="mb-4">
              <p className="text-sm font-semibold text-realtor-text">
                Your details
              </p>
              <p className="mt-1 text-xs text-realtor-muted">
                New here? Enter your details and choose a password. If you’ve
                booked before, sign in above to skip these fields.
              </p>
            </div>
            <div className="grid gap-4 md:grid-cols-2">
              <Field
                label="Phone"
                name="contact_phone"
                type="tel"
                required
                autoComplete="tel"
                placeholder="(905) 555-0123"
                value={phone}
                onChange={(e) => change("phone", e.currentTarget.value)}
                error={formState?.errors?.contact_phone}
              />
              <Field
                label="Full name"
                name="contact_name"
                required
                autoComplete="name"
                value={contactName}
                onChange={(e) => change("contactName", e.currentTarget.value)}
                error={formState?.errors?.contact_name}
              />
              <Field
                label="Brokerage"
                name="brokerage"
                placeholder="Royal LePage, Re/Max, etc."
                autoComplete="organization"
                value={brokerage}
                onChange={(e) => change("brokerage", e.currentTarget.value)}
              />
              <Field
                label="Email"
                name="contact_email"
                type="email"
                required
                autoComplete="email"
                value={email}
                onChange={(e) => change("email", e.currentTarget.value)}
                error={formState?.errors?.contact_email}
              />
              <div className="md:col-span-2">
                <label className="block">
                  <span className="flex items-center justify-between text-xs font-medium uppercase tracking-wider text-realtor-muted">
                    <span>
                      Password<span className="text-realtor-primary"> *</span>
                    </span>
                    <Link
                      href="/auth/reset"
                      target="_blank"
                      rel="noopener noreferrer"
                      aria-label="Forgot password? Opens in a new tab"
                      className="text-[11px] normal-case tracking-normal text-realtor-primary hover:underline"
                    >
                      Forgot password?
                    </Link>
                  </span>
                  <input
                    name="password"
                    id="password"
                    value={password}
                    onChange={(e) => setPassword(e.currentTarget.value)}
                    aria-invalid={!!formState?.errors?.password}
                    aria-describedby={
                      formState?.errors?.password ? "password-error" : undefined
                    }
                    type="password"
                    required
                    autoComplete="current-password"
                    minLength={8}
                    className={
                      "realtor-field mt-1 w-full rounded-xl px-3 py-2.5 focus:outline-none focus:ring-2 focus:ring-realtor-primary/35 " +
                      (formState?.errors?.password
                        ? "border-red-600"
                        : "border-realtor-primary/15")
                    }
                  />
                  <span className="mt-1 block text-[11px] text-realtor-muted">
                    At least 8 characters. New emails require an inbox code before
                    we create your portal or booking. Existing accounts sign in
                    securely.
                  </span>
                  {formState?.errors?.password ? (
                    <span
                      id="password-error"
                      className="mt-1 block text-xs text-red-700"
                    >
                      {formState.errors.password}
                    </span>
                  ) : null}
                </label>
                <div className="mt-3 rounded-2xl border border-realtor-primary/15 bg-realtor-primary/5 p-3 text-xs text-realtor-muted">
                  Your portal keeps this booking, delivered media, invoices, and
                  future shoots together.
                </div>
              </div>
            </div>
          </fieldset>
        )}

        {/* Optional notes — for either path. */}
        {formState?.verificationRequired ? (
          <Field
            label="Email verification code"
            name="verification_code"
            autoComplete="one-time-code"
            value={code}
            onChange={(e) => setCode(e.currentTarget.value)}
            error={formState.errors?.verification_code}
          />
        ) : null}
        <label className="realtor-elevated-panel block rounded-3xl p-4 md:p-5">
          <span className="text-xs font-medium uppercase tracking-wider text-realtor-muted">
            Anything we should know? (optional)
          </span>
          <span id="booking-notes-privacy" className="mt-1 block text-sm text-realtor-muted">
            Leave out entry codes and lockbox details. Share them directly with the studio.
          </span>
          <textarea
            aria-describedby="booking-notes-privacy"
            name="notes"
            value={notes}
            onChange={(e) => change("notes", e.currentTarget.value)}
            rows={3}
            placeholder="Pets, parking or special requests"
            className="realtor-field mt-1 w-full rounded-xl px-3 py-2.5 focus:outline-none focus:ring-2 focus:ring-realtor-primary/35"
          />
        </label>

        <div className="flex flex-wrap items-center justify-start gap-3 border-t border-realtor-primary/10 pt-5">
          <Link
            href={`/book/schedule?${buildQuery(state)}`}
            className="rounded-full border border-realtor-primary/20 px-4 py-2 text-sm text-realtor-muted transition hover:border-realtor-primary/35 hover:bg-realtor-surface"
          >
            ← Back
          </Link>
        </div>

        <SubmitTotalBar
          items={items}
          selectedSlugs={state.services}
          selectedAddOnSlugs={state.addOns}
          squareFootage={state.squareFootage}
          includeBasement={state.includeBasement}
        />
        {/* Keep confirmation first in DOM order so Enter verifies, not resends. */}
        {formState?.verificationRequired ? <ResendCodeButton /> : null}
      </form>
    </>
  );
}

function ResendCodeButton() {
  const { pending } = useFormStatus();
  return (
    <button
      type="submit"
      name="verification_intent"
      value="resend"
      disabled={pending}
      className="min-h-11 rounded-full border border-realtor-primary/25 px-4 py-2 text-sm font-semibold text-realtor-primary disabled:cursor-not-allowed disabled:opacity-60"
    >
      Resend code
    </button>
  );
}

function SubmitTotalBar({
  items,
  selectedSlugs,
  selectedAddOnSlugs,
  squareFootage,
  includeBasement,
}: {
  items: BookingTotalItem[];
  selectedSlugs: string[];
  selectedAddOnSlugs: string[];
  squareFootage: number | null;
  includeBasement: boolean | null;
}) {
  const { pending } = useFormStatus();
  return (
    <BookingTotalBar
      items={items}
      selectedSlugs={selectedSlugs}
      selectedAddOnSlugs={selectedAddOnSlugs}
      squareFootage={squareFootage}
      includeBasement={includeBasement}
      submit
      disabled={pending}
      ctaLabel={pending ? "Booking..." : "Confirm booking"}
      sticky={false}
    />
  );
}

function Field({
  label,
  name,
  type = "text",
  required,
  placeholder,
  autoComplete,
  value,
  onChange,
  error,
}: {
  label: string;
  name: string;
  type?: string;
  required?: boolean;
  placeholder?: string;
  autoComplete?: string;
  value?: string;
  onChange?: React.ChangeEventHandler<HTMLInputElement>;
  error?: string;
}) {
  return (
    <label className="block">
      <span className="text-xs font-medium uppercase tracking-wider text-realtor-muted">
        {label}
        {required ? <span className="text-brand-light"> *</span> : null}
      </span>
      <input
        name={name}
        id={name}
        aria-invalid={!!error}
        aria-describedby={error ? `${name}-error` : undefined}
        type={type}
        required={required}
        placeholder={placeholder}
        autoComplete={autoComplete}
        value={value}
        onChange={onChange}
        className={
          "realtor-field mt-1 w-full rounded-xl px-3 py-2.5 focus:outline-none focus:ring-2 focus:ring-realtor-primary/35 " +
          (error ? "border-red-400/60" : "border-realtor-primary/15")
        }
      />
      {error ? (
        <span id={`${name}-error`} className="mt-1 block text-xs text-red-700">
          {error}
        </span>
      ) : null}
    </label>
  );
}

function buildQuery(state: WizardState): string {
  return serializeWizardState(state).toString();
}
