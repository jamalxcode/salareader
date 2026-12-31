// Desktop extras: the reading pane, fresher feeds in the background, text size and
// font, the installable app (kept storage, Dock badge), right-click menus and the
// command palette (Ctrl+K / ⌘K).

import { closeInvestigation, exportInv, invById, openInvestigation, saveInvs, startInvestigation } from './investigate.js';
import { abCheck, abChoose, abState, abStop, abWrite, askPass, exportBackup, lastSyncRead, renderABSettings, saveAB, syncOn, syncRead, syncSoon, syncWrite } from './backup.js';
import { openMute, openTriage, teach } from './personal.js';
import { PROVIDERS } from './ai.js';
import { smartInfo } from './smart.js';
import {
  $, RETIRED, S, addFeed, allFolderNames, applyTheme, bingNewsQuery, bodyHTML, brief, cache, checkAllFeeds,
  closeEntry, closeSidebar, download, esc, exportOPML, feedFolders, fetchAddress, fetchOwnFeed,
  fillContent, go, googleNewsQuery, hash, isRead, liveSub, markAllRead, markRead, noteFeedError,
  openAdd, openEditFeed, openFolderDialog, openSettings, openSidebar, openTopic, rebuild, refresh,
  relayUrl, render, renderHeaderCounts, renderSidebar, safeUrl, saveSettings, setMode, setSyncHook,
  setViewPref, sourceItems, store, surprise, switchProvider, toast, toggleEntry, toggleStar, topicMatches,
  unsubscribe
} from './app.js';

// ---------- desktop: reading pane ----------

/** Below this window width the reading pane falls back to the list view. */
export const PANE_MIN_WIDTH = 1000;
export const paneOn = () => S.settings.mode === 'pane' && innerWidth >= PANE_MIN_WIDTH && S.view.type !== 'home' && S.view.type !== 'health' && !(S.view.type === 'folder' && S.view.id === RETIRED);
/** Articles open inside the list (list view, or the pane on a narrow window). */
export const listMode = () => S.settings.mode === 'list' || (S.settings.mode === 'pane' && !paneOn());

export function readerEmpty() {
  const r = $('#reader');
  if (!r) return;
  delete r.dataset.id;
  r.innerHTML = `<div class="reader-empty"><p class="big" aria-hidden="true">📖</p><p>Pick an article, or press <kbd>j</kbd>.</p><p class="hint"><kbd>Space</kbd> pages through it, then on to the next.</p></div>`;
}

export function showInReader(id) {
  const r = $('#reader');
  const it = S.byId.get(id) || S.starred[id];
  if (!r || !it || r.dataset.id === id) return;
  r.dataset.id = id;
  // Same markup as an open article in the list, so every button works the same.
  r.innerHTML = `<article class="entry open pane-article" data-id="${esc(id)}"><div class="body">${bodyHTML(it)}</div></article>`;
  r.scrollTop = 0;
  fillContent(r.firstElementChild);
}

export function toggleNav() {
  if (innerWidth < 860 || (document.body.classList.contains('inv-open') && innerWidth <= 1360)) {
    if (document.body.classList.contains('nav-open')) closeSidebar(); else openSidebar();
  } else document.body.classList.toggle('nav-hidden');
}

export function digDeeper(it) {
  if (it) startInvestigation({ query: it.t.replace(/\s+[-–|]\s+[^-–|]{2,40}$/, '').slice(0, 120), name: it.t.slice(0, 80), articleId: it.id });
}

export const copyText = (text, msg) => navigator.clipboard?.writeText(text).then(() => toast(msg)).catch(() => toast("Couldn't copy"));

// ---------- desktop: fresher feeds ----------

/** How much you read each feed lately (reads in the last 2 weeks, and stars): the refresh order. */
export function feedPriority() {
  const score = new Map();
  const since = Date.now() - 14 * 864e5;
  for (const [id, t] of Object.entries(S.read)) {
    if (t < since) continue;
    const f = S.byId.get(id)?.f;
    if (f) score.set(f, (score.get(f) || 0) + 1);
  }
  for (const it of Object.values(S.starred)) if (it?.f) score.set(it.f, (score.get(it.f) || 0) + 3);
  return score;
}

export const PREFETCH_CACHE = 'salareader-prefetch';
export const PREFETCH_MAX_AGE = 12 * 3600e3;

