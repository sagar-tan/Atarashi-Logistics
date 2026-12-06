-- Booking details the customer gives at booking time: floor/unit per stop, a note to the driver,
-- and what is being sent (goods type, value band, weight band, handling flags).
-- Agreed with the Phase 0 booking shape: the API keeps createBookingSchema field names and the store maps
--   pickup.unit -> pickup_unit, dropoff.unit -> dropoff_unit, driver_notes -> driver_notes,
--   item.goods_type / value_band / weight_band / upright / fragile -> the columns below.
-- weight_kg and parcel_size stay; the API derives them from weight_band (domain WEIGHT_BAND_KG).
-- The prohibited-items confirmation is not a column: the API writes a booking_events row
-- (event_type 'prohibited_items_accepted', details.policy_version) when it creates the booking.
-- All columns are additive with defaults, so existing rows and the current API keep working.

alter table public.bookings
  add column pickup_unit text check (char_length(pickup_unit) <= 120),
  add column dropoff_unit text check (char_length(dropoff_unit) <= 120),
  add column driver_notes text check (char_length(driver_notes) <= 500),
  add column goods_type text not null default 'other'
    check (goods_type in ('documents', 'food', 'clothing', 'electronics', 'household', 'medicines', 'auto_parts', 'other')),
  add column goods_value_band text not null default 'lt_1k'
    check (goods_value_band in ('lt_1k', '1k_5k', '5k_20k', '20k_50k', 'gt_50k')),
  add column weight_band text not null default 'lt_1kg'
    check (weight_band in ('lt_1kg', '1_5kg', '5_10kg', '10_20kg', '20_50kg', '50_100kg', 'gt_100kg')),
  add column handle_upright boolean not null default false,
  add column handle_fragile boolean not null default false;

-- Reads are covered by the existing bookings_select_customer_or_driver policy and select grant.
-- No client write grant is added: bookings are created only by the API with the service key.
