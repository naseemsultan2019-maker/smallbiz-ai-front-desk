import Anthropic from "@anthropic-ai/sdk";
import { zodOutputFormat } from "@anthropic-ai/sdk/helpers/zod";
import { env } from "../../env";
import { buildSystemPrompt, buildUserPrompt, CATALOG_STRUCTURE_PROMPT } from "../prompt";
import { AiReplySchema, StructuredCatalogSchema, type AiProvider, type AiReply, type AiReplyInput, type StructuredCatalog } from "../types";

/**
 * The model answered but the answer can't be used (declined, cut off, or not in the
 * expected shape). Worth one more try on the fallback model. Network and API errors are
 * not wrapped: the SDK has already retried those, and a second model would only add delay.
 */
export class UnusableAnthropicReply extends Error {}

export class AnthropicProvider implements AiProvider {
  readonly name = "anthropic" as const;
  private client: Anthropic;
  private model: string;
  private fallbackModel: string | undefined;

  /** Pass null as fallbackModel to turn the second try off. */
  constructor(apiKey: string, model: string = env.anthropicModel, fallbackModel: string | null | undefined = env.anthropicFallbackModel) {
    this.client = new Anthropic({ apiKey, timeout: env.aiTimeoutMs, maxRetries: 1 });
    this.model = model;
    this.fallbackModel = fallbackModel && fallbackModel !== model ? fallbackModel : undefined;
  }

  async generateReply(input: AiReplyInput): Promise<AiReply> {
    return this.withFallback(async (model) => {
      const response = await this.client.messages.parse({
        model,
        max_tokens: 4000,
        system: buildSystemPrompt(input),
        messages: [{ role: "user", content: buildUserPrompt(input) }],
        output_config: { format: zodOutputFormat(AiReplySchema), effort: "low" },
      });
      checkUsable(model, response.stop_reason, response.parsed_output);
      return AiReplySchema.parse(response.parsed_output);
    });
  }

  async structureCatalog(raw: string): Promise<StructuredCatalog> {
    return this.withFallback(async (model) => {
      const response = await this.client.messages.parse({
        model,
        max_tokens: 16000,
        system: CATALOG_STRUCTURE_PROMPT,
        messages: [{ role: "user", content: `Owner's pasted notes:\n\n${raw}` }],
        output_config: { format: zodOutputFormat(StructuredCatalogSchema), effort: "low" },
      });
      checkUsable(model, response.stop_reason, response.parsed_output);
      return StructuredCatalogSchema.parse(response.parsed_output);
    });
  }

  /** Tries the main model, then the fallback model once if the first answer was unusable. */
  private async withFallback<T>(call: (model: string) => Promise<T>): Promise<T> {
    try {
      return await call(this.model);
    } catch (err) {
      if (!(err instanceof UnusableAnthropicReply) || !this.fallbackModel) throw err;
      console.warn(`[ai] ${this.model} gave an unusable answer (${err.message}); trying ${this.fallbackModel}`);
      return call(this.fallbackModel);
    }
  }
}

function checkUsable(model: string, stopReason: string | null, parsed: unknown): void {
  if (stopReason === "refusal") throw new UnusableAnthropicReply(`${model} declined to answer (refusal)`);
  if (stopReason === "max_tokens") throw new UnusableAnthropicReply(`${model} response truncated (max_tokens)`);
  if (!parsed) throw new UnusableAnthropicReply(`${model} returned no parseable structured output`);
}