/**
 * For the installed app's background refresh: the feeds to fetch (most read first)
 * and how. Kept in this browser's cache storage, which only this site can read.
 */
export async function savePrefetchPlan() {
  if (!('caches' in window) || !navigator.serviceWorker?.controller) return;
  const score = feedPriority();
  const feeds = (S.subs || []).filter((s) => s.own && !s.retired && (!s.error || s.relayIssue) && !googleNewsQuery(s.url) && !bingNewsQuery(s.url))
    .sort((a, b) => (score.get(b.id) || 0) - (score.get(a.id) || 0)).slice(0, 300)
    .map((s) => ({ url: s.fetchUrl || fetchAddress(s.url), direct: s.direct === true }));
  const own = S.settings.relayMode === 'own';
  const plan = { relay: relayUrl(), token: own ? S.settings.relayToken || '' : '', feeds, saved: Date.now() };
  try { await (await caches.open(PREFETCH_CACHE)).put('/__prefetch-plan', new Response(JSON.stringify(plan), { headers: { 'Content-Type': 'application/json' } })); } catch { /* no cache storage */ }
}

/** A copy of this feed fetched in the background since it was last updated, if any (used once). */
export async function takePrefetched(url, feed) {
  if (!('caches' in window)) return '';
  try {
    const cache = await caches.open(PREFETCH_CACHE);
    const key = '/__prefetch/' + encodeURIComponent(url);
    const res = await cache.match(key);
    if (!res) return '';
    await cache.delete(key);
    const at = +res.headers.get('X-Fetched-At') || 0;
    if (Date.now() - at > PREFETCH_MAX_AGE || at <= (liveSub(feed.url)?.ok || 0)) return '';
    return await res.text();
  } catch { return ''; }
}

/** Installed app (Chrome, Edge): ask to refresh feeds in the background now and then. */
export async function registerBackgroundRefresh() {
  try {
    const reg = await navigator.serviceWorker?.ready;
    if (!reg?.periodicSync) return;
    const perm = await navigator.permissions.query({ name: 'periodic-background-sync' });
    if (perm.state !== 'granted') return;
    await reg.periodicSync.register('feeds', { minInterval: 3 * 3600e3 });
    S.backgroundRefresh = true;
  } catch { /* not supported here */ }
}

// ---------- desktop: text size and font ----------

export const READ_SIZES = [13, 14, 15, 16, 17, 18, 19, 20, 22, 24, 26, 28];
export const readBase = () => (S.settings.theme === 'classic' ? 14 : 18);

export function applyReading() {
  const r = S.settings.read || {};
  const st = document.documentElement.style;
  const set = (k, v) => (v ? st.setProperty(k, v) : st.removeProperty(k));
  set('--read-size', r.size ? r.size + 'px' : '');
  set('--read-family', r.font === 'sans' ? 'var(--font)' : r.font === 'serif' ? 'Georgia, "Iowan Old Style", "Times New Roman", serif' : '');
  set('--read-measure', { narrow: '64ch', wide: '108ch' }[r.width] || '');
  set('--read-lh', { tight: '1.45', loose: '1.9' }[r.lh] || '');
  renderAa();
}

export function setReading(k, v) {
  S.settings.read = { ...S.settings.read, [k]: v };
  if (v == null) delete S.settings.read[k];
  saveSettings();
  applyReading();
}

export function readSize(step) {
  const base = readBase();
  const cur = S.settings.read?.size || base;
  let next = base;
  if (step) {
    const i = READ_SIZES.indexOf(cur);
    const at = i >= 0 ? i : READ_SIZES.findIndex((x) => x > cur) - (step > 0 ? 1 : 0);
    next = READ_SIZES[Math.max(0, Math.min(READ_SIZES.length - 1, at + step))];
  }
  setReading('size', next === base ? null : next);
  toast(`Text size ${next}${next === base ? ' (normal)' : ''}`, 1000);
}

export function renderAa() {
  const pop = $('#aaPop');
  if (!pop) return;
  const r = S.settings.read || {};
  $('#aaSize').textContent = r.size || readBase();
  for (const [attr, val] of [['font', r.font || 'auto'], ['width', r.width || 'medium'], ['lh', r.lh || 'normal']]) {
    for (const b of pop.querySelectorAll(`[data-aa-${attr}]`)) { const on = b.dataset[`aa${attr[0].toUpperCase()}${attr.slice(1)}`] === val; b.classList.toggle('on', on); b.setAttribute('aria-pressed', on); }
  }
}

