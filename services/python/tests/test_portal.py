import json
from datetime import datetime, timedelta, timezone

from fastapi.testclient import TestClient

from app import auth, db, events
from app.main import app


def future_date(working_days: list[int]) -> str:
    for offset in range(1, 15):
        day = datetime.now(timezone.utc) + timedelta(days=offset)
        if (day.weekday() + 1) % 7 in working_days:
            return day.strftime("%Y-%m-%d")
    raise AssertionError("no working day found")


def test_phone_normalization() -> None:
    assert auth.normalize_phone("9876543210") == "9876543210"
    assert auth.normalize_phone("+91 98765 43210") == "9876543210"
    assert auth.normalize_phone("0919876543210") == "9876543210"


def test_portal_flow() -> None:
    with TestClient(app) as client:
        assert client.get("/api/health").json()["status"] == "ok"

        with db.db() as conn:
            clinic = conn.execute("SELECT * FROM clinics WHERE slug='test'").fetchone()
            user = conn.execute(
                "SELECT u.* FROM users u JOIN doctors d ON d.id=u.doctor_id WHERE u.clinic_id=? AND u.role='doctor' AND d.specialty='General Physician' LIMIT 1",
                (clinic["id"],),
            ).fetchone()
            clinic_id = clinic["id"]
            doctor_id = user["doctor_id"]

        response = client.post(
            "/api/portal/doctor/login",
            json={"clinicId": clinic_id, "email": user["email"], "password": "Demo@12345"},
        )
        assert response.status_code == 200, response.text
        assert response.json()["type"] == "doctor"

        timing = client.get("/api/portal/doctor/timings").json()["doctor"]
        assert timing["id"] == doctor_id
        updated = client.put("/api/portal/doctor/timings", json={"startTime": "10:00", "endTime": "17:00", "slotMinutes": 30})
        assert updated.status_code == 200, updated.text
        assert updated.json()["doctor"]["startTime"] == "10:00"

        assert client.post("/api/portal/doctor/availability", json={"type": "holiday", "dateFrom": "2030-01-01", "dateTo": "2030-01-01", "reason": "New year"}).status_code == 200

        otp = client.post("/api/portal/patient/otp/request", json={"clinicId": clinic_id, "phone": "9876543210"})
        assert otp.status_code == 200, otp.text
        challenge_id = otp.json()["challengeId"]
        code = otp.json()["devCode"]
        login = client.post(
            "/api/portal/patient/login",
            json={"clinicId": clinic_id, "challengeId": challenge_id, "phone": "9876543210", "code": code, "name": "Test Patient", "consent": True},
        )
        assert login.status_code == 200, login.text
        assert login.json()["type"] == "patient"

        meta = client.get("/api/portal/meta", params={"clinicId": clinic_id}).json()
        assert len(meta["categories"]) >= 8
        category_id = next(item["id"] for item in meta["categories"] if item["slug"] == "fever-flu")

        doctors = client.get("/api/portal/doctors", params={"categoryId": category_id, "loggedInOnly": "true"}).json()
        assert doctors["onlineCount"] >= 1, doctors
        assert any(item["id"] == doctor_id for item in doctors["doctors"])

        date = future_date(doctors["doctors"][0]["workingDays"])
        slots = client.get("/api/portal/slots", params={"doctorId": doctor_id, "date": date}).json()["slots"]
        assert slots
        service_id = doctors["doctors"][0]["services"][0]["id"]

        booked = client.post(
            "/api/portal/bookings",
            json={"doctorId": doctor_id, "serviceId": service_id, "date": date, "time": slots[0], "categoryId": category_id, "note": "Mild fever for two days"},
        )
        assert booked.status_code == 200, booked.text
        appointment_id = booked.json()["appointment"]["id"]
        assert booked.json()["appointment"]["reason"].startswith("Fever")

        confirmed = client.post(f"/api/portal/bookings/{appointment_id}/confirm")
        assert confirmed.status_code == 200, confirmed.text
        assert confirmed.json()["appointment"]["status"] == "confirmed"
        assert any(item["id"] == appointment_id for item in client.get("/api/portal/bookings").json()["appointments"])

        cancelled = client.post(f"/api/portal/bookings/{appointment_id}/cancel", json={}).json()
        assert cancelled["appointment"]["status"] == "cancelled"
        assert client.post("/api/portal/waitlist", json={"doctorId": doctor_id, "categoryId": category_id, "dateFrom": date, "dateTo": date}).status_code == 200


