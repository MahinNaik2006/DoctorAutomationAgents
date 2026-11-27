from __future__ import annotations

import json
import re
from datetime import datetime, timedelta, timezone
from typing import Any

from . import db

TEXTS = {
    "en": {
        "greeting": "I am MediBook AI. Tell me your problem or ask for available slots.",
        "slots": "Sure. {doctor}, {specialty}, has {count} open slots on {date}: {slots}. Shall I send this by SMS?",
        "no_slots": "I could not find open slots in the next week for {doctor}. Try another doctor or date.",
        "emergency": "This may be an emergency. Please call 112 or go to the nearest emergency room now.",
        "sms": "MediBook: {doctor} ({specialty}) available {date} at {slots}. Doctor phone: {phone}.",
        "fallback_sms": "MediBook: {doctor} ({specialty}). Doctor phone: {phone}.",
        "booked": "Booked. {doctor} at {time} on {date}. Your appointment is confirmed.",
    },
    "hi": {
        "greeting": "मैं MediBook AI हूँ। अपनी समस्या बताइए या उपलब्ध स्लॉट पूछिए।",
        "slots": "जरूर। {doctor}, {specialty}, के {date} को {count} खुले स्लॉट हैं: {slots}। क्या मैं यह SMS कर दूँ?",
        "no_slots": "अगले सप्ताह {doctor} के कोई खुले स्लॉट नहीं मिले। दूसरे डॉक्टर या तारीख आज़माएँ।",
        "emergency": "यह आपातकालीन स्थिति हो सकती है। कृपया अभी 112 पर कॉल करें या नज़दीकी आपातकालीन विभाग जाएँ।",
        "sms": "MediBook: {doctor} ({specialty}) {date} को {slots} पर उपलब्ध हैं। डॉक्टर फ़ोन: {phone}।",
        "fallback_sms": "MediBook: {doctor} ({specialty})। डॉक्टर फ़ोन: {phone}।",
        "booked": "बुक हो गया। {doctor} {date} को {time} पर मिलेंगे। आपका अपॉइंटमेंट कन्फ़र्म है।",
    },
    "kn": {
        "greeting": "ನಾನು MediBook AI. ನಿಮ್ಮ ಸಮಸ್ಯೆ ಹೇಳಿ ಅಥವಾ ಲಭ್ಯವಿರುವ ಸ್ಲಾಟ್ ಕೇಳಿ.",
        "slots": "ಖಂಡಿತ. {doctor}, {specialty}, ರಂದು {date} {count} ತೆರೆದ ಸ್ಲಾಟ್ ಇವೆ: {slots}. ಇದನ್ನು SMS ಮಾಡಲೇ?",
        "no_slots": "ಮುಂದಿನ ವಾರ {doctor} ಗೆ ಯಾವುದೇ ತೆರೆದ ಸ್ಲಾಟ್ ಸಿಗಲಿಲ್ಲ. ಬೇರೆ ವೈದ್ಯರು ಅಥವಾ ದಿನಾಂಕ ಪ್ರಯತ್ನಿಸಿ.",
        "emergency": "ಇದು ತುರ್ತು ಪರಿಸ್ಥಿತಿಯಾಗಿರಬಹುದು. ದಯವಿಟ್ಟು ಈಗ 112 ಗೆ ಕರೆ ಮಾಡಿ ಅಥವಾ ಹತ್ತಿರದ ತುರ್ತು ವಿಭಾಗಕ್ಕೆ ಹೋಗಿ.",
        "sms": "MediBook: {doctor} ({specialty}) {date} ರಂದು {slots} ಕ್ಕೆ ಲಭ್ಯ. ವೈದ್ಯರ ಫೋನ್: {phone}.",
        "fallback_sms": "MediBook: {doctor} ({specialty}). ವೈದ್ಯರ ಫೋನ್: {phone}.",
        "booked": "ಬುಕ್ ಆಗಿದೆ. {doctor} {date} ರಂದು {time} ಕ್ಕೆ ಭೇಟಿ ನೀಡಿ. ನಿಮ್ಮ ಅಪಾಯಿಂಟ್ಮೆಂಟ್ ದೃಢೀಕೃತವಾಗಿದೆ.",
    },
}

SPECIALTY_HINTS = {
    "Cardiology": ["heart", "chest", "cardiac", "cardio", "दिल", "छाती", "हृदय", "ಹೃದಯ", "ಎದೆ"],
    "Dermatology": ["skin", "rash", "acne", "itch", "त्वचा", "चमड़ी", "दाद", "ಚರ್ಮ", "ದದ್ದು"],
    "General Physician": ["fever", "cold", "cough", "headache", "stomach", "diabetes", "बुखार", "खांसी", "सिरदर्द", "पेट", "ಜ್ವರ", "ಕೆಮ್ಮಿ", "ತಲೆನೋವು", "ಹೊಟ್ಟೆ"],
}

