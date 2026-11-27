from __future__ import annotations

import json
import re
import secrets
from contextlib import asynccontextmanager
from datetime import datetime, timedelta, timezone
from typing import Any

from fastapi import FastAPI, Query, Request, Response
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse, StreamingResponse
from pydantic import BaseModel, Field

from . import db, events, n8n, voice
from .auth import hash_otp, hash_token, new_token, normalize_phone, valid_internal_token, verify_password
from .config import DATABASE_PATH, SESSION_COOKIE, SESSION_TTL_HOURS
from .safety import analyze as analyze_safety


@asynccontextmanager
async def lifespan(_: FastAPI):
    db.init_db()
    yield


app = FastAPI(title="MediBook Portal API", version="1.0.0", lifespan=lifespan)
app.add_middleware(
    CORSMiddleware,
    allow_origins=["http://localhost:3000", "http://127.0.0.1:3000"],
    allow_origin_regex=r"http://(localhost|127\.0\.0\.1):\d+",
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)


@app.exception_handler(db.DomainError)
def domain_error(_: Request, error: db.DomainError) -> JSONResponse:
    return JSONResponse({"error": error.message, "code": error.code}, status_code=error.status)


class DoctorLogin(BaseModel):
    clinicId: str = ""
    email: str
    password: str


class OtpRequest(BaseModel):
    clinicId: str = ""
    phone: str


class PatientLogin(BaseModel):
    clinicId: str = ""
    challengeId: str
    phone: str
    code: str
    name: str = ""
    email: str = ""
    consent: bool = False


class TimingUpdate(BaseModel):
    workingDays: list[int] | None = None
    startTime: str | None = None
    endTime: str | None = None
    lunchStart: str | None = None
    lunchEnd: str | None = None
    slotMinutes: int | None = None


class RuleCreate(BaseModel):
    type: str = "blocked"
    dateFrom: str = ""
    dateTo: str = ""
    weekday: int | None = None
    startTime: str = ""
    endTime: str = ""
    reason: str = ""


class PatientReportCreate(BaseModel):
    patientId: str
    appointmentId: str = ""
    type: str = "lab"
    title: str = ""
    summary: str = ""
    findings: str = ""
    plan: str = ""
    status: str = "ordered"
    priority: str = "routine"
    dueDate: str = ""


class PatientReportUpdate(BaseModel):
    type: str | None = None
    title: str | None = None
    summary: str | None = None
    findings: str | None = None
    plan: str | None = None
    status: str | None = None
    priority: str | None = None
    dueDate: str | None = None


class BookingCreate(BaseModel):
    doctorId: str
    serviceId: str
    date: str
    time: str
    categoryId: str
    note: str = ""


class WaitlistCreate(BaseModel):
    doctorId: str
    categoryId: str = ""
    dateFrom: str
    dateTo: str = ""


class N8nConfirm(BaseModel):
    appointmentId: str
    clinicId: str = ""
    calendarEventId: str = ""
    handoffNote: str = ""
    safetyFlags: list[str] = Field(default_factory=list)
    triageScore: int | None = None
    eventId: str = ""


class N8nAppointment(BaseModel):
    appointmentId: str
    clinicId: str = ""


class VoiceCall(BaseModel):
    clinicId: str = ""
    doctorId: str = ""
    language: str = "auto"
    transcript: str = ""
    phone: str = ""
    date: str = ""


class VoiceBooking(BaseModel):
    clinicId: str = ""
    doctorId: str
    phone: str
    date: str
    time: str
    language: str = "en"
    note: str = ""


def clinic_for(request: Request, conn: Any, requested: str = "") -> dict[str, Any]:
    candidate = requested or request.query_params.get("clinicId") or request.headers.get("x-clinic-id", "")
    clinic = db.resolve_clinic(conn, candidate)
    if not clinic:
        raise db.DomainError("Clinic not found or inactive.", 404, "clinic_not_found")
    return clinic


def session_for(request: Request, conn: Any) -> dict[str, Any] | None:
    token = request.cookies.get(SESSION_COOKIE)
    if not token:
        return None
    session = conn.execute(
        "SELECT * FROM portal_sessions WHERE token_hash = ? AND expires_at > ?",
        (hash_token(token), db.utcnow()),
    ).fetchone()
    if not session:
        return None
    result = db.row(session) or {}
    if result.get("user_type") == "doctor":
        user = conn.execute("SELECT id, clinic_id, name, email, doctor_id FROM users WHERE id = ? AND active = 1", (result.get("user_id"),)).fetchone()
    else:
        user = conn.execute("SELECT id, clinic_id, name, email FROM patients WHERE id = ?", (result.get("user_id"),)).fetchone()
    if not user:
        return None
    result.update(db.row(user) or {})
    return result


