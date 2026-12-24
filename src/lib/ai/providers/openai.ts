import OpenAI from "openai";
import { z } from "zod";
import { env } from "../../env";
import { buildSystemPrompt, buildUserPrompt, CATALOG_STRUCTURE_PROMPT } from "../prompt";
import { AiReplySchema, StructuredCatalogSchema, type AiProvider, type AiReply, type AiReplyInput, type StructuredCatalog } from "../types";

type JsonSchema = Record<string, unknown>;

/** OpenAI strict mode requires additionalProperties:false and every property listed as required. */
export function toStrictJsonSchema(schema: z.ZodType): JsonSchema {
  const json = z.toJSONSchema(schema, { target: "draft-7" }) as JsonSchema;
  const visit = (node: unknown): void => {
    if (!node || typeof node !== "object") return;
    const obj = node as JsonSchema;
    delete obj.$schema;
    if (obj.type === "object" && obj.properties && typeof obj.properties === "object") {
      obj.additionalProperties = false;
      obj.required = Object.keys(obj.properties as JsonSchema);
      for (const child of Object.values(obj.properties as JsonSchema)) visit(child);
    }
    if (obj.items) visit(obj.items);
    for (const key of ["anyOf", "oneOf", "allOf"]) {
      const list = obj[key];
      if (Array.isArray(list)) list.forEach(visit);
    }
  };
  visit(json);
  return json;
}

export class OpenAIProvider implements AiProvider {
  readonly name = "openai" as const;
  private client: OpenAI;
  private model: string;

  constructor(apiKey: string, model: string = env.openaiModel) {
    this.client = new OpenAI({ apiKey, baseURL: env.openaiBaseUrl, timeout: env.aiTimeoutMs, maxRetries: 1 });
    this.model = model;
  }

  private async json<T>(system: string, user: string, name: string, schema: z.ZodType<T>): Promise<T> {
    const completion = await this.client.chat.completions.create({
      model: this.model,
      messages: [
        { role: "system", content: system },
        { role: "user", content: user },
      ],
      response_format: {
        type: "json_schema",
        json_schema: { name, strict: true, schema: toStrictJsonSchema(schema) },
      },
    });
    const choice = completion.choices[0];
    if (!choice) throw new Error("OpenAI returned no choices");
    if (choice.message.refusal) throw new Error(`OpenAI refused: ${choice.message.refusal}`);
    const content = choice.message.content;
    if (!content) throw new Error("OpenAI returned empty content");
    return schema.parse(JSON.parse(content));
  }

  generateReply(input: AiReplyInput): Promise<AiReply> {
    return this.json(buildSystemPrompt(input), buildUserPrompt(input), "assistant_reply", AiReplySchema);
  }

  structureCatalog(raw: string): Promise<StructuredCatalog> {
    return this.json(CATALOG_STRUCTURE_PROMPT, `Owner's pasted notes:\n\n${raw}`, "structured_catalog", StructuredCatalogSchema);
  }
}
