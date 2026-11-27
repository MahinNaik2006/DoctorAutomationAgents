from __future__ import annotations

import json
import re
import sqlite3
from contextlib import contextmanager
from datetime import datetime, timedelta, timezone
from typing import Any, Iterator
from uuid import uuid4

from .auth import hash_password
from .config import DATABASE_PATH, DEFAULT_CLINIC_ID, HOLD_MINUTES, SEED_PASSWORD

CORE_SCHEMA = """
CREATE TABLE IF NOT EXISTS clinics (
  id TEXT PRIMARY KEY, slug TEXT NOT NULL UNIQUE, name TEXT NOT NULL,
  logo_url TEXT NOT NULL DEFAULT '', primary_color TEXT NOT NULL DEFAULT '#ff7a1a',
  welcome_message TEXT NOT NULL DEFAULT '', languages TEXT NOT NULL DEFAULT '["en","kn","hi"]',
  timezone TEXT NOT NULL DEFAULT 'Asia/Kolkata', currency TEXT NOT NULL DEFAULT 'inr',
  address TEXT NOT NULL DEFAULT '', phone TEXT NOT NULL DEFAULT '', email TEXT NOT NULL DEFAULT '',
  emergency_number TEXT NOT NULL DEFAULT '112', policy_json TEXT NOT NULL DEFAULT '{}',
  faq_json TEXT NOT NULL DEFAULT '[]', ai_settings_json TEXT NOT NULL DEFAULT '{}',
  widget_json TEXT NOT NULL DEFAULT '{}', payment_mode TEXT NOT NULL DEFAULT 'test',
  connector_id TEXT NOT NULL DEFAULT 'mock', rest_base_url TEXT NOT NULL DEFAULT '',
  rest_token_env TEXT NOT NULL DEFAULT '', fhir_base_url TEXT NOT NULL DEFAULT '',
  google_calendar_id TEXT NOT NULL DEFAULT '', active INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL, updated_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS users (
  id TEXT PRIMARY KEY, clinic_id TEXT NOT NULL, email TEXT NOT NULL, name TEXT NOT NULL,
  password_hash TEXT NOT NULL, role TEXT NOT NULL DEFAULT 'staff',
  active INTEGER NOT NULL DEFAULT 1, created_at TEXT NOT NULL, updated_at TEXT NOT NULL,
  UNIQUE(clinic_id, email)
);
CREATE TABLE IF NOT EXISTS sessions (
  token_hash TEXT PRIMARY KEY, user_id TEXT NOT NULL, clinic_id TEXT NOT NULL,
  expires_at TEXT NOT NULL, created_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS patients (
  id TEXT PRIMARY KEY, clinic_id TEXT NOT NULL, phone TEXT NOT NULL, name TEXT NOT NULL,
  email TEXT NOT NULL DEFAULT '', language TEXT NOT NULL DEFAULT 'en',
  consent_at TEXT NOT NULL, consent_version TEXT NOT NULL,
  created_at TEXT NOT NULL, updated_at TEXT NOT NULL, UNIQUE(clinic_id, phone)
);
CREATE TABLE IF NOT EXISTS doctors (
  id TEXT PRIMARY KEY, clinic_id TEXT NOT NULL, name TEXT NOT NULL, specialty TEXT NOT NULL,
  title TEXT NOT NULL DEFAULT '', agent_id TEXT NOT NULL DEFAULT '',
  working_days TEXT NOT NULL DEFAULT '[1,2,3,4,5]', start_time TEXT NOT NULL DEFAULT '09:00',
  end_time TEXT NOT NULL DEFAULT '18:00', slot_minutes INTEGER NOT NULL DEFAULT 30,
  lunch_start TEXT NOT NULL DEFAULT '', lunch_end TEXT NOT NULL DEFAULT '',
  timezone TEXT NOT NULL DEFAULT 'Asia/Kolkata', telehealth INTEGER NOT NULL DEFAULT 1,
  phone TEXT NOT NULL DEFAULT '', active INTEGER NOT NULL DEFAULT 1, connector_id TEXT NOT NULL DEFAULT 'mock',
  external_id TEXT NOT NULL DEFAULT '', created_at TEXT NOT NULL, updated_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS services (
  id TEXT PRIMARY KEY, clinic_id TEXT NOT NULL, name TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '', duration_minutes INTEGER NOT NULL DEFAULT 30,
  fee_cents INTEGER NOT NULL DEFAULT 0, currency TEXT NOT NULL DEFAULT 'inr',
  active INTEGER NOT NULL DEFAULT 1, created_at TEXT NOT NULL, updated_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS doctor_services (
  doctor_id TEXT NOT NULL, service_id TEXT NOT NULL, PRIMARY KEY(doctor_id, service_id)
);
CREATE TABLE IF NOT EXISTS availability_rules (
  id TEXT PRIMARY KEY, clinic_id TEXT NOT NULL, doctor_id TEXT NOT NULL,
  date_from TEXT NOT NULL DEFAULT '', date_to TEXT NOT NULL DEFAULT '',
  weekday INTEGER, type TEXT NOT NULL, start_time TEXT NOT NULL DEFAULT '',
  end_time TEXT NOT NULL DEFAULT '', reason TEXT NOT NULL DEFAULT '', created_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS appointments (
  id TEXT PRIMARY KEY, clinic_id TEXT NOT NULL, patient_id TEXT NOT NULL,
  doctor_id TEXT NOT NULL, service_id TEXT NOT NULL, date TEXT NOT NULL, time TEXT NOT NULL,
  reason TEXT NOT NULL DEFAULT '', urgency TEXT NOT NULL DEFAULT 'routine',
  status TEXT NOT NULL, payment_status TEXT NOT NULL DEFAULT 'unpaid',
  payment_provider TEXT, amount_cents INTEGER NOT NULL DEFAULT 0,
  currency TEXT NOT NULL DEFAULT 'inr', stripe_session_id TEXT, payment_intent_id TEXT,
  hold_expires_at TEXT, confirmed_at TEXT, cancelled_at TEXT, cancellation_reason TEXT,
  refund_status TEXT NOT NULL DEFAULT 'none', calendar_event_id TEXT,
  connector_id TEXT NOT NULL DEFAULT 'mock', external_appointment_id TEXT,
  language TEXT NOT NULL DEFAULT 'en', source TEXT NOT NULL DEFAULT 'widget',
  safety_flags TEXT NOT NULL DEFAULT '[]', handoff_note TEXT,
  cleared_at TEXT NOT NULL DEFAULT '',
  version INTEGER NOT NULL DEFAULT 1, created_at TEXT NOT NULL, updated_at TEXT NOT NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS appointments_active_slot
  ON appointments(doctor_id, date, time)
  WHERE status IN ('held','awaiting_payment','confirmed');
CREATE INDEX IF NOT EXISTS appointments_clinic_date ON appointments(clinic_id, date);
CREATE INDEX IF NOT EXISTS appointments_slot_lookup ON appointments(clinic_id, doctor_id, date, time, status);
CREATE INDEX IF NOT EXISTS appointments_holds_expiry ON appointments(status, hold_expires_at);
CREATE TABLE IF NOT EXISTS otp_challenges (
  id TEXT PRIMARY KEY, clinic_id TEXT NOT NULL, phone TEXT NOT NULL,
  purpose TEXT NOT NULL DEFAULT 'booking', code_hash TEXT NOT NULL, expires_at TEXT NOT NULL,
  attempts INTEGER NOT NULL DEFAULT 0, status TEXT NOT NULL DEFAULT 'pending',
  last_sent_at TEXT NOT NULL, created_at TEXT NOT NULL, updated_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS verifications (
  token_hash TEXT PRIMARY KEY, clinic_id TEXT NOT NULL, phone TEXT NOT NULL,
  patient_id TEXT NOT NULL, expires_at TEXT NOT NULL, used INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS payments (
  id TEXT PRIMARY KEY, clinic_id TEXT NOT NULL, appointment_id TEXT NOT NULL,
  provider TEXT NOT NULL, provider_ref TEXT NOT NULL, amount_cents INTEGER NOT NULL,
  currency TEXT NOT NULL DEFAULT 'inr', status TEXT NOT NULL DEFAULT 'pending',
  mode TEXT NOT NULL DEFAULT 'test', method TEXT NOT NULL DEFAULT 'upi',
  failure_reason TEXT, created_at TEXT NOT NULL, updated_at TEXT NOT NULL,
  UNIQUE(provider, provider_ref)
);
CREATE TABLE IF NOT EXISTS audit_logs (
  id TEXT PRIMARY KEY, clinic_id TEXT NOT NULL, actor_type TEXT NOT NULL,
  actor_id TEXT NOT NULL DEFAULT '', action TEXT NOT NULL,
  entity_type TEXT NOT NULL DEFAULT '', entity_id TEXT NOT NULL DEFAULT '',
  metadata TEXT NOT NULL DEFAULT '{}', at TEXT NOT NULL, ip TEXT NOT NULL DEFAULT ''
);
CREATE INDEX IF NOT EXISTS audit_clinic_at ON audit_logs(clinic_id, at);
CREATE TABLE IF NOT EXISTS notification_logs (
  id TEXT PRIMARY KEY, clinic_id TEXT NOT NULL, appointment_id TEXT NOT NULL DEFAULT '',
  channel TEXT NOT NULL, template TEXT NOT NULL, status TEXT NOT NULL,
  provider TEXT NOT NULL DEFAULT '', payload TEXT NOT NULL DEFAULT '{}', at TEXT NOT NULL
);
"""