def require_session(request: Request, conn: Any, kind: str | None = None) -> dict[str, Any]:
    session = session_for(request, conn)
    if not session or (kind and session.get("user_type") != kind):
        raise db.DomainError("Please sign in to continue.", 401, "unauthorized")
    return session


def require_internal(request: Request) -> None:
    if not valid_internal_token({"x-medibook-token": request.headers.get("x-medibook-token", ""), "authorization": request.headers.get("authorization", "")}):
        raise db.DomainError("Invalid internal token.", 401, "unauthorized")


def new_session(response: Response, conn: Any, user_type: str, user_id: str, clinic_id: str) -> None:
    token = new_token()
    stamp = db.utcnow()
    expires = (datetime.now(timezone.utc) + timedelta(hours=SESSION_TTL_HOURS)).isoformat().replace("+00:00", "Z")
    conn.execute(
        "INSERT INTO portal_sessions (token_hash,user_type,user_id,clinic_id,expires_at,created_at) VALUES (?,?,?,?,?,?)",
        (hash_token(token), user_type, user_id, clinic_id, expires, stamp),
    )
    if user_type == "doctor":
        conn.execute("UPDATE users SET last_login_at = ? WHERE id = ?", (stamp, user_id))
    response.set_cookie(
        SESSION_COOKIE,
        token,
        max_age=SESSION_TTL_HOURS * 3600,
        httponly=True,
        samesite="lax",
        secure=False,
        path="/",
    )


def doctor_payload(conn: Any, doctor: dict[str, Any], clinic_id: str, date: str = "", category_id: str = "") -> dict[str, Any]:
    online = conn.execute(
        """SELECT 1 FROM portal_sessions s JOIN users u ON u.id = s.user_id AND s.user_type='doctor'
           WHERE u.doctor_id = ? AND s.clinic_id = ? AND s.expires_at > ? LIMIT 1""",
        (doctor["id"], clinic_id, db.utcnow()),
    ).fetchone()
    category_ids = {str(item["category_id"]) for item in conn.execute("SELECT category_id FROM doctor_categories WHERE doctor_id = ?", (doctor["id"],)).fetchall()}
    item = {
        "id": doctor["id"],
        "name": doctor["name"],
        "specialty": doctor["specialty"],
        "title": doctor.get("title", ""),
        "workingDays": json.loads(doctor.get("working_days") or "[]"),
        "startTime": doctor.get("start_time", ""),
        "endTime": doctor.get("end_time", ""),
        "slotMinutes": doctor.get("slot_minutes", 30),
        "lunchStart": doctor.get("lunch_start", ""),
        "lunchEnd": doctor.get("lunch_end", ""),
        "online": bool(online),
        "categories": [cat["label"] for cat in db.categories(conn, clinic_id) if cat["id"] in category_ids],
        "services": db.doctor_services(conn, doctor["id"]),
    }
    if date:
        item["slots"] = db.available_slots(conn, clinic_id, doctor["id"], date)
    if category_id:
        item["matchesCategory"] = doctor["id"] in db.category_doctors(conn, clinic_id, category_id)
    return item


@app.get("/api/events/stream")
def event_stream() -> StreamingResponse:
    return StreamingResponse(
        events.stream(),
        media_type="text/event-stream",
        headers={"Cache-Control": "no-cache", "Connection": "keep-alive", "X-Accel-Buffering": "no"},
    )


@app.post("/api/events/publish")
def publish_event(request: Request, payload: dict[str, Any]) -> dict[str, Any]:
    require_internal(request)
    kind = str(payload.get("type") or "test")
    body = payload.get("payload") if isinstance(payload.get("payload"), dict) else {}
    events.publish(kind, body)
    return {"published": True, "type": kind}


@app.get("/api/health")
def health() -> dict[str, Any]:
    return {
        "service": "medibook-python",
        "status": "ok",
        "database": str(DATABASE_PATH),
        "features": ["doctor-portal", "patient-portal", "pain-categories", "n8n", "voice-agent", "voice-booking", "doctor-reports", "realtime-sync"],
    }


@app.get("/api/voice/doctors")
def voice_doctors(request: Request, clinicId: str = "") -> dict[str, Any]:
    with db.db() as conn:
        clinic = clinic_for(request, conn, clinicId)
        doctors = voice.list_doctors(conn, clinic["id"])
        return {"clinic": {"id": clinic["id"], "name": clinic["name"], "phone": clinic["phone"]}, "doctors": doctors}