export function openAa() {
  const pop = $('#aaPop');
  const r = $('#aaBtn').getBoundingClientRect();
  pop.hidden = false;
  pop.style.top = r.bottom + 6 + 'px';
  pop.style.right = Math.max(8, innerWidth - r.right) + 'px';
  $('#aaBtn').setAttribute('aria-expanded', 'true');
  renderAa();
  pop.querySelector('button')?.focus();
}
export function closeAa() {
  if ($('#aaPop').hidden) return;
  $('#aaPop').hidden = true;
  $('#aaBtn').setAttribute('aria-expanded', 'false');
  $('#aaBtn').focus();
}

// ---------- desktop: installable app, kept storage, app badge ----------

export let installEvent = null;
export const isInstalled = () => matchMedia('(display-mode: standalone), (display-mode: window-controls-overlay)').matches || navigator.standalone === true;

export function showInstall() {
  const can = !!installEvent && !isInstalled();
  $('#installBtn').hidden = !can;
  $('#installApp').hidden = !can;
}

export async function installApp() {
  if (!installEvent) return;
  installEvent.prompt();
  await installEvent.userChoice.catch(() => {});
  installEvent = null;
  showInstall();
}

/** Asks the browser never to clear this site's data to free space (Safari: nor after 7 days away). */
export async function keepStorage(ask) {
  if (!navigator.storage?.persist) return null;
  if (await navigator.storage.persisted()) return true;
  // Firefox asks the person, so only when they press the button; the others decide quietly.
  if (!ask && /firefox/i.test(navigator.userAgent)) return false;
  return navigator.storage.persist().catch(() => false);
}

export async function renderAppInfo() {
  const el = $('#appInfo');
  const kept = navigator.storage?.persisted ? await navigator.storage.persisted().catch(() => false) : null;
  const est = navigator.storage?.estimate ? await navigator.storage.estimate().catch(() => null) : null;
  const mb = est?.usage ? ` It uses about ${Math.max(1, Math.round(est.usage / 1048576))} MB.` : '';
  const safari = /^((?!chrome|android|crios|fxios).)*safari/i.test(navigator.userAgent);
  const app = isInstalled() ? 'Running as an installed app, in its own window.'
    : installEvent ? 'Install it to get its own window and a Dock or taskbar icon with your unread count. It opens offline too.'
    : safari ? 'To install it in Safari on a Mac: <b>File → Add to Dock</b>. Installed, Safari keeps your data even if you are away for a while.'
    : 'Chrome and Edge can install it as an app with its own window (look for the install icon in the address bar).';
  const store = kept === true ? '✓ Your data is kept permanently: the browser won\'t clear it to free space.'
    : kept === false ? 'The browser may clear your data if the disk runs low. Press <b>Keep my data permanently</b>, and keep a backup.'
    : '';
  el.innerHTML = `${app} ${store}${mb}`;
  $('#persistBtn').hidden = kept !== false;
}

