import type { Contact, Conversation } from "@prisma/client";
import { prisma } from "../db";
import { env } from "../env";
import { errorMessage, safeJsonParse } from "../json";
import { generateAiReply } from "../ai";
import { describeImage, transcribeAudio } from "../ai/media";
import { replyToComment, sendPrivateReply } from "../messaging/meta";
import { runInBackground } from "../background";
import type { AiTurnResult } from "./ai-turn";
import { maybeAutoResume, queueReply, type Defer } from "./reply-queue";
import {
  buildTenantContext,
  getOrCreateContact,
  getOrCreateConversation,
  isSimulated,
  loadTenant,
  recordInbound,
  sendOutbound,
  type TenantWithData,
} from "./conversation";
import { dispatchOwnerAlert } from "./handoff";

// ---------- Payload types (subset of the Messenger Platform / Instagram webhook payloads we use) ----------
export interface MetaAttachment {
  type: string; // image | audio | video | file | fallback | share | story_mention | ig_reel | reel | like_heart | template
  payload?: { url?: string; sticker_id?: number; title?: string } | null;
}
export interface MetaMessagingEvent {
  sender: { id: string };
  recipient: { id: string };
  timestamp?: number;
  message?: {
    mid: string;
    text?: string;
    is_echo?: boolean;
    app_id?: number | string;
    attachments?: MetaAttachment[];
    quick_reply?: { payload: string };
    is_deleted?: boolean;
    is_unsupported?: boolean;
  };
  postback?: { title?: string; payload?: string; mid?: string };
  read?: unknown;
  delivery?: unknown;
  reaction?: unknown;
}
export interface MetaChange {
  field: string;
  value: {
    item?: string;
    verb?: string;
    comment_id?: string;
    post_id?: string;
    parent_id?: string;
    message?: string;
    from?: { id: string; name?: string; username?: string };
    // instagram comments
    id?: string;
    text?: string;
    media?: { id: string };
  };
}
export interface MetaWebhookPayload {
  object: string;
  entry?: Array<{ id: string; time?: number; messaging?: MetaMessagingEvent[]; standby?: MetaMessagingEvent[]; changes?: MetaChange[] }>;
}

export type MetaEventResult =
  | { type: "ignored"; reason: string }
  | { type: "echo_ignored" }
  | { type: "owner_takeover"; conversationId: string }
  | { type: "recorded_only"; reason: string; conversationId: string }
  | { type: "sticker_ack"; conversationId: string; replied: boolean }
  | { type: "ai"; conversationId: string; turn: AiTurnResult }
  | { type: "queued"; conversationId: string }
  | { type: "comment_queued"; commentId: string; matched: string }
  | { type: "comment"; commentId: string; matched: string | null; publicReply: string | null; dmSent: boolean; dmText: string | null; error?: string };

/** Facebook "like" (thumbs-up) sticker ids. */
const LIKE_STICKERS = new Set([369239263222822, 369239343222814, 369239383222810]);

const DEFAULT_COMMENT_REPLIES = [
  "Thanks {name}! Just sent you a DM with the details 💌",
  "Hi {name}! Check your inbox, we messaged you 😊",
  "Great question {name}! Details are in your DMs ✨",
  "Sent you a message {name}! 📩",
];

export interface MediaSummary {
  kind: "none" | "photo" | "sticker" | "like" | "voice" | "video" | "file" | "share" | "story_mention";
  url: string | null;
}

export function summarizeAttachments(attachments: MetaAttachment[] | undefined): MediaSummary {
  const a = attachments?.[0];
  if (!a) return { kind: "none", url: null };
  const url = a.payload?.url ?? null;
  if (a.type === "like_heart") return { kind: "like", url };
  if (a.type === "image" && a.payload?.sticker_id) return { kind: LIKE_STICKERS.has(a.payload.sticker_id) ? "like" : "sticker", url };
  if (a.type === "image") return { kind: "photo", url };
  if (a.type === "audio") return { kind: "voice", url };
  if (a.type === "video" || a.type === "ig_reel" || a.type === "reel") return { kind: "video", url };
  if (a.type === "file") return { kind: "file", url };
  if (a.type === "story_mention") return { kind: "story_mention", url };
  return { kind: "share", url };
}

