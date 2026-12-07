import { NextResponse } from "next/server";
import { ZodError } from "zod";
import { errorMessage } from "./json";
import { TenantConflictError } from "./services/tenants";

export function jsonError(status: number, message: string, details?: unknown) {
  return NextResponse.json({ error: message, ...(details ? { details } : {}) }, { status });
}

/** Wraps an API handler with uniform error handling. */
export function handle<A extends unknown[]>(fn: (...args: A) => Promise<Response>) {
  return async (...args: A): Promise<Response> => {
    try {
      return await fn(...args);
    } catch (err) {
      if (err instanceof ZodError) return jsonError(400, "Validation failed", err.issues.map((i) => ({ path: i.path.join("."), message: i.message })));
      if (err instanceof TenantConflictError) return jsonError(409, err.message);
      if (err instanceof SyntaxError) return jsonError(400, "Invalid JSON body");
      console.error("[api] unhandled error:", errorMessage(err));
      return jsonError(500, "Internal server error");
    }
  };
}
