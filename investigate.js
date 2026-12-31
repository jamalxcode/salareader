// Investigations: follow a subject with an AI assistant in a side panel, with the
// news from your feeds first (Grok can also search X and the web).

import { askAI, askGrokLive, dot, embedText, provider } from './ai.js';
import {
  $, S, addFeed, ago, agoText, ai, createTopic, download, embed, esc, folderClosed, fullTime, hash,
  hueOf, isRead, modelKey, needKey, newsSearchUrl, render, renderSidebar, safeUrl, store, toast,
  unsubscribe, wordRe
} from './app.js';
import { PANE_MIN_WIDTH, hideMenu, paneOn } from './desktop.js';

// ---------- investigations: dig into a subject with an AI assistant ----------
//
// An investigation is a subject you're digging into: a side panel where you
// question an assistant about the articles in your reader, with Grok also
// searching X and the web; and it can follow the subject (an AI topic, a news
// search feed, and an X watch), opening with what's new since you last looked.
// Everything is kept on this device. Questions go only to the assistant you use.

export const INV_ARTICLES = 15;      // articles given to the assistant with each question
export const X_RECHECK_MS = 30 * 60e3; // an X watch checks again on opening after 30 minutes

export const invById = (id) => S.invs.find((x) => x.id === id);
// Only what's worth keeping: not the working state of a question in progress.
export const saveInvs = () => store.set('investigations', S.invs.map(({ _pool, abort, busy, busyText, sinceLast, ...keep }) => keep));
export const grokKey = () => S.settings.keys.xai || '';

/** The assistant an investigation uses: Grok when you have its key (it can search X), else your pick. */
export function invAssistant() {
  if (grokKey()) return { p: provider('xai'), key: grokKey(), model: S.settings.models.xai || 'auto', live: true };
  return { ...ai(), live: false };
}

/** Articles in your reader about the investigation, best first (cached until articles change). */
export function invPool(inv) {
  const key = `${S.version}|${S.settings.threshold}|${modelKey()}`;
  if (inv._pool?.key === key) return inv._pool.items;
  const qv = inv.qv && inv.qvModel === modelKey() ? Float32Array.from(inv.qv) : null;
  const phrase = wordRe(inv.query.trim());
  const words = inv.query.trim().split(/\s+/).filter((w) => w.length > 2).map(wordRe);
  const scored = [];
  for (const it of S.uniq) {
    const hay = `${it.t} ${it.s}`;
    let score = 0;
    const v = qv && S.vectors.get(it.id);
    if (v) score = dot(qv, v);
    if (phrase.test(hay)) score = Math.max(score, 0.99);
    else if (words.length > 1 && words.every((w) => w.test(hay))) score = Math.max(score, 0.6);
    if (it.id === inv.seed) score = 2;
    if (inv.follow?.feedId && it.f === inv.follow.feedId) score = Math.max(score, 0.7);
    if (score >= S.settings.threshold) scored.push([it, score]);
  }
  scored.sort((a, b) => b[1] - a[1]);
  inv._pool = { key, items: scored.map(([it]) => it) };
  return inv._pool.items;
}

/** New articles about it since you last looked. */
export const invNew = (inv) => (inv.lastOpened ? invPool(inv).filter((it) => it.d > inv.lastOpened) : []);

/** Starts (or reopens) an investigation of a search, a topic or an article. */
export async function startInvestigation({ query, name, articleId }) {
  query = query.trim();
  let inv = S.invs.find((x) => x.query.toLowerCase() === query.toLowerCase());
  if (!inv) {
    inv = { id: hash(query + Date.now()), name: (name || query).replace(/^./, (c) => c.toUpperCase()).slice(0, 80), query, created: Date.now(), lastOpened: 0, follow: {}, thread: [], ...(articleId ? { seed: articleId } : {}) };
    S.invs.unshift(inv);
    saveInvs();
  }
  openInvestigation(inv.id);
  // Its meaning, for finding related articles (in the background; word matches work meanwhile).
  if (!inv.qv || inv.qvModel !== modelKey()) {
    try {
      const seed = articleId && (S.byId.get(articleId) || S.starred[articleId]);
      const [qv] = await embed([seed ? embedText(seed) : query]);
      inv.qv = Array.from(qv, (x) => +x.toFixed(4));
      inv.qvModel = modelKey();
      delete inv._pool;
      saveInvs();
      if (S.invOpen === inv.id) renderInv();
      renderSidebar();
    } catch (e) { console.warn('Investigation vector', e); }
  }
}

