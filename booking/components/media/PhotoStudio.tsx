"use client";
/* eslint-disable @next/next/no-img-element -- Private photos must bypass the shared optimizer. */

import {useEffect, useRef, useState} from "react";
import {PHOTO_STUDIO_STYLES as styles, ROOM_DESCRIPTIONS, ROOM_TYPES, STYLE_DETAILS, type Room, type RoomExample, type Style} from "../../lib/media/photo-studio/options";
import {IGUIDE_IMAGE_MODEL, IGUIDE_IMAGE_PROVIDER} from "../../lib/media/photo-studio/iguide-model";
import {ArrowLeftRight, Check, Download, GalleryHorizontalEnd, LoaderCircle, RotateCcw, WandSparkles} from "lucide-react";

const MAX_JPEG = 3_000_000;
type Mode = "declutter" | "stage" | "twilight" | "custom";
type Original =
  | {kind: "gallery"; imageId: string; url: string}
  | {kind: "upload"; file: File; url: string};
type Result = {file: Blob; url: string; receipt?: string; saveUntil?: number; label: "virtually staged" | "AI edited" | "digitally altered twilight"};
type Gallery = {id: string; url: string}[];
export type StudioBalance = {remaining: number | null | undefined; refresh(): void};
type StudioProps = {iguideUrl?:string; preset?:{room:Room;style:Style}; propertyId: string; bookingId?: string | null; fixturePreview?: boolean; example?: RoomExample; initialGalleryImageId?: string; presetsOnly?: boolean; matchAngles?: boolean; onCopySaved?:()=>void; balance?:StudioBalance};
const imageIdPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const fixtureGallery = [{id: "67c32a06-8037-4936-ab6f-e5a6f6ef930b", url:"/listing-studio-sample/original.jpg"}];
const button = "min-h-11 rounded-xl border border-realtor-primary/20 px-4 py-2 text-sm font-medium text-realtor-text disabled:opacity-50";

function toBase64(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error("Could not read the JPEG."));
    reader.onload = () => {
      const value = typeof reader.result === "string" ? reader.result.split(",")[1] : null;
      if (value) resolve(value);
      else reject(new Error("Could not read the JPEG."));
    };
    reader.readAsDataURL(blob);
  });
}

function MatchedAngleReview({originalUrl, matchedUrl, busy}: {originalUrl: string; matchedUrl: string; busy: boolean}) {
  const [opacity, setOpacity] = useState(50);
  const [originalRatio, setOriginalRatio] = useState<number | null>(null);
  const [matchedRatio, setMatchedRatio] = useState<number | null>(null);
  const [failed, setFailed] = useState(false);
  const [geometryReviewed, setGeometryReviewed] = useState(false);
  const [furnitureReviewed, setFurnitureReviewed] = useState(false);
  const loaded = originalRatio !== null && matchedRatio !== null;
  const framingChanged = loaded && Math.abs(matchedRatio / originalRatio - 1) > 0.01;
  const comparable = loaded && !framingChanged && !failed;
  const canDownload = comparable && geometryReviewed && furnitureReviewed && !busy;
  return <section aria-label="Review window and door alignment" className="space-y-3 rounded-xl border border-realtor-primary/20 p-3">
    <p className="text-sm font-medium">Check doors, windows, floor lines and framing</p>
    <p className="text-sm text-realtor-muted">Line up the original and the matched edit here. In the middle of the slider, doubled edges show where something may have moved. If a permanent feature moved or changed, do not download this edit.</p>
    <div className="relative h-64 overflow-hidden rounded-lg bg-black sm:h-80">
      <img src={originalUrl} alt="Original angle for alignment" className="absolute inset-0 h-full w-full object-contain"
        onLoad={e => {const {naturalWidth, naturalHeight} = e.currentTarget; setOriginalRatio(naturalWidth > 0 && naturalHeight > 0 ? naturalWidth / naturalHeight : null);}}
        onError={() => {setFailed(true); setGeometryReviewed(false);}}/>
      <img src={matchedUrl} alt="Matched angle overlay" className="absolute inset-0 h-full w-full object-contain"
        style={{opacity: opacity / 100}}
        onLoad={e => {const {naturalWidth, naturalHeight} = e.currentTarget; setMatchedRatio(naturalWidth > 0 && naturalHeight > 0 ? naturalWidth / naturalHeight : null);}}
        onError={() => {setFailed(true); setGeometryReviewed(false);}}/>
    </div>
    <label className="block text-sm">Original to matched edit
      <input className="block w-full" aria-label="Original to matched edit" type="range" min={0} max={100} step={5}
        value={opacity} onChange={e => setOpacity(Number(e.target.value))} disabled={busy || !comparable}/>
    </label>
    {failed ? <p role="status">Both images must load before this edit can be downloaded.</p>
      : framingChanged ? <p role="status">This edit changed the image proportions. Download is blocked.</p> : null}
    <label className="flex gap-2 text-sm"><input type="checkbox" aria-label="Confirm fixed room features" checked={geometryReviewed} disabled={busy || !comparable}
      onChange={e => setGeometryReviewed(e.target.checked)}/>
      I checked the overlay against the original. The permanent features, framing, and visible condition are unchanged.</label>
    <label className="flex gap-2 text-sm"><input type="checkbox" aria-label="Review both staged angles" checked={furnitureReviewed} disabled={busy || !comparable}
      onChange={e => setFurnitureReviewed(e.target.checked)}/>
      I compared both staged views. The furniture stays in the same physical positions.</label>
    {canDownload ? <a className={button + " inline-flex"} href={matchedUrl} download="matched-angle-virtually-staged.jpg">Download matched JPEG</a>
      : <button type="button" className={button} disabled>Download matched JPEG</button>}
  </section>;
}

