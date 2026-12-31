// A first visit to a big catalog: only the last two days start unread, a calm Home
// with one main action and an interest picker, the sidebar's own feeds first,
// readable Hacker News link posts, a shorter article toolbar, full text by day.
const { chromium } = require('playwright');
const T = process.argv[2];
(async () => {
  const NOW = Date.parse('2026-11-02T08:00:00Z');
  const H = 36e5;
  const feeds = [
    { id: 'hn000001', url: 'https://hnrss.org/frontpage', title: 'Hacker News', folder: 'Tech', site: 'https://news.ycombinator.com/' },
    { id: 'busy0001', url: 'https://busy.example/feed', title: 'Busy Wire', folder: 'News', site: 'https://busy.example/' },
    { id: 'calm0001', url: 'https://calm.example/feed', title: 'Calm Weekly', folder: 'News', site: 'https://calm.example/' },
  ].map((f) => ({ ...f, ok: NOW, error: '', count: 1 }));
  const items = [{ id: 'hnpost00001', f: 'hn000001', t: 'Show HN: A tiny database', l: 'https://tinydb.example/post', d: NOW - H, s: 'Article URL: https://tinydb.example/post Comments URL: https://news.ycombinator.com/item?id=1 Points: 5 # Comments: 2', a: 'someone' }];
  // 40 articles in the last two days (the busy feed has most, all with pictures), 230 older ones.
  for (let i = 0; i < 40; i++) items.push({ id: `new${i}`, f: i % 8 === 0 ? 'calm0001' : 'busy0001', t: `Fresh story ${i}`, l: `https://busy.example/${i}`, d: NOW - 2 * H - i * H, s: 'Something happened.', i: `http://localhost:8770/icon-192.png?${i}` });
  for (let i = 0; i < 230; i++) items.push({ id: `old${i}`, f: 'busy0001', t: `Old story ${i}`, l: `https://busy.example/o${i}`, d: NOW - 3 * 864e5 - i * H, s: 'Older news.' });
  const day = new Date(NOW - H).toISOString().slice(0, 10);
  const index = { updated: NOW, feeds, items, content: { [day]: 'aaaa1111' } };
  const dayFile = { hnpost00001: '<p>Article URL: <a href="https://tinydb.example/post">https://tinydb.example/post</a></p><p>Comments URL: <a href="https://news.ycombinator.com/item?id=1">https://news.ycombinator.com/item?id=1</a></p><p>Points: 5</p><p># Comments: 2</p>' };
  const directory = { categories: [
    { name: 'Tech', feeds: [{ title: 'Fake RSS', url: 'http://localhost:8766/cors/rss.xml', tags: 'tech' }, { title: 'Fake Atom', url: 'http://localhost:8766/cors/atom.xml', tags: 'tech' }] },
    { name: 'Science', feeds: [{ title: 'Quanta', url: 'http://localhost:8766/cors/quanta.xml', tags: 'science' }] },
  ] };
  const b = await chromium.launch(); const errs = []; const asked = [];
  const ctx = await b.newContext({ viewport: { width: 1280, height: 900 } });
  await ctx.route('**/*', async (r) => {
    const u = r.request().url();
    const path = u.startsWith('http://localhost:8770') ? new URL(u).pathname : '';
    if (path.startsWith('/data/')) asked.push(path + (new URL(u).search));
    if (u.includes('dompurify')) return r.fulfill({ path: T + '/pw/node_modules/dompurify/dist/purify.min.js', contentType: 'text/javascript', headers: { 'access-control-allow-origin': '*' } });
    if (path === '/data/index.json') return r.fulfill({ contentType: 'application/json', body: JSON.stringify(index) });
    if (path === `/data/days/${day}.json`) return r.fulfill({ contentType: 'application/json', body: JSON.stringify(dayFile) });
    if (path.startsWith('/data/vectors')) return r.fulfill({ status: 404, body: '' });
    if (path === '/directory.json') return r.fulfill({ contentType: 'application/json', body: JSON.stringify(directory) });
    if (u.startsWith('https://salareader-relay')) {
      const q = new URL(u).searchParams;
      if (q.get('mode') === 'article') return r.fulfill({ status: 200, headers: { 'access-control-allow-origin': 'http://localhost:8770', 'access-control-expose-headers': 'X-Relay-Kind', 'x-relay-kind': 'article' }, contentType: 'application/json', body: JSON.stringify({ title: 'A tiny database', blocks: [{ t: 'p', x: 'Whole story of the tiny database.' }] }) });
    }
    if (u.startsWith('http://localhost')) return r.continue();
    return r.abort();
  });
  const p = await ctx.newPage(); p.on('pageerror', (e) => errs.push(e.message)); p.on('dialog', (d) => d.accept());
  await p.goto('http://localhost:8770/?debug'); await p.waitForSelector('.hero'); await p.waitForSelector('.welcome', { timeout: 5000 });

  console.log('hero:', await p.$eval('.hero p', (e) => e.textContent.replace(/\s+/g, ' ').trim()));
  console.log('main buttons:', await p.$$eval('.hero-actions > *', (l) => l.map((x) => x.textContent.trim()).join(' | ')), '| more:', await p.$eval('.hero-more', (e) => e.textContent.trim()));
  console.log('device card:', !!(await p.$('.device-note')), '| your week:', !!(await p.$('.recap-line')), '| picker:', await p.$$eval('.welcome [data-welcome]', (l) => l.map((x) => x.textContent).join(',')));
  const picks = await p.$$eval('.cards .card-src', (l) => l.map((x) => x.textContent.split(' · ')[0]));
  console.log('fresh picks:', picks.length, '| first two from different feeds:', picks[0] !== picks[1]);
  const side = await p.$eval('#sidebar', (n) => { const t = n.textContent; return [t.indexOf('Subscriptions'), t.indexOf('AI topics'), t.indexOf('Smart folders')]; });
  console.log('sidebar order ok:', side[0] < side[1] && side[1] < side[2], '| smart groups closed:', await p.$$eval('.smart-group', (g) => g.length > 0 && g.every((x) => x.classList.contains('closed'))));

  // Pick an interest and add its feeds.
  await p.click('[data-welcome="Tech"]');
  console.log('add button:', await p.$eval('[data-act="welcomeadd"]', (e) => `${e.textContent} enabled=${!e.disabled}`));
  await p.click('[data-act="welcomeadd"]');
  await p.waitForFunction(() => /Added|Couldn't/.test(document.querySelector('#toast').textContent), null, { timeout: 30000 });
  console.log('toast:', await p.$eval('#toast', (e) => e.textContent));
  console.log('own feeds:', await p.evaluate(() => window.__salareader.subs.filter((s) => s.own).map((s) => `${s.title} in ${s.folder}`).sort().join(', ')));
  await p.waitForTimeout(300);
  console.log('after: picker', !!(await p.$('.welcome')), '| device card', !!(await p.$('.device-note')));

  // A Hacker News link post.
  await p.goto('http://localhost:8770/?debug#/feed/hn000001'); await p.waitForSelector('article.entry');
  console.log('snippet:', await p.$eval('article.entry .snip', (e) => e.textContent));
  await p.click('article.entry .line'); await p.waitForSelector('.link-post');
  console.log('link post:', await p.$eval('.link-post', (e) => e.textContent.replace(/\s+/g, ' ').trim()));
  await p.waitForFunction(() => /Whole story/.test(document.querySelector('[data-content]').textContent), null, { timeout: 10000 });
  console.log('then the article:', await p.$eval('[data-content]', (e) => /Whole story/.test(e.textContent) && !!e.querySelector('.link-post.compact')));
  console.log('toolbar:', await p.$$eval('.body .actions > button, .body .actions > a, .body .actions > details > summary', (l) => l.map((x) => x.textContent.trim()).join(' | ')));
  console.log('keep unread in More:', !!(await p.$('.more-menu [data-act="unread"]')));
  console.log('badge pop-up after the first article:', await p.isVisible('#badgeToast'));
  console.log('full text asked:', asked.filter((a) => a.startsWith('/data/days/') || a.includes('content.json')).join(','));
  console.log('errors', errs);
  await b.close();
})();
