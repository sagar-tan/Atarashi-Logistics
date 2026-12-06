/**
 * Operational settings read from the environment, with safe defaults.
 * Values that admins must change at runtime (fees, commission) belong in the database, not here.
 */

function positiveNumber(raw: string | undefined, fallback: number): number {
  const n = Number(raw);
  return Number.isFinite(n) && n > 0 ? n : fallback;
}

export interface DeliveryOtpConfig {
  /** How long a delivery OTP stays valid after it is issued. */
  ttlSeconds: number;
  /** Wrong entries allowed per code before it locks and a resend is needed. */
  maxAttempts: number;
  /** Minimum gap between two codes for the same booking. */
  resendCooldownSeconds: number;
  /** Resends allowed after the first code. */
  maxResends: number;
}

export interface ApiConfig {
  /** Target time for an admin to review a driver's Aadhaar submission. Shown to drivers; overdue items are flagged. */
  reviewSlaHours: number;
  /** Lifetime of signed URLs an admin uses to view Aadhaar images. */
  documentReadUrlTtlSeconds: number;
  /** Jobs are offered only to online, verified drivers within this straight-line distance of the pickup. */
  jobRadiusKm: number;
  /** A driver's last reported location older than this is treated as unknown (no jobs offered). */
  driverLocationMaxAgeSeconds: number;
  /** Server-side Google Maps key for the Routes API route matrix (road distance / ETA on job cards). Optional. */
  googleMapsServerKey: string | null;
  deliveryOtp: DeliveryOtpConfig;
}

export function loadConfig(env: NodeJS.ProcessEnv = process.env): ApiConfig {
  return {
    reviewSlaHours: positiveNumber(env.DRIVER_REVIEW_SLA_HOURS, 2),
    documentReadUrlTtlSeconds: positiveNumber(env.DRIVER_DOCUMENT_URL_TTL_SECONDS, 300),
    jobRadiusKm: positiveNumber(env.JOB_RADIUS_KM, 5),
    driverLocationMaxAgeSeconds: positiveNumber(env.DRIVER_LOCATION_MAX_AGE_SECONDS, 120),
    googleMapsServerKey: env.GOOGLE_MAPS_SERVER_KEY || null,
    deliveryOtp: {
      ttlSeconds: positiveNumber(env.DELIVERY_OTP_TTL_SECONDS, 600),
      maxAttempts: positiveNumber(env.DELIVERY_OTP_MAX_ATTEMPTS, 5),
      resendCooldownSeconds: positiveNumber(env.DELIVERY_OTP_RESEND_COOLDOWN_SECONDS, 30),
      maxResends: positiveNumber(env.DELIVERY_OTP_MAX_RESENDS, 3),
    },
  };
}
