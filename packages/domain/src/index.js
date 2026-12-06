import { z } from 'zod';

export const vehicleTypeSchema = z.enum(['bike', 'auto', 'car', 'pickup']);
export const bookingStatusSchema = z.enum(['pending', 'assigned', 'picked_up', 'in_transit', 'completed', 'cancelled', 'timed_out']);
export const parcelSizeSchema = z.enum(['small', 'medium', 'large']);
export const coordinatesSchema = z.object({
  latitude: z.number().min(-90).max(90),
  longitude: z.number().min(-180).max(180),
});
export const healthResponseSchema = z.object({
  status: z.literal('ok'),
  service: z.literal('atarashi-api'),
});

/** Order history tabs. ongoing = pending..in_transit; cancelled includes timed_out. */
export const bookingHistoryTabSchema = z.enum(['ongoing', 'completed', 'cancelled']);

export const BOOKING_STATUSES_BY_TAB = {
  ongoing: ['pending', 'assigned', 'picked_up', 'in_transit'],
  completed: ['completed'],
  cancelled: ['cancelled', 'timed_out'],
};

export const bookingHistoryQuerySchema = z.object({
  tab: bookingHistoryTabSchema.default('ongoing'),
  limit: z.coerce.number().int().min(1).max(50).default(20),
  /** created_at of the last booking on the previous page; returns older bookings. */
  before: z.string().datetime().optional(),
});

// ---------- Item details (what is being sent) ----------

export const goodsTypeSchema = z.enum([
  'documents', 'food', 'clothing', 'electronics', 'household', 'medicines', 'auto_parts', 'other',
]);
export const goodsValueBandSchema = z.enum(['lt_1k', '1k_5k', '5k_20k', '20k_50k', 'gt_50k']);
export const weightBandSchema = z.enum(['lt_1kg', '1_5kg', '5_10kg', '10_20kg', '20_50kg', '50_100kg', 'gt_100kg']);

export const itemDetailsSchema = z.object({
  goods_type: goodsTypeSchema,
  value_band: goodsValueBandSchema,
  weight_band: weightBandSchema,
  upright: z.boolean().default(false),
  fragile: z.boolean().default(false),
});

/** Weight in kg stored for a band: its upper bound (0.5 kg under 1 kg, 150 kg above 100 kg). */
export const WEIGHT_BAND_KG = {
  lt_1kg: 0.5, '1_5kg': 5, '5_10kg': 10, '10_20kg': 20, '20_50kg': 50, '50_100kg': 100, gt_100kg: 150,
};

/** Legacy parcel_size from a weight band: small up to 5 kg, medium up to 20 kg, large above. */
export function parcelSizeForWeightBand(band) {
  const kg = WEIGHT_BAND_KG[band];
  return kg <= 5 ? 'small' : kg <= 20 ? 'medium' : 'large';
}

/** Driver notes: one free-text note per booking. */
export const DRIVER_NOTES_MAX = 500;
export const driverNotesSchema = z.string().trim().max(DRIVER_NOTES_MAX);

/** Version of the prohibited-items list the customer confirmed. Bump when the list changes. */
export const PROHIBITED_ITEMS_POLICY_VERSION = '2026-12-05';

const unitSchema = z.string().trim().max(120).optional();

export const createBookingSchema = z.object({
  pickup: z.object({
    coordinates: coordinatesSchema,
    address: z.string().min(1),
    /** Floor / flat / building / landmark. */
    unit: unitSchema,
  }),
  dropoff: z.object({
    coordinates: coordinatesSchema,
    address: z.string().min(1),
    unit: unitSchema,
  }),
  vehicle_type: vehicleTypeSchema,
  parcel_size: parcelSizeSchema,
  sender_name: z.string().min(1),
  sender_phone: z.string().min(1),
  recipient_name: z.string().min(1),
  recipient_phone: z.string().min(1),
  payment_method: z.enum(['cash', 'online', 'wallet']),
  driver_notes: driverNotesSchema.optional(),
  item: itemDetailsSchema.optional(),
  /** The customer confirmed the parcel holds no prohibited items. Recorded as a booking_events row. */
  prohibited_items_accepted: z.literal(true),
  prohibited_items_policy_version: z.string().min(1).max(32).default(PROHIBITED_ITEMS_POLICY_VERSION),
});

export const pricingQuoteRequestSchema = z.object({
  pickup: coordinatesSchema,
  dropoff: coordinatesSchema,
  vehicle_type: vehicleTypeSchema,
});

export const pricingQuoteResponseSchema = z.object({
  distance_km: z.number().nonnegative(),
  duration_mins: z.number().nonnegative(),
  fare_paise: z.number().int().nonnegative(),
  vehicle_type: vehicleTypeSchema,
});

