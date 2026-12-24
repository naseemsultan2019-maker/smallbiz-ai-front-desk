# Edge-case audit

This is the list of failure modes, race conditions and real-world small-business situations the platform is built to handle. Each item names where it's handled in code and, where applicable, which automated test covers it.

## Telephony / missed calls
| # | Edge case | Handling |
|---|-----------|----------|
| 1 | Twilio retries the same status callback (network blip, 5xx) | `CallEvent.callSid` is unique; the text-back is sent only when `textSent=false`, and the row update is a conditional `updateMany` so two concurrent retries can't both send. |
| 2 | Same caller rings 3 times in a row (very common when nobody answers) | Per-tenant `cooldownMinutes` checks the last missed-call text **and** any outbound SMS to that number. Skips are logged with `skipped="cooldown"`. |
| 3 | Statuses `no-answer`, `busy`, `failed`, `canceled` (caller hung up before timeout) | All count as missed. `completed` with a real dial duration means answered, so nothing is sent. |
| 4 | Call comes in after hours or on a closed day | Not forwarded. A short voice greeting plays, then the after-hours SMS template goes out. Overnight ranges (18:00–02:00) are supported. |
| 5 | Owner's forwarding phone has voicemail that "answers" the call | `ringTimeoutSeconds` is kept below typical voicemail pickup (20s default), and the `<Dial>` action's `DialCallStatus` is used rather than the parent call status. |
| 6 | Caller ID blocked, `anonymous`, or not a valid number | The number is normalized; if it isn't a real E.164 number, no SMS is attempted and `skipped="invalid_number"` is logged. |
| 7 | Caller previously texted STOP | Hard opt-out table is checked before *every* SMS (`sendOutbound` is the single choke point). |
| 8 | Landline caller (SMS undeliverable) | The Twilio error is recorded on the message (`status=failed`). The webhook still returns 200 so Twilio doesn't retry forever. |
| 9 | Forged webhook calls from the internet | `X-Twilio-Signature` HMAC is validated against `PUBLIC_BASE_URL` + path using the tenant's (or global) auth token, with a timing-safe compare. |
| 10 | Number not mapped to any tenant | Polite generic TwiML and no SMS. Logged. |

## Two-way SMS
| # | Edge case | Handling |
|---|-----------|----------|
| 11 | `STOP`, `stop.`, ` Stop!`, `UNSUBSCRIBE`, `CANCEL`, `END`, `QUIT` | Exact whole-message match after normalizing, so "don't stop texting me" is **not** an opt-out. One confirmation text is sent (CTIA-allowed). Then silence. |
| 12 | `START` / `UNSTOP` after opting out | The opt-out is removed and a confirmation is sent. |
| 13 | `HELP` / `INFO` | A business-specific help line is sent with the owner's contact. Works even while opted out, which carriers require. |
| 14 | Duplicate inbound delivery (same MessageSid) | `Message.externalId` is unique, so the duplicate is ignored. |
| 15 | Customer texts while the thread is paused for handoff | The message is recorded, no AI reply goes out, and the owner sees it in the live monitor. |
| 16 | AI provider down, slow, rate-limited, refuses, or returns invalid JSON | 20s timeout and one retry, then the **deterministic fallback responder** answers from the catalog/FAQ. The customer always gets a reply. |
| 17 | The AI invents prices | The prompt forbids it and only catalog items are rendered. The fallback only ever quotes catalog rows. |
| 18 | The AI misses an obvious "call me" / angry / ready-to-buy message | A rule-based handoff detector runs on every message and ORs with the AI's decision. |
| 19 | Overlong AI reply (SMS cost blowup) | Replies are clamped per channel (480 chars SMS) at a sentence boundary. |
| 20 | MMS/photo with empty body | Recorded as "[media]". The AI is asked to acknowledge it, and the owner can see it. |
| 21 | Customer emoji-only / "ok" / "thanks" | Treated as a normal turn. Lead temperature stays cold and no follow-up is scheduled. |

## Owner handoff alerts
| # | Edge case | Handling |
|---|-----------|----------|
| 22 | One alert channel fails (bad email, WhatsApp template not approved) | Each channel is attempted independently. `deliveredVia` and `errors` are stored per alert. SMS is the default. |
| 23 | Repeated handoff triggers in the same thread | The AI is already paused after the first one, so there are no repeated alerts. The owner re-enables AI from the dashboard. |
| 24 | Owner has no phone/email configured | The alert is still stored and shown in the dashboard. The error is recorded. |
| 25 | Tap-to-call | Alerts include the raw E.164 number (auto-linked by phones) plus `tel:` and `sms:` links. Email has clickable links. |

## Follow-ups
| # | Edge case | Handling |
|---|-----------|----------|
| 26 | Customer replies before the follow-up fires | Any inbound message clears `followUpDueAt`. |
| 27 | Follow-up due during quiet hours (21:00–08:00 local) | Rescheduled to the end of quiet hours in the **tenant's** timezone (DST-safe via luxon). |
| 28 | Cron runs twice concurrently | Each conversation is claimed with a conditional `updateMany` (`followUpSentAt IS NULL`), so only one runner sends. |
| 29 | Customer opted out or thread paused or AI disabled meanwhile | Skipped. |
| 30 | Meta thread past 24h | Skipped (never sends outside the standard window). |
| 31 | Never more than one follow-up | `followUpSentAt` is set permanently for the thread. |

