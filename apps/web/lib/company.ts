/**
 * Company facts used on the website. Source: the atarashiev.in site (same entity), per the owner.
 * Do not add claims here that are not in that source or not true of the shipped apps.
 */
export const COMPANY = {
  // Same entity and contacts as atarashiev.in (Atarashi-EV-Web lib/company.ts), per the owner, 2026-12-09.
  legalName: 'Atarashi EV Private Limited',
  brand: 'Atarashi Group',
  groupSite: 'https://www.atarashiin.org',
  email: 'director@atarashiev.in',
  phone: '+91 94668 74681',
  phoneHref: 'tel:+919466874681',
  /** From the GST registration certificate (Form GST REG-06), as published on atarashiev.in. */
  gstin: '08AAZCA7538H1ZY',
  offices: [
    {
      name: 'Principal place of business',
      address:
        'Off No. TC-715, 7th Floor, R-Tech Capital High Street, Bhiwadi Industrial Area, Phool Bagh Chowk, Bhiwadi, District Khairthal Tijara, Rajasthan 301019',
    },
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
