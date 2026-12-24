import { detectHandoffSignals, type HandoffReason } from "../../handoff-signals";
import type {
  AiProvider,
  AiReply,
  AiReplyInput,
  AiTenantContext,
  CustomerDetails,
  Intent,
  LeadTemperature,
  StructuredCatalog,
} from "../types";
import { EMPTY_DETAILS } from "../types";

/**
 * Deterministic, offline responder. It is used when no AI API key is set, when
 * the AI provider errors/times out, and in automated tests. It answers from the
 * tenant's catalog + FAQ with keyword matching, extracts lead details with regex
 * and applies the same handoff rules as the LLM providers.
 */

const STOPWORDS = new Set(
  "a an the is are am do does did you your yours we our us i me my to for of on in at and or but with can could would will what whats how much many any some this that it its be have has get got please hi hey hello there thanks thank about just want like need know tell".split(
    " ",
  ),
);

function tokens(text: string): string[] {
  return text
    .toLowerCase()
    .replace(/[^a-z0-9$\s]/g, " ")
    .split(/\s+/)
    .map((t) => t.replace(/^-+|-+$/g, ""))
    .filter((t) => t.length > 1 && !STOPWORDS.has(t))
    .map((t) => (t.length > 3 && t.endsWith("s") ? t.slice(0, -1) : t));
}

function overlapScore(query: string[], target: string): number {
  const targetTokens = new Set(tokens(target));
  let score = 0;
  for (const q of query) if (targetTokens.has(q)) score += q.length > 4 ? 2 : 1;
  return score;
}

