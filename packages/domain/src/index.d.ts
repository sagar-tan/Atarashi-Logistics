import { z } from 'zod';

export declare const vehicleTypeSchema: z.ZodType<'bike' | 'auto' | 'car' | 'pickup'>;
export type VehicleType = z.infer<typeof vehicleTypeSchema>;

export declare const bookingStatusSchema: z.ZodType<'pending' | 'assigned' | 'picked_up' | 'in_transit' | 'completed' | 'cancelled' | 'timed_out'>;
export type BookingStatus = z.infer<typeof bookingStatusSchema>;

export declare const parcelSizeSchema: z.ZodType<'small' | 'medium' | 'large'>;
export type ParcelSize = z.infer<typeof parcelSizeSchema>;

export interface Coordinates {
  latitude: number;
  longitude: number;
}
export declare const coordinatesSchema: z.ZodType<Coordinates>;

export interface HealthResponse {
  status: 'ok';
  service: 'atarashi-api';
}
export declare const healthResponseSchema: z.ZodType<HealthResponse>;


export type BookingHistoryTab = 'ongoing' | 'completed' | 'cancelled';
export declare const bookingHistoryTabSchema: z.ZodType<BookingHistoryTab>;
export declare const BOOKING_STATUSES_BY_TAB: Record<BookingHistoryTab, BookingStatus[]>;

export interface BookingHistoryQuery {
  tab: BookingHistoryTab;
  limit: number;
  before?: string;
}
export declare const bookingHistoryQuerySchema: z.ZodType<BookingHistoryQuery>;

export type GoodsType =
  | 'documents' | 'food' | 'clothing' | 'electronics' | 'household' | 'medicines' | 'auto_parts' | 'other';
export declare const goodsTypeSchema: z.ZodType<GoodsType>;
export type GoodsValueBand = 'lt_1k' | '1k_5k' | '5k_20k' | '20k_50k' | 'gt_50k';
export declare const goodsValueBandSchema: z.ZodType<GoodsValueBand>;
export type WeightBand = 'lt_1kg' | '1_5kg' | '5_10kg' | '10_20kg' | '20_50kg' | '50_100kg' | 'gt_100kg';
export declare const weightBandSchema: z.ZodType<WeightBand>;

export interface ItemDetails {
  goods_type: GoodsType;
  value_band: GoodsValueBand;
  weight_band: WeightBand;
  upright: boolean;
  fragile: boolean;
}
export declare const itemDetailsSchema: z.ZodType<ItemDetails>;
export declare const WEIGHT_BAND_KG: Record<WeightBand, number>;
export declare function parcelSizeForWeightBand(band: WeightBand): ParcelSize;

export declare const DRIVER_NOTES_MAX: 500;
export declare const driverNotesSchema: z.ZodType<string>;

export declare const PROHIBITED_ITEMS_POLICY_VERSION: string;

export interface CreateBookingInput {
  pickup: {
    coordinates: Coordinates;
    address: string;
    unit?: string;
  };
  dropoff: {
    coordinates: Coordinates;
    address: string;
    unit?: string;
  };
  vehicle_type: VehicleType;
  parcel_size: ParcelSize;
  sender_name: string;
  sender_phone: string;
  recipient_name: string;
  recipient_phone: string;
  payment_method: 'cash' | 'online' | 'wallet';
  driver_notes?: string;
  item?: ItemDetails;
  prohibited_items_accepted: true;
  prohibited_items_policy_version: string;
}
export declare const createBookingSchema: z.ZodType<CreateBookingInput>;

export interface PricingQuoteRequest {
  pickup: Coordinates;
  dropoff: Coordinates;
  vehicle_type: VehicleType;
}
export declare const pricingQuoteRequestSchema: z.ZodType<PricingQuoteRequest>;

export interface PricingQuoteResponse {
  distance_km: number;
  duration_mins: number;
  fare_paise: number;
  vehicle_type: VehicleType;
}
export declare const pricingQuoteResponseSchema: z.ZodType<PricingQuoteResponse>;

export interface DriverStatusInput {
  is_online: boolean;
  location: Coordinates;
  heading?: number;
}
export declare const driverStatusSchema: z.ZodType<DriverStatusInput>;

