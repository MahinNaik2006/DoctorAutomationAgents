import type { Doctor, Lang } from "./types";

export function todayKey(): string {
  return new Date().toISOString().slice(0, 10);
}

export function isValidDateKey(date: string): boolean {
  return /^\d{4}-\d{2}-\d{2}$/.test(date) && !Number.isNaN(Date.parse(`${date}T12:00:00`));
}

export function isFutureDate(date: string): boolean {
  return isValidDateKey(date) && date >= todayKey();
}

export function upcomingDateKeys(days = 14): string[] {
  const keys: string[] = [];
  for (let offset = 0; offset < days; offset += 1) {
    keys.push(new Date(Date.now() + offset * 86_400_000).toISOString().slice(0, 10));
  }
  return keys;
}

function minutesFromTime(time: string): number {
  const [hours, minutes] = time.split(":").map(Number);
  return (hours || 0) * 60 + (minutes || 0);
}

function timeFromMinutes(total: number): string {
  const hours = Math.floor(total / 60);
  const minutes = total % 60;
  return `${String(hours).padStart(2, "0")}:${String(minutes).padStart(2, "0")}`;
}

export function generateSlots(doctor: Doctor, date: string): string[] {
  if (!isFutureDate(date)) return [];
  const weekday = new Date(`${date}T12:00:00`).getDay();
  if (!doctor.workingDays.includes(weekday)) return [];
  const step = Math.max(10, doctor.slotMinutes || 30);
  const start = minutesFromTime(doctor.startTime);
  const end = minutesFromTime(doctor.endTime);
  const lunchStart = doctor.lunchStart ? minutesFromTime(doctor.lunchStart) : -1;
  const lunchEnd = doctor.lunchEnd ? minutesFromTime(doctor.lunchEnd) : -1;
  const slots: string[] = [];
  const now = new Date();
  const currentMinutes = now.getUTCHours() * 60 + now.getUTCMinutes();

  for (let minute = start; minute + step <= end; minute += step) {
    if (lunchStart >= 0 && minute >= lunchStart && minute < lunchEnd) continue;
    if (date === todayKey() && minute <= currentMinutes + 30) continue;
    slots.push(timeFromMinutes(minute));
  }
  return slots;
}

const LOCALES: Record<Lang, string> = { en: "en-IN", kn: "kn-IN", hi: "hi-IN" };

export function dateLabel(date: string, language: Lang = "en"): string {
  if (!isValidDateKey(date)) return date;
  try {
    return new Intl.DateTimeFormat(LOCALES[language], { weekday: "short", day: "numeric", month: "short" }).format(
      new Date(`${date}T12:00:00`),
    );
  } catch {
    return date;
  }
}

export function timeLabel(time: string, language: Lang = "en"): string {
  const [hours, minutes] = time.split(":").map(Number);
  const suffix = (hours || 0) >= 12 ? "PM" : "AM";
  const hour12 = (hours || 0) % 12 || 12;
  const value = `${hour12}:${String(minutes || 0).padStart(2, "0")} ${suffix}`;
  return language === "en" ? value : `${value} (${time})`;
}

export function formatMoney(cents: number, currency: string, language: Lang = "en"): string {
  try {
    return new Intl.NumberFormat(LOCALES[language], { style: "currency", currency: currency.toUpperCase() }).format(cents / 100);
  } catch {
    return `${currency.toUpperCase()} ${(cents / 100).toFixed(2)}`;
  }
}
