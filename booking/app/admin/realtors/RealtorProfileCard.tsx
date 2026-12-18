"use client";

import { ChevronDown, ChevronRight, Phone, Mail } from "lucide-react";
import { BUSINESS_TZ } from "@/lib/booking/timezone";
import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";

import type { RealtorAIMemory } from "@/lib/realtors/memory";

import { archiveRealtorProfile, updateRealtorProfile } from "./actions";

export interface RealtorProfileView {
  id: string;
  email: string;
  full_name: string | null;
  phone: string | null;
  alternate_phones: string[];
  brokerage: string | null;
  profile_photo_url: string | null;
  brokerage_logo_url: string | null;
  website_url: string | null;
  instagram_url: string | null;
  delivery_cc_emails: string[];
  internal_notes: string | null;
  ai_memory: RealtorAIMemory;
  created_at: string;
  bookingCount: number;
  activeBookingCount: number;
  deliveredBookingCount: number;
  latestBooking: {
    id: string;
    address: string;
    scheduled_at: string | null;
    status: string;
  } | null;
}

export default function RealtorProfileCard({ realtor }: { realtor: RealtorProfileView }) {
  const router = useRouter();
  const [isPending, startTransition] = useTransition();
  const [isRemoving, startRemoveTransition] = useTransition();
  const [isOpen, setIsOpen] = useState(false);
  const [message, setMessage] = useState<{ kind: "ok" | "err"; text: string } | null>(null);

  const [dirty, setDirty] = useState(false);
  const [version, setVersion] = useState(0);
  const busy = isPending || isRemoving;
  const latest = realtor.latestBooking;
  const name = realtor.full_name || realtor.email;
  const sectionGroup = `profile-${realtor.id}`;
  const hasNotes = realtor.internal_notes || hasStructuredMemory(realtor.ai_memory);
  const ccCount = realtor.delivery_cc_emails?.length ?? 0;

  return (
    <article className="studio-client" data-open={isOpen}>
      <h2>
        <button
          type="button"
          className="client-toggle"
          onClick={() => setIsOpen((current) => !current)}
          aria-expanded={isOpen}
          aria-controls={sectionGroup}
        >
          <ProfileImage realtor={realtor} />
          <span className="client-name">
            <strong>{name}</strong>
            <span>{realtor.brokerage || (realtor.full_name ? realtor.email : "")}</span>
          </span>
          <span className="client-summary">
            {realtor.bookingCount} shoot{realtor.bookingCount === 1 ? "" : "s"}
          </span>
          {dirty && <span className="client-dirty">Unsaved</span>}
          <ChevronDown size={18} aria-hidden="true" />
        </button>
      </h2>
      <div id={sectionGroup} hidden={!isOpen} className="client-panel">
        {(isOpen || dirty || busy) && (
          <>
            <div className="client-overview">
              <div className="client-contact">
                {realtor.phone && (
                  <a href={`tel:${realtor.phone}`}>
                    <Phone size={16} aria-hidden="true" />
                    {realtor.phone}
                  </a>
                )}
                <a href={`mailto:${realtor.email}`}>
                  <Mail size={16} aria-hidden="true" />
                  {realtor.email}
                </a>
              </div>
              <div className="client-shoots">
                <a
                  href={`/admin/bookings?${new URLSearchParams({ filter: "all", q: realtor.email })}`}
                >
                  <strong>
                    {realtor.bookingCount} shoot{realtor.bookingCount === 1 ? "" : "s"}
                  </strong>
                  <span>
                    {realtor.activeBookingCount} active · {realtor.deliveredBookingCount} delivered
                  </span>
                  <ChevronRight aria-hidden="true" size={16} />
                </a>
                {latest && (
                  <a href={`/admin/bookings/${latest.id}`}>
                    <span>Latest shoot</span>
                    <strong>{latest.address}</strong>
                    <span>
                      {latest.scheduled_at
                        ? new Date(latest.scheduled_at).toLocaleDateString("en-US", {
                            month: "short",
                            day: "numeric",
                            year: "numeric",
                            timeZone: BUSINESS_TZ,
                          })
                        : "Unscheduled"}{" "}
                      · {latest.status}
                    </span>
                    <ChevronRight aria-hidden="true" size={16} />
                  </a>
                )}
              </div>
            </div>
            <form
              key={version}
              onChange={() => {
                setDirty(true);
                setMessage(null);
              }}
              onSubmit={(event) => {
                event.preventDefault();
                if (busy || !dirty) return;
                // Keep all panels mounted and the draft intact on validation or network errors.
                const data = new FormData(event.currentTarget);
                setMessage(null);
                startTransition(async () => {
                  try {
                    const result = await updateRealtorProfile(data);
                    if (!result.ok) {
                      setMessage({ kind: "err", text: result.error ?? "Could not save profile." });
                      return;
                    }
                    setDirty(false);
                    setVersion((value) => value + 1);
                    setMessage({ kind: "ok", text: "Profile saved." });
                  } catch {
                    setMessage({
                      kind: "err",
                      text: "Could not confirm the save. Your edits are still here.",
                    });
                  }
                });
              }}
            >
              <input type="hidden" name="profile_id" value={realtor.id} />
              <fieldset disabled={busy}>
                <legend className="sr-only">Edit profile</legend>
                <details name={sectionGroup} className="client-section">
                  <summary>
                    Contact details
                    <ChevronDown size={16} aria-hidden="true" />
                  </summary>
                  <div className="client-fields">
                    <Field label="Full name">
                      <input
                        name="full_name"
                        defaultValue={realtor.full_name ?? ""}
                        className="admin-input"
                        placeholder="Agent name"
                      />
                    </Field>
                    <Field label="Brokerage">
                      <input
                        name="brokerage"
                        defaultValue={realtor.brokerage ?? ""}
                        className="admin-input"
                        placeholder="Brokerage name"
                      />
                    </Field>
                    <Field label="Phone">
                      <input
                        name="phone"
                        type="tel"
                        defaultValue={realtor.phone ?? ""}
                        className="admin-input"
                        placeholder="905-555-1234"
                      />
                    </Field>
                    <Field label="Sign-in email">
                      <input
                        value={realtor.email}
                        readOnly
                        className="admin-input text-realtor-muted"
                        title="Email is controlled by Supabase Auth."
                      />
                    </Field>
                    <Field label="Alternate phones">
                      <textarea
                        name="alternate_phones"
                        defaultValue={(realtor.alternate_phones ?? []).join("\n")}
                        rows={2}
                        className="admin-input resize-y"
                        placeholder={"905-555-1234\n647-555-9876"}
                      />
                      <span className="client-help">
                        Contact only. Agents must verify extra sign-in numbers in their own account
                        settings.
                      </span>
                    </Field>
                  </div>
                </details>
                <details name={sectionGroup} className="client-section">
                  <summary>
                    Branding &amp; links
                    <ChevronDown size={16} aria-hidden="true" />
                  </summary>
                  <div className="client-fields">
                    <Field label="Website">
                      <input
                        name="website_url"
                        defaultValue={realtor.website_url ?? ""}
                        className="admin-input"
                        placeholder="https://agent-site.com"
                      />
                    </Field>
                    <Field label="Instagram">
                      <input
                        name="instagram_url"
                        defaultValue={realtor.instagram_url ?? ""}
                        className="admin-input"
                        placeholder="https://instagram.com/agent"
                      />
                    </Field>
                    <MediaField
                      title="Profile photo"
                      currentUrl={realtor.profile_photo_url}
                      fileName="profile_photo_file"
                      clearName="clear_profile_photo"
                    />
                    <MediaField
                      title="Brokerage logo"
                      currentUrl={realtor.brokerage_logo_url}
                      fileName="brokerage_logo_file"
                      clearName="clear_brokerage_logo"
                    />
                  </div>
                </details>
                <details name={sectionGroup} className="client-section">
                  <summary>
                    Delivery emails<span>{ccCount ? `${ccCount} CC` : "No CC"}</span>
                    <ChevronDown size={16} aria-hidden="true" />
                  </summary>
                  <div>
                    <Field label="Delivery CC emails">
                      <textarea
                        name="delivery_cc_emails"
                        defaultValue={(realtor.delivery_cc_emails ?? []).join("\n")}
                        rows={3}
                        className="admin-input resize-y"
                        placeholder={"assistant@example.com\nteam@example.com"}
                      />
                      <span className="client-help">
                        One address per line. These contacts receive a copy of every delivery email
                        for this realtor.
                      </span>
                    </Field>
                  </div>
                </details>
                <details name={sectionGroup} className="client-section">
                  <summary>
                    Private notes &amp; preferences{hasNotes && <span>Saved</span>}
                    <ChevronDown size={16} aria-hidden="true" />
                  </summary>
                  <div>
                    <Field label="Agent memory">
                      <textarea
                        name="internal_notes"
                        defaultValue={realtor.internal_notes ?? ""}
                        rows={4}
                        maxLength={2000}
                        className="admin-input resize-y"
                        placeholder="What should you remember for the next shoot?"
                      />
                      <span className="client-help">
                        Studio only. These notes and preferences help Pixel Assistant plan shoots
                        and deliveries. Realtors never see them.
                      </span>
                    </Field>
                    <StructuredMemoryFields memory={realtor.ai_memory} />
                  </div>
                </details>
              </fieldset>
              {dirty && (
                <div className="client-save">
                  <button className="studio-primary" type="submit" disabled={busy}>
                    {isPending ? "Saving…" : "Save profile"}
                  </button>
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => {
                      if (!window.confirm("Discard all unsaved changes to this profile?")) return;
                      setVersion((value) => value + 1);
                      setDirty(false);
                      setMessage(null);
                    }}
                  >
                    Discard
                  </button>
                </div>
              )}
            </form>
            {message && (
              <p className="client-message" role={message.kind === "err" ? "alert" : "status"}>
                {message.text}
              </p>
            )}
            <details name={sectionGroup} className="client-section client-access">
              <summary>
                Account access
                <ChevronDown size={16} aria-hidden="true" />
              </summary>
              <div>
                <p>
                  Removing this realtor ends portal access and takes them off active lists. Past
                  shoots stay saved.
                </p>
                <button
                  type="button"
                  disabled={busy || dirty}
                  onClick={() => {
                    if (
                      !window.confirm(
                        `Remove ${name} from active agents? Their old shoots stay saved, but they will no longer appear in the realtor list or portal.`,
                      )
                    )
                      return;
                    setMessage(null);
                    startRemoveTransition(async () => {
                      try {
                        const result = await archiveRealtorProfile(realtor.id);
                        if (result.ok) {
                          setMessage({ kind: "ok", text: "Agent removed from active list." });
                          router.refresh();
                        } else
                          setMessage({
                            kind: "err",
                            text: result.error ?? "Could not remove agent.",
                          });
                      } catch {
                        setMessage({
                          kind: "err",
                          text: "Could not confirm removal. Refresh to check this account.",
                        });
                      }
                    });
                  }}
                >
                  {isRemoving ? "Removing…" : "Remove agent"}
                </button>
                {dirty && <p>Save or discard your edits first.</p>}
              </div>
            </details>
          </>
        )}
      </div>
    </article>
  );
}

