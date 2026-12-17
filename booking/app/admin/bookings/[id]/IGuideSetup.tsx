"use client";

import { useRef, useState, type ReactNode } from "react";
import {
  packages,
  industries,
  draftable,
  entries,
  formatAddress,
  validateSetup,
  type Address,
  type FormValues,
  type Industry,
  type Order,
  type Package,
  type Person,
  type Setup,
} from "@/lib/integrations/iguide/setup";
import { listIGuideTeam } from "./actions";

const box = "min-w-0 rounded-xl border border-realtor-primary/15 bg-white p-3 sm:p-4";
const control =
  "mt-1 block min-h-11 w-full min-w-0 max-w-full rounded-lg border border-realtor-primary/25 bg-white px-2.5 py-2 text-base font-normal text-realtor-text focus:outline-none focus:ring-2 focus:ring-realtor-primary/50";
const label = "block min-w-0 text-sm font-semibold";
const hint = "break-words text-xs font-normal leading-relaxed text-realtor-muted";
const link =
  "min-h-11 shrink-0 text-sm font-semibold text-realtor-primary underline underline-offset-4";
const action =
  "min-h-12 w-full rounded-xl bg-realtor-primary px-3 py-3 text-base font-semibold text-white disabled:opacity-60";
const grid = "grid min-w-0 gap-3 sm:grid-cols-2";
const addressLabels = {
  streetNumber: "Street number",
  streetName: "Street name",
  unitNumber: "Unit or suite",
  city: "City",
  provinceState: "Province or state code",
  postalCode: "Postal code",
  country: "Country code",
};
const brandNote = {
  unavailable: "Banners unavailable. Check banner.list access in iGUIDE to use saved branding.",
  choose: "Several banners use this email. Choose the right one below.",
  missing: "Saved banner unavailable. Choose another or continue without branding.",
  matched: "Matched by email",
  saved: "Saved for this realtor",
  none: "No banner selected",
};
function Toggle({
  children,
  checked,
  onChange,
}: {
  children: ReactNode;
  checked: boolean;
  onChange: (value: boolean) => void;
}) {
  return (
    <label className="flex min-h-11 cursor-pointer items-center gap-3 text-sm font-medium">
      <input
        type="checkbox"
        className="h-5 w-5 shrink-0 accent-current"
        checked={checked}
        onChange={(e) => onChange(e.target.checked)}
      />
      <span className="min-w-0 break-words">{children}</span>
    </label>
  );
}
function Row({ name, children }: { name: string; children: ReactNode }) {
  return (
    <div className="grid min-w-0 gap-0.5 py-2 sm:grid-cols-[9rem_1fr]">
      <dt className="text-sm text-realtor-muted">{name}</dt>
      <dd className="min-w-0 whitespace-pre-wrap break-words text-sm font-semibold">{children}</dd>
    </div>
  );
}

