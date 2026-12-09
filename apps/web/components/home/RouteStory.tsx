'use client';

import Link from 'next/link';
import { useEffect, useRef } from 'react';
import { Magnetic } from '@/components/motion/Magnetic';
import { Reveal } from '@/components/motion/Reveal';
import { PhoneReplay } from '@/components/home/PhoneReplay';
import type { Fare } from '@/lib/fares';
import { phaseAt } from '@/lib/scene/beats';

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
export function RouteStory({ cities, fares }: { cities: string; fares: Fare[] | null }) {
  const sectionRef = useRef<HTMLElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const stageRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const section = sectionRef.current;
    const canvas = canvasRef.current;
    const stage = stageRef.current;
    if (!section || !canvas || !stage) return;

    // The phone replay follows the story on every device, with or without the 3D scene.
    let phase = '';
    const onScroll = () => {
      const r = section.getBoundingClientRect();
      const ph = phaseAt(Math.min(1, Math.max(0, -r.top / Math.max(1, r.height - innerHeight))));
      if (ph !== phase) {
        phase = ph;
        section.dataset.phase = ph;
      }
    };
    onScroll();
    addEventListener('scroll', onScroll, { passive: true });
    if (matchMedia('(prefers-reduced-motion: reduce)').matches) return () => removeEventListener('scroll', onScroll);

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
      const wide = matchMedia('(min-width: 861px)');
      const sizeTo = () => {
        const r = stage.getBoundingClientRect();
        engine.resize(r.width, r.height);
        // On wide screens the phone floats over the right of the scene: keep the action left of it.
        engine.setFocus(wide.matches ? 0.4 : 0.5);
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

      // Layout is measured on resize, never per frame: the loop only reads scrollY.
      let top = 0;
      let range = 1;
      let centers: number[] = [];
      let stageW = 1;
      let stageH = 1;
      const measure = () => {
        const r = section.getBoundingClientRect();
        top = r.top + scrollY;
        range = Math.max(1, r.height - innerHeight);
        centers = steps.map((s) => {
          const b = s.getBoundingClientRect();
          return b.top + scrollY + b.height / 2;
        });
        stageW = stage.clientWidth;
        stageH = stage.clientHeight;
      };
      measure();
      const ro2 = new ResizeObserver(measure);
      ro2.observe(section);
      addEventListener('resize', measure);

      engine.warmUp();
      stage.dataset.ready = 'true';
      section.dataset.live = 'true';

      // Frame governor: if frames keep missing, lower the canvas resolution, then the frame rate.
      // Ignores the first 5 s, hidden tabs and long gaps, and never steps back up.
      let stride = quality.tier === 'low' ? 2 : 1;
      let dpr = quality.dpr;
      const born = performance.now();
      let last = 0;
      let winStart = born;
      let frames = 0;
      let missed = 0;
      let badWindows = 0;

      let frame = 0;
      let active = -1;
      const loop = () => {
        if (!visible || document.hidden || lost) {
          last = 0;
          return;
        }
        const now = performance.now();
        if (last && now - born > 5000 && now - last < 1000) {
          frames++;
          if (now - last > 28) missed++;
        }
        last = now;
        if (now - winStart > 2000) {
          badWindows = frames > 20 && missed / frames > 0.2 ? badWindows + 1 : 0;
          frames = missed = 0;
          winStart = now;
          if (badWindows >= 3) {
            badWindows = 0;
            if (dpr > 1) {
              dpr = 1;
              engine.setPixelRatio(1);
            } else if (stride === 1) stride = 2;
          }
        }
        if (stride > 1 && frame++ % stride) return;

        const y = scrollY;
        const p = Math.min(1, Math.max(0, (y - top) / range));
        engine.setProgress(p);
        engine.render(now);

        // Highlight the step whose block is nearest the middle of the screen.
        const mid = y + innerHeight / 2;
        let best = 0;
        for (let k = 1; k < centers.length; k++) if (Math.abs(centers[k] - mid) < Math.abs(centers[best] - mid)) best = k;
        if (best !== active) {
          active = best;
          steps.forEach((st, k) => (st.dataset.active = k === best ? 'true' : 'false'));
          section.dataset.step = String(best);
        }

        // HTML labels follow their 3D points; written straight to style to skip React.
        const a = engine.anchors();
        for (const tag of tags) {
          const pt = a[tag.dataset.anchor as keyof typeof a];
          if (!pt) continue;
          tag.style.transform = `translate3d(${(pt.x * stageW).toFixed(1)}px, ${(pt.y * stageH).toFixed(1)}px, 0)`;
          if (tag.dataset.visible !== String(pt.visible)) tag.dataset.visible = String(pt.visible);
        }
      };
      gsap.ticker.add(loop);

      cleanup = () => {
        gsap.ticker.remove(loop);
        io.disconnect();
        ro.disconnect();
        ro2.disconnect();
        removeEventListener('resize', measure);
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
      removeEventListener('scroll', onScroll);
      cleanup();
    };
  }, []);

  return (
    <section ref={sectionRef} className="story" data-step="0" data-phase="home" data-live="false" aria-label="How a delivery works">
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
        </div>
        <PhoneReplay fares={fares} />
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
          {fares?.[0] && (
            <a className="price-chip" href="#fares">
              <span>2 Wheeler, {fares[0].distance_km} km</span>
              <b>₹{Math.round(fares[0].fare_paise / 100)}</b>
              <small>Live fare</small>
            </a>
          )}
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
