// Small HTML pages for browsers without JavaScript: the withdrawal form and the confirm step post as ordinary HTML
// forms (application/x-www-form-urlencoded), and get one of these back instead of JSON. English, then Hebrew, in the
// site's style (/assets/site.css). Everything the buyer typed is escaped. The leading underscore keeps Vercel from
// serving this file as a function.

const MAIL = 'kazakov100+reverseai@gmail.com';
const ICON = "data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 28 28'%3E%3Crect width='28' height='28' rx='7.5' fill='%232b59ff'/%3E%3Cpath d='M8 11h11.5m0 0-3-3m3 3-3 3M20 17.5H8.5m0 0 3-3m-3 3 3 3' fill='none' stroke='%23fff' stroke-width='1.9' stroke-linecap='round' stroke-linejoin='round'/%3E%3C/svg%3E";
const BRAND = '<svg viewBox="0 0 28 28" aria-hidden="true"><rect width="28" height="28" rx="7.5" fill="var(--accent)"/><path d="M8 11h11.5m0 0-3-3m3 3-3 3M20 17.5H8.5m0 0 3-3m-3 3 3 3" fill="none" stroke="#fff" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"/></svg>';
// no scripts, no inline styles: only the site's stylesheet and the inline icon
const CSP = "default-src 'none'; style-src 'self'; img-src 'self' data:; base-uri 'none'; form-action 'self'; frame-ancestors 'none'";