PORTAL_SCHEMA = """
CREATE TABLE IF NOT EXISTS pain_categories (
  id TEXT PRIMARY KEY, clinic_id TEXT NOT NULL DEFAULT '', slug TEXT NOT NULL,
  label TEXT NOT NULL, description TEXT NOT NULL DEFAULT '', urgency TEXT NOT NULL DEFAULT 'routine',
  keywords TEXT NOT NULL DEFAULT '[]', specialties TEXT NOT NULL DEFAULT '[]',
  active INTEGER NOT NULL DEFAULT 1, created_at TEXT NOT NULL, UNIQUE(clinic_id, slug)
);
CREATE TABLE IF NOT EXISTS doctor_categories (
  doctor_id TEXT NOT NULL, category_id TEXT NOT NULL, PRIMARY KEY(doctor_id, category_id)
);
CREATE TABLE IF NOT EXISTS portal_sessions (
  token_hash TEXT PRIMARY KEY, user_type TEXT NOT NULL, user_id TEXT NOT NULL,
  clinic_id TEXT NOT NULL, expires_at TEXT NOT NULL, created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS portal_sessions_lookup ON portal_sessions(user_type, clinic_id);
CREATE TABLE IF NOT EXISTS waitlist (
  id TEXT PRIMARY KEY, clinic_id TEXT NOT NULL, patient_id TEXT NOT NULL,
  doctor_id TEXT NOT NULL, category_id TEXT NOT NULL DEFAULT '', date_from TEXT NOT NULL,
  date_to TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'waiting',
  created_at TEXT NOT NULL, updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS waitlist_lookup ON waitlist(clinic_id, status, created_at);
CREATE TABLE IF NOT EXISTS n8n_events (
  provider TEXT NOT NULL, event_id TEXT NOT NULL, clinic_id TEXT NOT NULL,
  payload TEXT NOT NULL, processed_at TEXT NOT NULL, PRIMARY KEY(provider, event_id)
);
CREATE TABLE IF NOT EXISTS patient_reports (
  id TEXT PRIMARY KEY, clinic_id TEXT NOT NULL, patient_id TEXT NOT NULL,
  doctor_id TEXT NOT NULL, appointment_id TEXT NOT NULL DEFAULT '',
  type TEXT NOT NULL DEFAULT 'lab', title TEXT NOT NULL DEFAULT '',
  summary TEXT NOT NULL DEFAULT '', findings TEXT NOT NULL DEFAULT '', plan TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'ordered', priority TEXT NOT NULL DEFAULT 'routine',
  due_date TEXT NOT NULL DEFAULT '', created_by TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL, updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS patient_reports_lookup ON patient_reports(clinic_id, doctor_id, type, status);
"""

