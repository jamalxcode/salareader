// For you, developing stories, mute by meaning, tidy-up tips, highlights and notes,
// swipe rounds, the weekly recap and achievements: the reader's personal features.
// The scoring and clustering themselves are in extras.js.

import { BADGES, clusterStories, drawRecap, learn, newBadges, tasteScore } from './extras.js';
import { classify, detectLang, smartInfo } from './smart.js';
import { dot } from './ai.js';
import {
  $, S, ago, agoText, avatar, download, embed, esc, feedFolders, fmtTime, fullTime, go, hash, hourIn,
  hourText, isRead, loadVectors, markRead, modelKey, openItemAnywhere, rebuild, refreshHome, render,
  renderHeaderCounts, renderSidebar, safeUrl, saveSettings, saveSoon, start, store, streak, toast,
  today, toggleStar, unsubscribe, wordRe
} from './app.js';

// ---------- learning what you like (🎯 For you), all on this device ----------
// Opening, starring, keeping and highlighting an article teach the reader what
// you like; skipping teaches it what you don't. It weighs the feed, the
// headline's words and (when the AI search data is loaded) the meaning.

export const LOG_MAX = 6000;
/** A short history of what you did (for the weekly recap): [time, article, feed, kind]. */
export function logEvent(kind, it) {
  S.log.push([Date.now(), it?.id || '', it?.f || '', kind]);
  if (S.log.length > LOG_MAX) S.log = S.log.slice(-LOG_MAX);
  saveSoon('log', () => S.log);
}
export function teach(it, w) {
  if (!it || !w) return;
  learn(S.taste, it, w, S.vectors.get(it.id), modelKey());
  saveSoon('taste', () => S.taste);
  S.forYouCache = null;
}
export const bump = (k, n = 1) => { S.stats[k] = (S.stats[k] || 0) + n; saveSoon('stats', () => S.stats); };

/** You opened (or read through) an article: counted once per article. */
export function noteOpened(it) {
  if (!it) return;
  teach(it, 1);
  logEvent('o', it);
  bump('opened');
  S.stats.feedsRead ??= {};
  S.stats.feedsRead[it.f] = (S.stats.feedsRead[it.f] || 0) + 1;
  const h = hourIn();
  if (h < 5) bump('owl'); else if (h < 7) bump('bird');
  const lang = detectLang(`${it.t} ${it.s || ''}`, S.feedById.get(it.f)?.lang || '');
  if (lang) { S.stats.langs ??= {}; S.stats.langs[lang] = (S.stats.langs[lang] || 0) + 1; }
  checkBadges();
}

/** Unread articles from the last week, best for you first (at most 4 per feed in a row of 150). */
export function forYou() {
  const key = `${S.version}|${S.taste.n}|${modelKey()}`;
  if (S.forYouCache?.key === key) return S.forYouCache.items;
  const now = Date.now();
  // The last week's unread (or, when that's thin, everything unread).
  let pool = [];
  for (const it of S.uniq) {
    if (now - it.d > 7 * 864e5) break;
    if (!isRead(it.id)) pool.push(it);
    if (pool.length >= 4000) break;
  }
  if (pool.length < 40) pool = S.uniq.filter((it) => !isRead(it.id)).slice(0, 4000);
  const m = modelKey();
  const scored = pool.map((it) => [it, tasteScore(S.taste, it, S.vectors.get(it.id), m, now)]).sort((a, b) => b[1] - a[1]);
  const perFeed = new Map();
  const items = [];
  for (const [it] of scored) {
    const n = perFeed.get(it.f) || 0;
    if (n >= 4) continue;
    perFeed.set(it.f, n + 1);
    items.push(it);
    if (items.length >= 150) break;
  }
  S.forYouCache = { key, items };
  return items;
}

/** For Home and the sidebar: the last answer at once, worked out again when the page is idle. */
export function whenIdle(name, work) {
  S.idleJobs ??= {};
  if (S.idleJobs[name]) return;
  S.idleJobs[name] = setTimeout(() => {
    S.idleJobs[name] = 0;
    work();
    renderSidebar();
    if (S.view.type === 'home') refreshHome();
  }, 1200);
}
export function forYouSoon() {
  if (S.forYouCache?.key === `${S.version}|${S.taste.n}|${modelKey()}`) return S.forYouCache.items;
  if (!S.forYouCache) return forYou(); // the first time: right away
  whenIdle('foryou', forYou);
  return S.forYouCache.items;
}

// ---------- 🧵 developing stories: the same news from several feeds ----------

