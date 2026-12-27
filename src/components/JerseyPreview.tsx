import { getKitColor, type PlayerProfile } from '../../shared/multiplayer';

interface JerseyPreviewProps {
  profile: PlayerProfile;
  size?: 'sm' | 'md' | 'lg';
}

export function JerseyPreview({ profile, size = 'md' }: JerseyPreviewProps) {
  const kit = getKitColor(profile.kitId);
  const dims =
    size === 'sm' ? 'h-12 w-12' : size === 'lg' ? 'h-24 w-24' : 'h-16 w-16';
  const displayName = (profile.name || 'PLAYER').toUpperCase().slice(0, 10);

  return (
    <div className={`relative shrink-0 ${dims}`} aria-label={`${displayName} #${profile.number}`}>
      <svg viewBox="0 0 100 100" className="h-full w-full drop-shadow-[0_4px_10px_rgba(0,0,0,0.45)]">
        <defs>
          <linearGradient id={`kit-${kit.id}-${size}`} x1="0" y1="0" x2="1" y2="1">
            <stop offset="0%" stopColor={kit.primary} />
            <stop offset="100%" stopColor={kit.secondary} />
          </linearGradient>
        </defs>
        {/* Jersey silhouette */}
        <path
          d="M28 14 L38 14 C40 21 60 21 62 14 L72 14 L92 31 L81 47 L71 39 L71 90 L29 90 L29 39 L19 47 L8 31 Z"
          fill={`url(#kit-${kit.id}-${size})`}
          stroke="rgba(255,255,255,0.22)"
          strokeWidth="2"
          strokeLinejoin="round"
        />
        {/* Collar accent */}
        <path
          d="M38 14 C40 23 60 23 62 14"
          fill="none"
          stroke={kit.accent}
          strokeWidth="3.5"
          strokeLinecap="round"
        />
        {/* Subtle vertical center sheen */}
        <rect x="44" y="20" width="12" height="68" fill="rgba(255,255,255,0.08)" />
        {/* Player name on back */}
        <text
          x="50"
          y="39"
          textAnchor="middle"
          fill={kit.text}
          fontFamily="Barlow Condensed, sans-serif"
          fontWeight="700"
          fontSize={displayName.length > 8 ? '8.5' : '10'}
          letterSpacing="0.5"
        >
          {displayName}
        </text>
        {/* Big bold jersey number */}
        <text
          x="50"
          y="70"
          textAnchor="middle"
          fill={kit.text}
          fontFamily="Barlow Condensed, sans-serif"
          fontWeight="800"
          fontSize="34"
        >
          {profile.number || 10}
        </text>
      </svg>
    </div>
  );
}
