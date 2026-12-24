# Launch for ₱0

Last updated 24 Dec 2026. This puts the app online and runs a first local pilot without paying for anything and without Meta business verification. The same installation later serves US, UK and Australian clients: you add paid services to it, you don't rebuild it.

<edge_case_audit>

What can go wrong on free plans, and what covers it:

1. **The free host falls asleep after 15 quiet minutes** and takes about a minute to wake. httpSMS waits only 5 seconds, so a missed call could be lost. The keep-awake ping in step 5 prevents this. Don't skip it.
2. **The free database has a monthly limit on running time.** The ping never touches the database, and the timer runs every 30 minutes, not every few.
3. **The free AI has a daily limit.** After that, the built-in responder answers from the client's price list and FAQ until the next day. It handles prices, hours, bookings and "can I talk to someone", and passes the rest to the owner.
4. **200 texts a month on httpSMS counts both directions**, and owner alerts sent from the shop phone. That is roughly 40 conversations of 5 messages. When it runs out, missed callers get no text.
5. **The shop phone is off, out of load or killed by its battery saver.** The client's page shows it as offline about an hour later. You get an email only if step 7 is done.
6. **The owner's alert number must not be the shop SIM.** The form refuses it.
7. **No free plan comes with a guarantee.** Tell the pilot client it is a pilot, and move to paid hosting before you charge for it.

</edge_case_audit>

## What costs nothing, and what doesn't