export function openInvestigation(id) {
  const inv = invById(id);
  if (!inv) return;
  S.invOpen = id;
  $('#invFab').hidden = true;
  document.body.classList.add('inv-open');
  // What changed since last time, worked out before it's marked as seen.
  inv.sinceLast = inv.lastOpened ? { at: inv.lastOpened, items: invNew(inv).slice(0, 12) } : null;
  inv.lastOpened = Date.now();
  saveInvs();
  renderInv();
  renderSidebar();
  setInvWidth(savedInvWidth(), false);
  $('#invPanel').focus();
  // Watching X: check for news there too, at most every 30 minutes.
  if (inv.follow?.x && grokKey() && Date.now() - (inv.xChecked || 0) > X_RECHECK_MS && !inv.busy) askInv(inv, '', 'updates');
}

export function minimizeInvestigation() {
  const inv = invById(S.invOpen);
  closeInvestigation();
  if (!inv) return;
  const fab = $('#invFab');
  fab.dataset.inv = inv.id;
  fab.textContent = `🕵️ Back to “${inv.name.length > 28 ? inv.name.slice(0, 27) + '…' : inv.name}”`;
  fab.hidden = false;
}

export function closeInvestigation() {
  const fab = $('#invFab');
  if (fab) fab.hidden = true;
  S.invOpen = null;
  document.body.classList.remove('inv-open');
  $('#invPanel').innerHTML = '';
  renderSidebar();
}

/* Separators beside the articles: drag one (or focus it and use the arrow
   keys) to make the sidebar or an investigation wider or narrower. Widths
   are a preference for this device only. Double-click puts one back. */
