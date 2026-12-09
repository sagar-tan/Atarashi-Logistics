const DIGITS = ['0', '1', '2', '3', '4', '5', '6', '7', '8', '9'];

/**
 * A value whose digits roll up like an odometer when an ancestor `InView` enters. Non-digits
 * (units, spaces) sit still. Screen readers get the plain value.
 */
export function RollingNumber({ value, className = '', step = 80 }: { value: string; className?: string; step?: number }) {
  let digitIndex = 0;
  return (
    <span className={`rolling ${className}`}>
      <span className="sr-only">{value}</span>
      <span aria-hidden className="rolling-digits">
        {[...value].map((ch, i) => {
          if (!/\d/.test(ch)) {
            return (
              <span key={i} className="odo-static">
                {ch}
              </span>
            );
          }
          const d = digitIndex++;
          return (
            <span key={i} className="odo">
              <span className="odo-col" style={{ '--n': Number(ch), '--d': `${d * step}ms` } as React.CSSProperties}>
                {DIGITS.map((x) => (
                  <span key={x}>{x}</span>
                ))}
              </span>
            </span>
          );
        })}
      </span>
    </span>
  );
}
