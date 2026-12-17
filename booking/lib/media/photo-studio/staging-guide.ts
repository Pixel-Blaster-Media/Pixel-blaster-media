import {ROOM_DESCRIPTIONS, type Room} from "./options";

// These constraints apply to the reference and every matched view. Positive
// suggestions are for the initial photo only, so a match cannot add new pieces.
const constraints: Record<Room, string> = {
  "Living room": "Keep sightlines and fireplace clearances open.",
  "Bedroom": "Size the bed to the available space. Leave access to closets and exits.",
  "Dining room": "Keep chairs clear of door swings and leave circulation space around the table.",
  "Home office": "Preserve outlets and windows. Do not add built-in cabinetry or wiring.",
  "Family room": "Do not add wall-mounted screens, media wiring or built-ins.",
  "Nursery": "Use a crib with only a firm, flat mattress and fitted sheet. No loose bedding, toys, pillows, bumpers, hanging items or art above the crib. Keep it away from windows, blind cords, heaters and climbable furniture. Do not depict people.",
  "Kids’ bedroom": "Keep beds away from windows, cords and heaters. Avoid raised beds, unstable furniture, identifiable names, people and personal photographs.",
  "Basement / rec room": "Preserve ceiling height, beams, support posts, ductwork, unfinished surfaces and any dampness or damage. Keep egress windows, stairs, panels and utility access clear. Do not imply a bedroom, renovation or extra headroom.",
  "Kitchen": "Preserve all cabinets, countertops, appliances, fixtures, backsplash, outlets and work surfaces. Never add an island, change finishes or cover damage. Keep sinks, cooking surfaces and appliance doors clear. Skip stools if no existing seating space is visible.",
  "Patio / backyard": "Only use removable weather-resistant items on existing level ground, decking or paving. Preserve the landscaping, grass, boundaries, grade, railings, paths, sky and views. Do not add paving, decking, fences, permanent structures, pools, fire features or built-in lighting.",
  "Condo / open concept": "Keep the living and dining zones distinct and in fixed positions relative to the existing kitchen, windows and doors. Preserve circulation to the balcony and kitchen. Never add partitions, an island or a second seating or dining set. Leave a zone out if it is outside the frame or does not fit.",
  "Home gym": "Keep equipment clear of doors and windows. Respect actual ceiling height and clearance for exercise. Do not add mounted racks, mirrors, wall fixtures or permanent flooring.",
  "Luxury primary bedroom": "Keep the bed proportional to the actual room. Leave clearance around it and access to closets and the ensuite. Do not add panelling, built-ins, ceiling fixtures, new finishes or an architectural feature wall.",
};

export function stagingGuide(room: Room, matching: boolean): string {
  const guidance = matching
    ? "Match only the furnishings already visible in the approved reference. Do not introduce new items."
    : "Where space permits, use the following furnishing plan. " + ROOM_DESCRIPTIONS[room];
  return guidance + " " + constraints[room];
}
