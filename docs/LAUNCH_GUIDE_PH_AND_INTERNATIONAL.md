# Launch Guide: Philippines + International (US / UK / AU / EU)

Last updated 7 Dec 2026. This guide takes you from "the code is on GitHub" to "first paying client in each market". **Starting with no budget? Follow [ZERO_COST_LAUNCH.md](./ZERO_COST_LAUNCH.md) first**, and come back here when a client pays. It sits on top of `DEPLOYMENT_AND_ONBOARDING.md`, which still has the detailed Twilio, Meta and hosting screens.

<edge_case_audit>

What the Philippine version handles, and what can still go wrong:

**Handled in code (tested in `tests/integration/ph-android.test.ts`, 20 tests):**
1. **Duplicate webhooks.** httpSMS retries the same missed-call event, so each event is claimed once. One call gets one text.
2. **Repeat callers.** Someone who rings 5 times in 10 minutes gets one text, because the per-client cooldown applies.
3. **Late events.** The shop phone was offline and reports a 4-hour-old missed call when it reconnects. It is logged as `stale` and not texted, so nobody gets "Sorry we missed your call" at 2 AM about a call from the afternoon.
4. **Carrier and system texts.** Load-balance texts (8080, 2600), promo blasts (GLOBE, Smart), bank or e-wallet senders (GCash, BDO) and hidden or "Unknown" callers are never answered by the AI or texted back.
5. **Personal numbers on a shared phone.** The owner's family, staff and suppliers go in "Never auto-reply to these numbers". Nothing is stored and nothing is sent for those numbers, which also keeps their data out of the system (Data Privacy Act).
6. **Filipino opt-outs.** STOP, TIGIL, HINTO, ITIGIL, AYOKO NA, AYAW KO NA and UNSUB are honoured, but only as the whole message, so "ayoko na po ng rebond, gel nalang" is not an opt-out. START opts back in.
7. **First-text consent footer.** The first text a caller ever gets ends with "Reply STOP to opt out. Privacy: <link>" (NTC MC 03-03-2005 opt-out plus the DPA transparency duty). It is never repeated after that, so later texts stay short.
8. **Failed sends.** No load, no signal or SIM blocked: when the phone reports `message.send.failed` or `expired`, the message is marked failed with the reason. The missed call is un-marked as "texted", so ROI reports don't overclaim.
9. **Phone goes offline.** On the first offline heartbeat, the owner gets an email plus a Semaphore SMS, and you get an email (`OPERATOR_ALERT_EMAIL`). A burst of identical heartbeats alerts once, and you're told again when it's back.
10. **Owner alerts must not text the shop phone itself.** Alerts to a +63 mobile go through Semaphore from the client's sender name. Without Semaphore, they go from the shop SIM to the owner's personal mobile. Setup refuses an owner mobile equal to the shop SIM when no other route exists.
11. **Forged webhooks.** Every httpSMS webhook must carry a valid HS256 JWT signed with that client's key (or your global key). `alg: none`, wrong keys, tampered payloads and expired tokens are rejected (403). Production refuses unsigned webhooks outright.
12. **Paused or switched clients.** Events for a client marked inactive (e.g. unpaid) or switched to Twilio are ignored.
13. **Number formats.** 0917 123 4567, 09171234567, +63 917…, 639…, 917…, (02) 8123 4567 and (032) 234 5678 all normalise correctly.
14. **Semaphore quirk.** Semaphore silently drops any message starting with "TEST", so such alerts are prefixed with "Msg:" and still arrive.
15. **Missing links.** A template phrase like "Chat with us on Messenger: {messenger}" disappears completely when the client has no Page yet, instead of sending a broken sentence.
16. **Peso price guardrail.** The no-invented-prices check now reads ₱1,500, Php 1500, P1,500 and "1500 pesos", so the AI can't agree to "₱1,800 nalang" when it isn't on the list.
17. **Taglish.** The AI is told to mirror English, Filipino or Taglish and keep "po". The offline fallback recognises magkano, presyo, halaga, pa-book and saan. Four new harness cases cover Taglish pricing, peso haggling, a bridal handoff and GCash (34/34 pass offline).

