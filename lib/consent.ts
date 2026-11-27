import { translate } from "./i18n";
import type { Lang } from "./types";

export const CONSENT_VERSION = "2026-01";

export function consentText(language: Lang): string {
  return translate(language, "patient.consent");
}

export function requireConsent(value: unknown, language: Lang): void {
  if (value !== true) {
    throw new Error(`${translate(language, "patient.consent")} (${CONSENT_VERSION})`);
  }
}
