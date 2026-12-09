'use client';

import { useEffect, useRef } from 'react';
import { usePathname, useRouter } from 'next/navigation';
import { getLenis, prefersReducedMotion, scrollToTarget, ScrollTrigger, startScroll } from '@/lib/motion/scroll';

const COVER = 520;
const UNCOVER = 640;
const EASE = 'cubic-bezier(0.65, 0, 0.15, 1)';

/**
 * Public site only. Starts smooth scroll and runs page transitions: a red route line sweeps
 * across, the old page clips away behind it, and the new page is revealed the same way.
 * Internal links are caught by one delegated listener, so every `<Link>` gets it.
 */
export function MotionRoot() {
  const router = useRouter();
  const pathname = usePathname();
  const panel = useRef<HTMLDivElement>(null);
  const line = useRef<HTMLDivElement>(null);
  const pending = useRef<{ path: string; hash: string } | null>(null);
  const covering = useRef(false);

  useEffect(() => {
    (window as Window & { __motionReady?: boolean }).__motionReady = true;
    startScroll();
    const header = document.querySelector<HTMLElement>('.site-header');
    let last = 0;
    const onScroll = () => {
      const y = window.scrollY;
      if (header) {
        header.dataset.scrolled = y > 8 ? 'true' : 'false';
        header.dataset.hidden = y > 320 && y > last + 2 ? 'true' : y < last - 2 ? 'false' : header.dataset.hidden;
      }
      last = y;
    };
    onScroll();
    addEventListener('scroll', onScroll, { passive: true });
    return () => removeEventListener('scroll', onScroll);
  }, []);

  useEffect(() => {
    const onClick = (e: MouseEvent) => {
      if (e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
      const a = (e.target as Element).closest?.('a');
      if (!a || a.target === '_blank' || a.hasAttribute('download')) return;
      const href = a.getAttribute('href');
      if (!href || href.startsWith('mailto:') || href.startsWith('tel:')) return;
      const url = new URL(a.href, location.href);
      if (url.origin !== location.origin || url.pathname.startsWith('/admin')) return;

      // Same page: glide to the anchor (or the top).
      if (url.pathname === location.pathname) {
        e.preventDefault();
        e.stopPropagation();
        if (url.hash) {
          history.replaceState(null, '', url.hash);
          scrollToTarget(url.hash);
        } else scrollToTarget(0);
        window.dispatchEvent(new Event('route:same'));
        return;
      }
      if (prefersReducedMotion() || !panel.current || covering.current) return;

      e.preventDefault();
      e.stopPropagation();
      covering.current = true;
      pending.current = { path: url.pathname, hash: url.hash };
      getLenis()?.stop();
      const anim = panel.current.animate([{ clipPath: 'inset(0 100% 0 0)' }, { clipPath: 'inset(0 0% 0 0)' }], {
        duration: COVER,
        easing: EASE,
        fill: 'forwards',
      });
      sweep(COVER);
      anim.onfinish = () => router.push(url.pathname + url.search + url.hash, { scroll: false });
      // Never leave the cover stuck if navigation fails.
      setTimeout(() => {
        if (covering.current && pending.current?.path === url.pathname) uncover();
      }, 4000);
    };
    document.addEventListener('click', onClick, true);
    return () => document.removeEventListener('click', onClick, true);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [router]);

  /** The route line rides the clip edge across the screen. */
  const sweep = (duration: number) => {
    line.current?.animate(
      [
        { transform: 'translate3d(0, 0, 0)', opacity: 0 },
        { opacity: 1, offset: 0.1 },
        { opacity: 1, offset: 0.9 },
        { transform: 'translate3d(100vw, 0, 0)', opacity: 0 },
      ],
      { duration, easing: EASE }
    );
  };

  const uncover = () => {
    const el = panel.current;
    const next = pending.current;
    pending.current = null;
    covering.current = false;
    getLenis()?.start();
    scrollToTarget(0, true);
    if (next?.hash) requestAnimationFrame(() => scrollToTarget(next.hash, true));
    requestAnimationFrame(() => ScrollTrigger.refresh());
    sweep(UNCOVER);
    el?.animate([{ clipPath: 'inset(0 0 0 0%)' }, { clipPath: 'inset(0 0 0 100%)' }], {
      duration: UNCOVER,
      easing: EASE,
      fill: 'forwards',
    });
  };

  useEffect(() => {
    window.dispatchEvent(new Event('route:enter'));
    document.querySelectorAll('details.mobile-menu[open]').forEach((d) => d.removeAttribute('open'));
    if (pending.current && pending.current.path === pathname) {
      // Let the new page paint under the cover first.
      requestAnimationFrame(() => requestAnimationFrame(uncover));
    } else if (!covering.current) {
      requestAnimationFrame(() => ScrollTrigger.refresh());
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pathname]);

  return (
    <>
      <div ref={panel} aria-hidden className="route-cover" style={{ clipPath: 'inset(0 100% 0 0)' }}>
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src="/emblem.png" alt="" width={44} height={44} />
      </div>
      <div ref={line} aria-hidden className="route-sweep" />
    </>
  );
}