export function stories() {
  if (S.storyCache?.key === S.version) return S.storyCache.list;
  const list = clusterStories(S.uniq, (id) => S.vectors.get(id));
  S.storyCache = { key: S.version, list };
  return list;
}
export function storiesSoon() {
  if (S.storyCache?.key === S.version) return S.storyCache.list;
  if (!S.storyCache) return stories();
  whenIdle('stories', stories);
  return S.storyCache.list;
}
export const storyUnread = (st) => st.items.reduce((n, i) => n + (isRead(i.id) ? 0 : 1), 0);

export function storyHTML(st) {
  const feeds = [...new Set(st.items.map((i) => i.f))];
  const unread = storyUnread(st);
  const lead = st.lead;
  const dt = (t) => fmtTime(t, { weekday: 'short', hour: 'numeric', minute: '2-digit' });
  return `<details class="story${unread ? '' : ' read'}" data-story="${esc(st.id)}"><summary>
      ${safeUrl(lead.i) ? `<img src="${esc(safeUrl(lead.i))}" alt="" loading="lazy" referrerpolicy="no-referrer" onerror="this.remove()">` : ''}
      <span class="story-main"><span class="story-t">${esc(lead.t)}</span>
      <span class="story-meta">${feeds.slice(0, 6).map((f) => avatar(S.feedById.get(f))).join('')} ${st.feeds} sources · ${st.items.length} articles${unread ? ` · <b>${unread} unread</b>` : ''} · updated ${agoText(st.last)}</span></span></summary>
    <ol class="timeline">${st.items.map((i) => `<li class="${isRead(i.id) ? 'read' : ''}"><time datetime="${new Date(i.d).toISOString()}">${esc(dt(i.d))}</time> <a href="#/feed/${esc(i.f)}" data-open="${esc(i.id)}">${esc(i.t)}</a> <span class="muted">· ${esc(S.feedById.get(i.f)?.title || '')}</span></li>`).join('')}</ol>
    <div class="story-actions">${unread ? `<button data-act="storyread" data-story="${esc(st.id)}">✓ Mark the story read</button>` : ''}<button data-act="storyinv" data-story="${esc(st.id)}" class="ai" title="Dig into this story with an AI assistant on the side">🕵️ Investigate</button></div>
  </details>`;
}

export function renderStories() {
  const list = stories();
  const want = S.openStory;
  S.openStory = null;
  if (want) setTimeout(() => { const d = document.querySelector(`details.story[data-story="${CSS.escape(want)}"]`); if (d) { d.open = true; d.scrollIntoView({ block: 'start' }); bump('stories'); checkBadges(); } }, 0);
  $('#list').innerHTML = list.length
    ? `<div class="stories">${list.slice(0, 40).map(storyHTML).join('')}</div>`
    : `<div class="empty"><p class="big">🧵</p><p>No developing stories right now. When several of your feeds cover the same news, it shows up here as one story with a timeline.</p>${S.vectorsState === 'loading' ? '<p class="muted">Matching articles by meaning…</p>' : ''}</div>`;
}

// ---------- 🔇 mute by meaning ----------

export const MUTE_SIM = 0.5; // stricter than topics: muting too much is worse than too little
export const muteVec = (m) => { const a = modelKey() === 'multi' ? m.qvm : m.qv; return a ? Float32Array.from(a) : null; };

/** Articles matching a muted subject (by its words, or by meaning when the AI data is loaded). */
export function mutedIds(mutes = S.mutes) {
  if (!mutes?.length) return null;
  const ms = mutes.map((m) => {
    const q = m.q.trim();
    return { phrase: wordRe(q), words: q.split(/\s+/).filter((w) => w.length > 2).map(wordRe), v: muteVec(m) };
  });
  const out = new Set();
  for (const it of S.items) {
    const hay = `${it.t} ${it.s || ''}`;
    const v = S.vectors.get(it.id);
    for (const m of ms) {
      if (m.phrase.test(hay) || (m.words.length > 1 && m.words.every((w) => w.test(hay))) || (m.v && v && dot(m.v, v) >= MUTE_SIM)) { out.add(it.id); break; }
    }
  }
  return out;
}

export function openMute(prefill = '') {
  $('#muteInput').value = prefill;
  $('#muteStatus').textContent = '';
  renderMutes();
  $('#muteDialog').showModal();
  $('#muteInput').focus();
}

export function renderMutes() {
  const counts = new Map(S.mutes.map((m) => [m.id, mutedIds([m])?.size || 0]));
  $('#muteList').innerHTML = S.mutes.length
    ? S.mutes.map((m) => `<li><span class="name">🔇 ${esc(m.q)}</span><span class="muted">${counts.get(m.id) ? `hiding ${counts.get(m.id)} now` : 'nothing right now'}${muteVec(m) ? '' : ' · by its words'}</span><button type="button" class="ghost" data-unmute="${esc(m.id)}" aria-label="Unmute ${esc(m.q)}">Unmute</button></li>`).join('')
    : '<li class="muted">Nothing muted yet.</li>';
}