@app.post("/api/voice/agent")
def voice_agent(request: Request, payload: VoiceCall) -> dict[str, Any]:
    with db.db() as conn:
        clinic = clinic_for(request, conn, payload.clinicId)
        result = voice.respond(conn, clinic["id"], payload.language, payload.transcript, payload.doctorId, payload.phone, payload.date)
    events.publish("voice_request", {
        "clinicId": clinic["id"],
        "doctorId": payload.doctorId,
        "language": result.get("language"),
        "intent": result.get("intent"),
        "transcript": payload.transcript,
    })
    return result


def voice_patient(conn: Any, clinic_id: str, phone: str, language: str) -> tuple[str, str]:
    normalized = normalize_phone(phone)
    if not re.fullmatch(r"\d{10}", normalized):
        raise db.DomainError("Enter a valid 10-digit mobile number.", 400, "invalid_phone")
    patient = conn.execute("SELECT * FROM patients WHERE clinic_id = ? AND phone = ?", (clinic_id, normalized)).fetchone()
    stamp = db.utcnow()
    if patient:
        return str(patient["id"]), normalized
    patient_id = f"pat-{new_token()[:12]}"
    conn.execute(
        "INSERT INTO patients (id,clinic_id,phone,name,email,language,consent_at,consent_version,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?,?,?)",
        (patient_id, clinic_id, normalized, "Voice Patient", "", language if language in voice.TEXTS else "en", stamp, "2026-01", stamp, stamp),
    )
    db.add_audit(conn, clinic_id, "patient", patient_id, "patient.voice_created", "patient", patient_id, {})
    return patient_id, normalized


@app.post("/api/voice/bookings")
def voice_book(request: Request, payload: VoiceBooking) -> dict[str, Any]:
    with db.transaction() as conn:
        clinic = clinic_for(request, conn, payload.clinicId)
        doctor = db.get_doctor(conn, clinic["id"], payload.doctorId)
        if not doctor:
            raise db.DomainError("Doctor not found.", 404, "doctor_not_found")
        services = db.doctor_services(conn, payload.doctorId)
        if not services:
            raise db.DomainError("This doctor has no bookable service.", 409, "service_unavailable")
        category = next((item for item in db.categories(conn, clinic["id"]) if payload.doctorId in db.category_doctors(conn, clinic["id"], item["id"])), None)
        if not category:
            available = db.categories(conn, clinic["id"])
            category = available[0] if available else None
        patient_id, phone = voice_patient(conn, clinic["id"], payload.phone, payload.language)
        reason = category["label"] if category else "Voice booking"
        if payload.note.strip():
            reason = f"{reason}: {payload.note.strip()}"
        flags, level = analyze_safety(reason)
        if level == "emergency":
            raise db.DomainError("This looks like an emergency. Call your local emergency number instead of booking online.", 422, "emergency_blocked")
        held = db.create_hold(
            conn, clinic["id"], patient_id, payload.doctorId, services[0]["id"], payload.date, payload.time,
            reason, category["urgency"] if category else "routine", category["id"] if category else "", flags, source="voice",
        )
        booked = db.confirm_appointment(conn, clinic["id"], held["id"], handoff_note=f"Voice booking from {phone}", safety_flags=flags)
        lang = payload.language if payload.language in voice.TEXTS else "en"
        speech = voice.TEXTS[lang]["booked"].format(doctor=doctor["name"], date=payload.date, time=payload.time)
    n8n.appointment_confirmed(clinic["id"], booked["id"])
    events.publish("appointment_booked", {
        "clinicId": clinic["id"],
        "doctorId": payload.doctorId,
        "appointmentId": booked["id"],
        "date": booked["date"],
        "time": booked["time"],
        "source": "phone",
    })
    return {"appointment": booked, "speech": speech, "phone": phone}


@app.get("/api/voice/appointments")
def voice_appointments(request: Request, clinicId: str = "", phone: str = "") -> dict[str, Any]:
    with db.db() as conn:
        clinic = clinic_for(request, conn, clinicId)
        normalized = normalize_phone(phone)
        patient = conn.execute("SELECT id FROM patients WHERE clinic_id = ? AND phone = ?", (clinic["id"], normalized)).fetchone()
        if not patient:
            return {"appointments": []}
        appointments = db.list_appointments(conn, clinic["id"], patient_id=str(patient["id"]))
        return {"appointments": appointments}


