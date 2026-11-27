# MediBook AI

Multi-clinic, connector-based appointment booking SaaS. A multilingual assistant checks real availability, holds a slot, verifies the patient with OTP, takes test-mode payment, and confirms only after server-side verification.

## Quick start

```powershell
npm install
Copy-Item .venv.example .venv
npm run dev
```

Open `http://localhost:3000`.

The doctor/patient portals and n8n endpoints need the Python backend. In a second terminal:

```powershell
python -m pip install -r services/python/requirements.txt
npm run python:dev
```

It runs on `http://127.0.0.1:8000`; Next forwards `/api/py/*` to it, so the browser only talks to port 3000.

`.venv` is loaded by `next.config.mjs` and by the Python service. Never commit it.

Seeded demo clinics:

| Clinic | Slug | Connector | Admin login |
| --- | --- | --- | --- |
| Northstar Multi-Speciality Clinic | `northstar` | `mock` (local SQLite engine) | `admin@northstar.demo` |
| Lakeside Family Health | `lakeside` | `rest` (REST API adapter) | `admin@lakeside.demo` |
| Horizon Care Network | `horizon` | `fhir` (FHIR R4 adapter) | `admin@horizon.demo` |

Password: `Demo@12345` unless `SEED_ADMIN_PASSWORD` was set before the database was created.

## Architecture

- **Next.js 16 App Router + React 19 + TypeScript strict** for UI and API routes.
- **Node built-in `node:sqlite`** with WAL mode and transactions. No native database install.
- **Python FastAPI service** under `services/python` owns doctor/patient portals, problem-category guidance, slot/booking APIs and n8n callbacks, sharing the same SQLite database. Next proxies `/api/py/*` so the browser only calls port 3000.
- **Partial unique index** prevents double booking for active holds/payments/confirmations.
- **Tenant isolation** via `x-clinic-id`, `x-clinic-slug`, `?clinicId`, `?clinic`, or `DEFAULT_CLINIC_ID`.
- **AI tool boundary**: the model never writes to the DB. Every side effect goes through `lib/integration-layer.ts`, which checks an allow-list, applies tenant context, calls a connector, and writes an audit event.
- **Connectors**: `mock`, `rest`, `google`, `fhir` implement one `BookingConnector` interface. Add a backend without changing the engine.
- ** Payments**: Stripe test-mode checkout + signed webhooks, plus a clearly labelled demo provider with success/failure/pending/timeout/duplicate outcomes.
- **i18n**: English, Kannada and Hindi dictionaries; language persists in conversation, patient, notifications and reminders.
- **Safety**: deterministic emergency guardrails run before the LLM; no diagnosis or medical advice.

Full design notes: `docs/ARCHITECTURE.md`.

## Demo flow

1. Choose a clinic tab on the home page.
2. Enter name, mobile, email and reason. Accept consent.
3. Request the verification code. In development the code is displayed because no SMS provider is configured.
4. Verify the code.
5. Choose doctor, service, date and an available slot.
6. Reserve the slot. Review the summary.
7. Continue to payment. With no Stripe key the demo payment page appears; choose `success`.
8. Open `/admin`, sign in with the clinic admin account, and inspect appointments, audit logs and connector status.

## Doctor and patient portals

- `/doctor/login` signs in doctors seeded from the `doctors` catalog; password is `Demo@12345` unless `SEED_ADMIN_PASSWORD` was set before the database was created. The current demo email is returned by `/api/py/api/portal/meta` and shown on the login page (e.g. `arjun.nair@northstar.demo`).
- `/doctor` lets a doctor set daily timings, add/remove recurrence rules, review booked appointments, confirm and cancel them.
- `/patient/login` uses phone + OTP. The mock notification provider exposes `devCode` in the API response in development.
- `/patient` groups logged-in doctors by the patient's pain/problem category (`fever`, `cough`, `chest_pain`, `headache`, `stomach_pain`, `back_pain`, `skin`, `anxiety`, `other`), shows only doctors currently logged in, filters slot availability by date and telehealth preference, and lets the patient hold/confirm/cancel or join the waitlist.
- A doctor must set timings before their slots appear to patients. Tenant isolation is preserved: both portals operate only on the clinic resolved by `x-clinic-id`, `x-clinic-slug`, `?clinic` or `DEFAULT_CLINIC_ID`.

The same booking flow also works in the embeddable widget at `/widget?clinic=northstar&lang=en`.

Embed on another site:

```html
<script src="http://localhost:3000/api/embed.js?clinic=lakeside&lang=en&position=bottom-right"></script>
```

## API

Public, tenant-scoped:

| Method | Path | Purpose |
| --- | --- | --- |
| GET | `/api/health` | Configuration and connector status |
| GET | `/api/widget/config` | Branding, languages, policies, FAQs |
| GET | `/api/catalog` | Doctors, services, connector status |
| GET | `/api/slots?doctorId=&date=` | Real availability |
| POST | `/api/chat` | Tool-calling assistant with deterministic fallback |
| POST | `/api/otp/request`, `/api/otp/verify` | Phone verification |
| GET | `/api/appointments?phone=&token=` | Returning patient history |
| PATCH | `/api/appointments/[id]` | Cancel or reschedule |
| POST | `/api/payments/checkout` | Stripe test checkout or demo checkout |
| POST | `/api/payments/demo` | Sandbox outcome simulation |
| POST | `/api/payments/webhook` | Stripe signed webhook |
| GET | `/api/embed.js` | One-script widget loader |