export async function addMute(q) {
  q = q.trim();
  if (!q) return;
  if (S.mutes.some((m) => m.q.toLowerCase() === q.toLowerCase())) { $('#muteStatus').textContent = 'Already muted.'; return; }
  const m = { id: hash(q + Date.now()), q };
  S.mutes.push(m);
  store.set('mutes', S.mutes);
  bump('mutes');
  checkBadges();
  $('#muteInput').value = '';
  rebuild(); render(); renderMutes();
  const status = $('#muteStatus');
  status.textContent = `Muted “${q}”. Teaching the AI what it means…`;
  try {
    const [v] = await embed([q], (p) => { status.textContent = `Downloading the AI model (first time only)… ${Math.round(p * 100)}%`; });
    m[modelKey() === 'multi' ? 'qvm' : 'qv'] = Array.from(v, (x) => +x.toFixed(4));
    store.set('mutes', S.mutes);
    await loadVectors();
    rebuild(); render(); renderMutes();
    status.textContent = `Muted “${q}”, by meaning too.`;
  } catch (e) {
    console.warn('Mute vector', e);
    status.textContent = `Muted “${q}” by its words (the AI model couldn't load).`;
  }
}

export function unmute(id) {
  S.mutes = S.mutes.filter((m) => m.id !== id);
  store.set('mutes', S.mutes);
  rebuild(); render(); renderMutes();
}

// ---------- 🧹 tidy up: feeds you never open ----------

export const TIDY_DAYS = 21;
export function tidyTips() {
  const since = S.stats.since || Date.now();
  if (Date.now() - since < TIDY_DAYS * 864e5) return [];
  const keep = new Set(S.settings.tidyKeep || []);
  const counts = new Map();
  for (const it of S.items) if (it.d > since) counts.set(it.f, (counts.get(it.f) || 0) + 1);
  const starredFeeds = new Set(Object.values(S.starred).map((s) => s.f));
  return S.feeds
    .filter((f) => !f.retired && !keep.has(f.id) && (counts.get(f.id) || 0) >= 8 && !S.stats.feedsRead?.[f.id] && !starredFeeds.has(f.id))
    .map((f) => ({ f, n: counts.get(f.id) }))
    .sort((a, b) => b.n - a.n);
}

export function tidyHTML() {
  if ((S.settings.tidySnooze || 0) > Date.now()) return '';
  const tips = tidyTips();
  if (!tips.length) return '';
  const days = Math.round((Date.now() - S.stats.since) / 864e5);
  return `<section class="tidy" aria-labelledby="tidyH"><h2 class="home-h" id="tidyH">🧹 Tidy up</h2>
    <p>You haven't opened anything from ${tips.length === 1 ? 'this feed' : `these ${tips.length} feeds`} in ${days} days. Unsubscribe to keep your reader for what you read.</p>
    <ul class="tidy-list">${tips.slice(0, 10).map(({ f, n }) => `<li><label class="check"><input type="checkbox" data-tidy="${esc(f.id)}" checked> ${avatar(f)} <span class="name">${esc(f.title)}</span> <span class="muted">${n} articles</span></label></li>`).join('')}</ul>
    <div class="buttons left"><button data-act="tidyunsub" class="danger">Unsubscribe from selected</button><button data-act="tidykeep" class="ghost">Keep them</button><button data-act="tidylater" class="ghost">Not now</button></div></section>`;
}

export function tidyAction(act) {
  const boxes = [...document.querySelectorAll('[data-tidy]')];
  if (act === 'tidyunsub') {
    const ids = boxes.filter((b) => b.checked).map((b) => b.dataset.tidy);
    if (!ids.length) { toast('Tick the feeds to unsubscribe from'); return; }
    for (const id of ids) unsubscribe(id);
    bump('tidied', ids.length);
    checkBadges();
    toast(`Unsubscribed from ${ids.length} feed${ids.length === 1 ? '' : 's'}`);
  } else if (act === 'tidykeep') {
    S.settings.tidyKeep = [...new Set([...(S.settings.tidyKeep || []), ...boxes.map((b) => b.dataset.tidy)])];
    saveSettings();
  } else {
    S.settings.tidySnooze = Date.now() + 14 * 864e5;
    saveSettings();
  }
  render();
}

// ---------- 🖍 highlights and notes ----------

