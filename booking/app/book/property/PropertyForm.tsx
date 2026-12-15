"use client";

import { useRouter, useSearchParams } from "next/navigation";
import { useRef, useState, useTransition, type FormEvent } from "react";

import AddressAutocomplete, {
  type PlaceParts,
} from "@/app/_components/AddressAutocomplete";
import { publicWizardQuery, type VacancyState } from "@/lib/booking/wizard-state";
import { saveBookingWizardDraft } from "../draft-actions";
import BookingTotalBar, {
  type BookingTotalItem,
} from "../_components/BookingTotalBar";

const SHOT_REQUEST_OPTIONS = [
  { slug: "pool", label: "Pool / backyard", helper: "Outdoor features, patio, landscaping." },
  { slug: "view", label: "View / exterior", helper: "Views, curb appeal, corner lot, street context." },
  { slug: "upgrades", label: "Upgrades / details", helper: "Kitchen, bath, finishes, custom features." },
  { slug: "basement", label: "Basement", helper: "Finished lower level, rec room, separate entrance." },
  { slug: "mechanicals", label: "Mechanicals", helper: "Furnace, panel, utility room, systems." },
  { slug: "neighbourhood", label: "Neighbourhood", helper: "Park, school, lake, trail, community features." },
];

/**
 * Step 2 — property details.
 *
 * Pre-fills all fields from a private browser draft on revisit so the user doesn't
 * lose their input when they go back to edit services.
 *
 * When the user picks a Google Places suggestion in the address field,
 * we autofill city + postal from the parsed components. They can still
 * edit those fields manually. Unit number is always a separate field
 * because Google doesn't populate it consistently.
 */