Admin (cookie session + RBAC): `/api/admin/auth`, `/api/admin/[resource]`.
Jobs: `POST /api/jobs/reminders` with `x-medibook-token: $INTERNAL_API_TOKEN`.
Notifications: `POST /api/notifications/test` with an admin session.

Python-backed portal APIs are proxied through Next at `/api/py/...`:

| Method | Path (browser) | Purpose |
| --- | --- | --- |
| GET | `/api/py/api/health` | Python service health |
| GET | `/api/py/api/portal/meta` | Pain/problem categories and session |
| POST | `/api/py/api/portal/doctor/login` | Doctor session |
| POST | `/api/py/api/portal/patient/otp/request` | Test-mode OTP (returns `devCode`) |
| POST | `/api/py/api/portal/patient/login` | Patient session |
| GET | `/api/py/api/portal/doctors` | Logged-in doctors by category/date |
| GET | `/api/py/api/portal/slots` | Python-calculated slots |
| POST | `/api/py/api/portal/bookings` | Hold a slot |
| POST | `/api/py/api/portal/bookings/[id]/confirm` | Confirm + dispatch n8n |
| POST | `/api/py/api/portal/bookings/[id]/cancel` | Cancel + dispatch n8n rescue |
| GET/POST | `/api/py/api/portal/waitlist` | Waitlist entries |
| GET/PUT | `/api/py/api/portal/doctor/timings` | Doctor daily timings |
| GET/POST/DELETE | `/api/py/api/portal/doctor/availability` | Recurrence rules |

Internal n8n callbacks (header `x-medibook-token: $INTERNAL_API_TOKEN`): `POST /api/py/api/n8n/confirm`, `POST /api/py/api/n8n/waitlist/rescue`, `POST /api/py/api/n8n/payment/verify`.

## Configuration

Important variables in `.venv`:

```env
APP_BASE_URL=http://localhost:3000
DATABASE_PATH=./data/medibook.sqlite
DEFAULT_CLINIC_ID=northstar-clinic
INTERNAL_API_TOKEN=change-me-internal-token
OTP_SECRET=change-me-otp-hmac-secret
SEED_ADMIN_PASSWORD=Demo@12345

OPENAI_API_KEY=
NORTHSTAR_OPENAI_API_KEY=
LAKESIDE_OPENAI_API_KEY=
HORIZON_OPENAI_API_KEY=

STRIPE_SECRET_KEY=
STRIPE_WEBHOOK_SECRET=

NOTIFICATION_PROVIDER=mock
NOTIFICATION_WEBHOOK_URL=
LAKESIDE_REST_URL=
HORIZON_FHIR_URL=
```

Python/n8n additions:

```env
PYTHON_API_URL=http://127.0.0.1:8000
PYTHON_PORT=8000
N8N_APPOINTMENT_WEBHOOK_URL=
N8N_CANCEL_WEBHOOK_URL=
N8N_PAYMENT_WEBHOOK_URL=
```

`N8N_INTERNAL_TOKEN` in n8n must match `INTERNAL_API_TOKEN` in `.venv`.

Without an AI key the assistant uses a deterministic planner and the full flow still works. Without Stripe the app uses labelled demo payment. `STRIPE_SECRET_KEY` must be a test key (`sk_test_...`) for the demo; production live mode is not enabled by seed data.

## n8n appointment workflow

Import `n8n/medibook-appointment-agent.json` into n8n and set n8n environment variables:

```env
MEDIBOOK_BASE_URL=http://localhost:3000
MEDIBOOK_INTERNAL_TOKEN=change-me-internal-token
GOOGLE_CALENDAR_ID=
```

Connect Google Calendar and Gmail OAuth2 credentials on the yellow nodes, then activate the workflow. Copy its three webhook URLs into `.venv` as `N8N_APPOINTMENT_WEBHOOK_URL`, `N8N_CANCEL_WEBHOOK_URL` and `N8N_PAYMENT_WEBHOOK_URL`. Python invokes them opportunistically after confirm/cancel; if they are empty nothing is sent.

The workflow calls back into `Next -> Python` at `/api/py/api/n8n/confirm`, `/api/py/api/n8n/waitlist/rescue` and `/api/py/api/n8n/payment/verify`. `Safety Sentinel` blocks emergency reasons before any booking and attaches a `Triage DNA` score. `Waitlist Rescue` fills a cancelled slot from the ranked waitlist. The payment branch verifies the payment in MediBook before emailing the receipt.

Forward Stripe test events locally:

```powershell
stripe listen --forward-to localhost:3000/api/payments/webhook
```

## Commands

```powershell
npm run dev
npm run python:dev
npm run typecheck
npm run lint
npm run test
npm run python:test
npm run build
npm start
npm run verify
```

`npm run verify` runs typecheck, lint, build, Node tests and Python tests in one command. Tests use a production build automatically when `.next/BUILD_ID` exists, otherwise they fall back to the dev server.

Tests use a separate SQLite file and a live Next server started on an ephemeral port. Delete `data/medibook.sqlite` (or run `npm run db:reset`) to regenerate seed data after changing seed defaults.

Medical disclaimer: this is AI-assisted intake and booking software, not a diagnostic system and not for emergencies.
