/**
 * Runs before every test file (before any app module is imported), so the lazily-read
 * env and the Prisma client both point at the isolated test database and fake credentials.
 */
process.env.DATABASE_URL = process.env.TEST_DATABASE_URL || "file:./test.db";
// Webhooks wait this long for a burst to finish; outside a request that wait happens inline.
process.env.REPLY_DEBOUNCE_MS = "10";
process.env.AI_PROVIDER = "fallback";
process.env.PUBLIC_BASE_URL = "https://test.example";
process.env.TWILIO_VALIDATE_SIGNATURE = "true";
process.env.META_APP_SECRET = "test-meta-app-secret";
process.env.META_VERIFY_TOKEN = "test-verify-token";
process.env.META_APP_ID = "999000999";
process.env.SESSION_SECRET = "test-session-secret-at-least-32-characters-long";
process.env.ADMIN_PASSWORD = "test-password";
process.env.DRY_RUN_OUTBOUND = "false";
delete process.env.ANTHROPIC_API_KEY;
delete process.env.OPENAI_API_KEY;
delete process.env.OPENAI_BASE_URL;
delete process.env.OPERATOR_ALERT_EMAIL;
delete process.env.RESEND_API_KEY;
delete process.env.TWILIO_ACCOUNT_SID;
delete process.env.TWILIO_AUTH_TOKEN;
delete process.env.TWILIO_ALERT_FROM;
delete process.env.TWILIO_WHATSAPP_FROM;
