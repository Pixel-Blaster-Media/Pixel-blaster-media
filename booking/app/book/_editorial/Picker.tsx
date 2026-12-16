"use client";

import { useEffect, useRef, useState, useSyncExternalStore, type ReactNode } from "react";
import type { CatalogItemDTO as Item } from "@/lib/booking/catalog-dto";
import { coveredByPackage } from "@/lib/booking/catalog-rules";
import { getCatalogItemPrice } from "@/lib/booking/quote";
import { Icon } from "./Icon";
import cards from "./cards.json";

const art: Record<string, { photo: string; summary: string }> = cards;
const mobile = "(max-width: 700px)";
function watchSize(notify: () => void) {
  const query = window.matchMedia(mobile);
  query.addEventListener("change", notify);
  return () => query.removeEventListener("change", notify);
}
const duration = (n: number) =>
  [n >= 60 && Math.floor(n / 60) + " hr", n % 60 > 0 && (n % 60) + " min"].filter(Boolean).join(" ");
const features = ["Drone", "Vertical reel", "Full video"];
// The catalogue has a single video flag. Only show a format for a known package.
function formats(item: Item) {
  const both = ["signature_property_campaign", "ultimate"].includes(item.slug);
  return [item.is_aerial, item.is_video && (both || item.slug === "social_media_special"),
    item.is_video && (both || item.slug === "social_media_plus")];
}