@app.post("/api/voice/appointments/{appointment_id}/cancel")
def voice_cancel(appointment_id: str, request: Request, clinicId: str = "", phone: str = "") -> dict[str, Any]:
    with db.transaction() as conn:
        clinic = clinic_for(request, conn, clinicId)
        normalized = normalize_phone(phone)
        patient = conn.execute("SELECT id FROM patients WHERE clinic_id = ? AND phone = ?", (clinic["id"], normalized)).fetchone()
        appointment = db.get_appointment(conn, clinic["id"], appointment_id)
        if not patient or not appointment or appointment["patient_id"] != patient["id"]:
            raise db.DomainError("Appointment not found.", 404, "appointment_not_found")
        cancelled = db.cancel_appointment(conn, clinic["id"], appointment_id)
    n8n.appointment_cancelled(clinic["id"], cancelled["id"])
    events.publish("appointment_cancelled", {
        "clinicId": clinic["id"],
        "doctorId": cancelled["doctor_id"],
        "appointmentId": cancelled["id"],
        "source": "phone",
    })
    return {"appointment": cancelled}


@app.get("/api/portal/meta")
def portal_meta(request: Request) -> dict[str, Any]:
    with db.db() as conn:
        clinic = clinic_for(request, conn)
        demo_user = conn.execute(
            "SELECT email FROM users WHERE clinic_id = ? AND role = 'doctor' AND active = 1 LIMIT 1",
            (clinic["id"],),
        ).fetchone()
        return {
            "clinic": {"id": clinic["id"], "name": clinic["name"], "slug": clinic["slug"], "primaryColor": clinic["primary_color"]},
            "demoDoctorEmail": demo_user["email"] if demo_user else "",
            "categories": db.categories(conn, clinic["id"]),
            "clinics": [
                {"id": item["id"], "name": item["name"], "slug": item["slug"]} for item in db.list_clinics(conn)
            ],
        }


@app.post("/api/portal/doctor/login")
def doctor_login(payload: DoctorLogin, response: Response) -> dict[str, Any]:
    with db.transaction() as conn:
        clinic = db.resolve_clinic(conn, payload.clinicId)
        if not clinic:
            raise db.DomainError("Clinic not found or inactive.", 404, "clinic_not_found")
        user = conn.execute(
            "SELECT * FROM users WHERE clinic_id = ? AND lower(email) = lower(?) AND role = 'doctor' AND active = 1 AND doctor_id != ''",
            (clinic["id"], payload.email.strip()),
        ).fetchone()
        if not user or not verify_password(payload.password, user["password_hash"]):
            raise db.DomainError("Incorrect doctor email or password.", 401, "invalid_credentials")
        doctor = db.get_doctor(conn, clinic["id"], user["doctor_id"])
        if not doctor:
            raise db.DomainError("This doctor profile is no longer active.", 403, "doctor_inactive")
        new_session(response, conn, "doctor", str(user["id"]), clinic["id"])
        db.add_audit(conn, clinic["id"], "doctor", str(user["id"]), "doctor.login", "doctor", doctor["id"], {})
        return {
            "type": "doctor",
            "clinicId": clinic["id"],
            "user": {"id": user["id"], "name": user["name"], "email": user["email"], "doctorId": doctor["id"], "specialty": doctor["specialty"]},
        }


@app.post("/api/portal/patient/otp/request")
def request_portal_otp(payload: OtpRequest) -> dict[str, Any]:
    phone = normalize_phone(payload.phone)
    if not re.fullmatch(r"\d{10}", phone):
        raise db.DomainError("Enter a valid 10-digit mobile number.", 400, "invalid_phone")
    code = f"{secrets.randbelow(1_000_000):06d}"
    challenge_id = f"otp-{new_token()[:12]}"
    stamp = db.utcnow()
    expires = (datetime.now(timezone.utc) + timedelta(minutes=5)).isoformat().replace("+00:00", "Z")
    with db.transaction() as conn:
        clinic = db.resolve_clinic(conn, payload.clinicId)
        if not clinic:
            raise db.DomainError("Clinic not found or inactive.", 404, "clinic_not_found")
        conn.execute(
            """INSERT INTO otp_challenges (id,clinic_id,phone,purpose,code_hash,expires_at,attempts,status,last_sent_at,created_at,updated_at)
               VALUES (?,?,?,'login',?,?,0,'pending',?,?,?)""",
            (challenge_id, clinic["id"], phone, hash_otp(code), expires, stamp, stamp, stamp),
        )
        conn.execute(
            "INSERT INTO notification_logs (id,clinic_id,appointment_id,channel,template,status,provider,payload,at) VALUES (?,?,'','sms','portal_otp','simulated','mock',?,?)",
            (f"ntf-{new_token()[:12]}", clinic["id"], json.dumps({"to": phone, "challengeId": challenge_id}), stamp),
        )
    return {"challengeId": challenge_id, "expiresAt": expires, "devCode": code, "warning": "Test mode: no SMS provider is configured, so the code is shown here."}


