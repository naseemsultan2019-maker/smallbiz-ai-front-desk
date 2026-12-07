import { z } from "zod";

export const INTENTS = [
  "greeting",
  "pricing",
  "availability",
  "booking",
  "order",
  "hours",
  "location",
  "shipping",
  "general_question",
  "complaint",
  "human_request",
  "other",
] as const;

export const CustomerDetailsSchema = z.object({
  name: z.string().nullable(),
  email: z.string().nullable(),
  address: z.string().nullable(),
  service_requested: z.string().nullable(),
  preferred_time: z.string().nullable(),
  budget: z.string().nullable(),
  notes: z.string().nullable(),
});

/** Structured output contract returned by every AI provider (including the offline fallback). */
export const AiReplySchema = z.object({
  reply_text: z.string(),
  intent: z.enum(INTENTS),
  lead_temperature: z.enum(["cold", "warm", "hot"]),
  trigger_human_handoff: z.boolean(),
  handoff_summary: z.array(z.string()),
  extracted_customer_details: CustomerDetailsSchema,
  unanswered_question: z.string().nullable(),
});

export type AiReply = z.infer<typeof AiReplySchema>;
export type CustomerDetails = z.infer<typeof CustomerDetailsSchema>;
export type Intent = (typeof INTENTS)[number];
export type LeadTemperature = AiReply["lead_temperature"];

export const StructuredCatalogSchema = z.object({
  catalog: z.array(
    z.object({
      name: z.string(),
      price: z.string(),
      description: z.string(),
      category: z.string(),
    }),
  ),
  faqs: z.array(z.object({ question: z.string(), answer: z.string() })),
});
export type StructuredCatalog = z.infer<typeof StructuredCatalogSchema>;

export type Channel = "sms" | "messenger" | "instagram";

export interface AiTenantContext {
  name: string;
  niche: string;
  ownerName: string;
  timezone: string;
  hoursDescription: string;
  isOpenNow: boolean;
  localTime: string;
  address: string | null;
  website: string | null;
  bookingLink: string | null;
  orderLink: string | null;
  brandTone: string;
  customPrompt: string;
  /** Country-specific language guidance (e.g. Taglish in the Philippines). */
  languageNote?: string;
  catalog: Array<{ name: string; price: string; description: string; category: string; available: boolean }>;
  faqs: Array<{ question: string; answer: string }>;
}

export interface HistoryTurn {
  role: "customer" | "assistant" | "owner";
  text: string;
}

export interface AiReplyInput {
  tenant: AiTenantContext;
  channel: Channel;
  history: HistoryTurn[];
  latestMessage: string;
  knownDetails: Partial<CustomerDetails>;
  contactLabel: string;
  source: "missed_call" | "inbound" | "comment";
}

export interface AiProvider {
  readonly name: "anthropic" | "openai" | "fallback";
  generateReply(input: AiReplyInput): Promise<AiReply>;
  structureCatalog(raw: string): Promise<StructuredCatalog>;
}

export const EMPTY_DETAILS: CustomerDetails = {
  name: null,
  email: null,
  address: null,
  service_requested: null,
  preferred_time: null,
  budget: null,
  notes: null,
};