export function initDesktop() {
  if ('serviceWorker' in navigator && (location.protocol === 'https:' || location.hostname === 'localhost')) navigator.serviceWorker.register('sw.js').catch(() => {});
  addEventListener('beforeinstallprompt', (e) => { e.preventDefault(); installEvent = e; showInstall(); });
  addEventListener('appinstalled', () => { installEvent = null; showInstall(); toast('Installed: Sala Reader now has its own window', 4000); });
  keepStorage(false);
  showInstall();
  registerBackgroundRefresh();
  $('#installBtn').addEventListener('click', installApp);
  $('#installApp').addEventListener('click', installApp);
  $('#persistBtn').addEventListener('click', async () => {
    const ok = await keepStorage(true);
    toast(ok ? '✓ Your data will be kept' : "The browser said no. Installing the app, or bookmarking the page, usually changes that.", 5000);
    renderAppInfo();
  });

  // Text size and font
  $('#aaBtn').addEventListener('click', () => ($('#aaPop').hidden ? openAa() : closeAa()));
  $('#aaPop').addEventListener('click', (e) => {
    const b = e.target.closest('button');
    if (!b) return;
    if (b.dataset.aa === 'bigger') readSize(1);
    else if (b.dataset.aa === 'smaller') readSize(-1);
    else if (b.dataset.aa === 'reset') readSize(0);
    else if (b.dataset.aaFont) setReading('font', b.dataset.aaFont === 'auto' ? null : b.dataset.aaFont);
    else if (b.dataset.aaWidth) setReading('width', b.dataset.aaWidth === 'medium' ? null : b.dataset.aaWidth);
    else if (b.dataset.aaLh) setReading('lh', b.dataset.aaLh === 'normal' ? null : b.dataset.aaLh);
  });
  document.addEventListener('pointerdown', (e) => {
    if (!$('#aaPop').hidden && !e.target.closest('#aaPop, #aaBtn')) { $('#aaPop').hidden = true; $('#aaBtn').setAttribute('aria-expanded', 'false'); }
    if (!$('#ctxMenu').hidden && !e.target.closest('#ctxMenu')) hideMenu(false);
  });

  // Right-click menus
  document.addEventListener('contextmenu', onContextMenu);
  $('#ctxMenu').addEventListener('click', (e) => {
    const b = e.target.closest('.ctx-item');
    if (!b) return;
    const item = $('#ctxMenu')._items?.[+b.dataset.i];
    hideMenu(true);
    item?.run();
  });
  $('#ctxMenu').addEventListener('keydown', (e) => {
    const items = [...$('#ctxMenu').querySelectorAll('.ctx-item')];
    const i = items.indexOf(document.activeElement);
    if (e.key === 'ArrowDown') items[(i + 1) % items.length].focus();
    else if (e.key === 'ArrowUp') items[(i - 1 + items.length) % items.length].focus();
    else if (e.key === 'Home') items[0].focus();
    else if (e.key === 'End') items[items.length - 1].focus();
    else if (e.key === 'Escape' || e.key === 'Tab') hideMenu(true);
    else return;
    e.preventDefault();
    e.stopPropagation();
  });
  addEventListener('scroll', () => hideMenu(false), true);
  addEventListener('blur', () => hideMenu(false));

  // Command palette
  $('#cmdkInput').addEventListener('input', () => { cmdSel = 0; renderCmd(); });
  $('#cmdkInput').addEventListener('keydown', (e) => {
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      cmdSel = (cmdSel + (e.key === 'ArrowDown' ? 1 : -1) + cmdShown.length) % Math.max(1, cmdShown.length);
      markCmd();
    } else if (e.key === 'Enter') { e.preventDefault(); runCmd(cmdShown[cmdSel]); }
  });
  $('#cmdkList').addEventListener('click', (e) => { const li = e.target.closest('[data-i]'); if (li) runCmd(cmdShown[+li.dataset.i]); });
  $('#cmdk').addEventListener('click', (e) => { if (e.target === $('#cmdk')) $('#cmdk').close(); });

  // Automatic backup
  $('#abChoose').addEventListener('click', abChoose);
  $('#abNow').addEventListener('click', () => abWrite(true));
  $('#abStop').addEventListener('click', () => {
    if (!confirm('Stop the automatic backups? The files already in the folder stay.')) return;
    abStop().then(() => { renderABSettings(); renderSidebar(); });
  });
  $('#abEncrypt').addEventListener('change', async (e) => {
    if (e.target.checked) {
      const pass = await askPass({ title: 'Encrypt your backups', hint: "Choose a passphrase. You'll need it to restore a backup, and it can't be recovered if you forget it.", twice: true });
      if (!pass) { e.target.checked = false; return; }
      saveAB({ encrypt: true, pass });
    } else saveAB({ encrypt: false, pass: '' });
    if (abState()?.name) abWrite(true); else renderABSettings();
  });
  $('#abSync').addEventListener('change', (e) => { saveAB({ sync: e.target.checked }); renderABSettings(); if (e.target.checked) syncWrite().then(() => syncRead()); });
  setSyncHook(syncSoon);
  document.addEventListener('visibilitychange', () => {
    if (!syncOn()) return;
    if (document.visibilityState === 'hidden') { if (S.syncDirty) syncWrite(); } else if (Date.now() - lastSyncRead > 60000) syncRead();
  });
  setInterval(() => syncRead(), 5 * 60000);
  abCheck();
  setInterval(() => abWrite(false), 36e5);
  setTimeout(() => abWrite(false), 20000);
}

// ---------- desktop: right-click menus ----------

export let ctxReturn = null;