@app.post("/api/portal/patient/login")
def patient_login(payload: PatientLogin, response: Response) -> dict[str, Any]:
    phone = normalize_phone(payload.phone)
    code = re.sub(r"\D", "", payload.code)
    if not re.fullmatch(r"\d{6}", code):
        raise db.DomainError("Enter the 6-digit code.", 400, "otp_invalid")
    if not payload.consent:
        raise db.DomainError("Please accept the consent notice.", 400, "consent_required")
    with db.transaction() as conn:
        clinic = db.resolve_clinic(conn, payload.clinicId)
        if not clinic:
            raise db.DomainError("Clinic not found or inactive.", 404, "clinic_not_found")
        challenge = conn.execute("SELECT * FROM otp_challenges WHERE id = ? AND clinic_id = ? AND phone = ? AND purpose = 'login'", (payload.challengeId, clinic["id"], phone)).fetchone()
        if not challenge:
            raise db.DomainError("Verification request not found.", 404, "otp_not_found")
        if challenge["status"] != "pending" or challenge["attempts"] >= 5:
            raise db.DomainError("This code is no longer valid. Request a new one.", 409, "otp_used")
        if datetime.fromisoformat(str(challenge["expires_at"]).replace("Z", "+00:00")) < datetime.now(timezone.utc):
            conn.execute("UPDATE otp_challenges SET status='expired', updated_at=? WHERE id=?", (db.utcnow(), challenge["id"]))
            raise db.DomainError("This code expired. Request a new one.", 410, "otp_expired")
        if not secrets.compare_digest(str(challenge["code_hash"]), hash_otp(code)):
            conn.execute("UPDATE otp_challenges SET attempts = attempts + 1, updated_at=? WHERE id=?", (db.utcnow(), challenge["id"]))
            raise db.DomainError("Incorrect code. Please try again.", 401, "otp_invalid")
        conn.execute("UPDATE otp_challenges SET status='verified', updated_at=? WHERE id=?", (db.utcnow(), challenge["id"]))
        existing = conn.execute("SELECT * FROM patients WHERE clinic_id = ? AND phone = ?", (clinic["id"], phone)).fetchone()
        stamp = db.utcnow()
        if existing:
            patient_id = existing["id"]
            conn.execute(
                "UPDATE patients SET name=?, email=?, updated_at=? WHERE id=?",
                (payload.name.strip() or existing["name"], payload.email.strip() or existing["email"], stamp, patient_id),
            )
        else:
            patient_id = f"pat-{new_token()[:12]}"
            conn.execute(
                "INSERT INTO patients (id,clinic_id,phone,name,email,language,consent_at,consent_version,created_at,updated_at) VALUES (?,?,?,?,?,'en',?,?,?,?)",
                (patient_id, clinic["id"], phone, payload.name.strip() or "Patient", payload.email.strip(), stamp, "2026-01", stamp, stamp),
            )
        new_session(response, conn, "patient", patient_id, clinic["id"])
        db.add_audit(conn, clinic["id"], "patient", patient_id, "patient.login", "patient", patient_id, {})
        return {"type": "patient", "clinicId": clinic["id"], "user": {"id": patient_id, "name": payload.name.strip() or (existing["name"] if existing else "Patient"), "phone": phone}}


@app.get("/api/portal/session")
def portal_session(request: Request) -> dict[str, Any]:
    with db.db() as conn:
        session = require_session(request, conn)
        return {
            "type": session["user_type"],
            "clinicId": session["clinic_id"],
            "user": {
                "id": session["user_id"],
                "name": session.get("name", ""),
                "email": session.get("email", ""),
                "doctorId": session.get("doctor_id", ""),
                "specialty": "",
            },
        }


@app.post("/api/portal/logout")
def portal_logout(request: Request, response: Response) -> dict[str, Any]:
    token = request.cookies.get(SESSION_COOKIE)
    if token:
        with db.transaction() as conn:
            conn.execute("DELETE FROM portal_sessions WHERE token_hash = ?", (hash_token(token),))
    response.delete_cookie(SESSION_COOKIE, path="/")
    return {"ok": True}


@app.get("/api/portal/doctor/timings")
def get_timings(request: Request) -> dict[str, Any]:
    with db.db() as conn:
        session = require_session(request, conn, "doctor")
        doctor = db.get_doctor(conn, session["clinic_id"], session["doctor_id"])
        if not doctor:
            raise db.DomainError("Doctor profile not found.", 404, "doctor_not_found")
        return {"doctor": doctor_payload(conn, doctor, session["clinic_id"]), "availability": db.list_rules(conn, session["clinic_id"], doctor["id"])}


