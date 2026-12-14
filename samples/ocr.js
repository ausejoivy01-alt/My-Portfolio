// Free screenshot reading, done in the browser (nothing is sent anywhere, no key, no cost).
//   1) Tesseract.js turns the screenshot into text.
//   2) guessScanText() turns that text (or any pasted email / form text) into rows the
//      Morning scans importer understands: Glofox tables or "Scan, Name, Note" email rows.
// It's best-effort: always check the rows on the "Check and save" screen.

const TESSERACT_CDN = "https://cdn.jsdelivr.net/npm/tesseract.js@5/dist/tesseract.min.js";
let workerP = null;

function loadScript(src) {
  return new Promise((res, rej) => {
    if (window.Tesseract) return res();
    const s = document.createElement("script");
    s.src = src; s.onload = res; s.onerror = () => rej(new Error("Couldn't load the screenshot reader. Check the internet connection."));
    document.head.appendChild(s);
  });
}

async function worker() {
  if (!workerP) workerP = (async () => { await loadScript(TESSERACT_CDN); return window.Tesseract.createWorker("eng"); })();
  return workerP;
}

// dataUrl → plain text
export async function ocrImage(dataUrl, onProgress) {
  const w = await worker();
  onProgress?.("Reading text…");
  const { data } = await w.recognize(dataUrl);
  return data.text || "";
}

