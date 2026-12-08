// node --test tests/   (no dependencies; the Apps Script call is mocked)
import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { POST, parse, resetLimits } from '../api/report.mjs';

const good = {
  kind: 'suggestion', why: 'less_sure', typed: 'sepearet auth and idv', from: 'English', to: 'Hebrew',
  result: 'דקפקשרקא שואי שמג ןגה', app: 'Slack', version: '0.1.4', system: 'Mac 15.6',
  settings: 'Strict · Smart on · Auto-fix off',
};
let calls, answer;

beforeEach(() => {
  resetLimits();
  process.env.REPORT_SCRIPT_URL = 'https://script.example/exec';
  process.env.REPORT_SECRET = 's3cret';
  calls = []; answer = 'ok';
  globalThis.fetch = async (url, init) => { calls.push({ url, init }); return new Response(answer); };
});

const send = (body, headers = { 'x-reverse-report': '1' }, ip = '1.2.3.4') =>
  POST(new Request('https://reverseai.vercel.app/api/report', {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-forwarded-for': ip, ...headers },
    body: typeof body === 'string' ? body : JSON.stringify(body),
  }));

test('a valid report is forwarded once, with the secret and the sheet fields', async () => {
  const res = await send(good);
  assert.equal(res.status, 200);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].url, 'https://script.example/exec');
  const sent = JSON.parse(calls[0].init.body);
  assert.equal(sent.secret, 's3cret');
  assert.deepEqual(sent.row, {
    report: 'Wrong suggestion', happened: 'Suggested in the bubble', why: 'Word lists, less sure',
    typed: 'sepearet auth and idv', result: 'דקפקשרקא שואי שמג ןגה', note: '', from: 'English', to: 'Hebrew',
    app: 'Slack', version: '0.1.4', system: 'Mac 15.6', settings: 'Strict · Smart on · Auto-fix off',
  });
});

test('every kind maps to its Report and What happened columns', () => {
  const kinds = {
    suggestion: ['Wrong suggestion', 'Suggested in the bubble'],
    auto: ['Wrong fix', 'Fixed automatically'],
    missed: ['Missed fix', 'Not fixed'],
  };
  for (const [kind, [report, happened]] of Object.entries(kinds)) {
    const row = parse(JSON.stringify({ ...good, kind }));
    assert.equal(row.report, report); assert.equal(row.happened, happened);
  }
});

test('without the header: 401, nothing forwarded', async () => {
  assert.equal((await send(good, {})).status, 401);
  assert.equal(calls.length, 0);
});

test('too big: 413', async () => {
  assert.equal((await send({ ...good, note: 'x'.repeat(70000) })).status, 413);
  assert.equal(calls.length, 0);
});

test('malformed reports: 400', async () => {
  const bad = [
    'not json', '[]', 'null',
    { ...good, kind: 'other' },
    { ...good, why: 'guess' },
    { ...good, extra: 'field' },
    { ...good, typed: '' },
    { ...good, version: undefined },
    { ...good, typed: 42 },
    { ...good, app: 'a'.repeat(81) },
    { ...good, typed: 'line\nbreak' },
    { ...good, note: 'tab\tinside' },
    { ...good, note: 'n'.repeat(1001) },
    { ...good, details: 'only with a problem' },
    { ...good, topic: 'other' },
  ];
  for (const body of bad) assert.equal((await send(body)).status, 400, JSON.stringify(body));
  assert.equal(calls.length, 0);
});

// a problem from the "Report a problem…" window
const problem = {
  kind: 'problem', why: '', topic: 'other', typed: '', from: '', to: '', result: '', app: 'Slack', version: '0.1.13',
  system: 'Mac 15.6', settings: 'Strict · Smart on · Auto-fix on', note: 'The bubble never came\nin Chrome',
  details: 'reverse.ai 0.1.13\nSecure Input: on, held by Google Chrome', contact: 'friend@example.com',
  log: '10:00 keys seen: 1\n10:01 word ended',
};

