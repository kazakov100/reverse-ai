// node --test tests/*.test.mjs   (no dependencies; the database is a fake `sql` that records each query)
import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import * as daily from '../api/v1/daily.mjs';
import * as remove from '../api/v1/daily/delete.mjs';
import { setSql } from '../api/_db.mjs';
import { clock } from '../api/_shared.mjs';

const NOW = Date.parse('2026-12-08T12:00:00Z');   // UTC today is 2026-12-08
const ID = '3f0c8a2e-7b1d-4c5e-9a6f-0123456789ab';
const good = () => ({
  v: 1, id: ID, day: '2026-12-07', platform: 'mac', app: '0.2.0', os: '15', langs: ['en', 'he'],
  settings: { auto: true, smart: true }, arms: { 'price-1': 'm2', 'pause-1': 'a' },
  counts: { lines: 120, auto: 30, bubble: 5, shown: 12, declined: 4, undone: 1, reports: 0 }, state: 'trial',
});
let queries, answer;

beforeEach(() => {
  daily.resetLimits(); remove.resetLimits();
  clock.now = () => NOW;
  process.env.DATABASE_URL = 'postgres://fake';
  queries = []; answer = () => [{ usage_id: ID }];
  setSql(async (strings, ...values) => {
    const query = { text: strings.reduce((a, s, i) => `${a}$${i}${s}`).replace(/\s+/g, ' ').trim(), values };
    queries.push(query);
    return answer(query);
  });
});

const post = (handler, path) => (body, ip = '1.2.3.4', headers = {}) => handler(new Request(`https://reverseai.vercel.app${path}`, {
  method: 'POST',
  headers: { 'content-type': 'application/json', 'x-forwarded-for': ip, 'user-agent': 'Harfio', ...headers },
  body: typeof body === 'string' ? body : JSON.stringify(body),
}));
const send = post(daily.POST, '/api/v1/daily');
const sendDelete = post(remove.POST, '/api/v1/daily/delete');
const json = async res => JSON.parse(await res.text());

test('a valid day: 201, one insert of the checked fields, nothing about the sender', async () => {
  const res = await send(good());
  assert.equal(res.status, 201);
  assert.deepEqual(await json(res), { ok: true });
  assert.equal(res.headers.get('cache-control'), 'no-store');
  assert.equal(res.headers.get('set-cookie'), null);
  assert.equal(queries.length, 1);
  const [{ text, values }] = queries;
  assert.match(text, /^insert into daily \(usage_id, day, platform, app, os, langs, settings, arms, counts, state\)/);
  assert.match(text, /on conflict \(usage_id, day\) do nothing returning usage_id$/);
  assert.deepEqual(values, [
    ID, '2026-12-07', 'mac', '0.2.0', '15', '{en,he}', '{"auto":true,"smart":true}', '{"price-1":"m2","pause-1":"a"}',
    '{"lines":120,"auto":30,"bubble":5,"shown":12,"declined":4,"undone":1,"reports":0}', 'trial',
  ]);
  assert.ok(!values.some(v => String(v).includes('1.2.3.4') || String(v).includes('Harfio')));
});

test('the row already existed: 409', async () => {
  answer = () => [];
  const res = await send(good());
  assert.equal(res.status, 409);
  assert.equal(res.headers.get('cache-control'), 'no-store');
});

test('an upper-case usage ID is stored in lower case', async () => {
  assert.equal((await send({ ...good(), id: ID.toUpperCase() })).status, 201);
  assert.equal(queries[0].values[0], ID);
});

test('the day may be UTC today or up to 4 days before', async () => {
  for (const day of ['2026-12-08', '2026-12-04']) assert.equal((await send({ ...good(), day })).status, 201, day);
  for (const day of ['2026-12-09', '2026-12-03']) assert.equal((await send({ ...good(), day })).status, 400, day);
});

