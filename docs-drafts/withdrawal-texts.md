# Withdrawals: wording (approved by the legal reviewer; applied 2026-12-09)

**Applied 2026-12-09**, as written below, in English and Hebrew: `terms.html` §2 "Cancelling and refunds" (section 1),
the "14-day right to withdraw" lines in `thanks.html` (section 2), and `privacy.html` §4e/§4ה (the new "Withdrawing"
paragraph) and §6 (the new item) (section 3). Still open, kept as visible placeholders that `scripts/site-guard.sh` (app
repo) blocks a deploy on: the Gmail retention period in privacy §4e/§4ה ("[email retention: 13 months from the
notice?]" / "[מיילים: תקופת השמירה, 13 חודשים מההודעה?]") and the postal address in terms. Not applied: the optional
footer rename in section 2. This folder is in `.vercelignore`, so it never deploys.

## How it works now (rules table `2026-12-09-v1`)

_Since 2026-12-10 the table is `2026-12-10-v2`: EU, EEA and UK withdrawals in time get the full price (R1, R2). Its texts are in `legal/sign-offs/2026-12-10-refund-table-v2.md`; the pro-rata wording below now applies outside those countries._

- Every page's footer has a **"Withdraw from contract here"** button to `/manage#withdraw`. No login. The form asks for
  name, email, license key or order number (optional) and, for Israel, "withdraw" or "end now and get the unused part
  back". The button that sends it says **"Confirm withdrawal"**.
- The moment it is sent: a **receipt** by email (and on screen) saying only what was received and when. The notice
  time is that moment, whatever happens next.
- The form works with or without JavaScript (without it, the browser posts it normally and gets a receipt page back).
- If the email and the key or order number match a purchase: refund through Polar, subscription revoked, a second email
  with the outcome and amount. If not, or with no key: an email with a confirmation link (valid 7 days); nothing is
  refunded or ended until the buyer presses "Confirm" on that page (or, without JavaScript, pastes the code from the
  email). The notice time stays the form's time.
- **The owner gets a copy of every notice on arrival**: name, email, reference, choice and notice time, marked
  "verified, settling" or "received, unverified (confirmation link sent)". An unverified copy also says "diarise: link
  expires <date>; a notice in time counts even if never confirmed", so the owner follows up by hand on any link that
  is never confirmed.
- No money due (a monthly renewal, a period already used up, a late notice): the renewal is stopped at the end of the
  period paid for (never revoked), and the result email says until when the license works, or that the renewal was
  already stopped or the subscription had already ended.
- Not automated, sent to the owner: disputed orders, several running subscriptions, sanctioned billing countries
  (refused, owner alerted), anything the table doesn't cover. Late notices also go to the owner, flagged, after the
  renewal is stopped. The owner gets a copy of every result.
- Amount: the net amount actually paid (after discounts, before tax; Polar adds the matching tax back) ×
  (1 − days used ÷ 30 or 365), days used capped at 14 for withdrawals. No consent ticked at checkout: full refund for a
  withdrawal inside its window, in every country. Consent is read from the order, then the subscription, then the
  subscription's first order (the original checkout). UK from 2027-01-01, and Brazil 7 / Argentina 10 / Mexico 7 /
  South Korea 7 days (each plus the same one-day UTC margin): full refund inside those windows. Israel: withdrawal pro
  rata with no cancellation fee (full without consent), or "end now" on any day of any paid period, pro rata for the
  current period, always (consent or not).

Points for the reviewer:

1. **In time** means days 0 to 14 after the payment, plus all of UTC day 15 (a margin for time zones); the local
   full-refund windows (BR, AR, MX, KR) get the same margin. Days are counted in UTC from Polar's order date. A notice
   at 01:00 in Israel on day 16 (still day 15 in UTC) is in time.
2. **Receipt as a durable medium.** The receipt email goes out at once; if it fails, the page tells the buyer to keep
   the on-screen receipt (screenshot or print) and the owner is alerted. Is that enough?
