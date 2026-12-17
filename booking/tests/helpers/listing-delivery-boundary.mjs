import assert from "node:assert/strict";
import {execFileSync} from "node:child_process";
import {createHash} from "node:crypto";
import {readFileSync} from "node:fs";

const root=new URL("../..",import.meta.url);
const hashes=JSON.parse(readFileSync(new URL("./listing-delivery-ui.json",import.meta.url),"utf8"));
export const deliveryComponents=Object.keys(hashes).filter(path=>![
  "app/admin/bookings/[id]/MediaWorkflow.tsx","app/portal/[propertyId]/page.tsx","app/admin/bookings/[id]/page.tsx","app/admin/bookings/[id]/ListingGallery.tsx",
].includes(path));

// Pin changed files before comparing their pre-delivery versions against
// each earlier release. New components are checked independently.
export function beforeDelivery(path,source) {
  if(!Object.hasOwn(hashes,path))return source;
  assert.equal(createHash("sha256").update(source).digest("hex"),hashes[path],path);
  return deliveryComponents.includes(path)?"":execFileSync("git",["show","479a37e06ed5b1e2adc67d869c4d7ed0ec9a12d6:booking/"+path],{cwd:root,encoding:"utf8"});
}
