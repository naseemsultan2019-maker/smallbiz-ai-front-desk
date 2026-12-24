# AI Front Desk for Small Businesses

Multi-tenant SaaS that answers every lead for small businesses in the US, UK, AU, NZ, IE, CA, EU and the Philippines. One install serves all your clients.

- **Philippines mode:** the client's own Android phone (httpSMS app) catches missed calls and texts back from their real number, Semaphore sends owner alerts, Messenger is the lead channel, Taglish replies, peso prices, Data Privacy Act opt-out and privacy footer. See [the launch guide](./docs/LAUNCH_GUIDE_PH_AND_INTERNATIONAL.md).

- **Missed-call text-back** (Twilio): rings the owner first, then texts the caller if nobody picks up. Handles after-hours calls, per-caller cooldowns, and duplicate or withheld calls.
- **2-way AI SMS:**
  - Answers price, availability, shipping, hours, location and booking questions using only the client's own catalog and FAQ.
  - Qualifies the lead and hands hot or upset leads to the owner with a 3-bullet alert (SMS, WhatsApp, email), with tap-to-call.
  - Sends one polite follow-up to warm leads, outside quiet hours.
- **Messenger and Instagram DMs:**
  - Strict 24-hour window.
  - The AI pauses when the owner replies by hand.
  - Handles photos, stickers and voice notes.
- **Comment-to-DM:** keyword comments ("hm", "price?") get a varied public reply plus an instant private DM.
- **Safety:**
  - Grounded-pricing guardrail ($/£/€/₱): no invented prices or discounts, ever.
  - Prompt-injection defence, spam, auto-responder and bot-loop detection, rate limits, abuse handling.
  - STOP/HELP/START per client with country wording.
  - GDPR export, erase and retention.
- **Admin dashboard:**
  - Create a client in under 3 minutes, including pasting a messy price list and letting AI structure it.
  - Live unified inbox with a per-lead AI toggle.
  - ROI stats and a monthly "Value Report" in the client's currency.
  - Operator clock in Asia/Manila.
- **`/demo` pitch simulator:**
  - Build a live demo of a prospect's own business in seconds.
  - Phone mock with missed call, SMS and Messenger.
  - Owner-alert preview and a lost-revenue slider.

## Quick start

```bash
npm install
cp .env.example .env
npm run db:push
npm run db:seed
npm run dev        # http://localhost:3000/demo  and  /admin (password = ADMIN_PASSWORD)
```

No API keys are needed to try it. A deterministic offline responder answers from catalog and FAQ. Add `ANTHROPIC_API_KEY` to use Claude (`claude-haiku-5-5` by default, with one retry on `claude-sonnet-5-5` if Haiku's answer can't be used).

## Scripts

| Command | What it does |
|---|---|
| `npm run dev` / `build` / `start` | Next.js |
| `npm run lint` / `typecheck` / `test` | ESLint, `tsc --noEmit`, Vitest (129 tests on an isolated DB) |
| `npm run test:postgres` | The same tests on Postgres. Needs `TEST_DATABASE_URL` pointing at an empty database with "test" in its name. |
| `npm run harness` | 34-case AI reliability harness with pass/fail scoring (works offline or with a real model) |
| `npm run db:seed` | Demo clients (US boutique, UK dental clinic, AU home repair, US bakery, PH salon) with ~6 weeks of activity |
| `npm run import:brain-packs -- --dir <seed dir>` | Import niche brain packs (10 niches × 7 locales) as clients |
| `npm run cron:followups` | Run the timed jobs once (VPS cron). Or set `SCHEDULER_MINUTES=30` and the server runs them itself. Vercel uses `vercel.json`. |

## Docs

- **[docs/ZERO_COST_LAUNCH.md](./docs/ZERO_COST_LAUNCH.md):** put it online and run a first pilot for ₱0: accounts, steps, limits, and when paying becomes unavoidable.
- **[DEPLOYMENT_AND_ONBOARDING.md](./DEPLOYMENT_AND_ONBOARDING.md):** production deploy (Vercel or VPS, Postgres), Twilio and Meta setup, country SMS rules (A2P 10DLC, UK/AU/EU), onboarding a client, demo script, compliance, troubleshooting, and what is and isn't verified live.
- **[docs/LAUNCH_GUIDE_PH_AND_INTERNATIONAL.md](./docs/LAUNCH_GUIDE_PH_AND_INTERNATIONAL.md):** step-by-step launch for both markets: accounts to create, the Philippine version (client's own Android phone via httpSMS, Semaphore alerts, Messenger first, Data Privacy Act), and pricing in pesos and USD/GBP/AUD/EUR.
- **[docs/EDGE_CASE_AUDIT.md](./docs/EDGE_CASE_AUDIT.md):** 50 failure modes, race conditions and real-world small-business edge cases, and how each is handled.

## Stack

- Next.js 15 (App Router) with React 19, Tailwind 4 and TypeScript (strict).
- Prisma: SQLite in dev, Postgres in production. `scripts/prisma.mjs` picks the right one from `DATABASE_URL`.
- AI: Anthropic SDK (structured outputs) or OpenAI. Messaging: Twilio REST, Meta Graph API. Email: Resend.
- Testing: Vitest.

## Layout

```
src/app/            pages (admin, demo, login) and API routes (webhooks, admin, demo, cron)
src/lib/services/   sms, meta, ai-turn, handoff, followup, roi, gdpr, tenants, conversation
src/lib/ai/         providers, prompt, guardrails, media, harness
src/lib/            phone (E.164), regions (country profiles), time (hours/quiet hours), compliance, abuse
prisma/             schema + seed
scripts/            ai-harness, import-brain-packs, run-followups
tests/              unit + integration (signed webhooks, stubbed providers)
```