**Not solvable in code, so handled by process (see Part C):**
- **Personal phone mixing.** If the client uses their personal phone and forgets to list a relative's number, the AI will reply to that relative. The fix is a dedicated shop SIM, or a complete ignored list at setup.
- **The owner replies by hand from the phone.** httpSMS doesn't tell us about texts typed manually on the phone, so the AI can talk over the owner. Train owners to tap "Pause AI" in the dashboard, or reply through the dashboard.
- **Carrier anti-spam.** Globe and Smart can block prepaid SIMs that send bulk identical texts. Missed-call replies are 1:1 and low-volume, which is fine. Never use the shop SIM for promos or blasts.
- **Battery savers.** Xiaomi, Oppo, Vivo, Realme and Huawei kill background apps. Set httpSMS to "Unrestricted" battery use, lock it in recent apps, and keep the phone charging.
- **Dual-SIM phones.** Only the SIM whose number is saved in the dashboard is matched. Calls to the other SIM are ignored.
- **Not tested live yet.** No call has been made with real httpSMS or Semaphore accounts. The field names follow their public docs (httpSMS: `contact`, `owner`, `content`, `message_id`, `timestamp`; Semaphore: `apikey`, `number`, `message`, `sendername`). Do the self-test in B4 before the first client.
</edge_case_audit>

---

## 0. Which setup goes with which market

