'use client';

import { useEffect, useRef } from 'react';

let observer: IntersectionObserver | null = null;
const getObserver = () =>
  (observer ??= new IntersectionObserver(
    (entries) => {
      for (const e of entries) {
        if (!e.isIntersecting) continue;
        (e.target as HTMLElement).dataset.in = 'true';
        observer?.unobserve(e.target);
      }
    },
    { rootMargin: '0px 0px -12% 0px' }
  ));

/**
 * Marks itself `data-in="true"` once it scrolls into view. Children animate from that flag with
 * the CSS classes `.rise`, `.draw`, `.draw-y` and odometer digits, so one shared observer drives
 * every block animation on the page.
 */
export function InView({
  as: Tag = 'div',
  children,
  className = '',
  style,
  id,
}: {
  as?: 'div' | 'section' | 'ul' | 'ol' | 'li' | 'span' | 'figure';
  children?: React.ReactNode;
  className?: string;
  style?: React.CSSProperties;
  id?: string;
}) {
  const ref = useRef<HTMLElement>(null);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const obs = getObserver();
    obs.observe(el);
    return () => obs.unobserve(el);
  }, []);
  return (
    <Tag ref={ref as never} className={className} style={style} id={id}>
      {children}
    </Tag>
  );
}
