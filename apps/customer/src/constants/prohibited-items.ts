/**
 * Goods we do not carry. The customer confirms this list before every booking, and the API records the
 * confirmation (with PROHIBITED_ITEMS_POLICY_VERSION from @atarashi/domain) as a booking_events row.
 * Bump that version whenever this list changes. Draft list: needs sign-off from Atarashi operations.
 */

export const PROHIBITED_ITEMS: string[] = [
  'Explosives, fireworks, gas cylinders, petrol and other flammable goods',
  'Weapons, ammunition and replicas',
  'Drugs, narcotics and any goods that are illegal to carry',
  'Alcohol and tobacco products',
  'Cash, gold, jewellery and other valuables',
  'Live animals and plants',
  'Corrosive, toxic or radioactive material and loose lithium batteries',
];