export interface TransitionBookingInput {
  status: 'picked_up' | 'in_transit' | 'completed' | 'cancelled';
  code?: string;
}
export declare const transitionBookingSchema: z.ZodType<TransitionBookingInput>;

export type AccountType = 'personal' | 'business';
export declare const accountTypeSchema: z.ZodType<AccountType>;

export interface UserOnboardingInput {
  full_name: string;
  email?: string;
  phone?: string;
  account_type: AccountType;
  company_name?: string;
  gstin?: string;
  city: string;
  default_address: string;
  default_pincode?: string;
  preferred_vehicle?: VehicleType;
}
export declare const userOnboardingSchema: z.ZodType<UserOnboardingInput>;

export interface OnboardingStatusResponse {
  user_id: string;
  is_new_user: boolean;
  onboarding_completed: boolean;
  step_count: number;
  steps_required: string[];
  profile: {
    id: string;
    full_name: string | null;
    email?: string | null;
    phone?: string | null;
    account_type: AccountType;
    company_name?: string | null;
    gstin?: string | null;
    city?: string | null;
    default_address?: string | null;
    default_pincode?: string | null;
    preferred_vehicle?: VehicleType;
  };
}
export declare const onboardingStatusResponseSchema: z.ZodType<OnboardingStatusResponse>;

// ---------- Driver verification (manual Aadhaar + driving licence review) ----------

export type DriverVerificationStatus = 'not_submitted' | 'pending_review' | 'approved' | 'rejected';
export declare const driverVerificationStatusSchema: z.ZodType<DriverVerificationStatus>;

export type DriverDocumentKind = 'aadhaar_front' | 'aadhaar_back' | 'licence_front' | 'licence_back';
export declare const driverDocumentKindSchema: z.ZodType<DriverDocumentKind>;

/** Normalises to upper case without spaces or dashes, e.g. "KA01AB1234". */
export declare const vehicleRegistrationSchema: z.ZodType<string, string>;

/** Normalises to upper case without spaces, dashes or slashes, e.g. "HR0619850034761". */
export declare const drivingLicenceNumberSchema: z.ZodType<string, string>;

/** YYYY-MM-DD calendar date. */
export declare const isoDateSchema: z.ZodType<string, string>;

export interface DriverVerificationSubmitInput {
  full_name: string;
  /** Validated for shape only; the API stores the last 4 digits. */
  aadhaar_number: string;
  aadhaar_front_path: string;
  aadhaar_back_path: string;
  driving_licence_number: string;
  /** YYYY-MM-DD */
  driving_licence_expiry: string;
  licence_front_path: string;
  licence_back_path: string;
  vehicle_type: VehicleType;
  vehicle_registration_number: string;
}
export declare const driverVerificationSubmitSchema: z.ZodType<DriverVerificationSubmitInput, DriverVerificationSubmitInput>;

export interface DriverVerificationRejectInput {
  reason: string;
}
export declare const driverVerificationRejectSchema: z.ZodType<DriverVerificationRejectInput>;

// ---------- Packers & Movers (house shifting) ----------

export type MoveStatus =
  | 'requested'
  | 'quoted'
  | 'confirmed'
  | 'crew_assigned'
  | 'in_progress'
  | 'completed'
  | 'cancelled';
export declare const moveStatusSchema: z.ZodType<MoveStatus>;

export type MoveAccess = 'lift' | 'no_lift' | 'ground_floor';
export declare const moveAccessSchema: z.ZodType<MoveAccess>;

export type MovePacking = 'superior' | 'none';
export declare const movePackingSchema: z.ZodType<MovePacking>;

/** 'wallet': booking amount from the wallet when accepting the quote. 'cash': whole bill in cash after the move. */
export type MovePaymentMethod = 'wallet' | 'cash';
export declare const movePaymentMethodSchema: z.ZodType<MovePaymentMethod>;

/** Served city id (a row in move_cities), e.g. 'greater_noida'. */
export declare const moveCityIdSchema: z.ZodType<string>;

export type MoveItemCategory = 'hall' | 'bedroom' | 'kitchen' | 'others';
export declare const moveItemCategorySchema: z.ZodType<MoveItemCategory>;

