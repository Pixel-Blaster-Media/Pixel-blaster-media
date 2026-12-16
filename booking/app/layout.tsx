import type { Metadata, Viewport } from "next";
import Link from "next/link";
import AuthSessionHandler from "./AuthSessionHandler";
import DownloadSessionBoundary from "./DownloadSessionBoundary";
import SiteHeaderMobileMenu, {
  type SiteNavItem,
} from "./_components/SiteHeaderMobileMenu";
import PwaClient from "./PwaClient";
import { getCurrentUser } from "@/lib/auth/current-user";
import { signOut } from "@/lib/auth/sign-out";
import { DEFAULT_ORGANIZATION_ID } from "@/lib/organizations/default";
import {
  initialsForOrganization,
  loadOrganizationBrand,
  organizationThemeStyle,
} from "@/lib/organizations/branding";
import theme from "../theme.json";
import "./globals.css";
import "./precision-skin.css";

export const metadata: Metadata = {
  title: {
    default: "Pixel Blaster Booking — Real Estate Media Platform",
    template: "%s · Pixel Blaster Booking",
  },
  description:
    "Real estate media booking, delivery, listing websites, and client portals for photography companies and realtors.",
  robots: {
    // Keep the standalone booking app out of search until its public indexing
    // policy is reviewed independently from deployment-host configuration.
    index: false,
    follow: false,
  },
};

export const viewport: Viewport = {
  colorScheme: "light",
  themeColor: theme.surfaces.bg,
  viewportFit: "cover",
};

export default async function RootLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  const user = await getCurrentUser();
  const brand = user ? await loadOrganizationBrand(user.organizationId) : null;
  const nav = navigationForUser(user);
  const mobileNav = mobileNavigationForUser(user, nav);
  const userLabel = user ? displayNameFor(user.fullName ?? user.email) : null;

  return (
    <html lang="en">
      <body
        className="min-h-screen page-backdrop"
        data-pixel-default-palette={!user || user.organizationId === DEFAULT_ORGANIZATION_ID ? true : undefined}
        style={brand ? organizationThemeStyle(brand) : undefined}
      >
        <AuthSessionHandler />
        <DownloadSessionBoundary enabled={process.env.PHOTO_FINALS_RESUMABLE_ENABLED === '1'} />
        <PwaClient userId={user?.userId ?? null} />
        <header className="site-header relative z-[150] border-b border-white/5">
          <div className="site-header-inner mx-auto flex max-w-6xl items-center justify-between gap-3 px-6 py-4">
            {user?.role === "admin" ? (
              <MobileAdminBrand
                name={brand?.name ?? "Pixel Blaster Booking"}
                logoUrl={brand?.logoUrl ?? null}
              />
            ) : null}
            <Link
              href={homeHrefForUser(user)}
              className={`site-brand-link min-w-0 shrink items-center gap-2 font-semibold ${
                user?.role === "admin" ? "hidden md:flex" : "flex"
              }`}
            >
              <span className="site-brand-primary text-white">
                Pixel Blaster
              </span>
              <span className="site-brand-accent text-brand-light">
                Booking
              </span>
              {userLabel ? (
                <span className="site-user-label min-w-0 truncate text-sm font-medium text-realtor-muted">
                  — {userLabel}
                </span>
              ) : null}
            </Link>
            <nav className="site-nav hidden shrink-0 items-center gap-x-4 gap-y-2 text-sm text-ink-muted md:flex md:gap-6">
              {nav.map((item) =>
                item.external ? (
                  <a
                    key={item.href}
                    href={item.href}
                    className="hover:text-white"
                  >
                    {item.label}
                  </a>
                ) : (
                  <Link
                    key={item.href}
                    href={item.href}
                    className="hover:text-white"
                  >
                    {item.label}
                  </Link>
                ),
              )}
              {user ? (
                <form action={signOut} data-pixel-logout>
                  <button type="submit" className="hover:text-white">
                    Sign out
                  </button>
                </form>
              ) : null}
            </nav>
            <div className="relative z-[160] shrink-0 md:hidden">
              <SiteHeaderMobileMenu
                label={userLabel ?? "Site"}
                items={mobileNav}
                signOutAction={user ? signOut : undefined}
                avatarUrl={user?.profilePhotoUrl ?? null}
              />
            </div>
          </div>
        </header>
        <main className="site-main mx-auto max-w-6xl px-6 py-12">
          {children}
        </main>
        <footer className="site-footer mt-24 border-t border-white/5">
          <div className="mx-auto flex max-w-6xl flex-col items-start justify-between gap-2 px-6 py-8 text-xs text-ink-muted md:flex-row md:items-center">
            <p>
              © {new Date().getFullYear()} Pixel Blaster Media · Hamilton, ON ·
              Greater Toronto Area
            </p>
            <p>
              Platform beta —{" "}
              <span className="text-ink-muted/70">
                booking, delivery, and listing tools
              </span>
            </p>
          </div>
        </footer>
      </body>
    </html>
  );
}

function MobileAdminBrand({
  name,
  logoUrl,
}: {
  name: string;
  logoUrl: string | null;
}) {
  return (
    <Link
      href="/admin/calendar"
      className="flex min-w-0 items-center gap-2.5 md:hidden"
    >
      <span
        aria-hidden="true"
        className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border border-realtor-primary/15 bg-white bg-contain bg-center bg-no-repeat text-[11px] font-bold text-realtor-primary shadow-sm"
        style={logoUrl ? { backgroundImage: `url(${logoUrl})` } : undefined}
      >
        {!logoUrl ? initialsForOrganization(name) : null}
      </span>
      <span className="truncate text-sm font-semibold text-realtor-text">
        {name}
      </span>
    </Link>
  );
}

function navigationForUser(
  user: Awaited<ReturnType<typeof getCurrentUser>>,
): SiteNavItem[] {
  if (user?.role === "admin") {
    return [
      { href: "/admin/today", label: "Today" },
      { href: "/admin/calendar", label: "Calendar" },
      { href: "/admin/bookings", label: "Jobs" },
      { href: "/admin/realtors", label: "Realtors" },
      { href: "/admin/settings", label: "Settings" },
    ];
  }

  if (user?.role === "realtor") {
    return [
      { href: "/portal", label: "My listings" },
      { href: "/portal/book", label: "Book" },
    ];
  }

  return [
    { href: "/auth/sign-in", label: "Log in" },
    { href: "/book", label: "Book" },
    {
      href: "/auth/sign-in?audience=realtor&next=%2Fportal",
      label: "Realtor portal",
    },
    {
      href: "https://www.pixelblastermedia.com",
      label: "Main Site ↗",
      external: true,
    },
  ];
}

function mobileNavigationForUser(
  user: Awaited<ReturnType<typeof getCurrentUser>>,
  defaultNavigation: SiteNavItem[],
): SiteNavItem[] {
  if (user?.role !== "admin") return defaultNavigation;
  return [
    { href: "/admin/inbox", label: "Inbox" },
    { href: "/admin/iguide", label: "iGUIDE" },
    { href: "/admin/settings", label: "Settings" },
  ];
}

function homeHrefForUser(user: Awaited<ReturnType<typeof getCurrentUser>>) {
  if (user?.role === "admin") return "/admin/today";
  if (user?.role === "realtor") return "/portal";
  return "/";
}

function displayNameFor(nameOrEmail: string): string {
  const clean = nameOrEmail.trim();
  if (!clean.includes("@")) return clean;
  return clean.split("@")[0]?.replace(/[._-]+/g, " ") ?? clean;
}