export function showMenu(x, y, items) {
  const m = $('#ctxMenu');
  ctxReturn = document.activeElement;
  m._items = items;
  m.innerHTML = items.map((it, i) => (it === '-'
    ? '<div class="ctx-sep" role="separator"></div>'
    : `<button type="button" role="menuitem" tabindex="-1" class="ctx-item${it.danger ? ' danger' : ''}" data-i="${i}"><span>${esc(it.label)}</span>${it.key ? `<kbd>${esc(it.key)}</kbd>` : ''}</button>`)).join('');
  m.hidden = false;
  const r = m.getBoundingClientRect();
  m.style.left = Math.max(4, Math.min(x, innerWidth - r.width - 4)) + 'px';
  m.style.top = Math.max(4, Math.min(y, innerHeight - r.height - 4)) + 'px';
  m.querySelector('.ctx-item')?.focus({ preventScroll: true });
}

export function hideMenu(restore) {
  const m = $('#ctxMenu');
  if (!m || m.hidden) return;
  m.hidden = true;
  m.innerHTML = '';
  if (restore) ctxReturn?.focus?.({ preventScroll: true });
}

export function onContextMenu(e) {
  const t = e.target instanceof Element ? e.target : null;
  // Text, links inside articles, fields and selections keep the browser's own menu.
  if (!t || t.closest('input, textarea, select, [contenteditable], .content, .ai-out, .related, #invPanel, dialog, #ctxMenu') || String(getSelection()).trim()) return;
  const items = menuFor(t);
  if (!items?.length) return;
  e.preventDefault();
  let { clientX: x, clientY: y } = e;
  if (!x && !y) { const r = (t.closest('.row, .nav-item, h2') || t).getBoundingClientRect(); x = r.left + 24; y = r.bottom; }
  showMenu(x, y, items);
}

export function menuFor(t) {
  const art = t.closest('#list article.entry, #reader article.entry');
  if (art) return articleMenu(art);
  const feedRow = t.closest('#sidebar a.feed[data-feed]');
  if (feedRow) return feedMenu(feedRow.dataset.feed);
  const folderRow = t.closest('#sidebar .folder-row[data-drop]');
  if (folderRow) return folderMenu(folderRow.dataset.drop);
  const invRow = t.closest('#sidebar [data-inv]');
  if (invRow) return invMenu(invRow.dataset.inv);
  const nav = t.closest('#sidebar a.nav-item[href^="#/"]');
  if (nav) return navMenu(nav.getAttribute('href'));
  return null;
}

export function articleMenu(art) {
  const id = art.dataset.id;
  const it = S.byId.get(id) || S.starred[id];
  if (!it) return null;
  const inList = !!art.closest('#list');
  const idx = S.list.findIndex((x) => x.id === id);
  const link = safeUrl(it.l);
  const f = S.feedById.get(it.f);
  const items = [];
  if (inList && !(paneOn() && $('#reader').dataset.id === id)) items.push({ label: art.classList.contains('open') ? 'Close' : 'Open', key: 'o', run: () => (art.classList.contains('open') ? closeEntry(art) : toggleEntry(art)) });
  items.push(
    { label: S.starred[id] ? '★ Unstar' : '☆ Star', key: 's', run: () => toggleStar(id) },
    { label: isRead(id) ? 'Mark as unread' : 'Mark as read', key: 'm', run: () => { S.view.keep?.add(id); markRead(id, !isRead(id)); } },
  );
  if (idx >= 0) {
    if (idx > 0) items.push('-', { label: `Mark the ${idx} above as read`, run: () => markAllRead(S.list.slice(0, idx)) });
    if (idx < S.list.length - 1) items.push(idx > 0 ? null : '-', { label: `Mark the ${S.list.length - idx - 1} below as read`, run: () => markAllRead(S.list.slice(idx + 1)) });
  }
  if (link) items.push('-', { label: 'Open original in a new tab', key: 'v', run: () => window.open(link, '_blank', 'noopener,noreferrer') }, { label: 'Copy link', run: () => copyText(link, 'Link copied') });
  items.push('-', { label: '👍 More like this in For you', run: () => { teach(it, 2); toast('🎯 For you will show more like this'); } },
    { label: '👎 Less like this', run: () => { teach(it, -2); S.view.keep?.add(id); markRead(id); toast('🎯 For you will show less like this'); } },
    { label: '🔇 Mute stories like this…', run: () => openMute(it.t) });
  items.push('-', { label: '🕵️ Dig deeper', run: () => digDeeper(it) });
  if (f && !(S.view.type === 'feed' && S.view.id === f.id)) items.push({ label: `Go to ${f.title}`, run: () => go(`#/feed/${f.id}`) });
  return items.filter(Boolean);
}