CATEGORIES = [
    ("fever-flu", "Fever, cold & flu", "Fever, cough, cold, sore throat or seasonal flu.", "routine", ["fever", "cold", "flu", "cough", "sore throat"], ["General Physician"]),
    ("headache", "Headache & migraine", "Recurring headache, migraine or dizziness.", "routine", ["headache", "migraine", "dizziness"], ["General Physician"]),
    ("chest-pain", "Chest pain & heart", "Chest discomfort, palpitations or breathlessness on exertion.", "urgent", ["chest pain", "palpitation", "breathless", "heart"], ["Cardiology"]),
    ("skin-hair", "Skin, hair & nails", "Rashes, acne, hair fall or nail concerns.", "routine", ["rash", "acne", "skin", "hair", "nail", "itch"], ["Dermatology"]),
    ("stomach", "Stomach & digestion", "Abdominal pain, nausea or digestion concerns.", "routine", ["stomach", "abdominal", "nausea", "diarrhea", "acidity"], ["General Physician"]),
    ("joint-back", "Joint & back pain", "Joint pain, arthritis or lower back pain.", "routine", ["joint", "back pain", "knee", "arthritis", "shoulder"], ["General Physician"]),
    ("stress-sleep", "Stress, anxiety & sleep", "Anxiety, low mood, stress or sleep trouble.", "routine", ["anxiety", "stress", "sleep", "depression", "low mood"], ["General Physician"]),
    ("child-health", "Child health", "Infant fever, child nutrition or pediatric concerns.", "routine", ["child", "baby", "infant", "pediatric"], ["General Physician"]),
    ("diabetes-thyroid", "Diabetes & thyroid", "Blood sugar, thyroid or metabolic review.", "routine", ["diabetes", "thyroid", "blood sugar"], ["General Physician"]),
]

REPORT_TYPES = {"lab", "imaging", "surgery", "inspection", "consultation"}
REPORT_STATUSES = {"ordered", "pending_review", "reviewed", "planned", "scheduled", "completed", "cancelled"}
REPORT_PRIORITIES = {"routine", "urgent", "high"}


class DomainError(Exception):
    def __init__(self, message: str, status: int = 400, code: str = "portal_error") -> None:
        super().__init__(message)
        self.message = message
        self.status = status
        self.code = code


def utcnow() -> str:
    return datetime.now(timezone.utc).isoformat().replace("+00:00", "Z")


def connect() -> sqlite3.Connection:
    conn = sqlite3.connect(DATABASE_PATH, timeout=15, isolation_level=None, check_same_thread=False)
    conn.row_factory = sqlite3.Row
    conn.execute("PRAGMA busy_timeout = 15000")
    conn.execute("PRAGMA foreign_keys = OFF")
    return conn


@contextmanager
def db() -> Iterator[sqlite3.Connection]:
    conn = connect()
    try:
        yield conn
    finally:
        conn.close()


@contextmanager
def transaction() -> Iterator[sqlite3.Connection]:
    conn = connect()
    try:
        conn.execute("BEGIN IMMEDIATE")
        yield conn
        conn.execute("COMMIT")
    except Exception:
        conn.execute("ROLLBACK")
        raise
    finally:
        conn.close()


def row(record: sqlite3.Row | None) -> dict[str, Any] | None:
    return dict(record) if record is not None else None


def rows(records: list[sqlite3.Row]) -> list[dict[str, Any]]:
    return [dict(record) for record in records]


def init_db() -> None:
    DATABASE_PATH.parent.mkdir(parents=True, exist_ok=True)
    with db() as conn:
        conn.executescript(CORE_SCHEMA)
        conn.executescript(PORTAL_SCHEMA)
        columns = {str(item["name"]) for item in conn.execute("PRAGMA table_info(users)").fetchall()}
        if "doctor_id" not in columns:
            conn.execute("ALTER TABLE users ADD COLUMN doctor_id TEXT NOT NULL DEFAULT ''")
        if "last_login_at" not in columns:
            conn.execute("ALTER TABLE users ADD COLUMN last_login_at TEXT NOT NULL DEFAULT ''")
        doctor_columns = {str(item["name"]) for item in conn.execute("PRAGMA table_info(doctors)").fetchall()}
        if "phone" not in doctor_columns:
            conn.execute("ALTER TABLE doctors ADD COLUMN phone TEXT NOT NULL DEFAULT ''")
        appointment_columns = {str(item["name"]) for item in conn.execute("PRAGMA table_info(appointments)").fetchall()}
        if "cleared_at" not in appointment_columns:
            conn.execute("ALTER TABLE appointments ADD COLUMN cleared_at TEXT NOT NULL DEFAULT ''")
        _seed_doctor_phones(conn)
        _seed_categories(conn)
        _seed_doctor_users(conn)
        _seed_reports(conn)


def _seed_categories(conn: sqlite3.Connection) -> None:
    stamp = utcnow()
    for slug, label, description, urgency, keywords, specialties in CATEGORIES:
        conn.execute(
            "INSERT OR IGNORE INTO pain_categories (id,clinic_id,slug,label,description,urgency,keywords,specialties,active,created_at) VALUES (?,?,?,?,?,?,?,?,1,?)",
            (f"cat-{slug}", "", slug, label, description, urgency, json.dumps(keywords), json.dumps(specialties), stamp),
        )
    doctors = conn.execute("SELECT id, specialty FROM doctors").fetchall()
    for doctor in doctors:
        specialty = str(doctor["specialty"]).lower()
        for slug, _label, _description, _urgency, _keywords, specialties in CATEGORIES:
            if any(item.lower() in specialty for item in specialties):
                conn.execute(
                    "INSERT OR IGNORE INTO doctor_categories (doctor_id, category_id) VALUES (?,?)",
                    (doctor["id"], f"cat-{slug}"),
                )


def _seed_doctor_phones(conn: sqlite3.Connection) -> None:
    doctors = conn.execute("SELECT id, phone FROM doctors ORDER BY clinic_id, id").fetchall()
    for index, doctor in enumerate(doctors, start=1):
        if not str(doctor["phone"] or "").strip():
            conn.execute("UPDATE doctors SET phone = ? WHERE id = ?", (f"+91 90000 {index:04d}", doctor["id"]))


def _seed_doctor_users(conn: sqlite3.Connection) -> None:
    stamp = utcnow()
    password_hash = hash_password(SEED_PASSWORD)
    doctors = conn.execute("SELECT id, clinic_id, name FROM doctors").fetchall()
    for doctor in doctors:
        clinic_id = str(doctor["clinic_id"])
        clinic = conn.execute("SELECT slug FROM clinics WHERE id = ?", (clinic_id,)).fetchone()
        slug = str(clinic["slug"]) if clinic else clinic_id
        linked = conn.execute("SELECT id FROM users WHERE doctor_id = ?", (doctor["id"],)).fetchone()
        if linked:
            continue
        base = re.sub(r"\bdr\.?\b", "", str(doctor["name"]), flags=re.IGNORECASE)
        base = re.sub(r"[^a-z0-9]+", ".", base.lower()).strip(".") or "doctor"
        email = f"{base}@{slug}.demo"
        suffix = 1
        while conn.execute("SELECT id FROM users WHERE clinic_id = ? AND lower(email) = ?", (clinic_id, email)).fetchone():
            suffix += 1
            email = f"{base}.{suffix}@{slug}.demo"
        conn.execute(
            "INSERT INTO users (id,clinic_id,email,name,password_hash,role,active,created_at,updated_at,doctor_id,last_login_at) VALUES (?,?,?,?,?,'doctor',1,?,?,?,?)",
            (f"usr-doc-{uuid4()}", clinic_id, email, str(doctor["name"]), password_hash, stamp, stamp, doctor["id"], ""),
        )


