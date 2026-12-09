'use client';

import { useEffect, useRef } from 'react';
import { EASE, gsap, prefersReducedMotion, SplitText } from '@/lib/motion/scroll';

type Tag = 'h1' | 'h2' | 'h3' | 'p' | 'div' | 'span';

/**
 * Text that rises word by word out of a line mask as it enters the screen. Lines are measured
 * after fonts load and re-measured on resize. Hidden only while `html.motion` is set, so the
 * text stays readable if scripts never run.
 */
export function Reveal({
  as: Tag = 'div',
  children,
  className = '',
  delay = 0,
  immediate = false,
  by = 'words',
  id,
}: {
  as?: Tag;
  children: React.ReactNode;
  className?: string;
  delay?: number;
  /** Play on mount instead of on scroll (page titles). */
  immediate?: boolean;
  /** Animate each word (headlines) or each line (paragraphs). */
  by?: 'words' | 'lines';
  id?: string;
}) {
  const ref = useRef<HTMLElement>(null);

  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    if (prefersReducedMotion()) {
      el.dataset.split = 'true';
      return;
    }
    let played = false;
    const split = SplitText.create(el, {
      type: by === 'words' ? 'words,lines' : 'lines',
      mask: 'lines',
      autoSplit: true,
      onSplit(self) {
        el.dataset.split = 'true';
        // After the first play, re-splits on resize show the text in place.
        if (played) return;
        return gsap.from(by === 'words' ? self.words : self.lines, {
          yPercent: 115,
          duration: by === 'words' ? 1 : 1.15,
          ease: EASE,
          stagger: by === 'words' ? 0.045 : 0.07,
          delay,
          onStart: () => {
            played = true;
          },
          scrollTrigger: immediate ? undefined : { trigger: el, start: 'top 88%', once: true },
        });
      },
    });
    return () => split.revert();
  }, [by, delay, immediate]);

  return (
    <Tag ref={ref as never} data-reveal className={className} id={id}>
      {children}
    </Tag>
  );
}
