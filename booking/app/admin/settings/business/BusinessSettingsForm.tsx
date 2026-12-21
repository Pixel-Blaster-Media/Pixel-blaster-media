"use client";

import { useState, useTransition } from "react";
import SettingsSections from "../SettingsSections";

import { saveBusinessSettings, type BusinessSettingsResult } from "./actions";

interface BusinessSettingsFormProps {
  organization: {
    name: string;
    slug: string;
    lifecycle_status: "active" | "onboarding" | "suspended";
    primary_color: string | null;
    accent_color: string | null;
    logo_url: string | null;
    booking_hero_image_url: string | null;
    booking_hero_secondary_image_url: string | null;
    email_from_name: string | null;
    reply_to_email: string | null;
    admin_notification_email: string | null;
    invoice_timing: string;
  };
}

export default function BusinessSettingsForm({ organization }: BusinessSettingsFormProps) {
  const [state, setState] = useState<BusinessSettingsResult>({ ok: false });
  const [pending, startTransition] = useTransition();

  const primaryColor = organization.primary_color ?? "#3f7f5f";
  const accentColor = organization.accent_color ?? "#c9a35b";
  const [businessName, setBusinessName] = useState(organization.name);
  const [bookingHandle, setBookingHandle] = useState(organization.slug);
  // Keep links already shared with realtors stable when the business name changes.
  const [handleEdited, setHandleEdited] = useState(Boolean(organization.slug));
  const [previewLogoUrl, setPreviewLogoUrl] = useState(organization.logo_url ?? "");
  const [clearLogo, setClearLogo] = useState(false);
  const [previewHeroImageUrl, setPreviewHeroImageUrl] = useState(organization.booking_hero_image_url ?? "");
  const [clearHeroImage, setClearHeroImage] = useState(false);
  const [previewHeroSecondaryImageUrl, setPreviewHeroSecondaryImageUrl] = useState(
    organization.booking_hero_secondary_image_url ?? "",
  );
  const [clearHeroSecondaryImage, setClearHeroSecondaryImage] = useState(false);

  return (
    <form
      className="space-y-5"
      onChange={() => setState({ ok: false })}
      onSubmit={(event) => {
        event.preventDefault();
        if (pending) return;
        // A failed action must not reset files or edits in another section.
        const form = event.currentTarget;
        const data = new FormData(form);
        setState({ ok: false });
        startTransition(async () => {
          try {
            const result = await saveBusinessSettings(null, data);
            if (result.ok) {
              form.querySelectorAll<HTMLInputElement>('input[type="file"]').forEach((field) => {
                field.value = "";
              });
            }
            setState(result);
          } catch {
            setState({ ok: false, error: "Could not save the business profile. Please try again." });
          }
        });
      }}
    >
      <fieldset disabled={pending} className="min-w-0">
        <SettingsSections
          label="Business profile sections"
          panels={[
            {
              id: "company",
              title: "Company",
              content: (
                <div className="grid gap-4 lg:grid-cols-[1.2fr_0.8fr]">
                  <section className="rounded-2xl border border-realtor-primary/15 bg-realtor-surface/85 p-5 shadow-sm shadow-realtor-text/5">
                    <p className="text-xs font-semibold uppercase tracking-[0.22em] text-realtor-primary/80">
                      Company
                    </p>
                    <div className="mt-4 grid gap-4">
                      <label className="block">
                        <span className="text-xs font-semibold uppercase tracking-wider text-realtor-muted">
                          Business name
                        </span>
                        <input
                          name="name"
                          value={businessName}
                          onChange={(event) => {
                            const value = event.currentTarget.value;
                            setBusinessName(value);
                            if (!handleEdited) setBookingHandle(slugify(value));
                          }}
                          required
                          maxLength={80}
                          className="mt-1 box-border w-full rounded-xl border border-realtor-primary/15 bg-realtor-surface px-3 py-2 text-sm text-realtor-text outline-none placeholder:text-realtor-muted/60 focus:border-realtor-primary/45"
                        />
                      </label>

                      <label className="block">
                        <span className="text-xs font-semibold uppercase tracking-wider text-realtor-muted">
                          Booking handle
                        </span>
                        <input
                          name="slug"
                          value={bookingHandle}
                          onChange={(event) => {
                            setHandleEdited(true);
                            setBookingHandle(slugify(event.currentTarget.value, true));
                          }}
                          onBlur={() => setBookingHandle(slugify(bookingHandle))}
                          required
                          maxLength={60}
                          pattern="[a-z0-9]+(-[a-z0-9]+)*"
                          className="mt-1 box-border w-full rounded-xl border border-realtor-primary/15 bg-realtor-surface px-3 py-2 text-sm text-realtor-text outline-none placeholder:text-realtor-muted/60 focus:border-realtor-primary/45"
                        />
                        <span className="mt-1 block text-xs leading-5 text-realtor-muted">
                          {organization.lifecycle_status === "active" ? (
                            <>
                              Public booking link{" "}
                              <code className="break-all rounded-md bg-realtor-soft px-1.5 py-0.5 text-realtor-text">
                                /book?org={bookingHandle || "your-company"}
                              </code>
                              . Changing the handle changes your public link.
                            </>
                          ) : (
                            "This handle sets the address customers will use after activation."
                          )}
                        </span>
                      </label>

                      <label className="block">
                        <span className="text-xs font-semibold uppercase tracking-wider text-realtor-muted">
                          Logo
                        </span>
                        <span className="mt-1 flex flex-col gap-3 rounded-2xl border border-realtor-primary/15 bg-realtor-surface/70 p-3 sm:flex-row sm:items-center">
                          <span className="flex h-12 w-12 shrink-0 items-center justify-center overflow-hidden rounded-xl border border-realtor-primary/15 bg-realtor-primary/10 text-xs font-bold text-realtor-primary">
                            {previewLogoUrl && !clearLogo ? (
                              // eslint-disable-next-line @next/next/no-img-element
                              <img src={previewLogoUrl} alt="" className="h-full w-full object-cover" />
                            ) : (
                              "Logo"
                            )}
                          </span>
                          <span className="grid min-w-0 flex-1 gap-2">
                            <input
                              name="logo_file"
                              type="file"
                              accept="image/png,image/jpeg,image/webp,image/avif,image/gif,image/svg+xml"
                              onChange={(event) => {
                                const file = event.currentTarget.files?.[0];
                                if (file) {
                                  setPreviewLogoUrl(URL.createObjectURL(file));
                                  setClearLogo(false);
                                }
                              }}
                              className="block w-full text-sm text-realtor-muted file:mr-3 file:rounded-full file:border-0 file:bg-realtor-primary file:px-4 file:py-2 file:text-sm file:font-semibold file:text-white hover:file:bg-realtor-primary/90"
                            />
                            {organization.logo_url ? (
                              <label className="inline-flex items-center gap-2 text-xs text-realtor-muted">
                                <input
                                  type="checkbox"
                                  name="clear_logo"
                                  checked={clearLogo}
                                  onChange={(event) => setClearLogo(event.currentTarget.checked)}
                                  className="h-4 w-4 accent-realtor-primary"
                                />
                                Remove current logo
                              </label>
                            ) : null}
                          </span>
                        </span>
                        <span className="mt-1 block text-xs leading-5 text-realtor-muted">
                          This appears on the public booking page and in account areas. JPG, PNG, WebP, AVIF,
                          GIF, or SVG works best.
                        </span>
                      </label>
                    </div>
                  </section>

                  <section className="rounded-2xl border border-realtor-primary/15 bg-realtor-surface/85 p-5 shadow-sm shadow-realtor-text/5">
                    <p className="text-xs font-semibold uppercase tracking-[0.22em] text-realtor-primary/80">
                      Brand colors
                    </p>
                    <div className="mt-4 grid gap-4">
                      <ColorField label="Primary" name="primary_color" defaultValue={primaryColor} />
                      <ColorField label="Accent" name="accent_color" defaultValue={accentColor} />
                    </div>
                    <p className="mt-3 text-xs leading-5 text-realtor-muted">
                      Very light colors are automatically darkened on buttons and links so text stays
                      readable. Your selected color is still kept as the brand reference.
                    </p>
                  </section>
                </div>
              ),
            },
            {
              id: "photos",
              title: "Photos",
              content: (
                <section className="rounded-2xl border border-realtor-primary/15 bg-realtor-surface/80 p-5 shadow-sm shadow-realtor-text/5">
                  <div className="flex flex-wrap items-end justify-between gap-3">
                    <div>
                      <p className="text-xs font-semibold uppercase tracking-[0.22em] text-realtor-primary/80">
                        Public booking page
                      </p>
                      <p className="mt-2 max-w-3xl text-sm leading-6 text-realtor-muted">
                        Choose the two optional photos for your booking page.
                      </p>
                    </div>
                  </div>
                  <div className="mt-4 grid gap-4 lg:grid-cols-[1.3fr_0.7fr]">
                    <BrandImageUpload
                      label="Main booking photo"
                      name="booking_hero_image_file"
                      clearName="clear_booking_hero_image"
                      currentUrl={organization.booking_hero_image_url}
                      previewUrl={previewHeroImageUrl}
                      clear={clearHeroImage}
                      previewClassName="aspect-[16/9]"
                      emptyLabel="Main photo"
                      help="This fills the large image block on the booking page."
                      onClearChange={setClearHeroImage}
                      onPreviewChange={setPreviewHeroImageUrl}
                    />
                    <BrandImageUpload
                      label="Secondary image"
                      name="booking_hero_secondary_image_file"
                      clearName="clear_booking_hero_secondary_image"
                      currentUrl={organization.booking_hero_secondary_image_url}
                      previewUrl={previewHeroSecondaryImageUrl || organization.logo_url || ""}
                      clear={clearHeroSecondaryImage}
                      previewClassName="aspect-[4/3]"
                      emptyLabel="Logo or image"
                      help="Optional accent image for the smaller booking page media block."
                      onClearChange={setClearHeroSecondaryImage}
                      onPreviewChange={setPreviewHeroSecondaryImageUrl}
                    />
                  </div>
                </section>
              ),
            },
            {
              id: "email",
              title: "Email",
              content: (
                <section className="rounded-2xl border border-realtor-primary/15 bg-realtor-surface/80 p-5 shadow-sm shadow-realtor-text/5">
                  <p className="text-xs font-semibold uppercase tracking-[0.22em] text-realtor-primary/80">
                    Email identity
                  </p>
                  <p className="mt-2 max-w-3xl text-sm leading-6 text-realtor-muted">
                    Choose the name clients see, where replies go and who gets booking alerts.
                  </p>
                  <div className="mt-4 grid gap-4 lg:grid-cols-3">
                    <label className="block">
                      <span className="text-xs font-semibold uppercase tracking-wider text-realtor-muted">
                        Sender name
                      </span>
                      <input
                        name="email_from_name"
                        defaultValue={organization.email_from_name ?? organization.name}
                        maxLength={80}
                        placeholder={organization.name}
                        className="mt-1 box-border w-full rounded-xl border border-realtor-primary/15 bg-realtor-surface px-3 py-2 text-sm text-realtor-text outline-none placeholder:text-realtor-muted/60 focus:border-realtor-primary/45"
                      />
                    </label>
                    <label className="block">
                      <span className="text-xs font-semibold uppercase tracking-wider text-realtor-muted">
                        Reply-to email
                      </span>
                      <input
                        name="reply_to_email"
                        type="email"
                        defaultValue={organization.reply_to_email ?? ""}
                        placeholder="hello@company.com"
                        className="mt-1 box-border w-full rounded-xl border border-realtor-primary/15 bg-realtor-surface px-3 py-2 text-sm text-realtor-text outline-none placeholder:text-realtor-muted/60 focus:border-realtor-primary/45"
                      />
                    </label>
                    <label className="block">
                      <span className="text-xs font-semibold uppercase tracking-wider text-realtor-muted">
                        Admin alerts
                      </span>
                      <input
                        name="admin_notification_email"
                        type="email"
                        defaultValue={organization.admin_notification_email ?? ""}
                        placeholder="owner@company.com"
                        className="mt-1 box-border w-full rounded-xl border border-realtor-primary/15 bg-realtor-surface px-3 py-2 text-sm text-realtor-text outline-none placeholder:text-realtor-muted/60 focus:border-realtor-primary/45"
                      />
                    </label>
                  </div>
                </section>
              ),
            },
            {
              id: "billing",
              title: "Billing",
              content: (
                <section className="rounded-2xl border border-realtor-primary/15 bg-realtor-surface/80 p-5 shadow-sm shadow-realtor-text/5">
                  <p className="text-xs font-semibold uppercase tracking-[0.22em] text-realtor-primary/80">
                    Billing
                  </p>
                  <p className="mt-2 max-w-3xl text-sm leading-6 text-realtor-muted">
                    Choose when Booking checks for an invoice. Automatic creation also requires your approval in
                    Connections → QuickBooks. Booking and delivery emails can go out while billing is pending.
                  </p>
                  <div className="mt-4 grid gap-3">
                    <label className="flex items-start gap-3 rounded-2xl border border-realtor-primary/15 bg-white/65 p-3">
                      <input
                        type="radio"
                        name="invoice_timing"
                        value="on_delivery"
                        defaultChecked={organization.invoice_timing !== "at_booking"}
                        className="mt-1 h-4 w-4 accent-realtor-primary"
                      />
                      <span className="min-w-0">
                        <span className="block text-sm font-semibold text-realtor-text">At delivery</span>
                        <span className="mt-1 block text-xs leading-5 text-realtor-muted">
                          Include the realtor’s invoice link in the delivery email when available.
                        </span>
                      </span>
                    </label>
                    <label className="flex items-start gap-3 rounded-2xl border border-realtor-primary/15 bg-white/65 p-3">
                      <input
                        type="radio"
                        name="invoice_timing"
                        value="at_booking"
                        defaultChecked={organization.invoice_timing === "at_booking"}
                        className="mt-1 h-4 w-4 accent-realtor-primary"
                      />
                      <span className="min-w-0">
                        <span className="block text-sm font-semibold text-realtor-text">At booking</span>
                        <span className="mt-1 block text-xs leading-5 text-realtor-muted">
                          Include the realtor’s invoice link in the booking confirmation when available.
                        </span>
                      </span>
                    </label>
                  </div>
                </section>
              ),
            },
          ]}
        />
      </fieldset>
      <section className="setting-save">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <p className="text-sm text-realtor-muted">Saves changes across all four sections.</p>
          <button type="submit" disabled={pending} className="studio-primary">
            {pending ? "Saving..." : "Save business profile"}
          </button>
        </div>
        {state.error ? (
          <p
            role="alert"
            className="mt-4 rounded-xl border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-800"
          >
            {state.error}
          </p>
        ) : null}
        {state.ok ? (
          <p
            role="status"
            className="mt-4 rounded-xl border border-emerald-200 bg-emerald-50 px-3 py-2 text-sm text-emerald-800"
          >
            Business profile saved.
          </p>
        ) : null}
      </section>
    </form>
  );
}

