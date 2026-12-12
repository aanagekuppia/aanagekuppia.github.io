// Builds ai/library/catalog.json by looking at the folders. You normally never run this by hand:
// the GitHub Action "build-library-catalog" runs it every time you push a new book.
// To run it yourself (needs Node):  node tools/build-catalog.mjs
import fs from "fs";
import path from "path";
import { fileURLToPath } from "url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "ai", "library");
const subjects = JSON.parse(fs.readFileSync(path.join(ROOT, "subjects.json"), "utf8"));
const byId = Object.fromEntries(subjects.map((s) => [s.id, s]));
const FILE_KIND = { "book.txt": ["Full text", "book"], "book.pdf": ["Full text", "book"], "book.docx": ["Full text", "book"], "book.epub": ["Full text", "book"],
  "notes.txt": ["Study notes", "notes"], "notes.pdf": ["Study notes", "notes"], "notes.docx": ["Study notes", "notes"] };
const OK_EXT = new Set([".txt", ".pdf", ".docx", ".doc", ".pptx", ".epub", ".md"]);
const books = [], problems = [];

function addBook(dir, rel) {
  let meta;
  try { meta = JSON.parse(fs.readFileSync(path.join(dir, "meta.json"), "utf8")); }
  catch (e) { problems.push(`${rel.join("/")}: meta.json is not valid JSON (${e.message})`); return; }
  if (!fs.existsSync(path.join(dir, "book.txt"))) { problems.push(`${rel.join("/")}: has no book.txt, skipped`); return; }
  let year = null, sem = null, subject = null, group = "other", category = null;
  const ym = /^year(\d)$/.exec(rel[0] || ""), sm = /^sem(\d)$/.exec(rel[1] || "");
  if (ym && sm && rel.length >= 4) {
    year = +ym[1]; sem = +sm[1]; subject = `y${year}s${sem}-${rel[2]}`; group = "year";
    if (!byId[subject]) problems.push(`${rel.join("/")}: the folder "${rel[2]}" is not one of the known subject folders (check the spelling)`);
  } else if (rel[0] === "other") { if (rel.length > 2) category = rel[1]; }
  else { problems.push(`${rel.join("/")}: not inside yearN/semN/subject/ or other/, so students will not see it`); return; }
  const downloads = fs.readdirSync(dir).filter((f) => OK_EXT.has(path.extname(f).toLowerCase())).map((f) => {
    const k = FILE_KIND[f.toLowerCase()], ext = path.extname(f).slice(1).toUpperCase();
    const label = k ? `${k[0]} (${ext})` : `${path.basename(f, path.extname(f)).replace(/[-_]+/g, " ")} (${ext})`;
    return { file: f, label, kind: k ? k[1] : "other", size: fs.statSync(path.join(dir, f)).size };
  }).sort((a, b) => (a.kind === "book" ? 0 : a.kind === "notes" ? 1 : 2) - (b.kind === "book" ? 0 : b.kind === "notes" ? 1 : 2) || a.label.localeCompare(b.label));
  const id = meta.id || rel[rel.length - 1];
  if (books.some((b) => b.id === id)) { problems.push(`${rel.join("/")}: another book already uses the id "${id}", skipped`); return; }
  books.push({ id, path: rel.join("/"), title: meta.title || id, author: meta.author || "", blurb: meta.blurb || "", labelWord: meta.labelWord || "Chapter",
    group, year, semester: sem, subject, subjectName: subject && byId[subject] ? byId[subject].name : null, category, hasNotes: fs.existsSync(path.join(dir, "notes.txt")), downloads });
}
function walk(dir, rel) {
  for (const ent of fs.readdirSync(dir, { withFileTypes: true })) {
    if (!ent.isDirectory()) continue;
    const p = path.join(dir, ent.name), r = [...rel, ent.name];
    if (fs.existsSync(path.join(p, "meta.json"))) addBook(p, r); else walk(p, r);
  }
}
walk(ROOT, []);
books.sort((a, b) => (a.year || 9) - (b.year || 9) || (a.semester || 9) - (b.semester || 9) || String(a.subject).localeCompare(String(b.subject)) || a.title.localeCompare(b.title));
fs.writeFileSync(path.join(ROOT, "catalog.json"), JSON.stringify({ books }, null, 2) + "\n");
console.log(`catalog.json: ${books.length} book(s)`);
books.forEach((b) => console.log(`  - ${b.title}  [${b.group === "year" ? `Year ${b.year} / Sem ${b.semester} / ${b.subjectName || b.subject}` : "Other" + (b.category ? " / " + b.category : "")}]  files: ${b.downloads.map((d) => d.file).join(", ")}`));
if (problems.length) { console.log("\nThings to check:"); problems.forEach((p) => console.log("  ! " + p)); }
