import type { Clinic } from "./types";

function envKeyFor(clinic: Clinic): string {
  return `${clinic.slug.toUpperCase().replace(/[^A-Z0-9]+/g, "_")}_OPENAI_API_KEY`;
}

export function getAgentApiKeyForClinic(clinic: Clinic): string | undefined {
  const keys = [
    process.env[envKeyFor(clinic)],
    process.env.OPENAI_API_KEY,
    process.env.AI_API_KEY,
  ];
  return keys.find((value) => value && value.trim().length > 0 && !value.startsWith("sk-replace"));
}

export function agentInfo(clinic: Clinic): {
  model: string;
  configured: boolean;
  envKey: string;
  maxMessages: number;
} {
  return {
    model: clinic.aiSettings.model,
    configured: Boolean(getAgentApiKeyForClinic(clinic)),
    envKey: envKeyFor(clinic),
    maxMessages: clinic.aiSettings.maxMessages,
  };
}
