export type PortalCategory = {
  id: string;
  slug: string;
  label: string;
  description: string;
  urgency: string;
  specialties: string[];
};

export type PortalService = {
  id: string;
  name: string;
  fee_cents: number;
  currency: string;
};

export type PortalDoctor = {
  id: string;
  name: string;
  specialty: string;
  title: string;
  workingDays: number[];
  startTime: string;
  endTime: string;
  slotMinutes: number;
  lunchStart: string;
  lunchEnd: string;
  online: boolean;
  categories: string[];
  services: PortalService[];
  slots?: string[];
};

export type PortalAppointment = {
  id: string;
  date: string;
  time: string;
  reason: string;
  urgency: string;
  status: string;
  payment_status: string;
  doctor_name?: string;
  service_name?: string;
  source?: string;
  hold_expires_at?: string | null;
};

export type PortalReport = {
  id: string;
  patient_id: string;
  patient_name: string;
  patient_phone: string;
  doctor_name?: string;
  appointment_date?: string;
  appointment_time?: string;
  type: string;
  title: string;
  summary: string;
  findings: string;
  plan: string;
  status: string;
  priority: string;
  due_date: string;
  created_at: string;
};

export type PortalReportPatient = {
  id: string;
  name: string;
  phone: string;
  report_count: number;
};

export type PortalReportSummary = {
  total: number;
  pending: number;
  surgeries: number;
  inspections: number;
  urgent: number;
};

export type PortalSession = {
  type: "doctor" | "patient";
  clinicId: string;
  user: { id: string; name: string; email: string; doctorId?: string; specialty?: string };
};

export async function portalFetch<T>(path: string, init: RequestInit = {}): Promise<T> {
  const headers = new Headers(init.headers);
  if (init.body && !headers.has("content-type")) headers.set("content-type", "application/json");
  const response = await fetch(`/api/py${path}`, {
    ...init,
    headers,
    credentials: "same-origin",
    cache: "no-store",
  });
  const payload = (await response.json().catch(() => ({}))) as T & { error?: string };
  if (!response.ok) throw new Error(payload.error || `Request failed (${response.status})`);
  return payload;
}
