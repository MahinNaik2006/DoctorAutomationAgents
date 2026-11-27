from __future__ import annotations

import hashlib
import hmac
import os
import re
import secrets

from .config import INTERNAL_API_TOKEN, OTP_SECRET


def hash_password(password: str) -> str:
    salt = secrets.token_hex(16)
    digest = hashlib.scrypt(password.encode("utf-8"), salt=bytes.fromhex(salt), n=16384, r=8, p=1, dklen=64)
    return f"{salt}:{digest.hex()}"


def verify_password(password: str, stored: str) -> bool:
    parts = stored.split(":")
    if len(parts) != 2:
        return False
    salt, digest = parts
    try:
        expected = bytes.fromhex(digest)
        actual = hashlib.scrypt(password.encode("utf-8"), salt=bytes.fromhex(salt), n=16384, r=8, p=1, dklen=len(expected))
    except (ValueError, TypeError):
        return False
    return hmac.compare_digest(expected, actual)


def hash_otp(code: str) -> str:
    return hmac.new(OTP_SECRET.encode("utf-8"), code.encode("utf-8"), hashlib.sha256).hexdigest()


def hash_token(token: str) -> str:
    return hashlib.sha256(token.encode("utf-8")).hexdigest()


def new_token() -> str:
    return secrets.token_hex(32)


def normalize_phone(value: str) -> str:
    digits = re.sub(r"\D", "", value or "")
    if len(digits) == 13 and digits.startswith("091"):
        digits = digits[3:]
    if len(digits) == 12 and digits.startswith("091"):
        digits = digits[3:]
    if len(digits) == 12 and digits.startswith("91"):
        digits = digits[2:]
    if len(digits) == 11 and digits.startswith("0"):
        digits = digits[1:]
    return digits


def valid_internal_token(request_headers: dict[str, str]) -> bool:
    if not INTERNAL_API_TOKEN:
        return False
    supplied = request_headers.get("x-medibook-token", "")
    if not supplied:
        authorization = request_headers.get("authorization", "")
        supplied = authorization[7:] if authorization.lower().startswith("bearer ") else ""
    return bool(supplied) and hmac.compare_digest(supplied, INTERNAL_API_TOKEN)
