"use client";
/* eslint-disable @next/next/no-img-element -- Private photos must bypass the shared optimizer. */
import RoomSuggestions from "./RoomSuggestions";
import {useEffect, useRef, useState} from "react";
import {ArrowLeftRight, Check, CheckCircle2, Download, Images, LoaderCircle, RotateCcw, WandSparkles} from "lucide-react";
import {ROOM_DESCRIPTIONS, ROOM_TYPES, type Room, type RoomExample, type Style} from "../../lib/media/photo-studio/options";
import {CreditBalance, FurnishingStylePicker, type StudioBalance} from "./PhotoStudio";
import {saveRoomPhoto, stageAngle, type RoomPhoto, type RoomPlan, type RoomResult} from "../../lib/media/photo-studio/room-client";

type Props = {
  propertyId: string; bookingId: string; items: RoomPhoto[]; fixturePreview?: boolean;
  example?: RoomExample;
  preset?: {ids:string[];room:Room;style:Style};
  balance?: StudioBalance;
  onCopySaved?: (id: string) => void;
};
const control = "inline-flex w-full min-h-11 items-center justify-center gap-2 rounded-xl px-3 py-2.5 text-sm font-semibold disabled:cursor-not-allowed disabled:opacity-45 focus-visible:outline-offset-2";
const primary = control + " bg-realtor-primary text-white hover:bg-realtor-primary-dark";
const secondary = control + " border border-stone-300 bg-white text-stone-900 hover:bg-stone-50";
const select = "mt-1.5 block w-full min-h-11 rounded-lg border border-stone-300 bg-white px-3 py-2 text-base font-normal disabled:text-stone-700 disabled:opacity-100 sm:text-sm";
const small = "text-sm leading-5 text-stone-600";
const credits = (n: number) => n + (n === 1 ? " credit" : " credits");
const two = (n: number) => String(n).padStart(2, "0");

export default function StageRoom(props: Props) {
  const key = [props.propertyId, props.bookingId, ...props.items.map(item => item.id)].join("/");
  return props.items.length >= 3 ? <RoomSession key={key} {...props}/> : null;
}