export default function PropertyForm({
  items,
  selectedSlugs,
  selectedAddOnSlugs,
  initial,
}: {
  items: BookingTotalItem[];
  selectedSlugs: string[];
  selectedAddOnSlugs: string[];
  initial: {
    address: string;
    unit: string;
    city: string;
    postal: string;
    sqft: string;
    vacant: VacancyState | "";
    basement: "1" | "0" | "";
    shotRequests: string[];
    shootNotes: string;
  };
}) {
  const router = useRouter();
  const params = useSearchParams();

  const [address, setAddress] = useState(initial.address);
  const [unit, setUnit] = useState(initial.unit);
  const [city, setCity] = useState(initial.city);
  const [postal, setPostal] = useState(initial.postal);
  const [sqft, setSqft] = useState(initial.sqft);
  const [vacant, setVacant] = useState<VacancyState | "">(initial.vacant);
  const [basement, setBasement] = useState<"1" | "0" | "">(initial.basement);
  const [shotRequests, setShotRequests] = useState<string[]>(initial.shotRequests);
  const [shootNotes, setShootNotes] = useState(initial.shootNotes);
  const [pending, startTransition] = useTransition();
  const [errors, setErrors] = useState<Record<string, string>>({});
  const formRef = useRef<HTMLFormElement>(null);
  const firstInvalidField = useRef<HTMLElement | null>(null);
  const parsedSqft = sqft.trim() ? Number(sqft) : null;
  const liveSquareFootage =
    parsedSqft != null && Number.isFinite(parsedSqft) && parsedSqft > 0
      ? Math.trunc(parsedSqft)
      : null;

  function handlePlacePicked(parts: PlaceParts) {
    setAddress(parts.street_address || parts.formatted_address || address);
    if (parts.unit_number && !unit) setUnit(parts.unit_number);
    if (parts.city) setCity(parts.city);
    if (parts.postal_code) setPostal(parts.postal_code);
    setErrors((current) => {
      const next = { ...current };
      delete next.address;
      if (parts.city) delete next.city;
      return next;
    });
  }

  function clearError(name: string, isValid: boolean) {
    if (!isValid) return;
    setErrors((current) => {
      if (!current[name]) return current;
      const next = { ...current };
      delete next[name];
      return next;
    });
  }

  function onSubmit(e: FormEvent) {
    e.preventDefault();
    if (pending) return;
    const next: Record<string, string> = {};
    if (!address.trim()) next.address = "Required — autocomplete or type it in.";
    if (!city.trim()) next.city = "Required — can't book without a city.";
    if (
      sqft.trim() &&
      (!Number.isFinite(Number(sqft)) || Number(sqft) <= 0)
    ) {
      next.sqft = "Enter a square footage greater than 0, or leave it blank.";
    }
    if (Object.keys(next).length > 0) {
      setErrors(next);
      const firstInvalidName = Object.keys(next)[0];
      firstInvalidField.current = formRef.current?.querySelector<HTMLElement>(
        `[name="${firstInvalidName}"]`,
      ) ?? null;
      requestAnimationFrame(() => {
        firstInvalidField.current?.focus();
        firstInvalidField.current?.scrollIntoView({
          behavior: "smooth",
          block: "center",
        });
      });
      return;
    }
    setErrors({});

    startTransition(async () => {
      try {
        const saved = await saveBookingWizardDraft({
          query: publicWizardQuery(new URLSearchParams(params.toString())).toString(),
          property: {
            streetAddress: address, unitNumber: unit, city, postalCode: postal,
            squareFootage: sqft.trim() ? Math.trunc(Number(sqft)) : null,
            isVacant: vacant || null, includeBasement: basement === "" ? null : basement === "1",
            shotRequests, shootNotes,
          },
        });
        if (!saved.ok) { setErrors({ _form: saved.error }); return; }
        router.push(`/book/schedule?${saved.query}`);
      } catch {
        setErrors({ _form: "Property details could not be saved. Please try again." });
      }
    });
  }

  return (
    <form id="booking-property" method="post" ref={formRef} onSubmit={onSubmit} noValidate className="space-y-5">
      {Object.keys(errors).length > 0 ? (
        <div
          role="alert"
          className="rounded-2xl border border-red-300 bg-red-50 px-4 py-3 text-sm text-red-800"
        >
          <p className="font-semibold">Please fix the highlighted fields.</p>
          <p className="mt-1 text-xs">
            {errors._form ?? "We moved you to the first field that needs attention."}
          </p>
        </div>
      ) : null}
      <section className="realtor-elevated-panel rounded-3xl p-4 md:p-5">
        <AddressAutocomplete
          name="address"
          label="Property address"
          required
          placeholder="Start typing an address…"
          defaultValue={address}
          onPlace={handlePlacePicked}
          onChange={(value) => {
            setAddress(value);
            clearError("address", Boolean(value.trim()));
          }}
          error={errors.address}
        />

        <div className="mt-4 grid gap-4 md:grid-cols-2">
          <Field
            label="Unit / Suite #"
            name="unit"
            placeholder="e.g. 4B, PH-2, #212"
            value={unit}
            onChange={setUnit}
          />
          <Field
            label="City"
            name="city"
            required
            value={city}
            onChange={(value) => {
              setCity(value);
              clearError("city", Boolean(value.trim()));
            }}
            error={errors.city}
          />
          <Field
            label="Postal code"
            name="postal"
            placeholder="L8P 4S8"
            value={postal}
            onChange={setPostal}
          />
          <Field
            label="Approx. square footage"
            name="sqft"
            type="number"
            inputMode="numeric"
            min={1}
            placeholder="e.g. 2000"
            value={sqft}
            onChange={(value) => {
              setSqft(value);
              clearError(
                "sqft",
                !value.trim() ||
                  (Number.isFinite(Number(value)) && Number(value) > 0),
              );
            }}
            error={errors.sqft}
            helper="For iGUIDE measuring, include finished basement or lower-level space if it should be measured. This affects iGUIDE pricing."
          />
        </div>
      </section>

      <fieldset className="realtor-warm-panel rounded-3xl p-4 md:p-5">
        <legend className="sr-only">Is the property occupied?</legend>
        <p className="text-xs font-medium uppercase tracking-wider text-realtor-muted">
          Is the property occupied?
        </p>
        <div className="mt-2 grid gap-2 md:grid-cols-3">
          <RadioCard
            name="vacant"
            value="vacant"
            label="Vacant"
            helper="No furniture, no tenants."
            current={vacant}
            onSelect={setVacant}
          />
          <RadioCard
            name="vacant"
            value="occupied"
            label="Occupied"
            helper="Furniture / tenants / owners on site."
            current={vacant}
            onSelect={setVacant}
          />
          <RadioCard
            name="vacant"
            value="partial"
            label="Partially occupied"
            helper="Some rooms furnished, some empty."
            current={vacant}
            onSelect={setVacant}
          />
        </div>
      </fieldset>

      <fieldset className="realtor-warm-panel rounded-3xl p-4 md:p-5">
        <legend className="sr-only">Include basement in the shoot?</legend>
        <p className="text-xs font-medium uppercase tracking-wider text-realtor-muted">
          Include basement in the shoot?
        </p>
        <div className="mt-2 grid gap-2 md:grid-cols-2">
          <RadioCard
            name="basement"
            value="1"
            label="Yes, shoot the basement"
            helper="Adds 15 minutes once per booking for the finished basement."
            current={basement}
            onSelect={(v) => setBasement(v as "1" | "0")}
          />
          <RadioCard
            name="basement"
            value="0"
            label="No basement / skip it"
            helper="Unfinished, unsafe, or not part of the listing."
            current={basement}
            onSelect={(v) => setBasement(v as "1" | "0")}
          />
        </div>
      </fieldset>

      <details className="realtor-green-panel rounded-3xl p-4 md:p-5">
        <summary className="flex cursor-pointer list-none items-center justify-between gap-3 [&::-webkit-details-marker]:hidden">
          <span>
            <span className="block text-xs font-semibold uppercase tracking-wider text-brand-light">
              Optional shot requests
            </span>
            <span className="mt-1 block text-sm text-realtor-muted">
              Add must-have angles, features or special requests. Share access codes separately with the studio.
            </span>
          </span>
          <span aria-hidden="true" className="text-realtor-primary">＋</span>
        </summary>
        <div className="mt-5 border-t border-realtor-primary/10 pt-4">
          <div className="max-w-2xl">
          <p className="text-xs font-semibold uppercase tracking-wider text-brand-light">
            Must-have shots
          </p>
          <h3 className="mt-1 text-base font-semibold text-realtor-text">
            Anything specific we should make sure to capture?
          </h3>
          <p className="mt-1 text-sm leading-relaxed text-realtor-muted">
            This helps avoid the classic “I wish we got that angle” problem. Pick anything important and add notes if there’s a specific feature or request.
          </p>
        </div>

        <div className="mt-4 grid gap-2 md:grid-cols-2">
          {SHOT_REQUEST_OPTIONS.map((option) => {
            const selected = shotRequests.includes(option.slug);
            return (
              <button
                key={option.slug}
                type="button"
                aria-pressed={selected}
                onClick={() =>
                  setShotRequests((current) =>
                    current.includes(option.slug)
                      ? current.filter((s) => s !== option.slug)
                      : [...current, option.slug],
                  )
                }
                className={
                  "realtor-service-tile rounded-2xl border p-3 text-left transition focus:outline-none focus:ring-2 focus:ring-realtor-primary/35 " +
                  (selected
                    ? "realtor-service-tile-selected text-realtor-text"
                    : "text-realtor-text/90")
                }
              >
                <span className="flex items-center gap-2 text-sm font-semibold">
                  <span
                    aria-hidden="true"
                    className={
                      "flex h-5 w-5 items-center justify-center rounded-full border text-[10px] " +
                      (selected
                        ? "border-realtor-primary bg-realtor-primary text-white"
                        : "border-realtor-primary/25 text-realtor-muted/70")
                    }
                  >
                    {selected ? "✓" : "+"}
                  </span>
                  {option.label}
                </span>
                <span className="mt-1 block pl-7 text-xs leading-relaxed text-realtor-muted">
                  {option.helper}
                </span>
              </button>
            );
          })}
        </div>

        <label className="mt-4 block">
          <span className="text-xs font-medium uppercase tracking-wider text-realtor-muted">
            Specific shot notes (optional)
          </span>
          <textarea
            rows={3}
            value={shootNotes}
            onChange={(e) => setShootNotes(e.currentTarget.value)}
            placeholder="Example: Please highlight the new kitchen, backyard pergola, and the view from the primary bedroom."
            className="realtor-field mt-1 w-full rounded-xl px-3 py-2 focus:outline-none focus:ring-2 focus:ring-brand-light/60"
          />
          </label>
        </div>
      </details>

      <div className="flex flex-wrap items-center justify-start gap-3 border-t border-realtor-primary/10 pt-5">
        <button
          type="button"
          onClick={() => router.back()}
          className="rounded-full border border-realtor-primary/20 px-4 py-2 text-sm text-realtor-muted transition hover:border-realtor-primary/35 hover:bg-realtor-surface"
        >
          ← Back
        </button>
      </div>

      <BookingTotalBar
        items={items}
        selectedSlugs={selectedSlugs}
        selectedAddOnSlugs={selectedAddOnSlugs}
        squareFootage={liveSquareFootage}
        includeBasement={basement === "1"}
        submit
        ctaLabel={pending ? "Saving…" : "Continue"}
        disabled={pending}
        note="This updates as square footage changes."
      />
    </form>
  );
}

