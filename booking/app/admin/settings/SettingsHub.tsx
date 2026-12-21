import Link from "next/link";
import {
  ArrowUpRight,
  Bell,
  Bot,
  BriefcaseBusiness,
  CalendarClock,
  CalendarDays,
  CalendarOff,
  Camera,
  ChevronRight,
  CircleHelp,
  CircleDollarSign,
  Clock3,
  CreditCard,
  Globe,
  Image as Photo,
  Landmark,
  Layers,
  Link2,
  Mail,
  MapPin,
  SearchX,
  SunMedium,
  Tags,
  Workflow,
} from "lucide-react";

const icons = {
  profile: BriefcaseBusiness,
  pricing: Tags,
  hours: Clock3,
  timeOff: CalendarOff,
  today: SunMedium,
  notifications: Bell,
  calendar: CalendarDays,
  tours: Globe,
  billing: CreditCard,
  invoices: CircleDollarSign,
  connections: Link2,
  company: Landmark,
  editing: Camera,
  assistant: Bot,
  notices: CalendarClock,
  images: Photo,
  maps: MapPin,
  jobs: Workflow,
  email: Mail,
  help: CircleHelp,
  bundle: Layers,
};

export type Setting = {
  href: string;
  title: string;
  description: string;
  icon: keyof typeof icons;
  keywords?: string;
  searchOnly?: boolean;
};

export type SettingsGroup = { title: string; sections: readonly Setting[] };

export default function SettingsHub({ groups }: { groups: readonly SettingsGroup[] }) {
  if (!groups.length)
    return (
      <div role="status" className="setting-empty">
        <SearchX aria-hidden size={26} />
        <h2>No matching settings</h2>
        <p>Try a shorter search, like “hours”, “logo” or “invoices”.</p>
      </div>
    );
  return (
    <nav aria-label="Studio settings" className="setting-groups">
      {groups.map((group) => (
        <section key={group.title} aria-label={group.title}>
          <h2>{group.title}</h2>
          <div className="setting-list divide-y divide-realtor-primary/10">
            {group.sections.map((section) => {
              const Icon = icons[section.icon];
              return (
                <Link key={section.href} href={section.href} prefetch={false} className="setting-row">
                  <span className="setting-icon">
                    <Icon aria-hidden size={20} strokeWidth={1.8} />
                  </span>
                  <span className="min-w-0">
                    <strong>{section.title}</strong>
                    <small>{section.description}</small>
                  </span>
                  {section.icon === "jobs" ? (
                    <ArrowUpRight aria-hidden size={17} />
                  ) : (
                    <ChevronRight aria-hidden size={17} />
                  )}
                </Link>
              );
            })}
          </div>
        </section>
      ))}
    </nav>
  );
}
