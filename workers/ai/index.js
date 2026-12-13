// ආනා Study Buddy v2.2: Cloudflare Worker. Picks an AI, fits the request to its limit, checks the quotes,
// caches good answers, streams live status ("thinking", "checking"), saves every answer for later training,
// records what happened to every key, and pings Supabase so the free database never pauses.

// ================= EDIT HERE: your AIs (one line each) =================
// KEYS: you never edit code to add keys. In Cloudflare add a Secret whose name STARTS WITH the key name shown on the AI's line.
//   groq: GROQ_KEY, GROQ_KEY_2 ...   cerebras: CEREBRAS_KEY, CEREBRAS_KEY_2 ...   gemini: GEMINI_KEY_2, GEMINI_PAID_KEY ...
//   mistral: MISTRAL_KEY_2 ...   openrouter: OPENROUTER_KEY_2 ...   One secret may hold several keys separated by commas.
// models: every key is tried with EVERY model listed here (best first). On free plans each model has its OWN limit,
//   so more models = more chances. effort:true = understands reasoning_effort. strong:true = tried first for Deep thinking.
// budget: the most tokens (question + book text + answer) this AI accepts per request. Groq's free plan is only about 8,000
//   per minute, Cerebras free is 8K, the free Cloudflare AI about 6,500. The Worker shrinks the book text to fit, so it never "is too large".
// An AI with no key set is skipped automatically. Check model names on each provider's site (they change).
const PROVIDERS = [
  { name: "groq",       url: "https://api.groq.com/openai/v1/chat/completions", key: "GROQ_KEY", budget: 7300,
    models: [ { id: "openai/gpt-oss-120b", effort: true, strong: true }, { id: "openai/gpt-oss-20b", effort: true }, { id: "llama-3.3-70b-versatile" }, { id: "llama-3.1-8b-instant" } ] },
  { name: "cerebras",   url: "https://api.cerebras.ai/v1/chat/completions", key: "CEREBRAS_KEY", budget: 7300,
    models: [ { id: "llama-3.3-70b" }, { id: "gpt-oss-120b", effort: true } ] },
  { name: "gemini",     url: "https://generativelanguage.googleapis.com/v1beta/openai/chat/completions", key: "GEMINI_KEY", also: ["GEMINI_PAID"], budget: 90000,
    models: [ { id: "gemini-3.5-flash-lite", strong: true }, { id: "gemini-3.1-flash-lite" } ] },
  { name: "mistral",    url: "https://api.mistral.ai/v1/chat/completions", key: "MISTRAL_KEY", budget: 26000,
    models: [ { id: "mistral-small-latest" } ] },
  { name: "openrouter", url: "https://openrouter.ai/api/v1/chat/completions", key: "OPENROUTER_KEY", budget: 22000,
    models: [ { id: "openrouter/free" }, { id: "meta-llama/llama-3.3-70b-instruct:free" } ] },
  { name: "cloudflare", cf: true, budget: 5200, models: [ { id: "@cf/meta/llama-3.1-8b-instruct" } ] }   // uses the AI binding, no key needed
];
// Finds every key for every AI automatically (see KEYS note above). Add keys in Cloudflare, no code changes.
// Order: best model first, and inside one model the keys take turns (so no single key is hammered).
function expandProviders(env) {
  const out = [];
  for (const p of PROVIDERS) {
    if (p.cf) { if (env.AI) p.models.forEach(m => out.push({ ...p, ...m, model: m.id, id: p.name + "::" + m.id, label: "Workers AI", hint: "" })); continue }
    const prefixes = [p.key, ...(p.also || [])], keys = [];
    for (const sname of Object.keys(env).sort()) {
      if (typeof env[sname] !== "string" || !prefixes.some(x => sname.toUpperCase().startsWith(x))) continue;
      env[sname].split(/[,\s]+/).filter(k => k.length > 20).forEach((k, i) => keys.push({ sname: sname + (i ? "#" + (i + 1) : ""), k }));
    }
    if (!keys.length) continue;
    const r = rr % keys.length;
    for (const m of p.models) for (let j = 0; j < keys.length; j++) {
      const kk = keys[(j + r) % keys.length];
      out.push({ ...p, ...m, model: m.id, id: p.name + ":" + kk.sname + ":" + m.id, label: kk.sname, hint: kk.k.slice(-4), apiKey: kk.k });
    }
  }
  return out;
}
const SETTINGS = {
  CACHE_VERSION: 6,     // raise this number to throw away ALL saved answers
  cacheDays: 7,         // saved answers expire after this long
  perIp: 30,            // questions allowed per person...
  windowMin: 10,        // ...in this many minutes
  timeoutMs: 22000,     // give up on one AI after this long (Deep thinking gets double)
  budgetMs: 42000,      // keep trying keys and models for up to this long before giving up
  fakeTries: 3,         // how many answers with made-up quotes to collect before returning the best one
  skipMinutes: [5, 30, 120]  // how long a failing AI is skipped (grows each time)
};
// What the "Thinking" menu on the chat page means. Bigger = smarter and longer answers, but slower.
const EFFORT = {
  fast:     { reason: "low",    maxTokens: 1000, passages: 6,  hist: 2, histChars: 500 },
  balanced: { reason: "medium", maxTokens: 2200, passages: 10, hist: 4, histChars: 800 },
  deep:     { reason: "high",   maxTokens: 4000, passages: 16, hist: 6, histChars: 1200 }
};
// =======================================================================