type Panel = "compare" | "pricing" | Item;
export default function Picker({ bundles, singles, extras, selected, bundle, sqft, toggle, details }: {
  bundles: Item[]; singles: Item[]; extras: Item[];
  selected: string[]; bundle?: Item; sqft: number | null;
  toggle: (item: Item) => void;
  details: (item: Item) => ReactNode;
}) {
  const narrow = useSyncExternalStore(watchSize, () => matchMedia(mobile).matches, () => false);
  const [layout, setLayout] = useState<"grid" | "list" | null>(null);
  const mode = layout ?? (narrow ? "list" : "grid");
  const [packages, setPackages] = useState(() => !!bundles.length &&
    (!!bundle || !singles.some(item => selected.includes(item.slug))));
  const [panel, setPanel] = useState<Panel | null>(null);
  const sheet = useRef<HTMLDialogElement>(null);
  const top = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (panel && sheet.current && !sheet.current.open) {
      sheet.current.showModal();
      sheet.current.scrollTop = 0;
    }
  }, [panel]);

  function switchTo(isPackage: boolean, slug?: string) {
    setPackages(isPackage);
    requestAnimationFrame(() => {
      const target = (slug && document.getElementById("select-" + slug)) || top.current;
      target?.focus({ preventScroll: true });
      target?.scrollIntoView({ block: slug ? "center" : "start" });
    });
  }
  const price = (item: Item) => "$" + (getCatalogItemPrice(item, sqft).totalPriceCents / 100).toLocaleString("en-CA");
  function choose(item: Item) {
    sheet.current?.close();
    // A selected row in Compare is a shortcut back to the current package.
    if (panel !== "compare" || !selected.includes(item.slug)) toggle(item);
    if (panel === "compare") switchTo(true, item.slug);
  }
  function selection(item: Item, comparing = false, inPanel = false) {
    const active = selected.includes(item.slug);
    const included = item.kind === "a_la_carte" && coveredByPackage(item, bundle);
    const kind = item.kind === "bundle" ? "package" : item.kind === "addon" ? "add-on" : "service";
    const label = included ? item.name + " included in package" : comparing ?
      (active ? "Show " : "Select ") + item.name : kind === "package" ?
      (active ? "Selected " : "Choose package: ") + item.name : active ?
      "Added: " + item.name + " (remove " + kind + ")" :
      (kind === "service" ? "Add service: " : "Add to booking: ") + item.name;
    return <button type="button" className="select" disabled={included}
      id={comparing || inPanel ? undefined : "select-" + item.slug}
      aria-pressed={active} aria-label={label} onClick={() => panel ? choose(item) : toggle(item)}>
      <span>{included ? "Included" : active ? "Selected" : "Select"}</span>
      <Icon name={active || included ? "check" : "plus"} size={17} />
    </button>;
  }
  function image(item: Item) {
    const photo = art[item.slug]?.photo ?? "stone-timber-fireplace.webp";
    // eslint-disable-next-line @next/next/no-img-element
    return <img src={"/book/editorial/" + photo} alt="" width="600" height="400" loading="lazy" />;
  }
  function card(item: Item) {
    const showDetails = () => setPanel(item);
    return <article key={item.slug} aria-label={item.name} className={"package" + (selected.includes(item.slug) ? " selected" : "")}>
      <button type="button" className="card-art" aria-label={"View " + item.name + " details and images"} onClick={showDetails}>
        {image(item)}<span className="image-more"><Icon name="up" size={20}/></span>
      </button>
      <div className="caption">
        <div className="package-name"><button type="button" className="name" onClick={showDetails}>{item.name}</button>
          <span className="price">{price(item)}</span></div>
        <p className="desc">{art[item.slug]?.summary || item.ideal_for || item.description.split("\n")[0]}</p>
        <div className="metadata">{item.duration_minutes > 0 && <><Icon name="clock" size={15}/>{duration(item.duration_minutes)}<span>on site</span></>}</div>
        <div className="card-links">
          <button type="button" className="minor" aria-label={"Details for " + item.name} onClick={showDetails}>Details <Icon name="up" size={15}/></button>
          {selection(item)}
        </div>
      </div>
    </article>;
  }
  const compare = (label: string) => bundles.length > 0 && <button type="button" className="minor compare-link"
    onClick={() => setPanel("compare")} aria-haspopup="dialog">{label} <Icon name="up" size={15}/></button>;
  return (
    <section id="packages" className="pbm-art choices" aria-label="Services">
      <div className="choice-head" ref={top} tabIndex={-1}>
        <div className="tabs" role="group" aria-label="Service type">
          {bundles.length > 0 && <button type="button" aria-pressed={packages} onClick={() => setPackages(true)}>Packages</button>}
          {singles.length > 0 && <button type="button" aria-pressed={!packages} onClick={() => setPackages(false)}>À la carte</button>}
        </div>
        <div className="tools">
          {packages ? compare("Compare") : <button type="button" className="minor" onClick={() => setPanel("pricing")}>Pricing <Icon name="up" size={15}/></button>}
          <div className="views" role="group" aria-label="Display services">
            {(["grid", "list"] as const).map(view => <button type="button" key={view} className="icon"
              aria-label={view === "grid" ? "Grid view" : "List view"} aria-pressed={mode === view}
              onClick={() => setLayout(view)}><Icon name={view} size={20}/></button>)}
          </div>
        </div>
      </div>
      <div className={"cards pbm-" + mode}>
        {(packages ? bundles : singles).map(card)}
        {!!bundles.length && !!singles.length && <div className="custom">
          <p className="eyebrow">{packages ? "À la carte" : "Listing media"}</p>
          <h2>{packages ? <>Build <em>your own</em></> : <>Back to <em>packages</em></>}</h2>
          <p>{packages ? "Pick individual services or add to a package." : "Compare included services, prices and time on site."}</p>
          <button type="button" className="minor" aria-label={packages ? "Build a custom order · View services" : "Back to packages · View packages"}
            onClick={() => switchTo(!packages)}>{packages ? "View services" : "View packages"} <Icon name="up" size={15}/></button>
        </div>}
      </div>
      <div className="under">
        <button type="button" onClick={() => setPanel("pricing")}><Icon name="info" size={17}/> Size, travel &amp; pricing</button>
        <span>All prices in CAD. Pay after the shoot.</span>{compare("Compare packages")}
      </div>
      {extras.length > 0 && <section aria-label="Available add-ons"><h2 className="pbm-extras">Make it <em>yours</em></h2>
        <div className={"cards pbm-" + mode}>{extras.map(card)}</div></section>}
      <dialog ref={sheet} className={"pbm-panel" + (panel === "compare" ? " compare" : "")}
        aria-labelledby="pbm-title" onClose={event => { if (event.target === event.currentTarget) setPanel(null); }}>
        {panel && <>
          <div className="pane-bar"><span className="micro">Listing media</span>
            <button type="button" className="icon" aria-label="Close" onClick={() => sheet.current?.close()}><Icon name="x" size={23}/></button>
          </div>
          <div className="pane">
            {panel === "compare" ? <>
              <h2 id="pbm-title">Compare <em>packages</em></h2>
              <p className="note">Prices in CAD{sqft ? " for " + sqft.toLocaleString("en-CA") + " sq ft" : " before size adjustments"}. Choose a package here, then open Details for examples.</p>
              <div className="comparison-head" aria-hidden="true"><span>Package</span><div className="coverage-list">
                {features.map(name => <span key={name}>{name}</span>)}</div><span>Price</span></div>
              <ul className="comparisons" aria-label="Listing packages">
                {bundles.map(item => <li className={"comparison" + (item === bundle ? " current" : "")} key={item.id}>
                  <div className="comparison-name"><h3>{item.name}</h3><span className="note">{duration(item.duration_minutes)} on site</span></div>
                  <div className="coverage-list">{formats(item).map((yes, i) =>
                    <span key={i} className={"coverage " + (yes ? "included" : "omitted")} role="img"
                      aria-label={features[i] + (yes ? " included" : " not included")}>
                      {yes ? <Icon name="check" size={19}/> : <span className="dash"/>}
                      <span className="coverage-label">{features[i]}</span>
                    </span>)}</div>
                  <strong>{price(item)}</strong>{selection(item, true)}
                </li>)}
              </ul>
            </> : panel === "pricing" ? <>
              <h2 id="pbm-title">Size, travel <em>&amp; pricing</em></h2>
              <p>Prices are in Canadian dollars. Enter the property size in the next step to update your estimate. Choose Details on a service to see its size adjustments.</p>
              <p>Travel within about 30 km of our Hamilton service area is included. We review longer trips and confirm the property size before invoicing. You pay after the shoot.</p>
              <p>Returning clients can sign in at review with a phone number or email and password. New clients verify their email by code.</p>
            </> : <>
              <h2 id="pbm-title">{panel.name}</h2><div className="detail-art">{image(panel)}</div>
              <div className="pbm-detail-line"><strong>{price(panel)} CAD</strong><span>{duration(panel.duration_minutes)}</span>{selection(panel, false, true)}</div>
              <div className="pbm-samples">{details(panel)}</div>
            </>}
          </div>
        </>}
      </dialog>
    </section>
  );
}
