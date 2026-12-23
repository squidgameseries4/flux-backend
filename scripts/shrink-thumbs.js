"use strict";
/* One-time backfill: shrink existing ~1 MB PNG thumbnails to 640px JPEG.
   Run where DATABASE_URL and S3_* env vars exist (Render shell):
     node scripts/shrink-thumbs.js
   New uploads are already shrunk in src/uploads.js; this fixes old rows. */
const fs = require("fs");
const os = require("os");
const path = require("path");
const { execFile } = require("child_process");
const { Pool } = require("pg");
const { S3Client, GetObjectCommand, PutObjectCommand } = require("@aws-sdk/client-s3");

const pool = new Pool({ connectionString: process.env.DATABASE_URL, max: 2 });
const s3 = new S3Client({
  region: process.env.S3_REGION || "auto",
  endpoint: process.env.S3_ENDPOINT,
  forcePathStyle: true,
  credentials: { accessKeyId: process.env.S3_ACCESS_KEY, secretAccessKey: process.env.S3_SECRET_KEY },
});
const PUBLIC = (process.env.S3_PUBLIC_URL || "").replace(/\/$/, "");

function shrink(inPath, outPath) {
  return new Promise((resolve) => {
    execFile("ffmpeg", ["-y", "-i", inPath, "-vf", "scale='min(640,iw)':-2", "-q:v", "4", outPath],
      { timeout: 60000 }, (err) => resolve(!err && fs.existsSync(outPath)));
  });
}

(async () => {
  for (const table of ["videos", "shorts"]) {
    const { rows } = await pool.query(
      `SELECT id, thumb_url FROM ${table} WHERE thumb_url LIKE '%.png%'`);
    console.log(table, rows.length, "PNG thumbs");
    for (const row of rows) {
      const url = String(row.thumb_url).replace(/\s+/g, "");
      const key = path.basename(new URL(url).pathname);
      const tmpIn = path.join(os.tmpdir(), "thumb-in-" + key);
      const tmpOut = tmpIn + ".small.jpg";
      try {
        const obj = await s3.send(new GetObjectCommand({ Bucket: process.env.S3_BUCKET, Key: key }));
        const chunks = [];
        for await (const c of obj.Body) chunks.push(c);
        fs.writeFileSync(tmpIn, Buffer.concat(chunks));
        if (!(await shrink(tmpIn, tmpOut))) { console.log("skip", table, row.id); continue; }
        const newKey = key.replace(/\.[^.]*$/, "") + "-small.jpg";
        await s3.send(new PutObjectCommand({
          Bucket: process.env.S3_BUCKET, Key: newKey,
          Body: fs.createReadStream(tmpOut), ContentType: "image/jpeg",
          ACL: process.env.S3_ACL || "public-read",
        }));
        await pool.query(`UPDATE ${table} SET thumb_url=$1 WHERE id=$2`,
          [PUBLIC + "/" + newKey, row.id]);
        console.log("done", table, row.id,
          fs.statSync(tmpIn).size, "->", fs.statSync(tmpOut).size);
      } catch (e) {
        console.log("fail", table, row.id, e.message);
      } finally {
        try { fs.unlinkSync(tmpIn); } catch (e) {}
        try { fs.unlinkSync(tmpOut); } catch (e) {}
      }
    }
  }
  await pool.end();
})();
