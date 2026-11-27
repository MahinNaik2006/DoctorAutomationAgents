export function appBaseUrl(): string {
  return (process.env.APP_BASE_URL || "http://localhost:3000").replace(/\/$/, "");
}

export function holdMinutes(): number {
  return Number(process.env.HOLD_MINUTES || 10);
}