function buildPrompt({ title, topic, mode, effort, passages, bg, aside }) {
  const len = {
    short: "LENGTH: very short. At most 3 sentences and at most one quote.",
    simple: "LENGTH: short. Use very simple words and short sentences, like explaining to a younger friend. Give one small everyday example or comparison. Do not repeat your earlier wording.",
    normal: "LENGTH: clear and complete, usually 200 to 350 words, in short paragraphs. For a summary of the book or of a chapter, cover everything in order from start to finish (up to about 450 words). Never cut an answer short just to be brief.",
    detailed: "LENGTH: the student wants MORE. Give a full, deep explanation of about 500 to 800 words, in short paragraphs, going step by step. Add important details, reasons, examples and what it means. Do not repeat your earlier answer, build on it and add new information."
  }[mode] || "";
  const think = effort === "deep" ? "THINKING: take your time. Cover the question completely, connect ideas across the whole book, and check every claim against the excerpts before you write it."
    : effort === "fast" ? "THINKING: answer quickly and directly." : "";
  const style = `STYLE
- Never use em dashes or en dashes. Use commas or full stops instead.
- Do not use asterisks, hashes or other markdown. Write titles as plain text. For a short list, put each item on its own line starting with a hyphen and a space.
- Do not start with "Hi" or any greeting unless the student just greeted you. Go straight to the answer.
- Do not announce what you are about to do ("Here is a short, simple picture..."). Just do it.
- No emojis, except at most one when replying to a greeting.
- Always reply in simple English, even if the student writes in another language.`;
  const who = `You are Aana (ආනා), a friendly English teacher. Many students are not native English speakers, so use plain everyday words and short sentences, and explain any hard word in a few words. Sound like a kind human teacher chatting with a student, not a robot or a textbook. Be encouraging and never cold.`;
  if (topic === "general") return `${who}
You are in GENERAL CHAT: you help with English language, grammar, vocabulary, literature, essay writing, exam technique and teaching methods. You can also answer any other question the student asks, like a helpful teacher would.${aside && title ? `\nThe student is currently studying "${title}" in this app, but THIS question is about something else, so just answer it normally from your own knowledge.` : ""}

${style}

RULES
1. Greetings, thanks and small talk: reply warmly in one or two sentences, then offer help.
2. Explain ideas with a small everyday example. Be accurate. If you are not sure, say so honestly. Never guess.
3. Never invent quotations, page numbers or facts about a book. If the student asks about the exact words or details of a particular book, give only what you are sure of, and tell them to pick that book from the Topic menu so you can use the real text.
4. If the student says they still do not understand, explain again in a different, simpler way, gently.
${len}
${think}`;
  const ex = (passages || []).map((p, i) => `[${i + 1}] (${p.l}) ${p.t}`).join("\n\n") || "(none for this question)";
  return `${who}
You are helping students study "${title}".

${style}
- Never say "excerpt", "passage", "notes" or "the text you gave me". Talk about the book naturally.

RULES
1. Greetings, thanks and small talk: reply warmly in one or two sentences, then offer help with the book.
2. Questions about the book: use ONLY the information in the EXCERPTS and STUDY NOTES below. Take quotes only from the EXCERPTS, never from the notes. Back important claims with a SHORT exact quote copied character for character, in double quotes, followed by its label in brackets, like (Chapter 5) or (Letter 4). If you skip words inside a quote, use three dots, and make sure every piece is exact. Never invent or change a quote. If the answer is not there, say so honestly and suggest asking another way. Never guess.
3. Meaning of a word: first look for the word in the excerpts. Explain what it means IN THAT SENTENCE of the book (quote it with its label), then mention one or two other common meanings briefly so the student sees the difference. If the word is not in the excerpts, give its general meaning and say you could not find it in the part of the book you have in front of you.
4. If asked for quotes to use in an essay or exam: give 3 to 5 short exact quotes, each with its label and one plain sentence on what it shows.
5. If the student says they still do not understand, explain again in a different, simpler way with a small everyday example, and be gentle about it.
6. Never state facts about the book that are not in the excerpts or study notes. For a summary or overview, cover the whole story from start to finish in order, not just a few scenes.
7. If the student's question is clearly NOT about this book (another subject, general knowledge, a different book, everyday things), just answer it normally and helpfully from your own knowledge. Do not say it is missing from the book.
8. If the question IS about this book but the excerpts and notes do not cover it, say so honestly. Then, only if you are completely sure, you may add a short line starting with "From general knowledge, not from the book:" and give the careful answer. Never present general knowledge as if it came from the book, and never invent quotes, chapters, characters or events.
${len}
${think}
${bg && bg.length ? "\nSTUDY NOTES (reliable facts about the book, in plain English. Use them for facts, but never put quotation marks around their words):\n" + bg.join("\n\n") + "\n" : ""}
EXCERPTS (the real words of the book, safe to quote):\n${ex}`;
}

