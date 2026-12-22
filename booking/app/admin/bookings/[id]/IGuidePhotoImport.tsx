"use client";

import { Images } from "lucide-react";
import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import type { IGuidePhotoOffer } from "@/lib/booking/listing-media";
import { importIGuidePhotos } from "./actions";

export default function IGuidePhotoImport({
  bookingId, offer, onAdded,
}: {
  bookingId: string;
  offer: IGuidePhotoOffer;
  onAdded?: (message: string) => void;
}) {
  const router = useRouter();
  const [review, setReview] = useState(false);
  const [busy, start] = useTransition();
  const [error, setError] = useState("");
  const count = offer.count + (offer.count === 1 ? " photo" : " photos");

  function add() {
    if (busy) return;
    setError("");
    start(async () => {
      try {
        const result = await importIGuidePhotos(bookingId, offer.batch);
        if (result.ok) onAdded?.(count + " from iGUIDE added to the listing.");
        else setError(result.error ?? "Refresh the booking to check the photos.");
      } catch {
        setError("Couldn’t confirm the import. Refresh the booking to check the gallery.");
      }
    });
  }

  return (
    <section aria-label="Optional iGUIDE photos" aria-busy={busy}
      className="flex min-w-0 flex-wrap items-center gap-3 rounded-xl border border-realtor-primary/20 bg-realtor-primary/5 p-4">
      <Images aria-hidden size={22} className="shrink-0 text-realtor-primary" />
      <div className="min-w-0 flex-[1_1_14rem]">
        <h3 className="font-semibold">{count} from iGUIDE</h3>
        <p className="text-sm leading-relaxed text-realtor-muted" aria-live="polite">
          {review
            ? "This adds the full set to your shared gallery. Matching photos will appear twice."
            : "Your photos are already in the listing. You can add this set at the end."}
        </p>
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <button type="button" disabled={busy} className="studio-secondary" aria-expanded={review}
          onClick={() => { setError(""); setReview(!review); }}>
          {review ? "Cancel" : "Import iGUIDE photos"}
        </button>
        {review && !error && (
          <button type="button" disabled={busy} className="studio-primary disabled:opacity-50" onClick={add}>
            {busy ? "Importing…" : "Add " + count}
          </button>
        )}
        {error && (
          <button type="button" disabled={busy} className="studio-secondary"
            onClick={() => start(() => { setError(""); setReview(false); router.refresh(); })}>
            Refresh gallery
          </button>
        )}
      </div>
      {error && <p className="w-full text-sm text-red-700" role="alert">{error}</p>}
    </section>
  );
}
