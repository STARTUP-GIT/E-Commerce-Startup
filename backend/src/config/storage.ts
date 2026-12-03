import { S3Client, PutObjectCommand, HeadObjectCommand, DeleteObjectCommand } from "@aws-sdk/client-s3";
import { getSignedUrl } from "@aws-sdk/s3-request-presigner";
import crypto from "crypto";

const getS3Bucket = (): string | undefined =>
  process.env.S3_BUCKET_NAME || process.env.S3_BUCKET;

const s3 = new S3Client({ region: process.env.AWS_REGION, credentials: process.env.AWS_ACCESS_KEY_ID ? {
  accessKeyId: process.env.AWS_ACCESS_KEY_ID!,
  secretAccessKey: process.env.AWS_SECRET_ACCESS_KEY!
} : undefined });

export const createUploadKey = (filename: string) => {
  const uid = crypto.randomBytes(6).toString("hex");
  const ts = Date.now();
  const safe = filename.replace(/[^a-zA-Z0-9._-]/g, "_").slice(0, 120);
  return `uploads/${new Date().toISOString().slice(0,10)}/${ts}_${uid}_${safe}`;
};

export const getPresignedPutUrl = async (key: string, contentType = "application/octet-stream", expiresIn = 900) => {
  const bucket = getS3Bucket();
  if (!bucket) throw new Error("S3_BUCKET_NAME or S3_BUCKET not configured");
  const cmd = new PutObjectCommand({ Bucket: bucket, Key: key, ContentType: contentType });
  const url = await getSignedUrl(s3, cmd, { expiresIn });
  return url;
};

export const getObjectUrl = (key: string) => {
  const bucket = getS3Bucket();
  if (!bucket || !process.env.AWS_REGION) throw new Error("S3_BUCKET_NAME or AWS_REGION not configured");
  const region = process.env.AWS_REGION;
  return `https://${bucket}.s3.${region}.amazonaws.com/${encodeURIComponent(key)}`;
};

export const isValidS3Key = (value: string) => {
  if (!value) return false;
  if (value.startsWith("uploads/")) return true;
  const bucket = getS3Bucket();
  // allow full S3 URLs
  if (bucket && value.includes(`${bucket}.s3.`)) return true;
  return false;
};

const extractKeyFromUrl = (url: string) => {
  const bucket = getS3Bucket();
  if (!bucket || !process.env.AWS_REGION) return null;
  const region = process.env.AWS_REGION;
  const marker = `${bucket}.s3.${region}.amazonaws.com/`;
  const idx = url.indexOf(marker);
  if (idx === -1) return null;
  return decodeURIComponent(url.slice(idx + marker.length));
};

export const headObjectExists = async (keyOrUrl: string) => {
  if (!keyOrUrl) return false;
  let key = keyOrUrl;
  if (keyOrUrl.startsWith('http')) {
    const extracted = extractKeyFromUrl(keyOrUrl);
    if (!extracted) return false;
    key = extracted;
  }
  if (!key.startsWith('uploads/')) return false;
  try {
    const bucket = getS3Bucket();
    if (!bucket) return false;
    const cmd = new HeadObjectCommand({ Bucket: bucket, Key: key });
    await s3.send(cmd);
    return true;
  } catch (err: any) {
    if (err?.$metadata && err.$metadata.httpStatusCode === 404) return false;
    return false;
  }
};

export const deleteObject = async (keyOrUrl: string) => {
  if (!keyOrUrl) return false;
  try {
    const bucket = getS3Bucket();
    // If S3 configured and matches S3 key/url
    if (bucket) {
      let key = keyOrUrl;
      if (keyOrUrl.startsWith('http')) {
        const extracted = extractKeyFromUrl(keyOrUrl);
        if (extracted) key = extracted;
      }
      if (key.startsWith('uploads/')) {
        const cmd = new DeleteObjectCommand({ Bucket: bucket, Key: key });
        await s3.send(cmd);
        return true;
      }
    }
  } catch {
    // Suppress deletion errors for missing keys
  }
  return false;
};

export default { createUploadKey, getPresignedPutUrl, deleteObject };
