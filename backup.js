// Backups: export and import everything, automatic daily backups to a folder you
// pick (Chrome, Edge…), optionally encrypted, and sync between your computers
// through that folder (the merge rules are in sync.js). All of it stays between
// this browser and your own files.

import { SYNC_FILE, deviceName, mergeSync, syncFileName, syncSummary } from './sync.js';
import {
  $, S, addFolders, agoText, catalogByUrl, clearBodies, deleteBodies, download, flush, freezeStore,
  fullTime, haltRefresh, hash, host, rebuild, refreshHome, refreshOwnFeeds, relayUrl, render, renderHeaderCounts,
  renderSidebar, safeUrl, saveOwnFeed, saveSubs, store, toast, today
} from './app.js';

// ---------- backup: move everything to another device ----------

export const BACKUP_KEYS = ['subs', 'read', 'starred', 'topics', 'investigations', 'collapsed', 'days', 'settings', 'mutes', 'highlights', 'taste', 'stats', 'badges', 'log'];
export const isPerFeedKey = (k) => k.startsWith('own:') || k.startsWith('vec:');

export async function buildBackup(includeKeys) {
  await flush();
  const data = {};
  for (const k of BACKUP_KEYS) if (store.get(k) !== undefined) data[k] = store.get(k);
  data.ownItems = {};
  for (const k of store.keys()) if (k.startsWith('own:')) data.ownItems[k.slice(4)] = store.get(k);
  if (data.settings && !includeKeys) { data.settings = { ...data.settings, keys: {}, relayToken: '' }; }
  return { app: 'salareader', version: 1, exported: new Date().toISOString(), includesKeys: !!includeKeys, data };
}

export async function exportBackup(includeKeys) {
  const backup = await buildBackup(includeKeys);
  download(`salareader-backup-${today()}.json`, JSON.stringify(backup), 'application/json');
  toast(includeKeys ? 'Backup saved, including your API keys: keep the file private' : 'Backup saved (API keys left out)', 4000);
}

export const isObj = (v) => v && typeof v === 'object' && !Array.isArray(v);

export async function importBackup(file) {
  let backup;
  try { backup = JSON.parse(await file.text()); } catch { throw new Error("That file isn't a Sala Reader backup."); }
  if (backup?.app === 'salareader' && backup.encrypted) {
    const pass = await askPass({ title: 'Encrypted backup', hint: 'Type the passphrase you chose for your automatic backups.' });
    if (!pass) return false;
    backup = await decryptBackup(backup, pass);
  }
  const d = backup?.data;
  const bad = backup?.app !== 'salareader' || !isObj(d)
    || ('subs' in d && !Array.isArray(d.subs)) || ['read', 'starred', 'collapsed', 'settings', 'ownItems', 'highlights', 'taste', 'stats', 'badges'].some((k) => k in d && !isObj(d[k]))
    || ['topics', 'days', 'investigations', 'mutes', 'log'].some((k) => k in d && !Array.isArray(d[k]))
    || (d.subs || []).some((s) => !isObj(s) || typeof s.url !== 'string' || typeof s.id !== 'string');
  if (bad) throw new Error("That file isn't a Sala Reader backup, or it's damaged.");
  const n = d.subs?.length ?? 0;
  if (!confirm(`Replace everything on this device with the backup from ${fullTime(backup.exported)} (${n} subscription${n === 1 ? '' : 's'})?`)) return false;
  const keepKeys = S.settings.keys;
  const keepRelayToken = S.settings.relayToken;
  haltRefresh(); // a feed refresh still running must not write old data back
  for (const k of store.keys()) if (BACKUP_KEYS.includes(k) || isPerFeedKey(k)) store.del(k);
  await clearBodies(); // articles' full text is fetched again; the backup holds titles and summaries
  for (const k of BACKUP_KEYS) if (k in d) store.set(k, d[k]);
  for (const [id, items] of Object.entries(d.ownItems || {})) if (Array.isArray(items)) store.set('own:' + id, items);
  // A backup without keys keeps the keys already on this device.
  if (!backup.includesKeys) store.set('settings', { ...store.get('settings', {}), keys: keepKeys, relayToken: keepRelayToken });
  freezeStore(); // nothing else is written until the page reloads
  await flush();
  return true;
}

export async function eraseEverything() {
  haltRefresh();
  try { indexedDB.deleteDatabase('salareader-folder'); } catch { /* none */ }
  for (const k of store.keys()) store.del(k);
  await clearBodies();
  freezeStore();
  await flush();
  try { for (let i = localStorage.length - 1; i >= 0; i--) { const k = localStorage.key(i); if (k?.startsWith('sr.') || k?.startsWith('srl.')) localStorage.removeItem(k); } } catch { /* blocked */ }
}

