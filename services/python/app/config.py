from __future__ import annotations

import os
from pathlib import Path

ROOT = Path(__file__).resolve().parents[3]


def load_env(path: Path) -> None:
    if not path.exists():
        return
    for raw in path.read_text(encoding="utf-8").splitlines():
        line = raw.strip()
        if not line or line.startswith("#") or "=" not in line:
            continue
        key, value = line.split("=", 1)
        key = key.strip()
        if not key or key in os.environ:
            continue
        os.environ[key] = value.strip().strip('"').strip("'")


for env_file in (ROOT / ".venv", ROOT / ".env"):
    load_env(env_file)

DATABASE_PATH = Path(os.environ.get("DATABASE_PATH", str(ROOT / "data" / "medibook.sqlite")))
if not DATABASE_PATH.is_absolute():
    DATABASE_PATH = ROOT / DATABASE_PATH

DEFAULT_CLINIC_ID = os.environ.get("DEFAULT_CLINIC_ID", "northstar-clinic")
INTERNAL_API_TOKEN = os.environ.get("INTERNAL_API_TOKEN", "")
OTP_SECRET = os.environ.get("OTP_SECRET") or INTERNAL_API_TOKEN or "medibook-test-secret"
SEED_PASSWORD = os.environ.get("SEED_ADMIN_PASSWORD", "Demo@12345")
HOLD_MINUTES = max(1, int(os.environ.get("HOLD_MINUTES", "10")))
SESSION_TTL_HOURS = 12
SESSION_COOKIE = "medibook_portal_session"
PYTHON_PORT = int(os.environ.get("PYTHON_PORT", "8000"))
APP_BASE_URL = os.environ.get("APP_BASE_URL", "http://localhost:3000")
N8N_APPOINTMENT_WEBHOOK_URL = os.environ.get("N8N_APPOINTMENT_WEBHOOK_URL", "")
N8N_CANCEL_WEBHOOK_URL = os.environ.get("N8N_CANCEL_WEBHOOK_URL", "")
N8N_PAYMENT_WEBHOOK_URL = os.environ.get("N8N_PAYMENT_WEBHOOK_URL", "")
