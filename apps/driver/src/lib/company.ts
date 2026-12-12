/**
 * Company contacts for Help & support. Copied from apps/web/lib/company.ts (same entity and contacts as
 * atarashiev.in). Keep in step with that file; do not add facts that are not there.
 */
export const COMPANY = {
  legalName: 'Atarashi EV Private Limited',
  email: 'director@atarashiev.in',
  phone: '+91 94668 74681',
  phoneHref: 'tel:+919466874681',
  whatsappHref: 'https://wa.me/919466874681',
} as const;

const SITE = 'https://logistics.atarashiev.in';

/** Public legal pages on the Atarashi Logistics website. There is no separate terms page yet. */
export const LEGAL = {
  privacy: `${SITE}/privacy-policy`,
  accountDeletion: `${SITE}/account-deletion`,
} as const;