async function tenantForEntry(object: string, entryId: string): Promise<TenantWithData | null> {
  if (object === "instagram") return (await loadTenant({ instagramAccountId: entryId })) ?? (await loadTenant({ metaPageId: entryId }));
  return loadTenant({ metaPageId: entryId });
}

function contactKey(channel: "messenger" | "instagram", id: string) {
  return channel === "messenger" ? { psid: id } : { igsid: id };
}

async function handleEcho(tenant: TenantWithData, channel: "messenger" | "instagram", ev: MetaMessagingEvent, now: Date): Promise<MetaEventResult> {
  const msg = ev.message!;
  const ourApp = env.metaAppId && msg.app_id !== undefined && String(msg.app_id) === env.metaAppId;
  const known = await prisma.message.findUnique({ where: { externalId: msg.mid }, select: { id: true } });
  if (ourApp || known) return { type: "echo_ignored" };

  // Someone typed this from Business Suite / the Page inbox / the Instagram app: owner takeover.
  const contact = await getOrCreateContact(tenant.id, contactKey(channel, ev.recipient.id));
  const conversation = await getOrCreateConversation(tenant.id, contact.id, channel);
  try {
    await prisma.message.create({
      data: {
        tenantId: tenant.id,
        conversationId: conversation.id,
        direction: "outbound",
        sender: "owner",
        channel,
        body: msg.text ?? (msg.attachments?.length ? "[attachment]" : "(message)"),
        externalId: msg.mid,
        status: "sent",
        meta: JSON.stringify({ source: "business_suite", app_id: msg.app_id ?? null }),
        createdAt: now,
      },
    });
  } catch (err) {
    if ((err as { code?: string }).code === "P2002") return { type: "echo_ignored" };
    throw err;
  }
  await prisma.conversation.update({
    where: { id: conversation.id },
    data: { aiEnabled: false, status: "paused", pausedReason: "Owner replied manually", followUpDueAt: null, lastOutboundAt: now },
  });
  return { type: "owner_takeover", conversationId: conversation.id };
}

async function sendStickerAck(tenant: TenantWithData, conversation: Conversation, contact: Contact, now: Date): Promise<boolean> {
  // Anti-loop: never answer two stickers in a row.
  const recent = await prisma.message.findMany({
    where: { conversationId: conversation.id },
    orderBy: { createdAt: "desc" },
    take: 3,
    select: { direction: true, meta: true },
  });
  const prevInbound = recent.filter((m) => m.direction === "inbound")[1];
  const lastOutbound = recent.find((m) => m.direction === "outbound");
  if (prevInbound && safeJsonParse<{ media?: string }>(prevInbound.meta, {}).media?.match(/like|sticker/)) return false;
  if (lastOutbound && safeJsonParse<{ kind?: string }>(lastOutbound.meta, {}).kind === "sticker_ack") return false;
  const link = tenant.orderLink ?? tenant.bookingLink;
  await sendOutbound({
    tenant,
    conversation,
    contact,
    body: `🙌 You're welcome! Anything else I can help with?${link ? ` You can also order/book anytime: ${link}` : ""}`,
    sender: "ai",
    now,
    meta: { kind: "sticker_ack" },
  });
  return true;
}

