// Sync between computers through the backup folder: two browser profiles stand in
// for two computers; the file one writes is copied into the other's folder, as
// Dropbox or iCloud would.
const { chromium } = require('playwright');
const T = process.argv[2];
(async () => {
  const errs = [];
  const open = async (name) => {
    const ctx = await chromium.launchPersistentContext(`${T}/profile-${name}-${Date.now()}`, { viewport: { width: 1280, height: 860 } });
    await ctx.route('**/*', (r) => { const u = r.request().url(); if (u.includes('dompurify')) return r.fulfill({ path: T + '/pw/node_modules/dompurify/dist/purify.min.js', contentType: 'text/javascript', headers: { 'access-control-allow-origin': '*' } }); return u.startsWith('http://localhost') ? r.continue() : r.abort(); });
    await ctx.addInitScript(() => { window.showDirectoryPicker = async () => (await navigator.storage.getDirectory()).getDirectoryHandle('Dropbox', { create: true }); });
    const p = ctx.pages()[0] || await ctx.newPage();
    p.on('pageerror', (e) => errs.push(`${name}: ${e.message}`));
    p.on('dialog', (d) => d.accept());
    await p.goto('http://localhost:8770/?debug#/all'); await p.waitForSelector('article.entry');
    return { ctx, p };
  };
  const folder = (p) => p.evaluate(async () => { const d = await (await navigator.storage.getDirectory()).getDirectoryHandle('Dropbox', { create: true }); const out = {}; for await (const [n, h] of d.entries()) if (n.startsWith('salareader-sync-')) out[n] = await (await h.getFile()).text(); return out; });
  const put = (p, files) => p.evaluate(async (files) => { const d = await (await navigator.storage.getDirectory()).getDirectoryHandle('Dropbox', { create: true }); for (const [n, t] of Object.entries(files)) { const f = await d.getFileHandle(n, { create: true }); const w = await f.createWritable(); await w.write(t); await w.close(); } }, files);
  const choose = async (p) => { await p.click('#settingsBtn'); await p.waitForTimeout(200); await p.click('#abChoose'); await p.waitForTimeout(2000); };

  // Computer A: star two articles, unsubscribe from one feed, back up to the folder.
  const A = await open('A');
  await A.p.click('#list .entry:nth-child(1) .star'); await A.p.click('#list .entry:nth-child(2) .star');
  const stars = await A.p.evaluate(() => Object.keys(window.__salareader.starred));
  const gone = await A.p.evaluate(() => window.__salareader.subs[0].url);
  await A.p.evaluate(() => { const S = window.__salareader; S.subs = S.subs.slice(1); });
  await choose(A.p);
  console.log('A sync on:', await A.p.isChecked('#abSync'), '|', await A.p.$eval('#abSyncStatus', (e) => e.textContent.replace(/“.*”/, '“…”')));
  const fromA = await folder(A.p);
  console.log('A wrote:', Object.keys(fromA).length, 'sync file');

  // Computer B: its folder gets A's file; choosing the folder syncs.
  const B = await open('B');
  const subsB = await B.p.evaluate(() => window.__salareader.subs.length);
  await put(B.p, fromA);
  await choose(B.p);
  console.log('B toast:', await B.p.$eval('#toast', (e) => e.textContent.replace(/From .*?:/, 'From A:')));
  console.log('B starred:', await B.p.evaluate((ids) => ids.every((id) => window.__salareader.starred[id]), stars), '| B subs', await B.p.evaluate(() => window.__salareader.subs.length), 'of', subsB, '(first sync adds, never removes)');
  console.log('B status:', await B.p.$eval('#abSyncStatus', (e) => /synced/.test(e.textContent)));

  // A unstars one; B learns it on its next sync (Back up now), and keeps the other.
  await A.p.keyboard.press('Escape');
  await A.p.evaluate((id) => { const S = window.__salareader; delete S.starred[id]; }, stars[0]);
  await A.p.click('#settingsBtn'); await A.p.waitForTimeout(200); await A.p.click('#abNow'); await A.p.waitForTimeout(1500);
  await put(B.p, await folder(A.p));
  await B.p.click('#abNow'); await B.p.waitForTimeout(2000);
  console.log('after A unstarred:', await B.p.evaluate((ids) => ids.map((id) => !!window.__salareader.starred[id]).join(','), stars));
  // B's own file is there for A.
  console.log('B wrote its own file:', Object.keys(await folder(B.p)).length === 2);
  // Turning sync off stops it.
  await B.p.uncheck('#abSync'); await B.p.waitForTimeout(200);
  console.log('sync off:', !(await B.p.isChecked('#abSync')), '| unsubscribed feed on A still on B:', await B.p.evaluate((u) => window.__salareader.subs.some((s) => s.url === u), gone));
  console.log('errors', errs);
  await A.ctx.close(); await B.ctx.close();
})();