export const MAIN_MIN = 460;
// Device-only preferences use the srl. prefix (sr. keys are moved into the database at start).
export const PANES = {
  inv: { handle: '#invResizer', pane: '#invPanel', cssVar: '--inv-w', key: 'srl.invWidth', min: 280, side: 'right' },
  nav: { handle: '#navResizer', pane: '#sidebar', cssVar: '--nav-w', key: 'srl.navWidth', min: 180, maxCap: 440, side: 'left' },
  list: { handle: '#listResizer', pane: '#list', cssVar: '--list-w', key: 'srl.listWidth', min: 260, side: 'left' },
};
/** Width the pane is showing as a column (0 when hidden or floating over the page). */
export function columnWidth(sel) {
  const el = $(sel);
  return el && el.offsetParent && getComputedStyle(el).position !== 'fixed' ? el.offsetWidth : 0;
}
export function paneMax(name) {
  const c = PANES[name];
  // The article list leaves the reading pane at least 380px.
  if (name === 'list') return Math.max(c.min, ($('main')?.clientWidth || innerWidth) - 20 - 9 - 380);
  const other = name === 'inv' ? '#sidebar' : '#invPanel';
  const room = window.innerWidth - columnWidth(other) - (paneOn() ? 700 : MAIN_MIN);
  return Math.max(c.min, Math.min(room, c.maxCap || window.innerWidth * 0.7));
}
export function savedWidth(name) { try { const w = +localStorage.getItem(PANES[name].key); return w > 0 ? w : null; } catch { return null; } }
export function setPaneWidth(name, w, save = true) {
  const c = PANES[name], root = document.documentElement.style;
  if (w == null) {
    root.removeProperty(c.cssVar);
    if (save) try { localStorage.removeItem(c.key); } catch {}
  } else {
    w = Math.round(Math.min(paneMax(name), Math.max(c.min, w)));
    root.setProperty(c.cssVar, w + 'px');
    if (save) try { localStorage.setItem(c.key, String(w)); } catch {}
  }
  const h = $(c.handle), now = $(c.pane)?.offsetWidth || w || c.min;
  if (h) { h.setAttribute('aria-valuenow', String(now)); h.setAttribute('aria-valuemin', String(c.min)); h.setAttribute('aria-valuemax', String(Math.round(paneMax(name)))); }
}
export const restorePane = (name) => { const w = savedWidth(name); if (w) setPaneWidth(name, w, false); };
export const setInvWidth = (w, save) => setPaneWidth('inv', w, save);
export const savedInvWidth = () => savedWidth('inv');
export function initResizer(name) {
  const c = PANES[name], h = $(c.handle);
  if (!h) return;
  // Dragging toward the articles makes the pane wider.
  const grow = (dx) => (c.side === 'right' ? -dx : dx);
  setPaneWidth(name, savedWidth(name), false); // also gives the handle its aria values
  h.addEventListener('pointerdown', (e) => {
    if (e.button !== 0) return;
    e.preventDefault();
    h.setPointerCapture(e.pointerId);
    const startX = e.clientX, startW = $(c.pane).offsetWidth;
    document.body.classList.add('resizing');
    h.classList.add('dragging');
    let raf = 0, x = startX;
    const move = (ev) => { x = ev.clientX; if (!raf) raf = requestAnimationFrame(() => { raf = 0; setPaneWidth(name, startW + grow(x - startX), false); }); };
    const up = () => {
      h.removeEventListener('pointermove', move);
      h.removeEventListener('pointerup', up);
      h.removeEventListener('pointercancel', up);
      cancelAnimationFrame(raf);
      document.body.classList.remove('resizing');
      h.classList.remove('dragging');
      if (x !== startX) setPaneWidth(name, startW + grow(x - startX));
    };
    h.addEventListener('pointermove', move);
    h.addEventListener('pointerup', up);
    h.addEventListener('pointercancel', up);
  });
  h.addEventListener('dblclick', () => setPaneWidth(name, null));
  h.addEventListener('keydown', (e) => {
    const w = $(c.pane).offsetWidth, step = e.shiftKey ? 80 : 24;
    if (e.key === 'ArrowLeft') setPaneWidth(name, w + grow(-step));
    else if (e.key === 'ArrowRight') setPaneWidth(name, w + grow(step));
    else if (e.key === 'Home') setPaneWidth(name, paneMax(name));
    else if (e.key === 'End') setPaneWidth(name, c.min);
    else return;
    e.preventDefault(); e.stopPropagation();
  });
}
export function initResizers() {
  initResizer('nav');
  initResizer('inv');
  initResizer('list');
  // A smaller window shouldn't leave the side columns crowding out the articles.
  let paneTimer = 0;
  window.addEventListener('resize', () => {
    restorePane('nav'); restorePane('inv'); restorePane('list');
    hideMenu(false);
    // Crossing the reading pane's minimum width switches the layout (and the header's Pane button).
    clearTimeout(paneTimer);
    paneTimer = setTimeout(() => {
      const paneBtn = !!$('#viewHeader [data-act="pane"]') !== innerWidth >= PANE_MIN_WIDTH;
      if (S.view.type !== 'home' && (document.body.classList.contains('pane') !== paneOn() || paneBtn)) render();
    }, 150);
  });
}

/** Plain text answers with [n] article citations, links, bullets, headings and bold. */
export function formatInv(text, articles) {
  const links = [];
  let t = esc(text)
    // Markdown links and bare links, kept aside so other formatting leaves them alone.
    .replace(/\[([^\]\n]{1,200})\]\((https?:\/\/[^\s)]+)\)/g, (m, label, url) => { links.push([label, url]); return `\u0000${links.length - 1}\u0000`; })
    .replace(/(^|[\s(])(https?:\/\/[^\s)<]+)/g, (m, pre, url) => { links.push([null, url.replace(/[.,;:]+$/, '')]); return `${pre}\u0000${links.length - 1}\u0000`; });
  t = t.replace(/\*\*(.+?)\*\*/g, '<b>$1</b>').replace(/(^|\s)\*(\S[^*\n]*?)\*(?=\s|$)/g, '$1<i>$2</i>');
  let html = t.split('\n').map((line) => {
    if (/^\s*#{1,4}\s+/.test(line)) return `<h4>${line.replace(/^\s*#{1,4}\s+/, '')}</h4>`;
    if (/^\s*([-•*]|\d+[.)])\s+/.test(line)) return `<li>${line.replace(/^\s*([-•*]|\d+[.)])\s+/, '')}</li>`;
    return line.trim() ? `<p>${line}</p>` : '';
  }).join('');
  html = html.replace(/(<li>.*?<\/li>)+/g, (m) => `<ul>${m}</ul>`);
  html = html.replace(/\[(\d+)\]/g, (m, n) => { const it = articles?.[n - 1]; return it ? `<a href="#" class="cite" data-open="${esc(it.id)}" title="${esc(it.t)}">${n}</a>` : m; });
  return html.replace(/\u0000(\d+)\u0000/g, (m, k) => {
    const [label, raw] = links[+k];
    const url = safeUrl(raw.replace(/&amp;/g, '&'));
    if (!url) return esc(label || raw);
    return `<a href="${esc(url)}" target="_blank" rel="noopener noreferrer">${label || esc(linkLabel(url))}</a>`;
  });
}