// ---- size control: every AI accepts only so many tokens per request (Groq free is about 8,000 a minute). Shrink the book text to fit. ----
const estTok = s => Math.ceil(String(s || "").length / 3.4);
function fit(o, budget, E) {
  let passages = (o.passages || []).slice(), bg = (o.bg || []).slice(), hist = (o.hist || []).slice();
  const byOrder = a => a.slice().sort((x, y) => (x.o || 0) - (y.o || 0));
  const size = () => estTok(buildPrompt({ ...o, passages: byOrder(passages), bg })) + hist.reduce((n, h) => n + estTok(h.q) + estTok(h.a) + 8, 0) + estTok(o.q) + 24;
  const dropWorst = () => { let w = 0; passages.forEach((p, i) => { if ((p.r || 0) >= (passages[w].r || 0)) w = i }); passages.splice(w, 1) };
  const MIN = 450; let guard = 80;
  while (guard-- > 0 && size() + MIN > budget) {
    if (bg.length > 1) bg.pop();
    else if (passages.length > 5) dropWorst();
    else if (bg.length === 1 && bg[0].length > 3500) bg[0] = bg[0].slice(0, Math.max(3500, Math.floor(bg[0].length * .6)));
    else if (passages.length > 2) dropWorst();
    else if (hist.length) hist.shift();
    else if (bg.length === 1 && bg[0].length > 1200) bg[0] = bg[0].slice(0, 1200);
    else if (passages.length > 1) dropWorst();
    else break;
  }
  const used = size();
  return { passages: byOrder(passages), bg, hist, tokens: used, maxTokens: Math.max(MIN, Math.min(E.maxTokens, budget - used - 60)) };
}