function slugify(value: string, editing = false): string {
  return value
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^a-z0-9]+/g, "-")
    .slice(0, 60)
    .replace(editing ? /^-+/g : /^-+|-+$/g, "");
}

function BrandImageUpload({
  label,
  name,
  clearName,
  currentUrl,
  previewUrl,
  clear,
  previewClassName,
  emptyLabel,
  help,
  onClearChange,
  onPreviewChange,
}: {
  label: string;
  name: string;
  clearName: string;
  currentUrl: string | null;
  previewUrl: string;
  clear: boolean;
  previewClassName: string;
  emptyLabel: string;
  help: string;
  onClearChange: (value: boolean) => void;
  onPreviewChange: (value: string) => void;
}) {
  const visiblePreview = previewUrl && !clear;

  return (
    <div className="block rounded-2xl border border-realtor-primary/15 bg-white p-3 shadow-sm shadow-realtor-text/5">
      <span className="text-xs font-semibold uppercase tracking-wider text-realtor-muted">{label}</span>
      <span
        className={`mt-2 flex w-full items-center justify-center overflow-hidden rounded-2xl border border-realtor-primary/15 bg-realtor-soft text-xs font-bold uppercase tracking-[0.16em] text-realtor-primary ${previewClassName}`}
      >
        {visiblePreview ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img src={previewUrl} alt="" className="h-full w-full object-cover" />
        ) : (
          emptyLabel
        )}
      </span>
      <span className="mt-3 grid gap-2">
        <input
          name={name}
          type="file"
          accept="image/png,image/jpeg,image/webp,image/avif,image/gif,image/svg+xml"
          onChange={(event) => {
            const file = event.currentTarget.files?.[0];
            if (file) {
              onPreviewChange(URL.createObjectURL(file));
              onClearChange(false);
            }
          }}
          className="block w-full text-sm text-realtor-muted file:mr-3 file:rounded-full file:border-0 file:bg-realtor-primary file:px-4 file:py-2 file:text-sm file:font-semibold file:text-white hover:file:bg-realtor-primary/90"
        />
        {currentUrl ? (
          <label className="inline-flex items-center gap-2 text-xs text-realtor-muted">
            <input
              type="checkbox"
              name={clearName}
              checked={clear}
              onChange={(event) => onClearChange(event.currentTarget.checked)}
              className="h-4 w-4 accent-realtor-primary"
            />
            Remove current image
          </label>
        ) : null}
      </span>
      <span className="mt-2 block text-xs leading-5 text-realtor-muted">{help}</span>
    </div>
  );
}

function ColorField({ label, name, defaultValue }: { label: string; name: string; defaultValue: string }) {
  const [color, setColor] = useState(defaultValue);

  return (
    <label className="block">
      <span className="text-xs font-semibold uppercase tracking-wider text-realtor-muted">{label}</span>
      <span className="mt-1 flex items-center gap-2 rounded-xl border border-realtor-primary/15 bg-realtor-surface px-3 py-2">
        <input
          type="color"
          value={color}
          onChange={(event) => setColor(event.currentTarget.value)}
          className="h-9 w-12 shrink-0 cursor-pointer rounded-lg border border-realtor-primary/15 bg-transparent p-0"
          aria-label={`${label} color`}
        />
        <input
          name={name}
          value={color}
          onChange={(event) => setColor(event.currentTarget.value)}
          pattern="#[0-9a-fA-F]{6}"
          className="min-w-0 flex-1 border-0 bg-transparent text-sm font-semibold text-realtor-text outline-none"
          aria-label={`${label} hex color`}
        />
      </span>
    </label>
  );
}
