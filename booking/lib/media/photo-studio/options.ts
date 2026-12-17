// Shared between the gallery picker and the server's strict request parser.
export const PHOTO_STUDIO_STYLES = [
  "Warm modern", "Scandinavian", "Contemporary", "Traditional",
] as const;
export const ROOM_TYPES = [
  "Living room", "Bedroom", "Dining room", "Home office", "Family room",
  "Nursery", "Kids’ bedroom", "Basement / rec room", "Kitchen",
  "Patio / backyard", "Condo / open concept", "Home gym", "Luxury primary bedroom",
] as const;
export type Room = (typeof ROOM_TYPES)[number];
export type Style = (typeof PHOTO_STUDIO_STYLES)[number];
export type RoomExample = {room: Room; choose(room: Room): void; originalUrl: string};

export const ROOM_DESCRIPTIONS: Record<Room, string> = {
  "Living room": "A sofa, occasional chairs and a coffee table arranged for conversation.",
  "Bedroom": "A bed with simple linens, bedside tables and soft lighting.",
  "Dining room": "A dining table and chairs with space to pull them out.",
  "Home office": "A desk, a comfortable chair and compact storage.",
  "Family room": "Comfortable seating, a low table and storage for everyday use.",
  "Nursery": "An empty crib, a glider and a low dresser, clear of windows and cords.",
  "Kids’ bedroom": "A low single bed, playful accents and easy-to-reach toy storage.",
  "Basement / rec room": "A lounge and games area with clear access to stairs and utilities.",
  "Kitchen": "Light countertop styling and stools where an existing overhang allows.",
  "Patio / backyard": "Outdoor seating and planters on an existing usable surface.",
  "Condo / open concept": "Coordinated living and dining areas with clear paths between them.",
  "Home gym": "A workout mat, compact bench and free weights with room to move.",
  "Luxury primary bedroom": "An upholstered bed, layered linens and paired nightstands where space permits.",
};