/** Wraps the first place `text` appears in `box` (ignoring spacing and case) in <mark>s. */
export function markText(box, text, note) {
  const nodes = [];
  const map = [];
  let hay = '';
  let space = true;
  const walker = document.createTreeWalker(box, NodeFilter.SHOW_TEXT);
  for (let n; (n = walker.nextNode());) {
    const k = nodes.push(n) - 1;
    const s = n.data;
    for (let i = 0; i < s.length; i++) {
      if (/\s/.test(s[i])) { if (space) continue; hay += ' '; space = true; } else { hay += s[i].toLowerCase(); space = false; }
      map.push([k, i]);
    }
  }
  const needle = text.replace(/\s+/g, ' ').trim().toLowerCase();
  const at = needle ? hay.indexOf(needle) : -1;
  if (at < 0) return false;
  const [k0, o0] = map[at];
  const [k1, o1] = map[at + needle.length - 1];
  for (let k = k1; k >= k0; k--) {
    const node = nodes[k];
    const a = k === k0 ? o0 : 0;
    const b = k === k1 ? o1 + 1 : node.data.length;
    if (!node.data.slice(a, b).trim()) continue;
    const mid = a > 0 ? node.splitText(a) : node;
    if (b - a < mid.data.length) mid.splitText(b - a);
    const mark = document.createElement('mark');
    mark.className = note ? 'hl has-note' : 'hl';
    if (note) mark.title = note;
    mid.replaceWith(mark);
    mark.append(mid);
  }
  return true;
}

export function applyHighlights(box, id) {
  if (!box) return;
  for (const m of box.querySelectorAll('mark.hl')) m.replaceWith(...m.childNodes);
  box.normalize();
  for (const h of S.highlights[id]?.list || []) markText(box, h.x, h.n);
}

export function updateHlBar() {
  const bar = $('#hlBar');
  const sel = getSelection();
  const hide = () => { bar.hidden = true; S.hlPending = null; };
  if (!sel || sel.isCollapsed || !sel.rangeCount) return hide();
  const r = sel.getRangeAt(0);
  const anc = r.commonAncestorContainer.nodeType === 1 ? r.commonAncestorContainer : r.commonAncestorContainer.parentElement;
  const box = anc?.closest('[data-content]');
  const text = sel.toString().replace(/\s+/g, ' ').trim();
  const id = box?.closest('article.entry')?.dataset.id;
  if (!box || !id || text.length < 3 || text.length > 2000) return hide();
  S.hlPending = { id, text, box };
  bar.hidden = false;
  const rect = r.getBoundingClientRect();
  const top = rect.top - bar.offsetHeight - 10;
  bar.style.top = `${top < 60 ? rect.bottom + 10 : top}px`;
  bar.style.left = `${Math.max(8, Math.min(innerWidth - bar.offsetWidth - 8, rect.left + rect.width / 2 - bar.offsetWidth / 2))}px`;
}

export function saveHighlight(withNote) {
  const p = S.hlPending;
  const it = p && (S.byId.get(p.id) || S.starred[p.id]);
  if (!it) return;
  const finish = (note) => {
    const rec = (S.highlights[p.id] ??= { t: it.t, l: it.l, f: S.feedById.get(it.f)?.title || '', d: it.d, list: [] });
    rec.list.push({ x: p.text.slice(0, 2000), n: (note || '').trim(), at: Date.now() });
    rec.at = Date.now();
    store.set('highlights', S.highlights);
    getSelection()?.removeAllRanges();
    $('#hlBar').hidden = true;
    applyHighlights(p.box, p.id);
    teach(it, 2);
    logEvent('h', it);
    bump('highlights');
    checkBadges();
    renderSidebar();
    toast(note ? '📝 Note saved in 🖍 Highlights' : '🖍 Highlighted · find it in 🖍 Highlights');
  };
  if (withNote) openNote(p.text, '', finish); else finish('');
}

export let noteDone = null;
export function openNote(quote, current, done) {
  $('#noteQuote').textContent = quote;
  $('#noteText').value = current;
  noteDone = done;
  $('#noteDialog').showModal();
  $('#noteText').focus();
}

export function highlightCount() { let n = 0; for (const r of Object.values(S.highlights)) n += r.list?.length || 0; return n; }

