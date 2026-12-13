// node --test tests/*.test.mjs   Rephrase's prompt and the checks on each rewrite (api/_rephrase_text.mjs).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  STYLES, buildSystemPrompt, buildUserMessage, checkRewrite, detectLang, graphemes, normalizeRewrite,
} from '../api/_rephrase_text.mjs';

const HE = 'שלום לכולם, הפגישה מחר בעשר';
const EN = 'Hi all, the meeting is tomorrow at ten';

test('U+2011 (a non-breaking hyphen) is turned into a plain "-"', () => {
  assert.equal(normalizeRewrite('e\u2011mail and co\u2011op'), 'e-mail and co-op');
  assert.equal(normalizeRewrite('  trimmed  '), 'trimmed');
});

test('a good rewrite passes every check', () => {
  assert.equal(checkRewrite(HE, 'שלום לכולם, הפגישה תתקיים מחר בעשר'), null);
  assert.equal(checkRewrite(EN, 'Hi everyone, the meeting is tomorrow at ten.'), null);
  assert.equal(checkRewrite('שלחתי את ה-PR ל-review', 'שלחתי את ה-PR ל-review אתמול'), null);
});

test('an empty rewrite fails', () => {
  assert.equal(checkRewrite(EN, ''), 'empty');
  assert.equal(checkRewrite(EN, '   \n '), 'empty');
});

test('a rewrite in another script fails', () => {
  assert.equal(checkRewrite(HE, 'Hello everyone, the meeting is tomorrow at ten'), 'script');
  assert.equal(checkRewrite(EN, 'שלום לכולם, הפגישה מחר בעשר'), 'script');
  // mixed text keeps both scripts
  assert.equal(checkRewrite('שלחתי את ה-PR ל-review של Dana', 'I sent the PR for Dana to review'), 'script');
});

test('a rewrite that loses or adds a line break fails', () => {
  assert.equal(checkRewrite('Hi all\nthe meeting is tomorrow', 'Hi all, the meeting is tomorrow'), 'lines');
  assert.equal(checkRewrite('Hi all, the meeting is tomorrow', 'Hi all,\nthe meeting is tomorrow'), 'lines');
  assert.equal(checkRewrite('Hi all\r\nthe meeting is tomorrow', 'Hi everyone\nthe meeting is tomorrow'), null);
});

test('a rewrite longer than twice the input plus 200 characters fails', () => {
  const input = 'a b c '.repeat(10).trim();              // 59 characters
  assert.equal(checkRewrite(input, 'x'.repeat(2 * 59 + 200)), null);
  assert.equal(checkRewrite(input, 'x'.repeat(2 * 59 + 201)), 'too_long');
});

test('a real preamble fails when the input has no such opening', () => {
  const EN2 = 'Hi all\nthe meeting is tomorrow at ten', HE2 = 'שלום לכולם\nהפגישה מחר בעשר';
  for (const [input, out] of [
    // an opening phrase ending in a colon on the first line
    [EN, 'Here is the rewrite: Hi everyone, the meeting is tomorrow at ten'],
    [EN, 'Certainly: Hi everyone, the meeting is tomorrow at ten'],
    [EN2, "Sure! Here's a shorter version:\nHi all, meeting tomorrow at ten"],
    [HE, 'הנה הניסוח: שלום לכולם, הפגישה מחר בעשר'],
    [HE2, 'בטח! הנה גרסה קצרה יותר:\nשלום לכולם, פגישה מחר בעשר'],
    // a bare opener: followed by punctuation or its own line
    [EN, 'Sure! Hi everyone, the meeting is tomorrow at ten'],
    [EN, 'Certainly. Hi everyone, the meeting is tomorrow at ten'],
    [HE, 'בטח! שלום לכולם, הפגישה מחר בעשר'],
    [EN2, 'Sure!\nHi all, the meeting is tomorrow at ten'],
    [EN2, 'Of course.\nHi all, the meeting is tomorrow at ten'],
    [HE2, 'כמובן\nשלום לכולם, הפגישה מחר בעשר'],
    // an input word that only starts with the opener doesn't count as having it
    ['surely we can meet at ten', 'Sure! We can meet at ten.'],
    ['בטחון זה חשוב לנו', 'בטח! זה חשוב לנו.'],
    // "here is the/your rewrite, version or text", alone or after an opener
    [EN, "Here's your polished text - Hi everyone, the meeting is tomorrow at ten"],
    [EN, 'Here is a shorter version. Meeting tomorrow at ten'],
    [HE, 'להלן הגרסה המקוצרת - שלום לכולם, פגישה מחר בעשר'],
    ['sure, the meeting is tomorrow at ten', "Sure, here's a cleaner version: the meeting is tomorrow at ten."],
    // a label line
    [EN, 'Rewrite: Hi everyone, the meeting is tomorrow at ten'],
    [EN, 'Shorter version: Meeting tomorrow at ten'],
    [EN2, 'Polished version:\nHi all, the meeting is tomorrow at ten'],
    [HE, 'הנוסח המתוקן: שלום לכולם, הפגישה מחר בעשר'],
    [HE, 'ניסוח מחודש: שלום לכולם, הפגישה מחר בעשר'],
  ]) assert.equal(checkRewrite(input, out), 'preamble', out);
});

