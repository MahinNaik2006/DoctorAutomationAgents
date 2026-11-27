# MediBook AI — Architecture Specification

Version 2.0 — multi-clinic, connector-based appointment SaaS.

## 1. Tech stack

| Layer | Choice | Why |
|---|---|---|
| Runtime | Node.js 22+ (tested on 26) | Built-in `node:sqlite`, no native install step |
| Web | Next.js 16 App Router, React 19, TypeScript strict | Server route handlers + streaming-ready UI |
| Database | SQLite via `node:sqlite` `DatabaseSync`, WAL mode | Real ACID transactions, partial unique indexes for slot locking, zero external service for the demo |
| Payments | Stripe SDK in **test mode** + explicit demo provider | Gateway verification + webhooks; demo mode labelled in UI |
| AI | OpenAI-compatible Chat Completions API with **tools/function calling** via `fetch` | Tool results come only from the secure integration layer |
| Integration | Connector interface: Mock, REST, Google Calendar, FHIR-ready | Swap clinic backends without touching the engine |
| i18n | In-repo dictionary (en / kn / hi) | No runtime dependency; patient language persists in DB |
| Tests | Node built-in `node --test` against a live test server | True end-to-end HTTP coverage |
| Styling | Hand-written CSS design system | No UI framework dependency |

No secrets are stored in the client. Keys are read from `.venv` by `next.config.mjs`.

## 2. Multi-tenant model

Every domain row carries `clinic_id`. Tenant resolution order:

1. `x-clinic-id` header (widget SDK / server-to-server)
2. `?clinicId=` or `?clinic=` (slug) query parameter
3. Admin session cookie (admin console)
4. `DEFAULT_CLINIC_ID` env fallback

All repository functions take `clinicId` as their first argument and filter by it. No cross-tenant query exists. Admin sessions are bound to one clinic; a user cannot read another tenant's rows even with a valid session for their own.

## 3. Database schema (SQLite)

```
clinics(id, slug, name, logo_url, primary_color, welcome_message, languages,
        timezone, currency, address, phone, email, emergency_number,
        policy_json, faq_json, ai_settings_json, widget_json, payment_mode,
        connector_id, rest_base_url, rest_token_env, fhir_base_url,
        google_calendar_id, active, created_at, updated_at)

users(id, clinic_id, email, name, password_hash, role, active, created_at, updated_at)
  UNIQUE(clinic_id, email)   role = owner | admin | staff

sessions(token_hash, user_id, clinic_id, expires_at, created_at)

patients(id, clinic_id, phone, name, email, language, consent_at,
         consent_version, created_at, updated_at)
  UNIQUE(clinic_id, phone)

doctors(id, clinic_id, name, specialty, title, agent_id, working_days,
        start_time, end_time, slot_minutes, lunch_start, lunch_end,
        timezone, telehealth, active, connector_id, external_id, created_at, updated_at)

services(id, clinic_id, name, description, duration_minutes, fee_cents,
         currency, active, created_at, updated_at)

doctor_services(doctor_id, service_id)  PRIMARY KEY(doctor_id, service_id)

availability_rules(id, clinic_id, doctor_id, date_from, date_to, weekday,
                   type, start_time, end_time, reason, created_at)
  type = holiday | blocked | break

appointments(id, clinic_id, patient_id, doctor_id, service_id, date, time,
             reason, urgency, status, payment_status, payment_provider,
             amount_cents, currency, stripe_session_id, payment_intent_id,
             hold_expires_at, confirmed_at, cancelled_at, cancellation_reason,
             refund_status, calendar_event_id, connector_id,
             external_appointment_id, language, source, safety_flags,
             handoff_note, created_at, updated_at, version)
  status = held | awaiting_payment | confirmed | cancelled | completed
  CREATE UNIQUE INDEX active_slot ON appointments(doctor_id, date, time)
    WHERE status IN ('held','awaiting_payment','confirmed');

otp_challenges(id, clinic_id, phone, purpose, code_hash, expires_at,
               attempts, status, last_sent_at, created_at, updated_at)

verifications(token_hash, clinic_id, phone, patient_id, expires_at, used, created_at)

payments(id, clinic_id, appointment_id, provider, provider_ref, amount_cents,
         currency, status, mode, failure_reason, created_at, updated_at)
  UNIQUE(provider, provider_ref)   -- payment idempotency

webhook_events(provider, event_id, clinic_id, payload, processed_at)
  PRIMARY KEY(provider, event_id)  -- duplicate webhook protection

audit_logs(id, clinic_id, actor_type, actor_id, action, entity_type,
           entity_id, metadata, at, ip)

notification_logs(id, clinic_id, appointment_id, channel, template, status,
                  provider, payload, at)

conversations(id, clinic_id, patient_id, language, state_json, created_at, updated_at)
messages(id, clinic_id, conversation_id, role, content, created_at)
```

