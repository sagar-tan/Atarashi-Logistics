import type { Metadata } from 'next';
import { Manrope, Plus_Jakarta_Sans } from 'next/font/google';
import './globals.css';

const body = Manrope({ subsets: ['latin'], variable: '--font-body', display: 'swap' });
const display = Plus_Jakarta_Sans({ subsets: ['latin'], variable: '--font-display', weight: ['600', '700', '800'], display: 'swap' });

export const metadata: Metadata = {
  title: { default: 'Atarashi Logistics · Parcel delivery and house shifting', template: '%s · Atarashi Logistics' },
  description:
    'Book parcel pickups and house shifting in Greater Noida and Bhiwadi. Verified drivers, OTP-confirmed pickup and delivery, live tracking.',
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en-IN" className={`${body.variable} ${display.variable}`}>
      <body>{children}</body>
    </html>
  );
}