export const escape = v => String(v ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

/** 2026-12-09 14:03:12 UTC */
const when = iso => {
  const t = Date.parse(iso ?? '');
  return Number.isNaN(t) ? escape(iso) : new Date(t).toISOString().replace('T', ' ').slice(0, 19) + ' UTC';
};

const mail = `<a href="mailto:${MAIL}" dir="ltr">${MAIL}</a>`;
const toForm = { en: '<a href="/manage#withdraw">Back to the form</a>', he: '<a href="/manage#withdraw">חזרה לטופס</a>' };

/** A whole page: {en: {title, body}, he: {title, body}}; body is trusted HTML (callers escape what they insert). */
function page(status, content) {
  const half = (lang, c) => `<article lang="${lang}" dir="${lang === 'he' ? 'rtl' : 'ltr'}">\n<h1>${c.title}</h1>\n${c.body}\n</article>`;
  const html = `<!doctype html>
<html lang="en" dir="ltr">
<head>
<meta charset="utf-8">
<meta name="referrer" content="no-referrer">
<meta name="robots" content="noindex">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${content.en.title} · Harfio</title>
<link rel="icon" href="${ICON}">
<link rel="stylesheet" href="/assets/site.css">
</head>
<body>
<div class="nav"><div class="wrap"><a class="brand" href="/">${BRAND}<span>Harfio</span></a></div></div>
<main class="doc">
${half('en', content.en)}
<hr>
${half('he', content.he)}
</main>
</body>
</html>
`;
  return new Response(html, {
    status,
    headers: {
      'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store', 'content-security-policy': CSP,
      'x-content-type-options': 'nosniff', 'referrer-policy': 'no-referrer',
    },
  });
}

const p = text => `<p>${text}</p>`;

const MODE = {
  en: { withdraw: 'Withdraw from the contract', end_now: 'End my subscription now and get the unused part back (buyers in Israel)' },
  he: { withdraw: 'ביטול העסקה', end_now: 'לסיים את המנוי עכשיו ולקבל בחזרה את החלק שלא נוצל (לקונים בישראל)' },
};

/** The receipt for a form sent without JavaScript: what was received and when; nothing about validity or money. */
export function receiptPage({ receivedAt, submitted: s, emailed }) {
  const facts = rows => `<dl>${rows.map(([k, v]) => `<dt>${k}</dt><dd>${v}</dd>`).join('')}</dl>`;
  return page(200, {
    en: {
      title: 'We received your declaration',
      body: [
        facts([['Received', when(receivedAt)], ['Name', escape(s.name)], ['Email', `<span dir="ltr">${escape(s.email)}</span>`],
          ['License key or order number', s.ref ? `<span dir="ltr">${escape(s.ref)}</span>` : 'not given'], ['Request', MODE.en[s.mode]]]),
        p(emailed ? `We've emailed this receipt to <span dir="ltr">${escape(s.email)}</span>.`
          : 'We couldn\'t email you this receipt, so please keep this page as your receipt (save it or print it).'),
        p('What happens next: if your details match a purchase, we process it and email you the result. If not, or if you gave no key or order number, we first email you a link to confirm your address. Either way, the time above is the time of your notice.'),
        p('<a href="/manage">Back to Manage subscription</a>'),
      ].join('\n'),
    },
    he: {
      title: 'קיבלנו את ההודעה שלכם',
      body: [
        facts([['התקבלה', `<span dir="ltr">${when(receivedAt)}</span>`], ['שם', escape(s.name)], ['מייל', `<span dir="ltr">${escape(s.email)}</span>`],
          ['מפתח רישיון או מספר הזמנה', s.ref ? `<span dir="ltr">${escape(s.ref)}</span>` : 'לא צוין'], ['הבקשה', MODE.he[s.mode]]]),
        p(emailed ? `שלחנו את האישור הזה במייל ל-<span dir="ltr">${escape(s.email)}</span>.`
          : 'לא הצלחנו לשלוח לכם את האישור במייל, לכן שמרו את העמוד הזה כאישור (שמרו או הדפיסו אותו).'),
        p('מה הלאה: אם הפרטים מתאימים לרכישה, נטפל בבקשה ונשלח לכם את התוצאה במייל. אם לא, או אם לא ציינתם מפתח או מספר הזמנה, נשלח לכם קודם קישור במייל כדי לאשר את הכתובת. בכל מקרה, המועד שלמעלה הוא מועד ההודעה שלכם.'),
        p('<a href="/manage">חזרה לניהול המנוי</a>'),
      ].join('\n'),
    },
  });
}

const PAGES = {
  // the form
  invalid: [400, {
    en: { title: 'Please check the form', body: p(`Fill in your name and email address. A license key or order number is optional, with letters, digits and dashes only. ${toForm.en}`) },
    he: { title: 'בדקו את הטופס', body: p(`מלאו שם וכתובת מייל. מפתח רישיון או מספר הזמנה אינם חובה, ויש בהם רק אותיות באנגלית, ספרות ומקפים. ${toForm.he}`) },
  }],
  too_many: [429, {
    en: { title: 'Too many tries', body: p(`Please wait 10 minutes and try again, or write to ${mail} and say you withdraw.`) },
    he: { title: 'יותר מדי ניסיונות', body: p(`חכו 10 דקות ונסו שוב, או כתבו ל-${mail} שאתם מבטלים את העסקה.`) },
  }],
  // the confirm step
  confirmed: [200, {
    en: { title: 'Thank you, confirmed', body: p('We\'re processing your withdrawal now and will email you the result. Please keep that email.') },
    he: { title: 'תודה, אושר', body: p('אנחנו מטפלים עכשיו בביטול העסקה ונשלח לכם את התוצאה במייל. שמרו את המייל הזה.') },
  }],
  expired: [410, {
    en: { title: 'This link has expired', body: p('Links work for 7 days. We\'ve passed your declaration on, and will handle it by hand and write to you. You don\'t need to do anything; your declaration still counts from when you sent it.') },
    he: { title: 'תוקף הקישור פג', body: p('הקישורים תקפים 7 ימים. העברנו את ההודעה שלכם לטיפול ידני, ונכתוב לכם. אין צורך לעשות דבר; ההודעה שלכם נחשבת מהמועד ששלחתם אותה.') },
  }],
  bad_code: [400, {
    en: { title: 'This code doesn\'t work', body: p('Copy the whole confirmation code from the email again, or <a href="/manage#withdraw">send the form again</a>.') },
    he: { title: 'הקוד לא תקין', body: p('העתיקו שוב את כל קוד האישור מהמייל, או <a href="/manage#withdraw">שלחו את הטופס שוב</a>.') },
  }],
  retry: [503, {
    en: { title: 'We couldn\'t finish just now', body: p('Please try again in a few minutes; the code still works. Your declaration still counts from when you sent it.') },
    he: { title: 'לא הצלחנו לסיים כרגע', body: p('נסו שוב בעוד כמה דקות; הקוד עדיין תקף. ההודעה שלכם נחשבת מהמועד ששלחתם אותה.') },
  }],
  unavailable: [503, {
    en: { title: 'Confirmation isn\'t available right now', body: p(`Please write to ${mail} and say you withdraw. Your declaration still counts from when you sent it.`) },
    he: { title: 'האישור לא זמין כרגע', body: p(`כתבו ל-${mail} שאתם מבטלים את העסקה. ההודעה שלכם נחשבת מהמועד ששלחתם אותה.`) },
  }],
};

/** One of the fixed pages by status (an unknown status gets 'invalid'). */
export function statusPage(status) {
  const [code, content] = PAGES[status] ?? PAGES.invalid;
  return page(code, content);
}

/** True for an ordinary HTML form post (no JavaScript). */
export const isFormPost = request =>
  (request.headers.get('content-type') || '').split(';')[0].trim().toLowerCase() === 'application/x-www-form-urlencoded';

/** The fields of a form post as a plain object, or null when a field repeats. */
export function formFields(raw) {
  const fields = {};
  for (const [k, v] of new URLSearchParams(raw)) {
    if (Object.hasOwn(fields, k)) return null;
    fields[k] = v;
  }
  return fields;
}