function People({
  bookingId,
  v,
  patch,
}: {
  bookingId: string;
  v: FormValues;
  patch: (p: Partial<FormValues>) => void;
}) {
  const [team, setTeam] = useState<Person[] | null>();
  const [busy, setBusy] = useState(false);
  async function load() {
    if (busy || team !== undefined) return;
    setBusy(true);
    try {
      setTeam(await listIGuideTeam(bookingId));
    } catch {
      setTeam(null);
    } finally {
      setBusy(false);
    }
  }
  return (
    <details
      className="space-y-3 border-t border-realtor-primary/10 pt-2"
      onToggle={(e) => {
        if (e.currentTarget.open) void load();
      }}
    >
      <summary className="cursor-pointer py-2 text-sm font-semibold">
        Contacts, editors &amp; viewers
      </summary>
      <p className={hint}>
        {busy
          ? "Loading team…"
          : team?.length
            ? "Choose from your iGUIDE team or enter a user ID."
            : "Enter iGUIDE user IDs starting with u_. Team suggestions need subaccount access."}
      </p>
      {(["primaryContact", "editors", ...(v.protected ? ["viewers" as const] : [])] as const).map(
        (key) => {
          const name = {
            primaryContact: "Primary contact",
            editors: "Editors",
            viewers: "Private viewers",
          }[key];
          return (
            <div key={key} className="min-w-0">
              <label className={label}>
                {name}
                <input
                  className={control}
                  autoComplete="off"
                  placeholder={
                    key === "primaryContact"
                      ? "Account email or user ID"
                      : "User IDs separated by commas"
                  }
                  value={v[key]}
                  onChange={(e) => patch({ [key]: e.target.value })}
                />
              </label>
              {!!team?.length && (
                <select
                  aria-label={"Choose " + name.toLowerCase()}
                  value=""
                  className={control}
                  onChange={(e) => {
                    const id = e.target.value;
                    if (!id) return;
                    patch({
                      [key]: key === "primaryContact" ? id : entries(v[key] + "," + id).join(", "),
                    });
                  }}
                >
                  <option value="">Choose from team…</option>
                  {team.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.name} {p.hint}
                    </option>
                  ))}
                </select>
              )}
            </div>
          );
        },
      )}
      <p className={hint}>
        Editors can change this tour. The manager and editors always have viewing access.
      </p>
    </details>
  );
}

