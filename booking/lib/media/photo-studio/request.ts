import { PHOTO_STUDIO_STYLES, ROOM_TYPES, type Room, type Style } from "./options.ts";

export type StagingSelection = { ids: string[]; room: Room; style: Style };
export type StagingRequest = StagingSelection & { id: string; status: "pending" | "completed" | "declined" };

export function parseSelection(value: unknown, available: readonly string[]): StagingSelection | null {
  if (
    !value ||
    typeof value !== "object" ||
    Array.isArray(value) ||
    Object.keys(value).sort().join(",") !== "ids,room,style"
  )
    return null;
  const { ids, room, style } = value as Record<string, unknown>;
  const selectedRoom = ROOM_TYPES.find((name) => name === room);
  const selectedStyle = PHOTO_STUDIO_STYLES.find((name) => name === style);
  if (
    !selectedRoom ||
    !selectedStyle ||
    !Array.isArray(ids) ||
    ![1, 3, 4, 5].includes(ids.length) ||
    new Set(ids).size !== ids.length ||
    !ids.every((id) => typeof id === "string" && available.includes(id))
  )
    return null;
  return { ids, room: selectedRoom, style: selectedStyle };
}
