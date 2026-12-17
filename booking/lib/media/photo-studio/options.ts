// Shared between the gallery picker and the server's strict request parser.
export const PHOTO_STUDIO_STYLES = [
  "Warm modern", "Scandinavian", "Contemporary", "Traditional",
] as const;
export const ROOM_TYPES = [
  "Living room", "Bedroom", "Dining room", "Home office", "Family room",
] as const;
export type Room = (typeof ROOM_TYPES)[number];
export type Style = (typeof PHOTO_STUDIO_STYLES)[number];
