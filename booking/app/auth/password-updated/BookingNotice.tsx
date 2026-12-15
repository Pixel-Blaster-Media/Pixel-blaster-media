"use client";

import { useEffect } from "react";

export default function BookingNotice() {
  useEffect(() => {
    if (typeof BroadcastChannel === "undefined") return;
    const channel = new BroadcastChannel("pb-booking-login");
    channel.postMessage("password-updated");
    channel.close();
  }, []);
  return (
    <p className="text-sm text-realtor-muted">
      Booking a shoot? Return to your open booking tab to review and confirm.
      If it still asks you to sign in, refresh that tab.
    </p>
  );
}
