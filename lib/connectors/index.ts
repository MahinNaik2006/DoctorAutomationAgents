import type { Clinic, ConnectorId } from "../types";
import { fhirConnector } from "./fhir";
import { googleConnector } from "./google";
import { mockConnector } from "./mock";
import { restConnector } from "./rest";
import type { BookingConnector } from "./types";

const registry: Record<ConnectorId, BookingConnector> = {
  mock: mockConnector,
  rest: restConnector,
  google: mockConnector,
  fhir: fhirConnector,
};

export function getConnector(id: ConnectorId): BookingConnector {
  return registry[id] || mockConnector;
}

export function getClinicConnector(clinic: Clinic): BookingConnector {
  return getConnector(clinic.connectorId);
}

export function connectorHealth(clinic: Clinic): {
  id: ConnectorId;
  label: string;
  configured: boolean;
  mode: "live" | "simulated" | "local";
  note: string;
  calendar: { configured: boolean; label: string };
} {
  const connector = getClinicConnector(clinic);
  let configured = true;
  let mode: "live" | "simulated" | "local" = "local";
  let note = "Local SQLite slot engine with database-level double-booking protection.";
  if (clinic.connectorId === "rest") {
    configured = Boolean(clinic.restBaseUrl);
    mode = configured ? "live" : "simulated";
    note = configured ? "Calls the configured REST clinic API." : "REST URL not configured; local mock backend is used.";
  } else if (clinic.connectorId === "fhir") {
    configured = Boolean(clinic.fhirBaseUrl);
    mode = configured ? "live" : "simulated";
    note = configured ? "Maps and writes FHIR R4 Appointment resources." : "FHIR endpoint not configured; payloads are shown but not written.";
  } else if (clinic.connectorId === "google") {
    mode = "local";
    note = "Google Calendar is used as an event overlay; slots remain in the local engine.";
  }
  return {
    id: clinic.connectorId, label: connector.label, configured, mode, note,
    calendar: {
      configured: Boolean(clinic.googleCalendarId && process.env.GOOGLE_CLIENT_ID && process.env.GOOGLE_CLIENT_SECRET && process.env.GOOGLE_REFRESH_TOKEN),
      label: googleConnector.label,
    },
  };
}

export function registerConnector(id: ConnectorId, connector: BookingConnector): void {
  registry[id] = connector;
}