export async function importOPML(file) {
  const doc = new DOMParser().parseFromString(await file.text(), 'text/xml');
  const found = [];
  for (const o of doc.querySelectorAll('outline[xmlUrl]')) {
    const parent = o.parentElement?.closest('outline:not([xmlUrl])');
    found.push({ url: o.getAttribute('xmlUrl'), site: safeUrl(o.getAttribute('htmlUrl') || ''), title: o.getAttribute('title') || o.getAttribute('text') || host(o.getAttribute('xmlUrl')), folder: parent?.getAttribute('title') || parent?.getAttribute('text') || '' });
  }
  // One entry per address with all its folders (Feedly lists a feed once per folder it's in).
  const byUrl = new Map();
  for (const f of found) {
    if (!safeUrl(f.url)) continue;
    const g = byUrl.get(f.url);
    if (g) { if (!g.folders.includes(f.folder)) g.folders.push(f.folder); } else byUrl.set(f.url, { ...f, folders: [f.folder] });
  }
  const catalog = catalogByUrl();
  S.subs ??= [];
  const fresh = [];
  let foldersAdded = 0;
  for (const f of byUrl.values()) {
    const existing = S.subs.find((s) => s.url === f.url);
    // A feed you already have joins any folders it's in in the file.
    if (existing) {
      if (addFolders(existing, f.folders)) foldersAdded++;
      if (!existing.site && f.site) {
        existing.site = f.site;
        // With its website known, a broken feed can be looked for there: try now.
        if (existing.error) { delete existing.lastTry; delete existing.probedAt; }
      }
      continue;
    }
    const c = catalog.get(f.url);
    const [folder, ...more] = f.folders;
    const sub = c ? { id: c.id, url: c.url, title: c.title, folder } : { id: 'L' + hash(f.url), url: f.url, title: f.title, titleSet: true, folder, own: true, site: f.site || '' };
    if (more.length) sub.folders = more.filter(Boolean);
    S.subs.push(sub);
    fresh.push(f);
  }
  saveSubs();
  if (foldersAdded) toast(`${foldersAdded} feed${foldersAdded === 1 ? '' : 's'} you already had joined more folders.`, 4000);
  const mins = Math.ceil(fresh.filter((f) => !catalog.has(f.url)).length / 55);
  const already = byUrl.size - fresh.length;
  toast(`Imported ${fresh.length} feed${fresh.length === 1 ? '' : 's'}${already ? ` (${already} you already had)` : ''}. Fetching them${mins > 1 ? `, about ${mins} minutes` : ''}; articles appear as they arrive.`, 6000);
  rebuild(); render();
  await refreshOwnFeeds({ wait: true });
  rebuild(); render();
  const blocked = S.feeds.filter((f) => f.own && f.error).length;
  if (blocked && !relayUrl()) toast(`${blocked} feed${blocked === 1 ? '' : 's'} need a relay to be read. See ⚙ Settings → Your feeds.`, 6000);
}

// ---------- desktop: automatic backup to a folder ----------

export const AB_KEEP = 7;
export const abSupported = () => 'showDirectoryPicker' in window;
export const abState = () => store.get('autoBackup', null); // { name, last, encrypt, pass, error, broken }
export const saveAB = (patch) => store.set('autoBackup', { ...abState(), ...patch });

// The folder itself lives in its own small database, read only when a backup runs:
// some private windows crash while reading a saved folder, and the reader must still open.
export const HANDLE_DB = 'salareader-folder';
export let abDir = null;
export function handleOp(mode, fn) {
  return new Promise((resolve, reject) => {
    const r = indexedDB.open(HANDLE_DB, 1);
    r.onupgradeneeded = () => r.result.createObjectStore('h');
    r.onerror = () => reject(r.error);
    r.onsuccess = () => {
      const db = r.result;
      const tx = db.transaction('h', mode);
      const req = fn(tx.objectStore('h'));
      tx.oncomplete = () => { db.close(); resolve(req?.result); };
      tx.onerror = tx.onabort = () => { db.close(); reject(tx.error); };
    };
  });
}
export async function abFolder() {
  if (abDir) return abDir;
  const ab = abState();
  if (!ab?.name || ab.broken) return null;
  // If the last read never finished (the window crashed), don't try again here.
  try {
    if (localStorage.getItem('srl.abReading')) { localStorage.removeItem('srl.abReading'); saveAB({ broken: true }); return null; }
    localStorage.setItem('srl.abReading', '1');
  } catch { /* blocked */ }
  try { abDir = (await handleOp('readonly', (st) => st.get('dir'))) || null; } catch { abDir = null; }
  try { localStorage.removeItem('srl.abReading'); } catch { /* blocked */ }
  return abDir;
}
export async function setABFolder(dir) {
  abDir = dir;
  await handleOp('readwrite', (st) => (dir ? st.put(dir, 'dir') : st.delete('dir')));
}