def test_n8n_endpoints() -> None:
    with TestClient(app) as client:
        headers = {"x-medibook-token": "wrong"}
        assert client.post("/api/n8n/confirm", json={"appointmentId": "missing"}, headers=headers).status_code == 401

        with db.transaction() as conn:
            clinic = conn.execute("SELECT id FROM clinics WHERE slug='test'").fetchone()
            clinic_id = clinic["id"]
            patient = conn.execute("SELECT id FROM patients WHERE clinic_id=? LIMIT 1", (clinic_id,)).fetchone()
            doctor = conn.execute("SELECT id FROM doctors WHERE clinic_id=? LIMIT 1", (clinic_id,)).fetchone()
            service = conn.execute("SELECT id FROM services WHERE clinic_id=? LIMIT 1", (clinic_id,)).fetchone()
            appointment_id = f"n8n-apt-{db.uuid4()}"
            conn.execute(
                """INSERT INTO appointments (id,clinic_id,patient_id,doctor_id,service_id,date,time,reason,status,payment_status,created_at,updated_at)
                   VALUES (?,?,?,?,?,'2031-01-02','10:00','n8n check','held','unpaid',?,?)""",
                (appointment_id, clinic_id, patient["id"], doctor["id"], service["id"], db.utcnow(), db.utcnow()),
            )

        confirmed = client.post(
            "/api/n8n/confirm",
            headers={"x-medibook-token": "test-internal-token"},
            json={"appointmentId": appointment_id, "clinicId": clinic_id, "calendarEventId": "evt-1", "triageScore": 30, "eventId": "evt-confirm-1"},
        )
        assert confirmed.status_code == 200, confirmed.text
        assert confirmed.json()["status"] == "confirmed"
        duplicate = client.post(
            "/api/n8n/confirm",
            headers={"x-medibook-token": "test-internal-token"},
            json={"appointmentId": appointment_id, "clinicId": clinic_id, "eventId": "evt-confirm-1"},
        )
        assert duplicate.json()["duplicate"] is True

        rescue = client.post(
            "/api/n8n/waitlist/rescue",
            headers={"x-medibook-token": "test-internal-token"},
            json={"appointmentId": appointment_id, "clinicId": clinic_id},
        )
        assert rescue.status_code == 200, rescue.text
        assert "rescued" in rescue.json()

        payment = client.post(
            "/api/n8n/payment/verify",
            headers={"x-medibook-token": "test-internal-token"},
            json={"appointmentId": appointment_id, "clinicId": clinic_id, "eventId": "pay-1"},
        )
        assert payment.status_code == 200, payment.text
        assert payment.json()["appointmentId"] == appointment_id
        assert "patient" in payment.json()


def test_voice_agent() -> None:
    with TestClient(app) as client:
        doctors = client.get("/api/voice/doctors", params={"clinicId": "test-clinic"}).json()["doctors"]
        assert doctors and doctors[0]["phone"]
        doctor_id = next(item["id"] for item in doctors if item["specialty"] == "Dermatology")

        english = client.post(
            "/api/voice/agent",
            json={"clinicId": "test-clinic", "doctorId": doctor_id, "language": "en", "transcript": "skin rash, what slots are available?", "phone": "9999999999"},
        ).json()
        assert english["language"] == "en"
        assert english["intent"] == "slots"
        assert english["slots"] and english["sms"]

        hindi = client.post(
            "/api/voice/agent",
            json={"clinicId": "test-clinic", "language": "auto", "transcript": "त्वचा पर दाद है, स्लॉट बताएं", "phone": "9999999999"},
        ).json()
        assert hindi["language"] == "hi"

        kannada = client.post(
            "/api/voice/agent",
            json={"clinicId": "test-clinic", "language": "auto", "transcript": "ಚರ್ಮ ದದ್ದು, ಸ್ಲಾಟ್ ಕೇಳಿ", "phone": "9999999999"},
        ).json()
        assert kannada["language"] == "kn"


