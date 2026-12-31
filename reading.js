// Reading helpers: reading time and paywall marks, translating an article in place,
// and the morning brief.

import { LANGS, detectLang, wordCount } from './smart.js';
import { applyHighlights, bump, forYou, stories } from './personal.js';
import { askAI } from './ai.js';
import {
  S, ago, ai, esc, fmtTime, formatAI, host, hourIn, isRead, needKey, store, streamAI, timeZone,
  toast
} from './app.js';

// ---------- reading time and paywalls ----------

export const readMinutes = (words) => Math.max(1, Math.round(words / 230));
/** Once an article is shown: its reading time from the text actually there. */
export function showReadTime(article, box) {
  const words = wordCount(box.innerHTML);
  const el = article.querySelector('.meta .rtime');
  if (el && words > 120) el.textContent = ` · ${readMinutes(words)} min read`;
}

// Sites that keep most articles for subscribers. Sites where 📄 Full article keeps
// finding no text are added on this device as you go.
export const PAYWALLED = ['nytimes.com', 'wsj.com', 'ft.com', 'economist.com', 'bloomberg.com', 'washingtonpost.com', 'theathletic.com', 'telegraph.co.uk', 'thetimes.co.uk', 'thetimes.com', 'newyorker.com', 'theatlantic.com', 'barrons.com', 'businessinsider.com', 'haaretz.com', 'nikkei.com', 'foreignaffairs.com', 'foreignpolicy.com', 'hbr.org', 'spectator.co.uk', 'newscientist.com', 'technologyreview.com', 'latimes.com', 'bostonglobe.com', 'wired.com', 'theinformation.com', 'seekingalpha.com', 'thelocal.com', 'lemonde.fr', 'lesechos.fr', 'faz.net', 'handelsblatt.com', 'nzz.ch', 'scmp.com', 'theaustralian.com.au', 'afr.com', 'globeandmail.com', 'stratfor.com', 'politico.eu'];
export function paywalled(it) {
  const h = host(it.l || '');
  if (!h) return false;
  return PAYWALLED.some((d) => h === d || h.endsWith('.' + d)) || (S.paywalls?.[h] || 0) >= 2;
}
export function notePaywall(url) {
  const h = host(url);
  if (!h) return;
  S.paywalls = store.get('paywalls', {});
  S.paywalls[h] = (S.paywalls[h] || 0) + 1;
  store.set('paywalls', S.paywalls);
}

// ---------- 🌐 translate ----------

/** The language to translate into: the one chosen in Settings, else this browser's, else English. */
export function translateTo() {
  const pick = S.settings.translateTo;
  if (pick && LANGS[pick]) return pick;
  const nav = (navigator.language || 'en').slice(0, 2).toLowerCase();
  return LANGS[nav] ? nav : 'en';
}
/** An article's language when it differs from the one you read in ('' otherwise). */
export function foreignLang(it) {
  const lang = detectLang(`${it.t} ${it.s || ''}`, S.feedById.get(it.f)?.lang || '');
  return lang && lang !== translateTo() ? lang : '';
}

export const originals = new WeakMap();
/** The blocks of text in an article (paragraphs, headings, list items…), innermost only. */
export function textBlocks(box) {
  const sel = 'p, h1, h2, h3, h4, h5, h6, li, blockquote, figcaption, dt, dd, td, th, pre';
  return [...box.querySelectorAll(sel)].filter((el) => !el.querySelector(sel) && el.textContent.trim());
}