export function renderHighlights() {
  const recs = Object.entries(S.highlights).filter(([, r]) => r.list?.length).sort((a, b) => (b[1].at || 0) - (a[1].at || 0));
  $('#list').innerHTML = recs.length
    ? `<div class="hl-list">${recs.map(([id, r]) => `<section class="hl-art">
        <h2>${S.byId.has(id) || S.starred[id] ? `<a href="#" data-open="${esc(id)}">${esc(r.t)}</a>` : `<a href="${esc(safeUrl(r.l) || '#')}" target="_blank" rel="noopener noreferrer">${esc(r.t)} ↗</a>`}</h2>
        <p class="muted">${esc(r.f)}${r.d ? ` · ${esc(fmtTime(r.d, { dateStyle: 'medium' }))}` : ''}</p>
        ${r.list.map((h, i) => `<blockquote class="hl-q"><p><mark class="hl">${esc(h.x)}</mark></p>${h.n ? `<p class="hl-note">📝 ${esc(h.n)}</p>` : ''}<p class="hl-actions"><button class="linkish" data-act="hlnote" data-id="${esc(id)}" data-i="${i}">${h.n ? '✎ Edit note' : '📝 Add a note'}</button> · <button class="linkish" data-act="hldel" data-id="${esc(id)}" data-i="${i}">Delete</button></p></blockquote>`).join('')}
      </section>`).join('')}</div>`
    : `<div class="empty"><p class="big">🖍</p><p>Select text in any article to highlight it or add a note. Everything you save shows up here, and in your backups.</p></div>`;
}

export function exportHighlights() {
  const recs = Object.values(S.highlights).filter((r) => r.list?.length).sort((a, b) => (b.at || 0) - (a.at || 0));
  let md = `# Highlights from Sala Reader\n\n_Exported ${fullTime(Date.now())}_\n\n`;
  for (const r of recs) {
    md += `## [${r.t.replace(/[[\]]/g, '')}](${safeUrl(r.l) || ''})\n\n_${r.f}${r.d ? ` · ${fmtTime(r.d, { dateStyle: 'medium' })}` : ''}_\n\n`;
    for (const h of r.list) md += `> ${h.x.replace(/\n/g, '\n> ')}\n\n${h.n ? `${h.n}\n\n` : ''}`;
  }
  download(`salareader-highlights-${today()}.md`, md, 'text/markdown');
}

export function highlightAction(act, btn) {
  const rec = S.highlights[btn.dataset.id];
  const i = +btn.dataset.i;
  if (!rec?.list[i]) return;
  if (act === 'hldel') {
    rec.list.splice(i, 1);
    if (!rec.list.length) delete S.highlights[btn.dataset.id];
    store.set('highlights', S.highlights);
    render();
  } else {
    openNote(rec.list[i].x, rec.list[i].n || '', (note) => { rec.list[i].n = note.trim(); store.set('highlights', S.highlights); render(); });
  }
}

// ---------- ⚡ swipe rounds: sort your unread fast, and teach For you ----------

export let tri = null;
export let triTimer = 0;
export function openTriage() {
  const pool = forYou().filter((i) => !isRead(i.id)).slice(0, 20);
  if (!pool.length) { toast('Nothing unread to sort. 🎉'); return; }
  tri = { pool, i: 0, kept: [], skipped: 0, start: Date.now() };
  const d = $('#triageDialog');
  if (!d.open) d.showModal();
  triCard();
  clearInterval(triTimer);
  triTimer = setInterval(() => { if (!d.open) { clearInterval(triTimer); return; } if (tri && tri.i < tri.pool.length) $('#triTime').textContent = `⏱ ${Math.floor((Date.now() - tri.start) / 1000)} s`; }, 250);
}

export function triCard() {
  const stage = $('#triStage');
  if (tri.i >= tri.pool.length) { triDone(); return; }
  const it = tri.pool[tri.i];
  const f = S.feedById.get(it.f);
  $('#triProg').textContent = `${tri.i + 1} / ${tri.pool.length}`;
  $('#triBtns').hidden = false;
  $('#triageDialog .tri-hint').hidden = false;
  stage.innerHTML = `<article class="tri-card" data-id="${esc(it.id)}" aria-live="polite">
    ${safeUrl(it.i) ? `<img src="${esc(safeUrl(it.i))}" alt="" referrerpolicy="no-referrer" onerror="this.remove()">` : ''}
    <div class="tri-body"><p class="tri-src">${avatar(f)} ${esc(f?.title || '')} · ${ago(it.d)}</p><h2>${esc(it.t)}</h2><p class="tri-snip">${esc((it.s || '').slice(0, 300))}</p></div>
    <span class="tri-stamp keep" aria-hidden="true">KEEP</span><span class="tri-stamp skip" aria-hidden="true">SKIP</span></article>`;
  const card = stage.firstElementChild;
  let drag = null;
  card.addEventListener('pointerdown', (e) => {
    if (e.button) return;
    drag = { x: e.clientX, dx: 0 };
    card.setPointerCapture(e.pointerId);
    card.classList.add('dragging');
  });
  card.addEventListener('pointermove', (e) => {
    if (!drag) return;
    drag.dx = e.clientX - drag.x;
    card.style.transform = `translateX(${drag.dx}px) rotate(${drag.dx / 18}deg)`;
    card.style.setProperty('--keep', Math.max(0, Math.min(1, drag.dx / 110)));
    card.style.setProperty('--skip', Math.max(0, Math.min(1, -drag.dx / 110)));
  });
  const end = () => {
    if (!drag) return;
    const dx = drag.dx;
    drag = null;
    card.classList.remove('dragging');
    if (dx > 100) triAct('keep');
    else if (dx < -100) triAct('skip');
    else { card.style.transform = ''; card.style.setProperty('--keep', 0); card.style.setProperty('--skip', 0); }
  };
  card.addEventListener('pointerup', end);
  card.addEventListener('pointercancel', end);
}