export async function handleMessagingEvent(
  tenant: TenantWithData,
  object: string,
  entryId: string,
  ev: MetaMessagingEvent,
  opts: { now?: Date; isSandbox?: boolean; defer?: Defer } = {},
): Promise<MetaEventResult> {
  const now = opts.now ?? (ev.timestamp ? new Date(ev.timestamp) : new Date());
  const channel: "messenger" | "instagram" = object === "instagram" ? "instagram" : "messenger";
  if (ev.read || ev.delivery || ev.reaction) return { type: "ignored", reason: "receipt_or_reaction" };
  if (ev.message?.is_echo) return handleEcho(tenant, channel, ev, now);
  if (ev.sender.id === entryId || ev.sender.id === tenant.metaPageId || ev.sender.id === tenant.instagramAccountId) {
    return { type: "ignored", reason: "self" };
  }
  if (!ev.message && !ev.postback) return { type: "ignored", reason: "unsupported_event" };
  if (ev.message?.is_deleted) return { type: "ignored", reason: "deleted" };

  const mid = ev.message?.mid ?? ev.postback?.mid ?? null;
  const media = summarizeAttachments(ev.message?.attachments);
  const rawText = (ev.message?.text ?? ev.postback?.title ?? "").trim();
  const contact = await getOrCreateContact(tenant.id, contactKey(channel, ev.sender.id));
  const conversation = await getOrCreateConversation(tenant.id, contact.id, channel, { isSandbox: opts.isSandbox });

  const marker =
    media.kind === "photo"
      ? "[photo]"
      : media.kind === "like"
        ? "[sticker: thumbs up]"
        : media.kind === "sticker"
          ? "[sticker]"
          : media.kind === "voice"
            ? "[voice message]"
            : media.kind === "video"
              ? "[video]"
              : media.kind === "file"
                ? "[attachment]"
                : media.kind === "story_mention"
                  ? "[story mention]"
                  : media.kind === "share"
                    ? "[shared a post/link]"
                    : "";
  const display = [marker, rawText].filter(Boolean).join(" ") || "(empty message)";
  const recorded = await recordInbound({
    tenantId: tenant.id,
    conversation,
    body: display,
    externalId: mid,
    meta: { media: media.kind, mediaUrl: media.url, postback: ev.postback?.payload ?? null },
    at: now,
  });
  if (!recorded) return { type: "ignored", reason: "duplicate" };

  await maybeAutoResume(tenant, conversation, now);
  const enabled = channel === "messenger" ? tenant.messengerEnabled : tenant.instagramEnabled;
  const fresh = await prisma.conversation.findUniqueOrThrow({ where: { id: conversation.id } });
  if (!enabled) return { type: "recorded_only", reason: "channel_disabled", conversationId: conversation.id };
  if (!fresh.aiEnabled) return { type: "recorded_only", reason: "ai_paused", conversationId: conversation.id };

  if ((media.kind === "like" || media.kind === "sticker") && !rawText) {
    return { type: "sticker_ack", conversationId: conversation.id, replied: await sendStickerAck(tenant, fresh, contact, now) };
  }

  if (media.kind === "story_mention" && !rawText) {
    const sent = await sendOutbound({ tenant, conversation: fresh, contact, body: `Thank you so much for the shoutout! 💛 Let us know if there's anything we can help you with.`, sender: "ai", now, meta: { kind: "story_mention_ack" } });
    return { type: "recorded_only", reason: sent.delivered ? "story_mention_thanked" : "story_mention", conversationId: conversation.id };
  }

  // Photo descriptions and voice transcripts take seconds, so they run with the reply, after the webhook is answered.
  let voiceUntranscribed = false;
  const enrich = async (): Promise<string | null> => {
    if (media.kind === "photo" && media.url) {
      const description = await describeImage(media.url, buildTenantContext(tenant, now));
      return description ? `[photo — what it shows: ${description}] ${rawText}`.trim() : null;
    }
    if (media.kind === "voice") {
      const transcript = media.url ? await transcribeAudio(media.url) : null;
      if (transcript) return `[voice message transcript] ${transcript}`;
      voiceUntranscribed = true;
    }
    return null;
  };
  const afterTurn = async (turn: AiTurnResult): Promise<void> => {
    if (!voiceUntranscribed || turn.handoff || turn.questionAlert || (turn.outcome !== "ai" && turn.outcome !== "superseded")) return;
    turn.questionAlert = await dispatchOwnerAlert({
      tenant,
      conversation: await prisma.conversation.findUniqueOrThrow({ where: { id: conversation.id } }),
      contact,
      kind: "question",
      reasonLabel: "Voice message needs a listen",
      bullets: [
        `${contact.name ?? "A customer"} sent a voice note on ${channel === "messenger" ? "Messenger" : "Instagram"}`,
        media.url ? `Audio: ${media.url}` : "Open the inbox to play it",
        "AI asked them to type their question; reply personally if urgent",
      ],
      now: new Date((opts.now ?? new Date()).getTime() + 2),
    });
  };
  const turn = await queueReply({ tenant, conversationId: conversation.id, messageId: recorded.id, now: opts.now, defer: opts.defer, enrich, afterTurn });
  return turn ? { type: "ai", conversationId: conversation.id, turn } : { type: "queued", conversationId: conversation.id };
}

