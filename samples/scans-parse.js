// Morning Scans reader.
// Understands the same layout as the "Morning Scans" Google Sheet:
//   date line ("December 9, 2026"), then Glofox blocks (New Members, Expiring Members,
//   Lost Members, New Accounts/New Signups), then Email Scans (Scan, Name, Note).
// Also reads the "Actions" tab (Section, Member / Item, Details, Action, Priority, Owner, Status, Notes, IVY NOTES)
// and plain Glofox CSV exports (no date line → uses the scan date you pick).

const MONTHS = ['january','february','march','april','may','june','july','august','september','october','november','december'];
const DATE_LINE = /^(january|february|march|april|may|june|july|august|september|october|november|december)\s+(\d{1,2}),?\s*(\d{4})$/i;
const pad = (n) => String(n).padStart(2, '0');
const clean = (s) => String(s ?? '').replace(/\s+/g, ' ').trim();

export function rowsFromText(text) {
  // Pasted from Google Sheets → tab separated. Otherwise treat as CSV.
  if (text.includes('\t')) return text.split(/\r?\n/).map((l) => l.split('\t'));
  const rows = [];
  let row = [], cell = '', q = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (q) {
      if (c === '"' && text[i + 1] === '"') { cell += '"'; i++; }
      else if (c === '"') q = false;
      else cell += c;
    } else if (c === '"') q = true;
    else if (c === ',') { row.push(cell); cell = ''; }
    else if (c === '\n' || c === '\r') {
      if (c === '\r' && text[i + 1] === '\n') i++;
      row.push(cell); rows.push(row); row = []; cell = '';
    } else cell += c;
  }
  row.push(cell); rows.push(row);
  return rows;
}

export function parseDMY(s, fallbackYear) {
  const v = clean(s);
  if (!v) return null;
  if (/^\d{5}$/.test(v)) { // Excel serial date
    const d = new Date(Date.UTC(1899, 11, 30) + Number(v) * 864e5);
    return d.toISOString().slice(0, 10);
  }
  const m = v.match(/^(\d{1,2})[/-](\d{1,2})(?:[/-](\d{2,4}))?$/);
  if (!m) return null;
  let d = +m[1], mo = +m[2];
  if (mo > 12 && d <= 12) [d, mo] = [mo, d];
  let y = m[3] ? +m[3] : fallbackYear;
  if (y < 100) y += 2000;
  if (!y || mo < 1 || mo > 12 || d < 1 || d > 31) return null;
  return `${y}-${pad(mo)}-${pad(d)}`;
}

export function parsePauseDates(text, scanDate) {
  const year = scanDate ? +scanDate.slice(0, 4) : new Date().getFullYear();
  const m = String(text || '').match(/(\d{1,2}[/-]\d{1,2}(?:[/-]\d{2,4})?)\s*(?:-|–|to)\s*(\d{1,2}[/-]\d{1,2}(?:[/-]\d{2,4})?)/i);
  if (!m) return {};
  const start = parseDMY(m[1], year);
  let end = parseDMY(m[2], year);
  if (start && end && end < start && !/[/-]\d{2,4}$/.test(m[2].replace(/^\d{1,2}[/-]\d{1,2}/, ''))) {
    end = `${+end.slice(0, 4) + 1}${end.slice(4)}`;
  }
  return { pause_start: start, pause_end: end };
}

export function sectionOf(text) {
  const t = String(text || '').toLowerCase();
  if (/pause/.test(t)) return 'Pause';
  if (/upgrade|downgrade|dowgrade/.test(t)) return 'Upgrade/Downgrade';
  if (/cancel/.test(t)) return 'Cancel';
  if (/inquir|enquir/.test(t)) return 'Inquiry';
  if (/lead/.test(t)) return 'Lead';
  if (/refund/.test(t)) return 'Refund';
  if (/ghl/.test(t)) return 'GHL';
  return 'Other';
}

const STATUS = { done: 'done', 'in progress': 'in_progress', waiting: 'waiting', 'to do': 'todo', todo: 'todo' };