@app.put("/api/portal/doctor/timings")
def put_timings(request: Request, payload: TimingUpdate) -> dict[str, Any]:
    with db.transaction() as conn:
        session = require_session(request, conn, "doctor")
        data = {key: value for key, value in payload.model_dump().items() if value is not None}
        doctor = db.set_timings(conn, session["clinic_id"], session["doctor_id"], data)
        return {"doctor": doctor_payload(conn, doctor, session["clinic_id"]), "availability": db.list_rules(conn, session["clinic_id"], doctor["id"])}


@app.get("/api/portal/doctor/availability")
def get_availability(request: Request) -> dict[str, Any]:
    with db.db() as conn:
        session = require_session(request, conn, "doctor")
        return {"availability": db.list_rules(conn, session["clinic_id"], session["doctor_id"])}


@app.post("/api/portal/doctor/availability")
def post_availability(request: Request, payload: RuleCreate) -> dict[str, Any]:
    with db.transaction() as conn:
        session = require_session(request, conn, "doctor")
        rule = db.add_rule(conn, session["clinic_id"], session["doctor_id"], payload.model_dump())
        return {"rule": rule}


@app.delete("/api/portal/doctor/availability/{rule_id}")
def remove_availability(rule_id: str, request: Request) -> dict[str, Any]:
    with db.transaction() as conn:
        session = require_session(request, conn, "doctor")
        db.delete_rule(conn, session["clinic_id"], rule_id)
        return {"ok": True}


@app.get("/api/portal/doctor/reports")
def doctor_reports(
    request: Request,
    type: str = "",
    status: str = "",
    patientId: str = "",
) -> dict[str, Any]:
    with db.db() as conn:
        session = require_session(request, conn, "doctor")
        clinic_id = session["clinic_id"]
        doctor_id = session["doctor_id"]
        reports = db.list_patient_reports(conn, clinic_id, doctor_id, patientId, type, status)
        all_reports = db.list_patient_reports(conn, clinic_id, doctor_id)
        summary = {
            "total": len(all_reports),
            "pending": sum(1 for item in all_reports if item["status"] in {"ordered", "pending_review", "scheduled"}),
            "surgeries": sum(1 for item in all_reports if item["type"] == "surgery"),
            "inspections": sum(1 for item in all_reports if item["type"] == "inspection"),
            "urgent": sum(1 for item in all_reports if item["priority"] in {"urgent", "high"} and item["status"] != "completed"),
        }
        return {
            "reports": reports,
            "patients": db.list_report_patients(conn, clinic_id, doctor_id),
            "summary": summary,
        }


@app.post("/api/portal/doctor/reports")
def create_doctor_report(request: Request, payload: PatientReportCreate) -> dict[str, Any]:
    with db.transaction() as conn:
        session = require_session(request, conn, "doctor")
        report = db.create_patient_report(conn, session["clinic_id"], session["doctor_id"], payload.patientId, payload.model_dump())
    events.publish("report_created", {
        "clinicId": session["clinic_id"],
        "doctorId": session["doctor_id"],
        "reportId": report["id"],
        "patientId": report["patient_id"],
        "type": report["type"],
        "title": report["title"],
        "source": "website",
    })
    return {"report": report}


@app.patch("/api/portal/doctor/reports/{report_id}")
def update_doctor_report(request: Request, report_id: str, payload: PatientReportUpdate) -> dict[str, Any]:
    with db.transaction() as conn:
        session = require_session(request, conn, "doctor")
        data = {key: value for key, value in payload.model_dump().items() if value is not None}
        report = db.update_patient_report(conn, session["clinic_id"], session["doctor_id"], report_id, data)
    events.publish("report_updated", {
        "clinicId": session["clinic_id"],
        "doctorId": session["doctor_id"],
        "reportId": report["id"],
        "patientId": report["patient_id"],
        "type": report["type"],
        "title": report["title"],
        "status": report["status"],
        "source": "website",
    })
    return {"report": report}


@app.get("/api/portal/doctors")
def portal_doctors(
    request: Request,
    categoryId: str = "",
    date: str = "",
    loggedInOnly: bool = Query(default=False),
) -> dict[str, Any]:
    with db.db() as conn:
        session = require_session(request, conn)
        clinic_id = session["clinic_id"]
        db.expire_holds(conn, clinic_id)
        allowed = set(db.category_doctors(conn, clinic_id, categoryId)) if categoryId else None
        doctors = []
        for doctor in db.all_doctors(conn, clinic_id):
            if allowed is not None and doctor["id"] not in allowed:
                continue
            item = doctor_payload(conn, doctor, clinic_id, date, categoryId)
            if loggedInOnly and not item["online"]:
                continue
            if date and not item["slots"]:
                continue
            doctors.append(item)
        doctors.sort(key=lambda item: (not item["online"], item["name"]))
        return {
            "doctors": doctors,
            "onlineCount": sum(1 for item in doctors if item["online"]),
            "loggedIn": [item for item in doctors if item["online"]],
        }


