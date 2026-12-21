import { CheckCircle2, ChevronRight, ExternalLink } from "lucide-react";
import { requireAdmin } from "@/lib/auth/require-admin";
import { hasPlatformAdminAccess } from "@/lib/auth/require-platform-admin";
import { getServiceSupabase } from "@/lib/supabase/server";
import { fotelloStudioMode } from "@/lib/integrations/fotello/access";
import { allowed as canLinkLightroom, connectionConfig } from "@/lib/integrations/lightroom/oauth";
import AdminPageHeading from "../AdminPageHeading";
import CopyBookingLinkButton from "./business/CopyBookingLinkButton";
import SettingsDirectory from "./SettingsDirectory";
import type { Setting, SettingsGroup } from "./SettingsHub";

export const metadata = { title: "Settings" };

function studioSettings(platform: boolean, fotello: boolean, lightroom: "test" | "live" | null): SettingsGroup[] {
  const editing: Setting[] = fotello
    ? [
        {
          href: "/admin/settings/integrations#fotello",
          title: "Fotello",
          icon: "editing",
          description: "Photo editing and team key",
          keywords: "HDR raw uploads edit photos api",
        },
      ]
    : [];
  if (lightroom) {
    editing.push({
      href: "/admin/settings/integrations?lightroom=open#lightroom",
      title: "Lightroom Cloud",
      icon: "images",
      description: lightroom === "test" ? "Check for edits in your iPad test" : "Albums and photo sync",
      keywords: "Adobe LR light room picks flag iPad recent imports photo sync",
    });
  }
  const groups: SettingsGroup[] = [
    {
      title: "Bookings",
      sections: [
        {
          href: "/admin/settings/pricing",
          title: "Services & pricing",
          icon: "pricing",
          description: "Packages, individual services and add-ons",
          keywords: "prices cost rates duration catalog",
        },
        {
          href: "/admin/settings/availability",
          title: "Availability",
          icon: "hours",
          description: "Weekly hours and booking notice",
          keywords: "schedule working days open close",
        },
        {
          href: "/admin/settings/availability#time-off",
          title: "Block time off",
          icon: "timeOff",
          description: "Vacations, holidays and appointments",
          keywords: "busy blocks day off unavailable calendar leave",
        },
        {
          href: "/admin/settings/business",
          title: "Business profile",
          icon: "profile",
          description: "Name, logo, colours and booking link",
          keywords: "handle url brand colors branding company",
        },
        {
          href: "/admin/settings/business#billing",
          title: "Payment links",
          icon: "billing",
          description: "When realtors get a payment link",
          keywords: "quickbooks billing timing invoices",
        },
        {
          href: "/admin/settings/availability#notice",
          title: "Booking notice",
          icon: "notices",
          description: "Require 24 hours before a shoot",
          keywords: "lead time same day reschedule",
          searchOnly: true,
        },
        {
          href: "/admin/settings/business#photos",
          title: "Booking page photos",
          icon: "images",
          description: "Main and secondary images",
          keywords: "picture hero banner cover photo",
          searchOnly: true,
        },
        {
          href: "/admin/settings/business#email",
          title: "Email identity",
          icon: "email",
          description: "Sender name, reply address and admin alerts",
          keywords: "notifications inbox reply to sender email",
          searchOnly: true,
        },
        {
          href: "/admin/settings/pricing#addons",
          title: "Add-ons",
          icon: "pricing",
          description: "Extras and video options",
          keywords: "addons rates prices",
          searchOnly: true,
        },
        {
          href: "/admin/settings/pricing#bundles",
          title: "Bundles",
          icon: "bundle",
          description: "Package prices and duration",
          searchOnly: true,
        },
        {
          href: "/admin/settings/pricing#services",
          title: "Individual services",
          icon: "pricing",
          description: "À la carte items and examples",
          keywords: "alacarte",
          searchOnly: true,
        },
      ],
    },
    {
      title: "Connections",
      sections: [
        {
          href: "/admin/settings/integrations#iguide",
          title: "iGUIDE",
          icon: "tours",
          description: "Virtual tours, floor plans and gallery sync",
          keywords: "portal scan planix webhook",
        },
        ...editing,
        {
          href: "/admin/settings/integrations#google-calendar",
          title: "Google Calendar",
          icon: "calendar",
          description: "Shoot calendar and busy times",
          keywords: "sync calendars connect",
        },
        {
          href: "/admin/settings/integrations#quickbooks",
          title: "QuickBooks",
          icon: "invoices",
          description: "Invoice settings and service items",
          keywords: "accounts billing invoices mapping",
        },
        {
          href: "/admin/settings/integrations",
          title: "All connections",
          icon: "connections",
          description: "Check status or connect a tool",
          keywords: "integrations tools apps api keys providers",
        },
        {
          href: "/admin/settings/integrations#email-delivery",
          title: "Email delivery",
          icon: "email",
          description: "Confirmations and notifications",
          keywords: "resend test emails",
          searchOnly: true,
        },
        {
          href: "/admin/settings/integrations#ai-assistant",
          title: "AI assistant",
          icon: "assistant",
          description: "OpenAI planning and writing tools",
          keywords: "gpt model",
          searchOnly: true,
        },
        {
          href: "/admin/settings/integrations#google-maps",
          title: "Google Maps",
          icon: "maps",
          description: "Drive times and routing",
          keywords: "directions travel",
          searchOnly: true,
        },
        {
          href: "/admin/settings/integrations#autoenhance",
          title: "Autoenhance",
          icon: "images",
          description: "Photo enhancement settings",
          searchOnly: true,
        },
        {
          href: "/admin/settings/integrations#autohdr",
          title: "AutoHDR",
          icon: "editing",
          description: "Photo editing settings",
          searchOnly: true,
        },
        {
          href: "/admin/integrations/jobs",
          title: "Integration issues",
          icon: "jobs",
          description: "Review failed jobs",
          keywords: "errors exceptions logs retries",
          searchOnly: true,
        },
      ],
    },
    {
      title: "App & daily view",
      sections: [
        {
          href: "/admin/settings/preferences",
          title: "Today screen",
          icon: "today",
          description: "Choose what the team sees each morning",
          keywords: "daily view preferences route shoot brief notes reminders spacing",
        },
        {
          href: "/admin/settings/preferences#device",
          title: "App & notifications",
          icon: "notifications",
          description: "Install the app and manage alerts on this device",
          keywords: "push iphone android home screen phone",
        },
        {
          href: "/beta/help",
          title: "Help & troubleshooting",
          icon: "help",
          description: "Beta guide, setup and sign-in help",
          keywords: "support quick start pdf documents questions invitation email link login",
        },
      ],
    },
  ];
  if (platform)
    groups.push({
      title: "Platform administration",
      sections: [
        {
          href: "/admin/settings/companies",
          title: "Companies",
          icon: "company",
          description: "Manage workspaces and owner invitations",
          keywords: "invite owners admin",
        },
      ],
    });
  return groups;
}

