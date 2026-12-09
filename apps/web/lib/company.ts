/**
 * Company facts used on the website. Source: the atarashi-business-context skill (Atarashi-Website repo).
 * Do not add claims here that are not in that source or not true of the shipped apps.
 */
export const COMPANY = {
  legalName: 'Atarashi Denka Bijon Power System India Pvt Ltd',
  brand: 'Atarashi Group',
  groupSite: 'https://www.atarashiin.org',
  email: 'info@atarashiin.org',
  phone: '01493-493168',
  phoneHref: 'tel:+911493493168',
  offices: [
    { name: 'Head office', address: 'TC-715, Capital High Street, Phool Bagh, Bhiwadi, Rajasthan 301019' },
    { name: 'Noida office', address: 'Office No. 504, Floor P5, NPX Tower, Sector-153, Noida, Uttar Pradesh 201305' },
  ],
} as const;

/** Where Atarashi Logistics operates today. */
export const CITIES = ['Greater Noida', 'Bhiwadi'] as const;

/** Vehicle classes offered in the customer app (apps/customer VEHICLES). */
export const VEHICLES = [
  { name: '2 Wheeler', load: 'Up to 20 kg', use: 'Documents and small parcels' },
  { name: '3 Wheeler', load: 'Up to 100 kg', use: 'Cartons and medium loads' },
  { name: 'Car', load: 'Up to 250 kg', use: 'Boxed and fragile goods' },
  { name: 'Pickup truck', load: 'Up to 750 kg', use: 'Bulky goods and furniture' },
] as const;