def test_n8n_webhook_dispatch(monkeypatch) -> None:
    from app import n8n

    captured: list[tuple[str, dict]] = []
    monkeypatch.setattr(n8n, "_context", lambda clinic_id, appointment_id: {"baseUrl": "http://next", "internalToken": "token"})
    monkeypatch.setattr(n8n, "_post", lambda url, payload: captured.append((url, payload)) or 200)
    monkeypatch.setattr(n8n, "N8N_APPOINTMENT_WEBHOOK_URL", "http://appointment")
    monkeypatch.setattr(n8n, "N8N_CANCEL_WEBHOOK_URL", "http://cancel")
    monkeypatch.setattr(n8n, "N8N_PAYMENT_WEBHOOK_URL", "http://payment")

    assert n8n.appointment_confirmed("test-clinic", "apt-1") == 200
    assert [url for url, _ in captured] == ["http://appointment", "http://payment"]
    captured.clear()
    assert n8n.appointment_cancelled("test-clinic", "apt-1") == 200
    assert [url for url, _ in captured] == ["http://cancel"]


def test_voice_booking_flow() -> None:
    with TestClient(app) as client:
        phone = "9911223344"
        with db.db() as conn:
            doctor_id = str(conn.execute("SELECT id FROM doctors WHERE clinic_id='test-clinic' ORDER BY id LIMIT 1").fetchone()["id"])
            date = future_date([0, 1, 2, 3, 4, 5, 6])
            slots = db.available_slots(conn, "test-clinic", doctor_id, date)
        assert slots

        booked = client.post(
            "/api/voice/bookings",
            json={"clinicId": "test-clinic", "doctorId": doctor_id, "phone": phone, "date": date, "time": slots[0], "language": "en"},
        )
        assert booked.status_code == 200, booked.text
        appointment = booked.json()["appointment"]
        assert appointment["status"] == "confirmed"
        assert "confirmed" in booked.json()["speech"].lower()

        listed = client.get("/api/voice/appointments", params={"clinicId": "test-clinic", "phone": phone})
        assert listed.status_code == 200, listed.text
        assert any(item["id"] == appointment["id"] for item in listed.json()["appointments"])

        cancelled = client.post(
            f"/api/voice/appointments/{appointment['id']}/cancel",
            params={"clinicId": "test-clinic", "phone": phone},
        )
        assert cancelled.status_code == 200, cancelled.text
        assert cancelled.json()["appointment"]["status"] == "cancelled"


def test_doctor_sees_phone_booking() -> None:
    with TestClient(app) as client:
        with db.db() as conn:
            user = conn.execute(
                "SELECT u.* FROM users u JOIN doctors d ON d.id=u.doctor_id WHERE u.clinic_id='test-clinic' AND u.role='doctor' LIMIT 1"
            ).fetchone()
            doctor_id = str(user["doctor_id"])
            date = future_date([0, 1, 2, 3, 4, 5, 6])
            slots = db.available_slots(conn, "test-clinic", doctor_id, date)
        assert slots

        login = client.post(
            "/api/portal/doctor/login",
            json={"clinicId": "test-clinic", "email": user["email"], "password": "Demo@12345"},
        )
        assert login.status_code == 200, login.text

        booked = client.post(
            "/api/voice/bookings",
            json={"clinicId": "test-clinic", "doctorId": doctor_id, "phone": "9000011111", "date": date, "time": slots[0], "language": "en"},
        )
        assert booked.status_code == 200, booked.text
        appointment_id = booked.json()["appointment"]["id"]

        dashboard = client.get("/api/portal/bookings").json()["appointments"]
        matching = [item for item in dashboard if item["id"] == appointment_id]
        assert matching, dashboard
        assert matching[0]["doctor_id"] == doctor_id
        assert matching[0]["source"] == "voice"


