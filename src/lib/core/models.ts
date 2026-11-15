// Which model each agent role uses (swappable here). Verification is deterministic: no model.
export const AI_PROVIDER = "Lovable AI Gateway";
export const MODELS = ["openai/gpt-6-astra", "google/gemini-3.8-flash"] as const;
export type ModelId = (typeof MODELS)[number];

export type AgentRole = "core" | "network" | "system" | "security" | "research" | "data" | "memory" | "verification";

export const ROLE_INFO: Record<AgentRole, { name: string; does: string; models: readonly ModelId[] }> = {
  core: { name: "CORE / Tervező", does: "megérti a feladatot, tervet készít, kiosztja", models: ["google/gemini-3.8-flash", "openai/gpt-6-astra"] },
  network: { name: "Hálózati ügynök", does: "internet, router, wifi, DNS mérések értelmezése", models: ["openai/gpt-6-astra", "google/gemini-3.8-flash"] },
  system: { name: "Rendszer ügynök", does: "a gép, programok, beállítások kérdései", models: ["openai/gpt-6-astra", "google/gemini-3.8-flash"] },
  security: { name: "Biztonsági ügynök", does: "kockázatok, jogosultságok, gyanús jelek", models: ["openai/gpt-6-astra", "google/gemini-3.8-flash"] },
  research: { name: "Kutató ügynök", does: "általános kérdések, ötletek, magyarázatok", models: ["openai/gpt-6-astra", "google/gemini-3.8-flash"] },
  data: { name: "Adat ügynök", does: "napi összegzés, minták a mérésekben", models: ["google/gemini-3.8-flash", "openai/gpt-6-astra"] },
  memory: { name: "Memória ügynök", does: "mit érdemes megjegyezni, tudásszintek", models: [] },
  verification: { name: "Ellenőrző ügynök", does: "a tényeket mérésekkel veti össze (szabályalapú, nem AI)", models: [] },
};

export const SPECIALISTS = ["network", "system", "security", "research", "data"] as const;
export type Specialist = (typeof SPECIALISTS)[number];
