import "server-only";

import { getCredential } from "@/lib/integrations/credentials";
import {
  type OrganizationEmailSettings,
  formatFromAddress,
  getOrganizationEmailSettings,
} from "@/lib/email/settings";

/**
 * Thin Resend wrapper.
 *
 * - Uses Resend's HTTP API directly so we don't need to add the SDK
 *   as a dependency just for one POST.
 * - If RESEND_API_KEY isn't set, sendEmail() becomes a no-op that logs a
 *   warning. This lets the booking form work end-to-end locally before you
 *   wire up Resend (you'll just see the request land in Supabase).
 */

interface SendEmailArgs {
  to: string | string[];
  cc?: string | string[];
  bcc?: string | string[];
  subject: string;
  html: string;
  /** Plain-text fallback. Auto-derived from html if omitted. */
  text?: string;
  /** Immutable sender display-name snapshot for durable job replay. */
  fromName?: string;
  /** Complete immutable sender for durable lifecycle retries. Null means unconfigured. */
  fromAddress?: string | null;
  /** Reply-To override; useful so client replies go to your real inbox. */
  replyTo?: string | null;
  /** Stable provider key; outbox reclaim is bounded inside Resend's 24-hour window. */
  idempotencyKey?: string;
  /** Company scope for credentials, sender display name, and reply-to defaults. */
  organizationId: string;
}

export interface SendEmailResult {
  ok: boolean;
  skipped?: boolean;
  id?: string;
  error?: string;
}

export async function sendEmail(args: SendEmailArgs): Promise<SendEmailResult> {
  const [apiKey, settings] = await Promise.all([
    getCredential("resend", "api_key", "RESEND_API_KEY", args.organizationId),
    getOrganizationEmailSettings(args.organizationId),
  ]);
  const baseFrom = process.env.EMAIL_FROM;
  const from =
    args.fromAddress !== undefined
      ? args.fromAddress
      : baseFrom
        ? formatFromAddress(baseFrom, args.fromName ?? settings.fromName)
        : null;
  const replyTo =
    args.replyTo === undefined ? (settings.replyToEmail ?? undefined) : (args.replyTo ?? undefined);

  if (!apiKey || !from) {
    console.warn("[email] send skipped because provider configuration is incomplete");
    return { ok: true, skipped: true };
  }

  return transmit(args, apiKey, from, replyTo);
}

// Resolve the exact organization's configuration *before* billing. Keep the
// transport bound to that configuration for the lifetime of this one attempt.
export async function prepareDeliveryEmail(organizationId: string, settings: OrganizationEmailSettings) {
  const base = process.env.EMAIL_FROM?.trim();
  const valid = (address: string) => /^[^\s<>,;@]+@[^\s<>,;@]+\.[^\s<>,;@]+$/.test(address);
  if (
    !base ||
    /[\r\n]/.test(base + settings.fromName) ||
    (settings.replyToEmail && !valid(settings.replyToEmail))
  )
    return null;
  if (!valid(base.match(/^[^<>]*<([^<>]+)>$/)?.[1]?.trim() ?? base)) return null;
  const apiKey = (await getCredential("resend", "api_key", "RESEND_API_KEY", organizationId))?.trim();
  if (!apiKey || /\s/.test(apiKey)) return null;
  const from = formatFromAddress(base, settings.fromName);
  return (args: Pick<SendEmailArgs, "to" | "cc" | "subject" | "html" | "text" | "idempotencyKey">) =>
    transmit({ ...args, organizationId }, apiKey, from, settings.replyToEmail ?? undefined);
}

async function transmit(
  args: SendEmailArgs,
  apiKey: string,
  from: string,
  replyTo: string | undefined,
): Promise<SendEmailResult> {
  try {
    const res = await fetch("https://api.resend.com/emails", {
      method: "POST",
      signal: AbortSignal.timeout(15_000),
      headers: {
        Authorization: "Bearer " + apiKey,
        "Content-Type": "application/json",
        ...(args.idempotencyKey ? { "Idempotency-Key": args.idempotencyKey } : {}),
      },
      body: JSON.stringify({
        from,
        to: Array.isArray(args.to) ? args.to : [args.to],
        ...(args.cc ? { cc: Array.isArray(args.cc) ? args.cc : [args.cc] } : {}),
        ...(args.bcc ? { bcc: Array.isArray(args.bcc) ? args.bcc : [args.bcc] } : {}),
        subject: args.subject,
        html: args.html,
        text: args.text ?? stripHtml(args.html),
        ...(replyTo ? { reply_to: replyTo } : {}),
      }),
    });

    if (!res.ok) {
      console.error("[email] provider rejected send", { status: res.status });
      return { ok: false, error: `Resend ${res.status}` };
    }

    const json = (await res.json()) as { id?: string };
    return { ok: true, id: json.id };
  } catch {
    console.error("[email] provider request failed");
    return { ok: false, error: "Resend request failed" };
  }
}

function stripHtml(html: string): string {
  return html
    .replace(/<style[\s\S]*?<\/style>/gi, "")
    .replace(/<[^>]+>/g, "")
    .replace(/\s+/g, " ")
    .trim();
}
