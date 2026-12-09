'use client';

import Link from 'next/link';
import { useEffect, useRef } from 'react';
import { Magnetic } from '@/components/motion/Magnetic';
import { Reveal } from '@/components/motion/Reveal';

const STEPS = [
  {
    title: 'Book in the app',
    text: 'Choose pickup and drop-off on the map, add sender and receiver details, and confirm the fare.',
  },
  {
    title: 'A nearby driver accepts',
    text: 'Drivers within a few kilometres of your pickup with the right vehicle see the job. You see who is coming.',
  },
  {
    title: 'Pickup with a code',
    text: 'The sender gives the driver the pickup OTP shown in the app. No code, no pickup.',
  },
  {
    title: 'Delivery with a code',
    text: 'At the drop-off the receiver reads out the delivery OTP. The order closes only when it matches.',
  },
];

/**
 * The home hero and "how a delivery works", told as one scroll: the scene on the right plays the
 * delivery while the steps scroll past on the left. Without WebGL (or with reduced motion) the
 * stage shows a still drawing and the steps read as a normal list.
 */
export function RouteStory({ cities }: { cities: string }) {
  const sectionRef = useRef<HTMLElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const stageRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const section = sectionRef.current;
    const canvas = canvasRef.current;
    const stage = stageRef.current;
    if (!section || !canvas || !stage) return;
    if (matchMedia('(prefers-reduced-motion: reduce)').matches) return;

    let disposed = false;
    let cleanup = () => {};

    const start = async () => {
      const [{ Engine }, { detectQuality }, { gsap }] = await Promise.all([
        import('@/lib/scene/engine'),
        import('@/lib/scene/quality'),
        import('@/lib/motion/scroll'),
      ]);
      if (disposed) return;
      const quality = detectQuality();
      let engine: InstanceType<typeof Engine>;
      try {
        engine = new Engine(canvas, quality);
      } catch {
        return; // No WebGL: the still drawing stays.
      }
      const sizeTo = () => {
        const r = stage.getBoundingClientRect();
        engine.resize(r.width, r.height);
      };
      sizeTo();
      const ro = new ResizeObserver(sizeTo);
      ro.observe(stage);

      let lost = false;
      const onLost = (e: Event) => {
        e.preventDefault();
        lost = true;
        stage.dataset.ready = 'false';
        section.dataset.live = 'false';
      };
      canvas.addEventListener('webglcontextlost', onLost);

      const steps = Array.from(section.querySelectorAll<HTMLElement>('[data-step]'));
      const tags = Array.from(stage.querySelectorAll<HTMLElement>('[data-anchor]'));
      const onPointer = (e: PointerEvent) => engine.setPointer(e.clientX / innerWidth, e.clientY / innerHeight);
      addEventListener('pointermove', onPointer, { passive: true });

      let visible = true;
      const io = new IntersectionObserver(([e]) => (visible = e.isIntersecting), { rootMargin: '10% 0px' });
      io.observe(section);

      engine.warmUp();
      stage.dataset.ready = 'true';
      section.dataset.live = 'true';

      let frame = 0;
      let active = -1;
      const loop = () => {
        if (!visible || document.hidden || lost) return;
        if (quality.tier === 'low' && frame++ % 2) return; // 30 fps on weak devices
        const r = section.getBoundingClientRect();
        const p = Math.min(1, Math.max(0, -r.top / Math.max(1, r.height - innerHeight)));
        engine.setProgress(p);
        engine.render(performance.now());

        // Highlight the step whose block is nearest the middle of the screen.
        let best = 0;
        let bestDist = Infinity;
        steps.forEach((s, i) => {
          const b = s.getBoundingClientRect();
          const d = Math.abs(b.top + b.height / 2 - innerHeight / 2);
          if (d < bestDist) {
            bestDist = d;
            best = i;
          }
        });
        if (best !== active) {
          active = best;
          steps.forEach((s, i) => (s.dataset.active = i === best ? 'true' : 'false'));
          section.dataset.step = String(best);
        }

        // HTML labels follow their 3D points; written straight to style to skip React.
        const a = engine.anchors();
        const w = stage.clientWidth;
        const h = stage.clientHeight;
        for (const tag of tags) {
          const pt = a[tag.dataset.anchor as keyof typeof a];
          if (!pt) continue;
          tag.style.transform = `translate3d(${(pt.x * w).toFixed(1)}px, ${(pt.y * h).toFixed(1)}px, 0)`;
          tag.dataset.visible = pt.visible ? 'true' : 'false';
        }
      };
      gsap.ticker.add(loop);

      cleanup = () => {
        gsap.ticker.remove(loop);
        io.disconnect();
        ro.disconnect();
        canvas.removeEventListener('webglcontextlost', onLost);
        removeEventListener('pointermove', onPointer);
        engine.dispose();
      };
    };

    // three.js is not part of the first load: fetch it once the page has painted.
    const idle = (cb: () => void) =>
      typeof requestIdleCallback === 'function' ? requestIdleCallback(cb, { timeout: 1200 }) : setTimeout(cb, 300);
    idle(() => {
      if (!disposed) start();
    });

    return () => {
      disposed = true;
      cleanup();
    };
  }, []);

  return (
    <section ref={sectionRef} className="story" data-step="0" data-live="false" aria-label="How a delivery works">
      <div className="story-sticky">
        <div ref={stageRef} className="story-stage" data-ready="false">
          <StillRoute />
          <canvas ref={canvasRef} className="story-canvas" aria-hidden />
          <span className="pin-tag pin-tag-pickup" data-anchor="pickup" data-visible="false" aria-hidden>
            Pickup
          </span>
          <span className="pin-tag pin-tag-drop" data-anchor="drop" data-visible="false" aria-hidden>
            Drop-off
          </span>
          <span className="otp-tag" data-anchor="vehicle" data-visible="false" aria-hidden>
            <small>Pickup OTP</small>
            <span className="otp-boxes">
              <i />
              <i />
              <i />
              <i />
            </span>
          </span>
        </div>
      </div>

      <div className="story-steps">
        <div className="story-step story-hero" data-step data-active="true">
          <span className="eyebrow">Now in {cities}</span>
          <Reveal as="h1" immediate delay={0.15}>
            Send anything across town, picked up by a verified driver.
          </Reveal>
          <Reveal as="p" by="lines" className="lead" immediate delay={0.45}>
            Book a 2 wheeler, 3 wheeler, car or pickup truck from the Atarashi app. You see the fare before you book,
            track the driver live, and the parcel only changes hands with a one-time code.
          </Reveal>
          <div className="actions hero-actions">
            <Magnetic>
              <Link className="btn btn-primary" href="/contact">
                Talk to us
              </Link>
            </Magnetic>
            <Magnetic>
              <Link className="btn btn-outline" href="/drive-with-us">
                Drive with us
              </Link>
            </Magnetic>
          </div>
          <p className="note">The Atarashi customer app is being prepared for Google Play.</p>
          <span className="scroll-cue" aria-hidden>
            Scroll to follow a parcel
          </span>
        </div>

        {STEPS.map((s, i) => (
          <div className="story-step" data-step data-active="false" key={s.title}>
            <div className="step-card">
              <span className="step-num">
                <b>0{i + 1}</b> / 04
              </span>
              <h2>{s.title}</h2>
              <p>{s.text}</p>
            </div>
          </div>
        ))}
        <div className="story-tail" aria-hidden />
      </div>
    </section>
  );
}

