"use client";

import { getCatalogItemPrice } from "@/lib/booking/quote";
import { parseWizardState, publicWizardQuery } from "@/lib/booking/wizard-state";

import { useSearchParams } from "next/navigation";
import { useId, useMemo, useRef, useState } from "react";

import type { CatalogItemDTO } from "@/lib/booking/catalog-dto";
import { sampleHref, photoSampleHref, iGuideSampleHref, streamSampleHref } from "@/lib/booking/catalog-sample-viewer";
import { websiteGallery, type WebsiteGallery } from "@/lib/booking/website-galleries";
import WebsiteGalleryDialog from "@/components/WebsiteGalleryDialog";
import { getCatalogSampleGroups } from "@/lib/booking/catalog-sample-groups";
import { coveredByPackage, distinctServices, isAddonEligible } from "@/lib/booking/catalog-rules";
import Picker from "../_editorial/Picker";
import BookingTotalBar from "./BookingTotalBar";
import { packageDescriptionLines } from "./package-description";

/** URL-driven selection, with independent native details and example accordions. */
export default function PackageAccordion({
  editorial = false,
  bundles,
  aLaCarte,
  addons,
  squareFootage,
  includeBasement,
}: {
  editorial?: boolean;
  bundles: CatalogItemDTO[];
  aLaCarte: CatalogItemDTO[];
  addons: CatalogItemDTO[];
  squareFootage: number | null;
  includeBasement?: boolean | null;
}) {
  const params = useSearchParams();
  const [selection, setSelection] = useState<{
    services: string[]; addons: string[]; notice: string;
  } | null>(null);
  // History traversal can restore a cached server tree from before the last
  // replaceState. The current URL, not that tree, owns the restored selection.
  const restored = parseWizardState(Object.fromEntries(params));
  const bySlug = useMemo(() => {
    const m = new Map<string, CatalogItemDTO>();
    for (const r of [...bundles, ...aLaCarte, ...addons]) m.set(r.slug, r);
    return m;
  }, [bundles, aLaCarte, addons]);

  function cart(requestedServices: string[], requestedExtras: string[]) {
    const items = distinctServices(requestedServices.map(slug => bySlug.get(slug))
      .filter((item): item is CatalogItemDTO => Boolean(item && item.kind !== "addon")));
    const extras = requestedExtras.filter(slug => {
      const addon = bySlug.get(slug);
      return addon && isAddonEligible(addon, items);
    });
    return { items, services: items.map(item => item.slug), extras };
  }
  const { items: selectedServices, services: selectedSlugs, extras: selectedAddOnSlugs } = cart(
    selection?.services ?? restored.services, selection?.addons ?? restored.addOns,
  );
  const selectedBundle = selectedServices.find(item => item.kind === "bundle");
  const hasBundle = Boolean(selectedBundle);
  const individualCount = selectedServices.filter(item => item.kind === "a_la_carte").length;
  const hasALaCarte = individualCount > 0;
  const [aLaCarteOpen, setALaCarteOpen] = useState(hasALaCarte);
  // isCatalogAddonEligible is the server-side name for this same shared rule.
  const visibleAddons = addons.filter((addon) =>
    isAddonEligible(addon, selectedServices),
  );
  function selectionQuery(services: string[], extras: string[]) {
    const next = publicWizardQuery(new URLSearchParams(params.toString()));
    if (services.length) next.set("services", services.join(","));
    else next.delete("services");
    if (extras.length) next.set("add_ons", extras.join(","));
    else next.delete("add_ons");
    if (selection || services.join(",") !== (params.get("services") ?? "") ||
        extras.join(",") !== (params.get("add_ons") ?? "")) next.delete("slot");
    return next;
  }

  function updateUrl(nextServices: string[], nextAddons: string[]) {
    const { services, extras } = cart(nextServices, nextAddons);
    const removed = nextServices.filter(slug => !services.includes(slug));
    const ineligible = nextAddons.filter(slug => !extras.includes(slug));
    const names = (slugs: string[]) => slugs.map(slug => bySlug.get(slug)?.name).join(", ");
    const notice = [
      removed.length ? `Already included in your package and removed from extras — ${names(removed)}.` : "",
      ineligible.length ? `No longer available with this selection — ${names(ineligible)}.` : "",
    ].filter(Boolean).join(" ");
    // Update the cart and URL without waiting for a server render. No earlier
    // request can overwrite a later tap or the Continue destination.
    const next = selectionQuery(services, extras);
    next.delete("slot");
    window.history.replaceState(null, "", next.size ? "?" + next.toString() : "/book");
    setSelection({ services, addons: extras, notice });
  }

  function selectBundle(slug: string) {
    // Bundle is mutually exclusive — drop any existing bundle + keep
    // a-la-carte items unless the new package covers them.
    const withoutBundles = selectedSlugs.filter(
      (s) => !bundles.some((b) => b.slug === s),
    );
    const next =
      selectedSlugs.includes(slug)
        ? withoutBundles // toggle off
        : [slug, ...withoutBundles];
    updateUrl(next, selectedAddOnSlugs);
  }

  function toggleALaCarte(slug: string) {
    const next = selectedSlugs.includes(slug)
      ? selectedSlugs.filter((s) => s !== slug)
      : [...selectedSlugs, slug];
    updateUrl(next, selectedAddOnSlugs);
  }

  function toggleAddon(slug: string) {
    const next = selectedAddOnSlugs.includes(slug)
      ? selectedAddOnSlugs.filter((s) => s !== slug)
      : [...selectedAddOnSlugs, slug];
    updateUrl(selectedSlugs, next);
  }

  const continueQuery = selectionQuery(selectedSlugs, selectedAddOnSlugs).toString();
  const continueHref = continueQuery
    ? `/book/property?${continueQuery}`
    : "/book/property";

  if (editorial) {
    return <div className="booking-refresh-picker">
      <Picker bundles={bundles} singles={aLaCarte} extras={visibleAddons}
        selected={[...selectedSlugs, ...selectedAddOnSlugs]} bundle={selectedBundle} sqft={squareFootage}
        toggle={item => {
          if (item.kind === "bundle") selectBundle(item.slug);
          else if (item.kind === "addon") toggleAddon(item.slug);
          else toggleALaCarte(item.slug);
        }}
        details={item => <PackageDetails item={item} expanded />}
      />
      <BookingTotalBar notice={selection?.notice} items={[...bundles, ...aLaCarte, ...addons]}
        selectedSlugs={selectedSlugs} selectedAddOnSlugs={selectedAddOnSlugs} squareFootage={squareFootage}
        includeBasement={includeBasement} href={continueHref} ctaLabel="Continue" selectionSummary
        note={squareFootage ? undefined : "Pay after the shoot"} />
    </div>;
  }

  return (
    <div className="booking-refresh-picker">
      <section id="packages" aria-labelledby="package-heading">
        <div className="booking-refresh-section-heading">
          <div>
            <h2 id="package-heading">Choose your package</h2>
            <p>Start with the right fit for your listing.</p>
          </div>
          <p>{squareFootage ? `Prices for ${squareFootage.toLocaleString()} sqft · CAD` : "Base prices in CAD"}</p>
        </div>
        <ul className="booking-refresh-grid">
          {bundles.map((b) => {
            const selected = selectedSlugs.includes(b.slug);
            return (
              <li key={b.id}>
                <article className="booking-refresh-card" data-selected={selected} aria-labelledby={`package-${b.slug}`}>
                  <div className="booking-refresh-card-heading">
                    <div>
                      <h3 id={`package-${b.slug}`}>{b.name}</h3>
                      {b.ideal_for ? <p>{b.ideal_for}</p> : null}
                    </div>
                    <div className="booking-refresh-price">
                      <strong>${(priceForSqft(b, squareFootage) / 100).toFixed(0)}</strong>
                      <span>{formatMinutes(b.duration_minutes)} on-site</span>
                    </div>
                  </div>
                  <button
                    type="button"
                    aria-pressed={selected}
                    aria-label={selected ? `Selected ${b.name}` : `Choose package: ${b.name}`}
                    onClick={() => selectBundle(b.slug)}
                    className="booking-refresh-select"
                  >
                    {selected ? <><span aria-hidden="true">✓</span> Selected</> : "Choose package"}
                  </button>
                  <PackageDetails item={b} desktopDefaultOpen />
                </article>
              </li>
            );
          })}
        </ul>
        {hasBundle ? (
          <button
            type="button"
            className="booking-refresh-text-button"
            onClick={() => {
              const withoutBundles = selectedSlugs.filter((s) => !bundles.some((b) => b.slug === s));
              updateUrl(withoutBundles, selectedAddOnSlugs);
            }}
          >Clear package</button>
        ) : null}
      </section>

      <section className="booking-refresh-custom">
        <h2>
          <button
            type="button"
            onClick={() => setALaCarteOpen((value) => !value)}
            aria-expanded={aLaCarteOpen}
            aria-controls="custom-services"
            className="booking-refresh-custom-toggle"
          >
            <span>Build a custom order<span className="booking-refresh-custom-subtitle">
              {hasALaCarte
                ? `${individualCount} ${individualCount === 1 ? "service" : "services"} selected`
                : "Choose individual services, or add them to your package."}
            </span></span>
            <Chevron open={aLaCarteOpen} />
          </button>
        </h2>
        <div id="custom-services" hidden={!aLaCarteOpen}>
          <ul className="booking-refresh-grid booking-refresh-service-grid">
            {aLaCarte.map((a) => {
              const selected = selectedSlugs.includes(a.slug);
              const included = coveredByPackage(a, selectedBundle);
              return (
                <li key={a.id}>
                  <article className="booking-refresh-card booking-refresh-service" data-selected={selected} aria-labelledby={`service-${a.slug}`}>
                    <div className="booking-refresh-card-heading">
                      <div><h3 id={`service-${a.slug}`}>{a.name}</h3>{a.ideal_for ? <p>{a.ideal_for}</p> : null}</div>
                      <div className="booking-refresh-price">
                        <strong>${(priceForSqft(a, squareFootage) / 100).toFixed(0)}</strong>
                        <span>{formatMinutes(a.duration_minutes)} on-site</span>
                        {a.duration_minutes < 60 ? <span>One-hour minimum visit</span> : null}
                      </div>
                    </div>
                    <button
                      type="button"
                      aria-pressed={selected}
                      disabled={included}
                      aria-label={included ? a.name + " included in package" : selected ? `Added: ${a.name} (remove service)` : `Add service: ${a.name}`}
                      onClick={() => toggleALaCarte(a.slug)}
                      className="booking-refresh-select"
                    >{included ? "Included in package" : selected ? <><span aria-hidden="true">✓</span> Added</> : "Add service"}</button>
                    <PackageDetails item={a} label="Service details" />
                  </article>
                </li>
              );
            })}
          </ul>
        </div>
      </section>

      {visibleAddons.length > 0 ? (
        <section aria-labelledby="addons-heading">
          <div className="booking-refresh-section-heading">
            <div><h2 id="addons-heading">Make it yours</h2><p>Add-ons available with your selection.</p></div>
          </div>
          <ul className="booking-refresh-grid booking-refresh-service-grid">
            {visibleAddons.map((a) => {
              const selected = selectedAddOnSlugs.includes(a.slug);
              return (
                <li key={a.id}>
                  <article className="booking-refresh-card booking-refresh-service" data-selected={selected} aria-labelledby={`addon-${a.slug}`}>
                    <div className="booking-refresh-card-heading">
                      <h3 id={`addon-${a.slug}`}>{a.name}</h3>
                      <div className="booking-refresh-price"><strong>+${(priceForSqft(a, squareFootage) / 100).toFixed(0)}</strong><span>{formatMinutes(a.duration_minutes)} on-site</span></div>
                    </div>
                    <button
                      type="button"
                      aria-pressed={selected}
                      aria-label={selected ? `Added: ${a.name} (remove add-on)` : `Add to booking: ${a.name}`}
                      onClick={() => toggleAddon(a.slug)}
                      className="booking-refresh-select"
                    >{selected ? <><span aria-hidden="true">✓</span> Added</> : "Add to booking"}</button>
                    <PackageDetails item={a} label="Add-on details" />
                  </article>
                </li>
              );
            })}
          </ul>
        </section>
      ) : null}

      <BookingTotalBar
        notice={selection?.notice}
        items={[...bundles, ...aLaCarte, ...addons]}
        selectedSlugs={selectedSlugs}
        selectedAddOnSlugs={selectedAddOnSlugs}
        squareFootage={squareFootage}
        includeBasement={includeBasement}
        href={continueHref}
        ctaLabel="Continue"
        selectionSummary
        note={squareFootage ? undefined : "Estimate in CAD · Size may change the price."}
      />
    </div>
  );
}