export function matchCommentKeyword(text: string, keywordsCsv: string): string | null {
  const lower = text.toLowerCase();
  const keywords = keywordsCsv
    .split(",")
    .map((k) => k.trim().toLowerCase())
    .filter(Boolean)
    .sort((a, b) => b.length - a.length);
  for (const k of keywords) {
    const escaped = k.replace(/[.*+?^${}()|[\]\\]/g, "\\$&").replace(/\s+/g, "\\s+");
    if (new RegExp(`(^|[^\\p{L}\\p{N}])${escaped}($|[^\\p{L}\\p{N}])`, "iu").test(lower)) return k;
  }
  if (/\b(pm|dm)\s*(me|sent|po)?\b|\bhow\s+much\b|\bprice\??$|\$\?|💰|🤑/i.test(lower)) return "price inquiry";
  return null;
}

export async function pickCommentReply(tenant: TenantWithData, name: string | null): Promise<string> {
  const custom = safeJsonParse<unknown>(tenant.commentReplyVariations, []);
  const variations = Array.isArray(custom) && custom.every((v) => typeof v === "string") && custom.length ? (custom as string[]) : DEFAULT_COMMENT_REPLIES;
  const last = await prisma.commentEvent.findFirst({
    where: { tenantId: tenant.id, publicReply: { not: null } },
    orderBy: { createdAt: "desc" },
    select: { publicReply: true },
  });
  const firstName = (name ?? "").split(" ")[0] ?? "";
  const rendered = variations.map((v) => v.replace(/\{name\}/g, firstName).replace(/\s+([!,.])/g, "$1").replace(/\s{2,}/g, " ").trim());
  const pool = rendered.length > 1 ? rendered.filter((r) => r !== last?.publicReply) : rendered;
  return pool[Math.floor(Math.random() * pool.length)] ?? rendered[0]!;
}

export async function handleComment(
  tenant: TenantWithData,
  platform: "facebook" | "instagram",
  c: { commentId: string; postId: string | null; fromId: string; fromName: string | null; text: string },
  opts: { now?: Date; simulate?: boolean; defer?: Defer } = {},
): Promise<MetaEventResult> {
  const now = opts.now ?? new Date();
  if (c.fromId === tenant.metaPageId || c.fromId === tenant.instagramAccountId) return { type: "ignored", reason: "own_comment" };
  if (!tenant.commentToDmEnabled) return { type: "ignored", reason: "comment_to_dm_disabled" };

  const matched = matchCommentKeyword(c.text, tenant.commentKeywords);
  let eventId: string;
  try {
    const created = await prisma.commentEvent.create({
      data: {
        tenantId: tenant.id,
        platform,
        commentId: c.commentId,
        postId: c.postId,
        fromId: c.fromId,
        fromName: c.fromName,
        text: c.text.slice(0, 2000),
        matchedKeyword: matched,
        createdAt: now,
      },
    });
    eventId = created.id;
  } catch (err) {
    if ((err as { code?: string }).code === "P2002") return { type: "ignored", reason: "duplicate_comment" };
    throw err;
  }
  if (!matched) return { type: "comment", commentId: c.commentId, matched: null, publicReply: null, dmSent: false, dmText: null };
  if (!opts.defer) return answerComment(tenant, platform, c, eventId, matched, now, opts.simulate ?? false);
  // Answering a comment is one AI call plus two Graph calls: too slow for Meta's 5-second webhook limit.
  await opts.defer(async () => {
    await answerComment(tenant, platform, c, eventId, matched, now, opts.simulate ?? false);
  });
  return { type: "comment_queued", commentId: c.commentId, matched };
}

