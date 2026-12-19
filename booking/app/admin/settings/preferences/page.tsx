import SettingsSections from "../SettingsSections";
import Link from "next/link";

import { requireAdmin } from "@/lib/auth/require-admin";
import { publicVapidKey, pushNotificationsConfigured } from "@/lib/notifications/push";
import { loadTodayCommandPreferences } from "../../today/actions";
import TodayForm from "./TodayForm";
import type { TodayCommandPreferences } from "../../today/preferences";
import InstallAppCard from "../InstallAppCard";

export const metadata = { title: "App & daily view" };

export default async function WorkspacePreferencesPage() {
  const admin = await requireAdmin();
  const preferences = await loadTodayCommandPreferences(admin.organizationId);

  return (
    <div className="setting-page">
      <header className="max-w-3xl">
        <Link
          href="/admin/settings"
          className="text-sm font-semibold text-realtor-primary hover:text-realtor-text"
        >
          ← Settings
        </Link>
        <h1 className="mt-3 text-3xl font-semibold tracking-tight text-realtor-text">App & daily view</h1>
        <p className="mt-2 text-sm leading-6 text-realtor-muted">
          Customize your company’s Today screen or set up this device.
        </p>
      </header>

      <SettingsSections
        label="App preferences"
        panels={[
          { id: "today", title: "Today screen", content: <TodayPreferencesCard preferences={preferences} /> },
          {
            id: "device",
            title: "App & notifications",
            content: (
              <InstallAppCard publicKey={publicVapidKey()} configured={pushNotificationsConfigured()} />
            ),
          },
        ]}
      />
    </div>
  );
}

function TodayPreferencesCard({ preferences }: { preferences: TodayCommandPreferences }) {
  return (
    <section className="overflow-hidden rounded-2xl border border-realtor-primary/12 bg-realtor-surface/80">
      <div className="flex items-center justify-between gap-3 px-4 py-3 sm:px-5">
        <h2 className="text-base font-semibold text-realtor-text">Today for your team</h2>
        <Link href="/admin/today" className="studio-secondary shrink-0">
          Open Today
        </Link>
      </div>

      <TodayForm>
        <div className="divide-y divide-realtor-primary/10">
          <TodayPreferenceToggle
            name="show_deliverables"
            label="Delivery reminders"
            description="Unfinished media links and delivery checklist items."
            checked={preferences.showDeliverables}
          />
          <TodayPreferenceToggle
            name="show_agent_memory"
            label="Realtor preferences"
            description="Saved realtor preferences and private reminder notes."
            checked={preferences.showAgentMemory}
          />
          <TodayPreferenceToggle
            name="show_route_warnings"
            label="Route spacing"
            description="Time between shoots, overlaps and changes of city."
            checked={preferences.showRouteWarnings}
          />
          <TodayPreferenceToggle
            name="show_booking_notes"
            label="Booking notes"
            description="Client notes and private notes on each shoot."
            checked={preferences.showBookingNotes}
          />
          <TodayPreferenceToggle
            name="show_shoot_brief"
            label="AI shoot brief"
            description="Daily planning and individual shoot briefs."
            checked={preferences.showShootBrief}
          />
        </div>
      </TodayForm>
    </section>
  );
}

function TodayPreferenceToggle({
  name,
  label,
  description,
  checked,
}: {
  name: string;
  label: string;
  description: string;
  checked: boolean;
}) {
  return (
    <label className="flex min-h-16 cursor-pointer flex-row-reverse items-center justify-between gap-3 bg-white/45 px-4 py-3 transition hover:bg-white/85 sm:px-5">
      <input type="checkbox" name={name} defaultChecked={checked} className="sr-only" />
      <span aria-hidden className="setting-switch-track" />
      <span>
        <span className="block text-sm font-semibold text-realtor-text">{label}</span>
        <span className="mt-1 block text-xs leading-5 text-realtor-muted sm:text-sm">{description}</span>
      </span>
    </label>
  );
}