/** 5 means "5th floor or above". */
export declare const MOVE_MAX_FLOOR: 5;
/** One-hour pickup slots by start hour in IST. */
export declare const MOVE_SLOT_START_HOURS: readonly number[];

export interface MoveCatalogItem {
  id: string;
  name: string;
  category: MoveItemCategory;
  subtitle: string;
  weight_kg: number;
  tag?: string;
  fragile?: boolean;
  needs_dismantling?: boolean;
}
export declare const moveItemCatalog: readonly MoveCatalogItem[];

export interface MoveLocationInput {
  address: string;
  /** 0 = ground floor, 5 = 5th floor or above. */
  floor: number;
  access: MoveAccess;
}
export declare const moveLocationSchema: z.ZodType<MoveLocationInput>;

export interface MoveItemInput {
  item_id: string;
  quantity: number;
}
export declare const moveItemSchema: z.ZodType<MoveItemInput>;

export interface MoveEstimateInput {
  city_id: string;
  pickup: MoveLocationInput;
  drop: MoveLocationInput;
  items: MoveItemInput[];
  /** YYYY-MM-DD, interpreted in IST. */
  move_date: string;
  packing: MovePacking;
  unpacking: boolean;
  carpentry: boolean;
}
export declare const moveEstimateRequestSchema: z.ZodType<MoveEstimateInput>;

export interface CreateMoveInput extends MoveEstimateInput {
  slot_start_hour: number;
  payment_method: MovePaymentMethod;
  notes?: string;
  client_request_id?: string;
}
export declare const createMoveSchema: z.ZodType<CreateMoveInput>;

export interface MoveCustomerCancelInput {
  reason?: string;
}
export declare const moveCustomerCancelSchema: z.ZodType<MoveCustomerCancelInput>;

export interface MoveQuoteInput {
  quote_paise: number;
  /** Omit for the standard rule; 0 waives the booking amount. */
  booking_amount_paise?: number;
  note?: string;
}
export declare const moveQuoteSchema: z.ZodType<MoveQuoteInput>;

export interface MoveCrewInput {
  crew_name: string;
  crew_phone?: string;
  crew_size?: number;
  vehicle_number?: string;
}
export declare const moveCrewSchema: z.ZodType<MoveCrewInput, MoveCrewInput>;

export interface MoveAdminStatusInput {
  status: 'confirmed' | 'in_progress' | 'completed';
  note?: string;
}
export declare const moveAdminStatusSchema: z.ZodType<MoveAdminStatusInput>;

export interface MoveAdminCancelInput {
  reason: string;
}
export declare const moveAdminCancelSchema: z.ZodType<MoveAdminCancelInput>;

/** One priced line of a move estimate. */
export interface MoveEstimateLine {
  code: 'base' | 'extra_items' | 'stairs' | 'packing' | 'unpacking' | 'carpentry';
  label: string;
  amount_paise: number;
}

export interface MoveEstimate {
  city_id: string;
  move_date: string;
  item_count: number;
  total_weight_kg: number;
  lines: MoveEstimateLine[];
  total_paise: number;
  /** Booking amount the customer would pay on accepting a quote of this size. */
  booking_amount_paise: number;
}

export interface MoveDateOption {
  date: string;
  base_fare_paise: number;
  /** Slot start hours (IST) still bookable on this date. */
  slot_start_hours: number[];
}

/** A city Packers & Movers serves, as listed to customers. */
export interface MoveCity {
  id: string;
  name: string;
  state: string;
  cash_on_delivery_enabled: boolean;
}

/** Booking options for one city. `city` is null (and `dates` empty) when no city is open. */
export interface MoveOptions {
  cities: MoveCity[];
  city: MoveCity | null;
  dates: MoveDateOption[];
  addons: { packing_superior_paise: number; unpacking_paise: number; carpentry_paise: number };
  included_items: number;
  extra_item_paise: number;
  stair_per_floor_paise: number;
  booking_amount_bps: number;
  booking_amount_min_paise: number;
  booking_amount_max_paise: number;
  free_cancel_hours: number;
}

