import SettingsSections from "../SettingsSections";
import type { Metadata } from "next";
import Link from "next/link";

import { requireAdmin } from "@/lib/auth/require-admin";
import { getServerSupabase } from "@/lib/supabase/server";
import { requiresCustomerBookingNotice } from "@/lib/booking/notice-settings";

import BlocksManager from "./BlocksManager";
import HoursEditor from "./HoursEditor";
import BookingNoticeEditor from "./BookingNoticeEditor";

export const metadata: Metadata = { title: "Availability" };
export const dynamic = "force-dynamic";

const DAY_NAMES = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];

interface BusinessHoursRow {
  day_of_week: number;
  start_time: string;
  end_time: string;
  enabled: boolean;
}

interface CalendarBlockRow {
  id: string;
  starts_at: string;
  ends_at: string;
  label: string | null;
}

export default async function AvailabilityPage() {
  const admin = await requireAdmin();
  const supabase = await getServerSupabase();

  const [hoursRes, blocksRes, noticeRequired] = await Promise.all([
    supabase
      .from("business_hours")
      .select("day_of_week, start_time, end_time, enabled")
      .eq("organization_id", admin.organizationId)
      .order("day_of_week")
      .returns<BusinessHoursRow[]>(),
    supabase
      .from("calendar_blocks")
      .select("id, starts_at, ends_at, label")
      .eq("organization_id", admin.organizationId)
      .gte("ends_at", new Date().toISOString())
      .order("starts_at")
      .returns<CalendarBlockRow[]>(),
    requiresCustomerBookingNotice(admin.organizationId),
  ]);

  if (hoursRes.error || blocksRes.error) throw new Error("Could not load your availability.");

  const hours: BusinessHoursRow[] = [];
  const byDow = new Map((hoursRes.data ?? []).map((h) => [h.day_of_week, h]));
  for (let d = 0; d < 7; d++) {
    hours.push(
      byDow.get(d) ?? {
        day_of_week: d,
        start_time: "09:00:00",
        end_time: "17:00:00",
        enabled: false,
      },
    );
  }

  return (
    <div className="setting-page">
      <header className="max-w-3xl">
        <Link
          href="/admin/settings"
          className="text-sm font-semibold text-realtor-primary hover:text-realtor-text"
        >
          ← Settings
        </Link>
        <h1 className="mt-3 text-3xl font-semibold tracking-tight text-realtor-text">Availability</h1>
        <p className="mt-2 max-w-2xl text-sm leading-6 text-realtor-muted">
          Realtors see open times. Your calendar labels stay private.
        </p>
      </header>

      <SettingsSections
        label="Availability options"
        panels={[
          {
            id: "hours",
            title: "Weekly hours",
            content: (
              <section className="space-y-3">
                <p className="setting-hint">Set your regular week. Save each day you change.</p>
                <div className="setting-list divide-y divide-realtor-primary/10">
                  {hours.map((h) => (
                    <HoursEditor
                      key={h.day_of_week}
                      dayOfWeek={h.day_of_week}
                      dayName={DAY_NAMES[h.day_of_week]}
                      startTime={h.start_time.slice(0, 5)}
                      endTime={h.end_time.slice(0, 5)}
                      enabled={h.enabled}
                    />
                  ))}
                </div>
              </section>
            ),
          },
          {
            id: "time-off",
            title: "Time off",
            content: (
              <section className="space-y-3">
                <p className="setting-hint">
                  Block a holiday or appointment so clients can’t book that time.
                </p>
                <BlocksManager blocks={blocksRes.data ?? []} />
              </section>
            ),
          },
          {
            id: "notice",
            title: "Booking notice",
            content: <BookingNoticeEditor enabled={noticeRequired} />,
          },
        ]}
      />
    </div>
  );
}