export default function IGuideSetup({
  setup,
  bookingId,
  busy,
  error,
  onCancel,
  onSubmit,
}: {
  setup: Setup;
  bookingId: string;
  busy: boolean;
  error: string | null;
  onCancel: () => void;
  onSubmit: (order: Order) => void;
}) {
  const [v, setValues] = useState<FormValues>(setup.initial);
  const [edit, setEdit] = useState(!v.address.streetNumber);
  const [brand, setBrand] = useState(setup.branding === "choose" || setup.branding === "missing");
  const [more, setMore] = useState(false);
  const [review, setReview] = useState(false);
  const [problem, setProblem] = useState("");
  const title = useRef<HTMLHeadingElement>(null);
  function patch(p: Partial<FormValues>) {
    setValues((current) => ({ ...current, ...p }));
    setProblem("");
  }
  function changeAddress(p: Partial<Address>) {
    patch({
      address: { ...v.address, ...p },
      ...(p.country ? { measurement: p.country.toUpperCase() === "US" ? "ansi" : "rms" } : {}),
    });
  }
  const banner = setup.banners.find((b) => b.id === v.bannerId) ?? null;
  const location = formatAddress(v.address);
  const access = v.protected ? "Private" : "Public link";
  const summary = [
    access,
    v.type !== "photos" && v.measurement.toUpperCase(),
    v.sendReport ? "Report on" : v.applyDefaults ? "Portal presets" : "Report off",
  ]
    .filter(Boolean)
    .join(" · ");
  function step(next: boolean) {
    setReview(next);
    setProblem("");
    requestAnimationFrame(() => {
      title.current?.focus({ preventScroll: true });
      title.current?.scrollIntoView({ block: "nearest" });
    });
  }
  function proceed() {
    const valid = validateSetup(v);
    if (!valid.ok) {
      setProblem(valid.error);
      setMore(true);
      if (/address|city|street/.test(valid.error)) setEdit(true);
      return;
    }
    if (!review) {
      step(true);
      return;
    }
    onSubmit({ revision: setup.revision, values: v, banner, confirmed: true });
  }
  return (
    <fieldset disabled={busy} className="min-w-0 space-y-3 text-realtor-text">
      <div className="flex items-center justify-between gap-2">
        <h2 tabIndex={-1} ref={title} className="min-w-0 text-xl font-semibold outline-none">
          {review ? "Review iGUIDE" : "New iGUIDE"}
        </h2>
        <button type="button" className={link} onClick={() => (review ? step(false) : onCancel())}>
          {review ? "Back" : "Cancel"}
        </button>
      </div>
      {review ? (
        <div className={box}>
          <h3 className="break-words text-lg font-semibold">{location}</h3>
          {location !== formatAddress(setup.initial.address) && (
            <p className="mt-1 text-sm text-amber-900">
              This address differs from the booking. Check the property and unit.
            </p>
          )}
          <dl className="mt-2 divide-y divide-realtor-primary/10">
            <Row name="Realtor">{setup.name}</Row>
            <Row name="Package">
              {packages[v.type][0]} · {industries[v.industry]}
            </Row>
            <Row name="Branding">
              {banner
                ? [banner.name, banner.company, ...banner.emails].filter(Boolean).join(" · ")
                : v.applyDefaults
                  ? "Portal defaults"
                  : "No banner"}
            </Row>
            <Row name="Viewer">
              {access}
              {v.type !== "photos" ? " · " + v.measurement.toUpperCase() : ""}
              {v.expires ? " · Expires " + v.expires + " UTC" : ""}
            </Row>
            {v.description.trim() && <Row name="Description">{v.description.trim()}</Row>}
            {v.primaryContact.trim() && <Row name="Primary contact">{v.primaryContact}</Row>}
            {v.editors.trim() && <Row name="Editors">{v.editors}</Row>}
            {v.viewers.trim() && <Row name="Viewers">{v.viewers}</Row>}
            <Row name="iGUIDE report">
              {v.sendReport
                ? entries(v.recipients).join(", ")
                : v.applyDefaults
                  ? "Portal defaults may send reports"
                  : "Off"}
            </Row>
            {v.applyDefaults && (
              <Row name="Portal presets">On · May add other recipients, viewers and editors</Row>
            )}
            {v.skipPrepublish && (
              <Row name="Publishing">Skip prepublication and publish when drafted</Row>
            )}
            {v.remember && <Row name="Remember">Save these choices for future bookings</Row>}
            <Row name="Booking sync">On · This booking</Row>
          </dl>
          <p className="mt-3 text-sm text-realtor-muted">
            {v.type === "photos"
              ? "This creates a photo gallery without a scan."
              : "After creation, choose this existing job in PLANIX."}{" "}
            iGUIDE fees may apply.
          </p>
        </div>
      ) : (
        <>
          <section className={box}>
            <div className="flex min-w-0 items-start justify-between gap-3">
              <h3 className={hint + " self-center"}>Property</h3>
              <button
                type="button"
                aria-expanded={edit}
                className={link}
                onClick={() => setEdit(!edit)}
              >
                {edit ? "Done" : "Edit address"}
              </button>
            </div>
            <p className="break-words text-base font-semibold">{location}</p>
            {edit && (
              <div className="mt-2 space-y-2">
                <p className={hint}>
                  Changes here apply only to this iGUIDE. The booking address stays the same.
                </p>
                <Toggle
                  checked={v.address.noAddress}
                  onChange={(noAddress) => changeAddress({ noAddress })}
                >
                  Lot or parcel without a street address
                </Toggle>
                <div className={grid}>
                  {(Object.keys(addressLabels) as Array<keyof typeof addressLabels>).map((key) =>
                    v.address.noAddress && ["streetNumber", "streetName"].includes(key) ? null : (
                      <label className={label} key={key}>
                        {addressLabels[key]}
                        <input
                          autoComplete="off"
                          className={control}
                          maxLength={key === "country" ? 2 : 160}
                          value={v.address[key]}
                          onChange={(e) => changeAddress({ [key]: e.target.value })}
                        />
                      </label>
                    ),
                  )}
                </div>
              </div>
            )}
            <div className="mt-3 flex items-center justify-between gap-2 border-t border-realtor-primary/10 pt-3">
              <div className="min-w-0">
                <h3 className={hint}>Realtor</h3>
                <p className="break-words text-base font-semibold">{setup.name}</p>
                {setup.brokerage && <p className={hint}>{setup.brokerage}</p>}
              </div>
              <button
                type="button"
                aria-expanded={brand}
                className={link}
                onClick={() => setBrand(!brand)}
              >
                {brand ? "Close" : "Branding"}
              </button>
            </div>
            <p className="mt-1 break-words text-sm text-realtor-primary">
              {banner
                ? "Banner · " +
                  banner.name +
                  (v.bannerId === setup.initial.bannerId ? " · " + brandNote[setup.branding] : "")
                : setup.branding === "unavailable" ||
                    setup.branding === "missing" ||
                    setup.branding === "choose"
                  ? brandNote[setup.branding]
                  : "No banner selected"}
            </p>
            {brand && (
              <div className="mt-3 min-w-0 space-y-2">
                <p className={hint}>{[setup.email, setup.phone].filter(Boolean).join(" · ")}</p>
                <label className={label}>
                  iGUIDE banner
                  <select
                    className={control}
                    value={v.bannerId}
                    onChange={(e) => patch({ bannerId: e.target.value })}
                  >
                    <option value="">
                      {v.applyDefaults ? "Use Portal settings" : "No banner"}
                    </option>
                    {setup.banners.map((b) => (
                      <option key={b.id} value={b.id}>
                        {[b.name, b.company, b.emails[0], b.id].filter(Boolean).join(" · ")}
                      </option>
                    ))}
                  </select>
                </label>
                {banner && (
                  <div className="space-y-1 break-words rounded-lg bg-realtor-primary/5 p-3 text-sm">
                    <strong>{banner.name}</strong>
                    {[
                      banner.company,
                      ...banner.phones,
                      ...banner.emails,
                      banner.website,
                      ...banner.social,
                    ]
                      .filter(Boolean)
                      .map((s, i) => (
                        <p className="break-all" key={i}>
                          {s}
                        </p>
                      ))}
                  </div>
                )}
                <p className={hint}>
                  Manage names, phone numbers and social links in the saved iGUIDE banner.
                </p>
              </div>
            )}
          </section>
          <section className={box}>
            <div className={grid}>
              <label className={label}>
                Package
                <select
                  className={control}
                  value={v.type}
                  onChange={(e) => {
                    const type = e.target.value as Package;
                    patch({
                      type,
                      ...(!draftable(type) ? { skipPrepublish: false } : {}),
                      ...(type === "express-sketch" && v.industry !== "irc"
                        ? { industry: "irc", protected: true }
                        : {}),
                    });
                  }}
                >
                  {Object.entries(packages).map(([k, [name]]) => (
                    <option key={k} value={k}>
                      {name}
                    </option>
                  ))}
                </select>
              </label>
              <label className={label}>
                Property type
                <select
                  className={control}
                  value={v.industry}
                  onChange={(e) => {
                    const industry = e.target.value as Industry;
                    patch({
                      industry,
                      protected: industry !== "residential",
                      viewers: "",
                      ...(v.type === "express-sketch" && industry !== "irc"
                        ? { type: "standard" }
                        : {}),
                    });
                  }}
                >
                  {Object.entries(industries).map(([k, name]) => (
                    <option key={k} value={k}>
                      {name}
                    </option>
                  ))}
                </select>
              </label>
            </div>
            <p className={"mt-2 " + hint} aria-live="polite">
              {packages[v.type][1]}
            </p>
          </section>
          <div className={box}>
            <button
              type="button"
              aria-expanded={more}
              className="flex min-h-11 w-full items-center justify-between gap-2 text-left"
              onClick={() => setMore(!more)}
            >
              <span>
                <strong className="block text-sm">More options</strong>
                <span className={hint}>{summary}</span>
              </span>
              <span aria-hidden="true" className="text-2xl text-realtor-primary">
                {more ? "−" : "+"}
              </span>
            </button>
            {more && (
              <div className="mt-3 min-w-0 space-y-3 border-t border-realtor-primary/10 pt-3">
                <div className={grid}>
                  <label className={label}>
                    Tour visibility
                    <select
                      className={control}
                      value={v.protected ? "private" : "public"}
                      onChange={(e) =>
                        patch({ protected: e.target.value === "private", viewers: "" })
                      }
                    >
                      <option value="public">Public link</option>
                      <option value="private">Private</option>
                    </select>
                  </label>
                  {v.type !== "photos" && (
                    <label className={label}>
                      Measurements
                      <select
                        className={control}
                        value={v.measurement}
                        onChange={(e) =>
                          patch({ measurement: e.target.value as FormValues["measurement"] })
                        }
                      >
                        <option value="rms">RMS</option>
                        <option value="ansi">ANSI</option>
                      </select>
                    </label>
                  )}
                </div>
                <p className={hint}>
                  {v.protected
                    ? "The iGUIDE viewer requires sign-in. Add viewers below."
                    : "Anyone with the iGUIDE link can view the tour."}{" "}
                  Booking delivery settings are separate.
                </p>
                <label className={label}>
                  Tour expires <span className={hint}>(optional, end of day UTC)</span>
                  <input
                    type="date"
                    className={control}
                    value={v.expires}
                    onChange={(e) => patch({ expires: e.target.value })}
                  />
                </label>
                <label className={label}>
                  Property description
                  <textarea
                    rows={3}
                    className={control}
                    placeholder="Shown in the iGUIDE Details tab"
                    maxLength={2000}
                    value={v.description}
                    onChange={(e) => patch({ description: e.target.value })}
                  />
                </label>
                <Toggle
                  checked={v.sendReport}
                  onChange={(sendReport) =>
                    patch({ sendReport, recipients: sendReport ? setup.email : "" })
                  }
                >
                  Send the iGUIDE report directly
                </Toggle>
                {v.sendReport && (
                  <label className={label}>
                    Report emails
                    <input
                      className={control}
                      inputMode="email"
                      placeholder="Separate emails with commas"
                      value={v.recipients}
                      onChange={(e) => patch({ recipients: e.target.value })}
                    />
                    <span className={hint}>
                      iGUIDE may email these people before you finish your photos.
                    </span>
                  </label>
                )}
                <People bookingId={bookingId} v={v} patch={patch} />
                <details className="border-t border-realtor-primary/10 pt-2">
                  <summary className="cursor-pointer py-2 text-sm font-semibold">
                    Publishing &amp; Portal defaults
                  </summary>
                  {draftable(v.type) && (
                    <Toggle
                      checked={v.skipPrepublish}
                      onChange={(skipPrepublish) => patch({ skipPrepublish })}
                    >
                      Skip prepublication and publish when drafted
                    </Toggle>
                  )}
                  <Toggle
                    checked={v.applyDefaults}
                    onChange={(applyDefaults) => patch({ applyDefaults })}
                  >
                    Apply operator and banner presets
                  </Toggle>
                  <p className="break-words text-xs leading-relaxed text-amber-900">
                    Presets may add recipients, viewers or editors even when you leave those fields
                    empty.
                  </p>
                </details>
              </div>
            )}
          </div>
          {setup.preference === "unavailable" && (
            <p className={hint}>Saved choices unavailable. Check visibility before creating.</p>
          )}
          {setup.canRemember && (
            <div>
              <Toggle checked={v.remember} onChange={(remember) => patch({ remember })}>
                {setup.preference === "saved"
                  ? "Update saved choices for this realtor"
                  : "Remember for this realtor"}
              </Toggle>
              {v.remember && (
                <p className={hint}>
                  Saves the package, property type, banner, measurements and visibility for their
                  next booking.
                </p>
              )}
            </div>
          )}
        </>
      )}
      {(problem || error) && (
        <p role="alert" className="break-words text-sm text-red-800">
          {problem || error}
        </p>
      )}
      <button type="button" className={action} disabled={busy} onClick={proceed}>
        {busy ? "Creating…" : review ? "Create iGUIDE" : "Review iGUIDE"}
      </button>
    </fieldset>
  );
}