function Field({
  label,
  name,
  type = "text",
  required,
  placeholder,
  value,
  onChange,
  error,
  helper,
  inputMode,
  min,
}: {
  label: string;
  name: string;
  type?: string;
  required?: boolean;
  placeholder?: string;
  value: string;
  onChange: (v: string) => void;
  error?: string;
  helper?: string;
  inputMode?: React.HTMLAttributes<HTMLInputElement>["inputMode"];
  min?: number;
}) {
  return (
    <label className="block">
      <span className="text-xs font-medium uppercase tracking-wider text-realtor-muted">
        {label}
        {required ? <span className="text-brand-light"> *</span> : null}
      </span>
      <input
        name={name}
        type={type}
        required={required}
        placeholder={placeholder}
        value={value}
        onChange={(e) => onChange(e.currentTarget.value)}
        inputMode={inputMode}
        min={min}
        aria-invalid={Boolean(error)}
        aria-describedby={error ? `${name}-error` : undefined}
        className={
          "realtor-field mt-1 w-full rounded-xl px-3 py-2.5 focus:outline-none focus:ring-2 focus:ring-brand-light/60 " +
          (error ? "border-red-400/60" : "border-realtor-primary/15")
        }
      />
      {helper ? (
        <span className="mt-1 block text-[11px] leading-relaxed text-realtor-muted">
          {helper}
        </span>
      ) : null}
      {error ? (
        <span id={`${name}-error`} className="mt-1 block text-xs text-red-700">
          {error}
        </span>
      ) : null}
    </label>
  );
}

function RadioCard<T extends string>({
  name,
  value,
  label,
  helper,
  current,
  onSelect,
}: {
  name: string;
  value: T;
  label: string;
  helper: string;
  current: string;
  onSelect: (v: T) => void;
}) {
  const selected = current === value;
  return (
    <label
      className={
        "flex cursor-pointer items-start gap-3 rounded-2xl p-3 transition " +
        (selected
          ? "realtor-choice-selected"
          : "realtor-choice hover:border-brand/60")
      }
    >
      <input
        type="radio"
        name={name}
        value={value}
        checked={selected}
        onChange={() => onSelect(value)}
        className="sr-only"
      />
      <span
        aria-hidden="true"
        className={
          "mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center rounded-full border text-[10px] font-bold transition " +
          (selected
            ? "border-realtor-primary bg-realtor-primary text-white"
            : "border-realtor-primary/25 bg-realtor-surface text-transparent")
        }
      >
        ✓
      </span>
      <span className="min-w-0">
        <span className="block text-sm font-semibold text-realtor-text">
          {label}
        </span>
        <span className="mt-0.5 block text-xs leading-relaxed text-realtor-muted">
          {helper}
        </span>
      </span>
    </label>
  );
}