def _seed_reports(conn: sqlite3.Connection) -> None:
    patients = conn.execute("SELECT id, clinic_id, name FROM patients ORDER BY created_at LIMIT 4").fetchall()
    doctors = conn.execute("SELECT id, clinic_id FROM doctors ORDER BY clinic_id, id").fetchall()
    if not patients or not doctors:
        return
    stamp = utcnow()
    due = (datetime.now(timezone.utc) + timedelta(days=7)).date().isoformat()
    templates = [
        ("lab", "Complete blood count", "Routine blood work before consultation.", "Haemoglobin slightly low.", "Repeat CBC after two weeks.", "reviewed", "routine"),
        ("imaging", "MRI lumbar spine", "Imaging for persistent lower back pain.", "Mild disc bulge at L4-L5.", "Physiotherapy review and avoid heavy lifting.", "pending_review", "urgent"),
        ("surgery", "Surgical planning review", "Assessment for further procedure.", "Consent pending; metrics attached.", "Discuss operative plan with patient.", "planned", "high"),
        ("inspection", "Post-procedure inspection", "Follow-up wound and mobility check.", "No redness; healing on track.", "Review again after seven days.", "scheduled", "routine"),
    ]
    for index, patient in enumerate(patients, start=1):
        doctor = next((item for item in doctors if item["clinic_id"] == patient["clinic_id"]), doctors[0])
        report_type, title, summary, findings, plan, status, priority = templates[(index - 1) % len(templates)]
        conn.execute(
            """INSERT OR IGNORE INTO patient_reports
               (id,clinic_id,patient_id,doctor_id,appointment_id,type,title,summary,findings,plan,status,priority,due_date,created_by,created_at,updated_at)
               VALUES (?,?,?,?,'',?,?,?,?,?,?,?,?,'seed',?,?)""",
            (f"rep-seed-{index}", patient["clinic_id"], patient["id"], doctor["id"], report_type, title, summary,
             findings, plan, status, priority, due, stamp, stamp),
        )


def list_clinics(conn: sqlite3.Connection | None = None) -> list[dict[str, Any]]:
    if conn is not None:
        return rows(conn.execute("SELECT * FROM clinics WHERE active = 1 ORDER BY name").fetchall())
    with db() as handle:
        return rows(handle.execute("SELECT * FROM clinics WHERE active = 1 ORDER BY name").fetchall())


def get_clinic(conn: sqlite3.Connection, clinic_id: str) -> dict[str, Any] | None:
    return row(conn.execute("SELECT * FROM clinics WHERE id = ? AND active = 1", (clinic_id,)).fetchone())


def resolve_clinic(conn: sqlite3.Connection, requested: str) -> dict[str, Any] | None:
    clinic = get_clinic(conn, requested) if requested else None
    if clinic:
        return clinic
    return row(conn.execute("SELECT * FROM clinics WHERE slug = ? AND active = 1", (requested,)).fetchone()) if requested else row(
        conn.execute("SELECT * FROM clinics WHERE id = ? AND active = 1", (DEFAULT_CLINIC_ID,)).fetchone()
    )


def get_doctor(conn: sqlite3.Connection, clinic_id: str, doctor_id: str) -> dict[str, Any] | None:
    return row(conn.execute("SELECT * FROM doctors WHERE id = ? AND clinic_id = ? AND active = 1", (doctor_id, clinic_id)).fetchone())


def get_service(conn: sqlite3.Connection, clinic_id: str, service_id: str) -> dict[str, Any] | None:
    return row(conn.execute("SELECT * FROM services WHERE id = ? AND clinic_id = ? AND active = 1", (service_id, clinic_id)).fetchone())


def doctor_services(conn: sqlite3.Connection, doctor_id: str) -> list[dict[str, Any]]:
    return rows(
        conn.execute(
            "SELECT s.* FROM services s JOIN doctor_services ds ON ds.service_id = s.id WHERE ds.doctor_id = ? AND s.active = 1 ORDER BY s.name",
            (doctor_id,),
        ).fetchall()
    )


def categories(conn: sqlite3.Connection, clinic_id: str) -> list[dict[str, Any]]:
    records = rows(
        conn.execute(
            "SELECT * FROM pain_categories WHERE active = 1 AND clinic_id IN ('',?) ORDER BY label",
            (clinic_id,),
        ).fetchall()
    )
    for item in records:
        item["keywords"] = json.loads(item.get("keywords") or "[]")
        item["specialties"] = json.loads(item.get("specialties") or "[]")
    return records


def get_category(conn: sqlite3.Connection, category_id: str, clinic_id: str) -> dict[str, Any] | None:
    return next((item for item in categories(conn, clinic_id) if item["id"] == category_id), None)


def category_doctors(conn: sqlite3.Connection, clinic_id: str, category_id: str) -> list[str]:
    category = get_category(conn, category_id, clinic_id)
    if not category:
        raise DomainError("Unknown problem category.", 404, "category_not_found")
    linked = {
        str(item["doctor_id"])
        for item in conn.execute("SELECT doctor_id FROM doctor_categories WHERE category_id = ?", (category_id,)).fetchall()
    }
    for doctor in conn.execute("SELECT id, specialty FROM doctors WHERE clinic_id = ? AND active = 1", (clinic_id,)).fetchall():
        specialty = str(doctor["specialty"]).lower()
        if any(keyword.lower() in specialty for keyword in category["specialties"]):
            linked.add(str(doctor["id"]))
    return sorted(linked)


def logged_in_doctors(conn: sqlite3.Connection, clinic_id: str) -> list[dict[str, Any]]:
    return rows(
        conn.execute(
            """SELECT d.*, u.name AS user_name, u.last_login_at, MAX(s.expires_at) AS online_until
               FROM portal_sessions s
               JOIN users u ON u.id = s.user_id AND s.user_type = 'doctor'
               JOIN doctors d ON d.id = u.doctor_id AND d.clinic_id = s.clinic_id
               WHERE s.clinic_id = ? AND s.expires_at > ? AND u.active = 1 AND d.active = 1
               GROUP BY d.id ORDER BY d.name""",
            (clinic_id, utcnow()),
        ).fetchall()
    )


