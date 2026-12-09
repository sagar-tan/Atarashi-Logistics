import type { Metadata } from 'next';
import Link from 'next/link';
import { CITIES } from '@/lib/company';

export const metadata: Metadata = {
  title: 'Drive with us',
  description: 'Deliver parcels with Atarashi on your 2 wheeler, 3 wheeler, car or pickup truck.',
};

export default function DriveWithUsPage() {
  return (
    <>
      <section className="hero">
        <div className="container">
          <span className="eyebrow">For drivers</span>
          <h1>Deliver with Atarashi on your own vehicle.</h1>
          <p className="lead">
            Go online in the Atarashi Driver app and see delivery jobs near you in {CITIES.join(' and ')}. Accept the ones you
            want and navigate to the pickup. Every job shows its fare before you accept.
          </p>
          <p className="note">The Atarashi Driver app is being prepared for Google Play.</p>
        </div>
      </section>
      <section className="section">
        <div className="container">
          <h2>What you need</h2>
          <ul className="checks">
            <li>Aadhaar card (photos of both sides).</li>
            <li>A valid driving licence (photos of both sides).</li>
            <li>A 2 wheeler, 3 wheeler, car or pickup truck and its registration number.</li>
            <li>An Android phone with location turned on.</li>
          </ul>
          <p className="lead">
            Atarashi reviews every application before you can take jobs. Your documents are stored privately and only our
            verification team can see them.
          </p>
        </div>
      </section>
      <section className="section">
        <div className="container">
          <h2>How jobs work</h2>
          <div className="grid steps">
            <div className="card">
              <h3>Go online</h3>
              <p>While you are online, the app shares your location so it can show you jobs near you, even when it is in the background. Go offline and tracking stops.</p>
            </div>
            <div className="card">
              <h3>Accept a job</h3>
              <p>You see the pickup distance, the route and the fare before you accept.</p>
            </div>
            <div className="card">
              <h3>Collect with a code</h3>
              <p>The sender gives you the pickup OTP from their app to confirm the handover.</p>
            </div>
            <div className="card">
              <h3>Deliver with a code</h3>
              <p>At the drop-off, the receiver reads out the delivery OTP to complete the job.</p>
            </div>
          </div>
          <p style={{ marginTop: 24 }}>
            <Link className="btn btn-primary" href="/contact">
              Ask us about joining
            </Link>
          </p>
        </div>
      </section>
    </>
  );
}
