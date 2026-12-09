import { VehicleArt } from '@/components/home/VehicleArt';
import { InView } from '@/components/motion/InView';
import { RollingNumber } from '@/components/motion/RollingNumber';
import { VEHICLES } from '@/lib/company';
import { type Fare, VEHICLE_TYPES } from '@/lib/fares';

/** The four vehicle classes with their live fare for the sample trip (or no fare if unavailable). */
export function FareCards({ fares }: { fares: Fare[] | null }) {
  return (
    <InView className="vehicle-grid">
      {VEHICLES.map((v, i) => {
        const fare = fares?.find((f) => f.vehicle_type === VEHICLE_TYPES[i]);
        return (
          <article className="vehicle-card rise" key={v.name} style={{ '--d': `${i * 90}ms` } as React.CSSProperties}>
            <VehicleArt index={i} />
            <div className="vehicle-meta">
              <h3>{v.name}</h3>
              <span className="vehicle-cap">{v.load}</span>
            </div>
            <p>{v.use}</p>
            <div className="vehicle-fare">
              {fare ? (
                <>
                  <RollingNumber value={`₹${Math.round(fare.fare_paise / 100)}`} className="fare-num" />
                  <span>
                    for {fare.distance_km} km
                    <br />
                    about {fare.duration_mins} min
                  </span>
                </>
              ) : (
                <span className="fare-missing">Fare shown in the app</span>
              )}
            </div>
          </article>
        );
      })}
    </InView>
  );
}
