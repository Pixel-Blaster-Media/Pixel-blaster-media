import type { Metadata } from "next";
import {
  ArrowUpRight,
  ChevronDown,
  Download,
  LockKeyhole,
  Mail,
} from "lucide-react";

import { companySignInPath } from "@/lib/platform/company-welcome";

export const metadata: Metadata = {
  title: "Booking help for beta testers",
  robots: { index: false, follow: false },
  referrer: "no-referrer",
};

const steps = [
  [
    "Open your invitation",
    "Choose “Set up my company” within seven days. Use your usual browser.",
  ],
  [
    "Set up your company",
    "Choose a name, booking handle and colours. Keep the sample services or start with an empty catalogue.",
  ],
  [
    "Request a sign-in link",
    "Use your invited email. Open the newest link in the same browser on the same device.",
  ],
];

const questions = [
  [
    "I can’t find my invitation",
    "Search your inbox and Spam or Junk for “Your private beta invitation”. Ask the person who invited you to check the address. If you already finished setup, use company sign-in instead.",
  ],
  [
    "My setup link is unavailable",
    "Open the newest invitation from the original email in your regular browser with cookies enabled. Each link works for one company and expires after seven days. If you haven’t finished setup, ask for a replacement.",
  ],
  [
    "My booking handle is taken",
    "Edit the booking handle under your company name. Try adding your city or a short word, then select “Create my company” again. Your company name can stay the same.",
  ],
  [
    "Setup stopped partway through",
    "If you finished setup in another tab or on another device, use company sign-in with your invited email. Otherwise, retry with the same name, handle, colours and catalogue choice. If you see a reference number, give it to the person who invited you.",
  ],
  [
    "I received a welcome email but can’t sign in",
    "The welcome email opens the request form. Enter the address that received your invitation and select “Email me a sign-in link”. Look for a separate sign-in email and check Spam or Junk. Wait at least one minute between requests.",
  ],
  [
    "My sign-in link opened in another browser",
    "Your setup is saved. Open company sign-in in the browser you want to use. Wait at least one minute after your last request, then request a fresh link. Open the newest link in that same browser on the same device.",
  ],
  [
    "Where do I change prices or hours?",
    "In Settings, open Services & pricing, select Edit details and save your changes. For hours, open Availability and save each day you change. For a trial, use fictional details and leave live integrations disconnected.",
  ],
  [
    "Why is my booking page private?",
    "You can explore your workspace and edit settings while the booking page is closed. When your prices, hours and contact details are ready for customers, ask the person who invited you about activation.",
  ],
];

// Safe to share before sign-in. Never load an invitation or include its token.
export default function BetaHelpPage() {
  return (
    <article className="pixel-app-skin realtor-theme realtor-backdrop mx-auto max-w-5xl py-6 sm:py-10">
      <header className="mb-7 flex flex-wrap items-end justify-between gap-4 border-b border-black/15 pb-6">
        <div>
          <p className="text-xs font-semibold uppercase tracking-[0.18em] text-[#185f48]">
            Private beta
          </p>
          <h1 className="mt-2 text-4xl font-semibold tracking-tight sm:text-5xl">
            Booking help
          </h1>
          <p className="mt-3 max-w-lg text-base leading-6 text-[#505951]">
            Get started with your invitation or pick up where you left off.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
          <a
            href="#troubleshooting"
            className="inline-flex min-h-11 items-center gap-1 text-sm font-semibold text-[#185f48] underline underline-offset-4 lg:hidden"
          >
            Troubleshooting <ChevronDown size={15} aria-hidden />
          </a>
          <a
            href="/beta/booking-quick-start.pdf"
            download="Booking-quick-start.pdf"
            className="inline-flex min-h-11 items-center gap-2 rounded-full border border-black/20 bg-white px-4 text-sm font-semibold text-[#185f48] hover:bg-[#f2f6f3]"
          >
            <Download size={17} aria-hidden />
            Quick start PDF
          </a>
        </div>
      </header>

      <div className="grid items-start gap-7 lg:grid-cols-[minmax(0,0.9fr)_minmax(0,1.5fr)] lg:gap-10">
        <section className="rounded-2xl bg-[#e6f0ea] p-5 sm:p-6">
          <h2 className="text-xl font-semibold tracking-tight text-[#124e3c]">
            Your first visit
          </h2>
          <ol className="mt-5 space-y-5">
            {steps.map(([title, body], index) => (
              <li key={title} className="flex items-start gap-3">
                <span
                  aria-hidden
                  className="flex size-6 shrink-0 items-center justify-center rounded-full bg-[#185f48] text-xs font-bold text-white"
                >
                  {index + 1}
                </span>
                <div>
                  <h3 className="font-semibold">{title}</h3>
                  <p className="mt-1 text-sm leading-5 text-[#414e46]">
                    {body}
                  </p>
                </div>
              </li>
            ))}
          </ol>
          <div className="mt-6 border-t border-[#185f48]/20 pt-5">
            <p className="text-sm">Already set up?</p>
            <a
              href={companySignInPath()}
              className="mt-2 inline-flex min-h-11 w-full items-center justify-center gap-2 rounded-full bg-[#151815] px-3 text-sm font-semibold text-white hover:bg-[#185f48]"
            >
              Company sign-in <ArrowUpRight size={17} aria-hidden />
            </a>
          </div>
        </section>
        <section>
          <h2
            id="troubleshooting"
            className="mb-3 scroll-mt-5 text-2xl font-semibold tracking-tight"
          >
            Troubleshooting
          </h2>
          <div className="divide-y divide-black/10 border-y border-black/10">
            {questions.map(([question, answer]) => (
              <details className="group" key={question}>
                <summary className="flex min-h-14 cursor-pointer list-none items-center justify-between gap-3 py-3 text-base font-semibold hover:text-[#185f48] focus-visible:outline-offset-2 [&::-webkit-details-marker]:hidden">
                  {question}
                  <ChevronDown
                    size={18}
                    aria-hidden
                    className="shrink-0 group-open:rotate-180"
                  />
                </summary>
                <p className="pb-5 pr-4 text-[15px] leading-6 text-[#424c45]">
                  {answer}
                </p>
              </details>
            ))}
          </div>
          <div className="mt-6">
            <h3 className="font-semibold">Still stuck?</h3>
            <p className="mt-1 text-sm leading-6 text-[#424c45]">
              Tell us which step stopped working, your device and your browser.
            </p>
            <a
              href="mailto:info@pixelblastermedia.com?subject=Booking%20beta%20help"
              className="inline-flex min-h-11 items-center gap-2 font-semibold text-[#185f48] underline underline-offset-4"
            >
              <Mail size={17} aria-hidden /> Email support
            </a>
            <p className="flex items-start gap-2 text-sm leading-5 text-[#505951]">
              <LockKeyhole size={15} className="mt-0.5 shrink-0" aria-hidden />
              Keep invitation links, sign-in links and client information out of
              messages and screenshots.
            </p>
          </div>
        </section>
      </div>
    </article>
  );
}