export function triAct(kind) {
  const it = tri?.pool[tri.i];
  if (!it) return;
  if (kind === 'readkept') { $('#triageDialog').close(); go('#/kept'); return; }
  bump('swipes');
  logEvent('w', it);
  if (kind === 'open') {
    tri.kept.push(it.id);
    S.kept = tri.kept; store.set('kept', S.kept);
    $('#triageDialog').close();
    openItemAnywhere(it.id);
    return;
  }
  if (kind === 'skip') { teach(it, -1.5); markRead(it.id); tri.skipped++; }
  else {
    if (kind === 'star' && !S.starred[it.id]) toggleStar(it.id); else teach(it, 2);
    tri.kept.push(it.id);
    S.kept = tri.kept; store.set('kept', S.kept);
  }
  const card = $('#triStage .tri-card');
  card?.classList.add(kind === 'skip' ? 'fly-left' : 'fly-right');
  tri.i++;
  setTimeout(triCard, matchMedia('(prefers-reduced-motion: reduce)').matches ? 0 : 180);
}

export function triDone() {
  const ms = Date.now() - tri.start;
  const n = tri.pool.length;
  let best = false;
  if (n === 20 && (!S.stats.bestRound || ms < S.stats.bestRound)) { S.stats.bestRound = ms; best = true; saveSoon('stats', () => S.stats); }
  bump('rounds');
  checkBadges();
  $('#triBtns').hidden = true;
  $('#triageDialog .tri-hint').hidden = true;
  $('#triProg').textContent = 'Done';
  $('#triTime').textContent = '';
  const secs = Math.round(ms / 1000);
  $('#triStage').innerHTML = `<div class="tri-done" role="status"><p class="big" aria-hidden="true">${tri.skipped === n ? '🧹' : '⚡'}</p><h2>Round done!</h2>
    <p>Sorted <b>${n}</b> in <b>${secs} s</b>${best && S.stats.rounds > 1 ? ' · 🏆 new personal best' : ''}.</p>
    <p class="muted">${tri.skipped} skipped · ${tri.kept.length} kept for later. Every swipe teaches 🎯 For you what you like.</p>
    <div class="buttons">${tri.kept.length ? `<button type="button" class="primary" data-tri="readkept">Read the ${tri.kept.length} kept →</button>` : ''}<button type="button" data-tri="again">Another round</button><button type="button" class="ghost" data-close>Done</button></div></div>`;
  $('#triStage .tri-done button')?.focus();
}

// ---------- 📊 the weekly recap and 🏅 achievements ----------

export function checkBadges() {
  S.stats.bestStreak = Math.max(S.stats.bestStreak || 0, streak());
  const fresh = newBadges(S.stats, S.badges);
  if (!fresh.length) return;
  for (const b of fresh) S.badges[b.id] = Date.now();
  store.set('badges', S.badges);
  saveSoon('stats', () => S.stats);
  // The first few are easy (open an article, read in the morning): no pop-up for those
  // until you've read a while; they're on Your week either way.
  if ((S.stats.opened || 0) < 10) return;
  const el = $('#badgeToast');
  el.innerHTML = fresh.length === 1
    ? `<span class="b-ico" aria-hidden="true">${fresh[0].icon}</span><span><b>Achievement unlocked: ${esc(fresh[0].name)}</b><br>${esc(fresh[0].desc)}</span>`
    : `<span class="b-ico" aria-hidden="true">🏅</span><span><b>${fresh.length} achievements unlocked</b><br>${fresh.map((b) => `${b.icon} ${esc(b.name)}`).join(' · ')}</span>`;
  el.hidden = false;
  el.classList.remove('show');
  void el.offsetWidth;
  el.classList.add('show');
  clearTimeout(S.badgeTimer);
  S.badgeTimer = setTimeout(() => { el.classList.remove('show'); setTimeout(() => { el.hidden = true; }, 300); }, 5000);
}