def all_doctors(conn: sqlite3.Connection, clinic_id: str) -> list[dict[str, Any]]:
    return rows(conn.execute("SELECT * FROM doctors WHERE clinic_id = ? AND active = 1 ORDER BY name", (clinic_id,)).fetchall())


def _minutes(value: str) -> int:
    try:
        hours, minutes = value.split(":")
        return int(hours) * 60 + int(minutes)
    except (ValueError, AttributeError):
        return 0


def _time(minutes: int) -> str:
    return f"{minutes // 60:02d}:{minutes % 60:02d}"


def expire_holds(conn: sqlite3.Connection, clinic_id: str) -> None:
    stamp = utcnow()
    expired = conn.execute(
        "SELECT id FROM appointments WHERE clinic_id = ? AND status = 'held' AND hold_expires_at < ?",
        (clinic_id, stamp),
    ).fetchall()
    for item in expired:
        conn.execute(
            "UPDATE appointments SET status='cancelled', cancellation_reason='hold_expired', cancelled_at=?, updated_at=?, version=version+1 WHERE id=? AND status='held'",
            (stamp, stamp, item["id"]),
        )
        add_audit(conn, clinic_id, "system", str(item["id"]), "hold.expired", "appointment", str(item["id"]), {})


def available_slots(conn: sqlite3.Connection, clinic_id: str, doctor_id: str, date: str) -> list[str]:
    doctor = get_doctor(conn, clinic_id, doctor_id)
    if not doctor:
        return []
    if not re.fullmatch(r"\d{4}-\d{2}-\d{2}", date):
        return []
    day = datetime.strptime(date, "%Y-%m-%d")
    if date < datetime.now(timezone.utc).strftime("%Y-%m-%d"):
        return []
    weekday = (day.weekday() + 1) % 7
    working_days = json.loads(doctor.get("working_days") or "[]")
    if weekday not in working_days:
        return []
    step = max(10, int(doctor.get("slot_minutes") or 30))
    start = _minutes(doctor.get("start_time") or "09:00")
    end = _minutes(doctor.get("end_time") or "18:00")
    lunch_start = _minutes(doctor["lunch_start"]) if doctor.get("lunch_start") else -1
    lunch_end = _minutes(doctor["lunch_end"]) if doctor.get("lunch_end") else -1
    now = datetime.now(timezone.utc)
    current = now.hour * 60 + now.minute
    slots: list[str] = []
    for minute in range(start, end - step + 1, step):
        if lunch_start >= 0 and lunch_start <= minute < lunch_end:
            continue
        if date == now.strftime("%Y-%m-%d") and minute <= current + 30:
            continue
        slots.append(_time(minute))
    rules = conn.execute(
        """SELECT * FROM availability_rules WHERE clinic_id = ? AND doctor_id = ? AND
           ((date_from = '' AND date_to = '') OR (date_from <= ? AND date_to >= ?))""",
        (clinic_id, doctor_id, date, date),
    ).fetchall()
    for rule in rules:
        if rule["weekday"] is not None and int(rule["weekday"]) != weekday:
            continue
        if rule["type"] == "holiday":
            return []
        rule_start = rule["start_time"] or ""
        rule_end = rule["end_time"] or ""
        slots = [
            slot
            for slot in slots
            if not (rule["type"] in ("blocked", "break") and (not rule_start or slot >= rule_start) and (not rule_end or slot < rule_end))
        ]
    taken = {
        str(item["time"])
        for item in conn.execute(
            "SELECT time FROM appointments WHERE clinic_id = ? AND doctor_id = ? AND date = ? AND status IN ('held','awaiting_payment','confirmed')",
            (clinic_id, doctor_id, date),
        ).fetchall()
    }
    return [slot for slot in slots if slot not in taken]


def add_audit(
    conn: sqlite3.Connection,
    clinic_id: str,
    actor_type: str,
    actor_id: str,
    action: str,
    entity_type: str,
    entity_id: str,
    metadata: dict[str, Any],
    ip: str = "",
) -> None:
    conn.execute(
        "INSERT INTO audit_logs (id,clinic_id,actor_type,actor_id,action,entity_type,entity_id,metadata,at,ip) VALUES (?,?,?,?,?,?,?,?,?,?)",
        (f"aud-{uuid4()}", clinic_id, actor_type, actor_id, action, entity_type, entity_id, json.dumps(metadata), utcnow(), ip),
    )


def create_hold(
    conn: sqlite3.Connection,
    clinic_id: str,
    patient_id: str,
    doctor_id: str,
    service_id: str,
    date: str,
    time: str,
    reason: str,
    urgency: str,
    category_id: str = "",
    safety_flags: list[str] | None = None,
    source: str = "portal",
) -> dict[str, Any]:
    expire_holds(conn, clinic_id)
    doctor = get_doctor(conn, clinic_id, doctor_id)
    service = get_service(conn, clinic_id, service_id)
    if not doctor or not service:
        raise DomainError("Doctor or service is not available.", 404, "catalog_not_found")
    if time not in available_slots(conn, clinic_id, doctor_id, date):
        raise DomainError("That slot is no longer available.", 409, "slot_unavailable")
    appointment_id = f"apt-{uuid4()}"
    stamp = utcnow()
    expires = (datetime.now(timezone.utc) + timedelta(minutes=HOLD_MINUTES)).isoformat().replace("+00:00", "Z")
    try:
        conn.execute(
            """INSERT INTO appointments (id,clinic_id,patient_id,doctor_id,service_id,date,time,reason,urgency,status,
               payment_status,amount_cents,currency,hold_expires_at,connector_id,language,source,safety_flags,
               version,created_at,updated_at)
               VALUES (?,?,?,?,?,?,?,?,?,'held','unpaid',?,?,?,?, 'en', ?, ?,1,?,?)""",
            (
                appointment_id, clinic_id, patient_id, doctor_id, service_id, date, time, reason, urgency,
                service["fee_cents"], service["currency"], expires, doctor["connector_id"], source,
                json.dumps(safety_flags or []), stamp, stamp,
            ),
        )
    except sqlite3.IntegrityError as error:
        raise DomainError("That slot was just taken. Please choose another time.", 409, "slot_taken") from error
    add_audit(conn, clinic_id, "patient", patient_id, "slot.held", "appointment", appointment_id, {"date": date, "time": time, "category": category_id})
    return get_appointment(conn, clinic_id, appointment_id)


def get_appointment(conn: sqlite3.Connection, clinic_id: str, appointment_id: str) -> dict[str, Any] | None:
    return row(conn.execute("SELECT * FROM appointments WHERE id = ? AND clinic_id = ?", (appointment_id, clinic_id)).fetchone())


