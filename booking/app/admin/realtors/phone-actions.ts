"use server";

import { revalidatePath } from "next/cache";
import { requireAdmin } from "@/lib/auth/require-admin";
import { methodsEnabled } from "@/lib/realtors/sign-in-methods";
import { getServiceSupabase } from "@/lib/supabase/server";

export type ReviewState = { success?: string; error?: string };

export async function reviewPhoneRequest(_: ReviewState, form: FormData): Promise<ReviewState> {
  const admin = await requireAdmin();
  const requestId = String(form.get("request") ?? "");
  const decision = form.get("decision");
  if (!methodsEnabled() || !/^[a-f\d]{8}-(?:[a-f\d]{4}-){3}[a-f\d]{12}$/i.test(requestId) ||
      (decision !== "approve" && decision !== "decline")) {
    return {error:"Invalid request. Refresh the page and try again."};
  }
  if (decision === "approve" && form.get("confirmed") !== "on") {
    return {error:"Confirm the number with the realtor before approving it."};
  }

  try {
    // The browser never supplies a profile, organization, or number to activate.
    const {data, error} = await getServiceSupabase().rpc("review_realtor_phone", {
      p_org:admin.organizationId, p_reviewer:admin.userId, p_request:requestId, p_approve:decision === "approve",
    });
    if (error) return {error:"Couldn’t review the request. Refresh and try again."};
    revalidatePath("/admin/realtors");
    revalidatePath("/portal/account");
    if (data === "unavailable") {
      return {error:"This number is already in use or the account has reached its contact limit. Check with the realtor before continuing."};
    }
    if (data === "approved") return {success:"Approved. The realtor can sign in with this number and their existing password."};
    if (data === "declined") return {success:"Request declined. The realtor can see your decision in Account settings."};
    return {error:"This request is no longer available. Refresh to check the current list."};
  } catch {
    return {error:"Couldn’t confirm the result. Refresh to check the current list."};
  }
}