## Meta (Messenger / Instagram)
| # | Edge case | Handling |
|---|-----------|----------|
| 32 | Forged webhook | `X-Hub-Signature-256` HMAC-SHA256 of the **raw** body with a timing-safe compare. Requests are rejected when the secret is missing in production. |
| 33 | Verification handshake | `hub.mode=subscribe` + matching `hub.verify_token` returns `hub.challenge`, otherwise 403. |
| 34 | Our own sends echo back (`is_echo`) | Ignored when `app_id` equals our app or the `mid` is one we sent, so the bot never loops. |
| 35 | Owner replies by hand in Business Suite / IG app | The echo comes from a different app or no app id, so the AI is **paused** for that thread and the owner's message is logged. |
| 36 | Message batches (several entries/messages in one POST) | Every entry/event is processed and each is isolated in try/catch, so one bad event can't drop the rest. 200 is always returned to Meta quickly. |
| 37 | Reactions, reads, deliveries, postbacks, stickers/attachments | Read/delivery/reaction events are ignored. Attachments are recorded as "[attachment]". Postbacks are treated as text with their title. |
| 38 | 24-hour window | `lastCustomerMessageAt` is tracked. Every proactive Meta send outside 24h is **blocked** and logged (`status=blocked`). |
| 39 | Comment from the page itself (owner replying publicly) | Ignored. |
| 40 | Same comment delivered twice / edited | `CommentEvent.commentId` is unique, so it's processed once. Edits (`verb=edited`) are ignored. |
| 41 | Public reply looks robotic | The bot rotates through tenant-defined variations without repeating the last one. |
| 42 | Private Reply limits (one per comment, within 7 days) | One private reply per comment id, sent immediately. Failures are recorded on the CommentEvent. |
| 43 | Instagram vs Facebook payload shapes | Separate parsers for `object=page` (feed/messaging) and `object=instagram` (comments/messaging). |
| 44 | Page token expired | The Graph error is recorded on the message and visible in the dashboard. Nothing crashes. |

## Multi-tenant / data
| # | Edge case | Handling |
|---|-----------|----------|
| 45 | Routing | Twilio routes by the `To` number. Meta routes by Page ID / IG account ID. All are unique columns, so two tenants can't claim the same number or page. |
| 46 | Cross-tenant leakage | Every query is scoped by `tenantId`. Admin APIs check that the conversation belongs to the tenant. |
| 47 | Invalid timezone / malformed hours JSON from the form | Validated with zod on save. The runtime falls back to UTC/closed instead of crashing. |
| 48 | Demo traffic polluting ROI | Demo/sandbox conversations are flagged `isSandbox` and excluded from stats. Demo tenants never send real messages. |
| 49 | Admin panel exposure | Password login with an HMAC-signed, httpOnly, SameSite cookie. Middleware guards `/admin` and `/api/admin`. Webhooks are public but signature-verified. Cron is protected by `CRON_SECRET`. |
| 50 | Demo abuse (public page burning AI credits) | Per-IP rate limit on demo endpoints, plus an optional `DEMO_REQUIRE_LOGIN`. |


## Philippines mode (added Dec 2026)

The 17 Philippine-specific failure modes (duplicate/late httpSMS events, carrier short codes and alphanumeric senders, family numbers on a shared phone, Filipino opt-out words, first-text DPA footer, failed sends, phone offline alerts, owner alerts that must not text the shop phone, forged webhooks, paused clients, PH number formats, Semaphore's "TEST" quirk, missing Messenger/privacy links, peso price guardrail, Taglish) and the process-only risks (manual replies from the phone, carrier anti-spam, battery savers, dual SIM) are listed with how each is handled in [LAUNCH_GUIDE_PH_AND_INTERNATIONAL.md](./LAUNCH_GUIDE_PH_AND_INTERNATIONAL.md#edge_case_audit), and tested in `tests/integration/ph-android.test.ts`.

## Reliability pass (added 24 Dec 2026)

Tested in `tests/integration/reliability.test.ts`.

| # | Failure mode | How it's handled |
|---|---|---|
| 51 | httpSMS and Meta give up after 5 seconds, but an AI answer can take longer | The webhook stores the message and answers at once. The reply is written after the response. |
| 52 | A customer sends "hi", "magkano", "gel manicure?" as three texts | The app waits 4 seconds after each message and answers the whole burst once. If another message arrives while the AI is thinking, the draft is dropped and the newer turn answers everything. |
| 53 | The server restarts between receiving a message and answering it | The conversation is marked as owed a reply. The timer finds it after 2 minutes, claims it atomically and answers. After an hour it is left for the owner to see, because a late "How can we help?" confuses people. |
| 54 | It crashed after sending but before recording that | Recovery checks for a sent reply first, so nobody gets the same answer twice. |
| 55 | The owner replies by hand during the wait | The AI stays quiet. |
| 56 | One handoff switches the AI off for that customer for good | It resumes after 24 quiet hours (per client, 0 = never). Abuse stops, loop stops and manual switch-offs stay off. |
| 57 | Twilio accepts a text that the carrier then refuses | The status callback marks the message failed and un-counts the missed call. A failed owner alert is emailed to the owner and to you, once. |
| 58 | The client's line forwards to Twilio, which dials the client's line again | The app recognises the forwarding number and texts back instead of dialling. |
| 59 | The voice greeting promises a text that isn't sent (hidden number, opt-out, cooldown) | The greeting only mentions a text when one was sent. |
| 60 | A client has no booking link | The "book here" phrase is dropped from templates. A booking with a day or time goes straight to the owner to confirm. |
| 61 | "Bukas" means both "tomorrow" and "open" | "Bukas po ba kayo?" is an hours question; "bukas 3pm" is a time. |
| 62 | The free AI quota runs out mid-day | The built-in responder answers from the price list and FAQ, and the setup check shows the provider's error. |
| 63 | A keep-awake ping uses up a free database's hours | `/api/health` never touches the database. |

**Not covered:** if the free host is asleep when a call comes in, the first event can be lost. The keep-awake ping in [ZERO_COST_LAUNCH.md](./ZERO_COST_LAUNCH.md) is what prevents that.
