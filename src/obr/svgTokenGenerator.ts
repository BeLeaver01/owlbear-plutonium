import type { CreatureSize } from '../types/dnd';

export function sizeToGridCells(size: CreatureSize): number {
  switch (size) {
    case 'T':
      return 0.75;
    case 'S':
    case 'M':
      return 1;
    case 'L':
      return 2;
    case 'H':
      return 3;
    case 'G':
      return 4;
  }
}

const HOSTED_TOKEN_KEYS = [
  'dragon',
  'undead',
  'beast',
  'humanoid',
  'fey',
  'giant',
  'ooze',
  'monstrosity',
  'fiend',
] as const;

export function resolveTokenTypeKey(type: string, isPc?: boolean): string {
  if (isPc) return 'pc';
  const lower = type.toLowerCase();
  return HOSTED_TOKEN_KEYS.find((k) => lower.includes(k)) || 'default';
}

/**
 * Infers a raster MIME type accepted by Owlbear Rodeo's CanvasKit/Skia renderer.
 * Falls back to 'image/png' (never 'image/svg+xml').
 */
export function inferImageMime(url: string): string {
  const clean = url.split('?')[0].split('#')[0].toLowerCase();
  if (clean.endsWith('.webp')) return 'image/webp';
  if (clean.endsWith('.jpg') || clean.endsWith('.jpeg')) return 'image/jpeg';
  if (clean.endsWith('.gif')) return 'image/gif';
  return 'image/png';
}

/**
 * Returns a compact static HTTPS PNG token URL suitable for OBR.scene.items `buildImage`.
 * Uses raster PNG (not SVG) so Owlbear Rodeo's CanvasKit/Skia canvas renders reliably.
 */
export function getHostedTokenUrl(
  type: string,
  isPc?: boolean,
  baseUrl?: string
): string {
  const key = resolveTokenTypeKey(type, isPc);
  const rawBase =
    baseUrl ??
    (typeof import.meta !== 'undefined' && import.meta.env?.BASE_URL
      ? import.meta.env.BASE_URL
      : '/');
  const normBase = rawBase.endsWith('/') ? rawBase : `${rawBase}/`;
  const origin =
    typeof window !== 'undefined' && window.location?.origin
      ? window.location.origin
      : '';
  return `${origin}${normBase}tokens/${key}.png`;
}

const TYPE_STYLE: Record<string, { bg: string; ring: string; glyph: string }> = {
  dragon: { bg: '#7f1d1d', ring: '#f59e0b', glyph: 'DR' },
  undead: { bg: '#312e81', ring: '#a78bfa', glyph: 'UD' },
  beast: { bg: '#14532d', ring: '#4ade80', glyph: 'BT' },
  humanoid: { bg: '#1e3a8a', ring: '#38bdf8', glyph: 'HM' },
  fey: { bg: '#831843', ring: '#f472b6', glyph: 'FY' },
  giant: { bg: '#451a03', ring: '#fb923c', glyph: 'GT' },
  ooze: { bg: '#064e3b', ring: '#2dd4bf', glyph: 'OZ' },
  monstrosity: { bg: '#581c87', ring: '#c084fc', glyph: 'MN' },
  fiend: { bg: '#450a0a', ring: '#ef4444', glyph: 'FN' },
  pc: { bg: '#0f172a', ring: '#38bdf8', glyph: 'PC' },
  default: { bg: '#1e293b', ring: '#94a3b8', glyph: '5e' },
};

/**
 * Generates a crisp data-URI Vector SVG Token with type coloring, initials, and optional CR badge.
 * Used as Tier 3 fallback so token images never break from CORS or missing mirror files.
 */
export function generateSvgTokenDataUrl(options: {
  name: string;
  type: string;
  cr?: string;
  isPc?: boolean;
  accentColor?: string;
}): string {
  const key = options.isPc ? 'pc' : Object.keys(TYPE_STYLE).find((k) => options.type.toLowerCase().includes(k)) || 'humanoid';
  const style = TYPE_STYLE[key];
  const ring = options.accentColor || style.ring;
  const initials = options.name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((w) => w[0]?.toUpperCase() || '')
    .join('') || style.glyph;
  const shortName = options.name.length > 10 ? `${options.name.slice(0, 9)}…` : options.name;
  const crBadge = options.cr
    ? `<g transform="translate(60, 26)"><rect x="-18" y="-9" width="36" height="17" rx="8.5" fill="#0f172a" stroke="${ring}" stroke-width="1.8"/><text x="0" y="3" text-anchor="middle" font-family="system-ui,sans-serif" font-size="9.5" font-weight="700" fill="#f8fafc">CR${options.cr}</text></g>`
    : '';

  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 120 120">
    <defs>
      <radialGradient id="g" cx="35%" cy="30%" r="70%">
        <stop offset="0%" stop-color="${ring}" stop-opacity="0.38"/>
        <stop offset="100%" stop-color="${style.bg}" stop-opacity="1"/>
      </radialGradient>
    </defs>
    <circle cx="60" cy="60" r="54" fill="url(#g)" stroke="${ring}" stroke-width="5"/>
    <circle cx="60" cy="60" r="46" fill="none" stroke="rgba(255,255,255,0.18)" stroke-width="1.5"/>
    <text x="60" y="64" text-anchor="middle" font-family="system-ui,sans-serif" font-size="34" font-weight="800" fill="#f8fafc" letter-spacing="1">${initials}</text>
    <text x="60" y="88" text-anchor="middle" font-family="system-ui,sans-serif" font-size="10.5" font-weight="600" fill="#cbd5e1">${shortName}</text>
    ${crBadge}
  </svg>`;

  return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
}
