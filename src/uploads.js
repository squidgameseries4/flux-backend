"use strict";
/* File uploads. Two modes:
   - Local (default): multer -> UPLOAD_DIR, served at /uploads/<file>.
   - Cloud (optional): same multer temp storage, but on upload completion the
     file is streamed to an S3-compatible bucket (Cloudflare R2 / Backblaze B2)
     and the temp file is deleted. Returned URLs are the bucket's public URLs,
     so media survives Render restarts/redeploys (its disk is ephemeral).

   Enable cloud mode with env vars:
     S3_BUCKET, S3_ENDPOINT, S3_ACCESS_KEY, S3_SECRET_KEY, S3_PUBLIC_URL
     (optional: S3_REGION, default "auto"; S3_ACL, default unset — see step 3)
   Example R2 endpoint:  https://<account-id>.r2.cloudflarestorage.com
   Example R2 public URL: https://pub-<hash>.r2.dev   (or a custom domain)
   Example B2 endpoint:   https://s3.us-west-004.backblazeb2.com
   Example B2 public URL: https://f00X.backblazeb2.com/file/<bucket> */

const multer = require("multer");
const path = require("path");
const fs = require("fs");

const UPLOAD_DIR = process.env.UPLOAD_DIR || path.join(__dirname, "..", "uploads");
fs.mkdirSync(UPLOAD_DIR, { recursive: true });

/* Cloud mode is on only when every required S3 variable is present. */
const S3 = !!(process.env.S3_BUCKET && process.env.S3_ENDPOINT &&
  process.env.S3_ACCESS_KEY && process.env.S3_SECRET_KEY);
const S3_PUBLIC = (process.env.S3_PUBLIC_URL || "").replace(/\/$/, "");

let _s3 = null;
function s3Client() {
  if (!_s3) {
    const { S3Client } = require("@aws-sdk/client-s3");
    const { NodeHttpHandler } = require("@smithy/node-http-handler");
    const https = require("https");
    _s3 = new S3Client({
      region: process.env.S3_REGION || "auto",
      endpoint: process.env.S3_ENDPOINT,
      forcePathStyle: true,
      credentials: {
        accessKeyId: process.env.S3_ACCESS_KEY,
        secretAccessKey: process.env.S3_SECRET_KEY,
      },
      requestHandler: new NodeHttpHandler({
        httpsAgent: new https.Agent({
          maxSockets: 50,
          keepAlive: true,
        }),
      }),
    });
  }
  return _s3;
}

const storage = multer.diskStorage({
  destination: (req, file, cb) => cb(null, UPLOAD_DIR),
  filename: (req, file, cb) => {
    const ext = path.extname(file.originalname || "").slice(0, 8) || ".bin";
    const name = Date.now() + "-" + Math.floor(Math.random() * 1e9) + ext;
    cb(null, name);
  },
});

const MAX_MB = parseInt(process.env.MAX_UPLOAD_MB || "400", 10);

