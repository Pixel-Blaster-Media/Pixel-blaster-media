"use client";

import { type CSSProperties, useRef, useState } from "react";
import { Icon } from "./Icon";

const home = "https://pixelblastermedia.com/";
const links = ["Portfolio", "Projects", "Services", "Contact"];

export default function Masthead({ compact, account }: {
  compact: boolean;
  account: "admin" | "realtor" | "guest";
}) {
  const [light, setLight] = useState(15);
  const menu = useRef<HTMLDialogElement>(null);
  const login = account === "admin" ? "/admin/today" :
    account === "realtor" ? "/portal" : "/auth/sign-in?audience=realtor&next=%2Fportal";
  const label = account === "admin" ? "Studio" : account === "realtor" ? "My listings" : "Log in";
  const destinations = links.map(name => <a key={name} href={home + "#" + (name === "Portfolio" ? "work" : name.toLowerCase())}>{name}</a>);
  return (
    <div className="pbm-art pbm-mast" style={{ "--dusk": light / 100 } as CSSProperties}>
      <div className={compact ? "compact" : "hero"}>
        {!compact && <div className="scene">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src="/book/editorial/day-small.webp" alt="" fetchPriority="high" />
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src="/book/editorial/dusk-small.webp" className="dusk" fetchPriority="low" alt="" />
        </div>}
        <header className={compact ? "top" : "top over"}>
          <div className="wrap bar">
            <button className="hamb icon" type="button" aria-label="Menu" onClick={() => menu.current?.showModal()}>
              <Icon name="menu" size={20} />
            </button>
            <nav aria-label="Photography">{destinations.slice(0, 3)}</nav>
            <a className="mark" href={home} aria-label="Pixel Blaster Media">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src="/book/editorial/pb.png" alt="" />
            </a>
            <nav aria-label="Booking">
              <a className="contact" href={home + "#contact"}>Contact</a>
              <a className="book-link current" href={compact ? "/book" : "#packages"}>Book</a>
              <a className="account" href={login}><Icon name="person" size={22}/><span>{label}</span></a>
            </nav>
          </div>
        </header>
        {!compact && <div className="wrap hero-copy">
          <div><p className="eyebrow">Pixel Blaster Media</p><h1>Book a <em>shoot</em></h1></div>
          <div className="dimmer" role="group" aria-label="Day to dusk">
            <button className="icon" type="button" aria-label="Daylight" aria-pressed={light < 50} onClick={() => setLight(0)}><Icon name="sun" size={20}/></button>
            <div className="meter"><input type="range" min="0" max="100" value={light} aria-label="Day to dusk"
              onChange={e => setLight(Number(e.currentTarget.value))} /></div>
            <button className="icon" type="button" aria-label="Dusk" aria-pressed={light >= 50} onClick={() => setLight(100)}><Icon name="moon" size={20}/></button>
          </div>
        </div>}
      </div>
      <dialog ref={menu} className="pbm-panel" aria-label="Main menu">
        <div className="pane-bar"><span className="micro">Pixel Blaster Media</span>
          <button type="button" className="icon" aria-label="Close menu" onClick={() => menu.current?.close()}><Icon name="x" /></button>
        </div>
        <nav className="pbm-links">{destinations}<a href={login}>{label}</a></nav>
      </dialog>
    </div>
  );
}
