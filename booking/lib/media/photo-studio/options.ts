// Shared between the gallery picker and the server's strict request parser.
export const PHOTO_STUDIO_STYLES = [
  "Warm modern", "Scandinavian", "Contemporary", "Traditional",
  "Modern luxury", "Mid-century modern", "Coastal", "Japandi",
  "Modern farmhouse", "Industrial", "Bohemian", "Art Deco",
] as const;
export const ROOM_TYPES = [
  "Living room", "Bedroom", "Dining room", "Home office", "Family room",
  "Nursery", "Kids’ bedroom", "Basement / rec room", "Kitchen",
  "Patio / backyard", "Condo / open concept", "Home gym", "Luxury primary bedroom",
] as const;
export type Room = (typeof ROOM_TYPES)[number];
export type Style = (typeof PHOTO_STUDIO_STYLES)[number];
export type RoomExample = {
  room: Room; choose(room: Room): void; originalUrl: string;
  style: Style; chooseStyle(style: Style): void;
};

// Only the fixed descriptions below can guide a render. The swatches are
// examples of movable furnishings, never instructions to repaint a property.
export const STYLE_DETAILS: Record<Style, {description: string; colours: [string, string, string]}> = {
  "Warm modern": {
    description: "Soft curves, warm oak and oatmeal linen with terracotta and olive accents.",
    colours: ["#E7D6BC", "#B4522E", "#52664F"],
  },
  Scandinavian: {
    description: "Light birch, slim legs and simple forms with ivory wool and mist blue.",
    colours: ["#F4F1E9", "#DCB98A", "#83A4B6"],
  },
  Contemporary: {
    description: "Sculptural silhouettes, charcoal fabric and pale stone with cobalt accents.",
    colours: ["#41434A", "#E3DFD6", "#35599B"],
  },
  Traditional: {
    description: "Balanced pairs, rolled edges, dark cherry wood and classic burgundy patterns.",
    colours: ["#D7C3A5", "#794639", "#83394A"],
  },
  "Modern luxury": {
    description: "Curved ivory upholstery, dark walnut, veined marble and brushed brass.",
    colours: ["#EFE8DB", "#4D332B", "#BE9457"],
  },
  "Mid-century modern": {
    description: "Low profiles, tapered walnut legs and clean lines with teal and mustard.",
    colours: ["#256766", "#D6992E", "#895335"],
  },
  Coastal: {
    description: "Relaxed white slipcovers, weathered oak, woven textures and ocean blues.",
    colours: ["#F9F6EA", "#89B7C8", "#31547C"],
  },
  Japandi: {
    description: "Low, spare forms in pale ash, flax linen and matte clay with ink accents.",
    colours: ["#D2C3AB", "#AD9178", "#393731"],
  },
  "Modern farmhouse": {
    description: "Generous cream upholstery, rustic trestle forms, muted sage and black iron.",
    colours: ["#EAE2CF", "#91A08B", "#343631"],
  },
  Industrial: {
    description: "Boxy silhouettes, cognac leather, reclaimed wood and exposed black steel legs.",
    colours: ["#A85832", "#403E3C", "#736154"],
  },
  Bohemian: {
    description: "Rounded rattan, layered woven textiles and kilim patterns in clay and ochre.",
    colours: ["#C76950", "#DC9E43", "#936049"],
  },
  "Art Deco": {
    description: "Channel-tufted emerald velvet, curved edges, brass details and geometric patterns.",
    colours: ["#15574E", "#C49B52", "#25252B"],
  },
};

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
