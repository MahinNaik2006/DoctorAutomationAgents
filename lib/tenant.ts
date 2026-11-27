import { getClinicById, getClinicBySlug } from "./db";
import { AppError } from "./errors";
import type { Clinic } from "./types";

function candidates(request: Request): string[] {
  const url = new URL(request.url);
  return [
    request.headers.get("x-clinic-id") || "",
    request.headers.get("x-clinic-slug") || "",
    url.searchParams.get("clinicId") || "",
    url.searchParams.get("clinic") || "",
    process.env.DEFAULT_CLINIC_ID || "",
  ].filter(Boolean);
}

export function clinicIdFromRequest(request: Request): string | undefined {
  return candidates(request)[0];
}

export function resolveClinic(request: Request): Clinic {
  for (const value of candidates(request)) {
    const clinic = getClinicById(value) || getClinicBySlug(value);
    if (clinic?.active) return clinic;
  }
  throw new AppError("Clinic not found or inactive.", 404, "clinic_not_found");
}

export function resolveOptionalClinic(request: Request): Clinic | undefined {
  try {
    return resolveClinic(request);
  } catch {
    return undefined;
  }
}