/** At start: is the folder still allowed? (Browsers ask again after a restart unless the app is installed.) */
export async function abCheck() {
  if (!abState()?.name || !abSupported()) return;
  const dir = await abFolder();
  if (!dir) { renderSidebar(); return; }
  try { S.abPaused = (await dir.queryPermission({ mode: 'readwrite' })) !== 'granted'; } catch { S.abPaused = true; }
  if (S.abPaused) renderSidebar(); else syncRead();
}

export async function abChoose() {
  let dir;
  try { dir = await window.showDirectoryPicker({ id: 'salareader-backup', mode: 'readwrite', startIn: 'documents' }); } catch { return; }
  try { await setABFolder(dir); } catch (err) { toast(`This browser can't remember the folder: ${err.message || err}`, 5000); return; }
  saveAB({ name: dir.name, last: 0, error: '', broken: false, sync: abState()?.sync ?? true });
  await abWrite(true);
  if (!abState()?.error) toast(`✓ Backing up to “${dir.name}” every day`, 4000);
}

export async function abStop() {
  store.del('autoBackup');
  abDir = null;
  S.abPaused = false;
  await setABFolder(null).catch(() => {});
}

/** Writes today's backup if it's due (or now, when asked). */
export async function abWrite(force) {
  const ab = abState();
  if (!ab?.name || !abSupported()) return;
  if (!force && ab.last && Date.now() - ab.last < 20 * 36e5) return;
  const dir = await abFolder();
  if (!dir) { if (force) toast('Choose the backup folder again (Settings → Automatic backup)', 5000); renderABSettings(); return; }
  let perm = 'denied';
  try {
    perm = await dir.queryPermission({ mode: 'readwrite' });
    if (perm !== 'granted' && force) perm = await dir.requestPermission({ mode: 'readwrite' });
  } catch { /* the folder is gone */ }
  S.abPaused = perm !== 'granted';
  if (S.abPaused) { renderSidebar(); renderABSettings(); if (force) toast('The browser needs your OK to write to the backup folder', 4000); return; }
  try {
    const encrypt = !!(ab.encrypt && ab.pass);
    let text = JSON.stringify(await buildBackup(encrypt));
    if (encrypt) text = JSON.stringify(await encryptBackup(text, ab.pass));
    const put = async (name) => {
      const fh = await dir.getFileHandle(name, { create: true });
      const w = await fh.createWritable();
      await w.write(text);
      await w.close();
    };
    await put(`salareader-backup-${today()}.json`);
    await put('salareader-backup.json');
    const dated = [];
    for await (const [name, h] of dir.entries()) if (h.kind === 'file' && /^salareader-backup-\d{4}-\d{2}-\d{2}\.json$/.test(name)) dated.push(name);
    for (const name of dated.sort().reverse().slice(AB_KEEP)) await dir.removeEntry(name).catch(() => {});
    saveAB({ last: Date.now(), error: '' });
    if (force) toast(`✓ Backed up to “${ab.name}”${encrypt ? ', encrypted' : ''}`);
    syncWrite().then(() => syncRead());
  } catch (err) {
    saveAB({ error: err.message || String(err) });
    if (force) toast(`Backup failed: ${err.message || err}`, 5000);
  }
  renderSidebar();
  renderABSettings();
}

export function renderABSettings() {
  const ok = abSupported();
  $('#abBox').hidden = !ok;
  $('#abUnsupported').hidden = ok;
  if (!ok) return;
  const ab = abState();
  const on = !!ab?.name;
  $('#abEncrypt').checked = !!(ab?.encrypt && ab.pass);
  $('#abChoose').textContent = on ? 'Change folder…' : 'Choose folder…';
  $('#abNow').hidden = $('#abStop').hidden = !on;
  $('#abSync').checked = on && ab.sync !== false;
  $('#abSync').disabled = !on;
  $('#abSyncStatus').textContent = syncStatusText();
  $('#abStatus').textContent = !on ? 'Off.'
    : ab.broken ? `This window couldn't open the folder “${ab.name}” (private windows often can't). Choose it again in a normal window.`
    : `${S.abPaused ? '⏸ Paused until you press Back up now (the browser asks before writing to the folder again).' : '✓ On:'} backing up every day to the folder “${ab.name}”${ab.encrypt && ab.pass ? ', encrypted' : ''}.${ab.last ? ` Last backup ${agoText(ab.last)}.` : ''}${ab.error ? ` The last try failed: ${ab.error}` : ''}`;
}

