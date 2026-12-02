/**
 * Operational settings read from the environment, with safe defaults.
 * Values that admins must change at runtime (fees, commission) belong in the database, not here.
 */

function positiveNumber(raw: string | undefined, fallback: number): number {
  const n = Number(raw);
  return Number.isFinite(n) && n > 0 ? n : fallback;
}

export interface ApiConfig {
  /** Target time for an admin to review a driver's Aadhaar submission. Shown to drivers; overdue items are flagged. */
  reviewSlaHours: number;
  /** Lifetime of signed URLs an admin uses to view Aadhaar images. */
  documentReadUrlTtlSeconds: number;
}

export function loadConfig(env: NodeJS.ProcessEnv = process.env): ApiConfig {
  return {
    reviewSlaHours: positiveNumber(env.DRIVER_REVIEW_SLA_HOURS, 2),
    documentReadUrlTtlSeconds: positiveNumber(env.DRIVER_DOCUMENT_URL_TTL_SECONDS, 300),
  };
}
