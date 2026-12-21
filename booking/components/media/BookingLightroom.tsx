"use client";

import { useRouter } from "next/navigation";
import LightroomSync from "./LightroomSync";
import type { LightroomPhoto } from "./StudioLightroom";

// Refresh the server-rendered gallery in place without resetting an open upload.
export default function BookingLightroom({ bookingId, studioPhotos }: {
  bookingId: string;
  studioPhotos: LightroomPhoto[];
}) {
  const router = useRouter();
  return <LightroomSync bookingId={bookingId} studioPhotos={studioPhotos} onListingChange={() => router.refresh()} />;
}