EMERGENCY_WORDS = ["emergency", "heart attack", "chest pain", "आपातकालीन", "दिल का दौरा", "छाती दर्द", "ತುರ್ತು", "ಹೃದಯಾಘಾತ", "ಎದೆ ನೋವು"]
SLOT_WORDS = ["slot", "available", "appointment", "schedule", "time", "calendar", "book", "booking", "बुक", "अपॉइंटमेंट", "स्लॉट", "उपलब्ध", "समय", "ಬುಕ್", "ಅಪಾಯಿಂಟ್ಮೆಂಟ್", "ಸ್ಲಾಟ್", "ಲಭ್ಯ", "ಸಮಯ"]


def detect_language(language: str, transcript: str) -> str:
    chosen = (language or "auto").lower()
    if chosen in TEXTS:
        return chosen
    if any("\u0900" <= char <= "\u097F" for char in transcript):
        return "hi"
    if any("\u0C80" <= char <= "\u0CFF" for char in transcript):
        return "kn"
    return "en"


def list_doctors(conn: Any, clinic_id: str) -> list[dict[str, Any]]:
    doctors = db.rows(
        conn.execute(
            "SELECT id, name, specialty, title, phone, working_days, start_time, end_time, slot_minutes, telehealth FROM doctors WHERE clinic_id = ? AND active = 1 ORDER BY name",
            (clinic_id,),
        ).fetchall()
    )
    for doctor in doctors:
        doctor["workingDays"] = json.loads(doctor.pop("working_days") or "[]")
        doctor["telehealth"] = bool(doctor["telehealth"])
    return doctors


def _pick_doctor(doctors: list[dict[str, Any]], doctor_id: str, transcript: str) -> dict[str, Any] | None:
    if doctor_id:
        return next((item for item in doctors if item["id"] == doctor_id), None)
    lowered = transcript.lower()
    for specialty, hints in SPECIALTY_HINTS.items():
        if any(hint in lowered for hint in hints):
            match = next((item for item in doctors if specialty.lower() in str(item["specialty"]).lower()), None)
            if match:
                return match
    return doctors[0] if doctors else None


def _dates(requested: str) -> list[str]:
    if re.fullmatch(r"\d{4}-\d{2}-\d{2}", requested or ""):
        return [requested]
    today = datetime.now(timezone.utc).date()
    return [(today + timedelta(days=offset)).isoformat() for offset in range(1, 8)]


def _next_slots(conn: Any, clinic_id: str, doctor_id: str, requested: str) -> tuple[str, list[str]]:
    for date in _dates(requested):
        slots = db.available_slots(conn, clinic_id, doctor_id, date)
        if slots:
            return date, slots
    return "", []


def respond(conn: Any, clinic_id: str, language: str, transcript: str, doctor_id: str, phone: str, requested_date: str = "") -> dict[str, Any]:
    lang = detect_language(language, transcript)
    text = TEXTS[lang]
    lowered = (transcript or "").lower()
    doctors = list_doctors(conn, clinic_id)
    doctor = _pick_doctor(doctors, doctor_id, transcript)

    if any(word in lowered for word in EMERGENCY_WORDS):
        return {
            "language": lang,
            "intent": "emergency",
            "speech": text["emergency"],
            "sms": f"MediBook emergency alert from {phone or 'patient'}: {transcript}",
            "doctor": doctor,
            "date": "",
            "slots": [],
            "calendar": {},
        }

    if not doctor:
        return {
            "language": lang,
            "intent": "greeting",
            "speech": text["greeting"],
            "sms": "",
            "doctor": None,
            "date": "",
            "slots": [],
            "calendar": {},
        }

    date, slots = _next_slots(conn, clinic_id, doctor["id"], requested_date)
    calendar = {
        "workingDays": doctor["workingDays"],
        "startTime": doctor["startTime" if "startTime" in doctor else "start_time"],
        "endTime": doctor["endTime" if "endTime" in doctor else "end_time"],
        "slotMinutes": doctor["slotMinutes" if "slotMinutes" in doctor else "slot_minutes"],
        "nextDate": date,
    }
    wants_slots = any(word in lowered for word in SLOT_WORDS) or not lowered.strip()
    if wants_slots and slots:
        joined = ", ".join(slots[:4])
        values = {"doctor": doctor["name"], "specialty": doctor["specialty"], "date": date, "count": len(slots), "slots": joined, "phone": doctor["phone"]}
        return {
            "language": lang,
            "intent": "slots",
            "speech": text["slots"].format(**values),
            "sms": text["sms"].format(**values),
            "doctor": doctor,
            "date": date,
            "slots": slots,
            "calendar": calendar,
        }

    values = {"doctor": doctor["name"], "specialty": doctor["specialty"], "phone": doctor["phone"]}
    speech = text["no_slots"].format(doctor=doctor["name"]) if wants_slots else text["greeting"]
    return {
        "language": lang,
        "intent": "no_slots" if wants_slots else "greeting",
        "speech": speech,
        "sms": text["fallback_sms"].format(**values),
        "doctor": doctor,
        "date": date,
        "slots": slots,
        "calendar": calendar,
    }
