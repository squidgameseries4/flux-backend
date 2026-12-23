"use strict";
/* Flox backend — Express server. */

const express = require("express");
const cors = require("cors");
const path = require("path");

require("./db"); // creates schema
const db = require("./db");
const { UPLOAD_DIR } = require("./uploads");
const { PLATFORMS, parseSocials } = require("./routes/auth");

const app = express();
app.use(cors());
app.use(express.json({ limit: "2mb" }));

/* Gzip JSON/HTML responses (feed was 55 KB uncompressed). No new dependency:
   intercept res.send/res.json bodies over 1 KB when the client accepts gzip. */
const zlib = require("zlib");
app.use((req, res, next) => {
  if (!/\bgzip\b/.test(req.headers["accept-encoding"] || "")) return next();
  const send = res.send.bind(res);
  res.send = (body) => {
    if (typeof body === "string" && body.length > 1024 && !res.get("Content-Encoding")) {
      const gz = zlib.gzipSync(body);
      if (!res.get("Content-Type")) res.set("Content-Type", body.trimStart().startsWith("<") ? "text/html; charset=utf-8" : "application/json; charset=utf-8");
      res.set("Content-Encoding", "gzip");
      res.set("Content-Length", gz.length);
      res.set("Vary", "Accept-Encoding");
      return send(gz);
    }
    return send(body);
  };
  next();
});

// uploaded media
app.use("/uploads", express.static(UPLOAD_DIR, { maxAge: "7d" }));

app.get("/api/health", (req, res) => res.json({ ok: true, app: "flux-backend", version: "1.0.0" }));

// admin dashboard website
app.get("/admin", (req, res) => res.sendFile(path.join(__dirname, "admin.html")));

// privacy policy (Play Store listing)
app.get("/privacy", (req, res) => res.sendFile(path.join(__dirname, "privacy.html")));

// KGF Traders member portal (sign up / log in / redeem) — same-origin account pages
app.get("/portal", (req, res) => res.sendFile(path.join(__dirname, "portal.html")));

app.use("/api/auth", require("./routes/auth").router);
app.use("/api/qbk", require("./routes/qbk").router);
app.use("/api", require("./routes/content").router);
app.use("/api", require("./routes/engage").router);
app.use("/api", require("./routes/spaces").router);
app.use("/api", require("./routes/voice").router);
app.use("/api", require("./routes/misc").router);
app.use("/api", require("./routes/dm").router);
app.use("/api", require("./routes/jobs").router);
app.use("/api", require("./routes/admin").router);

// multer / upload errors -> clean JSON
// eslint-disable-next-line no-unused-vars
app.use((err, req, res, next) => {
  if (err && (err.code === "LIMIT_FILE_SIZE" || /Only video and image/.test(err.message))) {
    const max = process.env.MAX_UPLOAD_MB || "400";
    return res.status(413).json({ ok: false, error: err.code === "LIMIT_FILE_SIZE" ? `File too big (max ${max} MB)` : err.message });
  }
  console.error(err);
  res.status(500).json({ ok: false, error: "Server error" });
});