const INTENT_PATTERNS: Array<[Intent, RegExp]> = [
  ["complaint", /\b(refund|complain|terrible|worst|unacceptable|angry|ridiculous|scam|broken|damaged|late)\b/i],
  ["human_request", /\b(real|live)\s+(person|human)|\b(speak|talk)\s+(to|with)\s+(a\s+)?(human|person|someone|owner|manager)|\bcall\s+me\b/i],
  ["booking", /\b(pa-?book|pa-?schedule|pa-?reserve|book|booking|appointment|appt|schedule|reserve|reservation|slot|opening|come\s+out|estimate|visit)\b/i],
  ["order", /\b(order|buy|purchase|checkout|cart|pickup|pick\s+up|take\s+it|want\s+it|i('|’)?ll\s+take)\b/i],
  ["shipping", /\b(ship|shipping|deliver|delivery|tracking|arrive|international)\b/i],
  ["pricing", /\b(price|prices|pricing|cost|costs|how\s+much|hm+|rate|rates|fee|fees|quote|charge|magkano|presyo|halaga|\$|₱)\b/i],
  ["availability", /\b(available|availability|in\s+stock|stock|sold\s+out|have\s+any|do\s+you\s+have|size|sizes|color|colour)\b/i],
  ["hours", /\b(anong\s+oras|sarado|bukas\s+(?:po\s+|pa\s+|ba\s+|na\s+)*(?:kayo|sila)|hours|open|close|closing|opening|today|tonight|weekend|sunday|saturday)\b/i],
  ["location", /\b(saan|nasaan|where|address|located|location|directions|parking|near)\b/i],
  ["greeting", /^\s*(hi|hey|hello|yo|good\s+(morning|afternoon|evening)|hiya)\b[\s!.?]*$/i],
];

export function detectIntent(text: string): Intent {
  for (const [intent, pattern] of INTENT_PATTERNS) if (pattern.test(text)) return intent;
  return /\?/.test(text) ? "general_question" : "other";
}

export function extractDetails(text: string, known: Partial<CustomerDetails>): CustomerDetails {
  const out: CustomerDetails = { ...EMPTY_DETAILS, ...known };
  const name = /\b(?:[Mm]y name is|[Tt]his is|I am|I'm|I’m|[Ii]m|[Nn]ame's|[Ii]t's)\s+([A-Z][a-zA-Z'-]+(?:\s+[A-Z][a-zA-Z'-]+)?)/.exec(text);
  if (name?.[1] && !/^(Interested|Looking|Ready|Here|Good|Fine|Not|So|Just|Sorry|Back|Still|Also|In|On|At|The|A|Wondering|Trying|Calling|Texting|Messaging)$/i.test(name[1].split(" ")[0] ?? "")) out.name = name[1];
  const tagalogName = /\b(?:[Aa]ko\s+(?:po\s+)?(?:si|ay\s+si)|[Ss]i)\s+([A-Z][a-zA-Z'-]+)(?=\s+(?:po\s+)?ito\b|\s*[.,!?]|\s*$)/.exec(text);
  if (tagalogName?.[1] && !out.name) out.name = tagalogName[1];
  const email = /[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/i.exec(text);
  if (email) out.email = email[0];
  const address = /\b\d{1,6}\s+[A-Za-z0-9.'\s]{2,40}\b(?:st|street|ave|avenue|rd|road|blvd|boulevard|dr|drive|ln|lane|way|ct|court|pl|place|pkwy|hwy)\b\.?(?:[,\s]+[A-Za-z\s]+)?/i.exec(
    text,
  );
  if (address) out.address = address[0].trim();
  const time =
    /\b(today|tonight|tomorrow|this\s+(?:morning|afternoon|evening|week|weekend)|next\s+week|(?:mon|tues|wednes|thurs|fri|satur|sun)day)\b(?:[^.?!]{0,20}?\b\d{1,2}(?::\d{2})?\s*(?:am|pm)\b)?|\b\d{1,2}(?::\d{2})?\s*(?:am|pm)\b/i.exec(
      text,
    );
  // "bukas" is "tomorrow", but "bukas ba kayo" is "are you open".
  const tagalogTime =
    /\b(?:bukas(?!\s+(?:po\s+|pa\s+|ba\s+|na\s+)*(?:kayo|sila))|mamaya(?:ng\s+(?:hapon|gabi))?|ngayong?(?:\s+(?:araw|hapon|gabi))?|sa\s+(?:lunes|martes|miy?erkules|huwebes|biyernes|sabado|linggo))\b(?:[^.?!]{0,20}?\b\d{1,2}(?::\d{2})?\s*(?:am|pm|ng\s+(?:umaga|hapon|gabi))\b)?/i.exec(text);
  if (tagalogTime && (!time || tagalogTime[0].length > time[0].length)) out.preferred_time = tagalogTime[0].trim();
  else if (time) out.preferred_time = time[0].trim();
  const budget = /\$\s?\d[\d,]*(?:\.\d{2})?(?:\s*-\s*\$?\d[\d,]*)?|\bbudget\s+(?:is\s+)?(?:around\s+)?\$?\d[\d,]*/i.exec(text);
  if (budget) out.budget = budget[0].trim();
  return out;
}

function findCatalogMatches(tenant: AiTenantContext, text: string) {
  const q = tokens(text);
  return tenant.catalog
    .map((item) => ({ item, score: overlapScore(q, `${item.name} ${item.category} ${item.description}`) }))
    .filter((m) => m.score > 0)
    .sort((a, b) => b.score - a.score)
    .map((m) => m.item);
}

function findFaq(tenant: AiTenantContext, text: string) {
  const q = tokens(text);
  let best: { faq: AiTenantContext["faqs"][number]; score: number } | null = null;
  for (const faq of tenant.faqs) {
    const score = overlapScore(q, faq.question) * 2 + overlapScore(q, faq.answer);
    if (score > 0 && (!best || score > best.score)) best = { faq, score };
  }
  return best && best.score >= 2 ? best.faq : null;
}

function faqByTopic(tenant: AiTenantContext, topic: RegExp) {
  return tenant.faqs.find((f) => topic.test(f.question) || topic.test(f.answer)) ?? null;
}

function cta(tenant: AiTenantContext, intent: Intent): string {
  if ((intent === "order" || intent === "availability" || intent === "shipping") && tenant.orderLink) return ` Order here: ${tenant.orderLink}`;
  if (tenant.bookingLink) return ` Book here: ${tenant.bookingLink}`;
  if (tenant.orderLink) return ` Order here: ${tenant.orderLink}`;
  return "";
}

function joinItems(items: AiTenantContext["catalog"], max = 3): string {
  return items
    .slice(0, max)
    .map((i) => `${i.name} ${i.price}${i.available ? "" : " (sold out)"}`)
    .join(", ");
}

function temperatureFor(intent: Intent, handoff: HandoffReason | null, details: CustomerDetails): LeadTemperature {
  if (handoff === "ready_to_buy") return "hot";
  if ((intent === "booking" || intent === "order") && (details.preferred_time || details.address || details.name)) return "hot";
  if (["pricing", "availability", "booking", "order", "shipping"].includes(intent)) return "warm";
  if (handoff === "human_request") return "warm";
  return "cold";
}

function buildSummary(input: AiReplyInput, intent: Intent, reason: HandoffReason | null, details: CustomerDetails): string[] {
  const who = details.name ?? input.contactLabel;
  const want = details.service_requested ?? (intent === "other" || intent === "general_question" ? "general inquiry" : intent.replace("_", " "));
  const reasonText =
    reason === "angry_customer"
      ? "Customer is upset — handle personally"
      : reason === "human_request"
        ? "Asked to speak with a person"
        : "Ready to buy/book now";
  const facts = [
    details.preferred_time && `time: ${details.preferred_time}`,
    details.address && `address: ${details.address}`,
    details.budget && `budget: ${details.budget}`,
    details.email && `email: ${details.email}`,
  ].filter(Boolean);
  return [
    `${who} — interested in ${want}`,
    `${reasonText}. Said: "${input.latestMessage.slice(0, 90)}"${facts.length ? ` (${facts.join(", ")})` : ""}`,
    reason === "angry_customer" ? "Call them back ASAP to resolve the issue" : "Call or text them now to close the sale",
  ];
}

const MEDIA_RE = /^\[(photo|image|screenshot|sticker|voice|audio|video|attachment|file)\b[^\]]*\]/i;

function mediaReply(input: AiReplyInput, kind: string): AiReply {
  const t = input.tenant;
  const owner = t.ownerName || "the team";
  const text =
    kind === "voice" || kind === "audio"
      ? `Thanks for the voice message! I can't listen to audio here — could you type your question? ${owner} will also give it a listen.`
      : kind === "video" || kind === "attachment" || kind === "file"
        ? `Thanks for sending that! I can't open attachments here — could you type what you're looking for? ${owner} will take a look too.`
        : `Thanks for the photo! Which item is it (name, size or color)? I'll check price and availability for you.${t.orderLink ? ` You can also browse here: ${t.orderLink}` : ""}`;
  return {
    reply_text: text,
    intent: "general_question",
    lead_temperature: "warm",
    trigger_human_handoff: false,
    handoff_summary: [],
    extracted_customer_details: { ...EMPTY_DETAILS, ...input.knownDetails },
    unanswered_question: kind === "voice" || kind === "audio" ? "Customer sent a voice message — please listen" : null,
  };
}

export function fallbackReply(input: AiReplyInput): AiReply {
  const { tenant, latestMessage } = input;
  const media = MEDIA_RE.exec(latestMessage.trim());
  if (media?.[1] && latestMessage.trim().replace(MEDIA_RE, "").trim().length === 0) {
    const kind = media[1].toLowerCase();
    return mediaReply(input, kind === "photo" || kind === "image" || kind === "screenshot" ? "photo" : kind);
  }
  const textOnly = latestMessage.replace(MEDIA_RE, "").trim();
  if (textOnly !== latestMessage.trim()) return fallbackReply({ ...input, latestMessage: textOnly });
  const details = extractDetails(latestMessage, input.knownDetails);
  const timeGiven = extractDetails(latestMessage, {}).preferred_time;
  // "Saturday 3pm" on its own answers our "what day and time?", so it continues the booking.
  const lastAsked = [...input.history].reverse().find((h) => h.role !== "customer")?.text ?? "";
  const answersTime = timeGiven !== null && /what day/i.test(lastAsked);
  const detected = detectIntent(latestMessage);
  const intent: Intent = answersTime && ["other", "general_question", "hours", "greeting"].includes(detected) ? "booking" : detected;
  const matches = findCatalogMatches(tenant, latestMessage);
  if (matches[0] && !details.service_requested) details.service_requested = matches[0].name;
  const owner = tenant.ownerName || "the team";
  const needsAddress = /repair|home|plumb|hvac|handyman|clean/i.test(tenant.niche) && !details.address;
  // No online booking and we know when they want to come: only the owner can say yes, so hand it over now.
  const bookingReady = intent === "booking" && !tenant.bookingLink && timeGiven !== null && !needsAddress;
  const signal = detectHandoffSignals(latestMessage);
  const handoffReason = signal ?? (bookingReady ? "ready_to_buy" : null);
  const firstName = details.name ? details.name.split(" ")[0] : null;
  const hey = firstName ? `Thanks ${firstName}! ` : "";

  let reply: string;
  switch (intent) {
    case "complaint":
      reply = `I'm really sorry about that. I've flagged this for ${owner} personally and they'll reach out to you shortly to make it right.`;
      break;
    case "human_request":
      reply = `Absolutely — I've let ${owner} know and they'll reach out to you shortly. Anything I can help with in the meantime?`;
      break;
    case "pricing":
      reply =
        matches.length === 1 || (matches[0] && matches.length > 1 && overlapScore(tokens(latestMessage), matches[0].name) > overlapScore(tokens(latestMessage), matches[1]!.name))
          ? `${hey}The ${matches[0]!.name} is ${matches[0]!.price}${matches[0]!.description ? ` (${matches[0]!.description})` : ""}.${matches[0]!.available ? "" : " It's sold out right now, sorry!"}${cta(tenant, tenant.bookingLink && !tenant.orderLink ? "booking" : "order")}`
          : matches.length
        ? `${hey}${joinItems(matches)}.${cta(tenant, tenant.bookingLink && !tenant.orderLink ? "booking" : "order")}`
        : tenant.catalog.length
          ? `${hey}Here are a few popular options: ${joinItems(tenant.catalog)}. Which one are you interested in?`
          : `${hey}Pricing depends on what you need — what are you looking for? ${owner} can send an exact quote.`;
      break;
    case "availability": {
      const m = matches[0];
      reply = m
        ? m.available
          ? `${hey}Yes, ${m.name} is available (${m.price}).${cta(tenant, intent)} Want me to hold one for you?`
          : `${hey}${m.name} is sold out right now, sorry! ${matches[1] ? `${matches[1].name} (${matches[1].price}) is available though.` : "I can let you know when it's back."}`
        : (() => {
            const faq = findFaq(tenant, latestMessage);
            return faq ? `${hey}${faq.answer}` : `${hey}What item or service are you looking for? I'll check for you.`;
          })();
      break;
    }
    case "booking":
      reply = tenant.bookingLink
        ? `${hey}You can grab a time here: ${tenant.bookingLink}${details.preferred_time ? "" : " — what day/time works best for you?"}`
        : bookingReady
          ? `${hey}Got it: ${details.service_requested ? `${details.service_requested}, ` : ""}${timeGiven}. ${owner} will confirm your slot shortly.`
          : timeGiven !== null
            ? `${hey}Got it: ${timeGiven}. What's the service address?`
            : `${hey}I'd love to get you scheduled. What day and time work best${needsAddress ? ", and what's the service address" : ""}?`;
      break;
    case "order":
      reply = tenant.orderLink
        ? `${hey}Great choice! You can order here: ${tenant.orderLink}${matches[0] ? ` (${matches[0].name} ${matches[0].price})` : ""}.`
        : `${hey}Great! ${matches[0] ? `${matches[0].name} is ${matches[0].price}. ` : ""}${owner} will confirm your order and payment details shortly.`;
      break;
    case "shipping": {
      const faq = faqByTopic(tenant, /ship|deliver/i) ?? findFaq(tenant, latestMessage);
      reply = faq ? `${hey}${faq.answer}` : `${hey}Let me check shipping options for you — ${owner} will confirm shortly.`;
      break;
    }
    case "hours":
      reply = `${hey}We're ${tenant.isOpenNow ? "open right now" : "closed right now"}. Hours: ${tenant.hoursDescription}.${cta(tenant, intent)}`;
      break;
    case "location":
      reply = tenant.address ? `${hey}We're at ${tenant.address}.${cta(tenant, intent)}` : `${hey}${faqByTopic(tenant, /locat|address|where/i)?.answer ?? "We'll send you the address when you book!"}`;
      break;
    case "greeting":
      reply = `Hi! Thanks for reaching out to ${tenant.name}. How can I help you today?`;
      break;
    default: {
      const faq = findFaq(tenant, latestMessage);
      if (faq) reply = `${hey}${faq.answer}`;
      else if (matches.length) reply = `${hey}${joinItems(matches)}.${cta(tenant, "order")}`;
      else reply = `${hey}Great question! Let me check with ${owner} and get right back to you.`;
    }
  }

  // Customers often ask two things at once ("how much is X and do you ship to Canada?"): answer the second topic too.
  const shippingFaq = intent !== "shipping" && /\b(ship|shipping|deliver|delivery)\b/i.test(latestMessage) ? faqByTopic(tenant, /ship|deliver/i) : null;
  if (shippingFaq && !reply.includes(shippingFaq.answer)) reply = `${reply.trim()} ${shippingFaq.answer}`;
  const top = matches[0];
  if ((intent === "shipping" || intent === "hours" || intent === "location") && top && /\b(price|cost|how\s+much|hm+)\b/i.test(latestMessage) && !reply.includes(top.price)) {
    reply = `${reply.trim()} The ${top.name} is ${top.price}.`;
  }

  // Urgent/angry messages (shouting, emergencies) get empathy and a fast human, never a product list.
  if (handoffReason === "angry_customer" && intent !== "complaint") {
    reply = `I'm so sorry, that sounds urgent. I've alerted ${owner} right now and they'll contact you as soon as possible.`;
  }

  const unknownQuestion = reply.includes("Let me check with") || reply.includes("Let me check shipping");
  const trigger = handoffReason !== null || intent === "complaint" || intent === "human_request";
  if (trigger && !/reach out|get right back|get back to you|confirm|contact you|alerted/i.test(reply)) {
    reply += ` I've also let ${owner} know so they can reach out personally.`;
  }
  const effectiveReason: HandoffReason | null =
    handoffReason ?? (intent === "complaint" ? "angry_customer" : intent === "human_request" ? "human_request" : null);

  const asksSpecific = tokens(latestMessage).filter((t) => !/^(price|cost|much|hm+|available|availability|stock|sell|carry|offer|do|have|got)$/.test(t));
  const unanswered =
    unknownQuestion || ((intent === "pricing" || intent === "availability") && matches.length === 0 && asksSpecific.length > 0 && !findFaq(tenant, latestMessage))
      ? latestMessage.slice(0, 300)
      : null;
  if (unanswered && !unknownQuestion && !trigger) {
    reply = `Great question! I don't want to give you a wrong answer, so I've passed it to ${owner} and they'll get back to you shortly.${
      tenant.catalog.length ? ` Popular right now: ${joinItems(tenant.catalog, 2)}.` : ""
    }`;
  }

  return {
    unanswered_question: unanswered,
    reply_text: reply.trim(),
    intent,
    lead_temperature: temperatureFor(intent, handoffReason, details),
    trigger_human_handoff: trigger,
    handoff_summary: trigger ? buildSummary(input, intent, effectiveReason, details) : [],
    extracted_customer_details: details,
  };
}

const PRICE_RE = /(\$\s?\d[\d,]*(?:\.\d{1,2})?(?:\s*(?:-|–|to)\s*\$?\s?\d[\d,]*(?:\.\d{1,2})?)?(?:\s*\/\s*\w+|\+)?|(?:from|starting at)\s+\$\s?\d[\d,]*|free)/i;

/** Line-based parser for messy price lists/FAQ pastes (used offline and as AI failure fallback). */
export function fallbackStructureCatalog(raw: string): StructuredCatalog {
  const lines = raw
    .split(/\r?\n/)
    .map((l) => l.replace(/^[\s*•\-–·>#\d.)]+(?=\D)/, "").trim())
    .filter((l) => l.length > 0);
  const catalog: StructuredCatalog["catalog"] = [];
  const faqs: StructuredCatalog["faqs"] = [];
  let category = "";
  let pendingQuestion: string | null = null;

  for (const line of lines) {
    const qa = /^(?:q(?:uestion)?\s*[:.-]\s*)(.+)$/i.exec(line);
    const ans = /^(?:a(?:nswer)?\s*[:.-]\s*)(.+)$/i.exec(line);
    if (qa?.[1]) {
      pendingQuestion = qa[1].trim();
      continue;
    }
    if (ans?.[1] && pendingQuestion) {
      faqs.push({ question: pendingQuestion, answer: ans[1].trim() });
      pendingQuestion = null;
      continue;
    }
    if (line.endsWith("?")) {
      pendingQuestion = line;
      continue;
    }
    if (pendingQuestion) {
      faqs.push({ question: pendingQuestion, answer: line });
      pendingQuestion = null;
      continue;
    }
    const price = PRICE_RE.exec(line);
    if (price) {
      const before = line.slice(0, price.index).replace(/[\s:=\-–|.…]+$/, "").trim();
      const after = line.slice(price.index + price[0].length).replace(/^[\s:=\-–|,()]+/, "").replace(/\)$/, "").trim();
      const name = before || after.split(/[,(—-]/)[0]?.trim() || "Item";
      catalog.push({
        name: name.replace(/\s{2,}/g, " "),
        price: price[0].replace(/\s+/g, " ").trim(),
        description: before ? after : "",
        category,
      });
      continue;
    }
    const policy = /^(hours?|shipping|delivery|returns?|refunds?|deposit|cancel\w*|payment|location|address|warranty|parking|policy)\b\s*[:\-–]\s*(.+)$/i.exec(line);
    if (policy?.[1] && policy[2]) {
      const topic = policy[1].toLowerCase();
      faqs.push({ question: `What is your ${topic} policy?`.replace("hours policy", "hours").replace("address policy", "address").replace("location policy", "location"), answer: policy[2].trim() });
      continue;
    }
    if (line.length <= 40 && (line.endsWith(":") || line === line.toUpperCase())) {
      category = line.replace(/:$/, "").trim();
      continue;
    }
    faqs.push({ question: "Anything else I should know?", answer: line });
  }
  return { catalog, faqs };
}

export class FallbackProvider implements AiProvider {
  readonly name = "fallback" as const;

  async generateReply(input: AiReplyInput): Promise<AiReply> {
    return fallbackReply(input);
  }

  async structureCatalog(raw: string): Promise<StructuredCatalog> {
    return fallbackStructureCatalog(raw);
  }
}
