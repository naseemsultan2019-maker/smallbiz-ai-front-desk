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
    return (read("PUBLIC_BASE_URL") ?? "http://localhost:3000").replace(/\/+$/, "");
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
  get anthropicModel() {
    return read("ANTHROPIC_MODEL") ?? "claude-opus-5-5";
  },
  get openaiApiKey() {
    return read("OPENAI_API_KEY");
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