/** A short name for a link: @handle for X posts, the site otherwise. */
export function linkLabel(url) {
  try {
    const u = new URL(url);
    if (/(^|\.)(x|twitter)\.com$/.test(u.hostname)) { const h = u.pathname.split('/')[1]; return h && !['i', 'search', 'hashtag'].includes(h) ? '@' + h : 'X'; }
    return u.hostname.replace(/^www\./, '');
  } catch { return url; }
}
/** The video id of a YouTube link ('' if it isn't one). */
export function ytId(url) {
  try {
    const u = new URL(url);
    const h = u.hostname.replace(/^(www|m|music)\./, '');
    const id = h === 'youtu.be' ? u.pathname.slice(1) : h === 'youtube.com' ? (u.searchParams.get('v') || (/^\/(shorts|live|embed)\/([\w-]{11})/.exec(u.pathname) || [])[2] || '') : '';
    return /^[\w-]{11}$/.test(id) ? id : '';
  } catch { return ''; }
}
export const isXLink = (url) => /^https?:\/\/(www\.|mobile\.)?(x|twitter)\.com\//i.test(url);

export function invSourcesHTML(msg) {
  const arts = (msg.articles || []).map((id) => S.byId.get(id) || S.starred[id]).filter(Boolean);
  const cited = new Set([...msg.text.matchAll(/\[(\d+)\]/g)].map((m) => +m[1]));
  const usedArts = arts.map((it, k) => [it, k + 1]).filter(([, n]) => cited.has(n));
  const links = msg.links || [];
  if (!usedArts.length && !links.length) return '';
  // Videos without a title: take the name the answer gives it (its bold title or link text).
  const vids = links.filter((l) => ytId(l.url)).map((l) => {
    if (l.title) return l;
    const line = msg.text.split('\n').find((x) => x.includes(ytId(l.url))) || '';
    const name = /\*\*(.+?)\*\*/.exec(line)?.[1] || /\[([^\]]+)\]\(/.exec(line)?.[1] || line.replace(/^\s*[-*•\d.)]+\s*/, '').split(/\s+[—–-]\s+|https?:/)[0].trim();
    return { ...l, title: name.slice(0, 120) };
  });
  const xs = links.filter((l) => isXLink(l.url));
  const web = links.filter((l) => !isXLink(l.url) && !ytId(l.url));
  const li = (l, ico) => `<li><a href="${esc(safeUrl(l.url) || '#')}" target="_blank" rel="noopener noreferrer"><span class="src-ico">${ico}</span>${esc(l.title || linkLabel(l.url))}</a>${l.title ? ` <span class="muted">${esc(linkLabel(l.url))}</span>` : ''}</li>`;
  return `<details class="inv-sources"${msg === S.invs.find((x) => x.id === S.invOpen)?.thread.at(-1) ? ' open' : ''}><summary>Sources: ${[
    usedArts.length ? `${usedArts.length} from your feeds` : '', vids.length ? `${vids.length} video${vids.length === 1 ? '' : 's'}` : '', xs.length ? `${xs.length} on X` : '', web.length ? `${web.length} on the web` : '',
  ].filter(Boolean).join(' · ')}</summary>
    ${vids.length ? `<div class="yt-grid">${vids.map((l) => { const id = ytId(l.url); return `<div class="yt-item"><button class="yt-card" data-act="invplay" data-yt="${id}" aria-label="Play ${esc(l.title || 'video')}"><img src="https://i.ytimg.com/vi/${id}/mqdefault.jpg" alt="" loading="lazy" referrerpolicy="no-referrer"><span class="yt-play" aria-hidden="true">▶</span></button><a href="${esc(safeUrl(l.url))}" target="_blank" rel="noopener noreferrer">${esc(l.title || 'Watch on YouTube')}</a></div>`; }).join('')}</div>` : ''}
    <ul>
    ${usedArts.map(([it, n]) => `<li><a href="#" data-open="${esc(it.id)}"><span class="src-ico">${n}</span>${esc(it.t)}</a> <span class="muted">${esc(S.feedById.get(it.f)?.title || '')} · ${ago(it.d)}</span></li>`).join('')}
    ${xs.map((l) => li(l, '𝕏')).join('')}${web.map((l) => li(l, '🌐')).join('')}</ul></details>`;
}

