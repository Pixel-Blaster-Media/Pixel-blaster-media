"use server";

import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/lib/supabase/database.types";
import { revalidatePath } from "next/cache";
import { requireAdmin } from "@/lib/auth/require-admin";
import { getServerSupabase } from "@/lib/supabase/server";
import { UUID } from "@/lib/media/finals/manifest";

export async function saveRealtorAccess(
  bookingId: string,
  version: number,
  access: "view" | "download",
  requests: boolean,
) {
  const admin = await requireAdmin();
  if (
    !UUID.test(bookingId) ||
    !Number.isSafeInteger(version) ||
    version < 1 ||
    (access !== "view" && access !== "download") ||
    typeof requests !== "boolean"
  )
    return { error: "Check the booking and access settings." };
  // The SSR adapter predates the installed client generics. Keep this session-bound.
  const db = (await getServerSupabase()) as unknown as SupabaseClient<Database>;
  // RLS, the organization filter and the lifecycle revision all apply to the write.
  const { data, error } = await db
    .from("bookings")
    .update({ realtor_media_access: access, allow_staging_requests: requests })
    .eq("organization_id", admin.organizationId)
    .eq("id", bookingId)
    .neq("status", "cancelled")
    .eq("lifecycle_version", version)
    .select("property_id")
    .maybeSingle<{ property_id: string }>();
  if (error?.code === "23514" && error.message.includes("scheduled release"))
    return { error: "Cancel the scheduled release in Delivery before opening downloads." };
  if (error || !data) return { error: "Couldn’t update access. Refresh the booking and check for changes." };
  revalidatePath("/admin/bookings/" + bookingId);
  revalidatePath("/portal/" + data.property_id);
  revalidatePath("/portal");
  return { ok: true };
}