export function feedMenu(id) {
  const f = S.feedById.get(id);
  if (!f) return null;
  const sub = liveSub(f.url);
  return [
    { label: 'Open', run: () => go(`#/feed/${id}`) },
    { label: 'Mark all as read', run: () => markAllRead(S.items.filter((i) => i.f === id)) },
    ...(f.own && sub ? [{ label: '⟳ Refresh this feed', run: () => { toast(`Refreshing ${f.title}…`, 1500); fetchOwnFeed({ ...sub }).catch((err) => noteFeedError(sub, err)).finally(() => { rebuild(); renderSidebar(); renderHeaderCounts(); toast(sub.error ? sub.error : `✓ ${sub.title} is up to date`, 3000); }); } }] : []),
    '-',
    { label: '✎ Edit name and folders…', run: () => openEditFeed(id) },
    { label: 'Copy feed address', run: () => copyText(f.url, 'Address copied') },
    { label: '⇪ Share as OPML', run: () => exportFeedOPML(f) },
    '-',
    { label: 'Unsubscribe…', danger: true, run: () => { if (!confirm(`Unsubscribe from ${f.title}?`)) return; unsubscribe(id); if (S.view.type === 'feed' && S.view.id === id) go('#/home'); else render(); } },
  ];
}

export function exportFeedOPML(f) {
  const x = (v) => esc(v);
  download(`${(f.title || 'feed').replace(/[^\w-]+/g, '-').slice(0, 40)}.opml`, `<?xml version="1.0" encoding="UTF-8"?>\n<opml version="2.0"><head><title>${x(f.title)}</title></head><body><outline type="rss" text="${x(f.title)}" title="${x(f.title)}" xmlUrl="${x(f.url)}"${f.site ? ` htmlUrl="${x(f.site)}"` : ''}/></body></opml>\n`, 'text/x-opml');
}

export function folderMenu(name) {
  if (name === RETIRED) return [{ label: 'Open', run: () => go(`#/folder/${RETIRED}`) }];
  const ids = new Set(S.feeds.filter((f) => feedFolders(f).includes(name)).map((f) => f.id));
  return [
    { label: 'Open', run: () => go(`#/folder/${encodeURIComponent(name)}`) },
    { label: 'Mark all as read', run: () => markAllRead(S.items.filter((i) => ids.has(i.f))) },
    '-',
    { label: '✎ Rename…', run: () => openFolderDialog(name, 'rename') },
    { label: '⇪ Share folder (OPML)', run: () => exportOPML(name) },
    '-',
    { label: 'Delete folder…', danger: true, run: () => openFolderDialog(name, 'delete') },
  ];
}