function RoomSession({propertyId, bookingId, items, fixturePreview: sample, example, onCopySaved, balance, preset}: Props) {
  const root = sample ? "/listing-studio-sample/edit" : "/api/portal/photo-studio/" + propertyId;
  const [ids, setIds] = useState<string[]>(() => sample ? items.slice(0, 3).map(i => i.id) : preset?.ids ?? []);
  const [room, setRoom] = useState<Room>(sample && example ? example.room : preset?.room ?? "Living room");
  const [style, setStyle] = useState<Style>(sample && example ? example.style : preset?.style ?? "Warm modern");
  const [consent, setConsent] = useState(!!sample);
  const [plan, setPlan] = useState<RoomPlan>();
  const [results, setResults] = useState<Record<string, RoomResult>>({});
  const [failed, setFailed] = useState<string[]>([]);
  const [active, setActive] = useState("");
  const [busy, setBusy] = useState("");
  const [stopping, setStopping] = useState(false);
  const [message, setMessage] = useState("");
  const [split, setSplit] = useState(35);
  const [geometry, setGeometry] = useState<Record<string, number>>({});
  const live = useRef(true), stop = useRef(false), lock = useRef(false);
  const requests = useRef<AbortController | null>(null);
  const urls = useRef(new Set<string>());
  const panel = useRef<HTMLElement>(null);
  useEffect(() => {
    live.current = true;
    const owned = urls.current;
    return () => {
      live.current = false;
      stop.current = true;
      requests.current?.abort();
      owned.forEach(url => URL.revokeObjectURL(url));
      owned.clear();
    };
  }, []);
  const index = (id: string) => items.findIndex(photo => photo.id === id) + 1;
  const first = ids[0], anchor = results[first];
  const selected = active || first || items[0].id;
  const photo = items[index(selected) - 1];
  const current = results[selected];
  const isFirst = selected === first;
  const display = plan ? ids.map(id => items[index(id) - 1]) : items;
  const approved = ids.filter(id => results[id]?.approved);
  const unsaved = approved.filter(id => !results[id].saved);
  const pending = ids.slice(1).filter(id => !results[id] && !failed.includes(id));
  const done = Object.keys(results).length;
  const limit = Math.min(items.length, 5);
  const available = balance?.remaining;
  const insufficient = typeof available === "number" && available < (plan ? pending.length : Math.max(3, ids.length));
  const ready = ids.length >= 3 && consent && !insufficient && (!balance || balance.remaining !== undefined);
  const ratio = geometry[photo.url], editedRatio = current && geometry[current.url];
  const comparable = ratio > 0 && editedRatio > 0 && Math.abs(editedRatio / ratio - 1) <= 0.01;
  const error = ratio === -1 || editedRatio === -1 ? "Could not load both views." :
    ratio && editedRatio && !comparable ? "The framing changed. Leave this angle out of the gallery." : "";
  const saveRatio = (url: string, value: number) => setGeometry(prev => ({...prev, [url]: value || -1}));
  function show(id: string) {
    setActive(id);
    setSplit(35);
  }
  function scrollToReview() {
    if (panel.current && panel.current.getBoundingClientRect().top < 0)
      panel.current.scrollIntoView({block: "start"});
  }
  function toggle(id: string) {
    setConsent(!!sample);
    const next = ids.includes(id) ? ids.filter(x => x !== id) : [...ids, id];
    if (next.length <= 5) setIds(next);
  }
  function clear() {
    if (lock.current || (done && !window.confirm("Start a new room? Unsaved previews will be lost. Saved gallery copies will stay."))) return;
    urls.current.forEach(url => URL.revokeObjectURL(url));
    urls.current.clear();
    setResults({}); setFailed([]); setActive(""); setPlan(undefined);
    setConsent(!!sample); setMessage(""); setSplit(35); setStopping(false);
    scrollToReview();
  }
  function approve() {
    if (!current || !comparable || lock.current) return;
    setResults(prev => ({...prev, [selected]: {...current, approved: true}}));
    const next = ids.find(id => id !== selected && results[id] && !results[id].approved);
    if (next) { show(next); scrollToReview(); }
  }
  async function generate() {
    if (!ready || lock.current || (plan && (!anchor?.approved || !pending.length))) return;
    lock.current = true;
    stop.current = false;
    const controller = new AbortController();
    requests.current = controller;
    const batch = plan ?? {batchId: crypto.randomUUID(), ids, room, style, bookingId};
    const targets = plan ? pending : [first];
    setPlan(batch);
    setMessage("");
    setStopping(false);
    scrollToReview();
    let nextReview = "";
    try {
      for (const id of targets) {
        if (stop.current || !live.current) break;
        show(id);
        setBusy("Staging photo " + index(id) + " · " + (ids.indexOf(id) + 1) + " of " + ids.length);
        try {
          // Every target uses the exact same approved first JPEG, never another match.
          const response = await stageAngle(root, batch, id, controller.signal, anchor);
          if (!live.current) return;
          const url = URL.createObjectURL(response.file);
          urls.current.add(url);
          setResults(prev => ({...prev, [id]: {...response, url}}));
          if (!nextReview) nextReview = id;
        } catch (reason) {
          if (!live.current) return;
          setFailed(prev => [...prev, id]);
          const why = reason instanceof Error && !(reason instanceof TypeError) ? reason.message :
            "Connection lost. Credit use is unconfirmed. This photo will not run again automatically.";
          setMessage("Photo " + index(id) + " stopped. " + why);
          break;
        }
      }
    } finally {
      lock.current = false;
      requests.current = null;
      if (!sample) balance?.refresh();
      if (live.current) {
        show(nextReview || first);
        setBusy(""); setStopping(false);
      }
    }
  }
  async function save() {
    if (lock.current || !unsaved.length) return;
    lock.current = true;
    setMessage("");
    try {
      for (const id of unsaved) {
        if (!live.current) return;
        setBusy("Saving photo " + index(id));
        try {
          await saveRoomPhoto(root, bookingId, id, results[id]);
          if (!live.current) return;
          setResults(prev => ({...prev, [id]: {...prev[id], saved: true}}));
          onCopySaved?.(id);
        } catch (reason) {
          const why = reason instanceof Error && !(reason instanceof TypeError) ? reason.message : "The save could not be confirmed.";
          setMessage(prev => prev + " Photo " + index(id) + " · " + why);
        }
      }
    } finally {
      lock.current = false;
      if (live.current) setBusy("");
    }
  }
  const matching = !!anchor?.approved && pending.length > 0;
  const phase = !plan ? "Choose your angles" : !anchor?.approved ? "Review the reference" :
    matching && done === 1 ? "Match the room" : "Review your angles";

  return <section ref={panel} aria-label="Stage a Room" className="grid scroll-mt-6 items-start gap-6 text-realtor-text lg:grid-cols-[minmax(0,1fr)_320px] lg:gap-8">
    <div className="min-w-0 space-y-4">
      <div className="relative isolate overflow-hidden rounded-xl bg-stone-100">
        <img src={photo.url} alt={"Original photo " + index(selected)}
          className="block aspect-[3/2] w-full object-contain"
          onLoad={e => saveRatio(photo.url, e.currentTarget.naturalWidth / e.currentTarget.naturalHeight)}
          onError={() => saveRatio(photo.url, -1)}/>
        {current && <img src={current.url} alt={"Virtually staged photo " + index(selected)}
          className="absolute inset-0 h-full w-full object-contain" style={{clipPath: "inset(0 0 0 " + split + "%)"}}
          onLoad={e => saveRatio(current.url, e.currentTarget.naturalWidth / e.currentTarget.naturalHeight)}
          onError={() => saveRatio(current.url, -1)}/>}
        {(!current || split > 22) && <span className="absolute left-3 top-3 rounded-md bg-black/75 px-2.5 py-1.5 text-xs font-medium !text-white">
          {current ? "Original" : "Photo " + two(index(selected)) + (first ? " · Reference" : "")}
        </span>}
        {current && split < 75 && <span className="absolute right-3 top-3 rounded-md bg-black/75 px-2.5 py-1.5 text-xs font-medium !text-white">Staged</span>}
        {current && <>
          <div className="pointer-events-none absolute inset-y-0 w-0.5 bg-white shadow" style={{left: split + "%"}}>
            <span className="absolute top-1/2 flex h-9 w-9 -translate-x-1/2 -translate-y-1/2 items-center justify-center rounded-full bg-white text-stone-900 shadow-md"><ArrowLeftRight size={17}/></span>
          </div>
          <input type="range" min={0} max={100} value={split} aria-label="Compare original and staged photo" aria-valuetext={split + "% original"}
            onChange={e => setSplit(Number(e.target.value))} className="absolute inset-0 h-full w-full cursor-ew-resize opacity-0"/>
        </>}
        {busy && <div className="absolute inset-0 flex items-center justify-center gap-2 bg-black/55 text-sm font-semibold !text-white" role="status"><LoaderCircle className="animate-spin" size={20}/>{busy}</div>}
      </div>
      {current && <div className="flex flex-wrap items-center justify-between gap-2">
        <span className={small}>Photo {index(selected)} of {items.length}</span>
        <div className="inline-flex rounded-lg bg-stone-100 p-1">
          {([["Original",100],["Compare",50],["Staged",0]] as const).map(([name,position]) =>
            <button key={name} type="button" onClick={() => setSplit(position)}
              aria-pressed={position === 50 ? split > 0 && split < 100 : position === split}
              className="min-h-9 rounded-md px-2 text-xs font-medium aria-pressed:bg-white aria-pressed:shadow-sm sm:px-3 sm:text-sm">{name}</button>)}
        </div>
      </div>}
      <div className="flex items-center justify-between gap-2 text-sm">
        <p className="font-semibold">{plan ? "Room photos" : limit === 3 ? "Select 3 angles" : "Select 3–" + limit + " angles"}</p>
        <p className="text-stone-600" aria-live="polite">{plan ? approved.length + " of " + ids.length + " approved" : ids.length + " of " + limit + " selected"}</p>
      </div>
      {!plan&&!sample&&<RoomSuggestions items={items} anchor={ids[0]} choose={next=>{setIds(next);setConsent(false);show(next[0]);}}/>}
      <div className="grid max-h-72 grid-cols-5 gap-1.5 overflow-y-auto p-1 sm:gap-3" aria-label="Room photos">
        {display.map(({id, url}) => {
          const chosen = plan ? selected === id : ids.includes(id);
          const checked = plan ? results[id]?.approved : chosen;
          const flag = failed.includes(id) ? "Stopped" : results[id]?.saved ? "Saved" : id === first ? "First" :
            results[id]?.approved ? "Approved" : results[id] ? "Review" : plan ? "Waiting" : two(index(id));
          return <button type="button" key={id} aria-pressed={chosen} disabled={!!busy || (plan ? !results[id] : !chosen && ids.length === 5)}
            aria-label={(plan ? "Review photo " : "Select photo ") + index(id)}
            onClick={() => { if (plan) { show(id); scrollToReview(); } else toggle(id); }}
            className="group min-w-0 disabled:opacity-60">
            <span className={"relative block overflow-hidden rounded-lg ring-offset-2 " + (chosen ? "ring-2 ring-realtor-primary" : "ring-1 ring-stone-200")}>
              <img src={results[id]?.url || url} alt="" loading="lazy" className="aspect-[5/4] min-h-11 w-full object-cover sm:aspect-[3/2]"/>
              {checked && <span className="absolute right-1 top-1 flex h-5 w-5 items-center justify-center rounded-full bg-realtor-primary text-white"><Check size={13} strokeWidth={3}/></span>}
            </span>
            <span className="mt-2 block truncate text-[11px] font-medium sm:text-xs">{flag}</span>
          </button>;
        })}
      </div>
    </div>
    <div className="min-w-0 space-y-4">
      <div className="space-y-1.5">
        <p className="text-xs font-semibold uppercase tracking-[0.14em] text-[#a63821]">{plan ? room + " · " + style : "Stage a Room"}</p>
        <h2 className="font-serif text-[28px] leading-tight tracking-tight">{phase}</h2>
        <p className={small}>{!plan ? "Choose photos of the same space. Start with the widest view to set the layout." :
          !anchor?.approved ? "Compare the two views. Check walls, windows, doors, finishes and visible defects before you approve." :
          matching && done === 1 ? "Each angle will use this approved photo as its furnishing reference. Keep this page open while staging." :
          "Check each edit against its original and the first view. Leave out any angle with changes to the room or furniture placement."}</p>
      </div>

      {!busy && (!plan || pending.length > 0) && <>
        <CreditBalance balance={balance}/>
        {insufficient && <p className="text-sm leading-5 text-amber-900">{plan ?
          "There aren’t enough credits to finish the remaining angles. You can still save your approved photos." :
          available === 0 ? "You’re out of photo credits. Your original photos and saved copies are still available." :
          available < 3 ? "Stage a Room needs at least 3 credits. Open a gallery photo and choose Edit with AI to edit one photo." :
          "Select up to " + available + " angles with your remaining credits."}</p>}
      </>}
      {!plan && <>
        <div className="space-y-1.5">
          <label className="block text-sm font-medium">Room type
            <select className={select} value={room} disabled={sample && !example} onChange={e => {
              const next = e.target.value as Room;
              if (sample && example) example.choose(next);
              else { setRoom(next); setConsent(false); }
            }}>
              {ROOM_TYPES.map(name => <option key={name}>{name}</option>)}
            </select>
          </label>
          <p aria-live="polite" className={small}>{ROOM_DESCRIPTIONS[room]}</p>
        </div>
        {(!sample || example) && <FurnishingStylePicker className={select} value={style} choose={next => {
          if (sample && example) example.chooseStyle(next);
          else { setStyle(next); setConsent(false); }
        }}/>}
        <label className="block text-sm font-medium">Reference photo
          <select className={select} disabled={!first} value={first || ""} onChange={e => {
            const id = e.target.value;
            setIds([id, ...ids.filter(v => v !== id)]);
            setConsent(!!sample);
          }}>
            {!first && <option value="">Select your photos first</option>}
            {ids.map(id => <option key={id} value={id}>Photo {two(index(id))}</option>)}
          </select>
        </label>
        <div className="space-y-2 rounded-xl bg-stone-100 p-4">
          <div className="flex items-center justify-between text-sm font-semibold">
            <span>{ids.length} {ids.length === 1 ? "photo" : "photos"}</span><span>{credits(ids.length)} total</span>
          </div>
          <p className={small}>{sample ? "Sample only. " : ""}One credit per attempt. The remaining angles wait for your approval.</p>
        </div>
        {!sample && <label className="flex gap-2 text-sm leading-5">
          <input type="checkbox" checked={consent} className="mt-1 h-4 w-4 shrink-0" onChange={e => setConsent(e.target.checked)}/>
          These photos show the same space. I have permission to send them to the AI editor. Failed renders can use a credit.
        </label>}
        <button type="button" className={primary} disabled={!ready} onClick={generate}><WandSparkles size={17}/>Stage first angle · 1 credit</button>
      </>}
      {message && <p className="rounded-xl bg-amber-50 p-3 text-sm text-amber-950" role="alert">{message}</p>}
      {error && <p className="text-sm text-red-800" role="alert">{error}</p>}
      {busy && <div className="space-y-3">
        <p className={small}>{busy}</p>
        {busy.startsWith("Staging") && !isFirst && pending.length > 1 && <button type="button" className={secondary} disabled={stopping}
          onClick={() => { stop.current = true; setStopping(true); }}>{stopping ? "Stopping after this photo" : "Stop after this photo"}</button>}
      </div>}
      {plan && !busy && <>
        {!isFirst && anchor && <div className="space-y-2">
          <p className="flex items-center gap-1.5 text-sm font-semibold"><CheckCircle2 size={16}/>Approved reference · Photo {index(first)}</p>
          <img className="max-h-56 w-full rounded-lg bg-stone-100 object-contain" src={anchor.url} alt="Approved furnishing reference"/>
        </div>}
        {current && !current.approved && <>
          <p className={small}>{isFirst ? "Approve only if the room is accurate and you want this layout in every angle." :
            "Approve only if the furniture and its placement match and permanent features are unchanged."}</p>
          <button type="button" disabled={!comparable} onClick={approve} className={primary}>
            <Check size={17}/>{isFirst ? "Approve reference" : "Approve photo " + index(selected)}
          </button>
        </>}
        {current?.approved && <div className="flex flex-wrap items-center justify-between gap-2 text-sm">
          <span className="flex items-center gap-1.5 font-semibold text-emerald-800"><CheckCircle2 size={17}/>{current.saved ? "Saved" : isFirst ? "Reference approved" : "Approved"}</span>
          {!isFirst && !current.saved && <button type="button" className="min-h-10 underline" onClick={() => {
            setResults(prev => ({...prev, [selected]: {...current, approved: false}}));
          }}>Undo approval</button>}
          {comparable && <a href={current.url} download={"virtually-staged-" + two(index(selected)) + ".jpg"} className="inline-flex min-h-10 items-center gap-1.5 underline"><Download size={15}/>Download JPEG</a>}
        </div>}
        {matching && <button type="button" disabled={!comparable || !ready} className={done === 1 ? primary : secondary} onClick={generate}>
          <Images size={16}/>{done === 1 && !failed.length ? "Stage remaining angles" : "Continue with " + pending.length + " untried"} · {credits(pending.length)}
        </button>}
        {anchor?.approved && <div className="space-y-2 border-t border-stone-200 pt-4">
          {unsaved.length > 0 ? <button type="button" className={matching || !current?.approved ? secondary : primary} onClick={save}>
            Save {unsaved.length} approved {unsaved.length === 1 ? "photo" : "photos"} to gallery
          </button> : <p role="status" className="font-medium text-emerald-800">{approved.length} saved to the gallery</p>}
          <p className="text-xs leading-5 text-stone-600">Save within 30 minutes of each render. Originals and download packages stay unchanged.</p>
        </div>}
        <button type="button" onClick={clear} className="inline-flex min-h-10 items-center gap-2 text-sm text-stone-700 underline"><RotateCcw size={14}/>Start over</button>
      </>}
      {sample && <p className="text-xs leading-5 text-stone-600">This free demo uses {items.length} pre-rendered views in the {style} style. No credits are spent.</p>}
    </div>
  </section>;
}
