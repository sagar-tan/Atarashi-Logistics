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

// ---------- Packers & Movers (house shifting) ----------
// Lifecycle: requested -> quoted -> confirmed -> crew_assigned -> in_progress -> completed, or cancelled.
// Prices are computed by the API from the move_pricing table. Clients never send a fare.

export const moveStatusSchema = z.enum([
  'requested',
  'quoted',
  'confirmed',
  'crew_assigned',
  'in_progress',
  'completed',
  'cancelled',
]);

export const moveAccessSchema = z.enum(['lift', 'no_lift', 'ground_floor']);
export const movePackingSchema = z.enum(['superior', 'none']);
/** 'wallet': booking amount from the wallet when accepting the quote. 'cash': whole bill in cash after the move. */
export const movePaymentMethodSchema = z.enum(['wallet', 'cash']);
/** Served city id (a row in move_cities), e.g. 'greater_noida'. */
export const moveCityIdSchema = z.string().regex(/^[a-z0-9_]{2,40}$/, 'Pick a city we serve');
export const moveItemCategorySchema = z.enum(['hall', 'bedroom', 'kitchen', 'others']);

/** Highest floor value accepted. 5 means "5th floor or above"; ops can adjust the quote for taller buildings. */
export const MOVE_MAX_FLOOR = 5;

/** One-hour pickup slots, by start hour in IST (8 = 8:00-9:00 AM ... 18 = 6:00-7:00 PM). */
export const MOVE_SLOT_START_HOURS = [8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18];

/** Items a customer can add. The API accepts only these ids. Weights are typical, for crew and truck planning. */
export const moveItemCatalog = [
  { id: 'h_sofa_1', name: 'Single seater sofa', category: 'hall', subtitle: 'Armchair / single lounge chair', weight_kg: 20 },
  { id: 'h_sofa_2', name: '2 seater sofa', category: 'hall', subtitle: 'Standard loveseat couch', weight_kg: 40 },
  { id: 'h_sofa_3', name: '3 seater sofa', category: 'hall', subtitle: 'Full-length living room sofa', weight_kg: 65, tag: 'Bulky' },
  { id: 'h_recliner', name: 'Recliner', category: 'hall', subtitle: 'Single plush motorized/manual recliner', weight_kg: 45 },
  { id: 'h_chairs', name: 'Chairs', category: 'hall', subtitle: 'Dining or accent chairs (per piece)', weight_kg: 7 },
  { id: 'h_center_table', name: 'Center Table', category: 'hall', subtitle: 'Coffee table with glass/wood surface', weight_kg: 18, fragile: true },
  { id: 'h_dining_table', name: 'Dining Table', category: 'hall', subtitle: '4 to 6 seater dining table', weight_kg: 50, needs_dismantling: true, tag: 'Dismantle' },
  { id: 'h_tv', name: 'TV/Monitor', category: 'hall', subtitle: 'Flat screen TV/Monitor (32 to 65 inch)', weight_kg: 16, fragile: true, tag: 'Fragile' },
  { id: 'h_cabinet', name: 'Cabinet', category: 'hall', subtitle: 'Bookshelf / TV display cabinet', weight_kg: 40 },
  { id: 'h_mandir', name: 'Mandir', category: 'hall', subtitle: 'Pooja wooden or marble mandir', weight_kg: 22, fragile: true, tag: 'Sacred & Fragile' },
  { id: 'b_king_bed', name: 'King Bed', category: 'bedroom', subtitle: 'King size bed frame & headboard', weight_kg: 80, needs_dismantling: true, tag: 'Dismantle' },
  { id: 'b_queen_bed', name: 'Queen Bed', category: 'bedroom', subtitle: 'Queen size bed frame & storage box', weight_kg: 65, needs_dismantling: true, tag: 'Dismantle' },
  { id: 'b_mattress', name: 'Mattress', category: 'bedroom', subtitle: 'Single or double comfort mattress', weight_kg: 25 },
  { id: 'b_wardrobe', name: 'Wardrobe', category: 'bedroom', subtitle: '2 or 3 door wooden/steel almirah', weight_kg: 85, needs_dismantling: true, tag: 'Heavy' },
  { id: 'b_ac', name: 'AC', category: 'bedroom', subtitle: 'Indoor split / window AC unit', weight_kg: 40, fragile: true },
  { id: 'b_dressing_table', name: 'Dressing Table', category: 'bedroom', subtitle: 'Vanity mirror unit with storage', weight_kg: 35, fragile: true, tag: 'Fragile' },
  { id: 'k_refrigerator', name: 'Refrigerator', category: 'kitchen', subtitle: 'Single or double door fridge', weight_kg: 60, fragile: true, tag: 'Heavy Appliance' },
  { id: 'k_washing_machine', name: 'Washing Machine', category: 'kitchen', subtitle: 'Top or front load washer', weight_kg: 55, tag: 'Heavy Appliance' },
  { id: 'k_microwave', name: 'Microwave', category: 'kitchen', subtitle: 'Countertop microwave / OTG oven', weight_kg: 15, fragile: true },
  { id: 'k_gas_stove', name: 'Gas Stove', category: 'kitchen', subtitle: '2, 3 or 4 burner cooktop', weight_kg: 9, fragile: true },
  { id: 'k_kitchen_boxes', name: 'Kitchen Box Cartons', category: 'kitchen', subtitle: 'Packed crockery, utensils & jars', weight_kg: 14 },
  { id: 'o_study_table', name: 'Study Table / Desk', category: 'others', subtitle: 'Computer desk or study table', weight_kg: 24 },
  { id: 'o_office_chair', name: 'Office Chair', category: 'others', subtitle: 'Ergonomic swivel work chair', weight_kg: 15 },
  { id: 'o_shoe_rack', name: 'Shoe Rack', category: 'others', subtitle: 'Wooden / metal shoe cabinet', weight_kg: 14 },
  { id: 'o_storage_box', name: 'Storage Box / Carton', category: 'others', subtitle: 'General shifting corrugated box', weight_kg: 15 },
  { id: 'o_luggage', name: 'Luggage / Suitcase', category: 'others', subtitle: 'Large luggage bag or trunk', weight_kg: 18 },
  { id: 'o_bicycle', name: 'Bicycle', category: 'others', subtitle: 'Adult or kids bicycle', weight_kg: 14 },
  { id: 'o_water_purifier', name: 'Water Purifier (RO)', category: 'others', subtitle: 'Wall mounted RO drinking unit', weight_kg: 10, fragile: true },
  { id: 'o_clothes_stand', name: 'Clothes Drying Stand', category: 'others', subtitle: 'Foldable steel cloth drying rack', weight_kg: 6 },
];