export const INV_PROMPTS = [
  ['x', "𝕏 What's X saying?", "What are people on X saying about this right now? Eyewitnesses, officials, journalists and experts first. Quote the key posts with their account and time, and say what's confirmed and what's only claimed."],
  ['youtube', '▶️ YouTube videos', 'Search YouTube for videos about this: news reports, eyewitness footage, official briefings and expert analysis. List up to 8, newest first, each with its title, channel, date and youtube.com link, and one line on what it shows and how trustworthy it looks. Flag re-uploads, old footage passed off as new, and AI-made videos.'],
  ['', '🧭 Timeline', 'Build a timeline of what happened, with dates and times, citing a source for each step.'],
  ['', '👥 Who & what', 'Who and what are involved: people, organisations, places, vehicles or aircraft, companies? One line each on their role, with sources.'],
  ['', '⚖️ Where sources disagree', 'Where do the sources disagree or contradict each other (numbers, causes, names, timing)? Which seems most reliable and why?'],
  ['', '❓ Still unknown', "What isn't known yet, and what should I look for next? Suggest primary sources (official statements, records, data) I can check."],
];

export function renderInv() {
  const box = $('#invPanel');
  const inv = invById(S.invOpen);
  if (!box || !inv) return;
  const a = invAssistant();
  const pool = invPool(inv);
  const f = inv.follow || {};
  const since = inv.sinceLast;
  const topic = f.topicId && S.topics.find((t) => t.id === f.topicId);
  const feed = f.feedId && S.feedById.get(f.feedId);
  box.innerHTML = `
    <header class="inv-head">
      <div class="inv-title"><span aria-hidden="true">🕵️</span><h2>${esc(inv.name)}</h2><button class="mini" data-act="invrename" title="Rename" aria-label="Rename investigation">✎</button></div>
      <button class="icon-btn" data-act="invclose" aria-label="Close investigation" title="Close (Esc)">✕</button>
    </header>
    <div class="inv-scroll" id="invScroll">
      <p class="inv-meta">${pool.length} article${pool.length === 1 ? '' : 's'} in your reader · <a href="#/search/${encodeURIComponent(inv.query)}">show them</a></p>
      <div class="inv-follow" role="group" aria-label="Follow this subject">
        <span class="muted">Follow:</span>
        <button class="chip${topic ? ' on' : ''}" data-act="invfollow" data-what="topic" aria-pressed="${!!topic}" title="An AI topic in the sidebar collects new articles about this from all your feeds">✨ AI topic</button>
        <button class="chip${feed ? ' on' : ''}" data-act="invfollow" data-what="feed" aria-pressed="${!!feed}" title="A news search feed for “${esc(inv.query)}”">📰 News feed</button>
        <button class="chip${f.x ? ' on' : ''}" data-act="invfollow" data-what="x" aria-pressed="${!!f.x}" title="${grokKey() ? 'Grok checks X and the web for news when you open this' : 'Needs a Grok (xAI) key in ⚙ Settings'}">𝕏 Watch X</button>
      </div>
      ${since ? `<div class="inv-card"><h3>Since you last looked <span class="muted">(${agoText(since.at)})</span></h3>
        ${since.items.length ? `<ul>${since.items.map((it) => `<li><a href="#" data-open="${esc(it.id)}">${esc(it.t)}</a> <span class="muted">${esc(S.feedById.get(it.f)?.title || '')} · ${ago(it.d)}</span></li>`).join('')}</ul>` : '<p class="muted">No new articles in your feeds.</p>'}
        ${grokKey() ? `<button data-act="invupdates" ${inv.busy ? 'disabled' : ''}>𝕏 What's new on X & the web</button>` : ''}</div>` : ''}
      ${inv.thread.length ? '' : `<div class="inv-card intro"><p>Ask anything about <b>${esc(inv.name)}</b>. ${a.live
        ? 'Grok reads the articles in your reader and <b>searches X and the web</b> live, with links to every post and page it used.'
        : `${esc(a.p.name)} answers from the articles in your reader. <b>To search X and the web live, add a Grok (xAI) key</b> in ⚙ Settings.`}</p></div>`}
      <div class="inv-thread">${inv.thread.map((m, k) => m.role === 'user'
        ? `<div class="inv-q">${esc(m.label || m.text)}</div>`
        : `<div class="inv-a${m.error ? ' error' : ''}" data-k="${k}">${m.error ? `<p>${esc(m.text)}</p>` : formatInv(m.text, (m.articles || []).map((id) => S.byId.get(id) || S.starred[id]))}
          ${m.error ? '' : invSourcesHTML(m)}<p class="via">${esc(m.by || '')}${m.searches ? ` · ${m.searches} live search${m.searches === 1 ? '' : 'es'}` : ''} · ${ago(m.at)}</p></div>`).join('')}
        ${inv.busy ? `<div class="inv-a working" id="invLive"><p class="loading">${esc(inv.busyText || 'Thinking…')}</p></div>` : ''}</div>
    </div>
    <div class="inv-ask">
      <div class="inv-prompts">${INV_PROMPTS.filter(([x]) => !x || a.live).map(([, label, q], k) => `<button class="chip" data-act="invprompt" data-k="${k}" ${inv.busy ? 'disabled' : ''}>${label}</button>`).join('')}</div>
      <form id="invForm" class="inv-form">
        <textarea id="invInput" rows="2" placeholder="Ask about ${esc(inv.name)}…" aria-label="Your question"></textarea>
        ${inv.busy ? '<button type="button" data-act="invstop">Stop</button>' : '<button type="submit" class="primary">Ask</button>'}
      </form>
      <p class="inv-foot">${a.live ? '🔒 Questions go only to xAI with your key. Grok bills each X or web search it makes.' : `🔒 Questions go only to ${esc(a.p.name)} with your key.`}
        <button class="linkish" data-act="invexport">Export notes</button> · <button class="linkish danger" data-act="invdelete">Delete</button></p>
    </div>`;
  const sc = $('#invScroll');
  if (sc) sc.scrollTop = sc.scrollHeight;
}

