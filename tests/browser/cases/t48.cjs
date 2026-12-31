// Translate (browser translator, or the AI assistant), reading time and paywall marks,
// the ⋯ More menu, and the morning brief on Home.
const { chromium } = require('playwright');
const T = process.argv[2];
const sse = (texts) => texts.map((t) => `data: ${JSON.stringify({ id: 'c1', object: 'chat.completion.chunk', created: 1, model: 'deepseek-v4-flash', choices: [{ index: 0, delta: { content: t }, finish_reason: null }] })}\n\n`).join('') + 'data: [DONE]\n\n';
(async () => {
  const b = await chromium.launch(); const errs = []; const asked = [];
  for (const browserTranslator of [false, true]) {
    const ctx = await b.newContext({ viewport: { width: 1300, height: 900 } });
    // Without: no built-in translator (the assistant translates). With: a stand-in for Chrome's.
    if (!browserTranslator) await ctx.addInitScript(() => { delete window.Translator; });
    if (browserTranslator) await ctx.addInitScript(() => {
      window.Translator = { availability: async () => 'available', create: async ({ targetLanguage }) => ({ translate: async (t) => `(${targetLanguage}) ${t}`, destroy() {} }) };
    });
    await ctx.route('**/*', async (r) => {
      const u = r.request().url();
      if (u.includes('dompurify')) return r.fulfill({ path: T + '/pw/node_modules/dompurify/dist/purify.min.js', contentType: 'text/javascript', headers: { 'access-control-allow-origin': '*' } });
      if (u.includes('transformers')) return r.fulfill({ path: T + '/pw/fake-tf.js', contentType: 'text/javascript', headers: { 'access-control-allow-origin': '*' } });
      if (u.includes('openai@')) return r.fulfill({ path: T + '/pw/openai.mjs', contentType: 'text/javascript', headers: { 'access-control-allow-origin': '*' } });
      if (u.startsWith('https://api.deepseek.com')) {
        if (r.request().method() === 'OPTIONS') return r.fulfill({ status: 204, headers: { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'access-control-allow-methods': 'POST' } });
        const body = JSON.parse(r.request().postData() || '{}');
        const prompt = body.messages?.map((m) => m.content).join('\n') || '';
        asked.push(/\[\[1\]\]/.test(prompt) ? 'translate' : 'brief');
        const reply = /\[\[1\]\]/.test(prompt)
          ? [...prompt.matchAll(/\[\[(\d+)\]\]/g)].map((m) => `[[${m[1]}]] English text ${m[1]}\n`)
          : ['A busy night. ', '\nOvernight:\n- The big story [1]\n', 'For you:\n- A pick [2]\n'];
        return r.fulfill({ status: 200, headers: { 'access-control-allow-origin': '*', 'content-type': 'text/event-stream' }, body: sse(reply) });
      }
      return u.startsWith('http://localhost') ? r.continue() : r.abort();
    });
    const p = await ctx.newPage(); p.on('pageerror', (e) => errs.push(e.message)); p.on('console', (m) => { if (m.type() === 'error' && !/Failed to load/.test(m.text())) console.log('CONSOLE', m.text().slice(0, 300)); });
    await p.goto('http://localhost:8770/?debug#/home'); await p.waitForSelector('.hero');
    if (!browserTranslator) {
      console.log('no key: no morning card:', !(await p.isVisible('.morning')));
      await p.click('#settingsBtn'); await p.selectOption('#providerSel', 'deepseek'); await p.fill('#keyInput', 'sk-test'); await p.press('#keyInput', 'Tab');
      console.log('translate into (default):', await p.$eval('#translateSel', (s) => s.options[s.selectedIndex].textContent));
      await p.keyboard.press('Escape'); await p.evaluate(() => { location.hash = '#/all'; }); await p.waitForTimeout(200); await p.evaluate(() => { location.hash = '#/home'; });
      await p.waitForSelector('.morning');
      console.log('morning card:', await p.$eval('.morning', (e) => e.textContent.replace(/\s+/g, ' ').trim().slice(0, 80)));
      await p.click('.morning [data-act="morningbrief"]'); await p.waitForSelector('.morning .via', { timeout: 15000 });
      console.log('brief:', await p.$eval('.morning-body', (e) => e.textContent.replace(/\s+/g, ' ').trim().slice(0, 90)), '| cites:', await p.$$eval('.morning .cite', (c) => c.length));
      await p.waitForTimeout(2000); await p.reload(); await p.waitForSelector('.morning .via');
      console.log('kept for the day (no new request):', asked.filter((x) => x === 'brief').length === 1);
      await p.click('.morning [data-act="closemorning"]'); await p.waitForTimeout(200);
      console.log('hidden for today:', !(await p.isVisible('.morning')));
    }
    // An Arabic article: 🌐 Translate.
    await p.evaluate(() => {
      const S = window.__salareader; const it = S.items.find((i) => /quanta/i.test(S.feedById.get(i.f)?.title || ''));
      it.t = 'الرئيس يلتقي وزير الخارجية لبحث العلاقات'; it.s = 'التقى الرئيس اليوم بوزير الخارجية في القصر وبحثا العلاقات الثنائية.';
      S.version++; location.hash = '#/feed/' + it.f;
    });
    await p.waitForSelector('article.entry');
    await p.click('article.entry .line'); await p.waitForSelector('.body .actions');
    const buttons = await p.$$eval('.body .actions > button, .body .actions > a', (l) => l.map((x) => x.textContent.trim()));
    if (!browserTranslator) console.log('visible actions:', buttons, '| in ⋯ More:', await p.$$eval('.body .more-menu .menu-list button', (l) => l.map((x) => x.textContent.trim())));
    const before = await p.$eval('.body h2 a', (e) => e.textContent.trim());
    await p.click('.body [data-act="translate"]'); await p.waitForSelector('.translated-note', { timeout: 15000 });
    console.log(browserTranslator ? 'browser translator:' : 'assistant translation:', await p.$eval('.body h2 a', (e) => e.textContent.trim().slice(0, 50)), '|', await p.$eval('.translated-note', (e) => e.textContent));
    await p.click('.body [data-act="translate"]'); await p.waitForTimeout(200);
    console.log('original back:', (await p.$eval('.body h2 a', (e) => e.textContent.trim())) === before);
    if (!browserTranslator) {
      // English articles: no Translate button; reading time and a paywall mark.
      await p.evaluate(() => { const S = window.__salareader; const it = S.items.find((i) => /verge/i.test(S.feedById.get(i.f)?.title || '')); it.l = 'https://www.nytimes.com/2026/11/01/a.html'; it.w = 1150; location.hash = '#/feed/' + it.f; });
      await p.waitForSelector('article.entry .pw');
      console.log('list marks:', await p.$eval('article.entry .pw', (e) => e.title), '|', await p.$eval('article.entry .rt', (e) => e.textContent));
      await p.click('article.entry .line'); await p.waitForSelector('.body .meta');
      console.log('meta:', await p.$eval('.body .meta', (e) => e.textContent.replace(/\s+/g, ' ').split(' · ').slice(-2).join(' · ')), '| translate shown:', await p.isVisible('.body [data-act="translate"]'));
      await p.click('.body .more-menu summary'); console.log('more menu opens:', await p.isVisible('.body [data-act="digdeeper"]'));
    }
    await ctx.close();
  }
  console.log('AI requests:', asked);
  console.log('errors', errs); await b.close();
})();