const moveItemIds = moveItemCatalog.map((i) => i.id);

export const moveLocationSchema = z
  .object({
    address: z.string().trim().min(10, 'Enter the full address with flat or house number').max(300),
    floor: z.number().int().min(0).max(MOVE_MAX_FLOOR),
    access: moveAccessSchema,
  })
  .refine((l) => l.access !== 'ground_floor' || l.floor === 0, {
    message: 'Ground floor access must use floor 0',
    path: ['floor'],
  });

export const moveItemSchema = z.object({
  item_id: z.enum(moveItemIds),
  quantity: z.number().int().min(1).max(50),
});

const moveEstimateShape = {
  city_id: moveCityIdSchema,
  pickup: moveLocationSchema,
  drop: moveLocationSchema,
  items: z
    .array(moveItemSchema)
    .min(1, 'Add at least one item')
    .max(moveItemIds.length)
    .refine((items) => new Set(items.map((i) => i.item_id)).size === items.length, {
      message: 'Each item may appear only once; use quantity instead',
    }),
  move_date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Use a YYYY-MM-DD date'),
  packing: movePackingSchema,
  unpacking: z.boolean(),
  carpentry: z.boolean(),
};

export const moveEstimateRequestSchema = z.object(moveEstimateShape);

export const createMoveSchema = z.object({
  ...moveEstimateShape,
  slot_start_hour: z
    .number()
    .int()
    .refine((h) => MOVE_SLOT_START_HOURS.includes(h), 'Pick one of the listed slots'),
  payment_method: movePaymentMethodSchema,
  notes: z.string().trim().max(500).optional(),
  /** Client-generated id so a retried submit cannot create a second move. */
  client_request_id: z.string().trim().min(8).max(64).optional(),
});

export const moveCustomerCancelSchema = z.object({
  reason: z.string().trim().max(300).optional(),
});

// Admin (ops) actions
export const moveQuoteSchema = z.object({
  quote_paise: z.number().int().min(100).max(10_000_000),
  /** Omit to use the standard rule (a share of the quote within min/max). 0 waives it. */
  booking_amount_paise: z.number().int().min(0).optional(),
  note: z.string().trim().max(500).optional(),
});

export const moveCrewSchema = z.object({
  crew_name: z.string().trim().min(2, 'Enter the crew lead or team name').max(100),
  crew_phone: z
    .string()
    .transform((v) => v.replace(/[\s-]/g, ''))
    .pipe(z.string().regex(/^(\+91)?[6-9]\d{9}$/, 'Enter a valid Indian mobile number'))
    .optional(),
  crew_size: z.number().int().min(1).max(30).optional(),
  vehicle_number: z.string().trim().max(20).optional(),
});

export const moveAdminStatusSchema = z.object({
  status: z.enum(['confirmed', 'in_progress', 'completed']),
  note: z.string().trim().max(500).optional(),
});

export const moveAdminCancelSchema = z.object({
  reason: z.string().trim().min(5, 'Give the customer a reason of at least 5 characters').max(300),
});

