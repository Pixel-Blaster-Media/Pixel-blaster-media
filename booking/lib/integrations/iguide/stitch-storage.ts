import "server-only";

import {
  AbortMultipartUploadCommand,
  CompleteMultipartUploadCommand,
  CreateMultipartUploadCommand,
  ListPartsCommand,
  S3Client,
  UploadPartCommand,
} from "@aws-sdk/client-s3";
import { getSignedUrl } from "@aws-sdk/s3-request-presigner";
import type { StitchPermit } from "./portal-client";
import { SCAN_PART } from "./stitch-file";

export type Transfer = {
  permit: StitchPermit;
  uploadId: string;
  size: number;
  nonce: string;
  expires: number;
  actor: string;
};

export function validStitchPermit(p: StitchPermit | undefined): p is StitchPermit {
  const s = p?.uploadPermit;
  // Fail closed on a change in iGUIDE's documented destination or path.
  return (
    !!s &&
    !!p &&
    typeof p.id === "string" &&
    /^[a-zA-Z0-9_-]{1,100}$/.test(p.id) &&
    s.bucket === "iguides.plntr.ca" &&
    s.key === "stitch-data/" + p.id + "/original.tar" &&
    typeof s.region === "string" &&
    /^[a-z]{2}-[a-z]+-\d$/.test(s.region) &&
    [s.secretAccessKey, s.accessKeyId, s.sessionToken, p.uploadToken].every(
      (item) => typeof item === "string" && item.length > 0 && item.length <= 16384,
    )
  );
}

export function stitchStore(permit: StitchPermit) {
  if (!validStitchPermit(permit)) throw Error("Unexpected upload destination.");
  const { region, bucket, key, accessKeyId, secretAccessKey, sessionToken } = permit.uploadPermit;
  const client = new S3Client({
    region,
    forcePathStyle: true,
    maxAttempts: 1,
    requestChecksumCalculation: "WHEN_REQUIRED",
    credentials: { accessKeyId, secretAccessKey, sessionToken },
  });
  const target = { Bucket: bucket, Key: key };
  const options = () => ({ abortSignal: AbortSignal.timeout(20000) });
  return {
    close() {
      client.destroy();
    },
    async open() {
      const r = await client.send(
        new CreateMultipartUploadCommand({
          ...target,
          ACL: "bucket-owner-full-control",
          ContentType: "application/x-tar",
        }),
        options(),
      );
      if (!r.UploadId) throw Error("No transfer identifier.");
      return r.UploadId;
    },
    async sign(t: Transfer, n: number) {
      if (!Number.isSafeInteger(n) || n < 1 || n > Math.ceil(t.size / SCAN_PART))
        throw Error("Invalid part.");
      const len = Math.min(SCAN_PART, t.size - (n - 1) * SCAN_PART);
      const url = await getSignedUrl(
        client,
        new UploadPartCommand({
          ...target,
          UploadId: t.uploadId,
          PartNumber: n,
          ContentLength: len,
        }),
        { expiresIn: 600 },
      );
      const dest = new URL(url);
      if (
        dest.origin !== "https://s3." + region + ".amazonaws.com" ||
        dest.pathname !== "/" + bucket + "/" + key ||
        !dest.searchParams.get("X-Amz-SignedHeaders")?.split(";").includes("content-length")
      ) {
        throw Error("Unexpected signed upload target.");
      }
      return url;
    },
    async abort(uploadId: string) {
      await client.send(
        new AbortMultipartUploadCommand({ ...target, UploadId: uploadId }),
        options(),
      );
    },
    async parts(t: Transfer) {
      // S3 returns up to 1,000 parts. The application caps this at 512.
      // Use S3's own sizes and ETags. No browser-supplied completion manifest.
      const result = await client.send(
        new ListPartsCommand({ ...target, UploadId: t.uploadId }),
        options(),
      );
      const parts = result.Parts;
      if (result.IsTruncated || !parts || parts.length !== Math.ceil(t.size / SCAN_PART))
        return null;
      return parts.map(({ ETag, PartNumber, Size }, i) => {
        if (!ETag || PartNumber !== i + 1 || Size !== Math.min(SCAN_PART, t.size - i * SCAN_PART))
          throw Error("Incomplete scan.");
        return { ETag, PartNumber };
      });
    },
    async complete(t: Transfer, parts: Array<{ ETag: string; PartNumber: number }>) {
      const result = await client.send(
        new CompleteMultipartUploadCommand({
          ...target,
          UploadId: t.uploadId,
          MultipartUpload: { Parts: parts },
        }),
        options(),
      );
      if (!result.ETag) throw Error("Unconfirmed multipart completion.");
    },
  };
}