export default async function SettingsPage() {
  const admin = await requireAdmin();
  const [readiness, platform] = await Promise.all([
    loadEssentialSetup(admin.organizationId),
    hasPlatformAdminAccess(admin),
  ]);
  const lr = connectionConfig();
  const groups = studioSettings(
    platform,
    !!fotelloStudioMode(admin.organizationId),
    canLinkLightroom(lr, admin) ? (lr.testOnly ? "test" : "live") : null,
  );
  const remainingItems = readiness.items.filter((item) => !item.done);
  return (
    <div className="settings-home">
      <AdminPageHeading
        eyebrow="Company controls"
        title="Settings"
        meta={
          <span className="setting-studio">
            {readiness.organizationName}
            {!readiness.bookingUrl && <span>Booking page private</span>}
            {readiness.bookingUrl && !remainingItems.length && (
              <span className="setting-ready">
                <CheckCircle2 aria-hidden size={15} />
                Everything essential is ready
              </span>
            )}
          </span>
        }
        actions={
          readiness.bookingUrl && (
            <>
              <CopyBookingLinkButton value={readiness.bookingUrl} />
              <a
                className="studio-secondary"
                target="_blank"
                rel="noopener noreferrer"
                href={readiness.bookingUrl}
              >
                Preview <ExternalLink aria-hidden size={15} />
              </a>
            </>
          )
        }
      />
      {remainingItems.length > 0 && (
        <details className="setting-attention" open={remainingItems.length === 1}>
          <summary>
            {remainingItems.length} setup {remainingItems.length === 1 ? "item needs" : "items need"}{" "}
            attention
          </summary>
          <p>Only the items that need you appear here.</p>
          {remainingItems.map((item) => (
            <a key={item.title} href={item.href}>
              <span>
                <strong>{item.title}</strong>
                <small>{item.body}</small>
              </span>
              <ChevronRight size={17} aria-hidden />
            </a>
          ))}
        </details>
      )}
      <SettingsDirectory groups={groups} />
    </div>
  );
}

