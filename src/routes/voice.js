"use strict";
/* Community voice rooms (Discord-like): WebRTC peer-to-peer mesh signalling.
   Audio goes phone-to-phone (no media server, no cost). This router only
   relays small signalling messages (offer/answer/ICE) and room presence.
   Honest limits: mesh works well up to ~8 people; some mobile networks need
   a TURN relay (paid) which is not configured yet, so a few joins may fail
   to connect audio. Presence/signals are in-memory: a server restart drops
   rooms, clients simply rejoin. */

const express = require("express");
const db = require("../db");
const { required } = require("../auth");
const { sendCallPush } = require("../fcm");

const router = express.Router();
const MAX_PEERS = 8;
const PRESENCE_MS = 20000; // peer is gone if no heartbeat for 20s
const rooms = new Map(); // serverId -> Map(peerId -> {userId,name,handle,muted,lastSeen,queue:[]})

function room(id) {
  if (!rooms.has(id)) rooms.set(id, new Map());
  return rooms.get(id);
}
function prune(r) {
  const t = Date.now();
  for (const [pid, p] of r) if (t - p.lastSeen > PRESENCE_MS) r.delete(pid);
}
function participants(r) {
  return [...r.entries()].map(([peerId, p]) => ({
    peerId, userId: p.userId, name: p.name, handle: p.handle, avatar: p.avatar || "", muted: !!p.muted,
  }));
}
async function canJoin(req, serverId) {
  const s = await db.prepare("SELECT * FROM servers WHERE id=?").get(serverId);
  if (!s) return { error: "Community not found", status: 404 };
  if (s.owner_id === req.user.id) return { server: s };
  const m = await db.prepare("SELECT 1 AS x FROM server_members WHERE server_id=? AND user_id=?").get(serverId, req.user.id);
  if (m || s.is_public) return { server: s };
  return { error: "This community is private", status: 403 };
}
const peerIdOf = (req) => String((req.body && req.body.peerId) || "").slice(0, 64);

// POST /api/voice/:serverId/join {peerId}
router.post("/voice/:serverId/join", required, async (req, res) => {
  const peerId = peerIdOf(req);
  if (!peerId) return res.status(400).json({ ok: false, error: "peerId required" });
  const chk = await canJoin(req, req.params.serverId);
  if (chk.error) return res.status(chk.status).json({ ok: false, error: chk.error });
  const r = room(String(req.params.serverId));
  prune(r);
  // one live peer per account: drop the same user's older peer
  for (const [pid, p] of r) if (p.userId === req.user.id && pid !== peerId) r.delete(pid);
  if (!r.has(peerId) && r.size >= MAX_PEERS)
    return res.status(409).json({ ok: false, error: "Voice room is full (max " + MAX_PEERS + " people for now)" });
  const meUser = await db.prepare("SELECT id, name, handle, avatar_url FROM users WHERE id=?").get(req.user.id);
  r.set(peerId, {
    userId: req.user.id,
    name: (meUser && meUser.name) || req.user.name || "Member",
    handle: (meUser && meUser.handle) || req.user.handle || "",
    avatar: (meUser && meUser.avatar_url) || "",
    muted: false,
    lastSeen: Date.now(),
    queue: (r.get(peerId) || {}).queue || [],
  });
  res.json({ ok: true, participants: participants(r), maxPeers: MAX_PEERS });
});

// POST /api/voice/:serverId/signal {peerId, to, type, data}
router.post("/voice/:serverId/signal", required, async (req, res) => {
  const peerId = peerIdOf(req);
  const to = String((req.body && req.body.to) || "").slice(0, 64);
  const type = String((req.body && req.body.type) || "");
  if (!peerId || !to || !["offer", "answer", "ice"].includes(type))
    return res.status(400).json({ ok: false, error: "Bad signal" });
  const r = room(String(req.params.serverId));
  prune(r);
  const me = r.get(peerId);
  if (!me || me.userId !== req.user.id) return res.status(403).json({ ok: false, error: "Join the voice room first" });
  me.lastSeen = Date.now();
  const target = r.get(to);
  if (target) {
    if (target.queue.length < 200) target.queue.push({ from: peerId, type, data: req.body.data || null });
  }
  res.json({ ok: true, delivered: !!target });
});

