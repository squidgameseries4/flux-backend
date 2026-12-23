"use strict";
/* Firebase Cloud Messaging sender — no new dependency.
   Uses the FCM HTTP v1 API with a Google service-account key read from the
   FCM_SERVICE_ACCOUNT env var (the whole JSON, pasted in Render only —
   never in chat, never in code). If the env var is missing, push is simply
   off and in-app notifications keep working. */

const crypto = require("crypto");
const db = require("./db");

let sa = null;
try {
  if (process.env.FCM_SERVICE_ACCOUNT) sa = JSON.parse(process.env.FCM_SERVICE_ACCOUNT);
} catch (e) {
  console.error("FCM_SERVICE_ACCOUNT is not valid JSON — push disabled");
  sa = null;
}

let cachedToken = null;
let cachedUntil = 0;

function b64url(buf) {
  return Buffer.from(buf).toString("base64").replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

async function accessToken() {
  if (!sa) return null;
  if (cachedToken && Date.now() < cachedUntil - 60000) return cachedToken;
  const now = Math.floor(Date.now() / 1000);
  const header = b64url(JSON.stringify({ alg: "RS256", typ: "JWT" }));
  const claims = b64url(JSON.stringify({
    iss: sa.client_email,
    scope: "https://www.googleapis.com/auth/firebase.messaging",
    aud: "https://oauth2.googleapis.com/token",
    iat: now,
    exp: now + 3600,
  }));
  const signer = crypto.createSign("RSA-SHA256");
  signer.update(header + "." + claims);
  const jwt = header + "." + claims + "." + b64url(signer.sign(sa.private_key));
  const r = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: "grant_type=urn:ietf:params:oauth:grant-type:jwt-bearer&assertion=" + jwt,
  });
  const j = await r.json().catch(() => ({}));
  if (!j.access_token) throw new Error("FCM auth failed: " + JSON.stringify(j).slice(0, 200));
  cachedToken = j.access_token;
  cachedUntil = Date.now() + (j.expires_in || 3600) * 1000;
  return cachedToken;
}

/* Send a high-priority data message (call ringing) to every device of the
   given users. Data-only + HIGH priority is what wakes a closed app so it
   can show the full-screen incoming-call screen. Dead tokens are deleted. */
async function sendCallPush(userIds, data) {
  if (!sa || !userIds.length) return { sent: 0, configured: !!sa };
  const placeholders = userIds.map(() => "?").join(",");
  const rows = await db.prepare(
    `SELECT user_id, token FROM push_tokens WHERE user_id IN (${placeholders})`
  ).all(...userIds);
  if (!rows.length) return { sent: 0, configured: true };
  const token = await accessToken();
  const url = "https://fcm.googleapis.com/v1/projects/" + sa.project_id + "/messages:send";
  let sent = 0;
  await Promise.all(rows.map(async (row) => {
    try {
      const r = await fetch(url, {
        method: "POST",
        headers: { Authorization: "Bearer " + token, "Content-Type": "application/json" },
        body: JSON.stringify({
          message: {
            token: row.token,
            data,
            android: { priority: "HIGH", ttl: "60s" },
          },
        }),
      });
      if (r.ok) { sent++; return; }
      const j = await r.json().catch(() => ({}));
      const status = j && j.error && j.error.status;
      if (status === "UNREGISTERED" || status === "INVALID_ARGUMENT") {
        await db.prepare("DELETE FROM push_tokens WHERE token=?").run(row.token);
      } else {
        console.error("FCM send failed", status || r.status);
      }
    } catch (e) {
      console.error("FCM send error", e.message);
    }
  }));
  return { sent, configured: true };
}

module.exports = { sendCallPush, fcmConfigured: () => !!sa };
