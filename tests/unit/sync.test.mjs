// Sync between computers (sync.js): the merge rules, without the page.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mergeSync, deviceName, syncSummary, SYNC_FILE, syncFileName } from '../../sync.js';

const sub = (url, extra = {}) => ({ id: url.slice(-3), url, title: url, folder: '', ...extra });

test('first sync: everything from the other computer is added, nothing removed', () => {
  const local = { subs: [sub('https://a.example/feed')], read: { x: 1 }, starred: {}, topics: [], mutes: [], highlights: {} };
  const remote = { subs: [sub('https://b.example/feed', { own: true })], read: { y: 2 }, starred: { s1: { id: 's1', t: 'Star' } }, topics: [{ id: 7, name: 'AI' }], mutes: [], highlights: {} };
  const m = mergeSync(local, remote);
  assert.deepEqual(m.data.subs.map((s) => s.url).sort(), ['https://a.example/feed', 'https://b.example/feed']);
  assert.deepEqual(m.data.read, { x: 1, y: 2 });
  assert.ok(m.data.starred.s1);
  assert.equal(m.data.topics.length, 1);
  assert.equal(syncSummary(m), '1 feed added, 1 read, 1 starred, AI topics');
  // Only what both have counts as agreed.
  assert.deepEqual(m.base.subs, ['https://b.example/feed']);
});

test('deletions travel both ways once both computers have synced', () => {
  const A = 'https://a.example/feed', B = 'https://b.example/feed';
  const base = { subs: [A, B], starred: ['s1'], topics: [], mutes: [], highlights: [] };
  // You unsubscribed from B here; the other computer unstarred s1 and still has B.
  const local = { subs: [sub(A)], read: {}, starred: { s1: { id: 's1' } }, topics: [], mutes: [], highlights: {} };
  const remote = { subs: [sub(A), sub(B)], read: {}, starred: {}, topics: [], mutes: [], highlights: {} };
  const m = mergeSync(local, remote, base);
  assert.deepEqual(m.data.subs.map((s) => s.url), [A]); // B stays removed
  assert.deepEqual(m.data.starred, {}); // s1 unstarred here too
  assert.equal(syncSummary(m), '1 unstarred');
});

test('something new here is kept even though the other computer lacks it', () => {
  const A = 'https://a.example/feed', N = 'https://new.example/feed';
  const base = { subs: [A] };
  const local = { subs: [sub(A), sub(N)], read: {}, starred: {}, topics: [], mutes: [], highlights: {} };
  const remote = { subs: [sub(A)], read: {}, starred: {}, topics: [], mutes: [], highlights: {} };
  const m = mergeSync(local, remote, base);
  assert.deepEqual(m.data.subs.map((s) => s.url), [A, N]);
  assert.equal(syncSummary(m), '');
});

test('highlights of the same article are combined', () => {
  const local = { highlights: { i1: { t: 'T', list: [{ x: 'one', n: 0 }] } } };
  const remote = { highlights: { i1: { t: 'T', list: [{ x: 'one', n: 0 }, { x: 'two', n: 0, note: 'hi' }] } } };
  const m = mergeSync(local, remote, { highlights: ['i1'] });
  assert.deepEqual(m.data.highlights.i1.list.map((h) => h.x), ['one', 'two']);
});

test('bad or missing parts of a sync file are ignored', () => {
  const local = { subs: [sub('https://a.example/feed')], read: { x: 1 }, starred: {}, topics: [], mutes: [], highlights: {} };
  const m = mergeSync(local, { subs: 'nope', read: { y: 'not a time' }, starred: null });
  assert.equal(m.data.subs.length, 1);
  assert.deepEqual(m.data.read, { x: 1 });
});

test('device names and file names', () => {
  assert.equal(deviceName('Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0 Safari/537.36'), 'Mac · Chrome');
  assert.equal(deviceName('Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0 Safari/537.36 Edg/140.0'), 'Windows · Edge');
  assert.equal(SYNC_FILE.exec(syncFileName('abc123def456'))[1], 'abc123def456');
  assert.equal(SYNC_FILE.exec('salareader-backup.json'), null);
});