### Concurrency and holds

`createHold()` runs inside `db.transaction()` and inserts an appointment with
`status = held` and `hold_expires_at = now + 10 min`. The partial unique index makes
two concurrent holds for the same doctor/date/time impossible at the database level,
even across processes. `expireHolds()` (called on each booking read and by the jobs
route) cancels expired holds in a single transaction and emits an audit event.
`confirm()` only runs after server-side payment verification.

## 4. Folder structure

```
app/
  api/
    admin/[resource]/route.ts     CRUD + actions for console resources
    admin/auth/route.ts           login / logout / session
    appointments/route.ts         patient lookup / create
    appointments/[id]/route.ts    read / cancel / reschedule
    catalog/route.ts              doctors + services + clinic config
    chat/route.ts                 AI orchestrator (tool calls via integration layer)
    embed.js/route.ts             one-script widget loader
    health/route.ts
    jobs/reminders/route.ts       protected reminder worker
    notifications/test/route.ts
    otp/request/route.ts, otp/verify/route.ts
    payments/checkout/route.ts, payments/demo/route.ts,
    payments/refund/route.ts, payments/webhook/route.ts
    slots/route.ts
    widget/config/route.ts
  admin/page.tsx                  protected console
  pay/demo/page.tsx
  payment/success/page.tsx, payment/cancel/page.tsx
  page.tsx                        product landing + live widget
  widget/page.tsx                 embeddable patient chat (iframe target)
components/
  AdminConsole.tsx, BookingWorkspace.tsx, DemoPayment.tsx
lib/
  ai.ts                           tool-calling loop + deterministic fallback planner
  auth.ts, api.ts, consent.ts, db.ts, errors.ts, i18n.ts,
  integration-layer.ts            ONLY path from AI to side effects
  notifications.ts, otp.ts, payments.ts, rate-limit.ts, safety.ts,
  seed.ts, slots.ts, tenant.ts, types.ts
  connectors/{index,types,mock,rest,google,fhir}.ts
docs/ARCHITECTURE.md
tests/e2e.test.mjs
n8n/medibook-appointment-agent.json   optional legacy automation workflow
```

## 5. API endpoints

Public (tenant-scoped):

| Method | Path | Purpose |
|---|---|---|
| GET | `/api/health` | configuration + connector status |
| GET | `/api/widget/config?clinicId=` | logo, colour, welcome text, FAQs, languages |
| GET | `/api/catalog` | doctors, services, clinic policies |
| GET | `/api/slots?doctorId=&date=&serviceId=` | real availability incl. rules and holds |
| POST | `/api/chat` | conversational booking; returns conversation state |
| POST | `/api/otp/request` | phone OTP (hashed; demo code when no provider) |
| POST | `/api/otp/verify` | verify OTP, create/update patient after consent |
| GET | `/api/appointments?phone=&token=` | returning patient history |
| PATCH | `/api/appointments/[id]` | cancel / reschedule with verification token |
| POST | `/api/payments/checkout` | Stripe test checkout or labelled demo |
| POST | `/api/payments/demo` | sandbox simulation: success/failure/pending/timeout/duplicate |
| POST | `/api/payments/webhook` | Stripe signature verification + idempotency |
| GET | `/api/embed.js` | one-script loader |

