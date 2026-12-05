// TERRIER CORE settings shared by the API routes and the tests.

/** sha256 of enrollment keys baked into packaged desktop builds (the key itself never lives in the repo). */
export const ENROLL_KEY_HASHES: readonly string[] = [
  "e14f1b5f962cd4898615120bdc306fd5c37518a9109b0c5e4092cee8354e6fad", // early v0.2.0 test
  "519504c84956bb09c452efc19857f39b452f75e91a6976d4cece2e5eb1955816", // v0.2.0 build
  "d9cf68e0f28eab771a8dcf52989b7b4dd95ed0ec380b5b6e733cf9828761ab2b", // v0.2.1 build
];

export const LATEST_DESKTOP = {
  version: "0.3.0",
  downloadUrl: "https://project--077a6b3e-a63b-4db5-a853-62b7c15812ff.lovable.app/",
} as const;

/** Spending guards: local logic first, AI only where it adds value. */
export const LIMITS = {
  agentDailyAiCalls: 60,
  agentDailyAutonomousTasks: 12,
  globalDailyAiCalls: 600,
  registrationsPerDay: 40,
  instinctCooldownMin: 60,
  maxNotebookChars: 4000,
  leaseSeconds: 180,
} as const;