export function CreditBalance({balance, trial = false}: {balance?: StudioBalance; trial?: boolean}) {
  if (!balance) return null;
  const {remaining} = balance;
  return <div className="flex items-center justify-between gap-2 text-sm">
    <span role="status">{trial ? (remaining == null ? "Refresh to check attempts" : remaining + (remaining === 1 ? " trial attempt left" : " trial attempts left")) :
      remaining === undefined ? "Checking available credits…" :
      remaining === null ? "Balance unavailable. Refresh to check your credits." :
      remaining + (remaining === 1 ? " photo credit available" : " photo credits available")}</span>
    <button type="button" className="min-h-11 shrink-0 underline" disabled={remaining === undefined}
      onClick={balance.refresh}>{trial ? "Refresh" : "Refresh balance"}</button>
  </div>;
}

export function FurnishingStylePicker({value, choose, className}: {
  value: Style; choose: (next: Style) => void; className: string;
}) {
  const {colours, description} = STYLE_DETAILS[value];
  return <div className="space-y-1.5">
    <label className="block space-y-1.5 text-sm font-medium">
      <span>Furnishing style</span>
      <select className={className} value={value} onChange={e => choose(e.target.value as Style)}>
        {styles.map(name => <option key={name}>{name}</option>)}
      </select>
    </label>
    <p aria-live="polite" className="flex items-start gap-2 text-sm leading-5 text-realtor-muted">
      <span aria-hidden="true" className="mt-0.5 flex shrink-0 gap-0.5">
        {colours.map(colour => <span key={colour} style={{backgroundColor: colour}} className="h-4 w-4 rounded-full border border-black/10"/>)}
      </span>
      {description}
    </p>
  </div>;
}

