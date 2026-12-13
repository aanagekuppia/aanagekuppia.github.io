/* ============================================================
   track.js - tiny anonymous visitor tracker.
   Counts: which page was opened, which subject/file/video/song was used, how long people stayed.
   No names, no IP address, no cookies. Each browser gets a random id (the same one the AI chat uses).
   Events go to the Cloudflare Worker (/track), which saves them in Supabase. You read them in Admin > Visitors.
   Visitors who switched on "Do Not Track" in their browser are not counted. The admin pages are never counted.
   ============================================================ */
(function () {
  "use strict";
  var C = window.DSVB_CONFIG || {}, W = String(C.AI_WORKER || "").replace(/\/$/, "");
  if (!W || window.DSVB_MANUAL || /\/admin(\/|$)/.test(location.pathname) || navigator.doNotTrack === "1" || window.doNotTrack === "1") return;
  var KEY = "aana:sid", sid = null;
  try { sid = JSON.parse(localStorage.getItem(KEY)); } catch (e) {}
  if (!sid || typeof sid !== "string") { sid = Math.random().toString(36).slice(2, 12) + Date.now().toString(36).slice(-4); try { localStorage.setItem(KEY, JSON.stringify(sid)); } catch (e) {} }
  var q = [], timer = null, shown = 0, since = document.visibilityState === "visible" ? Date.now() : 0;
  function page() { var p = location.pathname.replace(/index\.html$/, "").replace(/\.html$/, "").replace(/\/+$/, ""); return p || "/"; }
  function dev() { var coarse = window.matchMedia && matchMedia("(pointer:coarse)").matches; return coarse ? (Math.min(screen.width, screen.height) >= 700 ? "t" : "m") : "d"; }
  function txt(el) { return el ? String(el.textContent || "").replace(/\s+/g, " ").trim().slice(0, 150) : ""; }
  var tz = ""; try { tz = Intl.DateTimeFormat().resolvedOptions().timeZone || ""; } catch (e) {}
  function send(beacon) {
    if (!q.length) return; clearTimeout(timer); timer = null;
    var body = JSON.stringify({ sid: sid, d: dev(), tz: tz, lang: (navigator.language || "").slice(0, 12), ev: q.splice(0, 12) });
    try {
      if (beacon && navigator.sendBeacon) navigator.sendBeacon(W + "/track", new Blob([body], { type: "text/plain" }));
      else fetch(W + "/track", { method: "POST", body: body, headers: { "Content-Type": "text/plain" }, keepalive: true, credentials: "omit" }).catch(function () {});
    } catch (e) {}
    if (q.length) send(beacon);
  }
  function ev(name, target, meta) {
    q.push({ e: name, p: page(), t: String(target || "").slice(0, 160), m: meta || null });
    if (q.length >= 8) send(); else if (!timer) timer = setTimeout(send, 3500);
  }
  function subj(el) { var it = el.closest && el.closest(".subj-item"); return it ? txt(it.querySelector(".subj-label")) : ""; }

  /* the page itself */
  var ref = ""; try { ref = document.referrer ? new URL(document.referrer).hostname : ""; } catch (e) {}
  ev("page", document.title.replace(/\s*[|\-\u2013\u2014].*$/, ""), ref && ref !== location.hostname ? { ref: ref.slice(0, 60) } : null);

  /* what people click */
  document.addEventListener("click", function (e) {
    var t = e.target, el; if (!t || !t.closest) return;
    if ((el = t.closest("#cat-btn"))) return ev("cat", "cat");
    if ((el = t.closest(".siren-btn"))) return ev("siren", "do not click button");
    if ((el = t.closest("[onclick*='toggleTheme']"))) return ev("theme", "theme");
    if ((el = t.closest("#waBtn"))) return ev("whatsapp", "whatsapp");
    if ((el = t.closest(".dl-btn"))) {
      var card = el.closest(".file-card"), name = txt(card && card.querySelector(".file-name")) || txt(el), play = el.classList.contains("dl-btn--play") || /player|play/i.test(el.getAttribute("onclick") || "");
      return ev(play ? "video" : "download", name, { s: subj(el) });
    }
    if ((el = t.closest(".file-card"))) return ev("file_open", txt(el.querySelector(".file-name")), { s: subj(el) });
    if ((el = t.closest(".vid-item"))) return ev("video", txt(el.querySelector(".vid-label")) || txt(el), { s: subj(el), d: txt(el.querySelector(".vid-date")) });
    if ((el = t.closest(".watch-link"))) return ev("watch_all", subj(el) || txt(el));
    if ((el = t.closest(".subj-head")) && el.getAttribute("aria-expanded") !== "true") return ev("subject_open", txt(el.querySelector(".subj-label")) || txt(el));
    if ((el = t.closest(".mem-slide"))) return ev("memory", txt(el.querySelector(".mem-card-title")));
    if ((el = t.closest(".car-slide"))) return ev("slide", txt(el.querySelector(".car-cap")) || "slide");
    if ((el = t.closest(".notif"))) return ev("notif", txt(el.querySelector(".notif-title-txt")));
    if ((el = t.closest("a[href]"))) {
      var href = el.getAttribute("href") || "";
      if (el.querySelector(".n-sub")) return ev("tile", txt(el).slice(0, 60));                                // the big tiles on the home page
      if (/(^|\/)ai\/?$/.test(href) && page().indexOf("/ai") !== 0) return ev("ai_open", "ai button");
    }
  }, true);
  /* songs: count a song once per minute, using the title shown on the music page */
  var lastSong = "", lastAt = 0;
  document.addEventListener("play", function (e) {
    if (!e.target || e.target.tagName !== "AUDIO") return;
    var n = document.getElementById("song-name"), name = txt(n) || "song"; if (name === lastSong && Date.now() - lastAt < 60000) return;
    lastSong = name; lastAt = Date.now(); ev("song", name);
  }, true);

  /* time spent: counted only while the tab is visible */
  function leave() { if (since) { shown += Date.now() - since; since = 0; } if (shown > 2000) { ev("leave", "", { s: Math.min(3600, Math.round(shown / 1000)) }); shown = 0; } send(true); }
  document.addEventListener("visibilitychange", function () { if (document.visibilityState === "hidden") leave(); else since = Date.now(); });
  window.addEventListener("pagehide", leave);

  window.DSVBTrack = { event: ev, sid: sid };
})();
