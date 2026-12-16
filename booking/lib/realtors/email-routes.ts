import "server-only";

import { getServiceSupabase } from "@/lib/supabase/server";

export type Channel = "booking" | "delivery" | "billing" | "delivery_cc";
export type Choice = { channel: Channel; method_id: string };
export interface Routes {
  booking: string;
  delivery: string;
  billing: string;
  copies: string[];
}

export function routingEnabled() {
  return process.env.REALTOR_COMMUNICATION_PREFERENCES === "1";
}

export async function loadChoices(organizationId: string, profileId: string) {
  const {data, error} = await getServiceSupabase().from("realtor_email_preferences")
    .select("channel, method_id").eq("organization_id", organizationId).eq("profile_id", profileId);
  if (error) throw new Error("Email preferences unavailable");
  return data ?? [];
}

// Re-resolve on the server at manual send time. The preview is never authority
// for whose verified address may receive a booking's mail.
export async function bookingRoutes(org: string, booking: string): Promise<Routes | null> {
  const {data, error} = await getServiceSupabase().rpc("booking_email_routes", {p_org:org, p_booking:booking});
  if (error) throw new Error("Could not verify email preferences");
  if (!data) return null;
  const email = (value: unknown): value is string =>
    typeof value === "string" && /^[^\s@,;<>]+@[^\s@,;<>]+\.[^\s@,;<>]+$/.test(value);
  if (typeof data !== "object" || Array.isArray(data) || !email(data.booking) || !email(data.delivery) ||
    !email(data.billing) || !Array.isArray(data.copies) || !data.copies.every(email)) {
    throw new Error("Invalid saved email preferences");
  }
  return {booking:data.booking, delivery:data.delivery, billing:data.billing, copies:data.copies};
}

export function choicesFrom(form: FormData): Choice[] {
  const choices: Choice[] = [];
  for (const channel of ["booking", "delivery", "billing"] as const) {
    const id = form.get(channel);
    if (typeof id !== "string" || form.getAll(channel).length !== 1) throw new Error("Missing choice");
    if (id) choices.push({channel, method_id:id});
  }
  for (const id of new Set(form.getAll("delivery_cc"))) {
    if (typeof id !== "string") throw new Error("Invalid choice");
    if (id !== form.get("delivery")) choices.push({channel:"delivery_cc",method_id:id});
  }
  if (choices.length > 11 || choices.some(c => !/^[0-9a-f-]{36}$/.test(c.method_id))) throw new Error("Invalid choice");
  return choices;
}
