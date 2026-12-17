import assert from "node:assert/strict";
import test from "node:test";
import {listingStudioClientPhotoRolloutEnabled as enabled, listingStudioApprovedGallery} from "../lib/listing-studio/client-rollout.ts";
const config={VERCEL_ENV:"production",LISTING_STUDIO_CLIENT_PHOTOS:"true",PHOTO_FINALS_ENABLED:"true",PHOTO_FINALS_ENVIRONMENT:"production",PHOTO_FINALS_PRODUCTION_ACK:"private-resources-schema-runtime-certified-v1",LISTING_STUDIO_CLIENT_OPENAI_API_KEY:"test-key",LISTING_STUDIO_CLIENT_OPENAI_PROJECT_ID:"proj_syntheticTest999"};
test("client rollout fails closed without every explicit production requirement",()=>{
  assert.equal(enabled(config),true);
  for(const key of Object.keys(config)) assert.equal(enabled({...config,[key]:undefined}),false,key);
  assert.equal(enabled({...config,VERCEL_ENV:"preview"}),false);
  assert.equal(enabled({...config,LISTING_STUDIO_CLIENT_OPENAI_API_KEY:" ",OPENAI_API_KEY:"shared-test-key"}),false);
  assert.equal(enabled({...config,OPENAI_API_KEY:"test-key"}),false);
});

test("only the exact approved first gallery is eligible",()=>{
 const scope={organizationId:"00000000-0000-0000-0000-000000000001",bookingId:"00000001-0000-4000-8000-000000000000",propertyId:"00000002-0000-4000-8000-000000000000"};
 const configured={LISTING_STUDIO_APPROVED_GALLERY:Object.values(scope).join(":")};
 assert.equal(listingStudioApprovedGallery(scope,configured),true);
 assert.equal(listingStudioApprovedGallery({...scope,bookingId:"00000003-0000-4000-8000-000000000000"},configured),false);
 assert.equal(listingStudioApprovedGallery(scope,{LISTING_STUDIO_APPROVED_GALLERY:configured.LISTING_STUDIO_APPROVED_GALLERY+","}),false);
 assert.equal(listingStudioApprovedGallery(scope,{}),false);
});