| | **International (US, CA, UK, IE, AU, NZ, EU)** | **Philippines** |
|---|---|---|
| Main channel customers use | Phone calls + SMS | Facebook Messenger first, then calls/texts |
| How missed calls are caught | Twilio number with call forwarding from the client's line | The client's **own Android phone** running the httpSMS app reports missed calls |
| Texts come from | A Twilio number | The client's real number (their SIM), so customers can reply or call back |
| Owner alerts | SMS (Twilio), WhatsApp, email | Semaphore SMS (one-way, ~₱0.56), email |
| Messenger / Instagram AI | Yes | Yes, the **lead product** |
| Viber | Not offered | **Not offered at launch.** Viber charges €100/month per bot plus fees for bot-initiated messages ([Viber bot commercial model](https://help.viber.com/hc/articles/15247629658525-Bot-commercial-model)), which is more than a whole PH client pays. Revisit for big multi-branch clients. |
| Payment rail | PayPal Business subscriptions + Wise for annual/bank transfer (Stripe doesn't onboard PH businesses) | GCash / Maya / bank transfer, or PayMongo / Xendit payment links |
| Main compliance | TCPA/CTIA + 10DLC (US), PECR/UK GDPR, Spam Act (AU), GDPR + EU AI Act Art. 50 | Data Privacy Act 2012 (RA 10173) + NPC circulars, NTC opt-out rule |
| Price level | $149–$399 / £99–£329 / A$179–A$599 a month | ₱1,499–₱3,999 a month |

**Recommended order:** sign 2 or 3 Philippine clients first (fast face-to-face sales, real testimonials, cheap to run), and in parallel start the international accounts that take weeks to approve (Meta Business Verification, Twilio, US 10DLC).

---

## Part A. One-time accounts (both markets)

Do these once, in this order. ⏱ shows rough time.

| # | Account | What it's for | Who does it | Notes |
|---|---|---|---|---|
| A1 | **GitHub** | Holds the code | ✅ Done | Repo `smallbiz-ai-front-desk`. The code is now on a branch with a pull request. |
| A2 | **Domain** (Namecheap, Porkbun, Cloudflare) | `app.yourbrand.com` for the dashboard and webhooks | Nash | ~$10–15/yr. Twilio and Meta need a stable https URL. |
| A3 | **Postgres database** (Neon or Supabase, free tier) | Production data | Nash | Copy the connection string into `DATABASE_URL`. See guide §3.1. |
| A4 | **Hosting** (Vercel Pro $20/mo, or Render/Railway) | Runs the app | Nash | Vercel's free Hobby plan is non-commercial only. Connect the GitHub repo and paste the env vars. See §3.2. |
| A5 | **Anthropic API key** (console.anthropic.com) | The AI replies | Nash | Add billing and set a monthly spend limit. Without a key, the built-in offline responder answers from the price list and FAQ. |
| A6 | **Resend** (resend.com, free 3,000 emails/mo) | Email alerts | Nash | Verify your domain. Set `RESEND_API_KEY` and `ALERT_EMAIL_FROM`. |
| A7 | **Meta for Developers app + Business Manager** | Messenger, Instagram, comment-to-DM | Nash | **Start Business Verification today.** It can take 1–4 weeks, and the documents' name and address must exactly match Business Manager. See guide §7. |
| A8 | **Business registration (PH)**: DTI sole proprietorship + BIR | Legal invoices, PayPal/PayMongo verification | Nash | Below ₱3M gross a year, the 8% flat tax option applies. Since 30 Jun 2024 you must issue *invoices* (EOPT rules), not official receipts. Get a CPA once. |

After A3–A6, set the environment variables in your host (full list in `.env.example`):

```
DATABASE_URL=postgresql://...            (A3)
PUBLIC_BASE_URL=https://app.yourbrand.com
ADMIN_PASSWORD=<long random>
SESSION_SECRET=<openssl rand -hex 32>
OPERATOR_TIMEZONE=Asia/Manila
ANTHROPIC_API_KEY=sk-ant-...             (A5)
RESEND_API_KEY=re_...                    (A6)
ALERT_EMAIL_FROM=AI Front Desk <alerts@yourbrand.com>
CRON_SECRET=<random>
OPERATOR_ALERT_EMAIL=<your email>        (told when a PH client's phone goes offline)
META_APP_ID / META_APP_SECRET / META_VERIFY_TOKEN   (A7)
# Philippines (Part B)
HTTPSMS_WEBHOOK_SIGNING_KEY=<random>     (B2)
SEMAPHORE_API_KEY=...                    (B3)
SEMAPHORE_SENDER_NAME=<your approved name>
# International (Part D)
TWILIO_ACCOUNT_SID / TWILIO_AUTH_TOKEN   (D1)
```

Then deploy and run `npx prisma db push` once against the production database (guide §3.4).

---

## Part B. Philippines setup (your accounts)

### B1. Facebook Page messaging (the lead product)

Uses the same Meta app as A7. For each PH client you need **admin access to their Facebook Page**. Ask them to add your Facebook profile as a Page admin, or add your Business Manager as a partner.

1. In the dashboard, open the client and paste the **Facebook Page ID** and a **long-lived Page access token** (guide §7.3).
2. Messenger replies start immediately. Messenger has no per-message fees, and replies inside 24 hours of the customer's last message are free.
3. The `{messenger}` placeholder in texts becomes `https://m.me/<PageID>`, so missed callers can jump to Messenger.

### B2. httpSMS (the client's Android phone becomes the SMS gateway)

httpSMS is an open-source Android app plus API. Its free plan covers 200 SMS/month; Pro is $10/month for 5,000; a 10K plan is $20/month ([pricing](https://freetier.co/directory/products/httpsms)). Texts go out over the client's own SIM, so the carrier cost is the client's unlimited-text promo.

**Your part (once):**
1. Generate one random string to use as the signing key (e.g. `openssl rand -hex 24`) and set it as `HTTPSMS_WEBHOOK_SIGNING_KEY` in your host.

**For each PH client (15 minutes, at their shop):**
1. Create an httpSMS account at **httpsms.com** for the client, with a client-specific Google login or email. A separate account per client keeps their messages separate and their free quota their own.
2. On the client's Android phone (Android 8+, ideally a dedicated shop phone), install **httpSMS** and sign in with that account. Grant SMS, Phone and Call-log permissions (needed for missed-call events).
3. **Battery:** Settings › Apps › httpSMS › Battery › **Unrestricted**. On Xiaomi/Oppo/Vivo/Realme, also enable Autostart and lock the app in recents. Keep the phone plugged in.
4. In the httpSMS web dashboard › **Settings**:
   - Copy the **API key**.
   - **Webhooks › Add**: URL `https://app.yourbrand.com/api/webhooks/httpsms`, signing key = your `HTTPSMS_WEBHOOK_SIGNING_KEY` (or a client-specific one), and tick: `message.phone.received`, `message.call.missed`, `message.send.failed`, `message.send.expired`, `phone.heartbeat.offline`, `phone.heartbeat.online`.
5. In your dashboard › client › **5 · Connections**: choose **"Client's own Android phone (httpSMS app)"**, enter the shop number (e.g. `0917 123 4567`) and paste the API key. Paste the client-specific signing key too, if you made one.
6. **Load the SIM** with an unlimited-text promo (Globe/TM/Smart/TNT/DITO all sell them) and keep a small balance. If the SIM runs out, texts fail. You'll see it in the dashboard, and the owner gets the offline alert if data stops.

### B3. Semaphore (owner alerts to Philippine mobiles)

1. Sign up at **semaphore.co** and buy credits. ₱0.56 per 160-character text ex-VAT; each alert is 1–3 texts.
2. **Sender names:** Account › Sender Names. Register your own brand (e.g. `FRONTDESK`) as the default, and optionally one per client (max 11 characters, e.g. `GANDASALON`). Approval takes a few days. Until then, Semaphore's default sender is used.
3. Set `SEMAPHORE_API_KEY` and `SEMAPHORE_SENDER_NAME` in your host. Put a client's own sender name in **6 · Owner alerts › Semaphore sender name**.
4. Semaphore is one-way. Customers never see it, and nobody can reply to it.

### B4. Self-test before the first client (do it with your own phone)

1. In the dashboard create a client called "Nash Test", country **Philippines**, with your own Android phone and SIM via httpSMS (B2). Use a *different* number as the owner mobile (or tick email alerts only).
2. From a second phone, call your test number and let it ring out. Within ~10 seconds you should get: *"Hi po! … Sorry we missed your call! … Reply STOP to opt out. Privacy: …"*
3. Reply "magkano po?" and check that the AI answers from the price list.
4. Reply "can I talk to a real person". The AI pauses, and the owner alert arrives by Semaphore and email.
5. Reply "TIGIL". You get one unsubscribe confirmation, and nothing more after that.
6. Turn on airplane mode for a little over an hour. httpSMS only reports a phone as offline after about an hour without a heartbeat, so the "shop phone is OFFLINE" email and SMS arrive then, not sooner. Turn airplane mode off and check that you get the "back online" email.
7. Message the test Facebook Page and check that the Messenger reply arrives.
8. In the dashboard › conversations, check that every message shows **sent** (not failed).

If step 2 fails, check in order: the httpSMS app shows the phone online; the webhook URL is exactly `PUBLIC_BASE_URL/api/webhooks/httpsms`; the signing key matches; the number in the dashboard matches the SIM; your host logs show `[httpsms]` lines.

---

## Part C. Onboarding a Philippine client (30–45 minutes, in person)

1. **Pick the niche** and start from its brain pack (salon, dental/clinic, aircon/repair = `05-home_services` or `09-repair`, resorts/food = `02-bakery`). The `/demo` page has a ready **Philippines Salon & Nail Spa** demo (Ganda Lounge, peso prices, Taglish), and the "try it with your business" form now accepts the Philippines.
2. **Collect:** price list in pesos (exact, including "from ₱1,500" ranges), FAQs (GCash/Maya/cash, parking, deposit, walk-ins), hours, address with landmark ("beside Jollibee"), booking link (Google Form, Calendly or Facebook "Book Now"), the owner's personal mobile and email.
3. **Ignored numbers:** ask "Sino pa ang tumatawag o nagte-text sa number na ito na hindi customer?" (who else calls or texts this number who isn't a customer?) and list family, staff and suppliers.
4. **Privacy notice:** publish the client's notice (template in C1) on their Facebook Page "About › Privacy" or a free page (Google Sites/Carrd), and paste the link into **Privacy notice link**.
5. **Templates:** set the missed-call text in their voice, e.g.
   *"Hi po! {business} here. Sorry we missed your call! Paano po namin kayo matutulungan? Book here: {link} or message us: {messenger}"*
6. Connect Messenger (B1) and the phone (B2), then run the B4 test with the owner watching. That is your "aha" moment.
7. **Train the owner (5 minutes):** how to open the dashboard conversation from an alert, how to tap **Pause AI** before replying by hand, and to keep the phone charging, on data and loaded.
8. **Agreement:** sign the service agreement plus the data-processing clause (C2) and collect the first payment.

### C1. Privacy notice template for clients (Data Privacy Act)

> **Privacy Notice, [Business name]**
> We collect your name, mobile number, messages and booking details when you call, text or message us on Facebook, so that we can answer your questions and book your appointment. Our assistant is partly automated (AI) and our staff can see your conversation. We use service providers for this (messaging, hosting and AI providers, and [Your agency name] as our system administrator), who process your data only on our instructions. We keep conversations for up to 12 months, then delete them. You can ask us to show, correct or delete your data, or object to it being processed, at any time: message us or email [email]. Reply STOP to any text to stop messages. If you have concerns, you may contact the National Privacy Commission (privacy.gov.ph).
> Data Protection Officer: [Owner name], [email / mobile]

### C2. Your obligations as the processor (short version)

- **You are a Personal Information Processor (PIP)** for each client, so you need a written outsourcing / data-sharing agreement with them (DPA IRR Sec. 43–45): process only on their instructions, keep data secure, delete on termination, and tell them about any breach immediately. They must notify the NPC **within 72 hours** of discovering a qualifying breach.
- **NPC registration** is mandatory for organisations with 250+ employees, or that process sensitive personal information (e.g. health data) of 1,000+ people, among other cases ([NPC Circular 2022-04](https://privacy.gov.ph/wp-content/uploads/2023/05/Circular-2022-04.pdf)). Most salons won't hit this. **Dental and medical clinics might**, because patient health details count as sensitive. Tell clinic clients to check, and keep health questions out of the AI ("please call us for anything medical") via the owner instructions.
- **Data retention** defaults to 365 days and is auto-purged by the daily cron. Lower it in "Data retention" if a client asks.
- **Access/erasure requests:** use the contact's export/delete actions in the dashboard (guide §12).

---

## Part D. International setup (US / UK / AU / EU)

The existing guide covers this in detail (§5 Twilio, §6 country rules, §7 Meta, §8 alerts). The checklist, with the December 2026 corrections from the research report:

1. **D1 Twilio account.** Sign up and upgrade (add billing). **Before your first US client, ask Twilio support in writing** whether a Philippines-headquartered business can be the ISV for A2P 10DLC. Its ISV guide excludes businesses "headquartered outside US/CA/EU/UK/AU", and it's unclear whether that means you or your clients. Options if the answer is no: (a) have each US client own their Twilio account and add you as a user, (b) a US LLC, or (c) **start with AU/UK**, which avoids 10DLC.
2. **D2 Per-client subaccount** (guide §5.1) so one client's problem can't suspend everyone.
3. **D3 Numbers:** US local number + **10DLC brand + campaign** per client (needs a per-client privacy page, terms and the opt-in wording; new rejection codes apply from 9 Dec 2026). UK/AU numbers need a **regulatory bundle** (proof of address). Allow 1–3 weeks.
4. **D4 Call forwarding:** follow runbook Step 0. Record the current divert first (`*#61#`, `*#62#`, `*#67#`) because a new divert replaces the client's voicemail outside the US. GSM `*61*`/`*62*`/`*67*` codes work on T-Mobile/AT&T and most UK/AU networks; Verizon uses `*71` + number.
5. **D5 Compliance switches (already in code):** US/CA texts include "Msg & data rates may apply" wording on HELP/START; local opt-out words per country; quiet hours per country. For **US 10DLC**, set the client's **First-text footer** to `Reply STOP to opt out.` (the field now exists for every country). For EU clients, keep the "virtual assistant" disclosure on (EU AI Act Art. 50, since 2 Aug 2026).
6. **D6 Payments:** PayPal Business subscriptions (all-in ≈ 7.4% + $0.30 when PayPal converts to PHP; withdraw USD to a USD bank account to avoid the 3% spread) and **Wise** for annual prepay and bank transfers.
7. **D7 Self-test:** guide §16 and the 12-point QA in the Remote Setup Runbook.

---

## Part E. Pricing

### E1. Philippines (₱, VAT-exclusive if you register for VAT)

| Plan | Price/month | What's included | Your running cost per client |
|---|---|---|---|
| **Messenger Desk** | **₱1,499** | AI replies on Facebook Messenger + Instagram DMs, comment-to-DM ("PM sent po!"), owner alerts, monthly report | AI usage (track it in month 1) + ~₱20 Semaphore alerts |
| **Front Desk** ⭐ target | **₱2,499** | Messenger Desk + missed-call text-back + 2-way AI texting from their own number + one follow-up | + httpSMS (free up to 200 SMS; $10/mo above) + AI. The SIM promo is the client's cost. |
| **Front Desk Pro** | **₱3,999** | Front Desk + up to 2 branches/phones, weekly report, monthly price-list/FAQ updates, priority support | 2× the above |
| Setup fee | **₱2,500** one-time (waived for your first 3 pilot clients, in exchange for a testimonial and a referral) | Brain pack, privacy notice, phone setup, owner training | Your time |

Pilot offer: **first month free, then ₱1,999/month for 3 months** on Front Desk, in exchange for permission to quote them and share real numbers ("caught 23 missed customers in 30 days").

Why these numbers: they sit inside the ₱1,500–4,000 band local SMBs accept, the target plan is mid-band, and almost all the cost is AI usage, because the client's SIM carries the texts. Check AI spend per client after the first month. If a heavy Messenger client costs more than ~₱500/month in AI, move them to Pro.

### E2. International (proposed in the Dec 2026 research report; still your call)

| Market | Starter | Growth ⭐ | Pro (adds 300 AI voice min) | Go-live fee (charged only when texting works) |
|---|---|---|---|---|
| US (USD) | 149 | 249 | 399 | 99 (Pro 299) |
| Canada (CAD) | 199 | 349 | 569 | 139 |
| UK (GBP, ex-VAT) | 99 | 179 | 329 | 79 |
| Ireland / France (EUR, ex-VAT) | 149 | 239 | 379 | 99 |
| Australia (AUD, ex-GST) | 179 | 329 | 599 | 149 |
| New Zealand (NZD, ex-GST) | 199 | 379 | 699 | 169 |

Plus **DM Desk** (Messenger/IG only, no phone) at $99 / £79 / A$149 / €95, a pause plan at $49 / £39 / A$69, and annual billing at 10× monthly. Skip Germany for now (thin margins). The Pro voice tier isn't built yet, so sell Starter/Growth until it is.

---

## Part F. What only you can do (checklist)

**This week (Philippines):**
- [ ] Merge the pull request (or tell me to), then deploy (A2–A6) and paste the env vars
- [ ] Create the Meta app and start Business Verification (A7)
- [ ] Create a Semaphore account, buy ₱500 of credits, request a sender name (B3)
- [ ] Create an httpSMS account and install it on your own Android phone, then run the self-test (B4)
- [ ] Register DTI + BIR if you haven't (A8)
- [ ] Decide PH prices (E1) and how you'll collect payment (GCash/Maya/bank, or PayMongo links)
- [ ] Book 5 face-to-face demos with salons/clinics/aircon shops near you using the `/demo` Ganda Lounge preset

**In parallel (international, slow approvals):**
- [ ] Twilio account + the written ISV question to Twilio support (D1)
- [ ] Decide first international market (AU/UK recommended over US until Twilio answers)
- [ ] PayPal Business + Wise accounts (D6)
- [ ] Decide international prices (E2)

**Sources:** [Semaphore API docs](https://api.semaphore.co/docs) · [Semaphore pricing](https://www.semaphore.co) · [httpSMS docs](https://docs.httpsms.com) · [httpSMS webhooks](https://docs.httpsms.com/webhooks/introduction) · [Viber bot commercial model](https://help.viber.com/hc/articles/15247629658525-Bot-commercial-model) · [NPC Circular 2022-04](https://privacy.gov.ph/wp-content/uploads/2023/05/Circular-2022-04.pdf) · research report `research/reports/Foolproof missed call offering.md` (Twilio ISV guide, prices, PayPal fees, PH tax).
