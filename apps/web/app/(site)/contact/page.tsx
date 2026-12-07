import type { Metadata } from 'next';
import { COMPANY } from '@/lib/company';

export const metadata: Metadata = { title: 'Contact' };

export default function ContactPage() {
  return (
    <div className="container prose">
      <h1>Contact us</h1>
      <p>For bookings, house shifting, joining as a driver or anything else, write or call.</p>
      <div className="grid">
        <div className="card">
          <h3>Email</h3>
          <p>
            <a href={`mailto:${COMPANY.email}`}>{COMPANY.email}</a>
          </p>
        </div>
        <div className="card">
          <h3>Phone</h3>
          <p>
            <a href={COMPANY.phoneHref}>{COMPANY.phone}</a>
          </p>
        </div>
        {COMPANY.offices.map((o) => (
          <div className="card" key={o.name}>
            <h3>{o.name}</h3>
            <p>{o.address}</p>
          </div>
        ))}
      </div>
      <p className="meta" style={{ marginTop: 24 }}>
        Atarashi Logistics is operated by {COMPANY.legalName}, part of the <a href={COMPANY.groupSite}>{COMPANY.brand}</a>.
      </p>
    </div>
  );
}
