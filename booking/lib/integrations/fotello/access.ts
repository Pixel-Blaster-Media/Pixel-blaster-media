import { DEFAULT_ORGANIZATION_ID } from "../../organizations/default.ts";
export function fotelloMode(
  organizationId: string,
  status: string,
  flag = process.env.FOTELLO_BOOKING_EDITOR,
) {
  if (
    organizationId !== DEFAULT_ORGANIZATION_ID ||
    !["confirmed", "shot", "editing"].includes(status)
  )
    return null;
  return flag === "edit" || flag === "review" ? flag : null;
}