interface EssentialSetup {
  bookingUrl: string | null;
  organizationName: string;
  items: Array<{
    title: string;
    body: string;
    done: boolean;
    href: string;
  }>;
}

async function loadEssentialSetup(organizationId: string): Promise<EssentialSetup> {
  const service = getServiceSupabase();
  const [
    { data: organization, error: profileError },
    { count: activeCatalogCount },
    { data: hours },
    { data: calendarConnection },
  ] = await Promise.all([
    service
      .from("organizations")
      .select("name, slug, lifecycle_status, primary_color, email_from_name, reply_to_email, admin_notification_email")
      .eq("id", organizationId)
      .maybeSingle<{
        name: string;
        slug: string;
        lifecycle_status: string;
        primary_color: string | null;
        email_from_name: string | null;
        reply_to_email: string | null;
        admin_notification_email: string | null;
      }>(),
    service
      .from("catalog_items")
      .select("id", { count: "exact", head: true })
      .eq("organization_id", organizationId)
      .eq("active", true),
    service
      .from("business_hours")
      .select("day_of_week")
      .eq("organization_id", organizationId)
      .eq("enabled", true),
    service
      .from("google_calendar_connection")
      .select("id")
      .eq("organization_id", organizationId)
      .maybeSingle<{ id: number }>(),
  ]);

  if (profileError || !organization) throw new Error("Could not load your studio settings.");
  const bookingPath = `/book?org=${encodeURIComponent(organization.slug ?? "")}`;
  const appUrl = (process.env.NEXT_PUBLIC_APP_URL ?? "").replace(/\/+$/, "");
  const bookingUrl = organization.lifecycle_status === "active" && organization.slug
    ? appUrl + bookingPath
    : null;
  const emailReady = Boolean(
    organization?.email_from_name ||
    organization?.reply_to_email ||
    organization?.admin_notification_email ||
    process.env.EMAIL_FROM,
  );
  const googleConfigured = Boolean(process.env.GOOGLE_CLIENT_ID && process.env.GOOGLE_CLIENT_SECRET);

  return {
    bookingUrl,
    organizationName: organization.name,
    items: [
      {
        title: "Finish the business profile",
        body: "Add the company name, booking handle, and primary brand color.",
        done: Boolean(organization?.name && organization?.slug && organization?.primary_color),
        href: "/admin/settings/business",
      },
      {
        title: "Add a service or package",
        body: "Clients need at least one active option before they can book.",
        done: (activeCatalogCount ?? 0) > 0,
        href: "/admin/settings/pricing",
      },
      {
        title: "Set working hours",
        body: "Enable at least one day for public booking.",
        done: (hours ?? []).length > 0,
        href: "/admin/settings/availability",
      },
      {
        title: "Connect the booking calendar",
        body: "Block busy times and send new shoots to Google Calendar.",
        done: Boolean(calendarConnection && googleConfigured),
        href: "/admin/settings/integrations#google-calendar",
      },
      {
        title: "Set the email identity",
        body: "Choose the sender name, reply-to address, or admin alert inbox.",
        done: emailReady,
        href: "/admin/settings/business#email",
      },
    ],
  };
}
