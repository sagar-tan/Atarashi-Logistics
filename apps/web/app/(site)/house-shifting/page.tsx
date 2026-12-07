import type { Metadata } from 'next';
import Link from 'next/link';
import { CITIES } from '@/lib/company';

export const metadata: Metadata = {
  title: 'House shifting',
  description: `Packers and movers in ${CITIES.join(' and ')}: list your items, get an estimate, and accept a confirmed quote.`,
};

export default function HouseShiftingPage() {
  return (
    <>
      <section className="hero">
        <div className="container">
          <span className="eyebrow">Packers &amp; Movers</span>
          <h1>House shifting without the guesswork.</h1>
          <p className="lead">
            List what you are moving, pick a date and time slot, and get an estimate in the Atarashi app. Our team confirms the
            final quote, and nothing is charged until you accept it.
          </p>
          <p className="note">Available in {CITIES.join(' and ')}.</p>
        </div>
      </section>
      <section className="section">
        <div className="container">
          <h2>How it works</h2>
          <div className="grid steps">
            <div className="card">
              <h3>Tell us what is moving</h3>
              <p>Add your items, both addresses with floor and lift access, and choose packing, unpacking and carpentry if you need them.</p>
            </div>
            <div className="card">
              <h3>See an estimate</h3>
              <p>The app shows an itemised estimate for your date and slot before you send the request.</p>
            </div>
            <div className="card">
              <h3>Accept the final quote</h3>
              <p>Our team reviews the request and sends the confirmed price. You accept it in the app.</p>
            </div>
            <div className="card">
              <h3>We assign a crew</h3>
              <p>You see the crew lead, their phone number and the vehicle before moving day.</p>
            </div>
          </div>
        </div>
      </section>
      <section className="section">
        <div className="container">
          <div className="band">
            <h2>Planning a move?</h2>
            <p>Write to us and we will help you plan it.</p>
            <Link className="btn btn-primary" href="/contact">
              Contact us
            </Link>
          </div>
        </div>
      </section>
    </>
  );
}