export function recapData() {
  const now = new Date();
  const end = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1).getTime();
  const start = end - 7 * 864e5;
  const within = (t, a, b) => t >= a && t < b;
  const week = S.log.filter((e) => within(e[0], start, end));
  const opens = week.filter((e) => e[3] === 'o');
  const prevOpens = S.log.filter((e) => e[3] === 'o' && within(e[0], start - 7 * 864e5, start)).length;
  const readN = Object.values(S.read).filter((t) => within(t, start, end)).length;
  const days = Array.from({ length: 7 }, (_, k) => {
    const a = start + k * 864e5;
    return { label: fmtTime(a + 6 * 36e5, { weekday: 'short' }), n: opens.filter((e) => within(e[0], a, a + 864e5)).length };
  });
  const tally = (keys) => { const m = new Map(); for (const k of keys) if (k) m.set(k, (m.get(k) || 0) + 1); return [...m].sort((a, b) => b[1] - a[1]); };
  const feeds = tally(opens.map((e) => e[2])).map(([f, n]) => [S.feedById.get(f)?.title || 'A feed you left', n]);
  const topics = [];
  const langs = [];
  const fmOf = new Map();
  for (const e of opens) {
    const it = S.byId.get(e[1]) || S.starred[e[1]];
    if (!it) continue;
    let fm = fmOf.get(it.f);
    if (!fm) { const f = S.feedById.get(it.f); fm = { lang: f?.lang || '', folders: f ? feedFolders(f) : [] }; fmOf.set(it.f, fm); }
    for (const id of classify(it, fm)) { if (id.startsWith('topic:')) topics.push(id); else if (id.startsWith('lang:')) langs.push(id); }
  }
  const hours = tally(opens.map((e) => String(hourIn(e[0]))));
  const fmt = (t, o) => fmtTime(t, o);
  return {
    start, end,
    range: `${fmt(start, { month: 'short', day: 'numeric' })} – ${fmt(end - 1, { month: 'short', day: 'numeric', year: 'numeric' })}`,
    opened: opens.length, prevOpens, readN, days, feeds: feeds.slice(0, 5),
    topics: tally(topics).slice(0, 5).map(([id, n]) => [smartInfo(id), n]).filter(([i]) => i),
    langs: tally(langs).map(([id, n]) => [smartInfo(id), n]).filter(([i]) => i),
    stars: week.filter((e) => e[3] === 's').length,
    highlights: week.filter((e) => e[3] === 'h').length,
    swipes: week.filter((e) => e[3] === 'w').length,
    hour: hours[0] ? +hours[0][0] : null,
    badges: Object.entries(S.badges).filter(([, t]) => within(t, start, end)).map(([id]) => BADGES.find((b) => b.id === id)).filter(Boolean),
    streak: streak(),
  };
}

export function renderRecap() {
  const r = recapData();
  const max = Math.max(1, ...r.days.map((d) => d.n));
  const change = r.prevOpens ? Math.round(((r.opened - r.prevOpens) / r.prevOpens) * 100) : null;
  const mostHour = r.hour == null ? '' : hourText(r.hour);
  const earned = BADGES.filter((b) => S.badges[b.id]).length;
  $('#list').innerHTML = `<section class="recap">
    <div class="recap-hero">
      <p class="recap-big"><b>${r.opened}</b> article${r.opened === 1 ? '' : 's'} read</p>
      <p>${change == null ? (r.opened ? 'Your first week with the recap.' : 'Open articles this week and your recap fills up.') : change >= 0 ? `▲ ${change}% more than the week before` : `▼ ${-change}% fewer than the week before`}${r.readN > r.opened ? ` · ${r.readN} marked read in all` : ''}</p>
      <div class="bars" role="img" aria-label="Articles read each day: ${r.days.map((d) => `${d.label} ${d.n}`).join(', ')}">${r.days.map((d) => `<span class="bar"><span class="fill" style="height:${Math.round((d.n / max) * 100)}%"></span><span class="n">${d.n || ''}</span><span class="lbl">${esc(d.label)}</span></span>`).join('')}</div>
    </div>
    <div class="recap-grid">
      <div class="recap-tile"><h3>Top feeds</h3>${r.feeds.length ? `<ol>${r.feeds.map(([t, n]) => `<li>${esc(t)} <span class="muted">${n}</span></li>`).join('')}</ol>` : '<p class="muted">Nothing yet</p>'}</div>
      <div class="recap-tile"><h3>Top topics</h3>${r.topics.length ? `<ol>${r.topics.map(([i, n]) => `<li>${i.icon} ${esc(i.name)} <span class="muted">${n}</span></li>`).join('')}</ol>` : '<p class="muted">Nothing yet</p>'}</div>
      <div class="recap-tile"><h3>This week</h3><ul class="plain">
        <li>🔥 ${r.streak}-day streak</li>
        ${r.langs.length ? `<li>🌐 ${r.langs.map(([i]) => esc(i.name)).join(', ')}</li>` : ''}
        ${mostHour ? `<li>🕐 You read most around ${esc(mostHour)}</li>` : ''}
        <li>⭐ ${r.stars} starred · 🖍 ${r.highlights} highlights · ⚡ ${r.swipes} swipes</li></ul></div>
    </div>
    <h2 class="home-h">🏅 Achievements <span class="muted">${earned} of ${BADGES.length}</span></h2>
    <ul class="badges">${BADGES.map((b) => `<li class="${S.badges[b.id] ? 'on' : 'off'}" title="${esc(b.desc)}"><span class="b-ico" aria-hidden="true">${S.badges[b.id] ? b.icon : '🔒'}</span><span><b>${esc(b.name)}</b><span class="muted">${esc(b.desc)}${S.badges[b.id] ? ` · ${esc(fmtTime(S.badges[b.id], { dateStyle: 'medium' }))}` : ''}</span></span></li>`).join('')}</ul>
  </section>`;
}