// ------------------------------------------------------------------ text → rows
const EMAIL = /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/;
const PHONE = /(?:\+?61\s?|0)?4\d{2}[\s-]?\d{3}[\s-]?\d{3}\b|\(0\d\)\s?\d{4}\s?\d{4}|\b0\d\s?\d{4}\s?\d{4}\b/;
const DATE = /\b\d{1,2}[/.-]\d{1,2}(?:[/.-]\d{2,4})?\b/g;
const q = (v) => { const s = String(v ?? "").replace(/\s+/g, " ").trim(); return /[",]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; };
const cap = (s) => s.replace(/\s+/g, " ").trim().replace(/\b([a-z])/g, (c) => c.toUpperCase());

const SECTION_WORDS = [
  ["new", /new member(ship)?s?\b/i], ["expiring", /expir/i], ["lost", /lost member(ship)?s?|cancell?ed member(ship)?s?/i], ["signups", /new accounts?|new sign ?ups?|new clients?/i],
];
const HEAD = {
  new: ["New Members", "Full Name,Email,Phone,Lead source,Lead entry point,Membership Name,Plan Name,Purchased date,State,Current membership status,End Date,Payment method,Price paid"],
  expiring: ["Expiring Members:", "Full Name,Email,Phone,Membership Name,Expiry Date"],
  lost: ["Lost Members:", "Full Name,Email,Phone,Membership Name,Status"],
  signups: ["New Accounts/ New Signups", "Full Name,Email,Phone,Notes"],
};
const SLASHDATE = /\b\d{1,2}\/\d{1,2}\/\d{2,4}\b/;
const MEMB = /hive|youth|platinum|gold|perform|recover|silver|seniors|membership|reset|kickstart|train|pass|intro/i;
const NOISE = /\b(ACTIVE|OVERDUE|PAUSED|CARD|DIRECT[_ ]DEBIT|FLEXIBLE|CASH|N\/A|First-Time|Returning|Continuing|Cancelled|Expired)\b/gi;

// Long emails wrap onto 2–3 lines in Glofox's table. Glue the pieces back together.
function mergeWrapped(lines) {
  const L = lines.map((l) => l.replace(/[|]/g, " ").replace(/\s+/g, " ").trim()).filter(Boolean);
  const out = [];
  const lone = (l) => /^\S+$/.test(l);
  for (let i = 0; i < L.length; i++) {
    const l = L[i];
    // a lone piece just before the line holding "…@…" is the start of that email
    if (lone(l) && !l.includes("@") && /[0-9+._-]/.test(l) && i + 1 < L.length && /\S@\S/.test(L[i + 1])) { L[i + 1] = L[i + 1].replace(/(\S*@\S+)/, (m) => l + m); continue; }
    // a lone "name@h" piece: the rest of the domain ("otmail.com") is on the next line
    if (lone(l) && /@/.test(l) && !EMAIL.test(l) && i + 1 < L.length) { const n = L[i + 1].replace(/(^|\s)([a-z0-9-]+(?:\.[a-z0-9-]+)+)(?=\s|$)/i, (m, sp, d) => sp + l + d); if (n !== L[i + 1]) { L[i + 1] = n; continue; } }
    // a short lone tail just after it ("u", "com", ".au") is the end of that email
    if (lone(l) && /^[a-z.]{1,8}$/.test(l) && out.length && /@\S+/.test(out[out.length - 1])) { out[out.length - 1] = out[out.length - 1].replace(/(\S*@\S+)/, (m) => m + l); continue; }
    out.push(l);
  }
  return out;
}
const dropInitials = (name) => name.replace(/^([A-Z]{1,3})\s+(?=[A-Z][a-z])/, "");

// Glofox table screenshot → rows (one per line that has an email address)
function guessTables(rawLines, forced = null) {
  const out = { new: [], expiring: [], lost: [], signups: [] };
  let sec = forced;
  const lines = mergeWrapped(rawLines);
  for (const raw of lines) {
    const line = raw.replace(/[|]/g, " ").replace(/\s+/g, " ").trim();
    if (!line) continue;
    const hit = !EMAIL.test(line) && SECTION_WORDS.find(([, re]) => re.test(line));
    if (hit) { if (!forced) sec = hit[0]; continue; }
    const em = line.match(EMAIL);
    let name, rest, email = "", note = "";
    if (em) {
      name = dropInitials(cap(line.slice(0, em.index).replace(/[^A-Za-z' -]/g, " "))).trim();
      email = em[0];
      rest = line.slice(em.index + em[0].length);
    } else {
      // no readable email, but clearly a member row (name + date + phone or membership): keep it, email left blank
      if (!SLASHDATE.test(line) || !(PHONE.test(line) || MEMB.test(line))) continue;
      const nm = line.match(/^(?:[A-Z]{1,3}\s+)?([A-Z][a-z'’-]+(?:\s+[A-Z][a-z'’-]+){1,3})/);
      if (!nm) continue;
      name = nm[1]; rest = line.slice(nm[0].length); note = "Email not readable in the screenshot: check it in Glofox";
    }
    const ph = rest.match(PHONE); const phone = ph ? ph[0].replace(/[\s-]/g, "") : "";
    if (ph) rest = rest.replace(ph[0], " ");
    const dates = rest.match(DATE) || [];
    const status = (rest.match(/\b(Cancelled|Expired)\b/i) || [])[0] || "";
    const price = (rest.match(/\$?\b(\d{2,3}(?:\.\d{2})?)\s*$/) || [])[1] || "";
    const membership = rest.replace(DATE, " ").replace(NOISE, " ").replace(/\$?\b\d{2,3}(?:\.\d{2})?\s*$/, " ").replace(/\s+/g, " ").trim().replace(/^[^A-Za-z0-9]+/, "").replace(/^(.+?)\s+\1$/, "$1");
    const s = sec || (status ? "lost" : dates.length && !price ? "expiring" : membership ? "new" : "signups");
    if (s === "new") out.new.push([name, email, phone, "", "", membership, membership, dates[0] || "", note, "", "", "", price]);
    if (s === "expiring") out.expiring.push([name, email, phone, membership, dates[dates.length - 1] || ""]);
    if (s === "lost") out.lost.push([name, email, phone, membership, status || "Cancelled"]);
    if (s === "signups") out.signups.push([name, email, phone, [membership, note].filter(Boolean).join(" · ")]);
  }
  return Object.entries(out).filter(([, rows]) => rows.length)
    .map(([k, rows]) => [HEAD[k][0], HEAD[k][1], ...rows.map((r) => r.map(q).join(","))].join("\n")).join("\n\n");
}

// Email / form text → one "Scan, Name, Note" row
function field(text, labels) {
  for (const l of labels) {
    const m = text.match(new RegExp(`(?:^|\\n)\\s*${l}\\s*[:\\-–]?\\s*(.+)`, "i"));
    if (m && m[1].trim()) return m[1].trim();
  }
  return "";
}
function guessForm(text) {
  const t = text.replace(/\r/g, "");
  const low = t.toLowerCase();
  const scan = /pause|suspend|freeze|hold/.test(low) ? "Pause Membership"
    : /upgrade|downgrade|change (my )?membership|switch/.test(low) ? "Upgrade/Downgrade Request"
    : /cancel/.test(low) ? "Cancel Membership"
    : /refund/.test(low) ? "Refund"
    : /inquir|enquir|interested|question|how much|price|call me|callback|call back/.test(low) ? "Membership Inquiry" : "Other";

  let name = field(t, ["full name", "member name", "name of member", "your name", "client name", "name"]);
  if (!name) { const f = field(t, ["first name"]), l = field(t, ["last name", "surname"]); name = [f, l].filter(Boolean).join(" "); }
  if (!name) { const fr = t.match(/from\s*:\s*([^<\n]+?)\s*(?:<|\n|$)/i); if (fr) name = fr[1]; }
  if (!name) { const sg = t.match(/(?:thanks|thank you|regards|cheers|kind regards)[,!.\s]*\n\s*([A-Z][a-z]+(?:\s+[A-Z][a-z]+)+)/); if (sg) name = sg[1]; }
  name = cap(name.replace(EMAIL, "").replace(/[^A-Za-z' -]/g, " ")).split(" ").slice(0, 4).join(" ");

  const dates = t.match(DATE) || [];
  const reason = field(t, ["reason for (?:pausing|cancell?ation|cancelling|change)", "reason", "why"]);
  const membership = field(t, ["membership type", "current membership", "membership", "plan"]);
  const effective = field(t, ["effective date", "last date", "cancellation date", "end date"]);
  const submitted = field(t, ["submitted", "date submitted", "submission date", "sent"]);
  const best = field(t, ["best time to call", "best time"]);
  const toPlan = field(t, ["new membership", "change to", "upgrade to", "downgrade to"]);
  const message = field(t, ["message", "enquiry", "inquiry", "comments?", "details", "question"]);
  const email = (t.match(EMAIL) || [])[0] || "";
  const phone = (t.match(PHONE) || [])[0] || "";

  const bits = [];
  if (scan === "Pause Membership" && dates.length >= 2) bits.push(`Pause date: ${dates[0]} - ${dates[1]}`);
  if (membership) bits.push(`Membership: ${membership}`);
  if (toPlan) bits.push(`To: ${toPlan}`);
  if (effective) bits.push(`Effective date: ${effective}`);
  if (reason) bits.push(`Reason: ${reason}`);
  if (submitted) bits.push(`Submitted: ${submitted}`);
  if (message) bits.push(message);
  if (best) bits.push(`Best time to call: ${best}`);
  if (phone) bits.push(phone);
  if (email) bits.push(email);
  if (/refund/.test(low) && scan !== "Refund") bits.push("Requesting refund");
  if (bits.length < 2) bits.push(t.replace(/\s+/g, " ").trim().slice(0, 240));

  return ["Email Scans:", "Scan,Name,Note", [scan, name || "Unknown – check", bits.map((b) => String(b).trim()).filter(Boolean).join(" , ").replace(/[\s,]+$/, "")].map(q).join(",")].join("\n");
}

// kind: what the person said they pasted (dropdown). "auto" lets the hub guess.
const FORCE = { newMembers: "new", expiring: "expiring", lost: "lost", signups: "signups" };
export function guessScanText(text, kind = "auto") {
  const lines = String(text || "").split(/\n/);
  if (FORCE[kind]) return guessTables(lines, FORCE[kind]);
  if (kind === "email") return guessForm(text);
  const emailLines = lines.filter((l) => EMAIL.test(l)).length;
  const looksTable = emailLines >= 2 || /full name/i.test(text) || SECTION_WORDS.some(([, re]) => lines.some((l) => re.test(l) && l.length < 40));
  if (looksTable && emailLines) return guessTables(lines);
  return guessForm(text);
}
