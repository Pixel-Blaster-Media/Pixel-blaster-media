/* eslint-disable @next/next/no-img-element -- Local test copies are ephemeral. */
import { createRoot } from "react-dom/client";
import DeliveryApproval from "@/app/admin/bookings/[id]/DeliveryApproval";
import DeliveryView from "@/components/media/DeliveryView";
import FinalsGallery from "@/components/media/FinalsGallery";
import MediaWorkflow from "@/app/admin/bookings/[id]/MediaWorkflow";
import Markup from "./Markup";

const {
  bookingId,
  propertyId,
  releaseId,
  items,
  address,
  location: city,
  media,
  review,
  job,
  role,
  screen,
  copies,
  tab,
} = window.sample;
const studio = role === "studio";
const base = { bookingId, propertyId, releaseId };
const style =
  "inline-flex min-h-11 items-center rounded-xl border border-stone-300 bg-white px-4 text-sm font-semibold";
async function chooseSamples() {
  const input = document.querySelector('input[aria-label="Upload finished JPEGs"]');
  if (!input || input.disabled) return;
  const transfer = new DataTransfer();
  for (let n = 0; n < 5; n++) {
    const bytes = await (await fetch("/fixture/" + n)).blob();
    transfer.items.add(new File([bytes], "Shoot-00" + (n + 1) + ".jpg", { type: "image/jpeg" }));
  }
  input.files = transfer.files;
  input.dispatchEvent(new Event("change", { bubbles: true }));
}
function Studio() {
  return (
    <>
      <nav className="mb-4 flex flex-wrap items-center gap-2" aria-label="Test workspace">
        <a className={style} href="/studio">
          Delivery
        </a>
        <a className={style} href="/studio?tab=media">
          Photos
        </a>
        <a className={style} href="/studio?tab=upload">
          JPEG import
        </a>
        <a className={style} href="/realtor">
          Realtor view
        </a>
      </nav>
      {screen === "media" ? (
        <>
          <h1 className="mb-3 text-2xl font-semibold">{address} · Photos</h1>
          <FinalsGallery
            items={items}
            delivery={{ ...base, operator: true, viewOnly: false, requests: false }}
            photoTool={(item) => <Markup key={item.id} photo={item} booking={bookingId} />}
          />
        </>
      ) : screen === "upload" || screen === "tours" ? (
        <div className="space-y-4">
          <h1 className="text-xl font-semibold">
            {address} · {review.recipientName}
          </h1>
          {screen === "upload" && (
            <div className="space-y-2">
              <p className="text-sm">
                Separate test batch. Only the sample JPEGs are accepted. Stop at Save review order. The delivery
                uses the original five fixtures.
              </p>
              <button type="button" onClick={chooseSamples} className={style}>
                Try five sample JPEGs
              </button>
            </div>
          )}
          <MediaWorkflow
            tab={screen === "tours" ? "tours" : "media"}
            linked
            cancelled={false}
            bookingId={bookingId}
            incumbent={[]}
            order={["blue_print"]}
            listing={{ ...media, received: true, tourEmbed: null }}
            iGuide={<p id="iguide">Simulated iGUIDE release. Provider sync is disconnected.</p>}
          />
        </div>
      ) : (
        <DeliveryApproval
          bookingId={bookingId}
          review={review}
          job={job}
          tomorrow="2030-03-01T08:00"
          scheduleEnabled={false}
        />
      )}
    </>
  );
}
function Listing() {
  return (
    <>
      <DeliveryView
        {...base}
        address={address}
        location={city}
        items={items}
        media={media}
        tab={tab}
        requests={false}
        preview={role === "preview"}
        resumable={null}
      />
      {!!copies.length && (
        <section className="mt-6 space-y-2" aria-label="Marked photos">
          <h2 className="text-lg font-semibold">Marked photos · Separate from your ZIPs</h2>
          {copies.map((url) => (
            <a key={url} href={url} download="right-here.jpg" className="block w-60">
              <img src={url} alt="Right here" />
              <span className={style}>Download marked JPEG</span>
            </a>
          ))}
        </section>
      )}
    </>
  );
}
createRoot(document.getElementById("root")).render(studio ? <Studio /> : <Listing />);