Admin (cookie session + RBAC):

| Resource | Operations |
|---|---|
| `dashboard` | GET analytics, today's overview |
| `doctors`, `services`, `staff` | GET / POST / PATCH / DELETE |
| `availability` | GET / POST / DELETE rules |
| `patients` | GET / PATCH / DELETE (data deletion workflow) |
| `appointments` | GET / PATCH (confirm, cancel, reschedule) |
| `refunds` | POST refund with policy validation |
| `policies`, `faq`, `widget`, `ai` | GET / PATCH |
| `logs`, `notifications`, `connectors` | GET; `notifications` also POST test |

Jobs: `POST /api/jobs/reminders` with `INTERNAL_API_TOKEN`.

## 6. AI tool boundary

The model receives tool definitions only. Every tool call is executed by
`lib/integration-layer.ts`, which:

1. resolves tenant from the request context (never from the model),
2. checks the tool is allow-listed and rate-limited,
3. resolves the clinic's connector through `lib/connectors/index.ts`,
4. performs the action in a DB transaction where applicable,
5. writes an audit event,
6. returns a compact JSON result to the model.

The model never sees a DB handle, an admin token, a payment secret, or a raw
SQL string. If the model returns an unknown tool, malformed arguments, or asks
for a diagnosis, the call is rejected and the deterministic demo planner takes
over with a safe reply and human-handoff option.

## 7. Connectors

| ID | Backend | Production behaviour | Unconfigured behaviour |
|---|---|---|---|
| `mock` | Local SQLite engine | Authoritative slot/hold store | Always available |
| `rest` | Generic REST clinic API (`rest_base_url`, token from env) | `GET /slots`, `POST /holds`, `POST /appointments`, `PATCH /appointments/:id`, `DELETE /holds/:id` | Explicitly reports `simulated: true` and uses local holds |
| `google` | Google Calendar (OAuth refresh token) | Freebusy + event insert + ICS | Reports `calendar: not_configured`, never claims a sync |
| `fhir` | FHIR R4 Appointment/Slot resources | Search Slot, create/update Appointment | Reports `simulated: true` with mapped payload |

Adding a backend = add one file in `lib/connectors/` implementing `BookingConnector`
and register it in `lib/connectors/index.ts`. The booking engine is unchanged.

## 8. Conversation state machine

`new → details → slot → hold → otp → payment → confirmed`

- Only missing fields are requested; name, phone, reason and service can be collected together.
- Modification intents (`change doctor`, `move to Friday 4pm`, `cancel`) mutate the
  existing conversation state; they never restart the flow.
- A summary with doctor, service, date, time, clinic, patient and fee is rendered
  before payment. `confirmed` is set only after payment verification or when the
  fee is zero.
- Language chosen at any time is stored on the conversation and patient and is used
  for replies, OTP, receipts and reminders.

## 9. Safety

Deterministic regex/semantic guardrails in `lib/safety.ts` run **before** the model
and again on every reply. Emergency phrases in all three languages return an
immediate emergency card with `clinic.emergency_number` and `112`, block booking,
and never call the LLM. No diagnosis or medication advice is allowed; uncertain
cases raise a `handoff` flag for staff review.

## 10. Deployment notes

- Single-node demo: `npm run build && npm start`. SQLite file at `data/medibook.sqlite`.
- Multi-instance production: point the repository layer at Postgres and replace
  the partial index with `SELECT ... FOR UPDATE`; connector, AI and route code is unchanged.
- Set `INTERNAL_API_TOKEN`, `OTP_SECRET`, `STRIPE_*`, admin seed password and AI keys
  from a secret manager. Never commit `.venv`.
- Stripe webhook endpoint: `/api/payments/webhook`; use Stripe CLI or dashboard test signing secret.
