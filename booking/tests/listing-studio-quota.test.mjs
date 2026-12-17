import assert from "node:assert/strict";
import test from "node:test";
import { claimStudioSlot, pilotIncludes, LISTING_STUDIO_CAP, remainingPhotoCredits } from "../lib/listing-studio/quota.ts";

test("pilot allowlist is opt-in, exact, and bound to both tenant and user", () => {
  const a = "00000000-0000-4000-8000-00000000000a";
  const b = "00000000-0000-4000-8000-00000000000b";
  const c = "00000000-0000-4000-8000-00000000000c";
  assert.equal(pilotIncludes(undefined, { organizationId: a, userId: b }), false);
  assert.equal(pilotIncludes(a + ":" + b, { organizationId: a, userId: b }), true);
  assert.equal(pilotIncludes(a + ":" + b, { organizationId: c, userId: b }), false);
  assert.equal(pilotIncludes(a + ":" + b, { organizationId: a, userId: c }), false);
  assert.equal(pilotIncludes(a + ":" + b + "9", { organizationId: a, userId: b }), false);
});

test("only the fixed number of photo reservations succeeds under concurrent requests", async () => {
  const occupied = new Set();
  const claim = async (index) => {
    await Promise.resolve();
    if (occupied.has(index)) return "occupied";
    occupied.add(index);
    return "created";
  };
  const outcomes = await Promise.all(Array.from({ length: 21 }, () => claimStudioSlot("photo", claim)));
  assert.equal(outcomes.filter((v) => v === "ok").length, LISTING_STUDIO_CAP.photo);
  assert.equal(outcomes.filter((v) => v === "limited").length, 21 - LISTING_STUDIO_CAP.photo);
});

test("ambiguous quota write fails closed instead of using another slot", async () => {
  const attempts = [];
  assert.equal(await claimStudioSlot("copy", async (i) => {
    attempts.push(i);
    if (i === 1) return "occupied";
    throw Error("unknown storage outcome");
  }), "unavailable");
  assert.deepEqual(attempts, [1, 2]);
});

test("only a full room can start, including two tabs competing for the last five credits",async()=>{
  const used=new Set([1,2,3,4,5]);
  const claim=async index=>{
    await Promise.resolve();
    if(used.has(index))return "occupied";
    used.add(index);return "created";
  };
  const outcomes=await Promise.all([claimStudioSlot("photo",claim,5),claimStudioSlot("photo",claim,5)]);
  assert.deepEqual(outcomes.sort(),["limited","ok"]);
  assert.deepEqual([...used],[1,2,3,4,5,6]);
  assert.equal(await claimStudioSlot("photo",claim,5),"limited");
  assert.equal(used.size,6);
  for(const bad of [0,-1,1.5,11,NaN])assert.equal(await claimStudioSlot("photo",claim,bad),"unavailable");
  assert.equal(await claimStudioSlot("photo",claim,4),"ok");
  for(let i=0;i<3;i++)assert.equal(await claimStudioSlot("photo",claim),"ok");
  assert.equal(await claimStudioSlot("photo",claim),"limited");
});

test("balance ignores sort order and rejects truncated, foreign, duplicate and missing quota markers",()=>{
  const keys=Array.from({length:10},(_,i)=>"scope/"+(i+1)).sort();
  assert.equal(remainingPhotoCredits("scope/",[],false),10);
  assert.equal(remainingPhotoCredits("scope/",keys,false),0);
  assert.equal(remainingPhotoCredits("scope/",["scope/2","scope/1"],false),8);
  for(const rows of [["scope/1","scope/1"],["scope/2"],["other/1"],[undefined],[...keys,"scope/11"]]){
    assert.equal(remainingPhotoCredits("scope/",rows,false),null);
  }
  for(const flag of [true,undefined])assert.equal(remainingPhotoCredits("scope/",[],flag),null);
});