async function answerComment(
  tenant: TenantWithData,
  platform: "facebook" | "instagram",
  c: { commentId: string; fromName: string | null; text: string },
  eventId: string,
  matched: string,
  now: Date,
  forceSimulate: boolean,
): Promise<MetaEventResult> {
  const publicReply = await pickCommentReply(tenant, c.fromName);
  const generated = await generateAiReply({
    tenant: buildTenantContext(tenant, now),
    channel: platform === "instagram" ? "instagram" : "messenger",
    history: [],
    latestMessage: c.text,
    knownDetails: { name: c.fromName },
    contactLabel: c.fromName ?? "Customer",
    source: "comment",
  });
  const greeting = c.fromName ? `Hi ${c.fromName.split(" ")[0]}! ` : "Hi! ";
  const dmText = `${greeting}Thanks for your comment on our post 😊 ${generated.reply.reply_text}`.slice(0, 900);

  const simulate = forceSimulate || isSimulated(tenant, { isSandbox: false });
  const errors: string[] = [];
  let dmSent = false;
  if (simulate) {
    dmSent = true;
  } else if (!tenant.metaPageAccessToken) {
    errors.push("Meta page access token not configured");
  } else {
    const pub = await replyToComment(tenant.metaPageAccessToken, platform, c.commentId, publicReply);
    if (!pub.ok) errors.push(`public reply: ${pub.error}`);
    const dm = await sendPrivateReply(tenant.metaPageAccessToken, c.commentId, dmText);
    if (!dm.ok) errors.push(`private reply: ${dm.error}`);
    dmSent = dm.ok;
  }
  await prisma.commentEvent.update({
    where: { id: eventId },
    data: { publicReply, dmSent, error: errors.length ? errors.join("; ") : null },
  });
  if (errors.length) console.error(`[meta] comment-to-DM issues for ${tenant.slug}:`, errors.join("; "));
  return { type: "comment", commentId: c.commentId, matched, publicReply, dmSent, dmText, ...(errors.length ? { error: errors.join("; ") } : {}) };
}

/** Entry point for the verified webhook POST body. Every event is isolated so one failure never drops the rest. */
export async function handleMetaWebhook(payload: MetaWebhookPayload, opts: { now?: Date } = {}): Promise<MetaEventResult[]> {
  const results: MetaEventResult[] = [];
  if (payload.object !== "page" && payload.object !== "instagram") return [{ type: "ignored", reason: `object:${payload.object}` }];
  for (const entry of payload.entry ?? []) {
    let tenant: TenantWithData | null = null;
    try {
      tenant = await tenantForEntry(payload.object, entry.id);
    } catch (err) {
      console.error("[meta] tenant lookup failed", errorMessage(err));
    }
    if (!tenant || !tenant.active) {
      results.push({ type: "ignored", reason: `unknown_tenant:${entry.id}` });
      continue;
    }
    for (const ev of [...(entry.messaging ?? []), ...(entry.standby ?? [])]) {
      try {
        results.push(await handleMessagingEvent(tenant, payload.object, entry.id, ev, { now: opts.now, defer: (task) => runInBackground("meta reply", task) }));
      } catch (err) {
        console.error("[meta] messaging event failed", errorMessage(err));
        results.push({ type: "ignored", reason: `error:${errorMessage(err)}` });
      }
    }
    for (const change of entry.changes ?? []) {
      try {
        const v = change.value;
        if (payload.object === "page" && change.field === "feed" && v.item === "comment" && v.verb === "add" && v.comment_id && v.from) {
          results.push(
            await handleComment(tenant, "facebook", { commentId: v.comment_id, postId: v.post_id ?? null, fromId: v.from.id, fromName: v.from.name ?? null, text: v.message ?? "" }, { now: opts.now, defer: (task) => runInBackground("meta comment", task) }),
          );
        } else if (payload.object === "instagram" && change.field === "comments" && v.id && v.from) {
          results.push(
            await handleComment(
              tenant,
              "instagram",
              { commentId: v.id, postId: v.media?.id ?? null, fromId: v.from.id, fromName: v.from.username ?? v.from.name ?? null, text: v.text ?? "" },
              { now: opts.now, defer: (task) => runInBackground("meta comment", task) },
            ),
          );
        } else {
          results.push({ type: "ignored", reason: `change:${change.field}:${v.verb ?? ""}` });
        }
      } catch (err) {
        console.error("[meta] change event failed", errorMessage(err));
        results.push({ type: "ignored", reason: `error:${errorMessage(err)}` });
      }
    }
  }
  return results;
}
