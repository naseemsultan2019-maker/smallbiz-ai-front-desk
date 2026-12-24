/**
 * Centralised, typed access to environment configuration.
 * Values are read lazily so tests can change process.env between cases.
 */
function read(name: string): string | undefined {
  const v = process.env[name];
  return v === undefined || v.trim() === "" ? undefined : v.trim();
}

function bool(name: string, fallback: boolean): boolean {
  const v = read(name);
  if (v === undefined) return fallback;
  return ["1", "true", "yes", "on"].includes(v.toLowerCase());
}

export type AiProviderName = "anthropic" | "openai" | "fallback";

export const env = {
  get publicBaseUrl(): string {
    // Render sets RENDER_EXTERNAL_URL itself, so a first deploy works before PUBLIC_BASE_URL is filled in.
    return (read("PUBLIC_BASE_URL") ?? read("RENDER_EXTERNAL_URL") ?? "http://localhost:3000").replace(/\/+$/, "");
  },
  get aiProvider(): AiProviderName {
    const explicit = read("AI_PROVIDER")?.toLowerCase();
    if (explicit === "anthropic" || explicit === "openai" || explicit === "fallback") return explicit;
    if (read("ANTHROPIC_API_KEY")) return "anthropic";
    if (read("OPENAI_API_KEY")) return "openai";
    return "fallback";
  },
  get anthropicApiKey() {
    return read("ANTHROPIC_API_KEY");
  },
  /** Main model for customer replies. Haiku keeps the AI cost per client in pesos, not hundreds of pesos. */
  get anthropicModel() {
    return read("ANTHROPIC_MODEL") ?? "claude-haiku-5-5";
  },
  /**
   * Second try when the main model declines, runs out of room or returns no usable reply.
   * Set ANTHROPIC_FALLBACK_MODEL="none" to skip it and go straight to the offline responder.
   */
  get anthropicFallbackModel(): string | undefined {
    const v = read("ANTHROPIC_FALLBACK_MODEL") ?? "claude-sonnet-5-5";
    return v.toLowerCase() === "none" ? undefined : v;
  },
  get openaiApiKey() {
    return read("OPENAI_API_KEY");
  },
  /**
   * Any OpenAI-compatible service, e.g. Groq's free plan: OPENAI_BASE_URL="https://api.groq.com/openai/v1",
   * OPENAI_API_KEY = the Groq key, OPENAI_MODEL="openai/gpt-oss-120b".
   */
  get openaiBaseUrl() {
    return read("OPENAI_BASE_URL");
  },
  /** How long to wait for a customer to finish a burst of messages ("hi" / "magkano" / "rebond po") before answering once. */
  get replyDebounceMs() {
    const n = Number(read("REPLY_DEBOUNCE_MS") ?? "4000");
    return Number.isFinite(n) && n >= 0 ? Math.min(n, 20_000) : 4000;
  },
  /**
   * Built-in scheduler for hosts that run one long-lived server (Render, a VPS). Minutes between runs; 0 = off.
   * Keep it at 30 on Neon's free plan: every run wakes the database, and its free compute hours are limited.
   */
  get schedulerMinutes() {
    const n = Number(read("SCHEDULER_MINUTES") ?? "0");
    return Number.isFinite(n) && n > 0 ? Math.max(1, n) : 0;
  },
  get openaiModel() {
    return read("OPENAI_MODEL") ?? "gpt-5-mini";
  },
  get aiTimeoutMs() {
    return Number(read("AI_TIMEOUT_MS") ?? "20000");
  },
  get twilioAccountSid() {
    return read("TWILIO_ACCOUNT_SID");
  },
  get twilioAuthToken() {
    return read("TWILIO_AUTH_TOKEN");
  },
  get twilioWhatsappFrom() {
    return read("TWILIO_WHATSAPP_FROM");
  },
  get twilioAlertFrom() {
    return read("TWILIO_ALERT_FROM");
  },
  get validateTwilioSignature() {
    return bool("TWILIO_VALIDATE_SIGNATURE", true);
  },
  /** httpSMS API base (change only if you self-host httpSMS). */
  get httpsmsApiBase(): string {
    return (read("HTTPSMS_API_BASE") ?? "https://api.httpsms.com").replace(/\/+$/, "");
  },
  /** Global httpSMS webhook signing key, used when a client has no key of their own. */
  get httpsmsWebhookSigningKey() {
    return read("HTTPSMS_WEBHOOK_SIGNING_KEY");
  },
  /** Semaphore (semaphore.co) API key for one-way SMS to Philippine mobiles (owner alerts). */
  get semaphoreApiKey() {
    return read("SEMAPHORE_API_KEY");
  },
  /** Default Semaphore sender name when the client has none approved (Semaphore's default is "SEMAPHORE"). */
  get semaphoreSenderName() {
    return read("SEMAPHORE_SENDER_NAME");
  },
  /** Your own email: told when a client's Android phone goes offline (missed-call texts stop until it's back). */
  get operatorAlertEmail() {
    return read("OPERATOR_ALERT_EMAIL");
  },
  get metaAppSecret() {
    return read("META_APP_SECRET");
  },
  get metaAppId() {
    return read("META_APP_ID");
  },
  get metaVerifyToken() {
    return read("META_VERIFY_TOKEN");
  },
  get metaGraphVersion() {
    return read("META_GRAPH_VERSION") ?? "v24.0";
  },
  get resendApiKey() {
    return read("RESEND_API_KEY");
  },
  get alertEmailFrom() {
    return read("ALERT_EMAIL_FROM") ?? "alerts@example.com";
  },
  get adminPassword() {
    return read("ADMIN_PASSWORD");
  },
  get sessionSecret() {
    return read("SESSION_SECRET") ?? read("ADMIN_PASSWORD") ?? "";
  },
  get cronSecret() {
    return read("CRON_SECRET");
  },
  get demoRequireLogin() {
    return bool("DEMO_REQUIRE_LOGIN", false);
  },
  /** When true, outbound SMS/Meta/email is recorded but never sent (staging, tests). */
  get dryRunOutbound() {
    return bool("DRY_RUN_OUTBOUND", false);
  },
};
