import type { FastifyInstance } from 'fastify';

/**
 * Public legal pages linked from the Google Play listing:
 *   GET /privacy-policy     privacy policy for the Atarashi customer app
 *   GET /account-deletion   how to delete an account and what happens to the data
 *
 * Plain server-rendered HTML so the URLs work without a website deploy.
 * DRAFT: the wording must be reviewed by the business before the listing goes live.
 */

const CONTACT_EMAIL = 'info@atarashiin.org';
const LEGAL_ENTITY = 'Atarashi Denka Bijon Power System India Pvt Ltd';
const LAST_UPDATED = '2 December 2026';

function page(title: string, body: string): string {
  return `<!doctype html>
<html lang="en-IN">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${title} · Atarashi</title>
<style>
  body { margin: 0; background: #F8F9FA; color: #0F172A; font: 16px/1.6 system-ui, -apple-system, "Segoe UI", Roboto, sans-serif; }
  main { max-width: 760px; margin: 0 auto; padding: 40px 20px 64px; }
  h1 { font-size: 28px; margin: 0 0 4px; }
  h2 { font-size: 19px; margin: 32px 0 8px; }
  p, li { color: #334155; }
  .meta { color: #64748B; font-size: 14px; margin-bottom: 24px; }
  a { color: #B9361F; }
  table { border-collapse: collapse; width: 100%; font-size: 15px; }
  th, td { text-align: left; vertical-align: top; padding: 8px 10px; border-bottom: 1px solid #E2E8F0; }
  th { color: #0F172A; }
</style>
</head>
<body><main>${body}</main></body>
</html>`;
}

const privacyPolicy = page(
  'Privacy Policy',
  `
<h1>Privacy Policy</h1>
<p class="meta">Atarashi parcel delivery app (Android package com.atarashi.customer). Last updated ${LAST_UPDATED}.</p>

<p>This policy explains what the Atarashi customer app collects, why, who we share it with, and how you can delete it.
The app is operated by ${LEGAL_ENTITY} ("Atarashi", "we").</p>

<h2>What we collect</h2>
<table>
<tr><th>Data</th><th>Why</th></tr>
<tr><td>Mobile number</td><td>To sign you in with a one-time password (OTP) and to contact you about a delivery.</td></tr>
<tr><td>Email address and password (optional email sign-in)</td><td>To sign you in. Passwords are handled by our authentication provider and are never stored by us in plain text.</td></tr>
<tr><td>Name, email, address and PIN code you enter during set-up</td><td>To create your profile and pre-fill pickup details.</td></tr>
<tr><td>Business name and GSTIN (only if you add them)</td><td>To issue GST invoices for business bookings.</td></tr>
<tr><td>Pickup and drop-off addresses and map points</td><td>To calculate the fare and run the delivery.</td></tr>
<tr><td>Bookings, fares and wallet transactions</td><td>To show your history and receipts and to keep accounting records.</td></tr>
<tr><td>Payment confirmation from our payment provider</td><td>To credit wallet top-ups. We do not receive or store your card, UPI PIN or bank details.</td></tr>
</table>
<p>The app does not read your device's GPS location, contacts, photos or SMS inbox. It does not show ads and we do not sell your data.</p>

<h2>Who we share it with</h2>
<ul>
<li><strong>Supabase</strong>: hosts our database and sign-in.</li>
<li><strong>MSG91</strong>: sends and verifies the OTP to your mobile number.</li>
<li><strong>Google Maps Platform</strong>: turns the addresses you type into map locations and routes.</li>
<li><strong>Razorpay</strong>: processes wallet top-up payments.</li>
<li><strong>Delivery partners</strong>: once a booking is assigned, the driver sees your name, pickup and drop-off details.</li>
<li>Authorities, when Indian law requires it.</li>
</ul>

<h2>Security</h2>
<p>All traffic between the app and our servers is encrypted (HTTPS). Your sign-in session is stored in the device's encrypted keystore.
Access to the database is restricted so each customer can read only their own records.</p>

<h2>How long we keep it</h2>
<p>We keep your profile while your account is open. When you delete your account we remove your profile and sign-in details.
Booking, invoice and payment records may be kept for up to 8 years where Indian tax and accounting law requires it, and are then deleted.</p>

<h2>Your choices</h2>
<ul>
<li>You can correct your name and email in the app.</li>
<li>You can ask for a copy of your data or for your account to be deleted. See <a href="/account-deletion">Delete your account</a>.</li>
</ul>

<h2>Children</h2>
<p>The app is meant for adults (18+). We do not knowingly collect data from children.</p>

<h2>Contact</h2>
<p>${LEGAL_ENTITY}, TC-715, Capital High Street, Phool Bagh, Bhiwadi, Rajasthan 301019, India.<br>
Email: <a href="mailto:${CONTACT_EMAIL}">${CONTACT_EMAIL}</a></p>
<p>If we change this policy we will update the date above.</p>
`,
);

const accountDeletion = page(
  'Delete your account',
  `
<h1>Delete your Atarashi account</h1>
<p class="meta">Atarashi parcel delivery app (com.atarashi.customer), operated by ${LEGAL_ENTITY}. Last updated ${LAST_UPDATED}.</p>

<h2>How to ask</h2>
<p>Email <a href="mailto:${CONTACT_EMAIL}?subject=Delete%20my%20Atarashi%20account">${CONTACT_EMAIL}</a>
with the subject "Delete my Atarashi account" from the email on your account, or include the mobile number you sign in with.
We may send a one-time code to that number to confirm it is you. We complete deletion within 30 days and reply when it is done.</p>

<h2>What we delete</h2>
<ul>
<li>Your profile: name, email, mobile number, saved address and PIN code, business name and GSTIN.</li>
<li>Your sign-in account and sessions.</li>
</ul>

<h2>What we keep, and for how long</h2>
<ul>
<li>Booking, invoice, wallet and payment records, kept for up to 8 years where Indian tax and accounting law requires it, then deleted.</li>
<li>Any wallet balance must be used or settled before deletion. Contact us if you have a balance.</li>
</ul>

<p>See also the <a href="/privacy-policy">Privacy Policy</a>.</p>
`,
);

export async function legalRoutes(app: FastifyInstance) {
  app.get('/privacy-policy', async (_request, reply) => reply.type('text/html; charset=utf-8').send(privacyPolicy));
  app.get('/account-deletion', async (_request, reply) => reply.type('text/html; charset=utf-8').send(accountDeletion));
}
