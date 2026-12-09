import type { Metadata } from 'next';
import Link from 'next/link';
import { COMPANY } from '@/lib/company';

export const metadata: Metadata = { title: 'Privacy policy' };

const LAST_UPDATED = '9 December 2026';

export default function PrivacyPolicyPage() {
  return (
    <div className="container prose">
      <h1>Privacy policy</h1>
      <p className="meta">
        Atarashi customer app (com.atarashi.customer), Atarashi Driver app (com.atarashi.driver) and this website. Last
        updated {LAST_UPDATED}.
      </p>
      <p>
        This policy explains what we collect, why, who we share it with, and how you can delete it. The apps and website are
        operated by {COMPANY.legalName} (&quot;Atarashi&quot;, &quot;we&quot;).
      </p>

      <h2>Customer app: what we collect</h2>
      <table>
        <tbody>
          <tr>
            <th>Data</th>
            <th>Why</th>
          </tr>
          <tr>
            <td>Mobile number</td>
            <td>To sign you in with a one-time password (OTP) and to contact you about a delivery.</td>
          </tr>
          <tr>
            <td>Name, email, address and PIN code you enter during set-up</td>
            <td>To create your profile and pre-fill pickup details.</td>
          </tr>
          <tr>
            <td>Business name and GSTIN (only if you add them)</td>
            <td>For business bookings and invoices.</td>
          </tr>
          <tr>
            <td>Pickup and drop-off addresses, map points, and sender and receiver names and phone numbers</td>
            <td>To calculate the fare and run the delivery.</td>
          </tr>
          <tr>
            <td>Bookings, fares and wallet transactions</td>
            <td>To show your history and receipts and to keep accounting records.</td>
          </tr>
          <tr>
            <td>Payment confirmation from our payment provider</td>
            <td>To credit wallet top-ups and confirm online payments for bookings. We do not receive or store your card, UPI PIN or bank details.</td>
          </tr>
        </tbody>
      </table>
      <p>
        The customer app does not read your device&apos;s GPS location, contacts, photos or SMS inbox. It does not show ads
        and we do not sell your data.
      </p>

      <h2>Driver app: what we collect</h2>
      <table>
        <tbody>
          <tr>
            <th>Data</th>
            <th>Why</th>
          </tr>
          <tr>
            <td>Mobile number and name</td>
            <td>To sign you in and identify you to customers on your deliveries.</td>
          </tr>
          <tr>
            <td>Aadhaar and driving licence photos, licence number and expiry, Aadhaar last 4 digits</td>
            <td>To verify your identity and right to drive before you take jobs. Stored privately; only our verification team can see them.</td>
          </tr>
          <tr>
            <td>Vehicle type and registration number</td>
            <td>To match you with jobs your vehicle can carry and to show customers which vehicle is coming.</td>
          </tr>
          <tr>
            <td>Precise location, including when the app is in the background, only while you are online or on a delivery. Tracking stops when you go offline.</td>
            <td>To show you jobs near you and to show the customer where their delivery is.</td>
          </tr>
          <tr>
            <td>Trips and fares</td>
            <td>To show your earnings and keep accounting records.</td>
          </tr>
        </tbody>
      </table>

      <h2>Who we share it with</h2>
      <ul>
        <li>
          <strong>Supabase</strong>: hosts our database, file storage and sign-in.
        </li>
        <li>
          <strong>MSG91</strong>: sends and verifies the OTP to your mobile number.
        </li>
        <li>
          <strong>Google Maps Platform</strong>: turns addresses into map locations and routes.
        </li>
        <li>
          <strong>Razorpay</strong>: processes wallet top-ups and online payments for bookings.
        </li>
        <li>
          <strong>Drivers and customers on the same delivery</strong>: once a booking is accepted, the driver sees the sender
          and receiver names, phone numbers and addresses, and the customer sees the driver&apos;s name, phone number, vehicle
          and live location until the delivery is finished.
        </li>
        <li>Authorities, when Indian law requires it.</li>
      </ul>

      <h2>Security</h2>
      <p>
        All traffic between the apps and our servers is encrypted (HTTPS). Sign-in sessions are stored in the device&apos;s
        encrypted keystore. Database access is restricted so each person can read only their own records, and pickup and
        delivery codes are never shown to drivers.
      </p>

      <h2>How long we keep it</h2>
      <p>
        We keep your profile while your account is open. When you delete your account we remove your profile and sign-in
        details. Booking, invoice and payment records may be kept for up to 8 years where Indian tax and accounting law
        requires it, and are then deleted.
      </p>

      <h2>Your choices</h2>
      <ul>
        <li>You can correct your name in the app.</li>
        <li>
          You can ask for a copy of your data or for your account to be deleted. See{' '}
          <Link href="/account-deletion">Delete your account</Link>.
        </li>
      </ul>

      <h2>Children</h2>
      <p>The apps are meant for adults (18+). We do not knowingly collect data from children.</p>

      <h2>Contact</h2>
      <p>
        {COMPANY.legalName}, {COMPANY.offices[0].address}, India.
        <br />
        Email: <a href={`mailto:${COMPANY.email}`}>{COMPANY.email}</a>
      </p>
      <p>If we change this policy we will update the date above.</p>
    </div>
  );
}
