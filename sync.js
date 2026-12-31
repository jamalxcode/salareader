// Sync between your computers through the automatic-backup folder (iCloud Drive,
// Dropbox, OneDrive, Google Drive…): each computer writes its own small file
// there, salareader-sync-<device>.json, and reads the others'. Nothing goes
// through Sala Reader; the folder's own app carries the files between computers.
//
// Pure functions (no browser APIs), so the merge rules can be tested in Node.

/** What a computer shares: subscriptions, read marks, stars, AI topics, mutes, highlights. */
export const SYNC_KEYS = ['subs', 'read', 'starred', 'topics', 'mutes', 'highlights'];

// Each shared list, keyed the same way on every computer.
const COLLECTIONS = {
  subs: { key: (s) => s.url, list: true },
  topics: { key: (t) => String(t.id), list: true },
  mutes: { key: (m) => String(m.id), list: true },
  starred: { list: false },
  highlights: { list: false },
};

const toMap = (v, spec) => {
  const m = new Map();
  if (spec.list) { for (const x of Array.isArray(v) ? v : []) if (x && spec.key(x) != null) m.set(spec.key(x), x); }
  else for (const [k, x] of Object.entries(v && typeof v === 'object' ? v : {})) m.set(k, x);
  return m;
};
const fromMap = (m, spec) => (spec.list ? [...m.values()] : Object.fromEntries(m));

/** Highlights of one article on both computers: every passage either one marked (notes kept). */
function mergeHighlight(a, b) {
  const list = [...(a.list || [])];
  for (const h of b.list || []) if (!list.some((x) => x.x === h.x && x.n === h.n)) list.push(h);
  return { ...a, list };
}

/**
 * A three-way merge for one list. `base` holds the keys both computers had the
 * last time they synced, so a key missing on one side was deleted there (and is
 * deleted here too), while a key the other side never had is new (and is kept).
 */
function mergeOne(name, local, remote, base) {
  const spec = COLLECTIONS[name];
  const L = toMap(local, spec), R = toMap(remote, spec), B = new Set(base || []);
  const out = new Map(L);
  let added = 0, removed = 0;
  for (const [k, v] of R) {
    if (L.has(k)) {
      if (name === 'highlights') out.set(k, mergeHighlight(L.get(k), v));
    } else if (!B.has(k)) { out.set(k, v); added++; } // new on the other computer
    // else: you deleted it here since the last sync; it stays deleted
  }
  for (const k of L.keys()) if (!R.has(k) && B.has(k)) { out.delete(k); removed++; } // deleted there
  // What both now have: the next sync's base.
  const agreed = [...out.keys()].filter((k) => R.has(k));
  return { value: fromMap(out, spec), added, removed, agreed };
}

/**
 * Merges another computer's sync file into yours.
 * local, remote: { subs, read, starred, topics, mutes, highlights }
 * base: { [list]: [keys] } from the last sync with that computer (or undefined the first time).
 * Returns { data, base, changes: { [list]: { added, removed } }, readAdded }.
 */
export function mergeSync(local, remote, base = {}) {
  const data = { ...local };
  const nextBase = {};
  const changes = {};
  for (const name of Object.keys(COLLECTIONS)) {
    const r = mergeOne(name, local[name], remote[name], base[name]);
    data[name] = r.value;
    nextBase[name] = r.agreed;
    if (r.added || r.removed) changes[name] = { added: r.added, removed: r.removed };
  }
  // Read marks only add up: an article read on either computer is read on both.
  const read = { ...(local.read || {}) };
  let readAdded = 0;
  for (const [id, t] of Object.entries(remote.read || {})) if (!(id in read) && typeof t === 'number') { read[id] = t; readAdded++; }
  data.read = read;
  return { data, base: nextBase, changes, readAdded };
}

/** "Mac · Chrome": how this computer is named in the folder and in messages. */
export function deviceName(ua = '', platform = '') {
  const os = /Windows/i.test(ua) ? 'Windows' : /Mac OS X|Macintosh/i.test(ua) ? 'Mac' : /CrOS/i.test(ua) ? 'Chromebook' : /Android/i.test(ua) ? 'Android' : /Linux/i.test(ua + platform) ? 'Linux' : 'Computer';
  const br = /Edg\//.test(ua) ? 'Edge' : /OPR\//.test(ua) ? 'Opera' : /Brave/i.test(ua) ? 'Brave' : /Chrome\//.test(ua) ? 'Chrome' : /Firefox\//.test(ua) ? 'Firefox' : /Safari\//.test(ua) ? 'Safari' : 'browser';
  return `${os} · ${br}`;
}

export const SYNC_FILE = /^salareader-sync-([\w-]{4,40})\.json$/;
export const syncFileName = (id) => `salareader-sync-${id}.json`;

/** A one-line summary of a merge, or '' if nothing changed. */
export function syncSummary(m) {
  const parts = [];
  const c = m.changes;
  const n = (x, w) => `${x} ${w}${x === 1 ? '' : 's'}`;
  if (c.subs?.added) parts.push(`${n(c.subs.added, 'feed')} added`);
  if (c.subs?.removed) parts.push(`${n(c.subs.removed, 'feed')} removed`);
  if (m.readAdded) parts.push(`${m.readAdded} read`);
  if (c.starred?.added) parts.push(`${c.starred.added} starred`);
  if (c.starred?.removed) parts.push(`${c.starred.removed} unstarred`);
  if (c.topics?.added || c.topics?.removed) parts.push('AI topics');
  if (c.highlights?.added) parts.push(n(c.highlights.added, 'highlight'));
  if (c.mutes?.added || c.mutes?.removed) parts.push('mutes');
  return parts.join(', ');
}