const upload = multer({
  storage,
  limits: { fileSize: MAX_MB * 1024 * 1024 },
  fileFilter: (req, file, cb) => {
    if (/^(video|image)\//.test(file.mimetype)) return cb(null, true);
    cb(new Error("Only video and image files are allowed"));
  },
});

/* Persist a multer file and return its public URL. Async: in cloud mode the
   temp file is streamed to the bucket (low memory: streams, not buffers). */
async function fileUrl(req, file, opts) {
  // Faststart optimization for videos: moves moov atom to front so playback
  // starts instantly without downloading the whole file (YouTube does this)
  if (file.mimetype && file.mimetype.startsWith("video/")) {
    try { await faststart(file.path); } catch (e) { /* keep original on failure */ }
  }
  // Thumbnails were stored as ~1 MB PNGs; a feed of 23 meant ~23 MB of thumbs.
  // Shrink thumbs to max 640px wide JPEG (~30-60 KB) before storing.
  if (opts && opts.thumb && file.mimetype && file.mimetype.startsWith("image/")) {
    try {
      const shrunk = await shrinkThumb(file.path);
      if (shrunk) {
        try { fs.unlinkSync(file.path); } catch (e) {}
        file.path = shrunk;
        file.filename = file.filename.replace(/\.[^.]*$/, "") + ".jpg";
        file.mimetype = "image/jpeg";
      }
    } catch (e) { /* keep original on failure */ }
  }
  if (!S3) return "/uploads/" + file.filename;
  try {
    const { PutObjectCommand } = require("@aws-sdk/client-s3");
    await s3Client().send(new PutObjectCommand({
      Bucket: process.env.S3_BUCKET,
      Key: file.filename,
      Body: fs.createReadStream(file.path),
      ContentType: file.mimetype || "application/octet-stream",
      /* Default to public-read so media is accessible; override with S3_ACL env var */
      ACL: process.env.S3_ACL || "public-read",
    }));
    try { fs.unlinkSync(file.path); } catch (e) { /* ignore */ }
    return S3_PUBLIC + "/" + file.filename;
  } catch (e) {
    console.error("[S3] upload failed:", e.message);
    // NEVER return a broken local URL — fail loudly so the app can retry
    // instead of storing a URL that will never load.
    try { fs.unlinkSync(file.path); } catch (e2) { /* ignore */ }
    throw new Error("Upload to storage failed: " + e.message);
  }
}

/* Delete a stored file given the URL returned by fileUrl().
   Handles cloud URLs, local /uploads/ URLs, and not-yet-uploaded temp
   files (the image route rejects with a /uploads/ temp path). Never throws. */
async function deleteFile(url) {
  if (!url) return;
  if (S3 && S3_PUBLIC && url.startsWith(S3_PUBLIC)) {
    try {
      const { DeleteObjectCommand } = require("@aws-sdk/client-s3");
      await s3Client().send(new DeleteObjectCommand({
        Bucket: process.env.S3_BUCKET,
        Key: path.basename(url.split("?")[0]),
      }));
    } catch (e) { /* ignore */ }
    return;
  }
  if (url.startsWith("/uploads/")) {
    try { fs.unlinkSync(path.join(UPLOAD_DIR, path.basename(url))); } catch (e) { /* ignore */ }
  }
}

/* Approximate local bytes used (admin dashboard). null in cloud mode. */
function storageBytes() {
  if (S3) return null;
  let total = 0;
  try {
    for (const f of fs.readdirSync(UPLOAD_DIR)) {
      try { total += fs.statSync(path.join(UPLOAD_DIR, f)).size; } catch (e) { /* ignore */ }
    }
  } catch (e) { /* ignore */ }
  return total;
}

/* Faststart: rearranges MP4 so metadata (moov) is at the front.
   Without this, phones must download the ENTIRE file before playback starts.
   Uses -c copy (no re-encode, just rearrangement — fast). Skips silently if
   ffmpeg is missing or the file isn't a valid video. */
/* Generate a thumbnail from a video file using ffmpeg (1st second frame).
   Returns the thumbnail file path, or null if generation fails. */
function genThumb(videoPath) {
  return new Promise((resolve) => {
    const { execFile } = require("child_process");
    const thumbPath = videoPath + ".thumb.jpg";
    execFile("ffmpeg", ["-y", "-i", videoPath, "-ss", "1", "-vframes", "1", "-q:v", "3", thumbPath],
      { timeout: 30000 }, (err) => {
        if (!err) {
          try { fs.accessSync(thumbPath); resolve(thumbPath); return; } catch (e) {}
        }
        try { fs.unlinkSync(thumbPath); } catch (e) {}
        resolve(null);
      });
  });
}

function shrinkThumb(filePath) {
  return new Promise((resolve) => {
    const { execFile } = require("child_process");
    const out = filePath + ".small.jpg";
    execFile("ffmpeg", ["-y", "-i", filePath, "-vf", "scale='min(640,iw)':-2", "-q:v", "4", out],
      { timeout: 30000 }, (err) => {
        if (!err) {
          try {
            if (fs.statSync(out).size < fs.statSync(filePath).size) { resolve(out); return; }
          } catch (e) {}
        }
        try { fs.unlinkSync(out); } catch (e) {}
        resolve(null);
      });
  });
}

function faststart(filePath) {
  return new Promise((resolve) => {
    const { execFile } = require("child_process");
    const tmp = filePath + ".fast.mp4";
    execFile("ffmpeg", ["-y", "-i", filePath, "-c", "copy", "-movflags", "+faststart", tmp],
      { timeout: 120000 }, (err) => {
        if (!err) {
          try { fs.renameSync(tmp, filePath); } catch (e) {}
        } else {
          try { fs.unlinkSync(tmp); } catch (e) {}
        }
        resolve();
      });
  });
}

module.exports = { upload, fileUrl, deleteFile, storageBytes, UPLOAD_DIR, S3, genThumb };
