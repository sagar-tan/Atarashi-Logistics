import type { Metadata } from 'next';
import { InView } from '@/components/motion/InView';
import { Reveal } from '@/components/motion/Reveal';
import { COMPANY } from '@/lib/company';

export const metadata: Metadata = { title: 'Contact' };

export default function ContactPage() {
  return (
    <div className="container prose">
      <Reveal as="h1" immediate>
        Contact us
      </Reveal>
      <p>For bookings, joining as a driver or anything else, write or call.</p>
      <InView className="grid">
        <div className="card rise">
          <h3>Email</h3>
          <p>
            <a href={`mailto:${COMPANY.email}`}>{COMPANY.email}</a>
          </p>
        </div>
        <div className="card rise">
          <h3>Phone</h3>
          <p>
            <a href={COMPANY.phoneHref}>{COMPANY.phone}</a>
          </p>
        </div>
        {COMPANY.offices.map((o) => (
          <div className="card rise" key={o.name}>
            <h3>{o.name}</h3>
            <p>{o.address}</p>
          </div>
        ))}
      </InView>
      <p className="meta" style={{ marginTop: 24 }}>
        Atarashi Logistics is operated by {COMPANY.legalName}, part of the <a href={COMPANY.groupSite}>{COMPANY.brand}</a>.
      </p>
    </div>
  );
}
