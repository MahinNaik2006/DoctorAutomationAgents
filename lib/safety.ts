import { translate } from "./i18n";
import type { Clinic, Lang, SafetyAnalysis } from "./types";

interface Rule {
  flag: string;
  emergency: boolean;
  pattern: RegExp;
}

const RULES: Rule[] = [
  { flag: "chest_pain", emergency: true, pattern: /\b(chest pain|crushing chest|heart attack|chest tightness|seene mein dard|chhati mein dard|edeyalli n ovu|ಎದೆಯಲ್ಲಿ ನೋವು|ಹೃದಯಾಘಾತ|हृदयाघात|छाती दर्द|दिल का दौरा)\b/i },
  { flag: "breathing", emergency: true, pattern: /\b(can't breathe|cannot breathe|shortness of breath|difficulty breathing|choking|breathless|saans lene|saansein|ಉಸಿರಾಟದ ತೊಂದರೆ|ಉಸಿರು ನಿಂತ|श्वास लेने में कठिनाई|साँस नहीं)\b/i },
  { flag: "stroke", emergency: true, pattern: /\b(stroke|facial droop|slurred speech|one side weak|paralysis|half body|ಪಾರ್ಶ್ವವಾಯು|ಮುಖ ವಾಲುವುದು|स्ट्रोक|चेहरा टेढ़ा|बोलने में कठिनाई)\b/i },
  { flag: "seizure", emergency: true, pattern: /\b(seizure|convulsion|fits|unconscious|fainted|collapse|ಸೆಳೆತ|ಪ್ರಜ್ಞೆ ತಪ್ಪು|दौरा पड़|बेहोश)\b/i },
  { flag: "allergy", emergency: true, pattern: /\b(anaphylaxis|throat swelling|face swelling|severe allergic|lip swelling|ಅಲರ್ಜಿಯ ತೀವ್ರ ಪ್ರತಿಕ್ರಿಯೆ|ಗಂಟಲು ಊದಿಕೆ|गले में सूजन|चेहरे की सूजन)\b/i },
  { flag: "bleeding", emergency: true, pattern: /\b(uncontrolled bleeding|heavy bleeding|cannot stop bleeding|blood vomiting|ರಕ್ತಸ್ರಾವ ನಿಲ್ಲದ| ರಕ್ತ ವಾಂತಿ|खून बहना नहीं रुक|खून की उल्टी)\b/i },
  { flag: "infant_fever", emergency: true, pattern: /\b(infant.{0,20}fever|newborn.{0,20}fever|baby.{0,20}(under|less than).{0,10}(3|three) months|3 month old.{0,20}fever|ಶಿಶು.{0,20}ಜ್ವರ|ನವಜಾತ.{0,20}ಜ್ವर|शिशु.{0,20}बुखार|नवजात.{0,20}बुखार)\b/i },
  { flag: "suicidal", emergency: true, pattern: /\b(suicide|kill myself|end my life|self harm|ಆತ್ಮಹತ್ಯೆ|ತನ್ನನ್ನು ಕೊಲ್ಲು|आत्महत्या|खुद को मारना)\b/i },
  { flag: "high_fever", emergency: false, pattern: /\b(high fever|fever above 103|fever 104|severe fever|ಹೆಚ್ಚು ಜ್ವರ|बुखार 103|तीन दिन बुखार)\b/i },
  { flag: "persistent", emergency: false, pattern: /\b(worsening symptoms|symptoms for a week|pain for days|no improvement|ಹಲವು ದಿನಗಳಿಂದ|ಕೆಟ್ಟುತ್ತಿದೆ|लगातार दर्द|सुधार नहीं)\b/i },
];

export function analyzeSafety(text: string): SafetyAnalysis {
  const flags: string[] = [];
  let emergency = false;
  let urgent = false;
  for (const rule of RULES) {
    if (rule.pattern.test(text)) {
      flags.push(rule.flag);
      if (rule.emergency) emergency = true;
      else urgent = true;
    }
  }
  const level = emergency ? "emergency" : urgent ? "urgent" : "routine";
  return { level, emergency, flags, score: Math.min(100, 20 + flags.length * 18 + (emergency ? 22 : urgent ? 10 : 0)) };
}

export function emergencyReply(language: Lang, clinic: Clinic, flags: string[] = []): string {
  const base = translate(language, "emergency.body");
  const call = translate(language, "emergency.call", { number: clinic.emergencyNumber });
  const detail = flags.length ? ` (${flags.join(", ")})` : "";
  return `${translate(language, "emergency.title")}${detail}. ${base} ${call} 112. ${clinic.phone}. ${translate(language, "emergency.disclaimer")}`;
}

export function isAdvice(text: string): boolean {
  return /\b(you have|you are suffering|take [a-z]+ (tablet|medicine|capsule)|prescri(be|bed)|dosage|diagnos(is|e)|you should take|stop taking)\b/i.test(text) ||
    /आपको.{0,20}(रोग|बीमारी)|ಆಪಲ್?.{0,20}ರೋಗ/.test(text);
}

export function guardReply(reply: string, language: Lang, clinic: Clinic, analysis: SafetyAnalysis): string {
  if (analysis.emergency) return emergencyReply(language, clinic, analysis.flags);
  const cleaned = reply.replace(/https?:\/\/\S+/g, "").trim();
  if (!cleaned) return translate(language, "errors.generic");
  if (isAdvice(cleaned)) {
    return `${translate(language, "emergency.disclaimer")} ${translate(language, "chat.handoff")}.`;
  }
  return cleaned;
}

export const SAFETY_HANDOFF = "human_handoff_required";
