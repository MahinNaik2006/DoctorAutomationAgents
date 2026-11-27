import type { Appointment, Clinic, ConnectorId, Doctor } from "../types";

export interface ConnectorContext {
  clinic: Clinic;
  doctor?: Doctor;
  appointment?: Appointment;
}

export interface ConnectorResult {
  simulated: boolean;
  warning?: string;
  externalId?: string;
  details?: Record<string, unknown>;
}

export interface BookingConnector {
  readonly id: ConnectorId;
  readonly label: string;
  getAvailability(context: ConnectorContext, date: string): Promise<ConnectorResult & { slots: string[] }>;
  hold(context: ConnectorContext, slot: { date: string; time: string }): Promise<ConnectorResult>;
  releaseHold(context: ConnectorContext, externalId: string): Promise<ConnectorResult>;
  createAppointment(context: ConnectorContext, appointment: Appointment): Promise<ConnectorResult>;
  confirmAppointment(context: ConnectorContext, appointment: Appointment): Promise<ConnectorResult>;
  cancelAppointment(context: ConnectorContext, appointment: Appointment): Promise<ConnectorResult>;
  rescheduleAppointment(context: ConnectorContext, appointment: Appointment): Promise<ConnectorResult>;
}

export interface CalendarConnector {
  readonly id: "google";
  readonly label: string;
  syncAppointment(context: ConnectorContext): Promise<ConnectorResult>;
  deleteAppointment(context: ConnectorContext): Promise<ConnectorResult>;
}

export function configured(value: string | undefined): boolean {
  return Boolean(value && value.trim().length > 0);
}