function ProfileImage({ realtor }: { realtor: RealtorProfileView }) {
  return (
    <span
      aria-hidden="true"
      className="flex h-11 w-11 shrink-0 items-center justify-center overflow-hidden rounded-2xl border border-realtor-primary/15 bg-realtor-primary/10 text-sm font-bold text-realtor-primary"
    >
      {realtor.profile_photo_url ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img src={realtor.profile_photo_url} alt="" className="h-full w-full object-cover" />
      ) : (
        initialsFor(realtor.full_name ?? realtor.email)
      )}
    </span>
  );
}

function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <label className="block">
      <span className="text-sm font-medium text-realtor-text">{label}</span>
      <div className="mt-1">{children}</div>
    </label>
  );
}

function StructuredMemoryFields({ memory }: { memory: RealtorAIMemory }) {
  return (
    <details className="client-memory">
      <summary>
        Booking &amp; delivery preferences
        <ChevronDown size={16} aria-hidden="true" />
      </summary>
      <div className="client-fields">
        <MemoryTextArea
          label="Usually books"
          name="memory_preferred_services"
          value={memory.preferredServices}
          placeholder={"Photos + iGUIDE\nSocial reels"}
        />
        <MemoryTextArea
          label="Common add-ons"
          name="memory_preferred_addons"
          value={memory.preferredAddOns}
          placeholder={"Drone\nTwilight"}
        />
        <MemoryTextArea
          label="Common cities / areas"
          name="memory_preferred_cities"
          value={memory.preferredCities}
          placeholder={"Burlington\nHamilton"}
        />
        <Field label="Typical square footage">
          <input
            name="memory_typical_sqft"
            defaultValue={memory.typicalSquareFootage ?? ""}
            inputMode="numeric"
            className="admin-input"
            placeholder="2200"
          />
        </Field>
        <MemoryTextArea
          label="Delivery preferences"
          name="memory_delivery_preferences"
          value={memory.deliveryPreferences}
          placeholder={"Send branded and unbranded tour\nAlways include video link"}
        />
        <Field label="Communication style">
          <input
            name="memory_communication_style"
            defaultValue={memory.communicationStyle ?? ""}
            className="admin-input"
            placeholder="Short texts, no long emails"
          />
        </Field>
        <MemoryTextArea
          label="Access notes"
          name="memory_access_notes"
          value={memory.accessNotes}
          placeholder={"Often uses lockbox\nPrefers morning shoots"}
        />
        <Field label="Invoice preferences">
          <input
            name="memory_invoice_preferences"
            defaultValue={memory.invoicePreferences ?? ""}
            className="admin-input"
            placeholder="Invoice brokerage, not agent"
          />
        </Field>
        <div className="md:col-span-2">
          <MemoryTextArea
            label="Do not remind about"
            name="memory_avoid_reminders"
            value={memory.avoidReminders}
            placeholder={"Upsells\nDelivery follow-ups"}
          />
        </div>
      </div>
    </details>
  );
}

