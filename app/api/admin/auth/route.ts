import { NextResponse } from "next/server";
import { apiError, optionalString, readJson, requireString } from "@/lib/api";
import { enforceRateLimit } from "@/lib/rate-limit";
import { getAdminContext, listLoginClinics, logout, newSessionToken, hashToken, SESSION_COOKIE, SESSION_TTL_HOURS } from "@/lib/auth";
import { createSession, getClinicBySlug, getClinicById, getUserByEmail } from "@/lib/db";
import { verifyPassword } from "@/lib/password";
import { AppError } from "@/lib/errors";

export const dynamic = "force-dynamic";

function sessionCookie(token: string, maxAge = SESSION_TTL_HOURS * 3600): string {
  return `${SESSION_COOKIE}=${encodeURIComponent(token)}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${maxAge}${process.env.NODE_ENV === "production" ? "; Secure" : ""}`;
}

export async function GET(request: Request) {
  const context = getAdminContext(request);
  return NextResponse.json({
    authenticated: Boolean(context),
    user: context?.user || null,
    clinicId: context?.clinicId || null,
    role: context?.role || null,
    clinics: listLoginClinics(),
  });
}

export async function POST(request: Request) {
  try {
    const body = await readJson(request);
    const action = optionalString(body.action, 20) || "login";

    if (action === "logout") {
      logout(request);
      return NextResponse.json({ authenticated: false }, { headers: { "Set-Cookie": sessionCookie("", 0) } });
    }

    if (action === "me") {
      const context = getAdminContext(request);
      return NextResponse.json({ authenticated: Boolean(context), user: context?.user || null, clinicId: context?.clinicId || null, role: context?.role || null });
    }

    enforceRateLimit(request, "admin-login", 10, 10 * 60_000);
    const email = requireString(body.email, "email", 200).toLowerCase();
    const password = requireString(body.password, "password", 200);
    const clinicRef = optionalString(body.clinicId, 100) || optionalString(body.clinicSlug, 100) || process.env.DEFAULT_CLINIC_ID || "";
    const clinic = clinicRef ? getClinicById(clinicRef) || getClinicBySlug(clinicRef) : listLoginClinics()[0] ? getClinicById(listLoginClinics()[0].id) : undefined;
    if (!clinic) throw new AppError("Clinic not found.", 404);
    const user = getUserByEmail(clinic.id, email);
    if (!user || !user.active || !verifyPassword(password, user.passwordHash)) {
      throw new AppError("Invalid email or password.", 401, "invalid_credentials");
    }
    const token = newSessionToken();
    createSession(user.id, clinic.id, hashToken(token));
    return NextResponse.json(
      { authenticated: true, user: { id: user.id, email: user.email, name: user.name, role: user.role, clinicId: clinic.id }, clinicId: clinic.id, clinics: listLoginClinics() },
      { headers: { "Set-Cookie": sessionCookie(token) } },
    );
  } catch (error) {
    return apiError(error);
  }
}
