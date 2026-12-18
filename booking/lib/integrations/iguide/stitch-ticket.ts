import { createHash, createHmac, createPrivateKey, sign } from "node:crypto";

// A domain-separated Ed25519 seed. The relay only needs the public verification key.
// The original secret still protects the private work-order receipt with AES-GCM.
export function stitchSigningKey(hex: string) {
  if (!/^[0-9a-f]{64}$/i.test(hex)) throw Error("Invalid scan configuration.");
  const seed = createHmac("sha256", Buffer.from(hex, "hex"))
    .update("pbm:stitch-part:ed25519:v1")
    .digest();
  return createPrivateKey({
    key: Buffer.concat([Buffer.from("302e020100300506032b657004220420", "hex"), seed]),
    format: "der",
    type: "pkcs8",
  });
}

export function signStitchPart(url: string, size: number, digest: string, secret: string) {
  const destination = createHash("sha256").update(url).digest("hex");
  const payload = ["v1", Date.now() + 600_000, size, destination, digest].join(".");
  return (
    payload + "." + sign(null, Buffer.from(payload), stitchSigningKey(secret)).toString("base64url")
  );
}
