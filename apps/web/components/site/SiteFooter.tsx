import Link from 'next/link';
import { COMPANY, CITIES } from '@/lib/company';

export function SiteFooter() {
  return (
    <footer className="site-footer">
      <div className="container">
        <div className="cols">
          <div>
            <p className="footer-brand">
              Atarashi Logistics<span>.</span>
            </p>
            Parcel delivery in {CITIES.join(' and ')}.
          </div>
          <div>
            <strong>Company</strong>
            <Link href="/contact">Contact</Link>
            <Link href="/drive-with-us">Drive with us</Link>
            <Link href="/about">About us</Link>
            <a href={COMPANY.groupSite}>{COMPANY.brand}</a>
          </div>
          <div>
            <strong>Legal</strong>
            <Link href="/privacy-policy">Privacy policy</Link>
            <Link href="/account-deletion">Delete your account</Link>
          </div>
          <div>
            <strong>Get in touch</strong>
            <a href={`mailto:${COMPANY.email}`}>{COMPANY.email}</a>
            <a href={COMPANY.phoneHref}>{COMPANY.phone}</a>
          </div>
        </div>
        <div className="legal">
          © {new Date().getFullYear()} {COMPANY.legalName}. Atarashi Logistics is operated by {COMPANY.legalName}. GSTIN{' '}
          {COMPANY.gstin}.
        </div>
      </div>
    </footer>
  );
}