test('a problem is forwarded with its topic, details, contact and log', async () => {
  assert.equal((await send(problem)).status, 200);
  const sent = JSON.parse(calls[0].init.body);
  assert.deepEqual(sent.row, {
    report: 'Problem', happened: 'Something else', why: '', typed: '', from: '', to: '', result: '', app: 'Slack',
    version: '0.1.13', system: 'Mac 15.6', settings: 'Strict · Smart on · Auto-fix on',
    note: 'The bubble never came\nin Chrome', details: 'reverse.ai 0.1.13\nSecure Input: on, held by Google Chrome',
    contact: 'friend@example.com', log: '10:00 keys seen: 1\n10:01 word ended',
  });
});

test('every topic maps to What happened', () => {
  const topics = { missed: 'Not fixed', wrong: 'Fixed wrongly', other: 'Something else' };
  for (const [topic, happened] of Object.entries(topics)) assert.equal(parse(JSON.stringify({ ...problem, topic })).happened, happened);
});

test('a problem needs a description or typed words; email and the rest are optional', async () => {
  assert.equal((await send({ ...problem, note: '', typed: 'akuo ugkn', topic: 'missed' })).status, 200);
  const minimal = { kind: 'problem', topic: 'other', version: '0.1.13', system: 'Windows 11', note: 'Nothing happens' };
  assert.equal((await send(minimal)).status, 200);
  assert.equal(JSON.parse(calls[1].init.body).row.contact, '');
});

test('malformed problems: 400', async () => {
  const bad = [
    { ...problem, note: '', typed: '' },
    { ...problem, note: '  \n ' , typed: '' },
    { ...problem, topic: 'bubble' },
    { ...problem, topic: undefined },
    { ...problem, topic: 'constructor' },
    { ...problem, contact: 'not an email' },
    { ...problem, contact: 'a@b' },
    { ...problem, contact: 'line@break.com\n' },
    { ...problem, details: 'd'.repeat(2001) },
    { ...problem, log: 'l'.repeat(4001) },
    { ...problem, log: 'bell\u0007' },
    { ...problem, version: '' },
    { ...problem, screenshot: 'x' },
  ];
  for (const body of bad) assert.equal((await send(body)).status, 400, JSON.stringify(body));
  assert.equal(calls.length, 0);
});

test('a problem with every field full is accepted', async () => {
  const full = {
    ...problem, typed: '中'.repeat(500), result: '<'.repeat(500), note: '"'.repeat(1000), details: '中'.repeat(2000),
    log: '\n<'.repeat(2000), app: '中'.repeat(80), from: '中'.repeat(30), to: '中'.repeat(30), version: '中'.repeat(20),
    system: '中'.repeat(60), settings: '中'.repeat(120), contact: `${'a'.repeat(100)}@example.com`,
  };
  const body = JSON.stringify(full).replaceAll('<', '\\u003C');   // as .NET writes it, the longest way
  assert.ok(Buffer.byteLength(body) < 65536);
  assert.equal((await send(body)).status, 200);
});

test('a formula-looking report is still accepted (the sheet stores it as text)', async () => {
  assert.equal((await send({ ...good, typed: '=IMPORTXML("http://x","//a")' })).status, 200);
});

test('rate limit: the 21st report in an hour from one address gets 429', async () => {
  for (let i = 0; i < 20; i++) assert.equal((await send(good)).status, 200);
  assert.equal((await send(good)).status, 429);
  assert.equal((await send(good, undefined, '5.6.7.8')).status, 200);   // another address still gets through
});

test('the sheet refusing (wrong secret) is a 502, a full day is a 429', async () => {
  answer = 'no';
  assert.equal((await send(good)).status, 502);
  answer = 'full';
  assert.equal((await send(good)).status, 429);
});

test('the sheet unreachable: 502', async () => {
  globalThis.fetch = async () => { throw new Error('offline'); };
  assert.equal((await send(good)).status, 502);
});

test('not set up: 503', async () => {
  delete process.env.REPORT_SECRET;
  assert.equal((await send(good)).status, 503);
});
