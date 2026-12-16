"use server";

import { choicesFrom, routingEnabled } from "@/lib/realtors/email-routes";
import { revalidatePath } from "next/cache";
import { requireUser } from "@/lib/auth/require-user";
import { getServiceSupabase } from "@/lib/supabase/server";
import { confirmOwner, finishVerification, methodsEnabled, normalizeMethod, smsReady, startVerification } from "@/lib/realtors/sign-in-methods";

export type MethodState = { challenge?: string; error?: string; success?: string };
const invalid = { error: "We couldn’t verify your account. Check your current password." };
const unavailable = { error: "Account settings are temporarily unavailable. Please try again." };

export async function changeMethod(_: MethodState, form: FormData): Promise<MethodState> {
  const owner = await requireUser("/portal/account");
  if (owner.role !== "realtor" || !methodsEnabled()) return unavailable;
  const action = form.get("action");
  const id = String(form.get("id") ?? "");
  try {
    if (action === "verify") {
      const result = await finishVerification(owner, id, String(form.get("code") ?? "").trim());
      if (result === "unavailable") return {error:"This contact can’t be added. Use a different one or contact our team."};
      if (result !== "verified") return { challenge:id, error:"Check the code or request a new one. Codes expire after 10 minutes." };
      revalidatePath("/portal/account");
      return { success:"Contact verified and saved." };
    }
    if (action !== "start" && action !== "remove" && action !== "cancel-phone") return unavailable;
    if (!await confirmOwner(owner, String(form.get("password") ?? ""))) return invalid;
    if (action === "cancel-phone") {
      const { data, error } = await getServiceSupabase().from("realtor_phone_requests")
        .update({status:"cancelled", phone:null})
        .eq("organization_id", owner.organizationId).eq("profile_id", owner.userId)
        .eq("id", id).in("status", ["pending", "declined"]).select("id");
      revalidatePath("/portal/account");
      revalidatePath("/admin/realtors");
      if (error || data?.length !== 1) return {error:"That request has changed. Check your sign-in numbers."};
      return {success:"Request removed."};
    }
    if (action === "remove") {
      const {data, error} = await getServiceSupabase().from("realtor_login_methods").delete()
        .eq("id", id).eq("organization_id", owner.organizationId).eq("profile_id", owner.userId).select("id");
      if (error || data?.length !== 1) return {error:"Couldn’t remove that contact. Refresh your settings."};
      revalidatePath("/portal/account");
      return {success:"Contact removed."};
    }
    const type = form.get("kind");
    if (type === "notifications" && !routingEnabled()) return unavailable;
    if (type !== "email" && type !== "phone" && type !== "notifications") return unavailable;
    const kind = type === "phone" ? "phone" : "email";
    const value = normalizeMethod(kind, String(form.get("identifier") ?? ""));
    if (!value) return {error:kind === "phone" ? "Enter a 10-digit Canadian or US phone number." : "Enter a valid email address."};
    if (value === owner.email.toLowerCase() || (kind === "phone" && value === normalizeMethod("phone", owner.phone ?? ""))) {
      return {error:"That’s already a primary contact on this account."};
    }
    if (kind === "phone" && !smsReady()) {
      const {data, error} = await getServiceSupabase().rpc("request_realtor_phone", {
        p_org: owner.organizationId, p_owner: owner.userId, p_phone: value,
      });
      if (error) return unavailable;
      if (data === "existing") return {error:"You can already sign in with that number."};
      if (data === "limited") return {error:"Too many requests. Please try again in an hour."};
      if (data === "full") return {error:"Remove an unused contact or cancel a request before adding another."};
      if (data !== "requested" && data !== "pending") return unavailable;
      revalidatePath("/portal/account");
      revalidatePath("/admin/realtors");
      return {success: data === "pending" ? "That number is already awaiting review." :
        "Request sent. Keep using your current sign-in until we confirm the new number with you."};
    }
    const challenge = await startVerification(owner, kind, value, type !== "notifications");
    if (!challenge) return {error:"We couldn’t send a code. Wait a minute before trying again or contact our team."};
    return { challenge };
  } catch {
    return unavailable;
  }
}

export async function saveChoices(_: MethodState, form: FormData): Promise<MethodState> {
  const owner = await requireUser("/portal/account");
  if (owner.role !== "realtor" || !methodsEnabled() || !routingEnabled()) return unavailable;
  try {
    const choices = choicesFrom(form);
    if (!await confirmOwner(owner, String(form.get("password") ?? ""))) return invalid;
    const {data, error} = await getServiceSupabase().rpc("save_realtor_preferences", {
      p_org:owner.organizationId, p_owner:owner.userId, p_choices:choices,
    });
    if (error || data !== true) return {error:"Couldn’t save. Refresh to check your verified addresses."};
    revalidatePath("/portal/account");
    return {success:"Email preferences saved for future messages and new invoices."};
  } catch {
    return unavailable;
  }
}