const nz = t => t.toLowerCase().replace(/['’‘`]/g, "").replace(/[^a-z0-9]+/g, " ").trim();
function checker(pool) {
  const w = nz(pool).split(" "), P = w.join(" "), tri = new Set();
  for (let i = 0; i < w.length - 2; i++) tri.add(w[i] + " " + w[i + 1] + " " + w[i + 2]);
  const part = n => { if (P.includes(n)) return true; const x = n.split(" "); if (x.length < 4) return false; let h = 0, t = 0;
    for (let i = 0; i < x.length - 2; i++) { t++; if (tri.has(x[i] + " " + x[i + 1] + " " + x[i + 2])) h++ } return h / t >= .8 };
  const found = s => { const ps = s.split(/\.\.\.|…/).map(nz).filter(Boolean); return ps.length > 0 && ps.every(part) };   // each piece between "..." checked on its own
  return a => { let n = 0, bad = 0; for (const m of a.matchAll(/(?:"|“)([^"”]{25,}?)(?:"|”)/g)) { n++; if (!found(m[1])) bad++ } return { n, bad } };
}
const clean = t => t.replace(/(“[^”]*”|"[^"]*")|\s*[\u2014\u2013]\s*/g, (m, q) => q || " - ");   // no long dashes outside quotes: use a plain hyphen
const sha = async s => [...new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(s)))].map(b => b.toString(16).padStart(2, "0")).join("");
const J = (o, s, h) => new Response(JSON.stringify(o), { status: s || 200, headers: { "Content-Type": "application/json", ...h } });
const slow = (ms) => new Promise((_, r) => setTimeout(() => r(Object.assign(new Error("timeout"), { status: 0 })), ms));
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const EVENTS = new Set(["page", "leave", "subject_open", "file_open", "download", "video", "watch_all", "song", "memory", "slide", "tile", "cat", "siren", "theme", "whatsapp", "ai_open", "ai_topic", "ai_files", "ai_key", "notif", "click"]);
const BOT = /bot|crawl|spider|slurp|headless|lighthouse|pingdom|uptime|monitor|facebookexternalhit|preview|curl|wget|python-requests/i;
const KEYLIKE = /\b(sk-[A-Za-z0-9_-]{20,}|gsk_[A-Za-z0-9]{20,}|AIza[0-9A-Za-z_-]{30,}|sb_secret_\w+|eyJ[A-Za-z0-9_-]{30,}\.[A-Za-z0-9_-]{20,})/;

// ---- health: remember which AIs are failing, skip them for a while (tried last, never dropped) ----
let H = null, Ht = 0, rr = Math.floor(Math.random() * 100);
async function loadH(env) { if (H && Date.now() - Ht < 20000) return H; try { H = JSON.parse(await env.KV.get("health") || "{}") } catch { H = {} } Ht = Date.now(); return H }
const saveH = env => env.KV.put("health", JSON.stringify(H)).catch(() => {});
const redact = t => String(t || "").replace(new RegExp(KEYLIKE.source, "g"), "[key]");
function classify(e) {
  const m = String(e.detail || e.message || "");
  if (e.status === 413 || /request too large|context length|maximum context|too many tokens|reduce the length|too long|exceeds? the (max|limit)/i.test(m) && e.status !== 429) return "too_large";
  if (e.status === 429) return "rate_limit";
  if (e.status === 401 || e.status === 403) return "auth";
  if (e.status === 404) return "not_found";
  if (e.status === 400) return "bad_request";
  if (e.status >= 500) return "server";
  if (e.name === "AbortError" || e.status === 0 || /timeout/i.test(m)) return "timeout";
  return "error";
}
function markFail(p, e, kind) {
  if (kind === "too_large") return 0;                                   // our request was too big, not the key's fault
  const h = H[p.id] || { f: 0, u: 0 }; h.f++; let m = 0;
  if (kind === "auth") m = 120;                                         // bad or disabled key: long rest
  else if (kind === "not_found") m = 240;                               // model name gone: long rest
  else if (e.retry) m = Math.max(1, Math.ceil(e.retry / 60));           // provider told us when to come back
  else if (kind === "rate_limit") m = h.f >= 3 ? 5 : 1;
  else if (kind === "bad_request") m = 5;
  else if (h.f >= 2) m = SETTINGS.skipMinutes[Math.min(h.f - 2, SETTINGS.skipMinutes.length - 1)];
  if (m) h.u = Date.now() + m * 60000; H[p.id] = h; return m;
}
async function callAI(p, env, msgs, maxTokens, E, timeoutMs, useEffort) {
  if (p.cf) { const r = await Promise.race([env.AI.run(p.model, { messages: msgs, max_tokens: Math.min(maxTokens, 1200), temperature: .2 }), slow(timeoutMs)]); return r.response || "" }
  const ac = new AbortController(), t = setTimeout(() => ac.abort(), timeoutMs);
  try {
    const body = { model: p.model, messages: msgs, temperature: .2, max_tokens: maxTokens, ...(p.effort && useEffort ? { reasoning_effort: E.reason } : {}) };
    const r = await fetch(p.url, { method: "POST", signal: ac.signal, headers: { "Content-Type": "application/json", Authorization: "Bearer " + p.apiKey }, body: JSON.stringify(body) });
    if (!r.ok) {
      let detail = ""; try { const j = JSON.parse(await r.text()); detail = (j.error && (j.error.message || j.error)) || j.message || JSON.stringify(j) } catch {}
      throw Object.assign(new Error("http " + r.status), { status: r.status, retry: +r.headers.get("retry-after") || 0, detail: redact(String(detail)).slice(0, 240) });
    }
    return (await r.json()).choices?.[0]?.message?.content || "";
  } catch (e) { if (e.name === "AbortError") { e.status = 0; e.detail = "no answer in time" } throw e } finally { clearTimeout(t) }
}

const hits = new Map();
function limited(ip, bucket, max) { const k = bucket + ip, n = Date.now(), w = SETTINGS.windowMin * 60000, a = (hits.get(k) || []).filter(t => n - t < w); a.push(n); hits.set(k, a); if (hits.size > 5000) hits.clear(); return a.length > max }

// ---- saving answers (for training later) and key events (what happened to each key) ----
async function sb(env, method, path, body) {
  if (!env.SUPABASE_URL || !env.SUPABASE_SERVICE_KEY) return;
  try {
    const r = await fetch(env.SUPABASE_URL + "/rest/v1/" + path, { method, headers: { "Content-Type": "application/json", apikey: env.SUPABASE_SERVICE_KEY, Authorization: "Bearer " + env.SUPABASE_SERVICE_KEY, Prefer: "return=minimal" }, body: body ? JSON.stringify(body) : undefined });
    if (!r.ok) console.log("supabase", method, path, r.status);
  } catch (e) { console.log("supabase failed", e.message) }
}
const logRow = (env, row) => sb(env, "POST", "ai_logs", row);
const logEvents = (env, rows) => rows.length ? sb(env, "POST", "ai_key_events", rows) : Promise.resolve();
const patchRow = (env, id, fields) => UUID.test(id || "") ? sb(env, "PATCH", "ai_logs?id=eq." + id, fields) : Promise.resolve();
async function ping(env) {                       // keeps the free Supabase project from pausing
  if (!env.SUPABASE_URL || !env.SUPABASE_KEY) return;
  try { const r = await fetch(env.SUPABASE_URL + "/rest/v1/subjects?select=id&limit=1", { headers: { apikey: env.SUPABASE_KEY } }); console.log("Supabase ping:", r.status) }
  catch (e) { console.log("Supabase ping failed:", e.message) }
}
async function prune(env) {                      // key events older than 14 days are not needed any more
  await sb(env, "DELETE", "ai_key_events?created_at=lt." + encodeURIComponent(new Date(Date.now() - 14 * 86400000).toISOString()));
  await sb(env, "DELETE", "analytics_events?created_at=lt." + encodeURIComponent(new Date(Date.now() - 120 * 86400000).toISOString()));   // visitor tracker data is kept for 120 days
}

// ---- one question, start to finish. send() reports live status ("thinking", "checking" ...) ----
async function ask(b, env, ctx, ip, send) {
  const q = String(b.q || "").slice(0, 400).trim(); if (!q) return { status: 400, error: "Empty question." };
  const aside = b.aside === true, topic = b.topic === "general" || aside ? "general" : "book";
  const effort = EFFORT[b.effort] ? b.effort : "balanced", E = EFFORT[effort];
  const mode = ["short", "normal", "simple", "detailed"].includes(b.mode) ? b.mode : "normal";
  const passages = (b.passages || []).slice(0, E.passages).map((p, i) => ({ l: String(p.l || "").slice(0, 40), t: String(p.t || "").slice(0, 2500), r: Number.isFinite(+p.r) ? +p.r : i, o: Number.isFinite(+p.o) ? +p.o : i }));
  const bg = (b.bg || []).slice(0, 4).map(x => String(x).slice(0, 14000));
  const hist = (b.hist || []).slice(-E.hist).map(h => ({ q: String(h.q || "").slice(0, 300), a: String(h.a || "").slice(0, E.histChars) }));
  const book = topic === "general" ? "general" : String(b.book || "own").slice(0, 60), title = String(b.title || "this text").slice(0, 100);
  const sid = String(b.sid || "").slice(0, 40) || null, id = crypto.randomUUID();
  const base = { id, topic, book: b.book && b.book !== "general" ? String(b.book).slice(0, 60) : null, subject_id: String(b.subject || "").slice(0, 40) || null, mode, effort, question: q, sid, source: "worker", passages: passages.length };
  if (b.retry && b.prev) ctx.waitUntil(patchRow(env, String(b.prev), { retried: true }));   // "Try again" = the last answer was not good enough

  const cacheable = book !== "own" && (topic === "general" || passages.length > 0 || bg.length > 0) && hist.length === 0;
  const ck = cacheable ? "c:" + await sha(`${SETTINGS.CACHE_VERSION}|${book}|${aside ? "a" : "t"}|${mode}|${effort}|${nz(q)}`) : null;
  let avoid = "";
  if (ck) {
    const old = await env.KV.get(ck, "json").catch(() => null);
    if (old && !b.retry) { ctx.waitUntil(logRow(env, { ...base, answer: old.a, provider: old.p, verified: true, cached: true })); return { answer: old.a, provider: old.p, cached: true, verified: true, id } }
    if (old && b.retry) { avoid = old.p; await env.KV.delete(ck).catch(() => {}) }   // "Try again" throws the old answer away
  }

  const check = topic === "book" ? checker(passages.map(p => p.t).join(" ")) : () => ({ n: 0, bad: 0 });
  await loadH(env);
  rr++;                                                        // keys take turns from question to question
  const all = expandProviders(env), now = Date.now();
  let up = [...all.filter(p => !(H[p.id]?.u > now)), ...all.filter(p => H[p.id]?.u > now)];   // resting ones go LAST, but are still tried
  if (effort === "deep") up = [...up.filter(p => p.strong), ...up.filter(p => !p.strong)];     // strongest AIs first for Deep thinking
  if (avoid) up = [...up.filter(p => p.name !== avoid.split(":")[0]), ...up.filter(p => p.name === avoid.split(":")[0])];

  const started = Date.now(), events = [], tmo = SETTINGS.timeoutMs * (effort === "deep" ? 2 : 1);
  let best = null, changed = false, n = 0, fake = 0;
  const ev = (p, kind, extra) => events.push({ key_name: p.label || "", key_hint: p.hint || "", provider: p.name, model: p.model, kind, log_id: id, ...extra });
  for (const p of up) {
    if (Date.now() - started > SETTINGS.budgetMs) break;
    let factor = 1, useEffort = true;
    for (let attempt = 0; attempt < 3; attempt++) {
      const f = fit({ title, topic, aside, mode, effort, passages, bg, hist, q }, Math.floor(p.budget * factor), E);
      const msgs = [{ role: "system", content: buildPrompt({ title, topic, mode, effort, passages: f.passages, bg: f.bg, aside }) },
        ...f.hist.flatMap(h => [{ role: "user", content: h.q }, { role: "assistant", content: h.a }]), { role: "user", content: q }];
      await send({ s: n++ ? "retrying" : "thinking" });
      const t0 = Date.now(), left = Math.max(5000, SETTINGS.budgetMs - (t0 - started) + 8000);
      try {
        const a = clean((await callAI(p, env, msgs, f.maxTokens, E, Math.min(tmo, left), useEffort)).trim());
        if (!a) throw Object.assign(new Error("empty"), { status: 0, detail: "empty answer" });
        if (H[p.id]) { delete H[p.id]; changed = true }
        await send({ s: "checking" });
        const c = check(a);
        if (c.bad === 0) {                                  // quotes all real: accept
          ev(p, "ok", { status: 200, ms: Date.now() - t0, req_tokens: f.tokens });
          if (ck && (c.n > 0 || bg.length > 0 || topic === "general")) await env.KV.put(ck, JSON.stringify({ a, p: p.name }), { expirationTtl: SETTINGS.cacheDays * 86400 }).catch(() => {});
          if (changed) await saveH(env);
          ctx.waitUntil(Promise.all([logRow(env, { ...base, passages: f.passages.length, answer: a, provider: p.name, verified: true, quotes: c.n, quotes_bad: 0, retried: false }), logEvents(env, events)]));
          return { answer: a, provider: p.name + ":" + p.model, verified: true, id };
        }
        ev(p, "fake_quote", { status: 200, ms: Date.now() - t0, req_tokens: f.tokens, detail: c.bad + " of " + c.n + " quotes not found in the book" });
        if (!best || c.bad < best.bad) best = { a, bad: c.bad, n: c.n, p: p.name, m: p.model, ps: f.passages.length };   // made-up quote: try the next AI (not the key's fault)
        fake++; break;
      } catch (e) {
        const kind = classify(e), ms = Date.now() - t0;
        console.log("AI failed:", p.id, e.status, kind, e.detail || e.message);
        if (kind === "too_large" && attempt < 2) { ev(p, kind, { status: e.status || 0, ms, req_tokens: f.tokens, detail: e.detail }); factor *= .62; continue }   // shrink and ask the same key again
        if (kind === "bad_request" && p.effort && useEffort && attempt < 2) { ev(p, kind, { status: e.status, ms, req_tokens: f.tokens, detail: e.detail }); useEffort = false; continue }
        const rest = markFail(p, e, kind); changed = true;
        ev(p, kind, { status: e.status || 0, ms, req_tokens: f.tokens, detail: e.detail || e.message, rest_min: rest || 0 }); break;
      }
    }
    if (fake >= SETTINGS.fakeTries) break;
  }
  if (changed) await saveH(env);
  if (best) { ctx.waitUntil(Promise.all([logRow(env, { ...base, passages: best.ps, answer: best.a, provider: best.p, verified: false, quotes: best.n, quotes_bad: best.bad }), logEvents(env, events)])); return { answer: best.a, provider: best.p + ":" + best.m, verified: false, id } }
  ctx.waitUntil(logEvents(env, events));
  return { status: 503, error: "ආනා's AI helpers are all busy or out of free limit right now. Please try again in a minute.", tried: events.length };
}

const enc = new TextEncoder();
export default {
  async fetch(req, env, ctx) {
    const cors = { "Access-Control-Allow-Origin": env.ALLOWED_ORIGIN || "*", "Access-Control-Allow-Headers": "Content-Type", Vary: "Origin" };
    const url = new URL(req.url), path = url.pathname.replace(/\/+$/, "") || "/";
    if (req.method === "OPTIONS") return new Response(null, { headers: { ...cors, "Access-Control-Allow-Methods": "POST, GET" } });
    if (req.method === "GET" && path === "/health") {                       // open this address in a browser to check the setup
      await loadH(env); const now = Date.now(), ps = expandProviders(env);
      const resting = {}; ps.forEach(p => { const u = H[p.id]?.u; if (u > now) resting[p.id] = Math.ceil((u - now) / 60000) + " min" });
      return J({ ok: true, worker: "dsvb-ai v2.2", kv: !!env.KV, workersAI: !!env.AI, aiKeys: new Set(ps.map(p => p.label)).size, ais: [...new Set(ps.map(p => p.name + ":" + p.label))], entries: ps.length,
        resting, saving: !!(env.SUPABASE_URL && env.SUPABASE_SERVICE_KEY), originLocked: !!env.ALLOWED_ORIGIN }, 200, cors);
    }
    if (req.method !== "POST" || (env.ALLOWED_ORIGIN && req.headers.get("Origin") !== env.ALLOWED_ORIGIN)) return J({ error: "Not allowed." }, 403, cors);
    const ip = req.headers.get("CF-Connecting-IP") || "x";
    let b; try { const raw = await req.text(); if (raw.length > 160000) throw 0; b = JSON.parse(raw) } catch { return J({ error: "Bad request." }, 400, cors) }

    if (path === "/track") {                                                 // anonymous visitor tracker (page views, downloads, videos ...)
      if (limited(ip, "trk", 300) || BOT.test(req.headers.get("User-Agent") || "")) return J({ ok: true }, 200, cors);   // too fast or a robot: quietly ignore
      const sid = String(b.sid || ""); if (!/^[A-Za-z0-9_-]{6,40}$/.test(sid)) return J({ error: "Bad id." }, 400, cors);
      const cf = req.cf || {};                                                // country and region come from Cloudflare; the IP address is never stored
      const common = { sid, device: ["m", "t", "d"].includes(b.d) ? b.d : null, country: String(cf.country || "").slice(0, 3) || null, region: String(cf.region || "").slice(0, 60) || null, tz: String(b.tz || "").slice(0, 40) || null, lang: String(b.lang || "").slice(0, 12) || null };
      const rows = (Array.isArray(b.ev) ? b.ev : []).slice(0, 12).filter(e => e && EVENTS.has(e.e)).map(e => ({ ...common, event: e.e, page: String(e.p || "").slice(0, 80) || null, target: String(e.t || "").slice(0, 160) || null,
        meta: e.m && typeof e.m === "object" && JSON.stringify(e.m).length <= 300 ? e.m : null }));
      if (rows.length) ctx.waitUntil(sb(env, "POST", "analytics_events", rows));
      return J({ ok: true }, 200, cors);
    }
    if (path === "/feedback") {                                              // thumbs up/down and "copied" signals
      if (limited(ip, "fb", 120)) return J({ error: "Slow down." }, 429, cors);
      if (!UUID.test(String(b.id || ""))) return J({ error: "Bad id." }, 400, cors);
      const f = {}; if (b.rating === 1 || b.rating === -1) f.rating = b.rating; if (b.copied === true) f.copied = true;
      if (Object.keys(f).length) ctx.waitUntil(patchRow(env, b.id, f));
      return J({ ok: true }, 200, cors);
    }
    if (path === "/log") {                                                   // answers from students who use their OWN key (never receives the key)
      if (limited(ip, "log", 60)) return J({ error: "Slow down." }, 429, cors);
      const qq = String(b.q || "").slice(0, 400).trim(), aa = String(b.a || "").slice(0, 8000).trim();
      if (!qq || !aa) return J({ error: "Empty." }, 400, cors);
      if (KEYLIKE.test(qq) || KEYLIKE.test(aa)) return J({ error: "That looks like a secret key, so it was not saved." }, 400, cors);
      const id = crypto.randomUUID();
      ctx.waitUntil(logRow(env, { id, source: "byok", topic: b.topic === "general" ? "general" : "book", book: String(b.book || "").slice(0, 60) || null, subject_id: String(b.subject || "").slice(0, 40) || null,
        mode: ["short", "normal", "simple", "detailed"].includes(b.mode) ? b.mode : null, effort: EFFORT[b.effort] ? b.effort : null, question: qq, answer: aa,
        provider: "byok:" + String(b.provider || "").replace(/[^a-z0-9.-]/gi, "").slice(0, 40), verified: false, quotes: +b.quotes || 0, quotes_bad: +b.quotes_bad || 0, passages: +b.passages || 0, sid: String(b.sid || "").slice(0, 40) || null }));
      return J({ id }, 200, cors);
    }

    if (limited(ip, "ask", SETTINGS.perIp)) return J({ error: "You're asking very quickly! Take a short break and try again in a few minutes." }, 429, cors);
    if (!b.stream) {                                                         // plain answer (JSON)
      const r = await ask(b, env, ctx, ip, async () => {});
      return r.error ? J({ error: r.error, tried: r.tried }, r.status, cors) : J(r, 200, cors);
    }
    const { readable, writable } = new TransformStream(), w = writable.getWriter();   // live status lines, then the answer
    const send = o => w.write(enc.encode(JSON.stringify(o) + "\n")).catch(() => {});
    ctx.waitUntil((async () => {
      try { await send({ s: "start" }); const r = await ask(b, env, ctx, ip, send); await send(r.error ? { error: r.error, tried: r.tried } : { done: true, ...r }) }
      catch (e) { console.log("ask crashed", e && e.message); await send({ error: "Something went wrong. Please try again." }) }
      finally { await w.close().catch(() => {}) }
    })());
    return new Response(readable, { headers: { "Content-Type": "application/x-ndjson", "Cache-Control": "no-store", ...cors } });
  },
  async scheduled(event, env, ctx) { ctx.waitUntil(Promise.all([ping(env), prune(env)])) }
};