export default function PhotoStudio(props: StudioProps) {
  return <Studio key={props.propertyId + ":" + (props.bookingId ?? "") + ":" + (props.initialGalleryImageId ?? "")} {...props}/>;
}
function Studio({propertyId, bookingId, iguideUrl, fixturePreview, example, initialGalleryImageId, presetsOnly = false, matchAngles = false, onCopySaved, balance, preset}: StudioProps) {
  const noCredit = !!balance && (balance.remaining === 0 || balance.remaining === undefined || (!!iguideUrl && balance.remaining === null));
  const selected = initialGalleryImageId && imageIdPattern.test(initialGalleryImageId)
    ? fixturePreview
      ? example ? {id:initialGalleryImageId, url:example.originalUrl} : fixtureGallery.find(i => i.id === initialGalleryImageId)
      : bookingId && imageIdPattern.test(bookingId)
        ? {id: initialGalleryImageId, url: iguideUrl ?? `/api/photo-finals/${bookingId}?image=${initialGalleryImageId}`}
        : null
    : null;
  const [gallery, setGallery] = useState<Gallery>(fixturePreview ? fixtureGallery : []);
  const [checking, setChecking] = useState(!initialGalleryImageId && !fixturePreview && Boolean(bookingId));
  const [original, setOriginal] = useState<Original | null>(() => selected ? {kind: "gallery", imageId: selected.id, url: selected.url} : null);
  const [result, setResult] = useState<Result | null>(null);
  const [angleOpen, setAngleOpen] = useState(false);
  const [angle, setAngle] = useState<Original | null>(null);
  const [matched, setMatched] = useState<{url: string} | null>(null);
  const [angleConfirmed, setAngleConfirmed] = useState(false);
  const [roomLayout, setRoomLayout] = useState("");
  const [mode, setMode] = useState<Mode>(presetsOnly ? "stage" : "declutter");
  const [room, setRoom] = useState<Room>(fixturePreview && example ? example.room : preset?.room ?? "Living room");
  const [style, setStyle] = useState<Style>(fixturePreview && example ? example.style : preset?.style ?? styles[0]);
  const [instruction, setInstruction] = useState("");
  const [confirmed, setConfirmed] = useState(Boolean(presetsOnly && fixturePreview));
  const [reviewedUrl, setReviewedUrl] = useState<string | null>(null);
  const reviewed = Boolean(result && reviewedUrl === result.url);
  const canMatch = !presetsOnly && !fixturePreview && matchAngles && reviewed && result?.label === "virtually staged";
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [demoCredits, setDemoCredits] = useState(0);
  const [savedResult, setSavedResult] = useState<string|null>(null);
  const [sourceRatio, setSourceRatio] = useState(0);
  const [editRatio, setEditRatio] = useState(0);
  const [split, setSplit] = useState(42);
  const [expired, setExpired] = useState(false);
  const geometryOk = sourceRatio > 0 && editRatio > 0 && Math.abs(editRatio / sourceRatio - 1) <= 0.01;
  useEffect(() => {
    if (!result?.saveUntil) return;
    const timer = setTimeout(() => setExpired(true), Math.max(0, result.saveUntil - Date.now()));
    return () => clearTimeout(timer);
  }, [result]);
  const canRefine = !presetsOnly && result && mode !== "twilight" && result.label !== "digitally altered twilight";
  const current = useRef<AbortController | null>(null);
  const editorUrl = iguideUrl && presetsOnly && bookingId
    ? "/api/bookings/" + bookingId + "/iguide-staging"
    : fixturePreview ? "/listing-studio-sample/edit" : "/api/portal/photo-studio/" + propertyId;

  useEffect(() => {
    if (!bookingId || fixturePreview || initialGalleryImageId) return;
    const c = new AbortController();
    const path = "/api/photo-finals/" + bookingId;
    void (async () => {
      try {
        const response = await fetch(path, {cache: "no-store", signal: c.signal});
        if (!response.ok) return;
        const value = await response.json();
        const entries: unknown = value?.gallery?.items;
        if (!c.signal.aborted && Array.isArray(entries)) setGallery(entries.flatMap((i: unknown) => {
          const entry = i as {id?: unknown; url?: unknown} | null;
          if (typeof entry?.id !== "string" || !/^[a-f0-9-]{36}$/.test(entry.id)
              || entry.url !== path + "?image=" + entry.id) return [];
          return [{id: entry.id, url: entry.url}];
        }));
      } catch {
        // Fallback upload remains available if the approved gallery is disabled.
      } finally {
        if (!c.signal.aborted) setChecking(false);
      }
    })();
    return () => c.abort();
  }, [bookingId, fixturePreview, initialGalleryImageId]);

  useEffect(() => {
    if (original?.kind === "upload") return () => URL.revokeObjectURL(original.url);
  }, [original]);
  useEffect(() => {
    if (result) return () => URL.revokeObjectURL(result.url);
  }, [result]);
  useEffect(() => {
    if (angle?.kind === "upload") return () => URL.revokeObjectURL(angle.url);
  }, [angle]);
  useEffect(() => {
    if (matched) return () => URL.revokeObjectURL(matched.url);
  }, [matched]);
  useEffect(() => () => current.current?.abort(), []);

  function resetAngle() {
    setAngleOpen(false); setAngle(null); setMatched(null); setRoomLayout(""); setAngleConfirmed(false);
  }

  function chooseAngle(value: Original | null) {
    setAngle(value); setMatched(null); setAngleConfirmed(false);
  }
  async function renderAngle() {
    if (!canMatch || !angle || !angleConfirmed || !result || roomLayout.trim().length < 5 || current.current) return;
    const controller = new AbortController();
    current.current = controller;
    setBusy(true); setMatched(null);
    setMessage("Matching the furniture in the new view. Your originals won’t change.");
    try {
      if (result.file.size + (angle.kind === "upload" ? angle.file.size : 0) > MAX_JPEG) {
        throw new Error("The two JPEGs need to be under 3 MB combined. Choose a smaller copy of the new angle.");
      }
      const source = angle.kind === "gallery" ? {bookingId, imageId:angle.imageId} : {jpeg:await toBase64(angle.file)};
      const response = await fetch("/api/portal/photo-studio/" + propertyId, {
        method: "POST", headers: {"Content-Type":"application/json"},
        body: JSON.stringify({source, mode:"stage", style, instruction:"", confirmed:true, referenceJpeg:await toBase64(result.file), roomLayout:roomLayout.trim()}),
        cache:"no-store", signal:controller.signal,
      });
      if (!response.ok) {
        const error = await response.json().catch(() => null);
        throw new Error(typeof error?.error === "string" ? error.error : "The match could not be loaded.");
      }
      const file = await response.blob();
      if (file.type !== "image/jpeg" || !file.size || file.size > MAX_JPEG || response.headers.get("X-Photo-Disclosure") !== "virtually staged") {
        throw new Error("The matching preview could not be confirmed.");
      }
      if (!controller.signal.aborted) {
        setMatched({url:URL.createObjectURL(file)});
        setMessage("Matched preview ready. 1 pilot credit used. Check room alignment and furniture before downloading.");
      }
    } catch (error) {
      if (!controller.signal.aborted) setMessage(error instanceof Error ? error.message : "The match could not be loaded.");
    } finally {
      if (current.current === controller) current.current = null;
      if (!controller.signal.aborted) setBusy(false);
    }
  }


  function select(value: Original | null) {
    resetAngle(); setOriginal(value); setResult(null); setReviewedUrl(null); setConfirmed(false); setMessage("");
  }
  async function render(followUp: boolean) {
    if (presetsOnly && (original?.kind !== "gallery" || instruction || (mode !== "declutter" && mode !== "stage"))) return;
    if (presetsOnly && (sourceRatio <= 0 || result || noCredit)) return;
    if (current.current || !original || !confirmed || (mode === "custom" && !instruction.trim()) || (followUp && (!instruction.trim() || !canRefine))) return;
    const controller = new AbortController();
    resetAngle(); current.current = controller; setBusy(true); setReviewedUrl(null);
    setMessage(fixturePreview ? "Opening the sample…" : "Preparing a private preview. Your delivered gallery won’t change.");
    try {
      if (fixturePreview && !presetsOnly) {
        if (mode === "twilight") { setMessage("Twilight needs a real exterior photo and isn’t generated in this demo."); return; }
        const response = await fetch("/listing-studio-sample/" + (mode === "declutter" ? "decluttered" : "staged") + ".jpg", {signal:controller.signal});
        if (!response.ok) throw new Error("Sample image could not be loaded.");
        const file = await response.blob();
        if (!controller.signal.aborted) {
          setResult({file, label: mode === "declutter" ? "AI edited" : "virtually staged", url: URL.createObjectURL(file)});
          setInstruction("");
          setDemoCredits(n => n + 1);
          setMessage("Sample preview ready. This illustration is pre-made, not generated from the prompt.");
        }
        return;
      }
      const source = followUp && result
        ? {jpeg: await toBase64(result.file)}
        : original.kind === "gallery"
          ? {bookingId, imageId: original.imageId}
          : {jpeg: await toBase64(original.file)};
      const response = await fetch(editorUrl, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          ...(presetsOnly && {"X-Listing-Studio-Request": crypto.randomUUID()}),
          ...(presetsOnly && iguideUrl && {"X-Listing-Studio-Consent": IGUIDE_IMAGE_MODEL}),
        },
        body: JSON.stringify({
          source, mode, style: mode === "stage" ? style : null,
          ...(presetsOnly && mode === "stage" ? {room} : {}),
          instruction, confirmed,
        }),
        cache: "no-store", redirect: "error", signal: controller.signal,
      });
      if (!response.ok) {
        const error = await response.json().catch(() => null);
        throw new Error(typeof error?.error === "string" ? error.error : "The preview could not be loaded.");
      }
      const file = await response.blob();
      const label = response.headers.get("X-Photo-Disclosure");
      if (file.type !== "image/jpeg" || !file.size || file.size > MAX_JPEG || (label !== "virtually staged" && label !== "AI edited" && label !== "digitally altered twilight")) {
        throw new Error("The preview could not be confirmed.");
      }
      if (presetsOnly && label !== (mode === "stage" ? "virtually staged" : "AI edited")) {
        throw new Error("The preview label did not match the requested edit.");
      }
      if (!controller.signal.aborted) {
        const receipt = presetsOnly && !iguideUrl ? response.headers.get("X-Listing-Studio-Receipt") ?? undefined : undefined;
        setEditRatio(0); setExpired(false); setSplit(42);
        setResult({file, label, receipt, saveUntil:receipt ? Date.now()+600000 : undefined, url: URL.createObjectURL(file)});
        setMessage(fixturePreview ? "Sample ready. No credit used." : iguideUrl ? "Preview ready. One trial attempt used. Compare it with the original before downloading." : "Preview ready. 1 credit used. Check it against the original before downloading.");
        setInstruction("");
      }
    } catch (error) {
      if (!controller.signal.aborted) setMessage(error instanceof Error ? error.message : "The preview could not be loaded.");
    } finally {
      if (current.current === controller) current.current = null;
      if (presetsOnly && !fixturePreview) balance?.refresh();
      if (!controller.signal.aborted) {
        setBusy(false);
        if (presetsOnly) setConfirmed(Boolean(fixturePreview));
      }
    }
  }

  async function addToGallery(){
    if(current.current||busy||expired||!geometryOk||savedResult===result?.url||!reviewed||!presetsOnly||!bookingId||!result?.receipt||
       original?.kind!=="gallery"||(result.label!=="virtually staged"&&result.label!=="AI edited"))return;
    const receipt=result.receipt,previewUrl=result.url;
    const c=new AbortController();current.current=c;setBusy(true);setMessage("");
    const query=new URLSearchParams({bookingId,sourceId:original.imageId,mode:result.label==="virtually staged"?"stage":"declutter"});
    try{
      const response=await fetch(editorUrl+"/copies?"+query,{
        method:"POST",cache:"no-store",signal:c.signal,body:result.file,
        headers:{"Content-Type":"image/jpeg","X-Listing-Studio-Receipt":receipt,"X-Listing-Studio-Reviewed":"yes"},
      });
      const saved=await response.json().catch(()=>null);
      if(!response.ok||saved?.label!==result.label)throw new Error(typeof saved?.error==="string"?saved.error:"The save couldn’t be confirmed. Try again.");
      if(!c.signal.aborted){
        setSavedResult(previewUrl);setMessage("Added to this private gallery. The original and download packages are unchanged.");
        onCopySaved?.();
      }
    }catch(error){if(!c.signal.aborted)setMessage(error instanceof Error?error.message:"Couldn’t save this copy. Try again.")}
    finally {if(current.current===c)current.current=null;if(!c.signal.aborted)setBusy(false)}
  }

  if (presetsOnly) {
    if (original?.kind !== "gallery" || !bookingId) return <p role="alert">Open an approved gallery photo to begin.</p>;
    const saved = result && savedResult === result.url;
    const disabled = busy || !geometryOk || !reviewed;
    const primary = "flex items-center justify-center gap-2 w-full min-h-12 rounded-lg bg-realtor-primary text-white font-medium px-3 py-3 disabled:opacity-45 hover:enabled:bg-realtor-primary-dark";
    const action = "flex items-center justify-center gap-2 w-full min-h-11 rounded-lg border border-realtor-primary/30 px-3 py-2 text-sm font-medium text-realtor-text disabled:opacity-50";
    const picker = "block w-full min-h-11 rounded-lg border border-realtor-primary/20 px-3 bg-white text-base text-realtor-text";
    const badge = "pointer-events-none absolute top-3 rounded bg-black/75 px-2.5 py-1.5 text-xs font-medium !text-white";
    const ratio = (i: HTMLImageElement) => i.naturalWidth && i.naturalHeight ? i.naturalWidth / i.naturalHeight : -1;
    const failure = sourceRatio < 0 || editRatio < 0;
    const modeLabel = mode === "stage" ? "Virtually staged" : "Decluttered";
    return <section aria-label="AI photo editor" aria-busy={busy} data-private-result={iguideUrl && result ? "true" : undefined}
      className="grid min-w-0 items-start gap-5 text-realtor-text lg:grid-cols-[minmax(0,1fr)_310px] lg:gap-7">
      <div className="min-w-0 space-y-3">
        <div className="relative flex min-h-48 items-center justify-center overflow-hidden rounded-xl bg-[#211f1d]">
          <img src={original.url} alt="Original property photo" draggable={false}
            className="block max-h-[65dvh] w-full object-contain"
            onLoad={e=>setSourceRatio(ratio(e.currentTarget))}
            onError={()=>{setSourceRatio(-1);setReviewedUrl(null);}}/>
          {result && <img key={result.url} src={result.url} alt="AI-edited property photo preview" draggable={false}
            className="absolute inset-0 h-full w-full object-contain"
            style={{clipPath:"inset(0 0 0 "+split+"%)"}}
            onLoad={e=>setEditRatio(ratio(e.currentTarget))}
            onError={()=>{setEditRatio(-1);setReviewedUrl(null);}}/>}
          {(!result || split > 12) && <span className={badge+" left-3"}>Original</span>}
          {result && split < 75 && <span className={badge+" right-3"}>{modeLabel}</span>}
          {result && geometryOk && <>
            <div aria-hidden="true" className="pointer-events-none absolute inset-y-0 w-0.5 bg-white shadow" style={{left:split+"%"}}>
              <span className="absolute left-1/2 top-1/2 grid h-10 w-10 -translate-x-1/2 -translate-y-1/2 place-items-center rounded-full bg-white text-stone-900 shadow-md">
                <ArrowLeftRight size={19}/>
              </span>
            </div>
            <input aria-label="Compare original and edit" aria-valuetext={split+"% original"} type="range" min={0} max={100} value={split}
              className="absolute inset-0 m-0 h-full w-full cursor-ew-resize touch-pan-y opacity-0 focus-visible:opacity-30"
              onChange={e=>setSplit(e.currentTarget.valueAsNumber)}/>
          </>}
        </div>
        {result && geometryOk && <div className="flex flex-wrap items-center justify-between gap-1 text-sm">
          {([["Original",100],["Compare",50],["Edited",0]] as const).map(([title,n])=>
            <button type="button" key={n} className="min-h-11 rounded-lg px-3 aria-pressed:bg-realtor-primary/10 aria-pressed:font-semibold"
              aria-pressed={n===50 ? split>0 && split<100 : split===n} onClick={()=>setSplit(n)}>{title}</button>)}
        </div>}
        {failure && <p role="alert">The comparison could not load. Reopen the photo before reviewing it.</p>}
        {sourceRatio>0 && editRatio>0 && !geometryOk && <p role="alert">The framing changed. This preview cannot be saved or downloaded.</p>}
      </div>
      <div className="min-w-0 space-y-4">
        <div>
          <h2 className="font-serif text-3xl leading-tight">{result ? "Review the edit" : "Edit this photo"}</h2>
          <p className="mt-2 text-sm leading-5 text-realtor-muted">{result
            ? "Drag the divider to check the room. Your original and MLS files stay unchanged."
            : "Keep the original and make a separate, labelled copy."}</p>
        </div>
        {!result ? <>
          <fieldset disabled={busy} className="space-y-4">
            <legend className="sr-only">Choose an edit</legend>
            {!fixturePreview && <div className="grid grid-cols-2 gap-1 rounded-lg bg-realtor-surface-muted p-1">
              {([["stage","Virtual Stage"],["declutter","Declutter"]] as const).map(([value,label])=>
                <button type="button" key={value} className="min-h-11 rounded-md text-sm font-medium aria-pressed:bg-white aria-pressed:shadow-sm"
                  aria-pressed={mode===value} onClick={()=>{setMode(value);setConfirmed(false);setMessage("");}}>{label}</button>)}
            </div>}
            {mode==="stage" ? <>
              <label className="block space-y-1.5 text-sm font-medium"><span>Room</span>
                <select className={picker} value={room} disabled={fixturePreview && !example} onChange={e=>{
                  const next=e.target.value as Room;
                  if(fixturePreview && example) example.choose(next);
                  else {setRoom(next);setConfirmed(false);}
                }}>
                  {ROOM_TYPES.map(name=><option key={name}>{name}</option>)}
                </select>
              </label>
              <p aria-live="polite" className="text-sm leading-5 text-realtor-muted">{ROOM_DESCRIPTIONS[room]}</p>
              {(!fixturePreview || example) && <FurnishingStylePicker className={picker} value={style} choose={next => {
                if (fixturePreview && example) example.chooseStyle(next);
                else {setStyle(next); setConfirmed(false);}
              }}/>}
            </> : <p className="text-sm">Remove movable clutter and personal items. Keep furniture, fixtures and signs of wear.</p>}
          </fieldset>
          {fixturePreview ? <p className="text-sm leading-5 text-realtor-muted">This {style} example is pre-rendered. You can compare, save and download it without using credits.</p> :
          <label className="flex items-start gap-2.5 text-sm leading-5">
            <input type="checkbox" className="mt-0.5 h-4 w-4 shrink-0 accent-realtor-primary" checked={confirmed}
              disabled={busy || sourceRatio<=0} onChange={e=>setConfirmed(e.target.checked)}/>
            {iguideUrl
              ? <>I have permission to send this photo directly to {IGUIDE_IMAGE_PROVIDER} using Pixel Blaster’s saved API key. OpenAI may use paid funds if eligible credits run out. Each render uses one trial attempt, even if it fails.</>
              : "I have permission to send this photo to OpenAI for editing. This attempt uses one credit, even if rendering fails."}
          </label>}
          <CreditBalance balance={balance} trial={!!iguideUrl}/>
          <button type="button" disabled={busy || !confirmed || sourceRatio<=0 || noCredit} className={primary} onClick={()=>void render(false)}>
            {busy ? <LoaderCircle size={18} className="animate-spin"/> : <WandSparkles size={18}/>}
            {busy ? "Preparing preview…" : fixturePreview ? "Show staged room" : iguideUrl ? "Generate preview · 1 attempt" : "Generate preview · 1 credit"}
          </button>
        </> : <>
          <p className="text-sm font-medium">{mode==="stage" ? room+" · "+style : "Declutter"} · {result.label}</p>
          <label className="flex items-start gap-2.5 text-sm leading-5">
            <input aria-label="I compared this edit with the original" type="checkbox" checked={reviewed} disabled={busy || !geometryOk}
              className="mt-0.5 h-4 w-4 shrink-0 accent-realtor-primary" onChange={e=>setReviewedUrl(e.target.checked ? result.url : null)}/>
            I checked the walls, windows, views, doorways and visible condition against the original. The edit is accurate.
          </label>
          <div className="space-y-2">
            {result.receipt && <button className={primary} disabled={disabled || !!saved || expired} type="button" onClick={()=>void addToGallery()}>
              {saved ? <Check size={18}/> : <GalleryHorizontalEnd size={18}/>}
              {saved ? "Added to gallery" : busy ? "Saving…" : expired ? "Save expired" : "Add to gallery"}
            </button>}
            {disabled ? <button className={action} type="button" disabled><Download size={16}/>Download edited JPEG</button>
              : <a className={result.receipt ? action : primary} href={result.url}
                  download={mode==="stage" ? "virtually-staged.jpg" : "ai-edited.jpg"}><Download size={16}/>Download edited JPEG</a>}
            <button type="button" className="flex min-h-11 w-full items-center justify-center gap-2 text-sm underline-offset-4 hover:underline"
              disabled={busy} onClick={()=>{setResult(null);setReviewedUrl(null);setEditRatio(0);setMessage("");setConfirmed(Boolean(fixturePreview));}}>
              <RotateCcw size={14}/>{saved ? "Back to original" : "Discard preview"}
            </button>
          </div>
          {result.receipt && !saved && <p className="text-xs leading-5 text-realtor-muted">{expired
            ? "The save window closed. You can still download your reviewed copy here."
            : "You have 10 minutes to add this copy. An existing approved edit will never be replaced."}</p>}
        </>}
        <p role="status" aria-live="polite" className="text-sm leading-5 text-realtor-muted">{message}</p>
      </div>
    </section>;
  }

  return <section aria-label="AI photo editor" aria-busy={busy} className="realtor-elevated-panel min-w-0 space-y-5 rounded-3xl p-4 md:p-6">
    <header>
      <h2 className="text-xl font-semibold text-realtor-text">Edit with AI</h2>
      <p className="mt-1 text-sm text-realtor-muted">Declutter, virtually stage, or turn an exterior photo into a twilight shot. Nothing here replaces your originals or goes into the MLS download.</p>
    </header>

    {initialGalleryImageId ? (!original && <p role="alert">This gallery photo isn’t available for editing.</p>) : checking ? <p className="text-sm text-realtor-muted">Checking for approved photos…</p> : gallery.length ? (
      <label className="block max-w-sm text-sm font-medium text-realtor-text">Approved gallery photo
        <select className="mt-1 block min-h-11 w-full rounded-xl border border-realtor-primary/20 bg-realtor-surface-muted px-3" disabled={busy} value={original?.kind === "gallery" ? original.imageId : ""} onChange={e => {
          const item = gallery.find(i => i.id === e.target.value);
          select(item ? {kind: "gallery", imageId: item.id, url: item.url} : null);
        }}>
          <option value="">Choose a photo by position</option>
          {gallery.map((i, index) => <option value={i.id} key={i.id}>Photo {index + 1}</option>)}
        </select>
      </label>
    ) : <p className="text-sm text-realtor-muted">No approved gallery is available for selection. You can choose a JPEG you’ve already downloaded.</p>}

    {!fixturePreview && !initialGalleryImageId && <label className="block text-sm font-medium text-realtor-text">{gallery.length ? "Or choose a JPEG" : "Choose a JPEG"} <span className="font-normal text-realtor-muted">(up to 3 MB)</span>
      <input className="mt-1 block min-h-11 w-full max-w-full" type="file" accept="image/jpeg,.jpg,.jpeg" disabled={busy} onChange={e => {
        const file = e.target.files?.[0];
        e.target.value = "";
        if (!file) return;
        if (file.type !== "image/jpeg" || !file.size || file.size > MAX_JPEG) {setMessage("Choose a JPEG no larger than 3 MB."); return;}
        select({kind: "upload", file, url: URL.createObjectURL(file)});
      }}/>
    </label>}

    {original && <>
      <div className="grid grid-cols-1 gap-4 md:grid-cols-2" aria-label="Compare original and edit">
        <figure className="min-w-0 rounded-xl bg-realtor-surface-muted p-2">
          <figcaption className="mb-2 px-1 text-sm font-medium text-realtor-text">Original</figcaption>
          <img className="max-h-80 w-full rounded-lg object-contain" src={original.url} alt="Original property photo"/>
        </figure>
        {result && <figure className="min-w-0 rounded-xl bg-realtor-surface-muted p-2">
          <figcaption className="mb-2 px-1 text-sm font-medium text-realtor-text">Preview · {result.label}</figcaption>
          <img className="max-h-80 w-full rounded-lg object-contain" src={result.url} alt="AI-edited property photo preview"/>
        </figure>}
      </div>

      <fieldset disabled={busy} className="space-y-4">
        <legend className="mb-1 text-sm font-medium text-realtor-text">Choose an edit</legend>
        <div className="flex flex-wrap gap-2">
          {([["declutter", "Declutter"], ["stage", "Virtual Stage"], ["twilight", "Make Twilight"], ["custom", "Type your own request"]] as const).filter(([value]) => !presetsOnly || value === "declutter" || value === "stage").map(([value, label]) => (
            <button key={value} type="button" className={button + (mode === value ? " bg-realtor-primary/15" : "")} aria-pressed={mode === value} onClick={() => setMode(value)}>{label}</button>
          ))}
        </div>
        {mode === "stage" && <div className="max-w-sm">
          <FurnishingStylePicker value={style} choose={next => {setStyle(next); setConfirmed(false);}}
            className="mt-1 block min-h-11 w-full rounded-xl border border-realtor-primary/20 bg-realtor-surface-muted px-3"/>
        </div>}
        {mode === "twilight" && <p className="text-sm text-realtor-muted">Exterior photos only. Changes the time of day, not the property.</p>}
        {!presetsOnly && <label className="block text-sm font-medium text-realtor-text">{canRefine ? "Refine your edit" : mode === "custom" ? "What should change?" : "Anything specific? (optional)"}
          <textarea maxLength={500} rows={3} value={instruction} onChange={e => setInstruction(e.target.value)} placeholder={mode === "twilight" ? "A soft blue-hour sky." : canRefine ? "Actually, leave the plant." : "Remove the boxes by the door. Leave everything else alone."}
            className="mt-1 block w-full rounded-xl border border-realtor-primary/20 bg-realtor-surface-muted p-3 text-sm"/>
        </label>}
        <label className="flex items-start gap-2 text-sm text-realtor-text">
          <input type="checkbox" className="mt-1" checked={confirmed} onChange={e => setConfirmed(e.target.checked)}/>
          <span>{fixturePreview ? "I understand this demo uses a fictional room and does not send photos to OpenAI." : "I have permission to send this photo to OpenAI for editing. I’ll review it for accuracy before sharing."}</span>
        </label>
      </fieldset>
      {result && <label className="flex items-start gap-2 text-sm text-realtor-text">
        <input type="checkbox" aria-label="I compared this edit with the original" className="mt-1" disabled={busy} checked={reviewed} onChange={e => {setReviewedUrl(e.target.checked ? result.url : null); if (!e.target.checked) resetAngle();}}/>
        <span>I compared this edit with the original. The permanent features, surroundings, and visible condition are accurate. If anything looks wrong, discard this preview.</span>
      </label>}
      <div className="flex flex-wrap gap-2">
        <button className={button} type="button" onClick={() => void render(false)} disabled={busy || !confirmed || (mode === "custom" && !instruction.trim())}>{result ? "Start again from original · 1 credit" : "Generate preview · 1 credit"}</button>
        {result && <>
          {canRefine && <button className={button} type="button" onClick={() => void render(true)} disabled={busy || !confirmed || !instruction.trim()}>Apply to preview · 1 credit</button>}
          {!reviewed || busy ? <button type="button" className={button} disabled>Download edited JPEG</button> : <a className={button + " inline-flex items-center"} href={result.url} download={result.label === "virtually staged" ? "virtually-staged.jpg" : result.label === "digitally altered twilight" ? "digitally-altered-twilight.jpg" : "ai-edited.jpg"}>Download edited JPEG</a>}
          <button className={button} type="button" disabled={busy} onClick={() => {resetAngle(); setResult(null); setReviewedUrl(null); setMessage("Preview discarded. Your original was not changed.");}}>Discard preview</button>
        </>}
      </div>
      {canMatch && !angleOpen && <button type="button" className={button} disabled={busy} onClick={() => setAngleOpen(true)}>Match another angle</button>}
      {canMatch && angleOpen && <section aria-label="Match another angle" className="space-y-3 rounded-xl border border-realtor-primary/20 p-3">
        <p className="text-sm text-realtor-muted">Choose an original photo of the same room. The approved edit is used only as the furnishing reference.</p>
        {gallery.some(i => original.kind !== "gallery" || i.id !== original.imageId) && <label className="block text-sm">Approved photo of the other angle
          <select className="block min-h-11 w-full rounded-xl border px-3" disabled={busy} value={angle?.kind === "gallery" ? angle.imageId : ""} onChange={e => {
            const item = gallery.find(i => i.id === e.target.value && (original.kind !== "gallery" || i.id !== original.imageId));
            chooseAngle(item ? {kind:"gallery",imageId:item.id,url:item.url} : null);
          }}>
            <option value="">Choose an angle</option>
            {gallery.map((i,index) => original.kind === "gallery" && i.id === original.imageId ? null : <option key={i.id} value={i.id}>Photo {index+1}</option>)}
          </select>
        </label>}
        <label className="block text-sm">Or choose the original JPEG of the other angle
          <input className="block min-h-11 w-full" aria-label="Upload another angle" type="file" accept="image/jpeg,.jpg,.jpeg" disabled={busy} onChange={e => {
            const file=e.target.files?.[0];
            e.target.value="";
            if (!file) return;
            if (file.type!=="image/jpeg" || !file.size || file.size>MAX_JPEG) {setMessage("Choose a JPEG no larger than 3 MB.");return;}
            chooseAngle({kind:"upload",file,url:URL.createObjectURL(file)});
          }}/>
        </label>
        {angle && <div className="grid grid-cols-1 gap-3 md:grid-cols-3">
          {[["Approved reference",result.url],["Original other angle",angle.url],...(matched ? [["Matched preview",matched.url]] : [])].map(([label,url]) => <figure key={label} className="min-w-0">
            <figcaption className="text-sm">{label}</figcaption><img className="max-h-64 w-full rounded-lg object-contain" src={url} alt={label}/>
          </figure>)}
        </div>}
        <label className="block text-sm">Room layout notes
          <textarea aria-label="Room layout notes" value={roomLayout} maxLength={500} rows={3} disabled={busy}
            className="mt-1 block w-full rounded-xl border px-3 py-2"
            placeholder="The sofa sits on the wall that meets the blue-door wall at the corner. The chair is below the window."
            onChange={e => {setRoomLayout(e.target.value); setMatched(null); setAngleConfirmed(false);}}/>
          <span className="block text-xs text-realtor-muted">Describe where things sit using doors, windows and walls, not the left or right edge of the photo. These notes stay in this editing session.</span>
        </label>
        <label className="flex gap-2 text-sm">
          <input type="checkbox" aria-label="Approve same-room inputs" disabled={busy || !angle} checked={angleConfirmed} onChange={e => setAngleConfirmed(e.target.checked)}/>
          Both views show the same room, and I have permission to send both for editing.
        </label>
        <button type="button" className={button} disabled={busy || !angle || !angleConfirmed || roomLayout.trim().length < 5} onClick={() => void renderAngle()}>Generate matching preview · 1 credit</button>
        {matched && angle && <MatchedAngleReview key={matched.url} originalUrl={angle.url} matchedUrl={matched.url} busy={busy}/>}
        <button type="button" className={button} disabled={busy} onClick={resetAngle}>Close angle matching</button>
      </section>}
      <p className="text-xs text-realtor-muted">{fixturePreview ? `Demo only: ${demoCredits} simulated credits used. No API charges.` : "Each generation or redo uses 1 pilot credit once rendering starts. Viewing and downloading are free. Only reviewed edits can be downloaded or added as separate copies."}</p>
    </>}
    <p role="status" aria-live="polite" className="text-sm text-realtor-text">{message}</p>
  </section>;
}