// ---------- sync between your computers, through the backup folder ----------
// Each computer writes salareader-sync-<id>.json into the backup folder and reads
// the others' (see sync.js). The folder's own app (iCloud, Dropbox…) carries them.

export function device() {
  let d = store.get('device', null);
  if (!d?.id) { d = { id: crypto.randomUUID().replace(/-/g, '').slice(0, 12), name: deviceName(navigator.userAgent, navigator.platform) }; store.set('device', d); }
  return d;
}
export const syncOn = () => { const ab = abState(); return !!(ab?.name && ab.sync !== false && !ab.broken && abSupported()); };
export let syncTimer = null, syncBusy = false, lastSyncRead = 0;
// What a subscription brings to another computer (not this one's fetch state).
export const SUB_FIELDS = ['id', 'url', 'title', 'titleSet', 'folder', 'folders', 'own', 'site'];

/** Something shared changed: write this computer's sync file in a little while. */
export function syncSoon() {
  if (!syncOn() || S.syncApplying) return;
  S.syncDirty = true;
  clearTimeout(syncTimer);
  syncTimer = setTimeout(() => syncWrite(), 20000);
}

/** The folder, if the browser still lets this page use it without asking. */
export async function syncDir() {
  const dir = await abFolder();
  if (!dir) return null;
  try { if ((await dir.queryPermission({ mode: 'readwrite' })) !== 'granted') return null; } catch { return null; }
  return dir;
}

export async function syncWrite() {
  clearTimeout(syncTimer);
  if (!syncOn()) return;
  const dir = await syncDir();
  if (!dir) return;
  const ab = abState();
  const data = {
    subs: (S.subs || []).map((x) => Object.fromEntries(SUB_FIELDS.filter((k) => k in x).map((k) => [k, x[k]]))),
    read: S.read, starred: S.starred, topics: S.topics, mutes: S.mutes, highlights: S.highlights,
  };
  let text = JSON.stringify({ app: 'salareader', kind: 'sync', version: 1, device: device(), exported: Date.now(), data });
  try {
    if (ab.encrypt && ab.pass) text = JSON.stringify(await encryptBackup(text, ab.pass));
    const fh = await dir.getFileHandle(syncFileName(device().id), { create: true });
    const w = await fh.createWritable();
    await w.write(text);
    await w.close();
    S.syncDirty = false;
    const st = store.get('syncState', { peers: {} });
    store.set('syncState', { ...st, wrote: Date.now() });
  } catch { /* tried again on the next change */ }
}

/** Reads the other computers' sync files that changed, and merges them in. */
export async function syncRead() {
  if (!syncOn() || syncBusy) return;
  syncBusy = true;
  lastSyncRead = Date.now();
  try {
    const dir = await syncDir();
    if (!dir) return;
    const ab = abState();
    const me = device().id;
    const st = store.get('syncState', { peers: {} });
    st.peers ??= {};
    for await (const [name, h] of dir.entries()) {
      const m = SYNC_FILE.exec(name);
      if (!m || m[1] === me || h.kind !== 'file') continue;
      const file = await h.getFile();
      const peer = st.peers[m[1]] || {};
      if (peer.mod >= file.lastModified) continue;
      let obj;
      try {
        obj = JSON.parse(await file.text());
        if (obj?.encrypted) {
          if (!ab.pass) { st.peers[m[1]] = { ...peer, note: 'encrypted: turn on encryption here with the same passphrase' }; continue; }
          obj = await decryptBackup(obj, ab.pass);
        }
      } catch { st.peers[m[1]] = { ...peer, note: "couldn't read it (a different passphrase?)" }; continue; }
      if (obj?.app !== 'salareader' || obj.kind !== 'sync' || !isObj(obj.data) || (obj.data.subs && !Array.isArray(obj.data.subs))) continue;
      const peerName = String(obj.device?.name || 'another computer').slice(0, 60);
      const r = mergeSync({ subs: S.subs || [], read: S.read, starred: S.starred, topics: S.topics, mutes: S.mutes, highlights: S.highlights }, obj.data, peer.base);
      st.peers[m[1]] = { name: peerName, mod: file.lastModified, at: Date.now(), base: r.base, note: '' };
      const what = syncSummary(r);
      if (what) { applySync(r); toast(`🔄 From ${peerName}: ${what}`, 4000); }
    }
    store.set('syncState', st);
    renderABSettings();
  } catch { /* the folder went away; the backup status says so */ } finally { syncBusy = false; }
}

