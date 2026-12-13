/* ============================================================
   ආනා Study Buddy: chat page.
   Free AI: the page asks the Cloudflare Worker (it picks the AI, checks the quotes, saves the answer).
   "My key": the page asks the student's own AI provider directly. The key never goes to our Worker or database.
   ============================================================ */
(function () {
  "use strict";
  var C = window.DSVB_CONFIG || {}, WORKER = String(C.AI_WORKER || "").replace(/\/$/, ""), P = window.AanaPrompt, LS = "aana:";
  var $ = function (s, r) { return (r || document).querySelector(s); };
  function h(tag, props) {
    var el = document.createElement(tag), later = null; props = props || {};
    Object.keys(props).forEach(function (k) {
      var v = props[k]; if (v == null || v === false) return;
      if (k === "class") el.className = v; else if (k === "value") later = v; else if (k.slice(0, 2) === "on") el.addEventListener(k.slice(2), v); else el.setAttribute(k, v === true ? "" : v);
    });
    for (var i = 2; i < arguments.length; i++) add(el, arguments[i]);
    if (later !== null) el.value = later; return el;
  }
  function add(el, c) { if (c == null || c === false) return; if (Array.isArray(c)) c.forEach(function (x) { add(el, x); }); else el.appendChild(c.nodeType ? c : document.createTextNode(String(c))); }
  function clear(el) { while (el.firstChild) el.removeChild(el.firstChild); return el; }
  function esc(s) { return String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;"); }
  function ic(c) { return h("i", { class: "fa-solid " + c }); }
  function tile(icon, cls) { return h("span", { class: "tile " + (cls || "") }, ic(icon)); }
  function track(e, t) { try { window.DSVBTrack && window.DSVBTrack.event(e, t); } catch (x) {} }
  function uid() { return "m" + Date.now().toString(36) + Math.random().toString(36).slice(2, 7); }
  function lsGet(k, d) { try { var v = JSON.parse(localStorage.getItem(LS + k)); return v == null ? d : v; } catch (e) { return d; } }
  function lsSet(k, v) { try { localStorage.setItem(LS + k, JSON.stringify(v)); } catch (e) {} }
  function toast(t) { var e = $("#aiToast") || document.body.appendChild(h("div", { id: "aiToast" })); e.textContent = t; e.className = "show"; clearTimeout(toast._t); toast._t = setTimeout(function () { e.className = ""; }, 2400); }
  function size(b) { return b > 1048576 ? (b / 1048576).toFixed(1) + " MB" : Math.max(1, Math.round(b / 1024)) + " KB"; }
  function acad(y) { var a = 2025 + y; return a + "-" + String(a + 1).slice(-2); }

  var AV = "../assets/admin/admin.webp";
  var STYLES = [["short", "Short answer", "2 or 3 sentences", "fa-bolt", "g-orange"], ["normal", "Normal", "clear and complete", "fa-align-left", "g-blue"], ["simple", "Explain simply", "easy words and an example", "fa-child-reaching", "g-green"], ["detailed", "Detailed", "long, step by step", "fa-list-ol", "g-purple"]];
  var THINK = [["fast", "Fast", "quick replies", "fa-gauge-high", "g-orange"], ["balanced", "Balanced", "the best mix", "fa-scale-balanced", "g-blue"], ["deep", "Deep thinking", "slower, more careful", "fa-brain", "g-purple"]];
  // models students can pick (free ones first). "Load my models" below the list shows the real, current list from their own account.
  var PRESETS = {
    groq: { label: "Groq", url: "https://api.groq.com/openai/v1/chat/completions", budget: 7300, effort: true, get: "console.groq.com/keys",
      models: [["openai/gpt-oss-120b", "gpt-oss 120B", "smartest"], ["openai/gpt-oss-20b", "gpt-oss 20B", "fast"], ["llama-3.3-70b-versatile", "Llama 3.3 70B", ""], ["llama-3.1-8b-instant", "Llama 3.1 8B", "fastest"], ["qwen/qwen3-32b", "Qwen3 32B", ""]] },
    gemini: { label: "Gemini", url: "https://generativelanguage.googleapis.com/v1beta/openai/chat/completions", budget: 90000, get: "aistudio.google.com/apikey",
      models: [["gemini-3.5-flash-lite", "3.5 Flash-Lite", "free, best start"], ["gemini-3.1-flash-lite", "3.1 Flash-Lite", "free"], ["gemini-3.5-flash", "3.5 Flash", "smarter, fewer free uses"]] },
    openrouter: { label: "OpenRouter", url: "https://openrouter.ai/api/v1/chat/completions", budget: 22000, get: "openrouter.ai/keys",
      models: [["openrouter/free", "Free (automatic)", "picks a working free model"], ["meta-llama/llama-3.3-70b-instruct:free", "Llama 3.3 70B", "free"], ["openai/gpt-oss-120b:free", "gpt-oss 120B", "free"]] },
    mistral: { label: "Mistral", url: "https://api.mistral.ai/v1/chat/completions", budget: 26000, get: "console.mistral.ai",
      models: [["mistral-small-latest", "Small", "free plan"], ["open-mistral-nemo", "Nemo", "free plan"]] },
    cerebras: { label: "Cerebras", url: "https://api.cerebras.ai/v1/chat/completions", budget: 7300, get: "cloud.cerebras.ai",
      models: [["llama-3.3-70b", "Llama 3.3 70B", "free"], ["gpt-oss-120b", "gpt-oss 120B", "free"], ["llama3.1-8b", "Llama 3.1 8B", "fastest"]] },
    openai: { label: "OpenAI", url: "https://api.openai.com/v1/chat/completions", budget: 100000, get: "platform.openai.com/api-keys", models: [["gpt-4o-mini", "GPT-4o mini", "needs paid credit"], ["gpt-4.1-mini", "GPT-4.1 mini", "needs paid credit"]] },
    custom: { label: "Other", url: "", budget: 20000, get: "", models: [] }
  };

  /* ---------------- state ---------------- */
  var saved = lsGet("state", {});
  var S = { topicId: saved.topicId || null, style: saved.style || "normal", effort: saved.effort || "balanced", messages: Array.isArray(saved.messages) ? saved.messages.slice(-80) : [], book: null, busy: false, byok: lsGet("byok", null), sid: lsGet("sid", null) };
  if (!S.sid) { S.sid = Math.random().toString(36).slice(2, 12) + Date.now().toString(36).slice(-4); lsSet("sid", S.sid); }
  S.messages.forEach(function (m) { if (m.pending) { m.pending = false; m.err = true; m.text = "That answer did not finish. Press the retry button to ask again."; } });
  var catalog = null, books = {}, loading = {};
  function save() { lsSet("state", { topicId: S.topicId, style: S.style, effort: S.effort, messages: S.messages.slice(-80).map(function (m) { var c = {}; for (var k in m) if (k !== "status") c[k] = m[k]; return c; }) }); }
  var chat = $("#chat"), box = $("#msgBox"), sendBtn = $("#sendBtn");
  var COARSE = !!(window.matchMedia && matchMedia("(pointer:coarse)").matches);

  /* ---------------- text -> safe HTML ---------------- */
  function fmt(text) {
    function inline(s) {
      s = esc(s);
      s = s.replace(/(&quot;|\u201c)([^]{20,}?)(&quot;|\u201d)/g, function (m, a, b) { return '<span class="q">\u201c' + b + "\u201d</span>"; });
      s = s.replace(/\((?:Chapter|Letter|Act|Scene|Part|Book|Canto|Volume|Preface|Author[^)]{0,20}|Front[^)]{0,30})[^)]{0,34}\)/g, function (m) { return '<span class="cite">' + m + "</span>"; });
      return s;
    }
    var out = [], para = [], list = [];
    function fp() { if (para.length) { out.push("<p>" + inline(para.join(" ")) + "</p>"); para = []; } }
    function fl() { if (list.length) { out.push("<ul>" + list.map(function (x) { return "<li>" + inline(x) + "</li>"; }).join("") + "</ul>"); list = []; } }
    String(text || "").split(/\n/).forEach(function (ln) {
      var m = /^\s*[-\u2022]\s+(.*)$/.exec(ln);
      if (m) { fp(); list.push(m[1]); } else if (!ln.trim()) { fp(); fl(); } else { fl(); para.push(ln.trim()); }
    });
    fp(); fl(); return out.join("");
  }

  /* ---------------- greeting + start tiles ---------------- */
  function greet() {
    var hr = new Date().getHours();                    // the visitor's own clock = their own time zone
    if (hr >= 5 && hr < 12) return ["Good morning", "\u2600\ufe0f", "\u0dc3\u0dd4\u0db7 \u0d8b\u0daf\u0dd1\u0dc3\u0db1\u0d9a\u0dca!"];
    if (hr >= 12 && hr < 17) return ["Good afternoon", "\ud83c\udf24\ufe0f", "\u0dc3\u0dd4\u0db7 \u0daf\u0dc4\u0dc0\u0dbd\u0d9a\u0dca!"];
    if (hr >= 17 && hr < 21) return ["Good evening", "\ud83c\udf07", "\u0dc3\u0dd4\u0db7 \u0dc3\u0db1\u0dca\u0daf\u0dca\u200d\u0dba\u0dcf\u0dc0\u0d9a\u0dca!"];
    if (hr >= 21) return ["Good evening", "\ud83c\udf19", "\u0dc3\u0dd4\u0db7 \u0dbb\u0dcf\u0dad\u0dca\u200d\u0dbb\u0dd2\u0dba\u0d9a\u0dca!"];
    return ["Burning the midnight oil?", "\ud83c\udf19", "\u0dc3\u0dd4\u0db7 \u0dbb\u0dcf\u0dad\u0dca\u200d\u0dbb\u0dd2\u0dba\u0d9a\u0dca!"];
  }
  function welcome() {
    var g = greet(), book = S.book && S.book.meta;
    var tiles = book ? [
      ["fa-book-open", "g-blue", "Summary", "the whole story", "Give me a summary of the whole book", 1], ["fa-users", "g-purple", "Characters", "who is who", "Who are the main characters?", 1],
      ["fa-lightbulb", "g-orange", "Themes", "what it is about", "What are the main themes?", 1], ["fa-quote-left", "g-pink", "Quotes", "for your essay", "Give me 4 short quotes I can use in an essay about the main theme", 1],
      ["fa-spell-check", "g-green", "Word meaning", "hard words", "What does \u201c\u201d mean in the book?", 0]
    ] : [
      ["fa-pen-nib", "g-blue", "Grammar", "tenses and more", "Explain the present perfect tense simply", 1], ["fa-file-pen", "g-purple", "Essay help", "start strong", "How do I write a good essay introduction?", 1],
      ["fa-language", "g-orange", "Vocabulary", "learn new words", "Give me tips to learn new words", 1], ["fa-graduation-cap", "g-pink", "Exam tips", "study smart", "How should I prepare for my English exam?", 1],
      ["fa-comments", "g-green", "Ask anything", "I am listening", "", 0]
    ];
    return h("div", { class: "welcome" },
      h("div", { class: "hello-row" },
        h("div", { class: "hello-av" }, h("img", { src: AV, alt: "ආනා", onerror: function (e) { e.target.onerror = null; e.target.src = "../assets/admin/admin.jpg"; } }), h("b")),
        h("dsvb-logo-footer", { size: "112", title: "DSVB" })),
      h("h2", { class: "hello" }, h("span", { class: "star" }, "\u2726"), g[0] + " " + g[1]), h("p", { class: "hello-si" }, g[2]),
      h("p", { class: "hello-sub" }, book ? "Ask me anything about " + book.title + ". I answer from the real text." : "What shall we study today?"),
      h("div", { class: "sec" }, ic("fa-bolt"), "Start here"),
      h("div", { class: "tiles" }, tiles.map(function (t, i) {
        return h("button", { class: "qt", type: "button", style: "animation:itemIn .4s both;animation-delay:" + (i * 60) + "ms", onclick: function () { if (t[5]) { box.value = t[4]; send(); } else { box.value = t[4]; grow(); box.focus(); var p = t[4].indexOf("\u201c\u201d"); if (p > -1) box.setSelectionRange(p + 1, p + 1); } } },
          tile(t[0], t[1]), h("b", {}, t[2]), h("small", {}, t[3]));
      })));
  }

  /* ---------------- rendering ---------------- */
  var STATUS = { start: "ආනා is reading your question\u2026", search: "ආනා is searching the book\u2026", thinking: "ආනා is thinking\u2026", checking: "ආනා is checking the book\u2026", retrying: "ආනා wants to double-check\u2026" };
  function statusText(s) { if (s === "thinking" && S.effort === "deep") return "ආනා is thinking deeply\u2026"; if (s === "checking" && !S.book) return "ආනා is finishing up\u2026"; return STATUS[s] || STATUS.thinking; }
  function who() { return h("div", { class: "who" }, h("span", { class: "si" }, "ආනා"), " \u00b7 Study Buddy"); }
  function avatar() { return h("img", { class: "av", src: AV, alt: "", onerror: function (e) { e.target.onerror = null; e.target.src = "../assets/admin/admin.jpg"; } }); }
  function actBtn(icon, title, fn, cls) { return h("button", { class: "act" + (cls ? " " + cls : ""), type: "button", title: title, "aria-label": title, onclick: fn }, ic(icon)); }
  function fileCard(f) {
    var ext = (f.file.split(".").pop() || "").toLowerCase(), icon = ext === "pdf" ? "fa-file-pdf" : ext === "docx" || ext === "doc" ? "fa-file-word" : ext === "epub" ? "fa-book" : "fa-file-lines", cls = ext === "pdf" ? "g-pink" : ext === "docx" || ext === "doc" ? "g-blue" : "g-green";
    return h("div", { class: "fc" }, tile(icon, cls), h("div", { class: "nm" }, h("b", {}, f.label), h("small", {}, ext.toUpperCase() + " \u00b7 " + size(f.size))),
      h("a", { href: f.url, target: "_blank", rel: "noopener" }, "Open"), h("a", { class: "pri", href: f.url, download: f.file.replace(/[^\w.\- ]/g, "_") }, ic("fa-download"), "Download"));
  }
  function renderMsg(m) {
    if (m.role === "div") return h("div", { class: "div", "data-id": m.id }, ic("fa-folder-open"), h("span", {}, m.text));
    if (m.role === "user") return h("div", { class: "msg user", "data-id": m.id }, h("div", { class: "col" }, h("div", { class: "bubble" }, m.text)));
    var body, meta = null;
    if (m.pending) body = h("div", { class: "status" }, h("span", { class: "dots" }, h("i"), h("i"), h("i")), h("em", {}, m.status || statusText("start")));
    else if (m.kind === "files") { body = h("div"); body.appendChild(h("p", { style: "margin:0" }, m.text)); body.appendChild(h("div", { class: "files" }, (m.files || []).map(fileCard))); }
    else if (m.kind === "choose") { body = h("div"); body.appendChild(h("p", { style: "margin:0" }, m.text)); body.appendChild(h("div", { class: "pick" }, (m.ids || []).map(function (id) { var b = (catalog || []).filter(function (x) { return x.id === id; })[0]; return b ? h("button", { class: "btn", type: "button", onclick: function () { offerFiles(b, m.want); } }, b.title) : null; }))); }
    else {
      body = h("div"); body.innerHTML = fmt(m.text);
      meta = h("div", { class: "meta" },
        actBtn("fa-copy", "Copy", function (e) { copyMsg(m, e.currentTarget); }), actBtn("fa-arrows-rotate", "Try again", function () { retry(m); }),
        actBtn("fa-thumbs-up", "Good answer", function () { rate(m, 1); }, m.rating === 1 ? "on" : ""), actBtn("fa-thumbs-down", "Not helpful", function () { rate(m, -1); }, m.rating === -1 ? "on down" : ""));
      if (!m.err && m.topic === "book") meta.appendChild(m.verified ? h("span", { class: "vbadge ok" }, ic("fa-circle-check"), "quotes checked") : h("span", { class: "vbadge warn", title: "ආනා could not match every quote to the book" }, ic("fa-triangle-exclamation"), "check quotes"));
    }
    return h("div", { class: "msg ai" + (m.err ? " err" : ""), "data-id": m.id }, avatar(), h("div", { class: "col" }, who(), h("div", { class: "bubble" }, body), meta));
  }
  function nearBottom() { return window.innerHeight + window.scrollY >= document.documentElement.scrollHeight - 220; }
  function toBottom(force) { if (force || nearBottom()) requestAnimationFrame(function () { window.scrollTo({ top: document.documentElement.scrollHeight, behavior: "smooth" }); }); }
  function renderAll() { clear(chat); if (!S.messages.length) chat.appendChild(welcome()); S.messages.forEach(function (m) { chat.appendChild(renderMsg(m)); }); }
  function replaceEl(m) { var old = chat.querySelector('[data-id="' + m.id + '"]'), n = renderMsg(m); if (old) { n.style.animation = "none"; old.replaceWith(n); } else chat.appendChild(n); }

  /* ---------------- topic folders ---------------- */
  function renderTopic() {
    var b = S.book && S.book.meta;
    $("#topicName").textContent = S.topicId && !S.book ? "Loading\u2026" : (b ? b.title : "General chat");
    $("#topicSub").textContent = b ? (b.group === "year" ? "Year " + b.year + " \u00b7 Semester " + b.semester + (b.subjectName ? " \u00b7 " + b.subjectName : "") : "Other" + (b.category ? " \u00b7 " + b.category.replace(/[-_]/g, " ") : "")) : "English, grammar, essays, exams";
  }
  function loadCatalog() {
    if (catalog) return Promise.resolve(catalog);
    return fetch("library/catalog.json").then(function (r) { if (!r.ok) throw 0; return r.json(); }).then(function (j) { catalog = j.books || []; return catalog; }).catch(function () { catalog = []; return catalog; });
  }
  function loadBook(meta) {
    if (books[meta.id]) return Promise.resolve(books[meta.id]);
    if (loading[meta.id]) return loading[meta.id];
    var base = "library/" + meta.path + "/";
    return (loading[meta.id] = Promise.all([fetch(base + "book.txt").then(function (r) { if (!r.ok) throw new Error("book"); return r.text(); }), fetch(base + "notes.txt").then(function (r) { return r.ok ? r.text() : ""; }).catch(function () { return ""; })])
      .then(function (a) { var o = window.AanaBook.load(meta, a[0], a[1]); books[meta.id] = o; return o; }));
  }
  function divider(text) { S.messages.push({ id: uid(), role: "div", text: text }); }
  function chooseTopic(meta) {
    closeOverlay();
    if ((meta && S.topicId === meta.id) || (!meta && !S.topicId)) return;
    if (!meta) { S.topicId = null; S.book = null; divider("Topic: General chat"); renderTopic(); renderAll(); save(); toBottom(true); return; }
    toast("Opening " + meta.title + "\u2026"); $("#topicName").textContent = "Loading\u2026";
    loadBook(meta).then(function (obj) {
      S.topicId = meta.id; S.book = { meta: meta, obj: obj };
      track("ai_topic", meta.title);
      divider("Topic: " + meta.title + (meta.group === "year" ? " \u00b7 Year " + meta.year + " \u00b7 Semester " + meta.semester : ""));
      renderTopic(); renderAll(); save(); toBottom(true);
    }).catch(function () { renderTopic(); toast("Could not open that book. Check your internet and try again."); });
  }
  var ovl = null;
  function closeOverlay() { if (ovl) { ovl.remove(); ovl = null; document.removeEventListener("keydown", onEsc); } }
  function onEsc(e) { if (e.key === "Escape") closeOverlay(); }
  function openOverlay(title, body, footer) {
    closeOverlay();
    ovl = h("div", { class: "ovl", onclick: function (e) { if (e.target === ovl) closeOverlay(); } },
      h("div", { class: "sheet", role: "dialog", "aria-label": title }, h("div", { class: "sh-hd" }, h("h3", {}, title), h("button", { class: "sh-x", type: "button", "aria-label": "Close", onclick: closeOverlay }, ic("fa-xmark"))), h("div", { class: "sh-bd" }, body), footer ? h("div", { class: "sh-ft" }, footer) : null));
    document.body.appendChild(ovl); document.addEventListener("keydown", onEsc); return ovl;
  }
  function fold(label, sub, icon, cls, count, kids) {   // one folder: tap to open, the folders next to it close
    var el = h("div", { class: "fold" }), bodyIn = h("div");
    kids.forEach(function (k, i) { k.style.setProperty("--i", i); bodyIn.appendChild(k); });
    var hd = h("button", { class: "fold-h", type: "button", "aria-expanded": "false", onclick: function () {
      var open = !el.classList.contains("open");
      Array.prototype.forEach.call(el.parentNode.children, function (sb) { if (sb !== el && sb.classList && sb.classList.contains("fold")) { sb.classList.remove("open"); var b = sb.firstChild; if (b) b.setAttribute("aria-expanded", "false"); } });
      el.classList.toggle("open", open); hd.setAttribute("aria-expanded", String(open));
    } }, tile(icon, cls), h("b", {}, label, sub ? h("small", {}, sub) : null), count ? h("span", { class: "n" }, String(count)) : null, ic("fa-chevron-right ch"));
    el.appendChild(hd); el.appendChild(h("div", { class: "fold-b" }, bodyIn)); return el;
  }
  function bookRow(b) { return h("button", { class: "bk" + (S.topicId === b.id ? " on" : ""), type: "button", "data-id": b.id, onclick: function () { chooseTopic(b); } }, tile("fa-book", "g-navy"), h("span", {}, h("b", {}, b.title), h("small", {}, b.author || ""))); }
  function groupBy(arr, key) { var m = {}, order = []; arr.forEach(function (x) { var k = key(x); if (!m[k]) { m[k] = []; order.push(k); } m[k].push(x); }); return { map: m, order: order }; }
  function buildTree(cat) {
    var root = h("div", { class: "tree" }), years = cat.filter(function (b) { return b.group === "year"; }), other = cat.filter(function (b) { return b.group !== "year"; });
    var gy = groupBy(years, function (b) { return b.year; });
    gy.order.sort(function (a, b) { return a - b; }).forEach(function (y) {
      var gs = groupBy(gy.map[y], function (b) { return b.semester; });
      var sems = gs.order.sort(function (a, b) { return a - b; }).map(function (m) {
        var gj = groupBy(gs.map[m], function (b) { return b.subject; });
        var subs = gj.order.map(function (sj) { var list = gj.map[sj]; return fold(list[0].subjectName || sj, "", "fa-folder", "g-orange", list.length, list.map(bookRow)); });
        return fold("Semester " + m, "", "fa-layer-group", "g-purple", gs.map[m].length, subs);
      });
      root.appendChild(fold("Year " + y, acad(y), "fa-graduation-cap", "g-blue", gy.map[y].length, sems));
    });
    if (other.length) {
      var gc = groupBy(other, function (b) { return b.category || ""; }), kids = [];
      (gc.map[""] || []).forEach(function (b) { kids.push(bookRow(b)); });
      gc.order.filter(Boolean).forEach(function (c) { kids.push(fold(c.replace(/[-_]/g, " ").replace(/\b\w/g, function (x) { return x.toUpperCase(); }), "", "fa-folder", "g-pink", gc.map[c].length, gc.map[c].map(bookRow))); });
      root.appendChild(fold("Other", "extra material", "fa-box-archive", "g-green", other.length, kids));
    }
    (function open(list) {                                // a folder that is the only one at its level opens by itself
      var f = Array.prototype.filter.call(list.children, function (c) { return c.classList && c.classList.contains("fold"); });
      if (f.length === 1) { f[0].classList.add("open"); f[0].firstChild.setAttribute("aria-expanded", "true"); }
      f.forEach(function (x) { var inner = x.querySelector(":scope > .fold-b > div"); if (inner) open(inner); });
    })(root);
    var cur = root.querySelector(".bk.on");                // always open the path to the book you are studying
    for (var p = cur; p && p !== root; p = p.parentNode) if (p.classList && p.classList.contains("fold")) { p.classList.add("open"); p.firstChild.setAttribute("aria-expanded", "true"); Array.prototype.forEach.call(p.parentNode.children, function (sb) { if (sb !== p && sb.classList && sb.classList.contains("fold")) sb.classList.remove("open"); }); }
    return root;
  }
  function openTopics() {
    var host = h("div");
    function draw(cat) {
      clear(host);
      host.appendChild(h("button", { class: "gen" + (!S.topicId ? " on" : ""), type: "button", onclick: function () { chooseTopic(null); } }, tile("fa-comments", "g-blue"), h("span", {}, h("b", {}, "General chat"), h("small", {}, "English, grammar, essays, exams. No book needed."))));
      if (!cat.length) host.appendChild(h("div", { class: "empty-note" }, catalog ? "No books have been added yet. They show up here by themselves." : "Loading\u2026"));
      else host.appendChild(buildTree(cat));
    }
    openOverlay("Choose a topic", host); draw(catalog || []); loadCatalog().then(draw);
  }

  /* ---------------- the small settings menu ---------------- */
  var pop = $("#tunePop"), tuneBtn = $("#tuneBtn");
  function opt(o, current, set) { return h("button", { class: "tp-o" + (current === o[0] ? " on" : ""), type: "button", onclick: function () { set(o[0]); drawTune(); } }, tile(o[3], o[4]), h("span", {}, h("b", {}, o[1]), h("small", {}, o[2])), ic("fa-check ck")); }
  function drawTune() {
    clear(pop);
    pop.appendChild(h("div", { class: "tp-h" }, "Answer style")); STYLES.forEach(function (o) { pop.appendChild(opt(o, S.style, function (v) { S.style = v; save(); updateTune(); })); });
    pop.appendChild(h("div", { class: "tp-sep" })); pop.appendChild(h("div", { class: "tp-h" }, "Thinking"));
    THINK.forEach(function (o) { pop.appendChild(opt(o, S.effort, function (v) { S.effort = v; save(); updateTune(); })); });
    pop.appendChild(h("div", { class: "tp-sep" }));
    pop.appendChild(h("button", { class: "tp-o" + (S.byok ? " on" : ""), type: "button", onclick: function () { closeTune(); openKey(); } }, tile("fa-key", "g-navy"), h("span", {}, h("b", {}, "Use my own AI key"), h("small", {}, S.byok ? "On \u00b7 " + ((PRESETS[S.byok.provider] || {}).label || "your AI") : "Optional, if you have a free key")), ic("fa-check ck")));
  }
  function updateTune() { var t = THINK.filter(function (x) { return x[0] === S.effort; })[0][1], s = STYLES.filter(function (x) { return x[0] === S.style; })[0][1]; $("#tuneTxt").textContent = t.replace(" thinking", "") + " \u00b7 " + s; $("#keyDot").hidden = !S.byok; tuneBtn.title = "Style: " + s + ". Thinking: " + t + (S.byok ? ". Using your own key." : "."); }
  function closeTune() { pop.hidden = true; tuneBtn.setAttribute("aria-expanded", "false"); }
  function toggleTune() { if (pop.hidden) { drawTune(); pop.hidden = false; tuneBtn.setAttribute("aria-expanded", "true"); } else closeTune(); }

  /* ---------------- is this a request for the book or the notes? ---------------- */
  var WANT = [/\bdownload\b.*\b(book|novel|notes?|text|story|pdf|file|copy)\b/i, /\b(book|novel|notes?|text|story|pdf)\b.*\bdownload\b/i, /\b(pdf|docx|epub|e-?book)\b.*\b(please|give|send|get|want|need|share)\b|\b(give|send|get|share|want|need)\b.*\b(pdf|docx|epub|e-?book)\b/i,
    /\b(give|send|share|get|have)\s+(me\s+)?(a\s+|the\s+|your\s+)?(copy|file)\b.*\b(book|novel|notes?)\b/i, /\bwhere\s+(can|do)\s+i\s+(get|find|download)\s+(the\s+|a\s+)?(book|novel|notes?|pdf|text)\b/i,
    /\b(i\s+)?(want|need|can i (get|have))\s+(the\s+|a\s+)?(full\s+)?(book|novel|text|notes?)\s+(file|pdf|to download|download|copy)\b/i];
  function wantsFile(q) { return WANT.some(function (r) { return r.test(q); }); }
  function wantOf(q) { var n = /\bnotes?\b/i.test(q), b = /\b(book|novel|text|story)\b/i.test(q); return n && !b ? "notes" : b && !n ? "book" : "all"; }
  function filesFor(b, want) { var d = (b.downloads || []).filter(function (f) { return want === "all" || f.kind === want || f.kind === "other"; }); if (!d.length) d = b.downloads || []; return d.map(function (f) { return { file: f.file, label: f.label, size: f.size, url: "library/" + b.path + "/" + f.file }; }); }
  function offerFiles(b, want) {
    var files = filesFor(b, want || "all"), m = { id: uid(), role: "ai", kind: "files", topic: "general", text: files.length ? "Here you go! These are the files for " + b.title + ". They come straight from this site, so they are safe to open. Tap Download to save, or Open to read in your browser." : "Sorry, there are no files to download for " + b.title + " yet.", files: files };
    track("ai_files", b.title); S.messages.push(m); chat.appendChild(renderMsg(m)); save(); toBottom(true);
  }
  function handleFileRequest(q) {
    if (!wantsFile(q)) return false;
    var want = wantOf(q);
    loadCatalog().then(function (cat) {
      var b = S.book ? S.book.meta : cat.filter(function (x) { return String(x.title).toLowerCase().split(/\W+/).some(function (w) { return w.length > 3 && new RegExp("\\b" + w + "\\b", "i").test(q); }); })[0];
      if (b) { offerFiles(b, want); return; }
      var m = { id: uid(), role: "ai", kind: "choose", topic: "general", want: want, text: cat.length ? "Which book would you like? Tap one." : "No books have been added to download yet.", ids: cat.map(function (x) { return x.id; }) };
      S.messages.push(m); chat.appendChild(renderMsg(m)); save(); toBottom(true);
    });
    return true;
  }

  /* ---------------- asking ---------------- */
  function histFor(m, E) {
    var i = S.messages.indexOf(m), out = [], q = null;
    for (var k = i - 1; k >= 0; k--) { if (S.messages[k].role === "div") break; }
    var seg = S.messages.slice(k + 1, i);
    for (var j = 0; j < seg.length; j++) {
      if (seg[j].role === "user") q = seg[j].text;
      else if (seg[j].role === "ai" && q && !seg[j].err && !seg[j].pending && !seg[j].kind) { out.push({ q: q, a: seg[j].text }); q = null; }
    }
    return out.slice(-E.hist);
  }
  function setStatus(m, key) { m.status = statusText(key); var el = chat.querySelector('[data-id="' + m.id + '"] .status em'); if (el) el.textContent = m.status; }
  function post(path, body) { return fetch(WORKER + path, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body), keepalive: true }); }
  function trimBg(bg) { var out = [], n = 0; for (var i = 0; i < bg.length; i++) { if (n + bg[i].length > 30000) break; out.push(bg[i]); n += bg[i].length; } return out; }

  async function askWorker(m, q, ctx, retry) {
    var payload = { q: q, topic: ctx.topic, aside: ctx.aside, book: ctx.book ? ctx.book.meta.id : "general", title: ctx.book ? ctx.book.meta.title : "", subject: ctx.book ? ctx.book.meta.subject || "" : "",
      mode: S.style, effort: S.effort, passages: ctx.passages, bg: trimBg(ctx.bg), hist: ctx.hist, retry: !!retry, prev: retry ? m.logId || "" : "", sid: S.sid, stream: true };
    var res = await post("", payload);
    if (!res.ok) { var j = null; try { j = await res.json(); } catch (e) {} throw Object.assign(new Error((j && j.error) || "http " + res.status), { status: res.status, shown: !!(j && j.error) }); }
    if (!(res.body && res.body.getReader)) { var jj = await res.json(); if (jj.error) throw Object.assign(new Error(jj.error), { shown: true }); return jj; }
    var rd = res.body.getReader(), dec = new TextDecoder(), buf = "", result = null;
    for (;;) {
      var r = await rd.read(); if (r.done) break;
      buf += dec.decode(r.value, { stream: true });
      var lines = buf.split("\n"); buf = lines.pop();
      lines.forEach(function (ln) {
        if (!ln.trim()) return; var o; try { o = JSON.parse(ln); } catch (e) { return; }
        if (o.s) setStatus(m, o.s); if (o.error) throw Object.assign(new Error(o.error), { shown: true }); if (o.done) result = o;
      });
    }
    if (buf.trim()) { try { var o2 = JSON.parse(buf); if (o2.error) throw Object.assign(new Error(o2.error), { shown: true }); if (o2.done) result = o2; } catch (e) { if (e.shown) throw e; } }
    if (!result) throw new Error("no answer");
    return result;
  }
  async function askByok(m, q, ctx) {
    var K = S.byok, E = P.EFFORT[S.effort], pre = PRESETS[K.provider] || PRESETS.custom, factor = 1, best = null, fakeTries = 0;
    var check = ctx.topic === "book" ? P.checker(ctx.passages.map(function (p) { return p.t; }).join(" ")) : function () { return { n: 0, bad: 0 }; };
    for (var attempt = 0; attempt < 4; attempt++) {
      var f = P.fit({ title: ctx.title, topic: ctx.topic, aside: ctx.aside, mode: S.style, effort: S.effort, passages: ctx.passages, bg: ctx.bg, hist: ctx.hist, q: q }, Math.floor((pre.budget || 20000) * factor), E);
      var msgs = [{ role: "system", content: P.buildPrompt({ title: ctx.title, topic: ctx.topic, mode: S.style, effort: S.effort, passages: f.passages, bg: f.bg, aside: ctx.aside }) }];
      f.hist.forEach(function (x) { msgs.push({ role: "user", content: x.q }, { role: "assistant", content: x.a.slice(0, E.histChars) }); });
      msgs.push({ role: "user", content: q });
      setStatus(m, fakeTries ? "retrying" : "thinking");
      var ac = new AbortController(), t = setTimeout(function () { ac.abort(); }, 70000), r;
      try {
        r = await fetch(K.url, { method: "POST", signal: ac.signal, headers: { "Content-Type": "application/json", Authorization: "Bearer " + K.key },
          body: JSON.stringify(Object.assign({ model: K.model, messages: msgs, temperature: .2, max_tokens: f.maxTokens }, pre.effort ? { reasoning_effort: E.reason } : {})) });
      } catch (e) { clearTimeout(t); throw Object.assign(new Error(e.name === "AbortError" ? "This is taking too long. Try Fast thinking." : "Could not reach " + (pre.label || "your AI provider") + ". Some providers do not allow websites to use them directly. Try Groq, OpenRouter or Gemini."), { shown: true }); }
      clearTimeout(t);
      if (!r.ok) {
        var txt = ""; try { txt = await r.text(); } catch (e) {}
        if ((r.status === 413 || /too large|context length|too many tokens|reduce the length/i.test(txt)) && attempt < 3) { factor *= .62; continue; }   // too big for this key's limit: shrink and ask again
        throw Object.assign(new Error(r.status === 401 || r.status === 403 ? "Your key was rejected. Open the menu, tap \u201cUse my own AI key\u201d and check it." : r.status === 429 ? "Your AI provider says you are asking too fast or are out of free use. Wait a minute and try again." : r.status === 404 ? "That model was not found. Open \u201cUse my own AI key\u201d and pick another model." : "Your AI provider returned an error (" + r.status + ")."), { shown: true });
      }
      var j = await r.json(), a = P.clean(String(((j.choices || [])[0] || {}).message ? j.choices[0].message.content || "" : "").trim());
      if (!a) { if (attempt >= 2) break; continue; }
      setStatus(m, "checking"); var c = check(a);
      if (!best || c.bad < best.c.bad) best = { a: a, c: c, ps: f.passages.length };
      if (c.bad === 0 || ++fakeTries >= 2) break;
    }
    if (!best) throw Object.assign(new Error("The AI sent an empty answer. Please try again."), { shown: true });
    var host = ""; try { host = new URL(K.url).hostname; } catch (e) {}
    var id = null;
    try {                                                  // saved for training as "untrusted"; the key is never part of this
      var lr = await Promise.race([post("/log", { q: q, a: best.a, topic: ctx.topic, book: ctx.book ? ctx.book.meta.id : "", subject: ctx.book ? ctx.book.meta.subject || "" : "", mode: S.style, effort: S.effort, provider: host, quotes: best.c.n, quotes_bad: best.c.bad, passages: best.ps, sid: S.sid }), new Promise(function (_, rej) { setTimeout(rej, 4000); })]);
      if (lr.ok) id = (await lr.json()).id || null;
    } catch (e) {}
    return { answer: best.a, verified: best.c.bad === 0, id: id };
  }

  async function answer(m, q, retryFlag) {
    S.busy = true; sendBtn.disabled = true; sendBtn.classList.add("busy"); sendBtn.firstChild.className = "fa-solid fa-spinner";
    m.pending = true; m.err = false; m.status = statusText("start"); m.q = q; replaceEl(m); toBottom(true);
    var slow = setTimeout(function () { var st = chat.querySelector('[data-id="' + m.id + '"] .status'); if (st && !st.querySelector(".hint")) st.appendChild(h("div", { class: "hint" }, S.effort === "deep" ? "Deep thinking takes a little longer. Worth the wait!" : "Still working on it\u2026")); }, 9000);
    try {
      var E = P.EFFORT[S.effort], book = S.book, aside = !!(book && book.obj.isAside(q));      // everyday questions during a book chat are answered normally
      var ctx = { topic: book && !aside ? "book" : "general", aside: aside, book: book, title: book ? book.meta.title : "", passages: [], bg: [], hist: histFor(m, E) };
      if (ctx.topic === "book") { setStatus(m, "search"); await new Promise(function (r) { setTimeout(r, 60); }); ctx.passages = book.obj.passages(q, E.passages); ctx.bg = book.obj.notesFor(q); }
      var res = S.byok ? await askByok(m, q, ctx) : await askWorker(m, q, ctx, retryFlag);
      m.text = res.answer; m.verified = res.verified !== false; m.logId = res.id || null; m.topic = ctx.topic; m.err = false; m.rating = 0; m.copied = false;
    } catch (e) {
      m.err = true; m.topic = "general";
      m.text = e.shown ? e.message : (!navigator.onLine || /fetch|network|failed/i.test(e.message || "") ? "I can't reach the server right now. Check your internet connection and press the retry button." : "Something went wrong. Please press the retry button to try again.");
    }
    clearTimeout(slow); m.pending = false; S.busy = false; sendBtn.disabled = false; sendBtn.classList.remove("busy"); sendBtn.firstChild.className = "fa-solid fa-paper-plane";
    replaceEl(m); save(); toBottom(true); if (!COARSE) box.focus({ preventScroll: true });
  }
  function send() {
    var q = box.value.trim(); if (!q || S.busy) return;
    if (!WORKER && !S.byok) { toast("The AI is not set up yet."); return; }
    box.value = ""; grow(); closeTune();
    S.messages.push({ id: uid(), role: "user", text: q });
    if (handleFileRequest(q)) { renderAll(); save(); toBottom(true); return; }
    var m = { id: uid(), role: "ai", text: "", pending: true, q: q, topic: S.book ? "book" : "general" }; S.messages.push(m);
    renderAll(); answer(m, q, false);
  }
  function retry(m) { if (S.busy || !m.q) return; answer(m, m.q, true); }
  function copyMsg(m, btn) {
    var done = function () { btn.classList.add("ok"); btn.firstChild.className = "fa-solid fa-check"; setTimeout(function () { btn.classList.remove("ok"); btn.firstChild.className = "fa-solid fa-copy"; }, 1600); if (m.logId && !m.copied) { m.copied = true; post("/feedback", { id: m.logId, copied: true }).catch(function () {}); } };
    if (navigator.clipboard && navigator.clipboard.writeText) navigator.clipboard.writeText(m.text).then(done, function () { fallbackCopy(m.text); done(); }); else { fallbackCopy(m.text); done(); }
  }
  function fallbackCopy(t) { var ta = h("textarea", { style: "position:fixed;opacity:0" }); ta.value = t; document.body.appendChild(ta); ta.select(); try { document.execCommand("copy"); } catch (e) {} ta.remove(); }
  function rate(m, v) {
    m.rating = m.rating === v ? 0 : v; replaceEl(m); save();
    if (m.logId && m.rating) post("/feedback", { id: m.logId, rating: m.rating }).catch(function () {});
    if (m.rating === 1) toast("Thank you! \ud83d\udc99"); else if (m.rating === -1) toast("Thanks. Press the retry button for a new answer.");
  }

  /* ---------------- own key ---------------- */
  function openKey() {
    var cur = S.byok || {}, st = { prov: cur.provider || "groq", model: cur.model || "", other: false, live: null };
    if (!st.model || !PRESETS[st.prov]) { st.prov = "groq"; st.model = PRESETS.groq.models[0][0]; }
    var provBox = h("div", { class: "chipset" }), modelBox = h("div", { class: "chipset", style: "max-height:112px;overflow:auto" });
    var other = h("input", { type: "text", placeholder: "Type the model name", value: cur.model || "", style: "margin-top:.4rem" }), custom = h("input", { type: "text", placeholder: "https://…/v1/chat/completions", value: cur.url || "" });
    var key = h("input", { type: "password", autocomplete: "off", placeholder: "Paste your key here", value: cur.key || "" });
    var rem = h("input", { type: "checkbox" }); rem.checked = !!(S.byok && S.byok.remember);
    var msg = h("div", { class: "keymsg" }), getLink = h("a", { href: "#", target: "_blank", rel: "noopener" }), customWrap = h("div"), loadBtn = h("button", { type: "button" }, "Load my models");
    function models() { return st.live || (PRESETS[st.prov] || PRESETS.custom).models; }
    function drawModels() {
      clear(modelBox);
      models().forEach(function (m) { modelBox.appendChild(h("button", { class: "cp" + (!st.other && st.model === m[0] ? " on" : ""), type: "button", onclick: function () { st.model = m[0]; st.other = false; drawModels(); } }, m[1], m[2] ? h("small", {}, m[2]) : null)); });
      modelBox.appendChild(h("button", { class: "cp" + (st.other ? " on" : ""), type: "button", onclick: function () { st.other = true; drawModels(); other.focus(); } }, "Other\u2026"));
      other.style.display = st.other ? "" : "none";
    }
    function drawProv() {
      clear(provBox);
      Object.keys(PRESETS).forEach(function (k) { provBox.appendChild(h("button", { class: "cp" + (st.prov === k ? " on" : ""), type: "button", onclick: function () { st.prov = k; st.live = null; st.other = k === "custom"; st.model = (PRESETS[k].models[0] || [""])[0]; drawProv(); drawModels(); sync(); } }, PRESETS[k].label)); });
    }
    function sync() { var p = PRESETS[st.prov]; getLink.textContent = p.get ? "Get a free key at " + p.get : ""; getLink.href = p.get ? "https://" + p.get : "#"; clear(customWrap); if (st.prov === "custom") { customWrap.appendChild(h("div", { class: "lbl" }, "Address")); customWrap.appendChild(custom); } loadBtn.style.display = st.prov === "custom" ? "none" : ""; }
    loadBtn.addEventListener("click", async function () {
      var p = PRESETS[st.prov], base = (st.prov === "custom" ? custom.value : p.url).replace(/\/chat\/completions.*$/, "");
      if (!key.value.trim()) { msg.className = "keymsg bad"; msg.textContent = "Paste your key first, then I can load your models."; return; }
      msg.className = "keymsg"; msg.textContent = "Loading your models\u2026";
      try {
        var r = await fetch(base + "/models", { headers: { Authorization: "Bearer " + key.value.trim() } }); if (!r.ok) throw 0; var j = await r.json();
        var ids = (j.data || j.models || []).map(function (x) { return String(x.id || x.name || "").replace(/^models\//, ""); }).filter(function (id) { return id && !/whisper|tts|embed|guard|moderation|dall|image|audio|transcri|rerank|speech|vision-preview/i.test(id) && (st.prov !== "openrouter" || /:free$|^openrouter\/free$/.test(id)); }).sort().slice(0, 40);
        if (!ids.length) throw 0; st.live = ids.map(function (id) { var known = (PRESETS[st.prov].models.filter(function (m) { return m[0] === id; })[0]); return [id, known ? known[1] : id.split("/").pop(), known ? known[2] : ""]; });
        if (ids.indexOf(st.model) < 0) st.model = ids[0]; drawModels(); msg.className = "keymsg ok"; msg.textContent = ids.length + " models found on your account.";
      } catch (e) { msg.className = "keymsg bad"; msg.textContent = "Could not load the list. The suggested models above still work."; }
    });
    function cfg() { var p = PRESETS[st.prov]; return { provider: st.prov, url: st.prov === "custom" ? custom.value.trim() : p.url, model: (st.other ? other.value : st.model).trim(), key: key.value.trim(), remember: rem.checked }; }
    var test = h("button", { class: "btn pri", type: "button", onclick: async function () {
      var c = cfg(); if (!/^https:\/\//.test(c.url) || !c.model || !c.key) { msg.className = "keymsg bad"; msg.textContent = !c.key ? "Paste your key first." : !c.model ? "Choose a model." : "Fill in the address."; return; }
      test.disabled = true; msg.className = "keymsg"; msg.textContent = "Testing your key\u2026";
      try {
        var r = await fetch(c.url, { method: "POST", headers: { "Content-Type": "application/json", Authorization: "Bearer " + c.key }, body: JSON.stringify({ model: c.model, messages: [{ role: "user", content: "Reply with the word OK." }], max_tokens: 20 }) });
        if (!r.ok) throw Object.assign(new Error("http"), { status: r.status });
        S.byok = c; if (c.remember) lsSet("byok", c); else { try { localStorage.removeItem(LS + "byok"); } catch (e) {} }
        track("ai_key", (PRESETS[c.provider] || {}).label || c.provider); updateTune(); msg.className = "keymsg ok"; msg.textContent = "Your key works. ආනා will use it now."; setTimeout(closeOverlay, 900);
      } catch (e) { msg.className = "keymsg bad"; msg.textContent = e.status === 401 || e.status === 403 ? "That key was rejected. Check that you copied all of it." : e.status === 404 ? "That model was not found. Pick another one." : e.status === 429 ? "That key is out of free use for now. Try again later." : e.status ? "The provider returned an error (" + e.status + ")." : "Could not reach that provider from a website. Try Groq, OpenRouter or Gemini."; }
      test.disabled = false;
    } }, "Test and use my key");
    var off = h("button", { class: "btn bad", type: "button", onclick: function () { S.byok = null; try { localStorage.removeItem(LS + "byok"); } catch (e) {} updateTune(); toast("Back to the free ආනා."); closeOverlay(); } }, "Stop using");
    var body = h("div", {}, h("div", { class: "privacy" }, ic("fa-shield-halved"), " Your key stays in this browser and goes only to the AI company you pick. It is ", h("b", {}, "never"), " sent to our server or saved. Your questions and answers are saved without your name."),
      h("div", { class: "lbl" }, "AI company"), provBox, h("div", { class: "lbl" }, "Model", loadBtn), modelBox, other, customWrap, h("div", { class: "lbl" }, "Your key", getLink), key, msg);
    drawProv(); drawModels(); sync();
    openOverlay("Use my own AI key", body, [h("label", { class: "chk" }, rem, "Remember on this device"), S.byok ? off : null, test]);
  }

  /* ---------------- composer, footer and page ---------------- */
  function grow() { box.style.height = "auto"; box.style.height = Math.min(140, box.scrollHeight) + "px"; fit(); }
  function fit() {
    var c = $("#composer"), f = $("body > footer"), hd = $("body > header"), r = document.documentElement.style;
    if (c) r.setProperty("--cmp-h", c.offsetHeight + "px"); if (f && f.offsetHeight) r.setProperty("--ftr-h", f.offsetHeight + "px"); if (hd) r.setProperty("--hdr-h", hd.offsetHeight + "px");
  }
  function footerAutoHide() {                              // computers only: show the footer for a few seconds, then slide it away; it returns while you scroll or at the very bottom edge
    if (!(window.matchMedia && matchMedia("(hover:hover) and (pointer:fine)").matches)) return;
    var t = null, near = false, f = $("body > footer");
    function hide() { if (near || $(".ovl")) { clearTimeout(t); t = setTimeout(hide, 1200); return; } document.body.classList.add("ftr-hide"); }   // busy (pop-up open or mouse on the footer): try again shortly
    function show() { document.body.classList.remove("ftr-hide"); clearTimeout(t); t = setTimeout(hide, 1900); }
    t = setTimeout(hide, 4200);
    window.AanaChat && (window.AanaChat.footerState = function () { return { near: near, pending: !!t }; });
    window.addEventListener("wheel", show, { passive: true }); window.addEventListener("touchmove", show, { passive: true });
    /* only the very bottom edge brings the footer back, so moving over the text box never makes it pop up */
    document.addEventListener("mousemove", function (e) { if (window.innerHeight - e.clientY < 9) { near = true; show(); } else if (!(f && f.matches(":hover"))) near = false; });
    if (f) { f.addEventListener("mouseenter", function () { near = true; show(); }); f.addEventListener("mouseleave", function () { near = false; show(); }); }
  }
  function init() {
    updateTune(); tuneBtn.addEventListener("click", function (e) { e.stopPropagation(); toggleTune(); });
    document.addEventListener("click", function (e) { var path = e.composedPath ? e.composedPath() : []; if (!pop.hidden && path.indexOf(pop) < 0 && path.indexOf(tuneBtn) < 0 && !pop.contains(e.target) && !tuneBtn.contains(e.target)) closeTune(); });   // composedPath: the menu redraws itself on every choice, so the clicked button may already be gone
    document.addEventListener("keydown", function (e) { if (e.key === "Escape") closeTune(); });
    $("#topicBtn").addEventListener("click", openTopics);
    $("#newChat").addEventListener("click", function () { if (!S.messages.length) return; if (S.busy) { toast("Wait for the answer to finish first."); return; } if (confirm("Start a new chat? This clears the conversation on this device.")) { S.messages = []; renderAll(); save(); toast("New chat started."); } });
    sendBtn.addEventListener("click", send);
    box.addEventListener("keydown", function (e) { if (e.key === "Enter" && !e.shiftKey && !COARSE) { e.preventDefault(); send(); } });
    box.addEventListener("input", grow);
    var small = window.matchMedia && matchMedia("(max-width:760px)");
    box.addEventListener("focus", function () { closeTune(); if (small && small.matches) { document.body.classList.add("kbd"); setTimeout(function () { fit(); toBottom(true); }, 120); } });
    box.addEventListener("blur", function () { setTimeout(function () { if (document.activeElement !== box) { document.body.classList.remove("kbd"); fit(); } }, 220); });
    ["sendBtn", "newChat", "tuneBtn"].forEach(function (id) { $("#" + id).addEventListener("mousedown", function (e) { e.preventDefault(); }); });   // tapping these must not close the keyboard (the layout would jump and the tap would be lost)
    window.addEventListener("resize", fit); if (window.ResizeObserver) new ResizeObserver(fit).observe($("#composer"));
    renderTopic(); renderAll(); fit(); setTimeout(fit, 400); footerAutoHide();
    if (S.messages.length) setTimeout(function () { toBottom(true); }, 50);
    if (S.topicId) loadCatalog().then(function (cat) {                  // restore the book you were studying
      var meta = cat.filter(function (b) { return b.id === S.topicId; })[0];
      if (!meta) { S.topicId = null; renderTopic(); return; }
      loadBook(meta).then(function (obj) { S.book = { meta: meta, obj: obj }; renderTopic(); renderAll(); }).catch(function () { S.topicId = null; renderTopic(); toast("Could not load your book. Using General chat."); });
    });
  }
  window.AanaChat = { fmt: fmt, state: S, wantsFile: wantsFile, greet: greet };
  init();
})();