function MemoryTextArea({
  label,
  name,
  value,
  placeholder,
}: {
  label: string;
  name: string;
  value: string[];
  placeholder: string;
}) {
  return (
    <Field label={label}>
      <textarea
        name={name}
        defaultValue={value.join("\n")}
        rows={3}
        className="admin-input min-h-20 resize-y"
        placeholder={placeholder}
      />
    </Field>
  );
}

function MediaField({
  title,
  currentUrl,
  fileName,
  clearName,
}: {
  title: string;
  currentUrl: string | null;
  fileName: string;
  clearName: string;
}) {
  return (
    <div className="min-w-0">
      <div className="flex items-center gap-3">
        <div className="flex h-12 w-12 shrink-0 items-center justify-center overflow-hidden rounded-xl border border-realtor-primary/15 bg-realtor-primary/5 text-[10px] font-semibold uppercase text-realtor-muted">
          {currentUrl ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img src={currentUrl} alt="" className="h-full w-full object-cover" />
          ) : (
            "None"
          )}
        </div>
        <div>
          <p className="text-sm font-semibold text-realtor-text">{title}</p>
          <p className="text-xs text-realtor-muted">Upload a JPG, PNG, WebP, or GIF.</p>
        </div>
      </div>

      <div className="mt-3 space-y-2">
        <input
          name={fileName}
          aria-label={title}
          type="file"
          accept="image/jpeg,image/png,image/webp,image/gif"
          className="block w-full rounded-xl border border-realtor-primary/15 bg-white px-3 py-2 text-xs text-realtor-text file:mr-3 file:rounded-full file:border-0 file:bg-realtor-primary file:px-3 file:py-1.5 file:text-xs file:font-semibold file:text-white"
        />
        <label className="flex items-center gap-2 text-xs text-realtor-muted">
          <input
            type="checkbox"
            name={clearName}
            className="h-4 w-4 rounded border-realtor-primary/20 text-realtor-primary"
          />
          Clear this image
        </label>
      </div>
    </div>
  );
}

function hasStructuredMemory(memory: RealtorAIMemory): boolean {
  return Boolean(
    memory.preferredServices.length ||
    memory.preferredAddOns.length ||
    memory.preferredCities.length ||
    memory.typicalSquareFootage ||
    memory.deliveryPreferences.length ||
    memory.communicationStyle ||
    memory.accessNotes.length ||
    memory.invoicePreferences ||
    memory.avoidReminders.length,
  );
}

function initialsFor(nameOrEmail: string): string {
  const name = nameOrEmail.split("@")[0]?.replace(/[._-]+/g, " ") ?? "";
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return "PB";
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return `${parts[0][0] ?? ""}${parts[parts.length - 1][0] ?? ""}`.toUpperCase();
}
