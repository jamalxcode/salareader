// Dates and times: 24-hour by default; the time zone and clock chosen in Settings apply everywhere.
const { chromium } = require('playwright');
const T = process.argv[2];
(async () => {
  const b = await chromium.launch(); const errs = [];
  // A device in London, to see the Kuwait setting take effect.
  const ctx = await b.newContext({ viewport: { width: 1300, height: 900 }, timezoneId: 'Europe/London', locale: 'en-US' });
  await ctx.route('**/*', (r) => { const u = r.request().url(); if (u.includes('dompurify')) return r.fulfill({ path: T + '/pw/node_modules/dompurify/dist/purify.min.js', contentType: 'text/javascript', headers: { 'access-control-allow-origin': '*' } }); return u.startsWith('http://localhost') ? r.continue() : r.abort(); });
  const p = await ctx.newPage(); p.on('pageerror', (e) => errs.push(e.message));
  await p.goto('http://localhost:8770/?debug#/all'); await p.waitForSelector('article.entry');
  const meta = async () => { await p.click('article.entry .line'); await p.waitForSelector('.body .meta'); const t = await p.$eval('.body .meta', (e) => e.textContent.split(' · ').pop()); await p.click('article.entry .line'); return t; };
  const d = await p.evaluate(() => window.__salareader.list[0].d);
  console.log('item time UTC:', new Date(d).toISOString());
  console.log('device zone, 24-hour:', await meta());
  await p.click('#settingsBtn'); await p.selectOption('#tzSel', 'Asia/Kuwait'); await p.keyboard.press('Escape'); await p.waitForTimeout(300);
  console.log('Kuwait, 24-hour:', await meta());
  console.log('tooltip:', await p.$eval('article.entry time', (e) => e.title));
  await p.click('#settingsBtn'); await p.selectOption('#clockSel', '12'); await p.keyboard.press('Escape'); await p.waitForTimeout(300);
  console.log('Kuwait, 12-hour:', await meta());
  console.log('options include:', await p.$$eval('#tzSel option', (o) => o.slice(0, 3).map((x) => x.textContent)));
  console.log('errors', errs); await b.close();
})();
