import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, rmSync } from "node:fs";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { after, test } from "node:test";

const root = resolve(new URL("..", import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, "$1"));
const tempDir = mkdtempSync(join(tmpdir(), "medibook-e2e-"));
let server;
let baseUrl = "";
let logs = "";

function sleep(ms) {
  return new Promise((done) => setTimeout(done, ms));
}

async function freePort() {
  return new Promise((done, reject) => {
    const probe = createServer();
    probe.once("error", reject);
    probe.listen(0, "127.0.0.1", () => {
      const address = probe.address();
      probe.close(() => done(address.port));
    });
  });
}

async function waitForServer() {
  for (let attempt = 0; attempt < 120; attempt++) {
    try {
      const response = await fetch(`${baseUrl}/api/health`);
      if (response.ok) return;
    } catch {
      await sleep(1000);
    }
  }
  throw new Error(`Next server did not start.\n${logs.slice(-6000)}`);
}

async function requestJson(path, init = {}) {
  const response = await fetch(`${baseUrl}${path}`, {
    ...init,
    headers: { "Content-Type": "application/json", ...(init.headers || {}) },
  });
  const text = await response.text();
  let body;
  try {
    body = text ? JSON.parse(text) : null;
  } catch {
    body = text;
  }
  if (!response.ok) {
    throw new Error(`${init.method || "GET"} ${path} -> ${response.status}: ${text.slice(0, 800)}`);
  }
  return { body, response };
}

function cookieFrom(response) {
  const values = typeof response.headers.getSetCookie === "function"
    ? response.headers.getSetCookie()
    : [response.headers.get("set-cookie") || ""];
  return values.map((value) => value.split(";")[0]).filter(Boolean).join("; ");
}

function dateFromNow(days) {
  const date = new Date();
  date.setDate(date.getDate() + days);
  return date.toISOString().slice(0, 10);
}

after(async () => {
  if (server?.pid) {
    try {
      if (process.platform === "win32") {
        spawnSync("taskkill", ["/PID", String(server.pid), "/T", "/F"], { stdio: "ignore" });
      } else {
        server.kill("SIGTERM");
      }
    } catch {
      server.kill();
    }
  }
  await sleep(500);
  try {
    rmSync(tempDir, { recursive: true, force: true });
  } catch {
    // temp cleanup is best effort
  }
});