def _pay_demo(conn: sqlite3.Connection, appointment: dict[str, Any]) -> None:
    stamp = utcnow()
    conn.execute(
        """INSERT OR IGNORE INTO payments (id,clinic_id,appointment_id,provider,provider_ref,amount_cents,currency,
           status,mode,method,created_at,updated_at) VALUES (?,?,?,'demo',?,?,?,'paid','demo','demo',?,?)""",
        (
            f"pay-{uuid4()}", appointment["clinic_id"], appointment["id"], f"demo-{uuid4()}",
            appointment["amount_cents"], appointment["currency"], stamp, stamp,
        ),
    )


def confirm_appointment(
    conn: sqlite3.Connection,
    clinic_id: str,
    appointment_id: str,
    calendar_event_id: str = "",
    handoff_note: str = "",
    safety_flags: list[str] | None = None,
    triage_score: int | None = None,
) -> dict[str, Any]:
    appointment = get_appointment(conn, clinic_id, appointment_id)
    if not appointment:
        raise DomainError("Appointment not found.", 404, "appointment_not_found")
    if appointment["status"] in ("cancelled", "completed"):
        raise DomainError("This appointment can no longer be confirmed.", 409, "appointment_closed")
    stamp = utcnow()
    _pay_demo(conn, appointment)
    note_parts = [item for item in [handoff_note, f"Triage DNA score {triage_score}." if triage_score is not None else ""] if item]
    conn.execute(
        """UPDATE appointments SET status='confirmed', payment_status='paid', payment_provider='demo',
           confirmed_at=COALESCE(confirmed_at,?), calendar_event_id=CASE WHEN ?='' THEN calendar_event_id ELSE ? END,
           handoff_note=CASE WHEN ?='' THEN handoff_note ELSE ? END,
           safety_flags=CASE WHEN ? THEN ? ELSE safety_flags END, updated_at=?, version=version+1 WHERE id=? AND clinic_id=?""",
        (
            stamp, calendar_event_id, calendar_event_id, "\n".join(note_parts), "\n".join(note_parts),
            1 if safety_flags is not None else 0, json.dumps(safety_flags or []), stamp, appointment_id, clinic_id,
        ),
    )
    add_audit(conn, clinic_id, "system", appointment_id, "appointment.confirmed", "appointment", appointment_id, {"calendarEventId": calendar_event_id, "triageScore": triage_score})
    return get_appointment(conn, clinic_id, appointment_id)


def cancel_appointment(conn: sqlite3.Connection, clinic_id: str, appointment_id: str, reason: str = "patient_request") -> dict[str, Any]:
    appointment = get_appointment(conn, clinic_id, appointment_id)
    if not appointment:
        raise DomainError("Appointment not found.", 404, "appointment_not_found")
    if appointment["status"] in ("cancelled", "completed"):
        raise DomainError("This appointment is already closed.", 409, "appointment_closed")
    stamp = utcnow()
    conn.execute(
        "UPDATE appointments SET status='cancelled', cancellation_reason=?, cancelled_at=?, updated_at=?, version=version+1 WHERE id=? AND clinic_id=?",
        (reason, stamp, stamp, appointment_id, clinic_id),
    )
    add_audit(conn, clinic_id, "patient", appointment["patient_id"], "appointment.cancelled", "appointment", appointment_id, {"reason": reason})
    return get_appointment(conn, clinic_id, appointment_id)


def clear_appointment(conn: sqlite3.Connection, clinic_id: str, appointment_id: str, actor_id: str = "") -> dict[str, Any]:
    appointment = get_appointment(conn, clinic_id, appointment_id)
    if not appointment:
        raise DomainError("Appointment not found.", 404, "appointment_not_found")
    stamp = utcnow()
    conn.execute(
        """UPDATE appointments
           SET cleared_at=?, status='cancelled', cancellation_reason='doctor_cleared',
               cancelled_at=COALESCE(NULLIF(cancelled_at, ''), ?), updated_at=?, version=version+1
           WHERE id=? AND clinic_id=?""",
        (stamp, stamp, stamp, appointment_id, clinic_id),
    )
    add_audit(conn, clinic_id, "doctor", actor_id, "appointment.cleared", "appointment", appointment_id, {"doctorId": appointment["doctor_id"]})
    return get_appointment(conn, clinic_id, appointment_id)


def list_appointments(conn: sqlite3.Connection, clinic_id: str, patient_id: str | None = None, doctor_id: str | None = None) -> list[dict[str, Any]]:
    sql = """SELECT a.*, d.name AS doctor_name, d.specialty, s.name AS service_name
              FROM appointments a JOIN doctors d ON d.id = a.doctor_id JOIN services s ON s.id = a.service_id
              WHERE a.clinic_id = ? AND (a.cleared_at IS NULL OR a.cleared_at = '')"""
    params: list[Any] = [clinic_id]
    if patient_id:
        sql += " AND a.patient_id = ?"
        params.append(patient_id)
    if doctor_id:
        sql += " AND a.doctor_id = ?"
        params.append(doctor_id)
    sql += " ORDER BY a.date DESC, a.time DESC LIMIT 100"
    return rows(conn.execute(sql, params).fetchall())


def list_patient_reports(
    conn: sqlite3.Connection,
    clinic_id: str,
    doctor_id: str = "",
    patient_id: str = "",
    report_type: str = "",
    status: str = "",
) -> list[dict[str, Any]]:
    sql = """SELECT r.*, p.name AS patient_name, p.phone AS patient_phone,
                    d.name AS doctor_name, a.date AS appointment_date, a.time AS appointment_time
             FROM patient_reports r
             JOIN patients p ON p.id = r.patient_id
             LEFT JOIN doctors d ON d.id = r.doctor_id
             LEFT JOIN appointments a ON a.id = r.appointment_id
             WHERE r.clinic_id = ?"""
    params: list[Any] = [clinic_id]
    if doctor_id:
        sql += " AND r.doctor_id = ?"
        params.append(doctor_id)
    if patient_id:
        sql += " AND r.patient_id = ?"
        params.append(patient_id)
    if report_type:
        sql += " AND r.type = ?"
        params.append(report_type)
    if status:
        sql += " AND r.status = ?"
        params.append(status)
    sql += " ORDER BY CASE r.priority WHEN 'urgent' THEN 0 WHEN 'high' THEN 1 ELSE 2 END, COALESCE(NULLIF(r.due_date,''),'9999') DESC, r.created_at DESC LIMIT 200"
    return rows(conn.execute(sql, params).fetchall())


