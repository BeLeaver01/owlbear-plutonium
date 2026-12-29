import type { AbilityKey, AoeShape, DamageType } from '../types/dnd';

export const DAMAGE_TYPES: DamageType[] = [
  'acid',
  'bludgeoning',
  'cold',
  'fire',
  'force',
  'lightning',
  'necrotic',
  'piercing',
  'poison',
  'psychic',
  'radiant',
  'slashing',
  'thunder',
];
export const CONDITION_NAMES = [
  'Blinded',
  'Charmed',
  'Deafened',
  'Exhaustion',
  'Frightened',
  'Grappled',
  'Incapacitated',
  'Invisible',
  'Paralyzed',
  'Petrified',
  'Poisoned',
  'Prone',
  'Restrained',
  'Stunned',
  'Unconscious',
];
export const ABILITY_WORD_MAP: Record<string, AbilityKey> = {
  str: 'str',
  strength: 'str',
  dex: 'dex',
  dexterity: 'dex',
  con: 'con',
  constitution: 'con',
  int: 'int',
  intelligence: 'int',
  wis: 'wis',
  wisdom: 'wis',
  cha: 'cha',
  charisma: 'cha',
};

export function normalizeDamageType(raw?: string): DamageType | undefined {
  if (!raw) return undefined;
  const lower = raw.trim().toLowerCase();
  return DAMAGE_TYPES.find((d) => lower.includes(d));
}

export function normalizeCondition(raw?: string): string | undefined {
  if (!raw) return undefined;
  const lower = raw.toLowerCase();
  return CONDITION_NAMES.find((c) => lower.includes(c.toLowerCase()));
}

export const DAMAGE_WORDS = DAMAGE_TYPES.join('|');
export const ABILITY_WORDS = 'strength|dexterity|constitution|intelligence|wisdom|charisma|str|dex|con|int|wis|cha';

export interface DamageHit {
  dice: string;
  type: DamageType;
  index: number;
  /** "or 8 (1d10 + 3) … with two hands" is a choice, not extra damage. */
  alternative: boolean;
  joined: boolean;
}

/** Every damage amount in a plain sentence: "7 (2d4 + 2) slashing", "2d6 fire" or the flat "1 piercing damage". */
export function findDamage(plain: string): DamageHit[] {
  const re = new RegExp(
    `(?:(\\d+)\\s*\\(\\s*(\\d+d\\d+(?:\\s*[+-]\\s*\\d+)?)\\s*\\)|(\\d+d\\d+(?:\\s*[+-]\\s*\\d+)?)\\s*\\)?|\\b(\\d+))\\s+(?:extra\\s+)?(${DAMAGE_WORDS})\\b(\\s+damage)?`,
    'gi'
  );
  const hits: DamageHit[] = [];
  let m: RegExpExecArray | null;
  while ((m = re.exec(plain)) !== null) {
    const flat = m[4];
    if (flat && !m[6]) continue;
    const before = plain.slice(Math.max(0, m.index - 24), m.index).toLowerCase();
    if (flat && /reduce[sd]?\s+(?:the\s+)?(?:damage\s+)?by\s*$/.test(before)) continue;
    hits.push({
      dice: (m[2] || m[3] || flat).replace(/\s+/g, ''),
      type: m[5].toLowerCase() as DamageType,
      index: m.index,
      alternative: /\bor\s*$/.test(before),
      joined: /\b(?:plus|and)\s*(?:an extra\s*)?$/.test(before),
    });
  }
  return hits;
}

/** Area template written in either edition, e.g. "20-foot-radius Sphere" or "line that is 60 feet long". */
export function findArea(plain: string): { shape: AoeShape; sizeFt: number } | undefined {
  const text = plain.replace(/\s+/g, ' ').toLowerCase();
  const ft = '[\\s-]*(?:foot|feet|ft\\.?)[\\s-]*';
  const radius = text.match(
    new RegExp(`(\\d+)${ft}radius[\\s,-]*(?:\\d+${ft}(?:high|tall)[\\s,-]*)?(sphere|cylinder|emanation|circle)`)
  );
  if (radius) {
    return { shape: radius[2] === 'cylinder' ? 'cylinder' : 'sphere', sizeFt: Number(radius[1]) };
  }
  const long =
    text.match(new RegExp(`(\\d+)${ft}long[^.]{0,30}\\bline\\b`)) ||
    text.match(new RegExp(`\\bline\\b[^.]{0,30}?(\\d+)${ft}long`));
  if (long) return { shape: 'line', sizeFt: Number(long[1]) };
  const direct = text.match(new RegExp(`(\\d+)${ft}(sphere|cone|line|cube|cylinder|emanation)\\b`));
  if (direct) {
    return { shape: (direct[2] === 'emanation' ? 'sphere' : direct[2]) as AoeShape, sizeFt: Number(direct[1]) };
  }
  const chosen = text.match(new RegExp(`each creature[^.]{0,20}(?:in|within) a (\\d+)${ft}radius`));
  if (chosen) return { shape: 'sphere', sizeFt: Number(chosen[1]) };
  const after = text.match(/\b(sphere|cone|line|cube|cylinder)\b[^.]{0,20}?(\d+)[\s-]*(?:foot|feet|ft)/);
  if (after) return { shape: after[1] as AoeShape, sizeFt: Number(after[2]) };
  return undefined;
}

/** First condition named in the text, ignoring lines about immunity or ending it. */
export function firstCondition(text: string): string | undefined {
  const re = new RegExp(`\\b(${CONDITION_NAMES.join('|')})\\b`, 'gi');
  let m: RegExpExecArray | null;
  while ((m = re.exec(text)) !== null) {
    const before = text.slice(Math.max(0, m.index - 40), m.index).toLowerCase();
    if (/immun|(?:can't|cannot) be|ends? the|already|not |isn't|aren't/.test(before)) continue;
    return normalizeCondition(m[1]);
  }
  return undefined;
}
