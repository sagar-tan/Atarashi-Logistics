/**
 * saved-addresses.ts
 * The signed-in customer's address book (public.saved_addresses).
 * Reads and writes go straight to Supabase: RLS limits every row to its owner.
 */

import type { Coordinates } from '@atarashi/domain';
import { supabase } from './supabase';

export type SavedAddressLabel = 'Home' | 'Shop' | 'Other';

export interface SavedAddress {
  id: string;
  label: SavedAddressLabel;
  address: string;
  latitude: number;
  longitude: number;
  unit: string | null;
  contact_name: string | null;
  contact_phone: string | null;
  created_at: string;
}

export interface NewSavedAddress {
  label: SavedAddressLabel;
  address: string;
  coordinates: Coordinates;
  unit?: string;
  contactName?: string;
  contactPhone?: string;
}

const COLUMNS = 'id, label, address, latitude, longitude, unit, contact_name, contact_phone, created_at';

/**
 * Normalises an Indian mobile number to +91XXXXXXXXXX.
 * Accepts spaces, dashes, brackets, a leading 0 or 91. Returns null when it is not a 10-digit mobile.
 */
export function normalizeIndianPhone(raw: string | null | undefined): string | null {
  if (!raw) return null;
  let digits = raw.replace(/\D/g, '');
  if (digits.length === 12 && digits.startsWith('91')) digits = digits.slice(2);
  if (digits.length === 11 && digits.startsWith('0')) digits = digits.slice(1);
  if (!/^[6-9]\d{9}$/.test(digits)) return null;
  return `+91${digits}`;
}

function cleanOptional(value: string | undefined, max: number): string | null {
  const v = value?.trim();
  return v ? v.slice(0, max) : null;
}

export async function listSavedAddresses(): Promise<SavedAddress[]> {
  const { data, error } = await supabase
    .from('saved_addresses')
    .select(COLUMNS)
    .order('created_at', { ascending: false });
  if (error) throw new Error(error.message);
  return (data ?? []) as SavedAddress[];
}

export async function createSavedAddress(input: NewSavedAddress): Promise<SavedAddress> {
  const phone = input.contactPhone ? normalizeIndianPhone(input.contactPhone) : null;
  if (input.contactPhone?.trim() && !phone) {
    throw new Error('Enter a valid 10-digit Indian mobile number for the contact.');
  }
  const { data, error } = await supabase
    .from('saved_addresses')
    .insert({
      label: input.label,
      address: input.address.trim(),
      latitude: input.coordinates.latitude,
      longitude: input.coordinates.longitude,
      unit: cleanOptional(input.unit, 120),
      contact_name: cleanOptional(input.contactName, 80),
      contact_phone: phone,
    })
    .select(COLUMNS)
    .single();
  if (error) throw new Error(error.message);
  return data as SavedAddress;
}

export async function deleteSavedAddress(id: string): Promise<void> {
  const { error } = await supabase.from('saved_addresses').delete().eq('id', id);
  if (error) throw new Error(error.message);
}