| Piece | Free option | The limit that matters |
|---|---|---|
| Hosting | [Render free web service](https://render.com/docs/free) | Sleeps after 15 idle minutes; 750 hours a month, enough for one app running all month |
| Database | [Neon free](https://neon.com/pricing) | 1 GB, 100 compute hours a month. Don't use Render's free Postgres: it is deleted after 30 days |
| AI | [Groq free](https://console.groq.com/docs/rate-limits), or no key at all | Around 100 replies a day at the time of writing. Your exact limits are in the Groq console |
| Calls and texts | [httpSMS free](https://freetier.co/directory/products/httpsms) on the client's Android phone | 200 messages a month per account, both directions |
| Keep-awake ping | [cron-job.org](https://cron-job.org) | None that matters here |
| SMS load | The client's own unlimited-text promo | The client pays for their SIM, as they already do |

You need: an email address, a GitHub login (you have one), an Android phone with a SIM for testing, and a second phone to call it from.

## Set it up (about an hour)

### 1. Database
1. Sign up at **neon.com** and create a project. Pick the **Singapore** region.
2. Open **Connect**, turn **Connection pooling off**, and copy the address that starts with `postgresql://`.
3. Add `&connect_timeout=15` to the end, so the first query after a quiet spell doesn't give up early.

### 2. AI key
Sign up at **console.groq.com** and create an API key. You can skip this and add it later. Groq says it [doesn't keep your data by default](https://console.groq.com/docs/your-data), apart from possible logs of up to 30 days for abuse checks, which you can turn off in its data controls. Turn that off before a real client's messages go through it.

### 3. Hosting
1. Merge the open pull requests on GitHub first, newest to oldest (3, then 2, then 1), so `main` has this version. Then set `main` as the default branch under **Settings › General**, and make the repository private at the bottom of that page. Render can still read it once you give it access.
2. Sign up at **render.com** with your GitHub login. Choose **New › Blueprint** and pick this repository and the `main` branch. Render reads `render.yaml`.
3. Fill in the three values it asks for: `DATABASE_URL` (step 1), `ADMIN_PASSWORD` (12 or more characters that you use nowhere else) and `OPENAI_API_KEY` (step 2). Without a Groq key leave the last one empty; if Render insists on a value, do step 2 first.
4. Wait for the first deploy. Your address is shown at the top, like `https://ai-front-desk-xxxx.onrender.com`.

If Render asks for a card, check that the plan still says **Free** before going on.

### 4. Check it
Open `/admin` on your address, log in, and open **Setup check**. Address, password, session and database should say **Working**. The follow-ups line turns to Working a few minutes after the start. AI says Working if you added the key.

Open `/demo` and play a missed call with the Philippines salon. This is what you show prospects.

### 5. Keep it awake
At **cron-job.org**, create a job for `https://YOUR-ADDRESS/api/health`, every **10 minutes**. Do this before connecting a phone.

### 6. Connect your own phone as a test client
1. In the dashboard choose **New client**: country Philippines, your test phone as the shop phone, and a *different* number as the owner's mobile. Fill in a few prices, the opening hours, the average sale in pesos and the monthly fee.
2. Set up httpSMS as in the [launch guide, part B2](./LAUNCH_GUIDE_PH_AND_INTERNATIONAL.md). The webhook address is on the client's page. The signing key is `HTTPSMS_WEBHOOK_SIGNING_KEY` in Render › **Environment**.
3. Tick only **SMS** for owner alerts. Without Semaphore, alerts go out from the shop phone.
4. Call the shop phone from the second phone and let it ring out. The text should arrive within seconds.
5. Open the client's page. **Shop phone** should say Working. If it says the signing key doesn't match, copy the key again.
6. Press **Send the owner a test alert**, then finish the self-test in part B4 of the launch guide. Skip its Semaphore and Messenger steps.

### 7. Optional: email alerts
Create a free **resend.com** account and set `RESEND_API_KEY` and `OPERATOR_ALERT_EMAIL` in Render. Until you own a domain, expect Resend to deliver only to the address you signed up with. That is enough for "the shop phone is offline" emails to you. Set `ALERT_EMAIL_FROM` to `AI Front Desk <onboarding@resend.dev>`.

## Run a pilot

- **Pick a business that misses calls because its hands are busy**, with a price list and an Android phone on the counter. Salons, repair shops and dental clinics fit. With clinics, keep health questions out of the AI.
- **Show the demo with their name and prices.** Use "Use the prospect's own business" on `/demo`.
- **Agree in writing** that it is a free pilot, how long it runs, and what happens after. Ask for a testimonial and permission to use their numbers. That proof is what US, UK and Australian prospects will ask for.
- **Connect it in person** (part C of the launch guide). Use a separate httpSMS account per client, so each has their own 200 texts.
- **Watch the first week daily.** Every question the AI passes to the owner is a missing line in the price list or FAQ.

Messenger can wait. It needs a Meta app, and Meta's review before it can serve Pages that aren't yours.

## When paying becomes unavoidable

Pay for these from the first client's money, in this order. Prices are from December 2026; check them again before you buy.

| When | What | Cost |
|---|---|---|
| The first client pays | Render paid web service, so it never sleeps | $7 a month |
| A client passes about 40 conversations a month | httpSMS Pro for that client | $10 a month for 5,000 messages |
| Groq's daily limit is reached often | Anthropic or Groq pay-as-you-go | Small, per reply |
| Clients want Messenger or Instagram | Meta business verification and app review | No fee that we know of, but it takes registration papers and time |
| Database passes its free limit | A paid Neon or Render database | From about $6 a month |
| **The first US, UK or Australian client** | A Twilio number and per-text fees, plus US text registration (A2P 10DLC) | Paid. There is no free route |

**Why abroad can't be ₱0:** texting customers in the US, UK or Australia as a business goes through a provider like Twilio. A trial account only texts numbers you have verified, and automated business texts from an ordinary SIM get blocked by US carriers. Ask for the setup fee and first month up front, and use that to pay for Twilio. Before you promise a US start date, get Twilio's written answer on whether it accepts your business from the Philippines.

You can still **demo** to clients abroad for ₱0 today: `/demo` has US, UK and Australian businesses.

## If something doesn't work

| What you see | What to do |
|---|---|
| The first page load takes a minute | The app was asleep. Check that the cron-job.org job runs. |
| Setup check: database or build error about `DATABASE_URL` | Copy the Neon address again, with pooling off. |
| Client page: "Nothing received from the phone yet" | Check the webhook address in httpSMS, and that `message.call.missed` and `message.phone.received` are ticked. |
| Client page: signing key doesn't match | Copy `HTTPSMS_WEBHOOK_SIGNING_KEY` from Render into httpSMS again. |
| Missed call logged, no text | Open the conversation: a failed text shows the phone's reason, usually load or signal. |
| Replies sound basic | The AI key is missing or its daily limit is used up. Setup check says which. |
| A new version fails to build with "data loss" | The live version keeps running. Don't force it; ask for help with the change. |

## What has been tested

129 automated tests pass on SQLite and Postgres, plus 34 conversation checks on the built-in responder. The production build was run from start to finish on Postgres: missed call, text-back, three quick texts answered once, a Taglish booking, and the owner's alert. The httpSMS service was a stand-in.

**Not tested yet:** a real phone through httpSMS, a real deploy on Render and Neon, and Groq with a real key. Steps 4 to 6 are that test.