test("multi-clinic booking, payment and admin flow", { timeout: 240_000 }, async () => {
  const port = await freePort();
  baseUrl = `http://127.0.0.1:${port}`;
  const mode = existsSync(join(root, ".next/BUILD_ID")) ? "start" : "dev";
  server = spawn(process.execPath, [join(root, "node_modules/next/dist/bin/next"), mode, "-p", String(port)], {
    cwd: root,
    env: {
      ...process.env,
      APP_BASE_URL: baseUrl,
      DATABASE_PATH: join(tempDir, "medibook.sqlite"),
      DEFAULT_CLINIC_ID: "northstar-clinic",
      INTERNAL_API_TOKEN: "e2e-internal-token",
      OTP_SECRET: "e2e-otp-secret",
      ALLOW_DEV_OTP: "true",
      SEED_ADMIN_PASSWORD: "Demo@12345",
      NEXT_TELEMETRY_DISABLED: "1",
    },
    stdio: ["ignore", "pipe", "pipe"],
  });
  server.stdout.on("data", (chunk) => { logs += chunk.toString(); });
  server.stderr.on("data", (chunk) => { logs += chunk.toString(); });
  await waitForServer();

  const health = (await requestJson("/api/health")).body;
  assert.equal(health.status, "ok");
  assert.equal(health.clinics.length, 3);
  assert.deepEqual(health.clinics.map((clinic) => clinic.slug).sort(), ["horizon", "lakeside", "northstar"]);

  const clinic = health.clinics.find((item) => item.slug === "northstar");
  assert.ok(clinic);
  const headers = { "x-clinic-id": clinic.id };

  const catalog = (await requestJson("/api/catalog", { headers })).body;
  assert.ok(catalog.doctors.length > 0);
  assert.ok(catalog.services.length > 0);
  const doctor = catalog.doctors[0];
  const service = catalog.services[0];

  let date = "";
  let time = "";
  for (let offset = 1; offset <= 14; offset++) {
    const candidate = dateFromNow(offset);
    const slots = (await requestJson(`/api/slots?doctorId=${doctor.id}&date=${candidate}`, { headers })).body;
    if (slots.slots.length) {
      date = candidate;
      time = slots.slots[0];
      break;
    }
  }
  assert.ok(date && time, "expected at least one bookable slot");

  const emergency = (await requestJson("/api/chat", {
    method: "POST",
    headers,
    body: JSON.stringify({ message: "There is severe chest pain and I cannot breathe", language: "en" }),
  })).body;
  assert.equal(emergency.emergency, true);
  assert.equal(emergency.urgent, true);
  assert.equal(emergency.summary, undefined);

  const phone = "9876543210";
  const otpRequest = (await requestJson("/api/otp/request", {
    method: "POST",
    headers,
    body: JSON.stringify({ phone }),
  })).body;
  assert.ok(otpRequest.challengeId);
  assert.ok(otpRequest.devCode, "expected simulated OTP in development");

  const verification = (await requestJson("/api/otp/verify", {
    method: "POST",
    headers,
    body: JSON.stringify({
      challengeId: otpRequest.challengeId,
      phone,
      code: otpRequest.devCode,
      name: "Test Patient",
      email: "test.patient@example.com",
      language: "en",
      consent: true,
    }),
  })).body;
  assert.ok(verification.verificationToken);

  const hold = (await requestJson("/api/chat", {
    method: "POST",
    headers,
    body: JSON.stringify({
      message: "Reserve this slot",
      language: "en",
      intent: "hold",
      verificationToken: verification.verificationToken,
      patient: { name: "Test Patient", phone, email: "test.patient@example.com", reason: "Routine follow-up", consent: true },
      selection: { doctorId: doctor.id, serviceId: service.id, date, time },
    }),
  })).body;
  assert.equal(hold.summary?.status, "held");
  const appointmentId = hold.summary.appointmentId;

  const afterHold = (await requestJson(`/api/slots?doctorId=${doctor.id}&date=${date}`, { headers })).body;
  assert.equal(afterHold.slots.includes(time), false, "held slot must leave availability");

  const checkout = (await requestJson("/api/payments/checkout", {
    method: "POST",
    headers,
    body: JSON.stringify({ appointmentId, verificationToken: verification.verificationToken, phone, method: "demo" }),
  })).body;
  assert.equal(checkout.mode, "demo");
  const token = new URL(checkout.checkoutUrl).searchParams.get("token");
  assert.ok(token);

  const payment = (await requestJson("/api/payments/demo", {
    method: "POST",
    headers,
    body: JSON.stringify({ appointmentId, token, outcome: "success" }),
  })).body;
  assert.equal(payment.summary.status, "confirmed");
  assert.equal(payment.summary.paymentStatus, "paid");

  const duplicate = (await requestJson("/api/payments/demo", {
    method: "POST",
    headers,
    body: JSON.stringify({ appointmentId, token, outcome: "duplicate" }),
  })).body;
  assert.equal(duplicate.summary.status, "confirmed");

  const adminLogin = await requestJson("/api/admin/auth", {
    method: "POST",
    body: JSON.stringify({ clinicId: clinic.id, email: "admin@northstar.demo", password: "Demo@12345" }),
  });
  const adminCookie = cookieFrom(adminLogin.response);
  assert.ok(adminCookie.includes("medibook_session"));

  const appointments = (await requestJson("/api/admin/appointments", { headers: { cookie: adminCookie } })).body;
  assert.ok(appointments.some((item) => item.appointmentId === appointmentId && item.status === "confirmed"));

  const dashboard = (await requestJson("/api/admin/dashboard", { headers: { cookie: adminCookie } })).body;
  assert.ok(dashboard.stats.confirmed >= 1);

  const otherAdmin = await requestJson("/api/admin/auth", {
    method: "POST",
    body: JSON.stringify({ clinicSlug: "lakeside", email: "admin@lakeside.demo", password: "Demo@12345" }),
  });
  const otherCookie = cookieFrom(otherAdmin.response);
  const otherAppointments = (await requestJson("/api/admin/appointments", { headers: { cookie: otherCookie } })).body;
  assert.equal(otherAppointments.some((item) => item.appointmentId === appointmentId), false, "admin sessions must be tenant-bound");

  const logsResponse = (await requestJson("/api/admin/logs", { headers: { cookie: adminCookie } })).body;
  assert.ok(logsResponse.audit.some((event) => event.action === "appointment.confirmed"));
});
