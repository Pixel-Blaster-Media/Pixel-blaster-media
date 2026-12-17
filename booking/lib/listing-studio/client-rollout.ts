/** Client launch is separate from the isolated Preview and never falls back to the shared OpenAI key. */
export function listingStudioClientPhotoRolloutEnabled(env: NodeJS.ProcessEnv): boolean {
  const clientKey=env.LISTING_STUDIO_CLIENT_OPENAI_API_KEY?.trim();
  return env.VERCEL_ENV === "production" &&
    env.LISTING_STUDIO_CLIENT_PHOTOS === "true" &&
    env.PHOTO_FINALS_ENABLED === "true" &&
    env.PHOTO_FINALS_ENVIRONMENT === "production" &&
    env.PHOTO_FINALS_PRODUCTION_ACK === "private-resources-schema-runtime-certified-v1" &&
    /^proj_[A-Za-z0-9]{10,64}$/.test(env.LISTING_STUDIO_CLIENT_OPENAI_PROJECT_ID ?? "") &&
    Boolean(clientKey && clientKey !== env.OPENAI_API_KEY?.trim());
}

/** First-run release is one approved organization / booking / property tuple. */
export function listingStudioApprovedGallery(
  scope: {organizationId: string; bookingId: string; propertyId: string},
  env: NodeJS.ProcessEnv = process.env,
): boolean {
  const uuid = /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/;
  return (scope.organizationId === "00000000-0000-0000-0000-000000000001" || uuid.test(scope.organizationId)) &&
    uuid.test(scope.bookingId) && uuid.test(scope.propertyId) &&
    env.LISTING_STUDIO_APPROVED_GALLERY === [scope.organizationId, scope.bookingId, scope.propertyId].join(":");
}