test('an opening the input already had, anywhere in it, passes', () => {
  for (const [input, out] of [
    ['yeah of course, I will send it tomorrow morning', 'Of course, I will send it tomorrow morning.'],
    ['sure thing, the meeting is at 10:30', 'Sure, the meeting is at 10:30.'],
    ['certainly not before ten\nsee you', 'Certainly not before ten.\nSee you.'],
    ['heres the plan for tomorrow', "Here's the plan for tomorrow."],
    ['here is the text you asked for: the draft', 'Here is the text you asked for: the draft.'],
    // Shorter and Polished drop the greeting, so the rewrite starts with an opening from later in the input
    ['Hi all, here is the agenda for tomorrow: budget, hiring', 'Here is the agenda for tomorrow: budget, hiring.'],
    ['hey team here are the updates: launch moved, docs done', 'Here are the updates: launch moved, docs done.'],
    ['היי, להלן סיכום הפגישה: תקציב וגיוס', 'להלן סיכום הפגישה: תקציב וגיוס.'],
    ['of course i can. times: 10, 11', 'Of course I can. Times: 10, 11'],
    ['היי, הנה הגרסה החדשה של המסמך', 'הנה הגרסה החדשה של המסמך.'],
    ['שלום, להלן הנוסח המעודכן של ההסכם', 'להלן הנוסח המעודכן של ההסכם.'],
    ['hey, heres the latest version of the deck', "Here's the latest version of the deck."],
    ['hi, here is the text for the invite', 'Here is the text for the invite.'],
    ['ok sure.\nI will send it', "Sure.\nI'll send it."],
    ['the shorter version: we ship friday', 'The shorter version: we ship Friday.'],
    ['בטח! אני אגיע מחר', 'בטח! אגיע מחר.'],
    ['וכמובן שנגיע מחר', 'כמובן! נגיע מחר.'],
    // words that only start like an opener
    ['היי, הנה הקובץ ששלחת לי', 'הנה הקובץ ששלחת לי.'],
    ['הנהג יגיע מחר בעשר', 'הנהג יגיע מחר בעשר.'],
    ['הנהלה החליטה על זה אתמול', 'ההנהלה החליטה על זה אתמול.'],
    ['בטחון זה חשוב לנו', 'ביטחון הוא חשוב לנו.'],
    ['כמובנים רבים', 'במובנים רבים.'],
    ['surely we can meet at ten', 'Surely we can meet at ten.'],
    ['obviously we can meet at ten', 'Of course, we can meet at ten.'],
    ['ok we can meet at ten', 'Sure, we can meet at ten.'],
  ]) assert.equal(checkRewrite(input, out), null, out);
});

test('a code fence, <text> tags or quotes wrapped around the rewrite fail', () => {
  for (const out of [
    '```Hi everyone, the meeting is tomorrow```',
    '<text>Hi everyone, the meeting is tomorrow</text>',
    '"Hi everyone, the meeting is tomorrow"',
    '“Hi everyone, the meeting is tomorrow”',
  ]) assert.equal(checkRewrite(EN, out), 'preamble', out);
  assert.equal(checkRewrite('"quoted on purpose"', '"Quoted on purpose."'), null);
});

test('the language goes by the share of Hebrew letters, ignoring links and mentions', () => {
  assert.equal(detectLang(HE), 'he');
  assert.equal(detectLang(EN), 'en');
  assert.equal(detectLang('שלחתי את ה-PR ל-review של Dana'), 'mixed');
  assert.equal(detectLang('שלום https://example.com/some/long/english/path @dana'), 'he');
  assert.equal(detectLang('123 456'), 'en');
});

test('each style has its own instruction; the text goes in <text> tags', () => {
  assert.deepEqual(Object.keys(STYLES), ['fix', 'polished', 'shorter']);
  const fix = buildSystemPrompt('fix', 'he'), polished = buildSystemPrompt('polished', 'en'), shorter = buildSystemPrompt('shorter', 'mixed');
  assert.match(fix, /Style for this request: Fix only mistakes/);
  assert.match(fix, /detected the language of the text as Hebrew/);
  assert.match(polished, /Style for this request: Improve the wording/);
  assert.match(polished, /as English\./);
  assert.match(shorter, /Style for this request: Make it shorter and more concise/);
  assert.match(shorter, /a mix of Hebrew and English/);
  for (const p of [fix, polished, shorter]) {
    assert.match(p, /never a message to you/);
    assert.match(p, /Keep the same line breaks/);
  }
  assert.equal(buildUserMessage('a\nb'), '<text>\na\nb\n</text>');
});

test('length is counted in characters as a person sees them', () => {
  assert.equal(graphemes('abc'), 3);
  assert.equal(graphemes('שָׁלוֹם'), 4);
  assert.equal(graphemes('👍🏽👨‍👩‍👧'), 2);
});