export const driverStatusSchema = z.object({
  is_online: z.boolean(),
  location: coordinatesSchema,
  heading: z.number().min(0).max(360).optional(),
});

export const transitionBookingSchema = z.object({
  status: z.enum(['picked_up', 'in_transit', 'completed', 'cancelled']),
  code: z.string().optional(),
});

export const accountTypeSchema = z.enum(['personal', 'business']);

export const userOnboardingSchema = z.object({
  full_name: z.string().min(2, 'Name must be at least 2 characters'),
  email: z.string().email('Invalid email address').optional().or(z.literal('')),
  phone: z.string().optional(),
  account_type: accountTypeSchema.default('personal'),
  company_name: z.string().optional(),
  gstin: z.string().optional(),
  city: z.string().min(2, 'City is required'),
  default_address: z.string().min(3, 'Address is required'),
  default_pincode: z.string().regex(/^\d{6}$/, 'Enter a valid 6-digit Indian pincode').optional().or(z.literal('')),
  preferred_vehicle: vehicleTypeSchema.default('bike'),
});

export const onboardingStatusResponseSchema = z.object({
  user_id: z.string(),
  is_new_user: z.boolean(),
  onboarding_completed: z.boolean(),
  step_count: z.number().int(),
  steps_required: z.array(z.string()),
  profile: z.object({
    id: z.string(),
    full_name: z.string().nullable(),
    email: z.string().nullable().optional(),
    phone: z.string().nullable().optional(),
    account_type: accountTypeSchema,
    company_name: z.string().nullable().optional(),
    gstin: z.string().nullable().optional(),
    city: z.string().nullable().optional(),
    default_address: z.string().nullable().optional(),
    default_pincode: z.string().nullable().optional(),
    preferred_vehicle: vehicleTypeSchema.optional(),
  }),
});

// ---------- Driver verification (manual Aadhaar + driving licence review) ----------

export const driverVerificationStatusSchema = z.enum(['not_submitted', 'pending_review', 'approved', 'rejected']);

export const driverDocumentKindSchema = z.enum(['aadhaar_front', 'aadhaar_back', 'licence_front', 'licence_back']);

/**
 * Indian driving licence number, e.g. HR-06 19850034761 or DL0420110149646. Spaces, dashes and slashes are
 * ignored. Older state formats vary, so this checks the state + RTO prefix and a plausible length; an admin
 * compares it with the photo.
 */
export const drivingLicenceNumberSchema = z
  .string()
  .transform((v) => v.toUpperCase().replace(/[\s/-]/g, ''))
  .pipe(z.string().regex(/^[A-Z]{2}\d{2}[A-Z0-9]{7,14}$/, 'Enter a valid driving licence number'));

/** Calendar date as printed on the licence, YYYY-MM-DD. Whether it has passed is checked by the API. */
export const isoDateSchema = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, 'Use the format YYYY-MM-DD')
  .refine((v) => !Number.isNaN(Date.parse(`${v}T00:00:00Z`)) && new Date(`${v}T00:00:00Z`).toISOString().startsWith(v), 'Enter a real date');

/** Indian vehicle registration, e.g. KA01AB1234, KA-01-AB-1234 or 22BH1234AA. Spaces and dashes are ignored. */
export const vehicleRegistrationSchema = z
  .string()
  .transform((v) => v.toUpperCase().replace(/[\s-]/g, ''))
  .pipe(
    z
      .string()
      .regex(/^([A-Z]{2}\d{1,2}[A-Z]{0,3}\d{4}|\d{2}BH\d{4}[A-Z]{1,2})$/, 'Enter a valid vehicle registration number')
  );

export const driverVerificationSubmitSchema = z.object({
  full_name: z.string().trim().min(2, 'Enter your full name as on Aadhaar'),
  // The full number is checked for shape only. The API keeps just the last 4 digits.
  aadhaar_number: z
    .string()
    .transform((v) => v.replace(/\s/g, ''))
    .pipe(z.string().regex(/^[2-9]\d{11}$/, 'Aadhaar must be 12 digits and cannot start with 0 or 1')),
  aadhaar_front_path: z.string().min(1),
  aadhaar_back_path: z.string().min(1),
  driving_licence_number: drivingLicenceNumberSchema,
  driving_licence_expiry: isoDateSchema,
  licence_front_path: z.string().min(1),
  licence_back_path: z.string().min(1),
  vehicle_type: vehicleTypeSchema,
  vehicle_registration_number: vehicleRegistrationSchema,
});

export const driverVerificationRejectSchema = z.object({
  reason: z.string().trim().min(5, 'Give the driver a reason of at least 5 characters'),
});