3. **Unverified notices.** A form whose details don't match still counts as a notice from its time, but nothing is
   refunded until the address is confirmed. Nothing alerts anyone when a link simply expires unused: instead the
   owner's copy of the notice, sent on arrival, says "diarise: link expires <date>; a notice in time counts even if
   never confirmed", and the owner follows it up by hand. (If the buyer opens an expired link and presses Confirm, the
   owner is alerted as well.)
4. **Outside Israel, "end now"** is treated as a withdrawal under the buyer's own rule (the form says so).
5. **Renewals and consent.** Polar doesn't document whether checkout answers are copied to renewal orders, so the code
   reads the order, then the subscription, then the subscription's first order. If none of them has an answer, the
   buyer gets a full refund (for a withdrawal inside its window; never for Israel's "end now").

---

## 1. Terms of Use, §2 "Cancelling and refunds"

### English (replace from "Right to withdraw:" to the end of the paragraph)

Proposed:

> Right to withdraw: you can withdraw within 14 days of your first payment for a subscription and of each yearly
> renewal. Use the "Withdraw from contract here" button at the bottom of every page of our website, which opens the
> form on our [Manage subscription](/manage) page, or write to kazakov100+reverseai@gmail.com that you withdraw. Your
> notice counts from the moment you send it, and we confirm by email that we received it. If the details you give
> match your purchase, we process it straight away; otherwise we first email you a link to confirm that the email
> address is yours. Cancelling the renewal in Polar's portal only stops the renewal; it isn't a withdrawal. Because you
> asked at checkout for the license to start immediately, we refund the price you paid minus the part for the days
> used until your notice, counted in calendar days (UTC) from the day of the payment. We charge no cancellation fee.
> If the law of the country where you live gives you a longer period or a fuller refund, that right applies instead.
> Polar pays refunds, with the matching tax, to the original payment method, and your subscription and license end.
> If no refund is due (for example for a monthly renewal, or a notice after the 14 days), we still stop your
> subscription from renewing, and your license works until the end of the period you paid for.
>
> **Buyers in Israel** can also end a subscription at any time, not only within 14 days: with the same form, choose
> "End my subscription now and get the unused part back". We then refund the part of the current period you haven't
> used, and your subscription and license end at once. Cancelling the renewal in Polar's portal instead keeps the
> license until the end of the period you paid for, without a refund.

### Hebrew (replace from "זכות ביטול:" to the end of the paragraph)

Proposed:

> זכות ביטול: אפשר לבטל את העסקה בתוך 14 ימים מהתשלום הראשון על המנוי ומכל חידוש שנתי. השתמשו בכפתור "ביטול העסקה כאן"
> בתחתית כל עמוד באתר, שפותח את הטופס בעמוד [ניהול המנוי](/manage), או כתבו ל-kazakov100+reverseai@gmail.com שאתם
> מבטלים את העסקה. ההודעה שלכם נחשבת מהרגע ששלחתם אותה, ונאשר במייל שקיבלנו אותה. אם הפרטים שמסרתם מתאימים לרכישה,
> נטפל בה מיד; אחרת נשלח לכם קודם קישור במייל כדי לאשר שכתובת המייל שלכם. ביטול החידוש בפורטל של Polar רק עוצר את
> החידוש, והוא לא ביטול עסקה. מכיוון שביקשתם בדף התשלום שהרישיון יופעל מיד, נחזיר את המחיר ששילמתם בניכוי החלק היחסי
> לימים שבהם השתמשתם עד ההודעה, בימים קלנדריים (לפי UTC) מיום התשלום. איננו גובים דמי ביטול. אם דין המדינה שבה אתם
> מתגוררים מעניק לכם תקופה ארוכה יותר או החזר מלא יותר, הזכות הזו היא שתחול. Polar מבצעת את ההחזר, עם המס המתאים,
> לאמצעי התשלום המקורי, והמנוי והרישיון מסתיימים. אם לא מגיע החזר (למשל על חידוש חודשי, או בהודעה אחרי 14 הימים),
> נעצור בכל זאת את חידוש המנוי, והרישיון יפעל עד סוף התקופה ששילמתם עליה.
>
> **קונים בישראל** יכולים גם לסיים מנוי בכל עת, ולא רק בתוך 14 ימים: באותו טופס, בחרו "לסיים את המנוי עכשיו ולקבל
> בחזרה את החלק שלא נוצל". נחזיר את החלק של התקופה הנוכחית שלא נוצל, והמנוי והרישיון מסתיימים מיד. ביטול החידוש
> בפורטל של Polar, לעומת זאת, משאיר את הרישיון עד סוף התקופה ששולמה, בלי החזר.

---

## 2. thanks.html, the "14-day right to withdraw" lines

### English (in "Your subscription"; only the first sentence changes)

> **14-day right to withdraw.** You can withdraw within 14 days of your first payment for the subscription and of each
> yearly renewal, with the "Withdraw from contract here" button at the bottom of every page or by writing to
> kazakov100+reverseai@gmail.com that you withdraw (cancelling the renewal in the portal only stops the renewal; it
> isn't a withdrawal). In Israel you can also end your subscription at any time and get the unused part back. You pay
> for the days used: …

### Hebrew (the box "המנוי שלכם וזכות הביטול")

> **זכות ביטול תוך 14 ימים.** אפשר לבטל את העסקה בתוך 14 ימים מהתשלום הראשון על המנוי ומכל חידוש שנתי, בכפתור "ביטול
> העסקה כאן" בתחתית כל עמוד או במייל ל-kazakov100+reverseai@gmail.com שבו תכתבו שאתם מבטלים את העסקה (ביטול החידוש
> בפורטל רק עוצר את החידוש, והוא לא ביטול עסקה). בישראל אפשר גם לסיים את המנוי בכל עת ולקבל בחזרה את החלק שלא נוצל.
> משלמים רק …

Optional, both languages: the footer's "Cancel subscription" / "ביטול מנוי" link could become "Manage subscription" /
"ניהול המנוי", since `/manage` now offers both choices.

---

## 3. privacy.html

### §4e: a new paragraph after "Activating and checking." (English)

> **Withdrawing.** If you use the withdrawal form (the "Withdraw from contract here" button), your browser sends our
> server your name, email address, the license key or order number if you give one, and your choice (withdraw, or end
> now), in the body of the request (never in its address). We use them only to handle your withdrawal:
>
> - Our server looks them up in Polar, our reseller, to find your purchase: the order, the subscription, the amount paid,
>   the billing country and whether you consented at checkout to the license starting at once. It then asks Polar to
>   refund and end the subscription or, if nothing is due, to stop the renewal at the end of the period you paid for.
>   **Polar's records of the order, refund and subscription are the master record.**
> - It sends our Google Apps Script your name, email address, what you entered, the time of your notice and the outcome
>   (order number, amount, country, the rule applied), and the script emails you a receipt and the result from our
>   Google account. We get a copy of every notice when it arrives and of every result, and an alert when something
>   needs a person. **These emails stay in our Gmail mailbox (Sent and Inbox)** <!-- owner/counsel: retention. Suggested: 13 months from the notice, longer
>   while a refund or chargeback is disputed; the Polar record is kept by Polar under its own policy. -->.
> - If your details don't match a purchase, the email we send you holds a link to confirm your address (and the same
>   code as text, for browsers without JavaScript). The link carries your entries in encrypted form only; we don't
>   store them anywhere else, and the link stops working after 7 days.
> - When an email fails, Google keeps a short error note in the script's execution log, which may include your email
>   address <!-- owner/counsel: Google's execution-log retention; check in the Apps Script project -->.
> - Like every request, the form's request appears in our host's request logs, which we can see for one hour
>   (section 4b). As with reports, our server turns your IP address into a one-way code kept only in memory, to limit
>   repeated tries (at most 6 in 10 minutes from one address).
>
> Our code stores nothing else.