// Glofox column names vary by report ("Commenced date", "Client name"…) → one set of names
export function normHeader(h) {
  const x = String(h || '').toLowerCase().trim();
  if (/^(full name|name|client name|customer name|member name|client)$/.test(x)) return 'full name';
  if (/e-?mail/.test(x)) return 'email';
  if (/phone|mobile/.test(x)) return 'phone';
  if (/^membership( name)?$/.test(x)) return 'membership name';
  if (/plan/.test(x)) return 'plan name';
  if (/commenced|purchas|start date|joined|created/.test(x)) return 'purchased date';
  if (/expir|end date/.test(x)) return 'expiry date';
  if (/price|amount|paid/.test(x)) return 'price paid';
  if (/note/.test(x)) return 'notes';
  return x;
}

function headerKind(lower) {
  const j = lower.join('|');
  if (lower[0] === 'section' && j.includes('member / item')) return 'actions';
  if (lower[0] === 'scan' && lower[1] === 'name') return 'email';
  if (normHeader(lower[0]) !== 'full name' || !lower.some((h) => /e-?mail/.test(h))) return lower[0] === 'full name' ? 'signups' : null;
  if (/lead source|purchased date|commenced|plan name/.test(j)) return 'newMembers';
  if (/expir/.test(j)) return 'expiring';
  if (lower.some((h) => h === 'status')) return 'lost';
  return 'signups';
}

// "CB Charlotte Beer" (Glofox avatar initials) → "Charlotte Beer"
export function cleanName(s) {
  const n = String(s || '').replace(/\s+/g, ' ').trim();
  const m = n.match(/^([A-Z]{1,3})\s+(.+)$/);
  if (m) { const ini = m[2].split(' ').map((w) => w[0]).join('').toUpperCase(); if (ini.startsWith(m[1]) || m[1].length <= 2) return m[2]; }
  return n;
}

const LABEL = /^(glofox|new members|expiring members|lost members|new accounts|email scans|ghl scans|date range|date:|week:|total count)/i;

const DEFAULT_COLS = {
  newMembers: ['full name', 'email', 'phone', 'membership name', 'plan name', 'purchased date', 'state', 'current membership status'],
  expiring: ['full name', 'email', 'phone', 'membership name', 'expiry date'],
  lost: ['full name', 'email', 'phone', 'membership name', 'status'],
  signups: ['full name', 'email', 'phone', 'notes'],
};

