// Loaded before every case (node -r): pages run on a clock that starts at the moment the
// test data was made (2 Nov 2026) and then flows normally, so the fixed dates in the test
// feeds never age out of the reader's 60-day window as real time goes by.
const pw = require('playwright');
const NOW = Date.parse(process.env.SALA_TEST_NOW || '2026-11-02T08:00:00Z');
const fix = async (ctx) => { await ctx.clock.install({ time: NOW }); await ctx.clock.resume(); return ctx; };
const launch = pw.chromium.launch.bind(pw.chromium);
pw.chromium.launch = async (...args) => {
  const b = await launch(...args);
  const newContext = b.newContext.bind(b);
  b.newContext = async (...a) => fix(await newContext(...a));
  const newPage = b.newPage.bind(b);
  b.newPage = async (...a) => { const p = await newPage(...a); await fix(p.context()); return p; };
  return b;
};
const persistent = pw.chromium.launchPersistentContext.bind(pw.chromium);
pw.chromium.launchPersistentContext = async (...args) => fix(await persistent(...args));
