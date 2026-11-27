import { getAvailableSlots } from "../db";
import type { BookingConnector, ConnectorContext, ConnectorResult } from "./types";

const ok = (details?: Record<string, unknown>): ConnectorResult => ({ simulated: false, details });

export const mockConnector: BookingConnector = {
  id: "mock",
  label: "MediBook local engine (mock)",
  async getAvailability(context: ConnectorContext, date: string) {
    const slots = context.doctor
      ? getAvailableSlots(context.clinic.id, context.doctor.id, date)
      : [];
    return { ...ok({ source: "local" }), slots };
  },
  async hold() {
    return ok({ note: "Hold is stored locally with a database uniqueness guarantee." });
  },
  async releaseHold() {
    return ok();
  },
  async createAppointment() {
    return ok();
  },
  async confirmAppointment() {
    return ok();
  },
  async cancelAppointment() {
    return ok();
  },
  async rescheduleAppointment() {
    return ok();
  },
};
