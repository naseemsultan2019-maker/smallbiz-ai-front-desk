import { NextResponse } from "next/server";
import { z } from "zod";
import { structureCatalogText } from "@/lib/ai";
import { handle } from "@/lib/http";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** Turns a pasted messy price list / FAQ dump into structured catalog items + FAQs. */
export const POST = handle(async (req: Request) => {
  const { raw } = z.object({ raw: z.string().trim().min(3).max(30_000) }).parse(await req.json());
  const result = await structureCatalogText(raw);
  return NextResponse.json(result);
});
