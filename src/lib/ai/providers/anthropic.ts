import Anthropic from "@anthropic-ai/sdk";
import { zodOutputFormat } from "@anthropic-ai/sdk/helpers/zod";
import { env } from "../../env";
import { buildSystemPrompt, buildUserPrompt, CATALOG_STRUCTURE_PROMPT } from "../prompt";
import { AiReplySchema, StructuredCatalogSchema, type AiProvider, type AiReply, type AiReplyInput, type StructuredCatalog } from "../types";

export class AnthropicProvider implements AiProvider {
  readonly name = "anthropic" as const;
  private client: Anthropic;
  private model: string;

  constructor(apiKey: string, model: string = env.anthropicModel) {
    this.client = new Anthropic({ apiKey, timeout: env.aiTimeoutMs, maxRetries: 1 });
    this.model = model;
  }

  async generateReply(input: AiReplyInput): Promise<AiReply> {
    const response = await this.client.messages.parse({
      model: this.model,
      max_tokens: 4000,
      system: buildSystemPrompt(input),
      messages: [{ role: "user", content: buildUserPrompt(input) }],
      output_config: { format: zodOutputFormat(AiReplySchema), effort: "low" },
    });
    if (response.stop_reason === "refusal") throw new Error("Anthropic declined to answer (refusal)");
    if (response.stop_reason === "max_tokens") throw new Error("Anthropic response truncated (max_tokens)");
    if (!response.parsed_output) throw new Error("Anthropic returned no parseable structured output");
    return AiReplySchema.parse(response.parsed_output);
  }

  async structureCatalog(raw: string): Promise<StructuredCatalog> {
    const response = await this.client.messages.parse({
      model: this.model,
      max_tokens: 16000,
      system: CATALOG_STRUCTURE_PROMPT,
      messages: [{ role: "user", content: `Owner's pasted notes:\n\n${raw}` }],
      output_config: { format: zodOutputFormat(StructuredCatalogSchema), effort: "low" },
    });
    if (response.stop_reason === "refusal") throw new Error("Anthropic declined to answer (refusal)");
    if (!response.parsed_output) throw new Error("Anthropic returned no parseable structured output");
    return StructuredCatalogSchema.parse(response.parsed_output);
  }
}
