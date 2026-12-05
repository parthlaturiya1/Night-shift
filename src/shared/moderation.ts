import { MAX_HULL_NAME_LENGTH } from './config.ts';

const BLOCKED_TERMS = [
  'fuck',
  'shit',
  'bitch',
  'asshole',
  'bastard',
  'cunt',
  'dick',
  'cock',
  'pussy',
  'whore',
  'slut',
  'faggot',
  'fag',
  'nigger',
  'nigga',
  'retard',
  'kike',
  'chink',
  'spic',
  'tranny',
  'kill yourself',
  'kys',
  'nazi',
  'hitler',
];

export const STORM_NAME_FALLBACKS: readonly string[] = [
  'The Long Quiet',
  'Salt and Static',
  'Tide of Small Lamps',
  'Glass Horizon',
  'Iron Lantern',
  'Fog Over Bell Rock',
  'Cold Brass',
  'The Second Bell',
  'Ash on the Breakwater',
  'Drift of Grey Sparrows',
  'The Low Channel',
  'Lanterns at Low Water',
  'Heavy Weather North',
  'The Quiet Crossing',
  'Blue Rope and Pine',
  'Watch by the Teeth',
  'Still Harbor',
  'Rain on the Lens',
  'Pale Beacon',
  'Eastward Swell',
  'The Salt Watch',
  'Tallow and Brine',
  'Distant Buoy',
  'The Narrow Sound',
  'Shallows After Midnight',
  'White Foam at Three',
  'Copper Sky',
  'The Old Pier',
  'Wind Off the Spit',
  'Stone and Mist',
  'Slow Current',
  'Harbor Before Dawn',
  'Dark Water Line',
  'The Third Fog',
  'Quiet Rope',
  'Broken Wake',
  'Amber on Slate',
  'The Outer Reach',
  'Bells in the Drift',
  'Cold Tide Rising',
  'Sparrow Point',
  'The Lantern Glass',
  'Grey Sails Home',
  'Anchor and Cloud',
  'Night off the Shallows',
  'Deep Anchor',
  'Faint Wake',
  'North Pier Watch',
  'The Calm Between',
  'Sea Glass Dark',
  'Thin Fog Line',
  'Oil and Wick',
  'The Wet Stone',
  'Sounding Lead',
  'Far Breakwater',
  'Two Lights Out',
  'Winter Channel',
  'Salt on the Rail',
  'Lantern Drift',
  'High Water Bell',
  'The Black Buoy',
  'Last Ferry Home',
  'Gale of Quiet Things',
  'Starlight on Iron',
];

export function sanitizePlainText(raw: string): string {
  return raw
    .replace(/[\u0000-\u001f\u007f<>]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

export function validateStormName(raw: string): {
  ok: boolean;
  cleaned?: string;
  reason?: string;
} {
  const cleaned = sanitizePlainText(raw);
  if (cleaned.length < 3 || cleaned.length > 28) {
    return { ok: false, reason: 'Use between 3 and 28 characters.' };
  }
  if (/https?:\/\/|www\.|\.[a-z]{2,}\b/i.test(cleaned)) {
    return { ok: false, reason: 'Links are not allowed.' };
  }
  if (/(^|\s)[@/]?(?:u|r)\/|^@/i.test(cleaned) || /@/.test(cleaned)) {
    return { ok: false, reason: 'Mentions are not allowed.' };
  }
  const lettersOnly = cleaned.replace(/[^a-zA-Z]/g, '');
  if (lettersOnly.length >= 3 && cleaned === cleaned.toUpperCase()) {
    return { ok: false, reason: 'Avoid all-caps shouting.' };
  }
  const lower = cleaned.toLowerCase();
  const collapsed = lower.replace(/[^a-z0-9\s]/g, '');
  for (const term of BLOCKED_TERMS) {
    if (lower.includes(term) || collapsed.includes(term)) {
      return { ok: false, reason: 'That name cannot be posted.' };
    }
  }
  return { ok: true, cleaned };
}

export function validateKeeperHandle(raw: string): string {
  const cleaned = sanitizePlainText(raw).replace(/[^a-zA-Z0-9_-]/g, '');
  if (cleaned.length < 2) return 'keeper';
  return cleaned.slice(0, 18);
}

export function truncateHullName(raw: string): string {
  const cleaned = sanitizePlainText(raw);
  if (!cleaned) return '';
  if (cleaned.length <= MAX_HULL_NAME_LENGTH) return cleaned;
  return `${cleaned.slice(0, MAX_HULL_NAME_LENGTH - 1)}…`;
}
