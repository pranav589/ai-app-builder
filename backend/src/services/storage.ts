import {
  DeleteObjectsCommand,
  GetObjectCommand,
  PutObjectCommand,
  S3Client,
} from "@aws-sdk/client-s3";
import { getSignedUrl } from "@aws-sdk/s3-request-presigner";

const clientFor = (prefix: string) =>
  new S3Client({
    endpoint: process.env[`${prefix}_ENDPOINT`],
    region: process.env[`${prefix}_REGION`],
    forcePathStyle: true,
    // Backblaze B2 rejects the checksums the SDK adds to every request by default.
    requestChecksumCalculation: "WHEN_REQUIRED",
    responseChecksumValidation: "WHEN_REQUIRED",
    credentials: {
      accessKeyId: process.env[`${prefix}_ACCESS_KEY_ID`]!,
      secretAccessKey: process.env[`${prefix}_SECRET_ACCESS_KEY`]!,
    },
  });

const s3 = clientFor("S3");
const Bucket = process.env.S3_BUCKET!;

// The Tendril app is bigger than the 50 MB a Supabase object can be, so it can live in a bucket of its own (R2, S3 ...):
// set RELEASES_* like S3_*. Unset, it shares the main bucket.
const releases = process.env.RELEASES_BUCKET ? { s3: clientFor("RELEASES"), Bucket: process.env.RELEASES_BUCKET } : { s3, Bucket };

export async function putObject(key: string, body: Buffer, contentType: string, contentEncoding?: "gzip") {
  await s3.send(new PutObjectCommand({ Bucket, Key: key, Body: body, ContentType: contentType, ContentEncoding: contentEncoding }));
}

export async function getObjectText(key: string): Promise<string> {
  const res = await s3.send(new GetObjectCommand({ Bucket, Key: key }));
  return res.Body!.transformToString();
}

export async function getObjectBuffer(key: string): Promise<Buffer> {
  const res = await s3.send(new GetObjectCommand({ Bucket, Key: key }));
  return Buffer.from(await res.Body!.transformToByteArray());
}

/** The object parsed as JSON, or null when it doesn't exist or isn't JSON (e.g. a file older builds never wrote). */
export async function getObjectJson<T>(key: string): Promise<T | null> {
  try {
    return JSON.parse(await getObjectText(key)) as T
  } catch {
    return null
  }
}

export async function deleteObjects(keys: string[]) {
  if (!keys.length) return;
  await s3.send(
    new DeleteObjectsCommand({ Bucket, Delete: { Objects: keys.map((Key) => ({ Key })), Quiet: true } })
  );
}

export function signedDownloadUrl(key: string, expiresInSeconds = 3600) {
  return getSignedUrl(s3, new GetObjectCommand({ Bucket, Key: key }), { expiresIn: expiresInSeconds });
}

export async function putRelease(key: string, body: Buffer, contentType: string) {
  await releases.s3.send(new PutObjectCommand({ Bucket: releases.Bucket, Key: key, Body: body, ContentType: contentType }));
}

/** A file in the releases bucket, or null when there is none. */
export async function getRelease(key: string): Promise<Buffer | null> {
  try {
    const out = await releases.s3.send(new GetObjectCommand({ Bucket: releases.Bucket, Key: key }));
    return Buffer.from(await out.Body!.transformToByteArray());
  } catch (err) {
    // S3-compatible stores differ on a missing key: NoSuchKey, NotFound, or only a 404 status.
    const { name, $metadata } = err as { name?: string; $metadata?: { httpStatusCode?: number } };
    if (name === "NoSuchKey" || name === "NotFound" || $metadata?.httpStatusCode === 404) return null;
    throw err;
  }
}

export function signedReleaseUrl(key: string, expiresInSeconds = 3600) {
  return getSignedUrl(releases.s3, new GetObjectCommand({ Bucket: releases.Bucket, Key: key }), { expiresIn: expiresInSeconds });
}