def test_doctor_can_clear_appointment() -> None:
    with TestClient(app) as client:
        with db.db() as conn:
            user = conn.execute(
                "SELECT u.* FROM users u JOIN doctors d ON d.id=u.doctor_id WHERE u.clinic_id='test-clinic' AND u.role='doctor' LIMIT 1"
            ).fetchone()
            doctor_id = str(user["doctor_id"])
            date = future_date([0, 1, 2, 3, 4, 5, 6])
            slots = db.available_slots(conn, "test-clinic", doctor_id, date)
        assert slots

        login = client.post(
            "/api/portal/doctor/login",
            json={"clinicId": "test-clinic", "email": user["email"], "password": "Demo@12345"},
        )
        assert login.status_code == 200, login.text

        booked = client.post(
            "/api/voice/bookings",
            json={"clinicId": "test-clinic", "doctorId": doctor_id, "phone": "9000022222", "date": date, "time": slots[0], "language": "en"},
        )
        assert booked.status_code == 200, booked.text
        appointment_id = booked.json()["appointment"]["id"]

        cleared = client.post(f"/api/portal/bookings/{appointment_id}/clear")
        assert cleared.status_code == 200, cleared.text
        assert cleared.json()["appointment"]["status"] == "cancelled"

        dashboard = client.get("/api/portal/bookings").json()["appointments"]
        assert not any(item["id"] == appointment_id for item in dashboard)


def test_doctor_reports_dashboard() -> None:
    with TestClient(app) as client:
        with db.db() as conn:
            user = conn.execute(
                "SELECT u.* FROM users u JOIN doctors d ON d.id=u.doctor_id WHERE u.clinic_id='test-clinic' AND u.role='doctor' LIMIT 1"
            ).fetchone()
        login = client.post(
            "/api/portal/doctor/login",
            json={"clinicId": "test-clinic", "email": user["email"], "password": "Demo@12345"},
        )
        assert login.status_code == 200, login.text

        with db.transaction() as conn:
            stamp = db.utcnow()
            conn.execute(
                "INSERT OR REPLACE INTO patients (id,clinic_id,phone,name,email,language,consent_at,consent_version,created_at,updated_at) VALUES (?,?,?,?,?,'en',?,'2026-01',?,?)",
                ("pat-report-1", "test-clinic", "7778889999", "Report Patient", "", stamp, stamp, stamp),
            )

        created = client.post(
            "/api/portal/doctor/reports",
            json={
                "patientId": "pat-report-1",
                "type": "surgery",
                "title": "Knee scope plan",
                "summary": "MRI reviewed with patient.",
                "findings": "Meniscus tear confirmed.",
                "plan": "Schedule arthroscopy.",
                "status": "planned",
                "priority": "high",
                "dueDate": "2030-01-10",
            },
        )
        assert created.status_code == 200, created.text
        report_id = created.json()["report"]["id"]

        dashboard = client.get("/api/portal/doctor/reports").json()
        assert dashboard["summary"]["total"] >= 1
        assert dashboard["summary"]["surgeries"] >= 1
        assert dashboard["summary"]["urgent"] >= 1
        assert any(item["id"] == report_id for item in dashboard["reports"])
        assert any(item["id"] == "pat-report-1" for item in dashboard["patients"])

        updated = client.patch(
            f"/api/portal/doctor/reports/{report_id}",
            json={"status": "completed", "findings": "Procedure completed; stable."},
        )
        assert updated.status_code == 200, updated.text
        assert updated.json()["report"]["status"] == "completed"

        filtered = client.get("/api/portal/doctor/reports", params={"type": "inspection"})
        assert filtered.status_code == 200, filtered.text
        assert all(item["type"] == "inspection" for item in filtered.json()["reports"])


def test_realtime_event_stream() -> None:
    with TestClient(app) as client:
        with client.stream("GET", "/api/events/stream") as response:
            assert response.status_code == 200
            assert "text/event-stream" in response.headers["content-type"]
            events.publish("voice_request", {"intent": "book", "transcript": "book tomorrow"})
            for line in response.iter_lines():
                if line.startswith("data: "):
                    payload = json.loads(line.removeprefix("data: "))
                    assert payload["type"] == "voice_request"
                    assert payload["payload"]["intent"] == "book"
                    return
    raise AssertionError("event stream did not deliver event")