function Chevron({ open }: { open?: boolean }) {
  return <svg className="booking-refresh-chevron" data-open={open} width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true"><path d="m6 9 6 6 6-6" /></svg>;
}

type PhotoSample = { id: string; src: string; title: string; description: string | null };
type SampleView =
  | { kind: "video" | "tour"; src: string; title: string; orientation: string; external: string | undefined }
  | { kind: "photos"; photos: PhotoSample[]; index: number };

function PackageDetails({ item, label = "Package details", desktopDefaultOpen = false, expanded = false }: {
  expanded?: boolean;
  item: CatalogItemDTO;
  label?: string;
  desktopDefaultOpen?: boolean;
}) {
  const player = useRef<HTMLDialogElement>(null);
  const opener = useRef<{ element: HTMLButtonElement; exampleId: string } | null>(null);
  const playerTitle = useId();
  const [view, setView] = useState<SampleView | null>(null);
  const [photoFailed, setPhotoFailed] = useState(false);
  const [galleryView, setGalleryView] = useState<{ gallery: WebsiteGallery; opener: HTMLElement } | null>(null);
  const lines = packageDescriptionLines(item.description);
  const groups = getCatalogSampleGroups(item);
  const rule = sqftRuleText(item);
  const activePhoto = view?.kind === "photos" ? view.photos[view.index] : null;
  const title = activePhoto?.title ?? (view && view.kind !== "photos" ? view.title : "Sample");
  function openSample(element: HTMLButtonElement, exampleId: string, next: SampleView) {
    opener.current = { element, exampleId };
    setPhotoFailed(false);
    setView(next);
    player.current?.showModal();
  }
  function stepPhoto(direction: number) {
    setPhotoFailed(false);
    setView(current => current?.kind === "photos" ? {
      ...current, index: (current.index + direction + current.photos.length) % current.photos.length,
    } : current);
  }
  const disclosure = (className: string, initiallyOpen = false) => (
    <details className={className} open={initiallyOpen}>
      <summary><span>{label}</span><Chevron /></summary>
      <div className="booking-refresh-detail-body">
        {groups.length > 0 ? <p className="booking-refresh-media-list">{groups.map((group) => group.label).join(" · ")}</p> : null}
        {lines.length > 0 ? (
          <ul className="booking-refresh-inclusions">
            {lines.map((line, index) => <li key={`${index}:${line}`}><span aria-hidden="true">✓</span><span>{line}</span></li>)}
          </ul>
        ) : null}
        {rule ? <p className="booking-refresh-pricing-rule">{rule}</p> : null}
        {groups.length > 0 ? (
          <details className="booking-refresh-examples">
            <summary><span>View examples</span><Chevron /></summary>
            <ul>
              {groups.map((group) => {
                const examples = group.examples.filter((example) => sampleHref(example.external_url ?? example.embed_url));
                const photos: PhotoSample[] = (group.key === "photos" || group.key === "aerial") ? examples.flatMap(example => {
                  const src = example.kind === "link" ? photoSampleHref(example.external_url) : undefined;
                  return src ? [{ id: example.id, src, title: example.title, description: example.description }] : [];
                }) : [];
                return <li key={group.key} className="booking-refresh-example-group">
                  <span>{group.label}</span>
                  <div>
                    {photos.length > 0 ? <div className="booking-refresh-photo-thumbnails" aria-label={`${group.label} samples for ${item.name}`}>
                      {photos.map((photo, index) => <button key={photo.id} type="button" data-booking-example={photo.id}
                        aria-haspopup="dialog" aria-label={`Enlarge ${photo.title} — ${group.label} for ${item.name} (opens photo gallery)`}
                        onClick={event => openSample(event.currentTarget, photo.id, { kind: "photos", photos, index })}>
                        {/* Native images keep configured public photo URLs unchanged. */}
                        {/* eslint-disable-next-line @next/next/no-img-element */}
                        <img src={photo.src} alt="" loading="lazy" width={88} height={64} referrerPolicy="no-referrer" />
                        <span>{photo.title}</span>
                      </button>)}
                    </div> : null}
                    {examples.filter(example => !photos.some(photo => photo.id === example.id)).map((example) => {
                      const actionLabel = examples.length > 1 ? example.title : example.kind === "video" ? "Watch sample" : group.key === "iguide" ? "Explore iGUIDE" : "View example";
                      const gallery = example.kind !== "video" ? websiteGallery(example.external_url) : undefined;
                      if (gallery) return <button key={example.id} type="button" data-booking-example={example.id} aria-haspopup="dialog"
                        aria-label={`${actionLabel}${examples.length === 1 ? `: ${example.title}` : ""} — ${group.label} for ${item.name} (opens website gallery)`}
                        onClick={event => setGalleryView({ gallery, opener: event.currentTarget })}>
                        <span>{actionLabel}</span>
                      </button>;
                      const streamSrc = example.kind === "video" ? streamSampleHref(example.embed_url) : undefined;
                      const tourSrc = example.kind !== "video" ? iGuideSampleHref(example.embed_url ?? example.external_url) : undefined;
                      if (streamSrc || tourSrc) return (
                        <button key={example.id} type="button" data-booking-example={example.id} aria-haspopup="dialog"
                          aria-label={`${actionLabel}${examples.length === 1 ? `: ${example.title}` : ""} — ${group.label} for ${item.name} (opens ${streamSrc ? "video player" : "iGUIDE tour"})`}
                          onClick={event => openSample(event.currentTarget, example.id, {
                            kind: streamSrc ? "video" : "tour", src: (streamSrc ?? tourSrc)!, title: example.title,
                            orientation: example.orientation, external: sampleHref(example.external_url ?? example.embed_url),
                          })}>
                          {streamSrc ? <span aria-hidden="true">▶</span> : null}<span>{actionLabel}</span>
                        </button>
                      );
                      return <a key={example.id} href={sampleHref(example.external_url ?? example.embed_url)!} target="_blank" rel="noopener noreferrer"
                        aria-label={`${actionLabel}${examples.length === 1 ? `: ${example.title}` : ""} — ${group.label} for ${item.name} (opens in a new tab)`}>
                        {example.kind === "video" ? <span aria-hidden="true">▶</span> : null}<span>{actionLabel}</span>
                        <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true"><path d="M14 3h7v7M21 3l-11 11M10 3H3v18h18v-7" /></svg>
                      </a>;
                    })}
                    {examples.length === 0 ? <span className="booking-refresh-example-unavailable">No example yet</span> : null}
                  </div>
                </li>;
              })}
            </ul>
            <p>Your booking selection stays here while you view examples.</p>
          </details>
        ) : null}
      </div>
    </details>
  );

  // CSS chooses the native disclosure before hydration. Each layout keeps its
  // own manual toggles; neither resizing nor booking updates reset them.
  return <>
    {desktopDefaultOpen ? <>
      {disclosure("booking-refresh-details booking-refresh-details-desktop", true)}
      {disclosure("booking-refresh-details booking-refresh-details-mobile")}
    </> : disclosure("booking-refresh-details", expanded)}
    <dialog ref={player} className="booking-refresh-sample-dialog" aria-labelledby={playerTitle}
      onKeyDown={event => {
        if (view?.kind !== "photos" || !["ArrowLeft", "ArrowRight"].includes(event.key)) return;
        event.preventDefault(); stepPhoto(event.key === "ArrowLeft" ? -1 : 1);
      }}
      onClose={() => {
        setView(null);
        setPhotoFailed(false);
        const previous = opener.current;
        if (!previous) return;
        const visibleButton = (button: HTMLButtonElement) => button.getClientRects().length > 0 && !button.closest('details:not([open])');
        if (visibleButton(previous.element)) return previous.element.focus();
        const owner = player.current?.parentElement;
        const counterpart = Array.from(owner?.querySelectorAll<HTMLButtonElement>('button[data-booking-example]') ?? [])
          .find(button => button.dataset.bookingExample === previous.exampleId && visibleButton(button));
        if (counterpart) return counterpart.focus();
        const details = Array.from(owner?.querySelectorAll<HTMLDetailsElement>(':scope > details') ?? [])
          .find(element => element.getClientRects().length);
        details?.querySelector<HTMLElement>('summary')?.focus();
      }}
      onClick={event => { if (event.target === event.currentTarget) event.currentTarget.close(); }}>
      <div className="booking-refresh-sample-panel">
        <header>
          <div><h2 id={playerTitle}>{title}</h2><p>{view?.kind === "photos" ? "Photo" : view?.kind === "tour" ? "iGUIDE" : "Video"} example for {item.name}</p></div>
          <button type="button" aria-label={`Close sample ${view?.kind === "photos" ? "photos" : view?.kind === "tour" ? "tour" : "video"}`} onClick={() => player.current?.close()}>Close <span aria-hidden="true">×</span></button>
        </header>
        {view && view.kind !== "photos" ? <iframe
          className={`booking-refresh-sample-player${view.orientation === "portrait" ? " is-portrait" : ""}`}
          src={view.src} title={view.title}
          referrerPolicy={view.kind === "video" ? "strict-origin-when-cross-origin" : "no-referrer"}
          allow="autoplay; encrypted-media; picture-in-picture; fullscreen" allowFullScreen /> : null}
        {view?.kind === "tour" && view.external ? <p className="booking-refresh-sample-fallback">Tour not loading? <a href={view.external} target="_blank" rel="noopener noreferrer">Open the original tour in a new tab</a>.</p> : null}
        {activePhoto ? <>
          <div className="booking-refresh-gallery-image">
            {photoFailed ? <p role="status">This photo could not load. Try another photo or open the original below.</p> :
              /* eslint-disable-next-line @next/next/no-img-element */
              <img key={activePhoto.src} src={activePhoto.src} alt={activePhoto.title} referrerPolicy="no-referrer" onError={() => setPhotoFailed(true)} />}
          </div>
          <footer className="booking-refresh-gallery-controls">
            {view?.kind === "photos" && view.photos.length > 1 ? <button type="button" aria-label="Previous photo" onClick={() => stepPhoto(-1)}>← Previous</button> : null}
            <p role="status" aria-live="polite">Photo {view?.kind === "photos" ? view.index + 1 : 1} of {view?.kind === "photos" ? view.photos.length : 1}</p>
            {view?.kind === "photos" && view.photos.length > 1 ? <button type="button" aria-label="Next photo" onClick={() => stepPhoto(1)}>Next →</button> : null}
          </footer>
          {activePhoto.description ? <p className="booking-refresh-sample-fallback">{activePhoto.description}</p> : null}
          <p className="booking-refresh-sample-fallback"><a href={activePhoto.src} target="_blank" rel="noopener noreferrer">Open the original photo in a new tab</a></p>
        </> : null}
      </div>
    </dialog>
    {galleryView ? <WebsiteGalleryDialog gallery={galleryView.gallery} returnFocus={galleryView.opener}
      onClose={() => setGalleryView(null)} contextLabel={`Example for ${item.name}`} /> : null}
  </>;
}

function formatMinutes(minutes: number): string {
  if (minutes < 60) return `${minutes} min`;
  const hours = minutes / 60;
  if (Number.isInteger(hours)) return `${hours}h`;
  return `${Math.floor(hours)}h ${minutes % 60}min`;
}

/** Price the whole catalog package once, including its configured video fee. */
function priceForSqft(item: CatalogItemDTO, squareFootage: number | null): number {
  return getCatalogItemPrice(item, squareFootage).totalPriceCents;
}

function sqftRuleText(item: CatalogItemDTO): string | null {
  return getCatalogItemPrice(item, null).ruleLabel;
}