/** Asks the investigation's assistant. mode: '' (a question), 'updates' (what's new). */
export async function askInv(inv, question, mode = '', label) {
  const a = invAssistant();
  if (!a.key) { needKey(); return; }
  if (inv.busy) return;
  const pool = invPool(inv);
  const articles = pool.slice(0, INV_ARTICLES);
  const since = inv.xChecked || inv.created;
  if (mode === 'updates') {
    question = `What's new about this since ${new Date(since).toUTCString()}? Search X and the web for anything newer, and check the articles below. Lead with what changed; say plainly if nothing important did.`;
    label = `𝕏 What's new since ${agoText(since)}?`;
  }
  const listing = articles.map((it, k) => `[${k + 1}] ${it.t} — ${S.feedById.get(it.f)?.title || ''}, ${new Date(it.d).toUTCString()}\n${safeUrl(it.l) || ''}\n${(it.s || '').slice(0, 300)}`).join('\n\n');
  const system = `You are an open-source intelligence (OSINT) research assistant inside Sala Reader, an RSS reader. The reader is investigating: "${inv.query}".
Today is ${new Date().toUTCString()}.
Be precise and sceptical: separate what's confirmed (by officials or several independent sources) from claims and rumours, give dates and times, name who said what, and point out contradictions. Prefer primary sources.
Cite the reader's articles by number in square brackets, like [2].${a.live ? ' You can search X and the web: do so when it helps, and give the link of every post or page you rely on (X posts as their x.com links, with the account name).' : ' You cannot browse; answer from the articles below and say when they don\'t cover something.'}
Write plain text with short paragraphs, "- " bullets and **bold** for key facts. No tables.

Articles in the reader about this (newest information may be on X or the web):
${listing || '(none yet)'}`;
  const history = inv.thread.filter((m) => !m.error).slice(-10).map((m) => ({ role: m.role, content: m.text }));
  inv.thread.push({ role: 'user', text: question, label, at: Date.now() });
  inv.busy = true;
  inv.busyText = a.live ? (mode === 'youtube' ? 'Grok is searching YouTube…' : mode === 'updates' ? 'Grok is checking X and the web…' : 'Grok is reading and searching X and the web…') : `${a.p.name} is reading your articles…`;
  inv.abort = new AbortController();
  saveInvs();
  if (S.invOpen === inv.id) renderInv();
  let acc = '';
  const live = () => {
    const el = S.invOpen === inv.id && $('#invLive');
    if (el) { el.innerHTML = formatInv(acc, articles); const sc = $('#invScroll'); if (sc && sc.scrollHeight - sc.scrollTop - sc.clientHeight < 200) sc.scrollTop = sc.scrollHeight; }
  };
  try {
    const messages = [...history, { role: 'user', content: question }];
    let res;
    if (a.live) {
      const fromDate = mode === 'updates' ? new Date(since - 864e5).toISOString().slice(0, 10) : undefined;
      const yt = mode === 'youtube' ? { x: false, webDomains: ['youtube.com', 'youtu.be'] } : {};
      res = await askGrokLive({ apiKey: a.key, model: a.model, system, messages, fromDate, ...yt, onText: (t) => { acc += t; live(); }, signal: inv.abort.signal });
    } else {
      res = await askAI({ providerId: a.p.id, apiKey: a.key, model: a.model, system, messages, onText: (t) => { acc += t; live(); }, signal: inv.abort.signal });
    }
    inv.thread.push({ role: 'assistant', text: res.text, at: Date.now(), by: `${a.p.name} · ${res.model}`, articles: articles.map((it) => it.id), links: res.citations || [], searches: res.searches || 0 });
    if (a.live) inv.xChecked = Date.now();
  } catch (e) {
    if (e?.name === 'AbortError') {
      if (acc) inv.thread.push({ role: 'assistant', text: acc + '\n\n(stopped)', at: Date.now(), by: a.p.name, articles: articles.map((it) => it.id) });
      else inv.thread.pop();
    } else {
      const msg = /dynamically imported module|Importing a module script failed/i.test(e.message) ? "Couldn't load the AI library. Check your connection or ad blocker and try again." : e.message;
      inv.thread.push({ role: 'assistant', text: msg, at: Date.now(), error: true });
    }
  } finally {
    inv.busy = false;
    delete inv.abort;
    saveInvs();
    if (S.invOpen === inv.id) renderInv();
    renderSidebar();
  }
}