@app.get("/api/portal/slots")
def portal_slots(request: Request, doctorId: str, date: str) -> dict[str, Any]:
    with db.db() as conn:
        session = require_session(request, conn)
        db.expire_holds(conn, session["clinic_id"])
        doctor = db.get_doctor(conn, session["clinic_id"], doctorId)
        if not doctor:
            raise db.DomainError("Doctor not found.", 404, "doctor_not_found")
        return {"doctorId": doctorId, "date": date, "slots": db.available_slots(conn, session["clinic_id"], doctorId, date)}


@app.post("/api/portal/bookings")
def create_booking(request: Request, payload: BookingCreate) -> dict[str, Any]:
    with db.transaction() as conn:
        session = require_session(request, conn, "patient")
        clinic_id = session["clinic_id"]
        category = db.get_category(conn, payload.categoryId, clinic_id)
        if not category:
            raise db.DomainError("Choose the problem you are booking for.", 400, "category_required")
        reason = f"{category['label']}: {payload.note.strip()}" if payload.note.strip() else category["label"]
        flags, level = analyze_safety(reason)
        if level == "emergency":
            raise db.DomainError("This looks like an emergency. Call your local emergency number instead of booking online.", 422, "emergency_blocked")
        linked = {item["id"] for item in db.doctor_services(conn, payload.doctorId)}
        if payload.serviceId not in linked:
            raise db.DomainError("Choose a service offered by this doctor.", 400, "invalid_service")
        appointment = db.create_hold(
            conn, clinic_id, session["user_id"], payload.doctorId, payload.serviceId,
            payload.date, payload.time, reason, category["urgency"], payload.categoryId, flags,
        )
        result = {"appointment": appointment, "safetyFlags": flags, "expiresAt": appointment.get("hold_expires_at")}
    events.publish("appointment_booked", {
        "clinicId": clinic_id,
        "doctorId": payload.doctorId,
        "appointmentId": appointment["id"],
        "date": appointment["date"],
        "time": appointment["time"],
        "source": "website",
    })
    return result


@app.get("/api/portal/bookings")
def list_bookings(request: Request) -> dict[str, Any]:
    with db.db() as conn:
        session = require_session(request, conn)
        if session["user_type"] == "doctor":
            return {"appointments": db.list_appointments(conn, session["clinic_id"], doctor_id=session["doctor_id"])}
        return {"appointments": db.list_appointments(conn, session["clinic_id"], patient_id=session["user_id"])}


@app.post("/api/portal/bookings/{appointment_id}/confirm")
def portal_confirm(appointment_id: str, request: Request) -> dict[str, Any]:
    with db.transaction() as conn:
        session = require_session(request, conn, "patient")
        appointment = db.get_appointment(conn, session["clinic_id"], appointment_id)
        if not appointment or appointment["patient_id"] != session["user_id"]:
            raise db.DomainError("Appointment not found.", 404, "appointment_not_found")
        confirmed = db.confirm_appointment(conn, session["clinic_id"], appointment_id)
    n8n.appointment_confirmed(session["clinic_id"], appointment_id)
    events.publish("appointment_confirmed", {
        "clinicId": session["clinic_id"],
        "doctorId": confirmed["doctor_id"],
        "appointmentId": appointment_id,
        "source": "website",
    })
    return {"appointment": confirmed}


@app.post("/api/portal/bookings/{appointment_id}/cancel")
def portal_cancel(appointment_id: str, request: Request) -> dict[str, Any]:
    with db.transaction() as conn:
        session = require_session(request, conn)
        appointment = db.get_appointment(conn, session["clinic_id"], appointment_id)
        if not appointment:
            raise db.DomainError("Appointment not found.", 404, "appointment_not_found")
        if session["user_type"] == "patient" and appointment["patient_id"] != session["user_id"]:
            raise db.DomainError("Appointment not found.", 404, "appointment_not_found")
        if session["user_type"] == "doctor" and appointment["doctor_id"] != session.get("doctor_id"):
            raise db.DomainError("Appointment not found.", 404, "appointment_not_found")
        cancelled = db.cancel_appointment(conn, session["clinic_id"], appointment_id)
    n8n.appointment_cancelled(session["clinic_id"], appointment_id)
    events.publish("appointment_cancelled", {
        "clinicId": session["clinic_id"],
        "doctorId": cancelled["doctor_id"],
        "appointmentId": appointment_id,
        "source": "website",
    })
    return {"appointment": cancelled}


