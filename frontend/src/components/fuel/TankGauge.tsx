import { useEffect, useId, useState } from 'react';

/**
 * A horizontal citerne drawn in SVG, filled to its level with a gently
 * moving liquid surface (Dashboard → Gasoil, user's model 2026-12-10).
 * Red below the low threshold, green above. The level rises from empty on
 * first display, then follows changes smoothly.
 */
export default function TankGauge({ share, low, className }: { share: number | null; low: boolean; className?: string }) {
  const id = useId().replace(/:/g, '');
  const target = Math.max(0, Math.min(1, share ?? 0));
  const [shown, setShown] = useState(0);
  useEffect(() => {
    const t = requestAnimationFrame(() => setShown(target));
    return () => cancelAnimationFrame(t);
  }, [target]);

  // Body: x 6→194, y 14→78 (64 high).
  const top = 14 + 64 * (1 - shown);
  const fill = low ? '#dc2626' : '#10b981';
  const fillDark = low ? '#991b1b' : '#047857';

  return (
    <svg viewBox="0 0 200 92" className={className} role="img" aria-label={share === null ? 'Niveau inconnu' : `Rempli à ${Math.round(target * 100)} %`}>
      <defs>
        <clipPath id={`body-${id}`}>
          <rect x="6" y="14" width="188" height="64" rx="32" />
        </clipPath>
        <linearGradient id={`liquid-${id}`} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor={fill} />
          <stop offset="1" stopColor={fillDark} />
        </linearGradient>
        <linearGradient id={`shell-${id}`} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="#334155" />
          <stop offset="1" stopColor="#1e293b" />
        </linearGradient>
      </defs>

      {/* Legs and hatch. */}
      <rect x="40" y="76" width="12" height="9" rx="1.5" fill="#475569" />
      <rect x="148" y="76" width="12" height="9" rx="1.5" fill="#475569" />
      <rect x="86" y="7" width="28" height="9" rx="2" fill="#475569" />

      {/* Shell. */}
      <rect x="6" y="14" width="188" height="64" rx="32" fill={`url(#shell-${id})`} />

      {/* Liquid. */}
      <g clipPath={`url(#body-${id})`}>
        <g className="fuel-level" style={{ transform: `translateY(${top}px)` }}>
          <path
            className="fuel-wave-slow"
            d="M0 2 Q25 -2 50 2 T100 2 T150 2 T200 2 T250 2 T300 2 T350 2 T400 2 V90 H0 Z"
            fill={fill}
            opacity="0.45"
          />
          <path
            className="fuel-wave"
            d="M0 0 Q25 -4 50 0 T100 0 T150 0 T200 0 T250 0 T300 0 T350 0 T400 0 V90 H0 Z"
            fill={`url(#liquid-${id})`}
          />
          <rect className="fuel-glint" x="14" y="3" width="172" height="1.5" rx="0.75" fill="#fff" opacity="0.3" />
        </g>
      </g>

      {/* Outline and the dashed inner line of the model. */}
      <rect x="6" y="14" width="188" height="64" rx="32" fill="none" stroke="#94a3b8" strokeOpacity="0.55" strokeWidth="1.5" />
      <line x1="22" y1="20" x2="178" y2="20" stroke="#cbd5e1" strokeOpacity="0.6" strokeDasharray="4 3" strokeWidth="1" />
    </svg>
  );
}
