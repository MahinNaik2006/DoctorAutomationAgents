import { NextResponse } from "next/server";
import { AppError } from "./errors";

export function json<T>(data: T, status = 200): NextResponse {
  return NextResponse.json(data, { status });
}

export function apiError(error: unknown): NextResponse {
  if (error instanceof AppError) {
    return json({ error: error.message, code: error.code }, error.status);
  }
  const message = (error as Error)?.message || "Unexpected error";
  if (process.env.NODE_ENV !== "production") {
    return json({ error: message, code: "internal_error" }, 500);
  }
  console.error("[medibook] unhandled error", message);
  return json({ error: "Something went wrong. Please try again.", code: "internal_error" }, 500);
}

export function requireString(value: unknown, field: string, max = 500): string {
  if (typeof value !== "string" || value.trim().length === 0) {
    throw new AppError(`${field} is required.`);
  }
  const trimmed = value.trim();
  if (trimmed.length > max) throw new AppError(`${field} is too long.`);
  return trimmed;
}

export function optionalString(value: unknown, max = 500): string {
  return typeof value === "string" ? value.trim().slice(0, max) : "";
}

export async function readJson(request: Request): Promise<Record<string, unknown>> {
  try {
    const parsed = await request.json();
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
      return parsed as Record<string, unknown>;
    }
  } catch {
    throw new AppError("Request body must be valid JSON.");
  }
  throw new AppError("Request body must be a JSON object.");
}
