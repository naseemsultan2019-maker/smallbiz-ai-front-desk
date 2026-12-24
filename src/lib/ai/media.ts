import Anthropic from "@anthropic-ai/sdk";
import OpenAI, { toFile } from "openai";
import { env } from "../env";
import { errorMessage } from "../json";
import { renderCatalog } from "./prompt";
import type { AiTenantContext } from "./types";

/**
 * Optional media understanding. Both helpers return null (never throw) when the
 * capability isn't configured or fails, and callers fall back to asking the customer
 * to describe what they sent.
 */

/** Describes a customer photo/screenshot and matches it against the catalog using Claude vision. */
export async function describeImage(url: string, tenant: AiTenantContext): Promise<string | null> {
  if (!env.anthropicApiKey || env.aiProvider !== "anthropic") return null;
  try {
    const client = new Anthropic({ apiKey: env.anthropicApiKey, timeout: env.aiTimeoutMs, maxRetries: 1 });
    const res = await client.messages.create({
      model: env.anthropicModel,
      max_tokens: 2000,
      output_config: { effort: "low" },
      messages: [
        {
          role: "user",
          content: [
            { type: "image", source: { type: "url", url } },
            {
              type: "text",
              text: `A customer of "${tenant.name}" sent this image in a DM. In one or two sentences, describe what it shows (product, color, size, text on a screenshot). If it clearly matches one of these catalog items, name it exactly; otherwise say it doesn't match a listed item. Do not mention prices.\n\nCatalog:\n${renderCatalog(tenant)}`,
            },
          ],
        },
      ],
    });
    if (res.stop_reason === "refusal") return null;
    const text = res.content
      .filter((b): b is Anthropic.TextBlock => b.type === "text")
      .map((b) => b.text)
      .join(" ")
      .trim();
    return text || null;
  } catch (err) {
    console.error("[media] image description failed:", errorMessage(err));
    return null;
  }
}

/** Transcribes a voice note with OpenAI's transcription API when OPENAI_API_KEY is set. */
export async function transcribeAudio(url: string): Promise<string | null> {
  if (!env.openaiApiKey) return null;
  try {
    const res = await fetch(url, { signal: AbortSignal.timeout(15000) });
    if (!res.ok) throw new Error(`download failed ${res.status}`);
    const buf = Buffer.from(await res.arrayBuffer());
    if (buf.byteLength > 20 * 1024 * 1024) throw new Error("audio too large");
    const client = new OpenAI({ apiKey: env.openaiApiKey, baseURL: env.openaiBaseUrl, timeout: env.aiTimeoutMs, maxRetries: 1 });
    const result = await client.audio.transcriptions.create({
      file: await toFile(buf, "voice-note.mp4"),
      model: process.env.OPENAI_TRANSCRIBE_MODEL?.trim() || (env.openaiBaseUrl?.includes("groq.com") ? "whisper-large-v3-turbo" : "whisper-1"),
    });
    const text = result.text?.trim();
    return text || null;
  } catch (err) {
    console.error("[media] transcription failed:", errorMessage(err));
    return null;
  }
}
