import { GetObjectCommand, PutObjectCommand, S3Client } from "@aws-sdk/client-s3"

import { AppBackendError, type AppEnv } from "../contract"
import { CACHE_CONTROL, parseUpload, typeOfKey } from "../uploads"

// The app's files, in the S3 bucket CloudHike Storage gives the project.

function s3(env: AppEnv) {
  if (!env.S3_ENDPOINT || !env.S3_BUCKET || !env.S3_ACCESS_KEY_ID || !env.S3_SECRET_ACCESS_KEY)
    throw new AppBackendError("The app's CloudHike storage isn't ready.", 409)
  return {
    bucket: env.S3_BUCKET,
    client: new S3Client({
      endpoint: env.S3_ENDPOINT,
      region: env.S3_REGION || "auto",
      forcePathStyle: true,
      credentials: { accessKeyId: env.S3_ACCESS_KEY_ID, secretAccessKey: env.S3_SECRET_ACCESS_KEY },
    }),
  }
}

/** Stores a picked file in the app's bucket. `fileUrl` maps the stored key to the URL this server serves it from. */
export async function uploadFile(env: AppEnv, dataUrl: string, fileUrl: (key: string) => string) {
  const { type, body, key } = parseUpload(dataUrl)
  const { client, bucket } = s3(env)
  await client.send(new PutObjectCommand({ Bucket: bucket, Key: key, Body: body, ContentType: type, CacheControl: CACHE_CONTROL }))
  return { url: fileUrl(key) }
}

/** The bytes of a stored file, for serving from our origin. */
export async function readFile(env: AppEnv, key: string) {
  const type = typeOfKey(key)
  const { client, bucket } = s3(env)
  const obj = await client.send(new GetObjectCommand({ Bucket: bucket, Key: key })).catch((e) => {
    if ((e as { name?: string })?.name === "NoSuchKey") throw new AppBackendError("Not found.", 404)
    throw e
  })
  return { body: await obj.Body!.transformToByteArray(), type }
}
