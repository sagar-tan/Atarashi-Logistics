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