/** The still drawing behind the canvas: a route between two pins across a few blocks. */
function StillRoute() {
  return (
    <svg className="story-still" viewBox="0 0 600 480" aria-hidden>
      <g fill="#fff" stroke="#e2d9cc" strokeWidth="2">
        <rect x="60" y="70" width="130" height="110" rx="10" />
        <rect x="230" y="70" width="130" height="110" rx="10" />
        <rect x="400" y="70" width="140" height="110" rx="10" />
        <rect x="60" y="230" width="130" height="180" rx="10" />
        <rect x="230" y="230" width="130" height="180" rx="10" />
        <rect x="400" y="230" width="140" height="180" rx="10" />
      </g>
      <path
        d="M125 205 H 380 V 40 H 470"
        fill="none"
        stroke="#efc9bf"
        strokeWidth="14"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <path
        className="still-route"
        d="M125 205 H 380 V 40 H 470"
        fill="none"
        stroke="#d9432b"
        strokeWidth="6"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <g>
        <circle cx="125" cy="205" r="16" fill="#f4a340" />
        <circle cx="125" cy="205" r="6" fill="#fff" />
        <circle cx="470" cy="40" r="16" fill="#d9432b" />
        <circle cx="470" cy="40" r="6" fill="#fff" />
      </g>
    </svg>
  );
}
