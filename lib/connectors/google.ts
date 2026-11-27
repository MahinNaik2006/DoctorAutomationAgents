import type { Appointment } from "../types";
import type { CalendarConnector, ConnectorContext, ConnectorResult } from "./types";
import { configured } from "./types";

const CALENDAR_SCOPES = "https://www.googleapis.com/auth/calendar.events";

async function accessToken(): Promise<string> {
  const clientId = process.env.GOOGLE_CLIENT_ID || "";
  const clientSecret = process.env.GOOGLE_CLIENT_SECRET || "";
  const refreshToken = process.env.GOOGLE_REFRESH_TOKEN || "";
  if (!configured(clientId) || !configured(clientSecret) || !configured(refreshToken)) {
    throw new Error("Google Calendar credentials are not configured.");
  }
  const response = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      client_id: clientId, client_secret: clientSecret, refresh_token: refreshToken,
      grant_type: "refresh_token", scope: CALENDAR_SCOPES,
    }),
    signal: AbortSignal.timeout(8000),
  });
  if (!response.ok) throw new Error(`Google OAuth failed with ${response.status}`);
  const data = (await response.json()) as { access_token?: string };
  if (!data.access_token) throw new Error("Google OAuth returned no access token");
  return data.access_token;
}

function eventBody(context: ConnectorContext, appointment: Appointment): Record<string, unknown> {
  const start = `${appointment.date}T${appointment.time}:00`;
  const end = new Date(Date.parse(`${start}Z`) + 30 * 60_000).toISOString().replace("Z", "");
  return {
    summary: `${context.clinic.name} appointment ${appointment.id}`,
    description: `Patient: ${appointment.patientId}\nReason: ${appointment.reason}\nLanguage: ${appointment.language}\nPayment: ${appointment.paymentStatus}`,
    location: context.clinic.address,
    start: { dateTime: start, timeZone: context.clinic.timezone },
    end: { dateTime: end, timeZone: context.clinic.timezone },
    reminders: { useDefault: false, overrides: [{ method: "email", minutes: 60 }] },
  };
}

export const googleConnector: CalendarConnector = {
  id: "google",
  label: "Google Calendar",
  async syncAppointment(context: ConnectorContext): Promise<ConnectorResult> {
    const appointment = context.appointment;
    if (!appointment) return { simulated: true, warning: "No appointment supplied for calendar sync." };
    if (!configured(context.clinic.googleCalendarId)) {
      return { simulated: true, warning: "Google Calendar is not configured for this clinic; no event was created." };
    }
    const token = await accessToken();
    const response = await fetch(
      `https://www.googleapis.com/calendar/v3/calendars/${encodeURIComponent(context.clinic.googleCalendarId)}/events`,
      {
        method: "POST",
        headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
        body: JSON.stringify(eventBody(context, appointment)),
        signal: AbortSignal.timeout(8000),
      },
    );
    if (!response.ok) throw new Error(`Google Calendar insert failed with ${response.status}`);
    const data = (await response.json()) as { id?: string; htmlLink?: string };
    return { simulated: false, externalId: data.id, details: { htmlLink: data.htmlLink || "" } };
  },
  async deleteAppointment(context): Promise<ConnectorResult> {
    const appointment = context.appointment;
    if (!appointment?.calendarEventId) return { simulated: true, warning: "No calendar event id recorded." };
    if (!configured(context.clinic.googleCalendarId)) return { simulated: true, warning: "Google Calendar not configured." };
    const token = await accessToken();
    const response = await fetch(
      `https://www.googleapis.com/calendar/v3/calendars/${encodeURIComponent(context.clinic.googleCalendarId)}/events/${encodeURIComponent(appointment.calendarEventId)}`,
      { method: "DELETE", headers: { Authorization: `Bearer ${token}` }, signal: AbortSignal.timeout(8000) },
    );
    if (!response.ok && response.status !== 404) throw new Error(`Google Calendar delete failed with ${response.status}`);
    return { simulated: false };
  },
};
