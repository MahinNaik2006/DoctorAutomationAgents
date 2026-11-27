from __future__ import annotations

import re

RULES = [
    ("chest_pain", r"crushing chest pain|chest pain with shortness of breath|heart attack|severe chest pain"),
    ("breathing", r"cannot breathe|can't breathe|shortness of breath at rest|severe breathing trouble"),
    ("stroke", r"face droop|arm weakness|slurred speech|sudden confusion|stroke symptoms"),
    ("anaphylaxis", r"anaphylaxis|throat swelling|lips swelling|severe allergic reaction"),
    ("bleeding", r"uncontrolled bleeding|won't stop bleeding|bleeding heavily"),
    ("suicidal", r"suicidal|kill myself|self-harm|overdose"),
]


def analyze(reason: str) -> tuple[list[str], str]:
    text = (reason or "").lower()
    flags = [name for name, pattern in RULES if re.search(pattern, text)]
    return flags, ("emergency" if flags else "routine")