/** The recap as a picture: saved, or shared through the device's share sheet. */
export async function recapImage(shareIt) {
  const r = recapData();
  const canvas = document.createElement('canvas');
  drawRecap(canvas, { range: r.range, opened: r.opened, days: r.days, topFeed: r.feeds[0]?.[0], topTopic: r.topics[0] ? `${r.topics[0][0].icon} ${r.topics[0][0].name}` : '', streak: r.streak, badges: BADGES.filter((b) => S.badges[b.id]).length });
  const blob = await new Promise((res) => canvas.toBlob(res, 'image/png'));
  const name = `salareader-week-${today()}.png`;
  const file = new File([blob], name, { type: 'image/png' });
  if (shareIt && navigator.canShare?.({ files: [file] })) {
    try { await navigator.share({ files: [file], title: 'My week in reading' }); return; } catch (e) { if (e.name === 'AbortError') return; }
  }
  download(name, blob, 'image/png');
}

export function recapLineHTML() {
  const r = recapData();
  const earned = BADGES.filter((b) => S.badges[b.id]).length;
  if (!r.opened && !r.streak && !earned) return '';
  return `<a class="recap-line" href="#/recap"><span aria-hidden="true">📊</span><span><b>Your week:</b> ${r.opened} article${r.opened === 1 ? '' : 's'} read · 🔥 ${r.streak} · 🏅 ${earned} of ${BADGES.length} achievements</span><span class="go" aria-hidden="true">→</span></a>`;
}

/** Highlights, notes, mutes and swipe rounds. */
export function wireExtras() {
  // Select text in an article: 🖍 Highlight or 📝 Note.
  let selTimer = 0;
  document.addEventListener('selectionchange', () => { clearTimeout(selTimer); selTimer = setTimeout(updateHlBar, 120); });
  addEventListener('scroll', () => { if (!$('#hlBar').hidden) updateHlBar(); }, { passive: true, capture: true });
  $('#hlBar').addEventListener('mousedown', (e) => e.preventDefault()); // keep the selection
  $('#hlBar').addEventListener('click', (e) => { const b = e.target.closest('[data-hl]'); if (b) saveHighlight(b.dataset.hl === 'note'); });
  $('#noteForm').addEventListener('submit', (e) => {
    if (e.submitter?.value !== 'save') return;
    const done = noteDone;
    noteDone = null;
    done?.($('#noteText').value);
  });
  $('#noteDialog').addEventListener('close', () => { noteDone = null; });
  // Muted subjects.
  $('#muteForm').addEventListener('submit', (e) => {
    if (e.submitter?.value === 'add' || !e.submitter) { e.preventDefault(); addMute($('#muteInput').value); }
  });
  $('#muteList').addEventListener('click', (e) => { const b = e.target.closest('[data-unmute]'); if (b) unmute(b.dataset.unmute); });
  // Swipe rounds: buttons and keys.
  const d = $('#triageDialog');
  d.addEventListener('click', (e) => {
    const b = e.target.closest('[data-tri]');
    if (!b) return;
    if (b.dataset.tri === 'again') openTriage();
    else if (b.dataset.tri === 'readkept') { d.close(); go('#/kept'); }
    else triAct(b.dataset.tri);
  });
  d.addEventListener('keydown', (e) => {
    if (!tri || tri.i >= tri.pool.length || e.ctrlKey || e.metaKey || e.altKey) return;
    const k = { ArrowLeft: 'skip', h: 'skip', ArrowRight: 'keep', l: 'keep', ArrowUp: 'open', s: 'star' }[e.key];
    if (k) { e.preventDefault(); triAct(k); }
  });
  d.addEventListener('close', () => { clearInterval(triTimer); renderSidebar(); if (S.view.type === 'home') refreshHome(); else if (S.view.type !== 'feed') renderHeaderCounts(); });
}