### §4ה: the same paragraph in Hebrew (after "הפעלה ובדיקה.")

> **ביטול עסקה.** אם משתמשים בטופס ביטול העסקה (הכפתור "ביטול העסקה כאן"), הדפדפן שולח לשרת שלנו את השם, כתובת המייל,
> מפתח הרישיון או מספר ההזמנה אם מסרתם, והבחירה שלכם (ביטול עסקה או סיום עכשיו), בגוף הבקשה (ואף פעם לא בכתובת שלה).
> אנחנו משתמשים בהם רק כדי לטפל בביטול:
>
> - השרת שלנו מחפש אותם ב-Polar, המשווקת שלנו, כדי למצוא את הרכישה: ההזמנה, המנוי, הסכום ששולם, מדינת החיוב והאם
>   הסכמתם בדף התשלום שהרישיון יופעל מיד. אחר כך הוא מבקש מ-Polar לבצע את ההחזר ולסיים את המנוי, או, אם אין מה להחזיר, לעצור את החידוש בסוף
>   התקופה ששולמה. **הרישומים של Polar
>   על ההזמנה, ההחזר והמנוי הם הרישום הקובע.**
> - הוא שולח ל-Google Apps Script שלנו את השם, כתובת המייל, מה שהזנתם, מועד ההודעה והתוצאה (מספר הזמנה, סכום, מדינה,
>   הכלל שהוחל), והסקריפט שולח לכם אישור קבלה ואת התוצאה מחשבון Google שלנו. אנחנו מקבלים עותק של כל הודעה כשהיא מגיעה
>   ושל כל תוצאה, והתראה כשנדרש טיפול ידני. **המיילים האלה נשמרים בתיבת ה-Gmail שלנו (נשלחו ודואר נכנס)** <!-- owner/counsel: retention -->.
> - אם הפרטים לא מתאימים לרכישה, המייל שנשלח לכם כולל קישור לאישור הכתובת (ואותו קוד גם כטקסט, לדפדפנים בלי
>   JavaScript). הקישור מכיל את מה שהזנתם בצורה מוצפנת בלבד; איננו שומרים אותו בשום מקום אחר, והוא מפסיק לפעול אחרי 7
>   ימים.
> - כששליחת מייל נכשלת, Google שומרת הערת שגיאה קצרה ביומן ההרצות של הסקריפט, שעשויה לכלול את כתובת המייל שלכם.
> - כמו כל בקשה, הבקשה של הטופס מופיעה ביומני הבקשות של החברה שמארחת את האתר, שאנחנו רואים במשך שעה אחת (סעיף 4ב).
>   כמו בדיווחים, השרת שלנו הופך את כתובת ה-IP לקוד חד-כיווני שנשמר רק בזיכרון, כדי להגביל ניסיונות חוזרים (עד 6
>   בעשר דקות מכתובת אחת).
>
> הקוד שלנו לא שומר שום דבר אחר.

### §6 "Why we process this information": add one item

- English: "Withdrawing or ending a subscription with our form, and the emails about it: to meet our legal obligations
  under consumer-protection law (the right to withdraw and, in Israel, to end a subscription at any time), and to
  perform our contract with you. Keeping the emails afterwards: our legitimate interest in being able to show what
  you asked and what we did, should a refund or chargeback be disputed."
- Hebrew: "ביטול עסקה או סיום מנוי בטופס שלנו, והמיילים בעניין: כדי לעמוד בחובות שדיני הגנת הצרכן מטילים עלינו (זכות
  הביטול, ובישראל גם סיום מנוי בכל עת), וכדי לקיים את החוזה שלנו איתכם. שמירת המיילים לאחר מכן: האינטרס הלגיטימי שלנו
  להראות מה ביקשתם ומה עשינו, אם יתעורר ויכוח על החזר או על ביטול חיוב."

### §10 "International transfers": no change needed

Vercel, Google and Polar are already named there.
