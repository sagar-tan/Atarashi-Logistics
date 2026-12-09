import Link from 'next/link';
import { CITIES, VEHICLES } from '@/lib/company';

export default function HomePage() {
  return (
    <>
      <section className="hero">
        <div className="container">
          <span className="eyebrow">Now in {CITIES.join(' and ')}</span>
          <h1>Send anything across town, picked up by a verified driver.</h1>
          <p className="lead">
            Book a 2 wheeler, 3 wheeler, car or pickup truck from the Atarashi app. You see the fare before you book, track the
            driver live, and the parcel only changes hands with a one-time code.
          </p>
          <div className="actions">
            <Link className="btn btn-primary" href="/contact">
              Talk to us
            </Link>
            <Link className="btn btn-outline" href="/drive-with-us">
              Drive with us
            </Link>
          </div>
          <p className="note">The Atarashi customer app is being prepared for Google Play.</p>
        </div>
      </section>

      <section className="section">
        <div className="container">
          <h2>Pick the vehicle that fits</h2>
          <p className="lead">The app shows the exact fare for every vehicle on your route before you confirm.</p>
          <div className="grid">
            {VEHICLES.map((v) => (
              <div className="card" key={v.name}>
                <span className="tag">{v.load}</span>
                <h3>{v.name}</h3>
                <p>{v.use}</p>
              </div>
            ))}
          </div>
        </div>
      </section>

      <section className="section">
        <div className="container">
          <h2>How a delivery works</h2>
          <div className="grid steps">
            <div className="card">
              <h3>Book in the app</h3>
              <p>Choose pickup and drop-off on the map, add sender and receiver details, and confirm the fare.</p>
            </div>
            <div className="card">
              <h3>A nearby driver accepts</h3>
              <p>Drivers within a few kilometres of your pickup with the right vehicle see the job. You see who is coming.</p>
            </div>
            <div className="card">
              <h3>Pickup with a code</h3>
              <p>The sender gives the driver the pickup OTP shown in the app. No code, no pickup.</p>
            </div>
            <div className="card">
              <h3>Delivery with a code</h3>
              <p>At the drop-off the receiver reads out the delivery OTP. The order closes only when it matches.</p>
            </div>
          </div>
        </div>
      </section>

      <section className="section">
        <div className="container">
          <h2>Built to be trusted</h2>
          <ul className="checks">
            <li>Every driver submits Aadhaar, driving licence and vehicle registration, reviewed by Atarashi before their first job.</li>
            <li>Pickup and delivery are confirmed with one-time codes that only you can see.</li>
            <li>Live driver location in the app from pickup to delivery.</li>
            <li>Cancel free of charge until the parcel is picked up.</li>
            <li>Pay the driver in cash, pay online in the app, or use your Atarashi wallet.</li>
          </ul>
        </div>
      </section>

      <section className="section">
        <div className="container">
          <div className="band">
            <h2>Have a vehicle? Drive with Atarashi.</h2>
            <p>Get delivery jobs near you on a 2 wheeler, 3 wheeler, car or pickup truck.</p>
            <Link className="btn btn-primary" href="/drive-with-us">
              How to join
            </Link>
          </div>
        </div>
      </section>
    </>
  );
}