/** Translates an article in place (title and text); pressing again shows the original. */
export async function translateArticle(article, btn) {
  const it = S.byId.get(article.dataset.id) || S.starred[article.dataset.id];
  const box = article.querySelector('[data-content]');
  const title = article.querySelector('.body h2 a');
  if (!it || !box) return;
  if (originals.has(box)) {
    const o = originals.get(box);
    box.innerHTML = o.html; if (title) title.innerHTML = o.title;
    originals.delete(box);
    applyHighlights(box, it.id);
    btn.textContent = '🌐 Translate';
    return;
  }
  const from = foreignLang(it) || detectLang(box.textContent.slice(0, 2000)) || '';
  const to = translateTo();
  if (!box.querySelector('p, li, h2, h3, blockquote')) box.innerHTML = box.innerHTML.trim() ? `<p>${box.innerHTML}</p>` : '';
  const blocks = textBlocks(box);
  const texts = [it.t, ...blocks.map((b) => b.textContent.replace(/\s+/g, ' ').trim())];
  btn.disabled = true;
  btn.textContent = '🌐 Translating…';
  try {
    const out = await translateTexts(texts, from, to, (msg) => { btn.textContent = msg; });
    if (!out) return;
    originals.set(box, { html: box.innerHTML, title: title?.innerHTML || '' });
    if (title) title.innerHTML = `${esc(out[0] || it.t)} <span class="ext">↗</span>`;
    blocks.forEach((b, k) => { b.textContent = out[k + 1] || b.textContent; b.dir = 'auto'; });
    box.insertAdjacentHTML('afterbegin', `<p class="translated-note">🌐 Translated from ${esc(LANGS[from] || 'the original')} into ${esc(LANGS[to] || to)}${S.translatedBy ? ` by ${esc(S.translatedBy)}` : ''}.</p>`);
    btn.textContent = '🌐 Original';
  } catch (e) {
    toast(e.message || "Couldn't translate this article.", 5000);
    btn.textContent = '🌐 Translate';
  } finally { btn.disabled = false; }
}

/**
 * Translates a list of texts. On the device when the browser can (Chrome and Edge's
 * built-in translator); otherwise with your AI assistant (only because you pressed Translate).
 */
export async function translateTexts(texts, from, to, progress) {
  if (from && 'Translator' in self) {
    try {
      const availability = await self.Translator.availability({ sourceLanguage: from, targetLanguage: to });
      if (availability !== 'unavailable') {
        // The language pack may need downloading first; if it doesn't get going, use the assistant.
        let fail;
        const guard = new Promise((_, reject) => { fail = reject; });
        let timer = setTimeout(() => fail(new Error('stalled')), 15000);
        const bump = () => { clearTimeout(timer); timer = setTimeout(() => fail(new Error('stalled')), 15000); };
        const tr = await Promise.race([
          self.Translator.create({
            sourceLanguage: from, targetLanguage: to,
            monitor(m) { m.addEventListener('downloadprogress', (e) => { bump(); progress(`🌐 Getting the ${LANGS[from] || from} translator… ${Math.round(e.loaded * 100)}%`); }); },
          }),
          guard,
        ]).finally(() => clearTimeout(timer));
        const out = [];
        for (const t of texts) out.push(t.length > 1 ? await tr.translate(t) : t);
        tr.destroy?.();
        S.translatedBy = 'this browser, on this device';
        return out;
      }
    } catch { /* fall back to the assistant */ }
  }
  if (needKey()) return null;
  const { p, key, model } = ai();
  // Numbered blocks, so the answer maps back onto the article. Long articles: the first ~16,000 characters.
  let budget = 16000;
  const keep = [];
  for (const t of texts) { if (budget <= 0) break; keep.push(t); budget -= t.length; }
  const res = await askAI({
    providerId: p.id, apiKey: key, model,
    system: `You translate news articles into ${LANGS[to] || to}. Translate each numbered block faithfully and naturally. Reply with the same [[n]] markers, one block after each, and nothing else.`,
    prompt: keep.map((t, k) => `[[${k + 1}]] ${t}`).join('\n\n'),
  });
  const out = [...texts];
  for (const m of res.text.matchAll(/\[\[(\d+)\]\]\s*([\s\S]*?)(?=\s*\[\[\d+\]\]|\s*$)/g)) { const k = +m[1] - 1; if (k >= 0 && k < out.length && m[2].trim()) out[k] = m[2].trim(); }
  S.translatedBy = p.name;
  if (keep.length < texts.length) toast('Only the first part of this long article was translated.', 4000);
  return out;
}

// ---------- ☀️ morning brief ----------