test('the edges of every range are accepted', async () => {
  const counts = { lines: 100000, auto: 0, bubble: 0, shown: 0, declined: 0, undone: 0, reports: 100000 };
  const edges = [
    { langs: [] },
    { langs: ['en', 'he', 'ar', 'ru', 'fr', 'de', 'es', 'it'] },
    { arms: {} },
    { arms: { a: 'x', b: 'y', 'c-1': 'z_2', d: '0' } },
    { arms: { ['k'.repeat(40)]: 'v'.repeat(32) } },
    { counts },
    { platform: 'windows', os: '11', app: '999.999.999' },
    { state: 'free' }, { state: 'licensed' },
    { settings: { auto: false, smart: false } },
  ];
  for (const edge of edges) assert.equal((await send({ ...good(), ...edge })).status, 201, JSON.stringify(edge));
  assert.equal(queries.length, edges.length);
});

test('malformed days: 400, and the database is never asked', async () => {
  const g = good();
  const without = key => { const b = good(); delete b[key]; return b; };
  const bad = [
    'not json', '', '[]', 'null', '1', '"day"',
    ...Object.keys(g).map(without),
    { ...g, extra: 1 },
    { ...g, v: 2 }, { ...g, v: '1' }, { ...g, v: true },
    { ...g, id: 'abc' }, { ...g, id: ID.replaceAll('-', '') }, { ...g, id: `${ID}x` }, { ...g, id: ` ${ID}` }, { ...g, id: 42 },
    { ...g, day: '2026-02-30' }, { ...g, day: '2026-12-7' }, { ...g, day: '2026-12-07T00:00:00Z' }, { ...g, day: 20261207 },
    { ...g, day: '2026-13-01' }, { ...g, day: '' },
    { ...g, platform: 'linux' }, { ...g, platform: 'Mac' }, { ...g, platform: '' },
    { ...g, app: '0.2' }, { ...g, app: '0.2.0.1' }, { ...g, app: '1000.0.0' }, { ...g, app: 'v0.2.0' },
    { ...g, app: '0.2.0-beta' }, { ...g, app: 20 },
    { ...g, os: '15.6' }, { ...g, os: '' }, { ...g, os: '1000' }, { ...g, os: 15 }, { ...g, os: 'x' },
    { ...g, langs: 'en' }, { ...g, langs: ['EN'] }, { ...g, langs: ['eng'] }, { ...g, langs: ['en', 'en'] },
    { ...g, langs: ['en', 'he', 'ar', 'ru', 'fr', 'de', 'es', 'it', 'pt'] }, { ...g, langs: [1] }, { ...g, langs: [''] },
    { ...g, langs: [null] }, { ...g, langs: {} },
    { ...g, settings: { auto: true } }, { ...g, settings: { auto: true, smart: true, gate: 1 } },
    { ...g, settings: { auto: 'true', smart: true } }, { ...g, settings: { auto: true, smart: 1 } },
    { ...g, settings: null }, { ...g, settings: [] },
    { ...g, arms: { a: '1', b: '2', c: '3', d: '4', e: '5' } }, { ...g, arms: { ['k'.repeat(41)]: 'a' } },
    { ...g, arms: { Price: 'a' } }, { ...g, arms: { 'p.1': 'a' } }, { ...g, arms: { '': 'a' } },
    { ...g, arms: { p: 'v'.repeat(33) } }, { ...g, arms: { p: 'A' } }, { ...g, arms: { p: '' } }, { ...g, arms: { p: 1 } },
    { ...g, arms: { p: null } }, { ...g, arms: [] }, { ...g, arms: null }, { ...g, arms: 'p' },
    { ...g, counts: { ...g.counts, lines: -1 } }, { ...g, counts: { ...g.counts, auto: 100001 } },
    { ...g, counts: { ...g.counts, bubble: 1.5 } }, { ...g, counts: { ...g.counts, shown: '5' } },
    { ...g, counts: { ...g.counts, declined: null } }, { ...g, counts: { ...g.counts, extra: 1 } },
    { ...g, counts: (({ reports, ...rest }) => rest)(g.counts) }, { ...g, counts: [] },
    { ...g, state: 'paid' }, { ...g, state: '' }, { ...g, state: null },
  ];
  for (const body of bad) assert.equal((await send(body)).status, 400, JSON.stringify(body));
  assert.equal(queries.length, 0);
});

