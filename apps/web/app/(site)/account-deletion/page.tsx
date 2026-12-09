import type { Metadata } from 'next';
import Link from 'next/link';
import { COMPANY } from '@/lib/company';

export const metadata: Metadata = { title: 'Delete your account' };

export default function AccountDeletionPage() {
  const mail = `mailto:${COMPANY.email}?subject=${encodeURIComponent('Delete my Atarashi account')}`;
  return (
    <div className="container prose">
      <h1>Delete your Atarashi account</h1>
      <p className="meta">
        Atarashi customer app (com.atarashi.customer) and Atarashi Driver app (com.atarashi.driver), operated by{' '}
        {COMPANY.legalName}. Last updated 7 December 2026.
      </p>

      <h2>How to ask</h2>
      <p>
        Email <a href={mail}>{COMPANY.email}</a> with the subject &quot;Delete my Atarashi account&quot; and include the mobile
        number you sign in with. We may send a one-time code to that number to confirm it is you. We complete deletion within
        30 days and reply when it is done.
      </p>

      <h2>What we delete</h2>
      <ul>
        <li>Your profile: name, email, mobile number, saved addresses and PIN code, business name and GSTIN.</li>
        <li>For drivers: your Aadhaar and driving licence photos and verification details.</li>
        <li>Your sign-in account and sessions.</li>
      </ul>

      <h2>What we keep, and for how long</h2>
      <ul>
        <li>Booking, invoice, wallet and payment records, kept for up to 8 years where Indian tax and accounting law requires it, then deleted.</li>
        <li>Any wallet balance must be used or settled before deletion. Contact us if you have a balance.</li>
      </ul>

      <p>
        See also the <Link href="/privacy-policy">privacy policy</Link>.
      </p>
    </div>
  );
}