def get_patient_report(conn: sqlite3.Connection, clinic_id: str, report_id: str) -> dict[str, Any] | None:
    return row(conn.execute("SELECT * FROM patient_reports WHERE id = ? AND clinic_id = ?", (report_id, clinic_id)).fetchone())


def list_report_patients(conn: sqlite3.Connection, clinic_id: str, doctor_id: str = "") -> list[dict[str, Any]]:
    sql = """SELECT DISTINCT p.id, p.name, p.phone,
                    COUNT(r.id) AS report_count
             FROM patients p
             JOIN patient_reports r ON r.patient_id = p.id AND r.clinic_id = p.clinic_id
             WHERE p.clinic_id = ?"""
    params: list[Any] = [clinic_id]
    if doctor_id:
        sql += " AND r.doctor_id = ?"
        params.append(doctor_id)
    sql += " GROUP BY p.id, p.name, p.phone ORDER BY p.name"
    return rows(conn.execute(sql, params).fetchall())


def create_patient_report(
    conn: sqlite3.Connection,
    clinic_id: str,
    doctor_id: str,
    patient_id: str,
    payload: dict[str, Any],
) -> dict[str, Any]:
    patient = conn.execute("SELECT id FROM patients WHERE id = ? AND clinic_id = ?", (patient_id, clinic_id)).fetchone()
    if not patient:
        raise DomainError("Patient not found.", 404, "patient_not_found")
    report_type = str(payload.get("type") or "lab")
    status = str(payload.get("status") or "ordered")
    priority = str(payload.get("priority") or "routine")
    if report_type not in REPORT_TYPES:
        raise DomainError("Choose a valid report type.", 400, "invalid_report_type")
    if status not in REPORT_STATUSES:
        raise DomainError("Choose a valid report status.", 400, "invalid_report_status")
    if priority not in REPORT_PRIORITIES:
        raise DomainError("Choose a valid priority.", 400, "invalid_priority")
    report_id = f"rep-{uuid4()}"
    stamp = utcnow()
    conn.execute(
        """INSERT INTO patient_reports
           (id,clinic_id,patient_id,doctor_id,appointment_id,type,title,summary,findings,plan,status,priority,due_date,created_by,created_at,updated_at)
           VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)""",
        (
            report_id, clinic_id, patient_id, doctor_id, str(payload.get("appointmentId") or ""), report_type,
            str(payload.get("title") or "").strip() or report_type.title(),
            str(payload.get("summary") or "").strip(), str(payload.get("findings") or "").strip(),
            str(payload.get("plan") or "").strip(), status, priority, str(payload.get("dueDate") or ""),
            doctor_id, stamp, stamp,
        ),
    )
    add_audit(conn, clinic_id, "doctor", doctor_id, "report.created", "patient_report", report_id, {"type": report_type, "patientId": patient_id})
    return get_patient_report(conn, clinic_id, report_id) or {}


def update_patient_report(conn: sqlite3.Connection, clinic_id: str, doctor_id: str, report_id: str, payload: dict[str, Any]) -> dict[str, Any]:
    report = get_patient_report(conn, clinic_id, report_id)
    if not report:
        raise DomainError("Report not found.", 404, "report_not_found")
    if report["doctor_id"] and report["doctor_id"] != doctor_id:
        raise DomainError("You cannot edit this report.", 403, "forbidden")
    fields: dict[str, Any] = {}
    for key in ("title", "summary", "findings", "plan", "dueDate"):
        if key in payload and payload[key] is not None:
            fields["due_date" if key == "dueDate" else key] = str(payload[key]).strip()
    for key, allowed in (("status", REPORT_STATUSES), ("priority", REPORT_PRIORITIES), ("type", REPORT_TYPES)):
        if key in payload and payload[key] is not None:
            value = str(payload[key])
            if value not in allowed:
                raise DomainError(f"Choose a valid {key}.", 400, f"invalid_{key}")
            fields[key] = value
    if fields:
        assignments = ", ".join(f"{key} = ?" for key in fields)
        conn.execute(
            f"UPDATE patient_reports SET {assignments}, updated_at = ? WHERE id = ? AND clinic_id = ?",
            (*fields.values(), utcnow(), report_id, clinic_id),
        )
        add_audit(conn, clinic_id, "doctor", doctor_id, "report.updated", "patient_report", report_id, {"fields": sorted(fields)})
    return get_patient_report(conn, clinic_id, report_id) or {}


def set_timings(conn: sqlite3.Connection, clinic_id: str, doctor_id: str, payload: dict[str, Any]) -> dict[str, Any]:
    doctor = get_doctor(conn, clinic_id, doctor_id)
    if not doctor:
        raise DomainError("Doctor not found.", 404, "doctor_not_found")
    fields: dict[str, Any] = {}
    if "workingDays" in payload:
        values = payload["workingDays"]
        if not isinstance(values, list) or any(not isinstance(item, int) or item < 0 or item > 6 for item in values):
            raise DomainError("Working days must be numbers from 0 to 6.", 400, "invalid_working_days")
        fields["working_days"] = json.dumps(sorted(set(values)))
    for key, column in (("startTime", "start_time"), ("endTime", "end_time"), ("lunchStart", "lunch_start"), ("lunchEnd", "lunch_end")):
        if key in payload:
            value = str(payload[key] or "")
            if value and not re.fullmatch(r"(?:[01]\d|2[0-3]):[0-5]\d", value):
                raise DomainError(f"{key} must use HH:MM format.", 400, "invalid_time")
            fields[column] = value
    if "slotMinutes" in payload:
        try:
            minutes = int(payload["slotMinutes"])
        except (TypeError, ValueError) as error:
            raise DomainError("Slot length must be a number.", 400, "invalid_slot_minutes") from error
        if not 10 <= minutes <= 240:
            raise DomainError("Slot length must be between 10 and 240 minutes.", 400, "invalid_slot_minutes")
        fields["slot_minutes"] = minutes
    if not fields:
        return doctor
    fields["updated_at"] = utcnow()
    assignments = ", ".join(f"{column} = ?" for column in fields)
    conn.execute(f"UPDATE doctors SET {assignments} WHERE id = ? AND clinic_id = ?", [*fields.values(), doctor_id, clinic_id])
    add_audit(conn, clinic_id, "doctor", doctor_id, "doctor.timings.updated", "doctor", doctor_id, fields)
    return get_doctor(conn, clinic_id, doctor_id)


def list_rules(conn: sqlite3.Connection, clinic_id: str, doctor_id: str) -> list[dict[str, Any]]:
    return rows(
        conn.execute("SELECT * FROM availability_rules WHERE clinic_id = ? AND doctor_id = ? ORDER BY date_from, weekday", (clinic_id, doctor_id)).fetchall()
    )


