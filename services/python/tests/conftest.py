import os
import tempfile
from pathlib import Path

TEST_DIR = Path(tempfile.mkdtemp(prefix="medibook-py-test-"))
os.environ["DATABASE_PATH"] = str(TEST_DIR / "medibook.sqlite")
os.environ["INTERNAL_API_TOKEN"] = "test-internal-token"
os.environ["OTP_SECRET"] = "test-otp-secret"
os.environ["SEED_ADMIN_PASSWORD"] = "Demo@12345"

from app import db

db.init_db()

with db.transaction() as conn:
    stamp = db.utcnow()
    if not conn.execute("SELECT id FROM clinics").fetchone():
        conn.execute(
            "INSERT INTO clinics (id,slug,name,created_at,updated_at) VALUES ('test-clinic','test','Test Clinic',?,?)",
            (stamp, stamp),
        )
    for index, (name, specialty) in enumerate([
        ("Dr. Ava Rao", "General Physician"),
        ("Dr. Meera Iyer", "Dermatology"),
        ("Dr. Arjun Nair", "Cardiology"),
    ], start=1):
        conn.execute(
            """INSERT INTO doctors (id,clinic_id,name,specialty,working_days,start_time,end_time,slot_minutes,lunch_start,lunch_end,created_at,updated_at)
               VALUES (?,?,?,?,'[0,1,2,3,4,5,6]','09:00','18:00',30,'13:00','14:00',?,?)""",
            (f"test-doc-{index}", "test-clinic", name, specialty, stamp, stamp),
        )
    conn.execute(
        "INSERT INTO services (id,clinic_id,name,fee_cents,created_at,updated_at) VALUES ('test-svc','test-clinic','Consultation',49900,?,?)",
        (stamp, stamp),
    )
    for index in range(1, 4):
        conn.execute("INSERT INTO doctor_services (doctor_id,service_id) VALUES (?, 'test-svc')", (f"test-doc-{index}",))