@app.post("/api/portal/bookings/{appointment_id}/clear")
def portal_clear(appointment_id: str, request: Request) -> dict[str, Any]:
    with db.transaction() as conn:
        session = require_session(request, conn, "doctor")
        appointment = db.get_appointment(conn, session["clinic_id"], appointment_id)
        if not appointment or appointment["doctor_id"] != session.get("doctor_id"):
            raise db.DomainError("Appointment not found.", 404, "appointment_not_found")
        cleared = db.clear_appointment(conn, session["clinic_id"], appointment_id, session["user_id"])
    events.publish("appointment_cleared", {
        "clinicId": session["clinic_id"],
        "doctorId": cleared["doctor_id"],
        "appointmentId": appointment_id,
        "source": "website",
    })
    return {"appointment": cleared}


@app.get("/api/portal/waitlist")
def portal_waitlist(request: Request) -> dict[str, Any]:
    with db.db() as conn:
        session = require_session(request, conn, "patient")
        return {"entries": db.list_waitlist(conn, session["clinic_id"], session["user_id"])}


@app.post("/api/portal/waitlist")
def portal_join_waitlist(request: Request, payload: WaitlistCreate) -> dict[str, Any]:
    with db.transaction() as conn:
        session = require_session(request, conn, "patient")
        data = payload.model_dump()
        data["dateTo"] = data["dateTo"] or data["dateFrom"]
        return {"entry": db.join_waitlist(conn, session["clinic_id"], session["user_id"], data)}


@app.post("/api/n8n/confirm")
def n8n_confirm(request: Request, payload: N8nConfirm) -> dict[str, Any]:
    require_internal(request)
    with db.transaction() as conn:
        appointment = db.get_appointment(conn, payload.clinicId or db.DEFAULT_CLINIC_ID, payload.appointmentId)
        if not appointment:
            raise db.DomainError("Appointment not found.", 404, "appointment_not_found")
        clinic_id = appointment["clinic_id"]
        doctor_id = appointment["doctor_id"]
        event_id = payload.eventId or f"confirm-{payload.appointmentId}-{payload.calendarEventId}"
        processed = conn.execute("SELECT * FROM n8n_events WHERE provider='n8n' AND event_id=?", (event_id,)).fetchone()
        if processed:
            result = {"success": True, "appointmentId": payload.appointmentId, "duplicate": True}
        else:
            updated = db.confirm_appointment(
                conn, clinic_id, payload.appointmentId, payload.calendarEventId, payload.handoffNote,
                payload.safetyFlags, payload.triageScore,
            )
            conn.execute(
                "INSERT INTO n8n_events (provider,event_id,clinic_id,payload,processed_at) VALUES ('n8n',?,?,?,?)",
                (event_id, clinic_id, json.dumps(payload.model_dump()), db.utcnow()),
            )
            result = {"success": True, "appointmentId": payload.appointmentId, "status": updated["status"], "calendarEventId": updated["calendar_event_id"]}
    if not result.get("duplicate"):
        events.publish("appointment_confirmed", {
            "clinicId": clinic_id,
            "doctorId": doctor_id,
            "appointmentId": payload.appointmentId,
            "source": "n8n",
        })
    return result


@app.post("/api/n8n/waitlist/rescue")
def n8n_rescue(request: Request, payload: N8nAppointment) -> dict[str, Any]:
    require_internal(request)
    with db.db() as conn:
        clinic = clinic_for(request, conn, payload.clinicId)
    return db.waitlist_rescue(clinic["id"], payload.appointmentId)


@app.post("/api/n8n/payment/verify")
def n8n_payment(request: Request, payload: N8nAppointment) -> dict[str, Any]:
    require_internal(request)
    with db.db() as conn:
        clinic = clinic_for(request, conn, payload.clinicId)
        appointment = db.get_appointment(conn, clinic["id"], payload.appointmentId)
        if not appointment:
            raise db.DomainError("Appointment not found.", 404, "appointment_not_found")
        payment = conn.execute("SELECT * FROM payments WHERE appointment_id = ? ORDER BY created_at DESC LIMIT 1", (payload.appointmentId,)).fetchone()
        patient = conn.execute("SELECT name, email, phone FROM patients WHERE id = ?", (appointment["patient_id"],)).fetchone()
        return {
            "appointmentId": appointment["id"],
            "verified": appointment["payment_status"] == "paid",
            "payment": db.row(payment),
            "appointment": appointment,
            "patient": db.row(patient),
        }