/* ---------- landing page ---------- */
app.get("/", async (req, res) => {
  const esc = x => String(x ?? "").replace(/[&<>"']/g, m => ({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[m]));
  let chans = [];
  try {
    chans = await db.prepare("SELECT u.*, (SELECT COUNT(*) c FROM subscriptions WHERE channel_id=u.id) sc FROM users u ORDER BY sc DESC, u.created_at DESC LIMIT 12").all();
  } catch (e) {}
  const cards = chans.map(c => {
    const av = c.avatar_url ? `<img src="${esc(c.avatar_url)}" alt="">` : `<div class="cav">${esc((c.name || "?")[0].toUpperCase())}</div>`;
    return `<a class="card" href="/@${esc(c.handle.replace(/^@/, ""))}">${av}<div class="cmeta"><b>${esc(c.name)}</b><span>@${esc(c.handle.replace(/^@/, ""))} \u00b7 ${c.sc} subscribers</span></div></a>`;
  }).join("");
  res.send(`<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Flox \u2014 Watch. Create. Share.</title><style>
*{box-sizing:border-box}body{margin:0;background:#0E0F13;color:#fff;font-family:system-ui,-apple-system,"Segoe UI",Roboto,sans-serif}
.topbar{display:flex;align-items:center;justify-content:space-between;padding:14px 22px;max-width:1100px;margin:auto}
.brand{color:#7C6CF0;font-weight:800;font-size:16px;letter-spacing:.5px;text-decoration:none}
.hero{max-width:1100px;margin:auto;padding:70px 22px 40px;text-align:center}
.hero h1{font-size:clamp(30px,6vw,42px);margin:0 0 12px;line-height:1.15}
.hero h1 span{color:#7C6CF0}
.hero p{color:#9aa0ae;font-size:17px;max-width:560px;margin:0 auto 28px;line-height:1.55}
.cta{display:inline-block;background:#7C6CF0;color:#fff;font-weight:700;padding:14px 34px;border-radius:999px;text-decoration:none;font-size:16px;transition:background .15s,transform .15s}
.cta:hover{background:#8d7ef2}.cta:active{transform:scale(.98)}
.sec{max-width:1100px;margin:auto;padding:30px 22px 60px}
.sec h2{font-size:20px;margin:0 0 18px}
.grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(220px,1fr));gap:16px}
.card{display:flex;gap:12px;align-items:center;background:#17181d;border-radius:12px;padding:14px;text-decoration:none;color:#fff;transition:background .15s,transform .15s;min-width:0}
.card:hover{background:#1e2027;transform:translateY(-1px)}
.card img,.cav{width:52px;height:52px;border-radius:50%;object-fit:cover;flex:none}
.cav{display:grid;place-items:center;background:#7C6CF0;font-weight:800;font-size:22px}
.cmeta{min-width:0}
.card b{display:block;font-size:15px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.card span{display:block;color:#aaa;font-size:13px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;margin-top:2px}
.empty{color:#aaa;text-align:center;padding:34px 20px;background:#131418;border-radius:12px;font-size:14px}
.foot{text-align:center;color:#5b606c;font-size:13px;padding:26px}
</style></head><body>
<div class="topbar"><a class="brand" href="/">FLOX</a></div>
<div class="hero"><h1>Watch. Create. <span>Share.</span></h1>
<p>Flox is a home for creators \u2014 upload videos and shorts, build your channel, and grow your audience.</p>
<a class="cta" href="#channels">Browse channels</a></div>
<div class="sec" id="channels"><h2>Channels</h2><div class="grid">${cards || `<div class="empty">No channels yet \u2014 be the first.</div>`}</div></div>
<div class="foot">\u00a9 2026 Flox</div></body></html>`);
});

// public shareable channel page: /@handle (YouTube-style) and /c/:handle
app.get(["/@:handle","/c/:handle"], async (req, res) => {
  try {
    const handle = String(req.params.handle || "").replace(/^@/, "").slice(0, 40);
    const u = await db.prepare("SELECT * FROM users WHERE lower(handle)=lower(?) OR lower(handle)=lower(?)").get(handle, "@" + handle);
    if (!u) return res.status(404).send("<!doctype html><body style='background:#0E0F13;color:#fff;font-family:sans-serif;display:grid;place-items:center;height:100vh'><h1>Channel not found</h1></body>");
    const esc = x => String(x ?? "").replace(/[&<>"']/g, m => ({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[m]));
    const fmt = n => n >= 1e6 ? (n/1e6).toFixed(1)+"M" : n >= 1e3 ? (n/1e3).toFixed(1)+"k" : String(n);
    const subs = Number((await db.prepare("SELECT COUNT(*) c FROM subscriptions WHERE channel_id=?").get(u.id)).c);
    const videos = await db.prepare("SELECT id,title,file_url,thumb_url,duration,views,created_at FROM videos WHERE user_id=? AND visibility='Public' ORDER BY created_at DESC LIMIT 24").all(u.id);
    const shorts = await db.prepare("SELECT id,caption,file_url,thumb_url,duration,views,created_at FROM shorts WHERE user_id=? AND visibility='Public' ORDER BY created_at DESC LIMIT 24").all(u.id);
    const posts = await db.prepare("SELECT text,created_at FROM posts WHERE user_id=? ORDER BY created_at DESC LIMIT 20").all(u.id);
    const pls = await db.prepare("SELECT id,name FROM playlists WHERE user_id=? ORDER BY created_at DESC LIMIT 12").all(u.id);
    for (const pl of pls) {
      const items = await db.prepare("SELECT target_type,target_id FROM playlist_items WHERE playlist_id=? ORDER BY created_at LIMIT 12").all(pl.id);
      pl.items = [];
      for (const it of items) {
        const isShort = it.target_type === "short";
        const row = await db.prepare("SELECT " + (isShort ? "caption AS title" : "title") + ",thumb_url,file_url,duration,views,created_at FROM " + (isShort ? "shorts" : "videos") + " WHERE id=?").get(it.target_id);
        if (row) pl.items.push(row);
      }
    }
    const fmtDur = s => { s = Math.round(Number(s) || 0); if (s <= 0) return ""; const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), ss = s % 60; return (h ? h + ":" + String(m).padStart(2, "0") : m) + ":" + String(ss).padStart(2, "0"); };
    const ago = ts => { const t = Number(ts) || 0; if (!t) return ""; const s = Math.max(1, Math.floor((Date.now() - t) / 1000)); const one = (n, w) => n + " " + w + (n === 1 ? "" : "s") + " ago"; if (s < 60) return one(s, "second"); const m = Math.floor(s / 60); if (m < 60) return one(m, "minute"); const h = Math.floor(m / 60); if (h < 24) return one(h, "hour"); const d = Math.floor(h / 24); if (d < 30) return one(d, "day"); const mo = Math.floor(d / 30); if (mo < 12) return one(mo, "month"); return one(Math.floor(d / 365), "year"); };
    const meta = v => `${fmt(v.views || 0)} view${Number(v.views || 0) === 1 ? "" : "s"}${ago(v.created_at) ? " &middot; " + ago(v.created_at) : ""}`;
    const thumb = (v, short) => { const d = fmtDur(v.duration); return `<div class="thumb${short ? " st" : ""}" data-src="${esc(v.file_url)}"${v.thumb_url ? ` data-poster="${esc(v.thumb_url)}"` : ""} onclick="play(this)" role="button" aria-label="Play video">${v.thumb_url ? `<img src="${esc(v.thumb_url)}" alt="" loading="lazy">` : `<div class="nothumb">${short ? "Short" : "Video"}</div>`}<span class="playic"><svg width="26" height="26" viewBox="0 0 24 24" fill="#fff"><path d="M8 5.5v13l11-6.5z"/></svg></span>${d ? `<span class="badge">${d}</span>` : ""}</div>`; };
    const vcard = v => `<div class="card">${thumb(v, false)}<b title="${esc(v.title)}">${esc(v.title)}</b><small>${meta(v)}</small></div>`;
    const scard = x => `<div class="card short">${thumb(x, true)}<b title="${esc(x.caption)}">${esc(x.caption)}</b><small>${meta(x)}</small></div>`;
    const pcard = p => `<div class="post"><div class="phead">${avSm}<b>${esc(u.name)}</b></div><p>${esc(p.text)}</p></div>`;
    const av = u.avatar_url ? `<img class="av" src="${esc(u.avatar_url)}" alt="">` : `<div class="av" style="background:#7C6CF0">${esc((u.name||"?")[0].toUpperCase())}</div>`;
    const avSm = u.avatar_url ? `<img class="avsm" src="${esc(u.avatar_url)}" alt="">` : `<div class="avsm" style="background:#7C6CF0">${esc((u.name||"?")[0].toUpperCase())}</div>`;
    const bio = u.bio || "";
    let bioShort = bio;
    if (bio.length > 46) { bioShort = bio.slice(0, 46); const sp = bioShort.lastIndexOf(" "); if (sp > 20) bioShort = bioShort.slice(0, sp); }
    const handlePath = u.handle.startsWith("@") ? u.handle : "@" + u.handle;
    const bioHtml = !bio ? "" : bio.length <= 46 ? `<div class="bio">${esc(bio)}</div>`
      : `<div class="bio"><span class="bshort"><span class="bclip">${esc(bioShort)}</span><a class="more" href="/${esc(handlePath)}/about">...more</a></span></div>`;
    const plHtml = pls.length ? pls.map(pl => `<div class="pl"><div class="plhead"><b>${esc(pl.name)}</b><small>${pl.items.length} videos</small></div>` +
      (pl.items.length ? `<div class="grid">${pl.items.map(vcard).join('')}</div>` : `<div class="empty">Empty playlist.</div>`) + `</div>`).join('')
      : `<div class="empty">No playlists yet.</div>`;
    res.send(`<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${esc(u.name)} on Flox</title><style>
*{box-sizing:border-box;margin:0}body{background:#0E0F13;color:#fff;font-family:system-ui,-apple-system,"Segoe UI",Roboto,sans-serif;-webkit-font-smoothing:antialiased}
.wrap{max-width:1100px;margin:auto;padding:20px 24px 48px}
.topbar{display:flex;align-items:center;justify-content:space-between;padding:12px 24px;max-width:1100px;margin:auto}
.brand{color:#7C6CF0;font-weight:800;font-size:15px;letter-spacing:.5px}
.sharebtn{background:none;border:0;color:#cfd2dc;cursor:pointer;padding:8px;border-radius:50%;transition:background .15s,color .15s}
.sharebtn:hover{background:#26272e;color:#fff}
.banner{width:100%;background:#17181d}.banner img{width:100%;height:clamp(110px,21vw,230px);object-fit:cover;display:block}
.chead{display:flex;gap:20px;align-items:center}
.av{width:104px;height:104px;border-radius:50%;object-fit:cover;display:grid;place-items:center;font-size:40px;font-weight:800;flex:none}
.avsm{width:36px;height:36px;border-radius:50%;object-fit:cover;display:grid;place-items:center;font-size:15px;font-weight:800;flex:none}
.cinfo{flex:1;min-width:0}h1{font-size:clamp(21px,4.5vw,28px);line-height:1.2;font-weight:800;letter-spacing:-.01em}
.mut{color:#aaa;font-size:13.5px;margin-top:5px}
.bio{color:#e6e8ee;font-size:14px;margin-top:10px;line-height:1.55;white-space:pre-wrap;overflow-wrap:break-word;max-width:640px}
.bshort{display:flex;align-items:baseline;gap:8px;max-width:100%}
.bclip{white-space:nowrap;overflow:hidden;text-overflow:ellipsis;min-width:0}
.more{background:none;border:0;color:#aaa;font-weight:700;cursor:pointer;padding:0;font-size:13.5px;text-decoration:none}
.more:hover{color:#fff}
.subbtn{background:#fff;color:#0E0F13;border:0;border-radius:99px;padding:10px 22px;font-weight:700;font-size:14px;cursor:pointer;flex:none;transition:background .15s,transform .15s}
.subbtn:hover{background:#e8e8e8}.subbtn:active{transform:scale(.97)}
.tabs{display:flex;gap:4px;margin-top:22px;border-bottom:1px solid #26272e;overflow-x:auto;scrollbar-width:none;-webkit-overflow-scrolling:touch;-webkit-mask-image:linear-gradient(to right,#000 92%,transparent);mask-image:linear-gradient(to right,#000 92%,transparent)}
.tabs::-webkit-scrollbar{display:none}
.tab{background:none;border:0;color:#aaa;font-size:14.5px;font-weight:600;padding:12px 16px;cursor:pointer;border-bottom:2px solid transparent;margin-bottom:-1px;white-space:nowrap;flex:none;transition:color .15s}
.tab:hover{color:#fff}
.tab.on{color:#fff;border-bottom-color:#fff}
h2{font-size:17px;font-weight:700;margin:28px 0 14px;color:#fff}
.grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(250px,1fr));gap:26px 16px}
.grid.shorts{grid-template-columns:repeat(auto-fill,minmax(160px,1fr));gap:22px 12px}
.card{min-width:0}
.thumb{position:relative;aspect-ratio:16/9;border-radius:12px;overflow:hidden;background:#1c1d23;cursor:pointer}
.thumb.st{aspect-ratio:9/16}
.thumb img{width:100%;height:100%;object-fit:cover;display:block;transition:transform .25s,filter .25s}
.thumb:hover img{transform:scale(1.03);filter:brightness(1.07)}
.thumb video{width:100%;height:100%;display:block;background:#000;object-fit:contain}
.nothumb{position:absolute;inset:0;display:grid;place-items:center;color:#5b606c;font-weight:700;font-size:14px;letter-spacing:.4px;background:linear-gradient(135deg,#1c1d23,#26272e)}
.playic{position:absolute;inset:0;display:grid;place-items:center;opacity:0;transition:opacity .2s;pointer-events:none}
.playic svg{background:rgba(0,0,0,.55);border-radius:50%;padding:10px;width:52px;height:52px;box-sizing:border-box}
.thumb:hover .playic{opacity:1}
.badge{position:absolute;right:8px;bottom:8px;background:rgba(0,0,0,.8);color:#fff;font-size:12px;font-weight:600;line-height:1;padding:3px 5px;border-radius:5px;pointer-events:none}
.card b{display:block;font-size:15px;font-weight:600;line-height:1.4;margin-top:10px;display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow:hidden;overflow-wrap:break-word}
.card small{display:block;color:#aaa;font-size:13px;margin-top:4px}
.empty{color:#aaa;padding:30px 20px;text-align:center;background:#131418;border-radius:12px;font-size:14px}
.pl{margin-bottom:30px}.plhead{margin:26px 0 14px}.plhead b{font-size:17px}.plhead small{color:#aaa;margin-left:8px;font-size:13px}
.post{background:#17181d;border-radius:12px;padding:16px;margin-bottom:12px}.phead{display:flex;align-items:center;gap:10px;margin-bottom:8px}.post p{font-size:14.5px;line-height:1.6;white-space:pre-wrap;overflow-wrap:break-word;color:#e6e8ee}
#toast{position:fixed;left:50%;bottom:26px;transform:translateX(-50%) translateY(20px);background:#26272e;color:#fff;padding:12px 20px;border-radius:99px;font-size:13px;opacity:0;transition:.25s;pointer-events:none;max-width:90vw;text-align:center;z-index:50}
#toast.show{opacity:1;transform:translateX(-50%) translateY(0)}
@media (max-width:600px){
.wrap{padding:14px 16px 40px}
.chead{gap:14px;align-items:flex-start}
.av{width:68px;height:68px;font-size:27px}
.subbtn{padding:8px 16px;font-size:13px;margin-top:2px}
.bio{font-size:13.5px}
.grid{grid-template-columns:1fr;gap:22px}
.grid.shorts{grid-template-columns:repeat(2,1fr);gap:18px 10px}
.tab{padding:11px 12px;font-size:14px}
}
</style></head><body><div class="topbar"><a class="brand" href="/" style="text-decoration:none">FLOX</a><button class="sharebtn" onclick="sharePage()" aria-label="Share channel"><svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="18" cy="5" r="3"/><circle cx="6" cy="12" r="3"/><circle cx="18" cy="19" r="3"/><line x1="8.6" y1="13.5" x2="15.4" y2="17.5"/><line x1="15.4" y1="6.5" x2="8.6" y2="10.5"/></svg></button></div>${u.banner_url?`<div class="banner"><img src="${esc(u.banner_url)}" alt=""></div>`:``}<div class="wrap">
<div class="chead">${av}<div class="cinfo"><h1>${esc(u.name)}</h1><div class="mut"><span style="white-space:nowrap">${esc(u.handle)}</span> &middot; <span style="white-space:nowrap">${fmt(subs)} subscribers</span> &middot; <span style="white-space:nowrap">${videos.length + shorts.length} videos</span></div>${bioHtml}</div><button class="subbtn" onclick="sub()">Subscribe</button></div>
<div class="tabs"><button class="tab on" data-k="home" onclick="tab('home')">Home</button><button class="tab" data-k="videos" onclick="tab('videos')">Videos</button><button class="tab" data-k="shorts" onclick="tab('shorts')">Shorts</button><button class="tab" data-k="playlists" onclick="tab('playlists')">Playlists</button><button class="tab" data-k="posts" onclick="tab('posts')">Posts</button></div>
<div class="pane" id="pane-home"><h2>Latest videos</h2>${videos.length?`<div class="grid">${videos.slice(0,6).map(vcard).join('')}</div>`:'<div class="empty">No videos yet.</div>'}<h2>Shorts</h2>${shorts.length?`<div class="grid shorts">${shorts.slice(0,6).map(scard).join('')}</div>`:'<div class="empty">No shorts yet.</div>'}</div>
<div class="pane" id="pane-videos" style="display:none"><h2>Videos</h2>${videos.length?`<div class="grid">${videos.map(vcard).join('')}</div>`:'<div class="empty">No videos yet.</div>'}</div>
<div class="pane" id="pane-shorts" style="display:none"><h2>Shorts</h2>${shorts.length?`<div class="grid shorts">${shorts.map(scard).join('')}</div>`:'<div class="empty">No shorts yet.</div>'}</div>
<div class="pane" id="pane-playlists" style="display:none">${plHtml}</div>
<div class="pane" id="pane-posts" style="display:none"><h2>Posts</h2>${posts.length?posts.map(pcard).join(''):'<div class="empty">No posts yet.</div>'}</div>
</div><div id="toast"></div>
<script>
function play(el){if(el.dataset.done)return;el.dataset.done='1';var v=document.createElement('video');v.src=el.dataset.src;v.controls=true;v.autoplay=true;v.playsInline=true;if(el.dataset.poster)v.poster=el.dataset.poster;el.innerHTML='';el.appendChild(v);var p=v.play();if(p&&p.catch)p.catch(function(){});}
function tab(k){document.querySelectorAll('.tab').forEach(t=>t.classList.toggle('on',t.dataset.k===k));document.querySelectorAll('.pane').forEach(p=>p.style.display=p.id==='pane-'+k?'':'none');window.scrollTo(0,0);}
function sharePage(){var u=location.href;if(navigator.share){navigator.share({title:document.title,url:u}).catch(function(){});}else if(navigator.clipboard){navigator.clipboard.writeText(u);var t=document.getElementById('toast');t.textContent='Link copied';t.className='show';setTimeout(function(){t.className='';},2000);}}
function sub(){var t=document.getElementById('toast');t.textContent='Open the Flox app and log in to subscribe to this channel';t.className='show';setTimeout(function(){t.className='';},2600);}
</script></body></html>`);
  } catch (e) { console.error(e); res.status(500).send("Server error"); }
});

// public channel About page: /@handle/about (YouTube-style) and /c/:handle/about
app.get(["/@:handle/about", "/c/:handle/about"], async (req, res) => {
  try {
    const handle = String(req.params.handle || "").replace(/^@/, "").slice(0, 40);
    const u = await db.prepare("SELECT * FROM users WHERE lower(handle)=lower(?) OR lower(handle)=lower(?)").get(handle, "@" + handle);
    if (!u) return res.status(404).send("<!doctype html><body style='background:#0E0F13;color:#fff;font-family:sans-serif;display:grid;place-items:center;height:100vh'><h1>Channel not found</h1></body>");
    const esc = x => String(x ?? "").replace(/[&<>"']/g, m => ({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[m]));
    const handlePath = u.handle.startsWith("@") ? u.handle : "@" + u.handle;
    const socials = parseSocials(u.socials);
    const vViews = Number((await db.prepare("SELECT COALESCE(SUM(views),0) t FROM videos WHERE user_id=?").get(u.id)).t);
    const sViews = Number((await db.prepare("SELECT COALESCE(SUM(views),0) t FROM shorts WHERE user_id=?").get(u.id)).t);
    const totalViews = vViews + sViews;
    const MONTHS = ["Jan","Feb","Mar","Apr","May","Jun","Jul","Aug","Sep","Oct","Nov","Dec"];
    const jd = new Date(Number(u.created_at) || Date.now());
    const joined = "Joined " + jd.getDate() + " " + MONTHS[jd.getMonth()] + " " + jd.getFullYear();
    const ICONS = {
      instagram: '<rect x="3" y="3" width="18" height="18" rx="5"/><circle cx="12" cy="12" r="4"/><circle cx="17.3" cy="6.7" r="1.1" fill="currentColor" stroke="none"/>',
      tiktok: '<path d="M14 4v10.8a3.8 3.8 0 1 1-3.2-3.65"/><path d="M14 4c.35 2.7 2.2 4.55 4.9 4.85"/>',
      facebook: '<path d="M15.5 8.2H18V4.8h-2.5A4.3 4.3 0 0 0 11.2 9v2.3H8.8v3.4h2.4v5.5h3.4v-5.5h2.4l.5-3.4h-2.9V9c0-.5.4-.8.9-.8z" fill="currentColor" stroke="none"/>',
      threads: '<circle cx="12" cy="12" r="3.6"/><path d="M15.6 12v1.6a2.6 2.6 0 0 0 5.2 0V12a8.8 8.8 0 1 0-3.3 7.5"/>',
      youtube: '<rect x="2.8" y="6" width="18.4" height="12.5" rx="3.5"/><path d="M10.4 9.6l4.8 2.65-4.8 2.65z" fill="currentColor" stroke="none"/>',
      x: '<path d="M4.5 4.5l15 15M19.5 4.5l-15 15"/>',
      globe: '<circle cx="12" cy="12" r="8.5"/><path d="M3.5 12h17M12 3.5c2.4 2.3 3.6 5.2 3.6 8.5s-1.2 6.2-3.6 8.5c-2.4-2.3-3.6-5.2-3.6-8.5s1.2-6.2 3.6-8.5z"/>',
      info: '<circle cx="12" cy="12" r="8.5"/><path d="M12 11v5"/><circle cx="12" cy="8" r="1.1" fill="currentColor" stroke="none"/>',
      chart: '<path d="M4 19.5h16"/><path d="M5 15.5l4.5-5 3.5 3L18.5 7"/><path d="M14.8 7h3.7v3.7"/>'
    };
    const icon = k => `<svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" style="flex:none">${ICONS[k] || ICONS.globe}</svg>`;
    const dispUrl = url => url.replace(/^https?:\/\//i, "").replace(/\/$/, "");
    const socIcons = socials.length ? `<div class="socicons">${socials.map(s => `<a class="socbtn" href="${esc(s.url)}" target="_blank" rel="noopener" aria-label="${esc(PLATFORMS[s.platform] || s.platform)}" title="${esc(PLATFORMS[s.platform] || s.platform)}">${icon(s.platform)}</a>`).join("")}</div>` : "";
    const chanDisp = (req.get("host") || "") + "/" + handlePath;
    res.send(`<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${esc(u.name)} — About — Flox</title><style>
*{box-sizing:border-box;margin:0}body{background:#0E0F13;color:#fff;font-family:system-ui,-apple-system,"Segoe UI",Roboto,sans-serif;-webkit-font-smoothing:antialiased}
.abar{display:flex;align-items:center;gap:18px;padding:14px 20px;max-width:760px;margin:auto}
.back{color:#fff;text-decoration:none;font-size:22px;line-height:1;padding:4px}
.aname{font-size:19px;font-weight:700}
.awrap{max-width:760px;margin:auto;padding:6px 24px 56px}
.awrap h2{font-size:21px;font-weight:800;margin:28px 0 14px}
.awrap h2:first-child{margin-top:10px}
.adesc{font-size:15px;line-height:1.65;color:#e9ebf0;white-space:pre-wrap;overflow-wrap:break-word}
.adesc.none{color:#9aa0ab}
.irow{display:flex;align-items:center;gap:16px;padding:11px 0;color:#fff;text-decoration:none;font-size:15px}
.irow.link span{color:#7db3ff}
.irow.link:hover span{text-decoration:underline}
.socicons{display:flex;gap:12px;flex-wrap:wrap;padding:4px 0 8px}
.socbtn{width:46px;height:46px;border-radius:50%;background:#1C1F27;border:1px solid #2E3440;display:grid;place-items:center;color:#fff;text-decoration:none;transition:background .15s}
.socbtn:hover{background:#262A35}
</style></head><body><div class="abar"><a class="back" href="/${esc(handlePath)}" aria-label="Back">&#8592;</a><span class="aname">${esc(u.name)}</span></div><div class="awrap">
<h2>Description</h2>${u.bio ? `<div class="adesc">${esc(u.bio)}</div>` : `<div class="adesc none">No description yet.</div>`}
<h2>More info</h2>
${socIcons}<a class="irow link" href="/${esc(handlePath)}">${icon("globe")}<span>${esc(chanDisp)}</span></a>
<div class="irow">${icon("info")}<span>${joined}</span></div>
<div class="irow">${icon("chart")}<span>${totalViews.toLocaleString("en-US")} views</span></div>
</div></body></html>`);
  } catch (e) { console.error(e); res.status(500).send("Server error"); }
});

app.use((req, res) => res.status(404).json({ ok: false, error: "Not found: " + req.path }));

const PORT = parseInt(process.env.PORT || "3000", 10);
if (require.main === module) {
  db.ready.then(() => app.listen(PORT, () => console.log(`Flox backend listening on http://localhost:${PORT}`)));
}
module.exports = app;
