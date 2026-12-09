import { MotionRoot } from '@/components/motion/MotionRoot';
import { SiteFooter } from '@/components/site/SiteFooter';
import { SiteHeader } from '@/components/site/SiteHeader';
import { MOTION_GUARD } from '@/lib/motion/guard';

/** Public pages only: smooth scroll, reveals and page transitions never load on /admin. */
export default function SiteLayout({ children }: { children: React.ReactNode }) {
  return (
    <>
      <script dangerouslySetInnerHTML={{ __html: MOTION_GUARD }} />
      <SiteHeader />
      <main>{children}</main>
      <SiteFooter />
      <MotionRoot />
    </>
  );
}
