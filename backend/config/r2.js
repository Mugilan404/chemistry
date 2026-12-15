const crypto = require("crypto");
const path = require("path");
const {
  DeleteObjectCommand,
  GetObjectCommand,
  PutObjectCommand,
  S3Client
} = require("@aws-sdk/client-s3");
const { getSignedUrl: createSignedUrl } = require("@aws-sdk/s3-request-presigner");

const allowedFolders = new Set(["materials", "images", "questions", "popups", "payments"]);
const allowedExtensions = {
  "application/pdf": [".pdf"],
  "image/jpeg": [".jpg", ".jpeg"],
  "image/png": [".png"],
  "image/webp": [".webp"]
};
let client;

function getR2Config() {
  const {
    R2_ACCOUNT_ID,
    R2_ACCESS_KEY_ID,
    R2_SECRET_ACCESS_KEY,
    R2_BUCKET
  } = process.env;
  const missing = [
    ["R2_ACCOUNT_ID", R2_ACCOUNT_ID],
    ["R2_ACCESS_KEY_ID", R2_ACCESS_KEY_ID],
    ["R2_SECRET_ACCESS_KEY", R2_SECRET_ACCESS_KEY],
    ["R2_BUCKET", R2_BUCKET]
  ].filter(([, value]) => !value).map(([name]) => name);
  if (missing.length) {
    const error = new Error(`Cloudflare R2 is missing configuration: ${missing.join(", ")}`);
    error.code = "R2_CONFIG_MISSING";
    throw error;
  }

  if (!client) {
    client = new S3Client({
      region: "auto",
      endpoint: `https://${R2_ACCOUNT_ID}.r2.cloudflarestorage.com`,
      credentials: {
        accessKeyId: R2_ACCESS_KEY_ID,
        secretAccessKey: R2_SECRET_ACCESS_KEY
      }
    });
  }

  return { client, bucket: R2_BUCKET, publicBucket: process.env.R2_PUBLIC_BUCKET };
}

function isR2Key(key) {
  return typeof key === "string" &&
    !key.startsWith("/") &&
    !key.includes("..") &&
    allowedFolders.has(key.split("/")[0]);
}

function sanitizeFolderSegment(value) {
  return String(value)
    .normalize("NFKD")
    .replace(/[^a-zA-Z0-9_-]+/g, "_")
    .replace(/^_+|_+$/g, "")
    .slice(0, 100) || "unknown";
}

function getPublicUrl(key) {
  if (!isR2Key(key) || !key.startsWith("popups/")) return null;
  if (!process.env.R2_PUBLIC_BUCKET) {
    const error = new Error("R2_PUBLIC_BUCKET is not configured");
    error.code = "R2_CONFIG_MISSING";
    throw error;
  }
  if (process.env.R2_PUBLIC_BUCKET === process.env.R2_BUCKET) {
    const error = new Error("R2_PUBLIC_BUCKET must be separate from the private R2_BUCKET");
    error.code = "R2_CONFIG_MISSING";
    throw error;
  }
  const baseUrl = process.env.R2_PUBLIC_URL;
  if (!baseUrl) {
    const error = new Error("R2_PUBLIC_URL is not configured");
    error.code = "R2_CONFIG_MISSING";
    throw error;
  }
  return `${baseUrl.replace(/\/+$/, "")}/${key}`;
}

async function uploadFile(buffer, mimetype, folder, originalName, subfolder = "") {
  if (!Buffer.isBuffer(buffer)) throw new TypeError("Upload content must be a Buffer");
  if (!allowedFolders.has(folder)) throw new Error("Unsupported R2 upload folder");
  const extensions = allowedExtensions[mimetype];
  if (!extensions) throw new Error("Unsupported upload content type");

  const originalExtension = path.extname(path.basename(originalName || "")).toLowerCase();
  if (!extensions.includes(originalExtension)) {
    throw new Error("File extension does not match the upload content type");
  }

  const sourceName = path.basename(originalName).slice(0, -originalExtension.length);
  const safeName = sourceName
    .normalize("NFKD")
    .replace(/[^a-zA-Z0-9_-]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 80) || "file";
  const nestedFolder = String(subfolder).split(/[\\/]+/).filter(Boolean)
    .map(sanitizeFolderSegment).join("/");
  const prefix = [folder, nestedFolder].filter(Boolean).join("/");
  const key = `${prefix}/${Date.now()}-${crypto.randomUUID()}-${safeName}${originalExtension}`;
  const url = getPublicUrl(key);
  const { client: s3, bucket, publicBucket } = getR2Config();
  const uploadBucket = folder === "popups" ? publicBucket : bucket;
  if (!uploadBucket) {
    const error = new Error("R2_PUBLIC_BUCKET is required for public popup images");
    error.code = "R2_CONFIG_MISSING";
    throw error;
  }

  await s3.send(new PutObjectCommand({
    Bucket: uploadBucket,
    Key: key,
    Body: buffer,
    ContentType: mimetype
  }));
  return { key, url };
}

async function deleteFile(key) {
  if (!isR2Key(key)) throw new Error("Invalid R2 object key");
  const { client: s3, bucket, publicBucket } = getR2Config();
  const targetBucket = key.startsWith("popups/") ? publicBucket : bucket;
  if (!targetBucket) throw new Error("R2_PUBLIC_BUCKET is required for public popup images");
  await s3.send(new DeleteObjectCommand({ Bucket: targetBucket, Key: key }));
}

async function getSignedReadUrl(key, expiresIn = 300) {
  if (!isR2Key(key)) throw new Error("Invalid R2 object key");
  const { client: s3, bucket } = getR2Config();
  return createSignedUrl(
    s3,
    new GetObjectCommand({
      Bucket: bucket,
      Key: key,
      ResponseContentDisposition: "inline"
    }),
    { expiresIn }
  );
}

module.exports = {
  deleteFile,
  getPublicUrl,
  getR2Config,
  getSignedReadUrl,
  isR2Key,
  uploadFile
};