export function navMenu(href) {
  const [, type, raw] = href.match(/^#\/(\w+)\/?(.*)$/) || [];
  const id = decodeURIComponent(raw || '');
  if (type === 'all') return [{ label: 'Open', run: () => go(href) }, { label: 'Mark everything as read', run: () => { if (confirm('Mark every article as read?')) markAllRead(S.items); } }];
  if (type === 'starred') return [{ label: 'Open', run: () => go(href) }];
  if (type === 'smart') return [{ label: 'Open', run: () => go(href) }, { label: 'Mark all as read', run: () => markAllRead(S.smart?.get(id) || []) }];
  if (type === 'topic') {
    const t = S.topics.find((x) => x.id === id);
    if (!t) return null;
    return [
      { label: 'Open', run: () => go(href) },
      { label: 'Mark all as read', run: () => markAllRead(topicMatches(t).items) },
      { label: '🕵️ Investigate', run: () => startInvestigation({ query: t.query, name: t.name }) },
      '-',
      { label: '✎ Rename…', run: () => { const n = prompt('Topic name', t.name); if (n?.trim()) { t.name = n.trim(); store.set('topics', S.topics); render(); } } },
      { label: 'Delete topic…', danger: true, run: () => { if (!confirm(`Delete the topic “${t.name}”?`)) return; S.topics = S.topics.filter((x) => x.id !== t.id); store.set('topics', S.topics); if (S.view.type === 'topic' && S.view.id === t.id) go('#/home'); else renderSidebar(); } },
    ];
  }
  return null;
}

export function invMenu(id) {
  const inv = invById(id);
  if (!inv) return null;
  return [
    S.invOpen === id ? { label: 'Close', run: closeInvestigation } : { label: 'Open', run: () => openInvestigation(id) },
    { label: 'Export notes (Markdown)', run: () => exportInv(inv) },
    '-',
    { label: 'Delete…', danger: true, run: () => { if (!confirm(`Delete the investigation “${inv.name}” and its notes?`)) return; S.invs = S.invs.filter((x) => x.id !== id); saveInvs(); if (S.invOpen === id) closeInvestigation(); else renderSidebar(); } },
  ];
}

// ---------- desktop: command palette (Ctrl+K / ⌘K) ----------

export let cmdShown = [];
export let cmdSel = 0;

export function cmdItems(q) {
  const v = S.view;
  const out = [];
  const go_ = (label, hash, icon, kind, hint = '') => out.push({ label, icon, kind, hint, run: () => go(hash) });
  const act = (label, run, icon, key) => out.push({ label, icon, kind: 'Command', key, run });
  go_('Home', '#/home', '🏠', 'Go to', 'g h');
  go_('All items', '#/all', '📚', 'Go to', 'g a');
  go_('Starred', '#/starred', '⭐', 'Go to', 'g s');
  act('Refresh', refresh, '⟳', 'r');
  go_('Feed health', '#/health', '🩺', 'Go to');
  act('Check all feeds now', () => { go('#/health'); checkAllFeeds(); }, '🩺');
  act('Subscribe to a feed…', openAdd, '＋');
  act('New AI topic…', () => openTopic(), '✨');
  if (v.type !== 'home') {
    act('Mark all here as read', () => markAllRead(sourceItems()), '✓', 'Shift+A');
    act('Brief me on this list', brief, '✨');
  }
  act('Surprise me', surprise, '🎲', 'x');
  go_('For you', '#/foryou', '🎯', 'Go to');
  act('Swipe round: sort your unread fast', openTriage, '⚡', 't');
  go_('Developing stories', '#/stories', '🧵', 'Go to');
  go_('Highlights and notes', '#/highlights', '🖍', 'Go to');
  go_('Your week in reading (recap and achievements)', '#/recap', '📊', 'Go to');
  act('Muted subjects…', () => openMute(), '🔇');
  act('Layout: list', () => setMode('list'), '☰', '1');
  act('Layout: expanded', () => setMode('expanded'), '▤', '2');
  act('Layout: reading pane', () => setMode('pane'), '◫', '3');
  if (v.type !== 'home') {
    act('Sort: newest first', () => { setViewPref('sort', 'newest'); render(); }, '↓');
    act('Sort: oldest first', () => { setViewPref('sort', 'oldest'); render(); }, '↑');
    act('Show unread only', () => { setViewPref('unreadOnly', true); render(); }, '●');
    act('Show all articles', () => { setViewPref('unreadOnly', false); render(); }, '○');
  }
  act('Text: bigger', () => readSize(1), 'A', '+');
  act('Text: smaller', () => readSize(-1), 'A', '−');
  act('Text: normal size', () => readSize(0), 'A');
  act('Font: serif', () => setReading('font', 'serif'), 'A');
  act('Font: sans-serif', () => setReading('font', 'sans'), 'A');
  act('Text and font settings…', openAa, 'Aa');
  for (const [id, name] of [['auto', 'match my system'], ['light', 'light'], ['dark', 'dark'], ['paper', 'paper'], ['classic', 'Classic 2008']]) act(`Theme: ${name}`, () => { S.settings.theme = id; saveSettings(); applyTheme(); applyReading(); }, '🎨');
  act('Show or hide the sidebar', toggleNav, '◧', 'u');
  act(S.settings.showAllFeeds ? 'Sidebar: hide read and unreadable feeds' : 'Sidebar: show all feeds', () => { S.settings.showAllFeeds = !S.settings.showAllFeeds; saveSettings(); renderSidebar(); }, '☰');
  act('Settings', openSettings, '⚙');
  act('Keyboard shortcuts', () => $('#helpDialog').showModal(), '⌨', '?');
  act('Export backup', () => exportBackup(false), '💾');
  if (abState()?.name) act('Back up now to your folder', () => abWrite(true), '💾');
  act('Export subscriptions (OPML)', () => exportOPML(), '⇪');
  if (installEvent && !isInstalled()) act('Install Sala Reader as an app', installApp, '⤓');
  PROVIDERS.forEach((p, i) => act(`AI assistant: ${p.name}`, () => switchProvider(p.id), '🤖', `Alt+${i + 1}`));
  for (const name of allFolderNames()) go_(name, `#/folder/${encodeURIComponent(name)}`, '📁', 'Folder');
  for (const t of S.topics) go_(t.name, `#/topic/${t.id}`, '✨', 'AI topic');
  if (S.smart) for (const [id, items] of S.smart) if (items.some((i) => !isRead(i.id))) { const i = smartInfo(id); go_(i.name, `#/smart/${encodeURIComponent(id)}`, i.icon, 'Smart folder'); }
  for (const inv of S.invs || []) out.push({ label: inv.name, icon: '🕵️', kind: 'Investigation', run: () => openInvestigation(inv.id) });
  for (const f of S.feeds) out.push({ label: f.title, icon: '📰', kind: 'Feed', hint: feedFolders(f).filter(Boolean).join(', '), run: () => go(`#/feed/${f.id}`) });
  if (q) {
    out.push({ always: true, label: `Search by meaning: “${q}”`, icon: '🔍', kind: 'Search', run: () => go(`#/search/${encodeURIComponent(q)}`) });
    out.push({ always: true, label: `Investigate “${q}”`, icon: '🕵️', kind: 'Command', run: () => startInvestigation({ query: q }) });
    out.push({ always: true, label: `Follow news about “${q}”`, icon: '📰', kind: 'Command', run: () => addFeed(q, '').then((feed) => { toast(`Following ${feed.title}`); go(`#/feed/${feed.id}`); }).catch((err) => toast(err.message, 5000)) });
  }
  return out;
}

/** How well a label matches what was typed (-1: not at all). */
export function cmdScore(label, q) {
  const s = label.toLowerCase();
  const i = s.indexOf(q);
  if (i === 0) return 100 - s.length / 100;
  if (i > 0) return (/[\s:(“/-]/.test(s[i - 1]) ? 80 : 60) - i / 50;
  const words = q.split(/\s+/).filter(Boolean);
  if (words.length > 1 && words.every((w) => s.includes(w))) return 50;
  let j = 0, gaps = 0, last = -1;
  for (let k = 0; k < s.length && j < q.length; k++) if (s[k] === q[j]) { if (last >= 0) gaps += k - last - 1; last = k; j++; }
  return j === q.length && gaps < 12 ? 30 - gaps : -1;
}

export function renderCmd() {
  const q = $('#cmdkInput').value.trim().toLowerCase();
  const all = cmdItems($('#cmdkInput').value.trim());
  cmdShown = q
    ? [...all.filter((x) => !x.always).map((x) => [x, cmdScore(x.label, q)]).filter(([, n]) => n >= 0).sort((a, b) => b[1] - a[1]).slice(0, 40).map(([x]) => x), ...all.filter((x) => x.always)]
    : all.filter((x) => x.kind === 'Go to' || x.kind === 'Command');
  cmdSel = Math.min(cmdSel, Math.max(0, cmdShown.length - 1));
  $('#cmdkList').innerHTML = cmdShown.length
    ? cmdShown.map((x, i) => `<li role="option" id="cmd-${i}" data-i="${i}" aria-selected="${i === cmdSel}"><span class="ci" aria-hidden="true">${esc(x.icon)}</span><span class="cl">${esc(x.label)}</span><span class="ck">${esc(x.hint || x.kind)}</span>${x.key ? `<kbd>${esc(x.key)}</kbd>` : ''}</li>`).join('')
    : '<li class="cmdk-none" role="presentation">Nothing matches.</li>';
  markCmd();
}

export function markCmd() {
  for (const li of $('#cmdkList').querySelectorAll('[data-i]')) li.setAttribute('aria-selected', String(+li.dataset.i === cmdSel));
  const cur = $(`#cmd-${cmdSel}`);
  if (cur) { $('#cmdkInput').setAttribute('aria-activedescendant', cur.id); cur.scrollIntoView({ block: 'nearest' }); }
  else $('#cmdkInput').removeAttribute('aria-activedescendant');
}

export function openCmd() {
  hideMenu(false);
  $('#cmdkInput').value = '';
  cmdSel = 0;
  renderCmd();
  $('#cmdk').showModal();
  $('#cmdkInput').focus();
}

export function runCmd(item) {
  if (!item) return;
  $('#cmdk').close();
  closeSidebar();
  item.run();
}
