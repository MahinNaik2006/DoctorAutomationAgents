from __future__ import annotations

from typing import Any

import httpx

from .config import APP_BASE_URL, INTERNAL_API_TOKEN, N8N_APPOINTMENT_WEBHOOK_URL, N8N_CANCEL_WEBHOOK_URL, N8N_PAYMENT_WEBHOOK_URL
from . import db


def _post(url: str, payload: dict[str, Any]) -> int | None:
    if not url:
        return None
    try:
        response = httpx.post(url, json=payload, timeout=5.0)
        return response.status_code
    except Exception:
        return None


def _context(clinic_id: str, appointment_id: str) -> dict[str, Any] | None:
    with db.db() as conn:
        appointment = db.get_appointment(conn, clinic_id, appointment_id)
        if not appointment:
            return None
        doctor = conn.execute("SELECT name, specialty FROM doctors WHERE id = ?", (appointment["doctor_id"],)).fetchone()
        patient = conn.execute("SELECT name, email, phone FROM patients WHERE id = ?", (appointment["patient_id"],)).fetchone()
        return {
            "appointment": {
                "id": appointment["id"],
                "clinicId": appointment["clinic_id"],
                "doctorId": appointment["doctor_id"],
                "date": appointment["date"],
                "time": appointment["time"],
                "reason": appointment["reason"],
                "patientName": patient["name"] if patient else "Patient",
                "patientEmail": patient["email"] if patient else "",
                "patientPhone": patient["phone"] if patient else "",
            },
            "agent": {"name": doctor["name"] if doctor else "Doctor", "specialty": doctor["specialty"] if doctor else ""},
            "baseUrl": APP_BASE_URL,
            "internalToken": INTERNAL_API_TOKEN,
        }


def appointment_confirmed(clinic_id: str, appointment_id: str) -> int | None:
    context = _context(clinic_id, appointment_id)
    if not context:
        return None
    status = _post(N8N_APPOINTMENT_WEBHOOK_URL, context)
    if N8N_PAYMENT_WEBHOOK_URL:
        _post(N8N_PAYMENT_WEBHOOK_URL, context)
    return status


def appointment_cancelled(clinic_id: str, appointment_id: str) -> int | None:
    context = _context(clinic_id, appointment_id)
    if not context:
        return None
    return _post(N8N_CANCEL_WEBHOOK_URL, {"appointmentId": appointment_id, "clinicId": clinic_id, "baseUrl": APP_BASE_URL, "internalToken": INTERNAL_API_TOKEN})
