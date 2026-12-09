import type { Metadata } from 'next';
import Link from 'next/link';
import { InView } from '@/components/motion/InView';
import { Magnetic } from '@/components/motion/Magnetic';
import { Reveal } from '@/components/motion/Reveal';
import { CITIES } from '@/lib/company';

export const metadata: Metadata = {
  title: 'Drive with us',
  description: 'Deliver parcels with Atarashi on your 2 wheeler, 3 wheeler, car or pickup truck.',
};

const NEEDS = [
  'Aadhaar card (photos of both sides).',
  'A valid driving licence (photos of both sides).',
  'A 2 wheeler, 3 wheeler, car or pickup truck and its registration number.',
  'An Android phone with location turned on.',
];

const JOBS = [
  {
    title: 'Go online',
    text: 'While you are online, the app shares your location so it can show you jobs near you, even when it is in the background. Go offline and tracking stops.',
  },
  { title: 'Accept a job', text: 'You see the pickup distance, the route and the fare before you accept.' },
  { title: 'Collect with a code', text: 'The sender gives you the pickup OTP from their app to confirm the handover.' },
  { title: 'Deliver with a code', text: 'At the drop-off, the receiver reads out the delivery OTP to complete the job.' },
];

export default function DriveWithUsPage() {
  return (
    <>
      <section className="hero">
        <span className="hero-glow" aria-hidden />
        <div className="container">
          <span className="eyebrow">For drivers</span>
          <Reveal as="h1" immediate delay={0.1}>
            Deliver with Atarashi on your own vehicle.
          </Reveal>
          <Reveal as="p" by="lines" className="lead" immediate delay={0.35}>
            Go online in the Atarashi Driver app and see delivery jobs near you in {CITIES.join(' and ')}. Accept the ones
            you want and navigate to the pickup. Every job shows its fare before you accept.
          </Reveal>
          <p className="note">The Atarashi Driver app is being prepared for Google Play.</p>
        </div>
      </section>
      <section className="section bordered">
        <div className="container">
          <span className="eyebrow">Before you start</span>
          <Reveal as="h2">What you need</Reveal>
          <InView as="ul" className="checks">
            {NEEDS.map((n, i) => (
              <li className="rise" key={n} style={{ '--d': `${i * 90}ms` } as React.CSSProperties}>
                {n}
              </li>
            ))}
          </InView>
          <Reveal as="p" by="lines" className="lead">
            Atarashi reviews every application before you can take jobs. Your documents are stored privately and only our
            verification team can see them.
          </Reveal>
        </div>
      </section>
      <section className="section bordered">
        <div className="container">
          <span className="eyebrow">On the road</span>
          <Reveal as="h2">How jobs work</Reveal>
          <InView className="grid steps">
            {JOBS.map((j, i) => (
              <div className="card rise" key={j.title} style={{ '--d': `${i * 100}ms` } as React.CSSProperties}>
                <h3>{j.title}</h3>
                <p>{j.text}</p>
              </div>
            ))}
          </InView>
          <p style={{ marginTop: 32 }}>
            <Magnetic>
              <Link className="btn btn-primary" href="/contact">
                Ask us about joining
              </Link>
            </Magnetic>
          </p>
        </div>
      </section>
    </>
  );
}
