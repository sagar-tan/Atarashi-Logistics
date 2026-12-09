import Link from 'next/link';
import { RouteStory } from '@/components/home/RouteStory';
import { VehicleIcon } from '@/components/home/VehicleIcon';
import { InView } from '@/components/motion/InView';
import { Magnetic } from '@/components/motion/Magnetic';
import { Reveal } from '@/components/motion/Reveal';
import { RollingNumber } from '@/components/motion/RollingNumber';
import { CITIES, VEHICLES } from '@/lib/company';

const TRUST = [
  'Every driver submits Aadhaar, driving licence and vehicle registration, reviewed by Atarashi before their first job.',
  'Pickup and delivery are confirmed with one-time codes that only you can see.',
  'Live driver location in the app from pickup to delivery.',
  'Cancel free of charge until the parcel is picked up.',
  'Pay the driver in cash, pay online in the app, or use your Atarashi wallet.',
];

export default function HomePage() {
  return (
    <>
      <RouteStory cities={CITIES.join(' and ')} />

      <section className="section section-vehicles">
        <div className="container">
          <div className="section-head">
            <span className="eyebrow">Four vehicle classes</span>
            <Reveal as="h2">Pick the vehicle that fits</Reveal>
            <Reveal as="p" by="lines" className="lead">
              The app shows the exact fare for every vehicle on your route before you confirm.
            </Reveal>
          </div>
          <InView className="vehicle-grid">
            {VEHICLES.map((v, i) => (
              <article className="vehicle-card rise" key={v.name} style={{ '--d': `${i * 90}ms` } as React.CSSProperties}>
                <VehicleIcon index={i} />
                <h3>{v.name}</h3>
                <p className="vehicle-load">
                  <span>Up to</span>
                  <RollingNumber value={v.load.replace(/[^\d]/g, '')} className="load-num" />
                  <span>kg</span>
                </p>
                <p>{v.use}</p>
              </article>
            ))}
          </InView>
        </div>
      </section>

      <section className="section section-trust">
        <div className="container trust-layout">
          <div className="section-head sticky-head">
            <span className="eyebrow">Safety</span>
            <Reveal as="h2">Built to be trusted</Reveal>
            <InView className="otp-visual rise" aria-hidden>
              <small>Delivery OTP</small>
              <span className="otp-boxes big">
                <i />
                <i />
                <i />
                <i />
              </span>
              <span className="otp-note">Only the receiver sees it</span>
            </InView>
          </div>
          <InView as="ol" className="trust-list">
            <span className="thread draw-y" aria-hidden />
            {TRUST.map((t, i) => (
              <li className="rise" key={t} style={{ '--d': `${120 + i * 110}ms` } as React.CSSProperties}>
                <span className="trust-node" aria-hidden />
                {t}
              </li>
            ))}
          </InView>
        </div>
      </section>

      <section className="section section-band">
        <div className="container">
          <InView className="band band-drive">
            <div className="band-copy">
              <Reveal as="h2">Have a vehicle? Drive with Atarashi.</Reveal>
              <p className="rise">Get delivery jobs near you on a 2 wheeler, 3 wheeler, car or pickup truck.</p>
              <Magnetic>
                <Link className="btn btn-primary" href="/drive-with-us">
                  How to join
                </Link>
              </Magnetic>
            </div>
            <svg className="band-route" viewBox="0 0 400 200" aria-hidden>
              <path className="band-path" d="M10 170 C 90 170, 90 60, 180 60 S 300 150, 390 30" />
              <circle cx="10" cy="170" r="7" fill="#f4a340" />
              <circle cx="390" cy="30" r="7" fill="#d9432b" />
            </svg>
          </InView>
        </div>
      </section>
    </>
  );
}