export async function toggleInvFollow(inv, what) {
  inv.follow ??= {};
  const f = inv.follow;
  try {
    if (what === 'topic') {
      const existing = f.topicId && S.topics.find((t) => t.id === f.topicId);
      if (existing) { S.topics = S.topics.filter((t) => t.id !== existing.id); store.set('topics', S.topics); delete f.topicId; toast('Stopped following as an AI topic'); }
      else { toast('Making an AI topic…'); const t = await createTopic(inv.query); t.name = inv.name; store.set('topics', S.topics); f.topicId = t.id; toast(`✨ “${inv.name}” is now an AI topic in the sidebar`); }
    } else if (what === 'feed') {
      if (f.feedId && S.feedById.get(f.feedId)) { unsubscribe(f.feedId); delete f.feedId; toast('Unsubscribed from the news search'); }
      else { toast(`Adding a news search for “${inv.query}”…`); const feed = await addFeed(inv.query, 'Investigations'); f.feedId = feed.id; toast(`📰 Following news about “${inv.query}” (folder Investigations)`); }
    } else if (what === 'x') {
      if (!f.x && !grokKey()) { toast('Watching X needs a Grok (xAI) API key: add it in ⚙ Settings.', 5000); return; }
      f.x = !f.x;
      toast(f.x ? '𝕏 Watching X: Grok checks for news when you open this (every 30 minutes at most)' : 'Stopped watching X');
    }
  } catch (e) {
    const existing = /already following this search/i.test(e.message) && S.feeds.find((x) => x.url === newsSearchUrl(inv.query));
    if (existing) f.feedId = existing.id; else toast(e.message, 5000);
  }
  delete inv._pool;
  saveInvs();
  renderSidebar();
  if (S.invOpen === inv.id) renderInv();
}

