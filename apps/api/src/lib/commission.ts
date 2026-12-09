/**
 * Platform commission. The rate lives in public.vehicle_pricing.driver_commission_basis_points (the
 * platform's cut; 2000 = 20%) and is editable there, never hard-coded in production paths.
 *
 * Rounding: commission = round(fare × bps / 10000), half up, in integer paise. The driver keeps the rest,
 * so commission + driver earning always equals the fare exactly.
 */
import type { SupabaseClient } from '@supabase/supabase-js';
import type { VehicleType } from '@atarashi/domain';

export function commissionPaise(farePaise: number, bps: number): number {
  if (!Number.isInteger(farePaise) || farePaise < 0) throw new Error(`Invalid fare: ${farePaise}`);
  if (!Number.isInteger(bps) || bps < 0 || bps > 10_000) throw new Error(`Invalid commission rate: ${bps}`);
  // Integer maths: fare × bps stays far below 2^53 for any real fare.
  return Math.floor((farePaise * bps + 5_000) / 10_000);
}

export function driverEarningPaise(farePaise: number, commission: number): number {
  return farePaise - commission;
}

/**
 * What the driver's payout balance moves by when a trip completes. Positive: Atarashi owes the driver.
 * Online/wallet: Atarashi holds the fare and owes the driver fare − commission.
 * Cash: the driver holds the fare and owes Atarashi the commission.
 */
export function balanceEffectPaise(paymentMethod: 'cash' | 'online' | 'wallet', farePaise: number, commission: number): number {
  return paymentMethod === 'cash' ? -commission : farePaise - commission;
}

export interface CommissionRates {
  /** Basis points for this vehicle type. Throws if no rate is configured. */
  basisPoints(vehicleType: VehicleType): Promise<number>;
}

/** Production: reads vehicle_pricing. A missing row is an error, never a silent default. */
export class SupabaseCommissionRates implements CommissionRates {
  constructor(private readonly db: SupabaseClient) {}

  async basisPoints(vehicleType: VehicleType): Promise<number> {
    const { data, error } = await this.db
      .from('vehicle_pricing')
      .select('driver_commission_basis_points')
      .eq('vehicle_type', vehicleType)
      .maybeSingle();
    if (error) throw new Error(`vehicle_pricing read failed: ${error.message}`);
    const bps = (data as { driver_commission_basis_points: number } | null)?.driver_commission_basis_points;
    if (bps == null) throw new Error(`No commission rate configured for ${vehicleType} in vehicle_pricing`);
    return bps;
  }
}

/** Tests and local runs without Supabase (production refuses to start without it). */
export class MemoryCommissionRates implements CommissionRates {
  constructor(private readonly rates: Partial<Record<VehicleType, number>>) {}

  async basisPoints(vehicleType: VehicleType): Promise<number> {
    const bps = this.rates[vehicleType];
    if (bps == null) throw new Error(`No commission rate configured for ${vehicleType}`);
    return bps;
  }
}

/** Local-run default, equal to the rows seeded in vehicle_pricing (20% for every vehicle). */
export const LOCAL_COMMISSION_BPS: Record<VehicleType, number> = { bike: 2000, auto: 2000, car: 2000, pickup: 2000 };