test('size: 4096 bytes are accepted, 4097 or a larger content-length are 413', async () => {
  const body = JSON.stringify(good());
  const exact = body + ' '.repeat(4096 - Buffer.byteLength(body));
  assert.equal((await send(exact)).status, 201);
  assert.equal((await send(exact + ' ')).status, 413);
  assert.equal((await send(body, '1.2.3.4', { 'content-length': '5000' })).status, 413);
  assert.equal(queries.length, 1);
});

test('rate limit: the 31st day in an hour from one address gets 429; another address still gets through', async () => {
  for (let i = 0; i < 30; i++) assert.equal((await send(good())).status, 201);
  const res = await send(good());
  assert.equal(res.status, 429);
  assert.equal(res.headers.get('cache-control'), 'no-store');
  assert.equal((await send(good(), '5.6.7.8')).status, 201);
});

test('rate limit: 3000 an hour per instance in all', async () => {
  for (let i = 0; i < 3000; i++) assert.equal((await send(good(), `10.0.${i >> 8}.${i & 255}`)).status, 201);
  assert.equal((await send(good(), '9.9.9.9')).status, 429);
  clock.now = () => NOW + 3_600_000;   // an hour later the window is clear again
  assert.equal((await send(good(), '9.9.9.9')).status, 201);
});

test('no database configured: 503', async () => {
  delete process.env.DATABASE_URL;
  assert.equal((await send(good())).status, 503);
  assert.equal(queries.length, 0);
});

test('a database error: 500', async () => {
  answer = () => { throw new Error('connection reset'); };
  const res = await send(good());
  assert.equal(res.status, 500);
  assert.ok(!(await res.text()).includes('connection reset'));
});

test('only POST is a route', () => {
  assert.deepEqual(Object.keys(daily).filter(k => /^[A-Z]+$/.test(k)), ['POST']);
  assert.deepEqual(Object.keys(remove).filter(k => /^[A-Z]+$/.test(k)), ['POST']);
});

// POST /api/v1/daily/delete

test('delete: every row of the usage ID, 200 {ok:true}', async () => {
  const res = await sendDelete({ id: ID.toUpperCase() });
  assert.equal(res.status, 200);
  assert.deepEqual(await json(res), { ok: true });
  assert.equal(res.headers.get('cache-control'), 'no-store');
  assert.deepEqual(queries, [{ text: 'delete from daily where usage_id = $1::uuid', values: [ID] }]);
});

test('delete: 200 even when nothing was stored', async () => {
  answer = () => [];
  assert.equal((await sendDelete({ id: ID })).status, 200);
});

test('delete: malformed bodies are 400', async () => {
  const bad = ['not json', '', '[]', 'null', '{}', { id: 'abc' }, { id: 42 }, { id: ID, extra: 1 }, { usage_id: ID },
    { id: `${ID}x` }, { id: [ID] }];
  for (const body of bad) assert.equal((await sendDelete(body)).status, 400, JSON.stringify(body));
  assert.equal(queries.length, 0);
});

test('delete: over 256 bytes is 413', async () => {
  assert.equal((await sendDelete(JSON.stringify({ id: ID }) + ' '.repeat(220))).status, 413);
  assert.equal((await sendDelete({ id: ID }, '1.2.3.4', { 'content-length': '300' })).status, 413);
  assert.equal(queries.length, 0);
});

test('delete: rate limit, no database, database error', async () => {
  for (let i = 0; i < 60; i++) assert.equal((await sendDelete({ id: ID })).status, 200);
  assert.equal((await sendDelete({ id: ID })).status, 429);
  remove.resetLimits();
  answer = () => { throw new Error('down'); };
  assert.equal((await sendDelete({ id: ID })).status, 500);
  delete process.env.DATABASE_URL;
  assert.equal((await sendDelete({ id: ID })).status, 503);
});