export function exportInv(inv) {
  const lines = [`# ${inv.name}`, '', `Investigation of “${inv.query}”, started ${fullTime(inv.created)}. Exported from Sala Reader ${fullTime(Date.now())}.`, ''];
  for (const m of inv.thread) {
    if (m.role === 'user') { lines.push(`## ${m.label || m.text}`, ''); continue; }
    lines.push(m.text, '');
    const arts = (m.articles || []).map((id) => S.byId.get(id) || S.starred[id]);
    const cited = [...new Set([...m.text.matchAll(/\[(\d+)\]/g)].map((x) => +x[1]))].sort((x, y) => x - y);
    const src = [...cited.map((n) => arts[n - 1] && `[${n}] ${arts[n - 1].t}: ${arts[n - 1].l}`).filter(Boolean), ...(m.links || []).map((l) => `- ${l.title || linkLabel(l.url)}: ${l.url}`)];
    if (src.length) lines.push('Sources:', ...src, '');
    if (m.by) lines.push(`_${m.by}, ${fullTime(m.at)}_`, '');
  }
  download(`${inv.name.replace(/[^\p{L}\p{N} _-]+/gu, '').trim().slice(0, 60) || 'investigation'}.md`, lines.join('\n'), 'text/markdown');
}

export function invAction(act, btn) {
  const inv = invById(S.invOpen);
  if (!inv) return false;
  switch (act) {
    case 'invclose': closeInvestigation(); return true;
    case 'invrename': { const n = prompt('Name this investigation', inv.name); if (n?.trim()) { inv.name = n.trim().slice(0, 80); saveInvs(); renderInv(); renderSidebar(); } return true; }
    case 'invfollow': toggleInvFollow(inv, btn.dataset.what); return true;
    case 'invupdates': askInv(inv, '', 'updates'); return true;
    case 'invprompt': { const [kind, label, q] = INV_PROMPTS.filter(([x]) => !x || invAssistant().live)[+btn.dataset.k]; askInv(inv, q, kind === 'youtube' ? 'youtube' : '', label); return true; }
    case 'invplay': {
      // Plays in the panel from YouTube's no-cookie player, only when you ask.
      const id = btn.dataset.yt;
      if (/^[\w-]{11}$/.test(id)) btn.outerHTML = `<div class="yt-frame"><iframe src="https://www.youtube-nocookie.com/embed/${id}?autoplay=1" title="YouTube video" allow="autoplay; encrypted-media; picture-in-picture; fullscreen" referrerpolicy="strict-origin-when-cross-origin" allowfullscreen></iframe></div>`;
      return true;
    }
    case 'invstop': inv.abort?.abort(); return true;
    case 'invexport': exportInv(inv); return true;
    case 'invdelete':
      if (confirm(`Delete the investigation “${inv.name}” and its notes? (Its AI topic and news feed, if any, stay.)`)) { S.invs = S.invs.filter((x) => x.id !== inv.id); saveInvs(); closeInvestigation(); }
      return true;
    default: return false;
  }
}

/** Sidebar rows: each investigation with the count of new articles since you last looked. */
export function invSidebarHTML(active, count) {
  if (!S.invs?.length) return '';
  // Unread new articles in each (since you last opened it); the ones with news come first,
  // the newest news on top, and ones you're caught up on drop below.
  const rows = S.invs.map((inv) => {
    const fresh = S.invOpen === inv.id ? [] : invNew(inv).filter((it) => !isRead(it.id));
    return { inv, n: fresh.length, latest: fresh.reduce((m, it) => Math.max(m, it.d), 0) };
  }).sort((a, b) => (b.n > 0) - (a.n > 0) || b.latest - a.latest || (b.inv.lastOpened || b.inv.created || 0) - (a.inv.lastOpened || a.inv.created || 0));
  const total = rows.reduce((t, r) => t + r.n, 0);
  const closed = folderClosed('__invs');
  return `<div class="folder inv-group${closed ? ' closed' : ''}">
    <div class="nav-section inv-section"><button class="twisty" data-folder="__invs" aria-expanded="${!closed}" aria-label="${closed ? 'Expand' : 'Collapse'} investigations"><svg viewBox="0 0 20 20" aria-hidden="true"><path d="M3 6h14l-7 9z" fill="currentColor"/></svg></button><button class="linkish group-name" data-folder-toggle="__invs">Investigations</button>${closed ? count(total) : ''}</div>
    <div class="folder-feeds">${rows.map(({ inv, n }) => `<a class="nav-item inv${S.invOpen === inv.id ? ' active' : ''}" data-hue="${hueOf('i' + inv.id)}" href="#" data-inv="${esc(inv.id)}"><span class="ico">🕵️</span><span class="name">${esc(inv.name)}</span>${inv.follow?.x ? '<span class="muted" title="Watching X">𝕏</span>' : ''}${count(n)}</a>`).join('')}</div></div>`;
}