/** Puts a merge in place, as if you had done it here (without echoing it straight back). */
export function applySync(r) {
  S.syncApplying = true;
  const before = new Map((S.subs || []).map((x) => [x.url, x]));
  const after = new Set(r.data.subs.map((x) => x.url));
  for (const [url, sub] of before) if (!after.has(url) && sub.own) { delete S.ownItems[sub.id]; saveOwnFeed(sub.id); store.del('vec:' + sub.id); deleteBodies(sub.id); }
  S.subs = r.data.subs; saveSubs();
  S.read = r.data.read; store.set('read', S.read);
  S.starred = r.data.starred; store.set('starred', S.starred);
  S.topics = r.data.topics; store.set('topics', S.topics);
  S.mutes = r.data.mutes; store.set('mutes', S.mutes);
  S.highlights = r.data.highlights; store.set('highlights', S.highlights);
  S.syncApplying = false;
  S.syncDirty = true; // so the other computer learns what this one had that it didn't
  syncSoon();
  rebuild();
  renderSidebar();
  if (S.view.type === 'home') refreshHome(); else renderHeaderCounts();
  if (r.changes.subs?.added) refreshOwnFeeds({});
}

export function syncStatusText() {
  if (!syncOn()) return '';
  const st = store.get('syncState', { peers: {} });
  const peers = Object.values(st.peers || {});
  const me = `This computer is “${device().name}”.`;
  if (!peers.length) return `${me} No other computer has synced through this folder yet: turn this on there too, with the same folder.`;
  return `${me} ${peers.map((p) => `${p.name || 'Another computer'}: ${p.note ? p.note : p.at ? `synced ${agoText(p.at)}` : 'waiting'}`).join(' · ')}`;
}

/** A small passphrase dialog. Resolves to the passphrase, or null if cancelled. */
export function askPass({ title, hint, twice = false }) {
  const d = $('#passDialog');
  $('#passTitle').textContent = title;
  $('#passHint').textContent = hint;
  $('#pass1').value = $('#pass2').value = '';
  $('#pass2Wrap').hidden = !twice;
  $('#passStatus').textContent = '';
  d.returnValue = '';
  d.showModal();
  $('#pass1').focus();
  return new Promise((resolve) => {
    const form = d.querySelector('form');
    const submit = (e) => {
      if (e.submitter?.value !== 'ok') return;
      const p = $('#pass1').value;
      if (p.length < 8) { e.preventDefault(); $('#passStatus').textContent = 'Use at least 8 characters.'; return; }
      if (twice && p !== $('#pass2').value) { e.preventDefault(); $('#passStatus').textContent = "The two don't match."; return; }
    };
    form.addEventListener('submit', submit);
    d.addEventListener('close', () => { form.removeEventListener('submit', submit); resolve(d.returnValue === 'ok' ? $('#pass1').value : null); $('#pass1').value = $('#pass2').value = ''; }, { once: true });
  });
}

// AES-GCM with a key from the passphrase (PBKDF2, SHA-256). Everything happens in this browser.
export const b64 = (buf) => { const a = new Uint8Array(buf); let s = ''; for (let i = 0; i < a.length; i += 0x8000) s += String.fromCharCode(...a.subarray(i, i + 0x8000)); return btoa(s); };
export const unb64 = (s) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));
export async function passKey(pass, salt, iterations) {
  const base = await crypto.subtle.importKey('raw', new TextEncoder().encode(pass), 'PBKDF2', false, ['deriveKey']);
  return crypto.subtle.deriveKey({ name: 'PBKDF2', salt, iterations, hash: 'SHA-256' }, base, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
}
export async function encryptBackup(text, pass) {
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const iterations = 310000;
  const data = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, await passKey(pass, salt, iterations), new TextEncoder().encode(text));
  return { app: 'salareader', encrypted: 'AES-GCM/PBKDF2-SHA256', iterations, exported: new Date().toISOString(), salt: b64(salt), iv: b64(iv), data: b64(data) };
}
export async function decryptBackup(env, pass) {
  try {
    const key = await passKey(pass, unb64(env.salt), +env.iterations || 310000);
    return JSON.parse(new TextDecoder().decode(await crypto.subtle.decrypt({ name: 'AES-GCM', iv: unb64(env.iv) }, key, unb64(env.data))));
  } catch { throw new Error('Wrong passphrase, or the file is damaged.'); }
}