// POST /api/voice/:serverId/poll {peerId, muted} -> {participants, signals}
router.post("/voice/:serverId/poll", required, async (req, res) => {
  const peerId = peerIdOf(req);
  const r = room(String(req.params.serverId));
  prune(r);
  const me = r.get(peerId);
  if (!me || me.userId !== req.user.id)
    return res.json({ ok: true, joined: false, participants: participants(r), signals: [] });
  me.lastSeen = Date.now();
  if (typeof req.body.muted === "boolean") me.muted = req.body.muted;
  const signals = me.queue.splice(0, me.queue.length);
  res.json({ ok: true, joined: true, participants: participants(r), signals });
});

// POST /api/voice/:serverId/leave {peerId}
router.post("/voice/:serverId/leave", required, async (req, res) => {
  const r = room(String(req.params.serverId));
  const me = r.get(peerIdOf(req));
  if (me && me.userId === req.user.id) r.delete(peerIdOf(req));
  res.json({ ok: true, participants: participants(r) });
});

// GET /api/voice/:serverId — who is in the room (for the Join button label)
router.get("/voice/:serverId", required, async (req, res) => {
  const chk = await canJoin(req, req.params.serverId);
  if (chk.error) return res.status(chk.status).json({ ok: false, error: chk.error });
  const r = room(String(req.params.serverId));
  prune(r);
  res.json({ ok: true, participants: participants(r), maxPeers: MAX_PEERS });
});

// POST /api/push/token {token} — register this phone for call ringing push
router.post("/push/token", required, async (req, res) => {
  const token = String((req.body && req.body.token) || "").slice(0, 512);
  if (!token) return res.status(400).json({ ok: false, error: "token required" });
  const now = Date.now();
  const existing = await db.prepare("SELECT id FROM push_tokens WHERE token=?").get(token);
  if (existing) {
    await db.prepare("UPDATE push_tokens SET user_id=?, updated_at=? WHERE token=?")
      .run(req.user.id, now, token);
  } else {
    await db.prepare("INSERT INTO push_tokens (user_id,token,platform,created_at,updated_at) VALUES (?,?,?,?,?)")
      .run(req.user.id, token, "android", now, now);
  }
  res.json({ ok: true });
});

// POST /api/voice/:serverId/invite — notify every community member + owner
router.post("/voice/:serverId/invite", required, async (req, res) => {
  const chk = await canJoin(req, req.params.serverId);
  if (chk.error) return res.status(chk.status).json({ ok: false, error: chk.error });
  const s = chk.server;
  const members = await db.prepare("SELECT user_id FROM server_members WHERE server_id=?").all(s.id);
  const ids = new Set(members.map((m) => m.user_id));
  ids.add(s.owner_id);
  ids.delete(req.user.id);
  const title = "Voice call started in " + (s.name || "your community");
  const body = (req.user.name || "A member") + " invited everyone to the voice room. Open Flox > Spaces > Join voice call.";
  for (const uid of ids) {
    await db.prepare("INSERT INTO notifications (user_id,type,title,body,ref_type,ref_id,created_at) VALUES (?,?,?,?,?,?,?)")
      .run(uid, "voice_call", title, body, "server", s.id, Date.now());
  }
  // WhatsApp-style ringing: high-priority FCM data push wakes closed apps.
  // Fire-and-forget so invite stays fast; in-app banner above is the fallback.
  sendCallPush([...ids], {
    type: "voice_call",
    serverId: String(s.id),
    community: String(s.name || "your community"),
    inviter: String(req.user.name || "A member"),
  }).catch((e) => console.error("call push failed", e.message));
  res.json({ ok: true, invited: ids.size });
});

// POST /api/voice/:serverId/report {reportedUserId, reason} — moderation
router.post("/voice/:serverId/report", required, async (req, res) => {
  const reported = parseInt(req.body && req.body.reportedUserId, 10);
  if (!reported || reported === req.user.id)
    return res.status(400).json({ ok: false, error: "Bad report" });
  await db.prepare("INSERT INTO reports (reporter_id,reported_user_id,server_id,reason,created_at) VALUES (?,?,?,?,?)")
    .run(req.user.id, reported, parseInt(req.params.serverId, 10) || null,
      String((req.body && req.body.reason) || "voice room").slice(0, 200), Date.now());
  res.json({ ok: true });
});

module.exports = { router };
