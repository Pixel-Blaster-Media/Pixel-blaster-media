import Link from "next/link";
import FinalsNavigationOwner from "@/components/media/FinalsNavigationOwner";
import type { ReactNode } from "react";

export type WorkspaceTabId =
  | "media"
  | "videos"
  | "tours"
  | "plans"
  | "website"
  | "delivery"
  | "details";

const tabs: { id: WorkspaceTabId; label: string }[] = [
  { id: "details", label: "Info" },
  { id: "media", label: "Photos" },
  { id: "videos", label: "Videos" },
  { id: "tours", label: "Virtual tours" },
  { id: "plans", label: "Floor plans" },
  { id: "website", label: "Website" },
  { id: "delivery", label: "Delivery" },
];

export default function BookingWorkspaceTabs({
  activeTabId,
  baseHref,
  media,
  website,
  delivery,
  details,
}: {
  activeTabId: WorkspaceTabId;
  baseHref: string;
  media: ReactNode;
  website: ReactNode;
  delivery: ReactNode;
  details: ReactNode;
}) {
  const active = tabs.find((tab) => tab.id === activeTabId) ?? tabs[1];
  const content = { details, media, videos: media, tours: media, plans: media, website, delivery };
  return (
    <FinalsNavigationOwner key={baseHref}>
      <div className="min-w-0 space-y-5">
        <nav aria-label="Listing sections" className="precision-shoot-tabs precision-panel">
          <div className="flex flex-wrap !gap-x-4 !gap-y-0 sm:!gap-x-6">
            {tabs.map((tab) => (
              <Link
                key={tab.id}
                href={tab.id === "media" ? baseHref : baseHref + "?tab=" + tab.id}
                prefetch={false}
                className="flex !min-h-11 !min-w-0 items-center whitespace-nowrap !px-0 !py-2 text-sm font-semibold transition hover:underline sm:text-[15px]"
                aria-current={tab.id === active.id ? "page" : undefined}
              >
                <span>{tab.label}</span>
              </Link>
            ))}
          </div>
        </nav>
        <section aria-label={active.label + " workspace"} className="min-w-0 space-y-4">
          {content[active.id]}
        </section>
      </div>
    </FinalsNavigationOwner>
  );
}
