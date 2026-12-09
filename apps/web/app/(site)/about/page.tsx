import type { Metadata } from 'next';
import Link from 'next/link';
import { InView } from '@/components/motion/InView';
import { Magnetic } from '@/components/motion/Magnetic';
import { Reveal } from '@/components/motion/Reveal';
import { CITIES, COMPANY, VEHICLES } from '@/lib/company';
import { getPublishedTeam, initials } from '@/lib/team';

// Team edits in /admin/team revalidate this page on save; this is the fallback refresh.
export const revalidate = 300;

export const metadata: Metadata = {
  title: 'About',
  description: `Atarashi Logistics is an app-based parcel delivery service operated by ${COMPANY.legalName}, part of the Atarashi Group.`,
};

// Sourced from atarashiev.in and atarashiin.org. Change only with a source.
const GROUP = [
  { name: 'Atarashi Group', body: 'The parent group, founded in 2018 in Bhiwadi, Rajasthan.', href: 'https://www.atarashiin.org' },
  { name: 'Atarashi EV', body: 'EV chargers in housing societies, run on the Atarashi EcoCharge app.', href: 'https://atarashiev.in' },
  { name: 'Atarashi Rental', body: 'Electric scooter rentals for delivery fleets and riders.', href: 'https://rental.atarashiin.org' },
  { name: 'Atarashi Food', body: "The group's food business.", href: 'https://atarashifood.in' },
];

const WHAT = [
  { title: 'Parcel delivery', text: `Book a ${VEHICLES.map((v) => v.name.toLowerCase()).join(', ')} in the Atarashi app.` },
  { title: 'Verified drivers', text: 'Every driver submits Aadhaar, driving licence and vehicle details, reviewed before their first job.' },
  { title: 'Fares up front', text: 'The app shows the fare before you book. Pay in cash, online or from your Atarashi wallet.' },
];

export default async function AboutPage() {
  const team = await getPublishedTeam();
  const office = COMPANY.offices[0];

  return (
    <>
      <section className="hero">
        <span className="hero-glow" aria-hidden />
        <div className="container">
          <span className="eyebrow">About us</span>
          <Reveal as="h1" immediate delay={0.1}>
            Parcel delivery, by the Atarashi Group.
          </Reveal>
          <Reveal as="p" by="lines" className="lead" immediate delay={0.35}>
            {`Atarashi Logistics is an app-based parcel delivery service in ${CITIES.join(' and ')}. It is operated by ${COMPANY.legalName}, part of the Atarashi Group.`}
          </Reveal>
        </div>
      </section>

      <section className="section bordered">
        <div className="container">
          <span className="eyebrow">What we do</span>
          <Reveal as="h2">One app, four vehicle sizes</Reveal>
          <InView className="grid">
            {WHAT.map((w, i) => (
              <div className="card rise" key={w.title} style={{ '--d': `${i * 100}ms` } as React.CSSProperties}>
                <h3>{w.title}</h3>
                <p>{w.text}</p>
              </div>
            ))}
          </InView>
        </div>
      </section>

      <section className="section bordered">
        <div className="container">
          <span className="eyebrow">Atarashi Group</span>
          <Reveal as="h2">One of the Atarashi companies</Reveal>
          <Reveal as="p" by="lines" className="lead">
            Mr. Amit Singh founded the Atarashi Group in 2018, with its first office in Bhiwadi, Rajasthan.
          </Reveal>
          <InView className="grid">
            {GROUP.map((g, i) => (
              <a className="card rise group-card" key={g.name} href={g.href} target="_blank" rel="noopener noreferrer" style={{ '--d': `${i * 90}ms` } as React.CSSProperties}>
                <h3>{g.name}</h3>
                <p>{g.body}</p>
                <span className="group-visit">Visit ↗</span>
              </a>
            ))}
          </InView>
        </div>
      </section>

      {(!team.ok || team.members.length > 0) && (
        <section className="section bordered" id="team">
          <div className="container">
            <span className="eyebrow">Team</span>
            <Reveal as="h2">The people behind it</Reveal>
            {team.ok ? (
              <InView className="grid team-grid">
                {team.members.map((m, i) => (
                  <div className="card rise team-card" key={m.id} style={{ '--d': `${i * 90}ms` } as React.CSSProperties}>
                    <span className="team-avatar" aria-hidden>
                      {initials(m.name)}
                    </span>
                    <h3>{m.name}</h3>
                    <p className="team-role">{m.role}</p>
                    {m.bio && <p>{m.bio}</p>}
                  </div>
                ))}
              </InView>
            ) : (
              <p className="note">The team list could not be loaded right now. Please try again in a few minutes.</p>
            )}
          </div>
        </section>
      )}

      <section className="section bordered">
        <div className="container">
          <span className="eyebrow">Company details</span>
          <Reveal as="h2">Who we are, on paper</Reveal>
          <dl className="facts">
            <div>
              <dt>Legal name</dt>
              <dd>{COMPANY.legalName}</dd>
            </div>
            <div>
              <dt>GSTIN</dt>
              <dd>{COMPANY.gstin}</dd>
            </div>
            <div>
              <dt>{office.name}</dt>
              <dd>{office.address}</dd>
            </div>
            <div>
              <dt>Contact</dt>
              <dd>
                <a href={COMPANY.phoneHref}>{COMPANY.phone}</a>
                <br />
                <a href={`mailto:${COMPANY.email}`}>{COMPANY.email}</a>
              </dd>
            </div>
          </dl>
          <p style={{ marginTop: 36 }}>
            <Magnetic>
              <Link className="btn btn-primary" href="/contact">
                Talk to us
              </Link>
            </Magnetic>
          </p>
        </div>
      </section>
    </>
  );
}