def add_rule(conn: sqlite3.Connection, clinic_id: str, doctor_id: str, payload: dict[str, Any]) -> dict[str, Any]:
    if not get_doctor(conn, clinic_id, doctor_id):
        raise DomainError("Doctor not found.", 404, "doctor_not_found")
    rule_type = str(payload.get("type", "blocked"))
    if rule_type not in ("holiday", "blocked", "break"):
        raise DomainError("Unknown availability rule.", 400, "invalid_rule")
    date_from = str(payload.get("dateFrom") or "")
    date_to = str(payload.get("dateTo") or date_from)
    if date_from and not re.fullmatch(r"\d{4}-\d{2}-\d{2}", date_from):
        raise DomainError("dateFrom must use YYYY-MM-DD.", 400, "invalid_date")
    if date_to and not re.fullmatch(r"\d{4}-\d{2}-\d{2}", date_to):
        raise DomainError("dateTo must use YYYY-MM-DD.", 400, "invalid_date")
    weekday = payload.get("weekday")
    if weekday not in (None, ""):
        try:
            weekday = int(weekday)
        except (TypeError, ValueError) as error:
            raise DomainError("weekday must be 0 to 6.", 400, "invalid_weekday") from error
        if not 0 <= weekday <= 6:
            raise DomainError("weekday must be 0 to 6.", 400, "invalid_weekday")
    else:
        weekday = None
    rule_id = f"rule-{uuid4()}"
    conn.execute(
        "INSERT INTO availability_rules (id,clinic_id,doctor_id,date_from,date_to,weekday,type,start_time,end_time,reason,created_at) VALUES (?,?,?,?,?,?,?,?,?,?,?)",
        (rule_id, clinic_id, doctor_id, date_from, date_to, weekday, rule_type, str(payload.get("startTime") or ""), str(payload.get("endTime") or ""), str(payload.get("reason") or ""), utcnow()),
    )
    add_audit(conn, clinic_id, "doctor", doctor_id, "doctor.availability.added", "doctor", doctor_id, {"type": rule_type, "dateFrom": date_from})
    return row(conn.execute("SELECT * FROM availability_rules WHERE id = ?", (rule_id,)).fetchone())


def delete_rule(conn: sqlite3.Connection, clinic_id: str, rule_id: str) -> None:
    conn.execute("DELETE FROM availability_rules WHERE id = ? AND clinic_id = ?", (rule_id, clinic_id))


def join_waitlist(conn: sqlite3.Connection, clinic_id: str, patient_id: str, payload: dict[str, Any]) -> dict[str, Any]:
    doctor_id = str(payload.get("doctorId") or "")
    if not get_doctor(conn, clinic_id, doctor_id):
        raise DomainError("Doctor not found.", 404, "doctor_not_found")
    date_from = str(payload.get("dateFrom") or "")
    date_to = str(payload.get("dateTo") or date_from)
    if not re.fullmatch(r"\d{4}-\d{2}-\d{2}", date_from) or not re.fullmatch(r"\d{4}-\d{2}-\d{2}", date_to):
        raise DomainError("Provide valid YYYY-MM-DD dates.", 400, "invalid_date")
    stamp = utcnow()
    entry_id = f"wait-{uuid4()}"
    conn.execute(
        "INSERT INTO waitlist (id,clinic_id,patient_id,doctor_id,category_id,date_from,date_to,status,created_at,updated_at) VALUES (?,?,?,?,?,?,?,'waiting',?,?)",
        (entry_id, clinic_id, patient_id, doctor_id, str(payload.get("categoryId") or ""), date_from, date_to, stamp, stamp),
    )
    add_audit(conn, clinic_id, "patient", patient_id, "waitlist.joined", "doctor", doctor_id, {"dateFrom": date_from, "dateTo": date_to})
    return row(conn.execute("SELECT * FROM waitlist WHERE id = ?", (entry_id,)).fetchone())


def list_waitlist(conn: sqlite3.Connection, clinic_id: str, patient_id: str) -> list[dict[str, Any]]:
    return rows(
        conn.execute(
            """SELECT w.*, d.name AS doctor_name, c.label AS category_label FROM waitlist w
               JOIN doctors d ON d.id = w.doctor_id LEFT JOIN pain_categories c ON c.id = w.category_id
               WHERE w.clinic_id = ? AND w.patient_id = ? ORDER BY w.created_at DESC LIMIT 50""",
            (clinic_id, patient_id),
        ).fetchall()
    )


def waitlist_rescue(clinic_id: str, appointment_id: str) -> dict[str, Any]:
    with transaction() as write:
        appointment = get_appointment(write, clinic_id, appointment_id)
        if not appointment:
            raise DomainError("Appointment not found.", 404, "appointment_not_found")
        cancelled = appointment if appointment["status"] in ("cancelled", "completed") else cancel_appointment(write, clinic_id, appointment_id, "waitlist_rescue")
        patient = row(write.execute("SELECT * FROM patients WHERE id = ? AND clinic_id = ?", (appointment["patient_id"], clinic_id)).fetchone())
        entries = write.execute(
            """SELECT w.*, p.email, p.name FROM waitlist w JOIN patients p ON p.id = w.patient_id
               WHERE w.clinic_id = ? AND w.status = 'waiting' AND w.doctor_id = ? AND w.date_from <= ? AND w.date_to >= ?
               ORDER BY w.created_at LIMIT 20""",
            (clinic_id, appointment["doctor_id"], appointment["date"], appointment["date"]),
        ).fetchall()
        for entry in entries:
            if str(entry["patient_id"]) == str(appointment["patient_id"]):
                continue
            if appointment["time"] not in available_slots(write, clinic_id, appointment["doctor_id"], appointment["date"]):
                continue
            rescued = create_hold(
                write, clinic_id, str(entry["patient_id"]), appointment["doctor_id"], appointment["service_id"],
                appointment["date"], appointment["time"], "Waitlist rescue", "routine", str(entry["category_id"] or ""), [], "waitlist",
            )
            confirmed = confirm_appointment(write, clinic_id, rescued["id"])
            write.execute("UPDATE waitlist SET status='offered', updated_at=? WHERE id=?", (utcnow(), entry["id"]))
            return {
                "rescued": confirmed,
                "appointment": cancelled,
                "patient": {"patientEmail": entry["email"], "patientName": entry["name"]},
            }
        return {"rescued": None, "appointment": cancelled, "patient": {"patientEmail": patient["email"] if patient else "", "patientName": patient["name"] if patient else ""}}
