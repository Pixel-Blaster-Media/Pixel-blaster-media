import {DEFAULT_ORGANIZATION_ID} from '../organizations/default.ts';

const UUID_V4 = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

/** The original Pixel Blaster tenant has one historical non-v4 UUID.
 * Accept it as an organization only, never as an actor, booking or media ID.
 * Storage and SQL still match the exact tenant; this is not authorization.
 */
export function isMediaOrganizationId(value: unknown): value is string {
  return typeof value === 'string' && (value === DEFAULT_ORGANIZATION_ID || UUID_V4.test(value));
}