export const todayKey = () => fmtTime(Date.now(), { year: 'numeric', month: '2-digit', day: '2-digit' });
/** What the brief is about: the night's developing stories, then your top picks, unread and recent. */
export function morningPool() {
  // Overnight first; on a quiet night, the last two days; failing that, your latest unread.
  for (const hours of [18, 48, 24 * 30]) {
    const since = Date.now() - hours * 3600e3;
    const pool = [];
    const seen = new Set();
    const add = (it) => { if (it && !seen.has(it.id) && !isRead(it.id)) { seen.add(it.id); pool.push(it); } };
    for (const st of (stories() || []).filter((x) => x.last > since).slice(0, 6)) add(st.lead);
    for (const it of (forYou() || []).filter((x) => x.d > since).slice(0, 10)) add(it);
    for (const it of S.uniq) { if (it.d < since || pool.length >= 16) break; add(it); }
    if (pool.length >= 6 || hours > 48) return pool;
  }
  return [];
}

export function morningHTML() {
  const saved = store.get('morningBrief', null);
  const day = todayKey();
  if (store.get('morningClosed', '') === day) return '';
  const hasKey = !!ai().key;
  const morning = hourIn() < 12;
  const head = `<h2 class="home-h">${morning ? '☀️ Your morning brief' : '📰 Your brief for today'}</h2>`;
  const auto = `<label class="check inline-check"><input type="checkbox" data-act="automorning"${S.settings.autoBrief ? ' checked' : ''}> Every morning, automatically</label>`;
  const close = '<button type="button" class="icon-btn brief-close" data-act="closemorning" aria-label="Hide today\'s brief" title="Hide for today">✕</button>';
  if (saved?.day === day && saved.text) {
    return `<div class="morning">${close}${head}<div class="morning-body">${formatAI(saved.text, saved.ids.map((id) => S.byId.get(id)))}<p class="via">✨ ${esc(saved.by || '')} · written ${esc(fmtTime(saved.at, { hour: '2-digit', minute: '2-digit' }))} · <button class="linkish" data-act="morningbrief">↻ Update</button> · ${auto}</p></div></div>`;
  }
  if (!hasKey) return '';
  return `<div class="morning">${close}${head}<div class="morning-body"><p>What happened overnight in your feeds, and the stories picked for you, in a few lines.</p><p><button data-act="morningbrief" class="ai">✨ Write my brief</button> ${auto}</p></div></div>`;
}

/** Writes today's brief (on request, or once a day when Every morning is on). */
export async function morningBrief(asked) {
  if (S.morningBusy) return;
  const day = todayKey();
  if (!asked) {
    // Automatic: once a day, with a key, when you open Home.
    if (!S.settings.autoBrief || !ai().key || store.get('morningBrief', null)?.day === day || store.get('morningClosed', '') === day || S.morningTried === day) return;
    S.morningTried = day;
  } else if (needKey()) return;
  const pool = morningPool();
  const box = document.querySelector('.morning .morning-body');
  if (!box) return;
  if (!pool.length) { box.innerHTML = '<p>Nothing new overnight. ☕</p>'; return; }
  S.morningBusy = true;
  const listing = pool.map((it, k) => `[${k + 1}] ${it.t} (${S.feedById.get(it.f)?.title || ''}, ${ago(it.d)} ago): ${(it.s || '').slice(0, 220)}`).join('\n');
  const tz = timeZone() || Intl.DateTimeFormat().resolvedOptions().timeZone;
  try {
    const res = await streamAI(box, {
      pool,
      working: 'Reading what came in overnight…',
      system: 'You write a short morning brief for someone opening their news reader. Start with one sentence on the overall picture. Then "Overnight:" with 2-4 bullets ("- ") on the biggest developing stories, then "For you:" with 2-3 bullets on the picks worth their time and why. Cite stories by number in square brackets like [3]. Plain text, under 220 words.',
      prompt: `It's ${fmtTime(Date.now(), { weekday: 'long', hour: '2-digit', minute: '2-digit' })} (${tz}).\nStories (the first ones are developing across several sources):\n${listing}`,
    });
    if (res?.text) store.set('morningBrief', { day, at: Date.now(), text: res.text, ids: pool.map((it) => it.id), by: `${res.provider} · ${res.model}` });
  } finally {
    S.morningBusy = false;
  }
}
