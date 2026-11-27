import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import { deleteSession, getSession, getUserById, listClinics } from "./db";
import { AppError } from "./errors";
import type { AdminUser, Role, Session } from "./types";

export const SESSION_COOKIE = "medibook_session";
export const SESSION_TTL_HOURS = 12;

export function hashToken(token: string): string {
  return createHash("sha256").update(token).digest("hex");
}

export function newSessionToken(): string {
  return randomBytes(32).toString("hex");
}

export function parseCookies(request: Request): Record<string, string> {
  const header = request.headers.get("cookie") || "";
  const result: Record<string, string> = {};
  for (const part of header.split(";")) {
    const index = part.indexOf("=");
    if (index < 0) continue;
    result[part.slice(0, index).trim()] = decodeURIComponent(part.slice(index + 1).trim());
  }
  return result;
}

export interface AdminContext {
  user: AdminUser;
  clinicId: string;
  session: Session;
  role: Role;
}

export function getAdminContext(request: Request): AdminContext | null {
  const token = parseCookies(request)[SESSION_COOKIE];
  if (!token) return null;
  const session = getSession(hashToken(token));
  if (!session) return null;
  const user = getUserById(session.userId);
  if (!user || user.clinicId !== session.clinicId || !user.active) return null;
  return { user, clinicId: user.clinicId, session, role: session.role as Role };
}

export function requireAdmin(request: Request, roles: Role[] = ["owner", "admin", "staff"]): AdminContext {
  const context = getAdminContext(request);
  if (!context) throw new AppError("Please sign in to the clinic console.", 401, "unauthorized");
  if (!roles.includes(context.role)) throw new AppError("Your role cannot perform this action.", 403, "forbidden");
  return context;
}

export function logout(request: Request): void {
  const token = parseCookies(request)[SESSION_COOKIE];
  if (token) deleteSession(hashToken(token));
}

export function listLoginClinics(): Array<{ id: string; name: string; slug: string }> {
  return listClinics().map(({ id, name, slug }) => ({ id, name, slug }));
}

export function isInternalRequest(request: Request): boolean {
  const expected = process.env.INTERNAL_API_TOKEN;
  if (!expected) return false;
  const header = request.headers.get("x-medibook-token") || request.headers.get("authorization") || "";
  const token = header.startsWith("Bearer ") ? header.slice(7).trim() : header.trim();
  const a = Buffer.from(token);
  const b = Buffer.from(expected);
  return a.length === b.length && timingSafeEqual(a, b);
}

export function requireInternal(request: Request): void {
  if (!isInternalRequest(request)) throw new AppError("Invalid internal token.", 401, "unauthorized");
}
