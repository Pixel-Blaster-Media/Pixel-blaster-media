import type { Database } from "@/lib/supabase/database.types";

export type Job = Database["public"]["Tables"]["floor_plan_renders"]["Row"];
export type Issue = NonNullable<Job["issue"]>;
export type Review = Pick<
  Job,
  "revision" | "levels" | "completed" | "state" | "issue"
>;
export type Device = {
  revision: string | null;
  state: "disconnected" | "online" | "offline";
};
export type Panel = { job: Review | null; device: Device };

export const reasons: Record<Issue, string> = {
  source: "The PDF isn't ready. Check the original iGUIDE plan and retry.",
  unsupported:
    "This PDF needs manual layout work. Check its floor pages, wall outlines and scale.",
  render: "Blender could not finish. Check the render computer and retry.",
  storage: "The private images could not be saved. Check storage and retry.",
  timeout: "The render computer stopped responding. Reconnect it and retry.",
  changed: "The source changed. Sync the current iGUIDE and try again.",
};
export const variant = (index: number) =>
  index % 2 === 0 ? "Standard" : "Premium";
export function validLevels(input: unknown): input is string[] {
  return (
    Array.isArray(input) &&
    input.length > 0 &&
    input.length <= 8 &&
    input.every(
      (name) =>
        typeof name === "string" &&
        /^[A-Za-z0-9][A-Za-z0-9 .()_-]{0,47}$/.test(name),
    )
  );
}
