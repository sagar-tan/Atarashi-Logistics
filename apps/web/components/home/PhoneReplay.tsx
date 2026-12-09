import { VEHICLES } from '@/lib/company';
import { type Fare, rupees, VEHICLE_TYPES } from '@/lib/fares';

/**
 * A replay of the Atarashi customer app, in its own monochrome look and words, following the
 * delivery in the scene. Which screen shows is set by CSS from `data-phase` on the story section
 * (written by the scene loop), so scrolling never re-renders React. Codes are masked; nothing here
 * is a real booking.
 */
export function PhoneReplay({ fares }: { fares: Fare[] | null }) {
  const fareFor = (i: number) => fares?.find((f) => f.vehicle_type === VEHICLE_TYPES[i]);
  return (
    <div className="phone" aria-hidden>
      <div className="phone-frame">
        <div className="phone-notch" />
        <div className="phone-status">
          <span>9:41</span>
          <span className="phone-icons">
            <i />
            <i />
            <i />
          </span>
        </div>
        <div className="phone-screen">
          {/* Home */}
          <section className="ps ps-home">
            <p className="ps-brand">ATARASHI LOGISTICS</p>
            <h4 className="ps-title">Where do you want to deliver?</h4>
            <div className="ps-card ps-stops">
              <div className="ps-stop">
                <i className="dot dot-pickup" />
                <div>
                  <small>PICKUP</small>
                  <span className="ps-muted">Search an address or pick it on the map</span>
                </div>
              </div>
              <div className="ps-stop">
                <i className="dot dot-drop" />
                <div>
                  <small>DROP-OFF</small>
                  <span className="ps-muted">Search an address or pick it on the map</span>
                </div>
              </div>
            </div>
            <div className="ps-skeleton" />
            <div className="ps-skeleton short" />
          </section>

          {/* Book: map, stops, vehicles with live fares */}
          <section className="ps ps-book">
            <MiniMap />
            <div className="ps-card ps-stops compact">
              <div className="ps-stop">
                <i className="dot dot-pickup" />
                <span>Pickup point</span>
              </div>
              <div className="ps-stop">
                <i className="dot dot-drop" />
                <span>Drop-off point</span>
              </div>
            </div>
            <p className="ps-label">SEND WITH</p>
            <div className="ps-vehicles">
              {VEHICLES.map((v, i) => {
                const f = fareFor(i);
                return (
                  <div className={`ps-vehicle${i === 1 ? ' selected' : ''}`} key={v.name}>
                    <span className="ps-vicon">{['2W', '3W', 'Car', 'PU'][i]}</span>
                    <span className="ps-vname">
                      {v.name}
                      <small>{v.load}</small>
                    </span>
                    <b>{f ? rupees(f.fare_paise) : '--'}</b>
                  </div>
                );
              })}
            </div>
            <div className="ps-button tap">Review booking</div>
          </section>

          {/* Finding a driver */}
          <section className="ps ps-finding">
            <p className="ps-status">Finding a driver</p>
            <p className="ps-copy">We are looking for a driver near your pickup point. This screen updates by itself.</p>
            <div className="ps-radar">
              <i />
              <i />
              <i />
              <span className="ps-radar-pin" />
            </div>
          </section>

          {/* Driver assigned */}
          <section className="ps ps-assigned">
            <MiniMap moving />
            <p className="ps-status">Driver assigned</p>
            <p className="ps-copy">Your driver is on the way to the pickup point.</p>
            <div className="ps-card ps-driver">
              <small>YOUR DRIVER</small>
              <div className="ps-driver-row">
                <span className="ps-avatar" />
                <span>
                  <b>Atarashi driver</b>
                  <span className="ps-muted">3 Wheeler</span>
                </span>
                <span className="ps-call">
                  <svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="#fff" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
                    <path d="M22 16.9v3a2 2 0 0 1-2.2 2 19.8 19.8 0 0 1-8.6-3.1 19.5 19.5 0 0 1-6-6A19.8 19.8 0 0 1 2.1 4.2 2 2 0 0 1 4.1 2h3a2 2 0 0 1 2 1.7c.1.9.4 1.8.7 2.7a2 2 0 0 1-.5 2.1L8 9.8a16 16 0 0 0 6 6l1.3-1.3a2 2 0 0 1 2.1-.4c.9.3 1.8.6 2.7.7a2 2 0 0 1 1.7 2z" />
                  </svg>
                </span>
              </div>
            </div>
          </section>

          {/* Pickup: code, then picked up */}
          <section className="ps ps-pickup">
            <p className="ps-status">Driver assigned</p>
            <div className="ps-card ps-otp">
              <small>PICKUP OTP</small>
              <div className="ps-otp-boxes">
                <i />
                <i />
                <i />
                <i />
              </div>
              <p className="ps-muted">Give this code to the driver when they collect the parcel.</p>
            </div>
            <div className="ps-toast">
              <span className="ps-check" />
              Picked up
            </div>
          </section>

          {/* On the way */}
          <section className="ps ps-transit">
            <MiniMap moving delivering />
            <p className="ps-status">On the way</p>
            <p className="ps-copy">Your parcel is on the way to the drop-off.</p>
            <div className="ps-progress">
              <i />
            </div>
            <div className="ps-card ps-otp small">
              <small>DELIVERY OTP</small>
              <div className="ps-otp-boxes">
                <i />
                <i />
                <i />
                <i />
              </div>
            </div>
          </section>

          {/* Delivered */}
          <section className="ps ps-delivered">
            <div className="ps-done">
              <span className="ps-check big" />
            </div>
            <p className="ps-status center">Delivered</p>
            <p className="ps-copy center">Delivered.</p>
            <div className="ps-card ps-summary">
              <span>3 Wheeler</span>
              <b>{fareFor(1) ? rupees(fareFor(1)!.fare_paise) : '--'}</b>
            </div>
            <div className="ps-button ghost">Place order again</div>
          </section>
        </div>
      </div>
    </div>
  );
}

function MiniMap({ moving = false, delivering = false }: { moving?: boolean; delivering?: boolean }) {
  return (
    <svg className={`ps-map${moving ? ' moving' : ''}${delivering ? ' delivering' : ''}`} viewBox="0 0 200 110">
      <rect width="200" height="110" rx="14" fill="#eef1f4" />
      <g stroke="#ffffff" strokeWidth="7">
        <path d="M0 34 H200 M0 80 H200 M48 0 V110 M128 0 V110" />
      </g>
      <g fill="#e2e8f0">
        <rect x="8" y="44" width="30" height="26" rx="4" />
        <rect x="60" y="6" width="56" height="20" rx="4" />
        <rect x="140" y="44" width="50" height="26" rx="4" />
        <rect x="60" y="90" width="56" height="14" rx="4" />
      </g>
      <path className="ps-route" d="M48 80 H128 V34 H176" fill="none" stroke="#0f172a" strokeWidth="3.5" strokeLinecap="round" strokeLinejoin="round" />
      <circle cx="48" cy="80" r="6" fill="#f4a340" stroke="#fff" strokeWidth="2" />
      <circle cx="176" cy="34" r="6" fill="#d9432b" stroke="#fff" strokeWidth="2" />
      {moving && <circle className="ps-car" r="5" fill="#0f172a" stroke="#fff" strokeWidth="2" cx="0" cy="0" />}
    </svg>
  );
}