// forced: 'newMembers' | 'expiring' | 'lost' | 'signups' when the person picked what they pasted
export function parseScans(rows, defaultDate, forced = null) {
  const days = new Map();
  const actions = [];
  let date = defaultDate || null;
  let mode = null;
  let header = [];

  const day = () => {
    const key = date || 'unknown';
    if (!days.has(key)) days.set(key, { date: key, newMembers: [], expiring: [], lost: [], signups: [], emailScans: [] });
    return days.get(key);
  };

  for (const raw of rows) {
    const cells = (raw || []).map(clean);
    const filled = cells.filter(Boolean);
    if (!filled.length) continue;
    if (/^## sheet name/i.test(cells[0])) { mode = null; continue; }

    const dm = filled.length === 1 && filled[0].match(DATE_LINE);
    if (dm) {
      date = `${dm[3]}-${pad(MONTHS.indexOf(dm[1].toLowerCase()) + 1)}-${pad(dm[2])}`;
      if (mode !== 'actions') mode = null;
      continue;
    }

    const lower = cells.map((c) => c.toLowerCase());
    let kind = headerKind(lower);
    if (forced && DEFAULT_COLS[forced]) {
      const isHeader = lower.some((h) => /^(full name|name|client name|customer name|member name)$/.test(h)) && lower.some((h) => /e-?mail/.test(h));
      if (isHeader) { mode = forced; header = lower.map(normHeader); continue; }
      if (!header.length && cells.some((c) => /@/.test(c))) { mode = forced; header = DEFAULT_COLS[forced]; }
      kind = null;
    }
    if (kind) { mode = kind; header = ['newMembers', 'expiring', 'lost', 'signups'].includes(kind) ? lower.map(normHeader) : lower; continue; }

    if (mode === 'actions') {
      if (!cells[1] && !cells[2]) continue;
      const get = (name) => cells[header.indexOf(name)] || '';
      const section = sectionOf(`${get('section')} ${cells[1]}`);
      const status = STATUS[get('status').toLowerCase()] || 'todo';
      actions.push({
        scan_date: date, section, member_name: cells[1].replace(/\s+[–-]\s+.*$/, ''), details: get('details from scan'),
        action: get('action'), priority: ['High', 'Low'].includes(get('priority')) ? get('priority') : 'Normal',
        owner_name: get('owner'), status, notes: get('notes'), admin_notes: get('ivy notes'),
      });
      continue;
    }

    if (LABEL.test(cells[0]) && !(forced && mode === forced && cells.some((c) => /@/.test(c)))) {
      mode = /^(email scans|ghl scans)/i.test(cells[0]) ? 'email' : null;
      header = [];
      // legacy: "Email Scans" label can be followed by "Pause membership: , details" rows
      continue;
    }

    if (mode === 'email') {
      if (header.length) {
        if (!cells[1] && !cells[2]) continue;
        day().emailScans.push({ scan: cells[0], name: cells[1], note: cells.slice(2).filter(Boolean).join(' · ') });
      } else if (/:$/.test(cells[0]) || filled.length >= 2) {
        const rest = cells.slice(1).filter(Boolean);
        const first = rest[0] || '';
        const name = first.split(',')[0];
        day().emailScans.push({ scan: cells[0].replace(/:$/, ''), name, note: [first.slice(name.length).replace(/^,\s*/, ''), ...rest.slice(1)].filter(Boolean).join(' · ') });
      }
      continue;
    }

    if (['newMembers', 'expiring', 'lost', 'signups'].includes(mode)) {
      if (!/[a-z]/i.test(cells[0])) continue;
      if (filled.length < 2) continue;                       // avatar initials on their own line ("CB")
      const obj = {};
      header.forEach((h, i) => { if (h && !obj[h]) obj[h] = cells[i] || ''; });
      obj['full name'] = cleanName(obj['full name']);
      if (!obj['membership name'] && obj['plan name']) obj['membership name'] = obj['plan name'];
      if (!obj['full name']) continue;
      day()[mode].push(obj);
    }
  }
  return { days: [...days.values()], actions };
}

// ---------------------------------------------------------------------
// Turn parsed scans into database rows
// ---------------------------------------------------------------------
const keyPart = (s) => String(s || '').toLowerCase().replace(/\s+/g, ' ').trim();
const ACTION_DEFAULTS = {
  Pause: 'Process pause in Glofox; send confirmation email.',
  Cancel: 'Confirm with manager; process in Glofox; send confirmation email.',
  'Upgrade/Downgrade': 'Process change in Glofox; send confirmation email.',
  Refund: 'Check with manager; process refund in Glofox; reply to member.',
  GHL: 'Check GHL and action.',
  Other: '',
};

// priceOf(membershipName) → weekly $ or null (uses the hub's Settings → membership prices)
export function buildImport(parsed, { priceOf = () => null } = {}) {
  const entries = new Map();
  const actions = new Map();
  const at9 = (d) => `${d}T09:00`;

  const addEntry = (e) => { if (!entries.has(e.source_key)) entries.set(e.source_key, e); };

  for (const d of parsed.days) {
    if (d.date === 'unknown') continue;
    const year = +d.date.slice(0, 4);

    for (const r of d.newMembers) {
      const mem = r['membership name'] || r['plan name'];
      const price = priceOf(mem);
      const purchased = parseDMY(r['purchased date'], year);
      const paid = Number(r['price paid']);
      addEntry({
        type: 'new_member', wall: at9(purchased || d.date), person_name: r['full name'], email: r.email, phone: r.phone,
        product: mem, amount: paid > 0 ? paid : (price ?? 0), priceMissing: !(paid > 0) && price == null,
        notes: [r.state, r['current membership status'], r['payment method']].filter(Boolean).join(' · ') || null,
        source: 'glofox', source_key: `glofox:new:${keyPart(r.email || r['full name'])}:${keyPart(mem)}`,
      });
    }
    for (const r of d.lost) {
      const mem = r['membership name'];
      const price = priceOf(mem);
      addEntry({
        type: 'cancellation', wall: at9(d.date), person_name: r['full name'], email: r.email, phone: r.phone,
        product: mem, amount: price ?? 0, priceMissing: price == null, outcome: r.status || 'Cancelled',
        source: 'glofox', source_key: `glofox:lost:${keyPart(r.email || r['full name'])}:${keyPart(mem)}`,
      });
    }
    for (const r of d.expiring) {
      const exp = parseDMY(r['expiry date'], year);
      addEntry({
        type: 'expiring', wall: at9(d.date), person_name: r['full name'], email: r.email, phone: r.phone,
        product: r['membership name'], amount: 0, expiry_date: exp, follow_up_date: exp || d.date, status: 'open',
        notes: 'Membership expiring — book the rollover chat.',
        source: 'glofox', source_key: `glofox:exp:${keyPart(r.email || r['full name'])}:${keyPart(r['membership name'])}:${exp}`,
      });
    }
    for (const r of d.signups) {
      addEntry({
        type: 'lead', wall: at9(d.date), person_name: r['full name'], email: r.email, phone: r.phone, amount: 0,
        outcome: 'Glofox sign-up', notes: r.notes || null, follow_up_date: d.date, status: 'open',
        source: 'glofox', source_key: `glofox:signup:${keyPart(r.email || r['full name'])}`,
      });
    }
    for (const s of d.emailScans) {
      const section = sectionOf(s.scan);
      if (!s.name) continue;
      if (section === 'Inquiry' || section === 'Lead') {
        addEntry({
          type: 'lead', wall: at9(d.date), person_name: s.name, amount: 0, outcome: section === 'Inquiry' ? 'Membership inquiry' : 'Lead to call',
          notes: s.note || null, follow_up_date: d.date, status: 'open',
          source: 'scan', source_key: `scan:lead:${d.date}:${keyPart(s.name)}`,
        });
        continue;
      }
      const key = `act:${d.date}:${keyPart(s.name)}:${section}`;
      if (!actions.has(key)) {
        actions.set(key, {
          scan_date: d.date, section, member_name: s.name, details: s.note, action: ACTION_DEFAULTS[section] || '',
          status: 'todo', priority: section === 'Cancel' || section === 'Refund' ? 'High' : 'Normal',
          ...(section === 'Pause' ? parsePauseDates(s.note, d.date) : {}), source_key: key,
        });
      }
    }
  }

  // Rows from the "Actions" tab carry status + notes; they update the matching scan row.
  for (const a of parsed.actions) {
    if (!a.scan_date || !a.member_name) continue;
    if (a.section === 'Inquiry' || a.section === 'Lead') {
      addEntry({
        type: 'lead', wall: at9(a.scan_date), person_name: a.member_name, amount: 0,
        outcome: a.section === 'Inquiry' ? 'Membership inquiry' : 'Lead to call',
        notes: [a.details, a.notes, a.admin_notes].filter(Boolean).join(' · ') || null,
        follow_up_date: a.scan_date, status: a.status === 'done' ? 'closed' : 'open',
        source: 'scan', source_key: `scan:lead:${a.scan_date}:${keyPart(a.member_name)}`,
      });
      continue;
    }
    const key = `act:${a.scan_date}:${keyPart(a.member_name)}:${a.section}`;
    const prev = actions.get(key) || {};
    const { owner_name, ...rest } = a;
    actions.set(key, {
      ...prev, ...Object.fromEntries(Object.entries(rest).filter(([, v]) => v)),
      owner: owner_name || prev.owner || null,
      ...(a.section === 'Pause' ? parsePauseDates(a.details, a.scan_date) : {}),
      source_key: key,
    });
  }

  return { entries: [...entries.values()], actions: [...actions.values()] };
}
