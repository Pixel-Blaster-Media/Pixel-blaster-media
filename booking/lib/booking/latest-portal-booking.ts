interface PortalBooking {
  id: string;
  scheduled_at: string | null;
  created_at: string;
}

/** Use the same shoot for the card, listing detail and rebooking form.
 * Preserve the timeline's scheduled date, falling back to creation time.
 * Equal dates must resolve the same way even if the database order changes. */
export function latestPortalBooking<T extends PortalBooking>(
  bookings: readonly T[] | null,
): T | null {
  let latest: T | null = null;
  let latestTime = -Infinity;
  for (const booking of bookings ?? []) {
    const time = Date.parse(booking.scheduled_at ?? booking.created_at);
    if (!Number.isFinite(time)) continue;
    if (time > latestTime || (time === latestTime && latest && booking.id > latest.id)) {
      latest = booking;
      latestTime = time;
    }
  }
  return latest;
}
