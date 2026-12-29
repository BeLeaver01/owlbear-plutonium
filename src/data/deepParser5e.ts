import {
  enrichClassAutomation,
  enrichFeatAutomation,
  enrichMagicItemAutomation,
  enrichOptionalFeatureAutomation,
  enrichSpeciesAutomation,
  enrichSpellAutomation,
} from './automationParsers';
import { copyKey, resolve5eCopies, type MissingCopyBase } from './copyResolver';
import { getOfficialBookTitle, is2024SourceCode } from './sourceRegistry';
import { clean5eName, plain5eText } from './tagParser';
import { crToXp } from '../rules/encounterMath';
import type {
  AbilityKey,
  AnyEntity5e,
  AoeShape,
  AutoTriggerEffect,
  Background5e,
  Class5e,
  ClassName,
  Condition5e,
  CreatureSize,
  DamageType,
  Feat5e,
  FeatPrerequisite,
  Item5e,
  ItemCategory,
  ItemRarity,
  Monster5e,
  MonsterAction,
  OptionalFeature5e,
  Race5e,
  SkillKey,
  SourceEdition,
  Spell5e,
  Subclass5e,
  Table5e,
} from '../types/dnd';

export { resolve5eCopies } from './copyResolver';

const DAMAGE_TYPES: DamageType[] = [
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

const CONDITION_NAMES = [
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

const ABILITY_WORD_MAP: Record<string, AbilityKey> = {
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

const WORD_COUNT: Record<string, number> = {
  one: 1,
  two: 2,
  three: 3,
  four: 4,
  five: 5,
  a: 1,
  an: 1,
};

const SCHOOL_MAP: Record<string, Spell5e['school']> = {
  A: 'Abjuration',
  C: 'Conjuration',
  D: 'Divination',
  E: 'Enchantment',
  V: 'Evocation',
  I: 'Illusion',
  N: 'Necromancy',
  T: 'Transmutation',
  abjuration: 'Abjuration',
  conjuration: 'Conjuration',
  divination: 'Divination',
  enchantment: 'Enchantment',
  evocation: 'Evocation',
  illusion: 'Illusion',
  necromancy: 'Necromancy',
  transmutation: 'Transmutation',
};

export const KNOWN_2024_SOURCES = new Set(['XPHB', 'XMM', 'XDMG', 'XScreen', 'XUA', 'FRHoF', 'FRAiF', 'EFA', 'RHW', 'AU', 'WoW', 'ABH', 'NF', 'LFL']);

export function detectEdition(source: string, isHomebrew?: boolean): SourceEdition {
  if (isHomebrew) return 'homebrew';
  if (is2024SourceCode(source)) return '2024';
  return '2014';
}

export function slugifyId(prefix: string, source: string, name: string): string {
  const s = source.toLowerCase().replace(/[^a-z0-9]+/g, '-');
  const n = name.toLowerCase().replace(/[^a-z0-9]+/g, '-').slice(0, 48);
  return `${prefix}-${s}-${n}`;
}

/**
 * Recursively flattens 5e.tools nested `entries` (strings, lists, tables, insets, named blocks)
 * while preserving inline `{@hit}`, `{@damage}`, `{@dc}`, `{@condition}` tags.
 */
export function flatten5eEntries(entries: unknown): string {
  if (entries === undefined || entries === null || entries === false) return '';
  if (typeof entries === 'string') return entries;
  if (typeof entries === 'number') return String(entries);
  if (Array.isArray(entries)) {
    return entries.map(flatten5eEntries).filter(Boolean).join('\n');
  }
  if (typeof entries === 'object') {
    const obj = entries as Record<string, unknown>;
    const header = typeof obj.name === 'string' ? `${obj.name}: ` : '';
    if (Array.isArray(obj.items)) {
      const items = obj.items.map(flatten5eEntries).filter(Boolean).map((i) => `• ${i}`);
      return [header.trim(), ...items].filter(Boolean).join('\n');
    }
    if (obj.type === 'table' && Array.isArray(obj.rows)) {
      const labels = Array.isArray(obj.colLabels) ? [obj.colLabels.map(flatten5eEntries).join(' | ')] : [];
      const caption = typeof obj.caption === 'string' ? [obj.caption] : [];
      const rows = (obj.rows as unknown[]).map((r) => {
        const cells = Array.isArray(r) ? r : ((r as Record<string, unknown>)?.row as unknown[]) || [r];
        return cells.map(flatten5eEntries).join(' | ');
      });
      return [...caption, ...labels, ...rows].join('\n');
    }
    if (obj.type === 'cell') {
      const roll = obj.roll as { min?: number; max?: number; exact?: number } | undefined;
      if (roll) return roll.exact !== undefined ? String(roll.exact) : `${roll.min}-${roll.max}`;
    }
    if (obj.type === 'bonus' || obj.type === 'bonusSpeed') return `+${obj.value}`;
    const body = flatten5eEntries(obj.entries ?? obj.entry ?? '');
    return `${header}${body}`.trim();
  }
  return '';
}

function normalizeDamageType(raw?: string): DamageType | undefined {
  if (!raw) return undefined;
  const lower = raw.trim().toLowerCase();
  return DAMAGE_TYPES.find((d) => lower.includes(d));
}

function normalizeCondition(raw?: string): string | undefined {
  if (!raw) return undefined;
  const lower = raw.toLowerCase();
  return CONDITION_NAMES.find((c) => lower.includes(c.toLowerCase()));
}

const DAMAGE_WORDS = DAMAGE_TYPES.join('|');
const ABILITY_WORDS = 'strength|dexterity|constitution|intelligence|wisdom|charisma|str|dex|con|int|wis|cha';

interface DamageHit {
  dice: string;
  type: DamageType;
  index: number;
  /** "or 8 (1d10 + 3) … with two hands" is a choice, not extra damage. */
  alternative: boolean;
  joined: boolean;
}

/** Every damage amount in a plain sentence: "7 (2d4 + 2) slashing", "2d6 fire" or the flat "1 piercing damage". */
function findDamage(plain: string): DamageHit[] {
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
function firstCondition(text: string): string | undefined {
  const re = new RegExp(`\\b(${CONDITION_NAMES.join('|')})\\b`, 'gi');
  let m: RegExpExecArray | null;
  while ((m = re.exec(text)) !== null) {
    const before = text.slice(Math.max(0, m.index - 40), m.index).toLowerCase();
    if (/immun|(?:can't|cannot) be|ends? the|already|not |isn't|aren't/.test(before)) continue;
    return normalizeCondition(m[1]);
  }
  return undefined;
}

/**
 * Parses 5e.tools or plain prose action/spell text into structured combat automation fields:
 * attackBonus, attackType, damageDice/Type, secondary damage, recharge, save DC/ability,
 * halfOnSave, AoE template, autoTriggers (on-hit save + condition + repeat save), and multiattackRefs.
 * Understands 2014 wording ("Melee Weapon Attack: +7 to hit") and 2024 wording
 * ("Melee Attack Roll: +7", "Dexterity Saving Throw: DC 21", "Success: Half damage").
 */
export function extractActionAutomation(
  name: string,
  desc: string,
  allActionNames: string[] = []
): Partial<MonsterAction> {
  const out: Partial<MonsterAction> = {};
  const plain = plain5eText(desc);
  const plainName = plain5eText(name);
  const label = clean5eName(name).replace(/\s*\([^)]*\)\s*$/, '') || clean5eName(name);
  const slug = label.toLowerCase().replace(/[^a-z0-9]+/g, '-');

  // Recharge ("Fire Breath (Recharge 5-6)", "{@recharge 5}") and limited uses ("(2/Day)")
  const recharge = `${plainName}\n${plain}`.match(/\(?Recharge\s+(\d)(?:\s*[–-]\s*6)?/i);
  if (recharge) {
    out.recharge = recharge[1] === '6' ? '6' : `${recharge[1]}-6`;
    out.uses = { current: 1, max: 1, reset: 'recharge' };
  } else {
    const perDay = plainName.match(/(\d+)\s*\/\s*day/i);
    if (perDay) out.uses = { current: Number(perDay[1]), max: Number(perDay[1]), reset: 'long' };
    else if (/recharges? after a short/i.test(plainName)) out.uses = { current: 1, max: 1, reset: 'short' };
  }

  // Attack type and bonus
  const isSpellcastingBlock = /spell save DC|to hit with spell attacks/i.test(plain);
  if (!isSpellcastingBlock) {
    if (/(?:melee|ranged)(?: or ranged)? spell attack/i.test(plain)) out.attackType = 'spell';
    else if (/melee (?:or ranged )?(?:weapon )?attack(?: roll)?:/i.test(plain) || /melee (?:weapon attack|attack roll)/i.test(plain)) {
      out.attackType = 'melee';
    } else if (/ranged (?:weapon )?attack(?: roll)?:/i.test(plain) || /ranged (?:weapon attack|attack roll)/i.test(plain)) {
      out.attackType = 'ranged';
    } else if (/spell attack/i.test(plain)) out.attackType = 'spell';

    const hit = plain.match(/attack(?: roll)?:\s*([+-]\d+)/i) || plain.match(/([+-]?\d+)\s+to\s+hit/i);
    if (hit) {
      out.attackBonus = Number(hit[1]);
      if (!out.attackType) out.attackType = 'melee';
    }
  }

  const reach = plain.match(/(?:reach|range)\s+(\d+(?:\/\d+)?\s*ft)/i);
  if (reach) out.reachOrRange = reach[1];

  const area = findArea(plain);
  if (area) out.aoe = area;

  // Saving throw: 2024 "Dexterity Saving Throw: DC 21", 2014 "DC 21 Dexterity saving throw"
  const dcFirst = plain.match(new RegExp(`DC\\s+(\\d+)\\s+(${ABILITY_WORDS})\\s+sav`, 'i'));
  const abilityFirst = plain.match(new RegExp(`\\b(${ABILITY_WORDS})\\s+sav(?:e|ing throw)[^.]{0,20}?DC\\s+(\\d+)`, 'i'));
  const save = dcFirst
    ? { dc: Number(dcFirst[1]), ability: ABILITY_WORD_MAP[dcFirst[2].toLowerCase()], index: dcFirst.index! }
    : abilityFirst
      ? { dc: Number(abilityFirst[2]), ability: ABILITY_WORD_MAP[abilityFirst[1].toLowerCase()], index: abilityFirst.index! }
      : undefined;

  // Damage. For attacks, amounts after the saving throw belong to the save, not to the hit.
  const damage = findDamage(plain).filter((d) => !d.alternative);
  const isAttack = out.attackBonus !== undefined;
  const hitDamage = isAttack && save ? damage.filter((d) => d.index < save.index) : damage;
  const saveDamage = isAttack && save ? damage.find((d) => d.index > save.index) : undefined;
  if (hitDamage.length > 0) {
    out.damageDice = hitDamage[0].dice;
    out.damageType = hitDamage[0].type;
    const extra = hitDamage[1];
    if (extra && isAttack) {
      out.secondaryDamageDice = extra.dice;
      out.secondaryDamageType = extra.type;
    } else if (extra?.joined && extra.index - hitDamage[0].index < 80) {
      // "4d6 fire damage and 4d6 radiant damage" shares one saving throw, so roll it as one total.
      out.damageDice = `${hitDamage[0].dice}+${extra.dice}`;
    }
  }

  if (save && save.dc > 0 && save.ability) {
    const outcome = plain.slice(save.index);
    const onFailure = outcome.split(/\bSuccess:/)[0];
    const halfOnSave = /half\s+as\s+much\s+damage|half\s+(?:the\s+)?damage/i.test(outcome);
    const condition = firstCondition(onFailure) || (isAttack ? undefined : firstCondition(plain));
    const trigger: AutoTriggerEffect = {
      id: `trig-${slug}-${save.ability}`,
      name: `${label} (${save.ability.toUpperCase()} Save)`,
      timing: isAttack ? 'on_hit' : 'on_cast',
      checkType: 'save',
      ability: save.ability,
      dc: save.dc,
      damageDice: isAttack ? saveDamage?.dice : out.damageDice,
      damageType: isAttack ? saveDamage?.type : out.damageType,
      halfOnSuccess: halfOnSave,
      conditionOnFail: condition,
      conditionDuration: condition ? durationInRounds(onFailure) : undefined,
      repeatSaveEndOfTurn: /end of each of its turns|repeats? the (?:saving throw|save)/i.test(outcome),
    };
    if (isAttack) {
      out.autoTriggers = [trigger];
    } else {
      out.saveAbility = save.ability;
      out.saveDc = save.dc;
      out.halfOnSave = halfOnSave;
      if (condition) out.autoTriggers = [trigger];
    }
  }

  // 2024 stat blocks apply some conditions on a hit without any save.
  if (isAttack) {
    const hitText = plain.slice(Math.max(0, plain.search(/\bHit:/i)), save ? save.index : undefined);
    const has = hitText.match(new RegExp(`(?:has|have|is|target is) (?:the )?(${CONDITION_NAMES.join('|')})\\b`, 'i'));
    if (has && !/if the target is (?:already )?$/i.test(hitText.slice(0, has.index! + 3))) {
      const escape = plain.match(/escape DC (\d+)/i);
      out.conditionOnHit = {
        name: normalizeCondition(has[1])!,
        escapeDc: escape ? Number(escape[1]) : undefined,
      };
    }
  }

  // Multiattack: which of the listed actions are rolled, and how often
  if (/^multiattack\b/i.test(label) && allActionNames.length > 0) {
    // "It can replace one attack with a use of Fire Breath" is optional, so it is not rolled automatically.
    const text = plain
      .split(/(?<=[.!])\s+/)
      .filter((s) => !/\breplace\b|\bin place of\b|\binstead of\b/i.test(s))
      .join(' ')
      .toLowerCase();
    const refs: string[] = [];
    const candidates = allActionNames.filter((n) => !/^multiattack\b/i.test(n.trim()));
    const choice = text.match(/\b(two|three|four|five|\d+) attacks?,? using ([^.]+?)(?: in any combination)?(?:\.|$)/);
    const base = (cand: string) => clean5eName(cand).replace(/\s*\([^)]*\)/g, '').trim().toLowerCase();
    if (choice) {
      const pick = candidates.find((c) => base(c).length >= 3 && choice[2].includes(base(c)));
      if (pick) for (let i = 0; i < (WORD_COUNT[choice[1]] ?? Number(choice[1])); i++) refs.push(pick);
    }
    if (refs.length === 0) {
      for (const cand of candidates) {
        const word = base(cand);
        if (word.length < 3) continue;
        const stem = word.replace(/s$/, '').replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
        const counted = text.match(
          new RegExp(`\\b(one|two|three|four|five|a|an|\\d+)\\s+(?:with\\s+(?:its|his|her|their)\\s+)?${stem}s?\\b`, 'i')
        );
        if (counted) {
          const count = WORD_COUNT[counted[1].toLowerCase()] ?? (Number(counted[1]) || 1);
          for (let i = 0; i < Math.min(5, count); i++) refs.push(cand);
        } else if (new RegExp(`\\b${stem}s?\\b`, 'i').test(text)) {
          refs.push(cand);
        }
      }
    }
    if (refs.length > 0) out.multiattackRefs = refs;
  }

  return out;
}

/** "for 1 minute" → 10 rounds, "for 1 hour" → 600 rounds. */
function durationInRounds(text: string): number | undefined {
  const m = text.match(/\bfor (\d+|one) (round|minute|hour)/i);
  if (m) return roundsFor(m[1].toLowerCase() === 'one' ? 1 : Number(m[1]), m[2]);
  if (/until the (?:start|end) of (?:its|the target's|their|the [\w\s]+'s) next turn/i.test(text)) return 1;
  return undefined;
}

function roundsFor(amount: number, unit: string): number | undefined {
  const perUnit: Record<string, number> = { round: 1, minute: 10, hour: 600, day: 14400 };
  const each = perUnit[unit.toLowerCase().replace(/s$/, '')];
  return each ? amount * each : undefined;
}

function parse5ePrerequisite(raw: unknown): FeatPrerequisite | undefined {
  if (!Array.isArray(raw) || raw.length === 0) return undefined;
  const first = raw[0] as Record<string, unknown>;
  const out: FeatPrerequisite = { text: '' };
  const parts: string[] = [];

  if (typeof first.level === 'number') {
    out.minLevel = first.level;
    parts.push(`Level ${first.level}+`);
  } else if (first.level && typeof first.level === 'object') {
    const lv = Number((first.level as Record<string, unknown>).level);
    if (!Number.isNaN(lv)) {
      out.minLevel = lv;
      parts.push(`Level ${lv}+`);
    }
  }

  if (Array.isArray(first.ability)) {
    const abMap: Partial<Record<AbilityKey, number>> = {};
    for (const abObj of first.ability as Record<string, number>[]) {
      for (const [k, v] of Object.entries(abObj)) {
        const ak = ABILITY_WORD_MAP[k.toLowerCase()];
        if (ak) {
          abMap[ak] = Number(v);
          parts.push(`${ak.toUpperCase()} ${v}+`);
        }
      }
    }
    if (Object.keys(abMap).length > 0) out.abilities = abMap;
  }

  if (first.spellcasting || first.spellcasting2020 || first.pactMagic) {
    out.spellcasting = true;
    parts.push('Spellcasting / Pact Magic');
  }

  if (Array.isArray(first.proficiency)) {
    const armor = (first.proficiency as Record<string, string>[])
      .map((p) => p.armor)
      .filter(Boolean)[0];
    if (armor) {
      out.armorProficiency = armor;
      parts.push(`${armor} Armor Proficiency`);
    }
  }

  if (Array.isArray(first.race)) {
    out.races = (first.race as Record<string, string>[]).map((r) => r.name).filter(Boolean);
    if (out.races.length) parts.push(`Race: ${out.races.join(' / ')}`);
  }

  if (typeof first.other === 'string') parts.push(first.other);
  out.text = parts.join(' • ') || 'Special';
  return out;
}

export type SpellSourcesMap = Record<
  string,
  Record<string, { class?: { name: string; source?: string }[]; subclass?: { subclass?: { name: string } }[] }>
>;

export interface Full5eToolsBundle {
  _meta?: { sources?: { json?: string; full?: string; authors?: string[] }[] };
  monster?: Record<string, unknown>[];
  spell?: Record<string, unknown>[];
  item?: Record<string, unknown>[];
  baseitem?: Record<string, unknown>[];
  class?: Record<string, unknown>[];
  subclass?: Record<string, unknown>[];
  classFeature?: Record<string, unknown>[];
  subclassFeature?: Record<string, unknown>[];
  race?: Record<string, unknown>[];
  subrace?: Record<string, unknown>[];
  background?: Record<string, unknown>[];
  feat?: Record<string, unknown>[];
  optionalfeature?: Record<string, unknown>[];
  table?: Record<string, unknown>[];
  condition?: Record<string, unknown>[];
  entities?: AnyEntity5e[];
}

const SKILL_KEYS: SkillKey[] = [
  'acrobatics', 'animal handling', 'arcana', 'athletics', 'deception', 'history', 'insight', 'intimidation',
  'investigation', 'medicine', 'nature', 'perception', 'performance', 'persuasion', 'religion', 'sleight of hand',
  'stealth', 'survival',
];

const asRecord = (value: unknown): Record<string, unknown> =>
  value && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, unknown>) : {};
const asList = (value: unknown): unknown[] => (value === undefined || value === null ? [] : Array.isArray(value) ? value : [value]);
/** 5e.tools codes may carry a source: "F|XPHB" → "F". */
const codeOf = (value: unknown): string => String(value ?? '').split('|')[0].trim();
const titleCase = (s: string): string =>
  s
    .replace(/(^|[\s(-])([a-z])/g, (_, a: string, b: string) => a + b.toUpperCase())
    .replace(/(\s)(Of|And|The|From|To|With|A|An|In|On|Or)(?=\s)/g, (_, a: string, b: string) => a + b.toLowerCase());

/** Reads 5e.tools skill lists: fixed skills plus "choose N from" / "any N". */
function parseSkillBlock(raw: unknown): { fixed: SkillKey[]; choice?: { count: number; from: SkillKey[] } } {
  const first = asRecord(asList(raw)[0]);
  const fixed: SkillKey[] = [];
  let choice: { count: number; from: SkillKey[] } | undefined;
  for (const [key, value] of Object.entries(first)) {
    if (key === 'choose') {
      const ch = asRecord(value);
      const from = asList(ch.from).map((s) => String(s).toLowerCase() as SkillKey).filter((s) => SKILL_KEYS.includes(s));
      choice = { count: Number(ch.count ?? 1), from: from.length > 0 ? from : [...SKILL_KEYS] };
    } else if (key === 'any' || key === 'anySkill') {
      choice = { count: Number(value) || 1, from: [...SKILL_KEYS] };
    } else if (value && SKILL_KEYS.includes(key as SkillKey)) {
      fixed.push(key as SkillKey);
    }
  }
  return { fixed, choice };
}

function parseDamageList(arr: unknown, key: 'resist' | 'immune' | 'vulnerable'): DamageType[] {
  const out = new Set<DamageType>();
  for (const el of asList(arr)) {
    if (typeof el === 'string') {
      const dt = normalizeDamageType(el);
      if (dt) out.add(dt);
    } else {
      for (const dt of parseDamageList(asRecord(el)[key], key)) out.add(dt);
    }
  }
  return Array.from(out);
}

function parseConditionList(arr: unknown): string[] {
  const out = new Set<string>();
  for (const el of asList(arr)) {
    if (typeof el === 'string') out.add(normalizeCondition(el) || titleCase(el));
    else for (const c of parseConditionList(asRecord(el).conditionImmune)) out.add(c);
  }
  return Array.from(out);
}

/** Reads the separate `spellcasting` blocks of a stat block (slots, at will, N/day). */
function parseSpellcasting(raw: unknown): Monster5e['spellcasting'] {
  const blocks = asList(raw).map(asRecord);
  if (blocks.length === 0) return undefined;
  const spells: string[] = [];
  const slots: Record<number, number> = {};
  const dailyUses: Record<string, number> = {};
  let dc = 0;
  let attackBonus: number | undefined;
  let ability: AbilityKey | undefined;
  const spellName = (s: unknown): string => {
    const text = typeof s === 'string' ? s : String(asRecord(s).entry || '');
    const tag = text.match(/\{@spell ([^}|]+)/i);
    return titleCase((tag ? tag[1] : plain5eText(text)).replace(/\s*\(.*$/, '').trim());
  };
  const add = (list: unknown, uses?: number) => {
    for (const s of asList(list)) {
      const n = spellName(s);
      if (!n) continue;
      if (!spells.includes(n)) spells.push(n);
      if (uses) dailyUses[n.toLowerCase()] = uses;
    }
  };
  for (const block of blocks) {
    const text = plain5eText(flatten5eEntries(block.headerEntries));
    dc = dc || Number(text.match(/DC\s+(\d+)/i)?.[1] || 0);
    const hit = text.match(/([+-]\d+)\s+to hit/i);
    if (hit && attackBonus === undefined) attackBonus = Number(hit[1]);
    const abWord = String(block.ability || text.match(new RegExp(`\\b(${ABILITY_WORDS})\\b`, 'i'))?.[1] || '').toLowerCase();
    ability = ability || ABILITY_WORD_MAP[abWord];
    add(block.will);
    add(block.constant);
    add(block.ritual);
    for (const group of ['daily', 'rest', 'weekly', 'charges']) {
      for (const [k, list] of Object.entries(asRecord(block[group]))) add(list, parseInt(k, 10) || 1);
    }
    for (const [lv, info] of Object.entries(asRecord(block.spells))) {
      const level = asRecord(info);
      add(level.spells);
      if (Number(level.slots) > 0) slots[Number(lv)] = Number(level.slots);
    }
  }
  if (spells.length === 0) return undefined;
  return {
    ability: ability || 'cha',
    dc: dc || 10,
    attackBonus: attackBonus ?? Math.max(0, dc - 8),
    spells,
    slots: Object.keys(slots).length > 0 ? slots : undefined,
    dailyUses: Object.keys(dailyUses).length > 0 ? dailyUses : undefined,
  };
}

export function parseMonster5e(
  raw: Record<string, unknown>,
  options: { baseUrl?: string; isHomebrew?: boolean } = {}
): Monster5e {
  const name = String(raw.name || 'Unknown Creature');
  const source = String(raw.source || (options.isHomebrew ? 'HB' : 'MM'));
  const edition = detectEdition(source, options.isHomebrew);
  const hpObj = asRecord(raw.hp);
  const sizes = asList(raw.size);
  const typeRaw = typeof raw.type === 'string' ? raw.type : asRecord(raw.type).type;
  const type =
    typeof typeRaw === 'string' ? typeRaw : asList(asRecord(typeRaw).choose).map(String).join(' or ') || 'Humanoid';
  const crObj = asRecord(raw.cr);
  const cr = typeof raw.cr === 'string' || typeof raw.cr === 'number' ? String(raw.cr) : crObj.cr ? String(crObj.cr) : '0';
  const xp = Number(crObj.xp) || crToXp(cr);

  const acFirst = asList(raw.ac)[0];
  const acObj = asRecord(acFirst);
  const ac = typeof acFirst === 'number' ? acFirst : Number(acObj.ac) || Number(String(acObj.special || '').match(/\d+/)?.[0]) || 10;
  const acNotes = plain5eText(asList(acObj.from).map(String).join(', ')) || undefined;

  const speed = (() => {
    if (typeof raw.speed === 'string') return raw.speed;
    if (typeof raw.speed === 'number') return `${raw.speed} ft`;
    const parts: string[] = [];
    for (const [k, v] of Object.entries(asRecord(raw.speed))) {
      const n = typeof v === 'number' ? v : Number(asRecord(v).number);
      if (Number.isFinite(n) && typeof v !== 'boolean') parts.push(k === 'walk' ? `${n} ft` : `${k} ${n} ft`);
    }
    return parts.join(', ') || '30 ft';
  })();

  const listOf = (key: string) => asList(raw[key]).map(asRecord);
  const allActionNames = listOf('action').map((a) => clean5eName(String(a.name || ''))).filter(Boolean);
  const mapAll = (key: string, category: MonsterAction['category'], offset = 0): MonsterAction[] =>
    listOf(key).map((a, i) => {
      const rawName = String(a.name || (category === 'trait' ? 'Trait' : 'Action'));
      const aName = clean5eName(rawName);
      const description = flatten5eEntries(a.entries);
      return {
        id: `${slugifyId('act', source, `${name}-${aName}`)}-${offset + i}`,
        name: aName,
        category,
        description,
        ...extractActionAutomation(rawName, description, allActionNames),
      };
    });

  const saves: Partial<Record<AbilityKey, number>> = {};
  for (const [k, v] of Object.entries(asRecord(raw.save))) {
    const ak = ABILITY_WORD_MAP[k.toLowerCase()];
    if (ak && Number.isFinite(Number(v))) saves[ak] = Number(v);
  }
  const skills: Partial<Record<SkillKey, number>> = {};
  for (const [k, v] of Object.entries(asRecord(raw.skill))) {
    const key = k.toLowerCase() as SkillKey;
    if (SKILL_KEYS.includes(key) && Number.isFinite(Number(v))) skills[key] = Number(v);
  }

  const legendary = [...mapAll('legendary', 'legendary'), ...mapAll('mythic', 'legendary', 100)];
  const bonus = mapAll('bonus', 'bonus');
  const reactions = mapAll('reaction', 'reaction');
  const spellTraits: MonsterAction[] = listOf('spellcasting').map((b, i) => ({
    id: `${slugifyId('act', source, `${name}-spellcasting`)}-${i}`,
    name: clean5eName(String(b.name || 'Spellcasting')),
    category: 'trait',
    description: flatten5eEntries(b.headerEntries),
  }));

  return {
    id: slugifyId('mon', source, name),
    name,
    category: 'monster',
    source,
    edition,
    isHomebrew: options.isHomebrew,
    size: (String(sizes[0] || 'M') as CreatureSize) || 'M',
    type,
    alignment: Array.isArray(raw.alignment) ? raw.alignment.filter((a) => typeof a === 'string').join('') : 'Unaligned',
    ac,
    acNotes,
    hp: Number(hpObj.average) || Number(String(hpObj.special ?? '').match(/\d+/)?.[0]) || 10,
    hpFormula: String(hpObj.formula || hpObj.special || '2d8'),
    speed,
    abilities: {
      str: Number(raw.str ?? 10),
      dex: Number(raw.dex ?? 10),
      con: Number(raw.con ?? 10),
      int: Number(raw.int ?? 10),
      wis: Number(raw.wis ?? 10),
      cha: Number(raw.cha ?? 10),
    },
    saves: Object.keys(saves).length ? saves : undefined,
    skills: Object.keys(skills).length ? skills : undefined,
    resist: parseDamageList(raw.resist, 'resist'),
    immune: parseDamageList(raw.immune, 'immune'),
    vulnerable: parseDamageList(raw.vulnerable, 'vulnerable'),
    conditionImmune: raw.conditionImmune ? parseConditionList(raw.conditionImmune) : undefined,
    senses: Array.isArray(raw.senses) ? raw.senses.join(', ') : undefined,
    languages: Array.isArray(raw.languages) ? raw.languages.join(', ') : undefined,
    cr,
    xp,
    legendaryMax: legendary.length > 0 ? Number(raw.legendaryActions) || 3 : undefined,
    tokenUrl: options.baseUrl
      ? `${options.baseUrl.replace(/\/$/, '')}/img/bestiary/tokens/${encodeURIComponent(source)}/${encodeURIComponent(name)}.webp`
      : undefined,
    traits: [...mapAll('trait', 'trait'), ...spellTraits],
    actions: mapAll('action', 'action'),
    bonusActions: bonus.length ? bonus : undefined,
    reactions: reactions.length ? reactions : undefined,
    legendaryActions: legendary.length ? legendary : undefined,
    spellcasting: parseSpellcasting(raw.spellcasting),
  };
}

export function parseSpell5e(
  raw: Record<string, unknown>,
  options: { spellSourcesMap?: SpellSourcesMap; isHomebrew?: boolean } = {}
): Spell5e {
  const name = String(raw.name || 'Unknown Spell');
  const source = String(raw.source || (options.isHomebrew ? 'HB' : 'PHB'));
  const edition = detectEdition(source, options.isHomebrew);
  const description = flatten5eEntries(raw.entries);
  const higherLevel = flatten5eEntries(raw.entriesHigherLevel);
  const plain = plain5eText(description);
  const level = Number(raw.level ?? 0);

  // Resolve classes from raw.classes OR spells/sources.json map!
  let classes: ClassName[] = [];
  let subclassAccess: string[] = [];
  if (Array.isArray(raw.classes)) {
    classes = raw.classes as ClassName[];
  } else if (raw.classes && typeof raw.classes === 'object') {
    const cls = raw.classes as Record<string, unknown>;
    classes = [...asList(cls.fromClassList), ...asList(cls.fromClassListVariant)]
      .map((c) => String(asRecord(c).name || '') as ClassName)
      .filter(Boolean);
  }
  const srcLookup = options.spellSourcesMap?.[source]?.[name];
  if (srcLookup?.class && classes.length === 0) {
    classes = srcLookup.class.map((c) => c.name as ClassName).filter(Boolean);
  }
  if (srcLookup?.subclass) {
    subclassAccess = Array.from(
      new Set(srcLookup.subclass.map((sc) => sc.subclass?.name).filter(Boolean) as string[])
    );
  }

  const time = asRecord(asList(raw.time)[0]);
  const unit = String(time.unit || 'action');
  const unitLabel = unit === 'bonus' ? 'Bonus Action' : titleCase(unit);
  const castingTime = `${Number(time.number) || 1} ${unitLabel}`;
  const durationList = asList(raw.duration).map(asRecord);
  const concentration = durationList.some((d) => Boolean(d.concentration));
  const first = durationList[0] || {};
  const timed = asRecord(first.duration);
  const amount = Number(timed.amount) || 0;
  const durationText =
    first.type === 'timed' && amount
      ? `${amount} ${timed.type}${amount > 1 ? 's' : ''}`
      : first.type === 'permanent'
        ? 'Until dispelled'
        : first.type === 'special'
          ? 'Special'
          : 'Instantaneous';
  const durationRounds = first.type === 'timed' && amount ? roundsFor(amount, String(timed.type)) : undefined;

  const rangeObj = asRecord(raw.range);
  const dist = asRecord(rangeObj.distance);
  const selfArea = ['cone', 'line', 'cube', 'sphere', 'hemisphere', 'radius', 'emanation', 'cylinder'].includes(String(rangeObj.type));
  const distUnit = dist.type === 'feet' ? 'ft' : String(dist.type || '');
  const range = selfArea ? 'Self' : dist.amount ? `${dist.amount} ${distUnit}` : titleCase(String(dist.type || 'self'));

  const auto = extractActionAutomation(name, description);
  const saveWord = String(asList(raw.savingThrow)[0] || '').toLowerCase();
  const textSave = plain.match(new RegExp(`\\b(${ABILITY_WORDS})\\s+saving throw`, 'i'))?.[1]?.toLowerCase();
  const saveAbility = ABILITY_WORD_MAP[saveWord] || auto.saveAbility || (textSave && /\b(?:must|makes?|succeed)\b/i.test(plain) ? ABILITY_WORD_MAP[textSave] : undefined);
  const attackCode = codeOf(asList(raw.spellAttack)[0]).toUpperCase();
  const attackType =
    attackCode === 'M' ? 'melee' : attackCode === 'R' ? 'ranged' : (plain.match(/\bmakes? [^.]{0,30}?(melee|ranged) spell attack/i)?.[1].toLowerCase() as 'melee' | 'ranged' | undefined);

  // Healing: "regains 1d8 + your spellcasting ability modifier" or a flat "regains 70 hit points"
  const heal =
    plain.match(/regains?\s+(?:a number of\s+)?hit points\s+equal to\s+(\d+d\d+(?:\s*\+\s*\d+)?|\d+)(\s*(?:\+|plus)\s*your spellcasting ability modifier)?/i) ||
    plain.match(/regains?\s+(\d+d\d+(?:\s*\+\s*\d+)?|\d+)(\s*(?:\+|plus)\s*your spellcasting ability modifier)?\s+hit\s+points/i);

  // Higher slots: the {@scaledamage base|levels|step} tag, else "increases by 1d6 for each slot level above 3rd"
  const scaleTag = higherLevel.match(/\{@scale(?:damage|dice)\s+([^|}]+)\|([^|}]+)\|([^|}]+)/i);
  const plainHigher = plain5eText(higherLevel);
  const scaleText = plainHigher.match(/increases? by (\d+d\d+(?:\s*\+\s*\d+)?|\d+)\b[^.]*?\bfor (every|each)( two)?/i);
  const scales = level > 0 && (scaleTag || scaleText);
  const everyTwo = /for (?:every|each) two (?:spell )?slot levels/i.test(plainHigher);

  const cantripDice: Record<number, string> = {};
  if (level === 0) {
    const scaling = asRecord(asRecord(asList(raw.scalingLevelDice)[0]).scaling);
    for (const [lv, dice] of Object.entries(scaling)) {
      if (/^\d+d\d+$/.test(String(dice))) cantripDice[Number(lv)] = String(dice);
    }
  }

  const failText = plain.split(/saving throw/i).slice(1).join(' ').split(/on a success/i)[0];
  const conditionOnFail =
    saveAbility || attackType
      ? normalizeCondition(asList(raw.conditionInflict).map(String)[0]) || (saveAbility ? firstCondition(failText) : undefined)
      : undefined;
  const repeats = /end of each of its turns|repeats? the (?:saving throw|save)/i.test(plain);
  const damageDice = heal ? undefined : auto.damageDice || cantripDice[1];
  const upcastDice =
    scales && (damageDice || heal) ? (scaleTag ? scaleTag[3] : scaleText![1]).replace(/\s+/g, '') : undefined;

  return enrichSpellAutomation({
    id: slugifyId('sp', source, name),
    name,
    category: 'spell',
    source,
    edition,
    isHomebrew: options.isHomebrew,
    level,
    school: SCHOOL_MAP[String(raw.school || 'V')] || 'Evocation',
    castingTime,
    range,
    components: raw.components ? Object.keys(asRecord(raw.components)).join(', ').toUpperCase() : 'V, S',
    duration: `${concentration ? 'Concentration, ' : ''}${durationText}`,
    concentration,
    ritual: Boolean(asRecord(raw.meta).ritual),
    classes: Array.from(new Set(classes)),
    subclassAccess: subclassAccess.length > 0 ? subclassAccess : undefined,
    description,
    higherLevel: higherLevel || undefined,
    attackType,
    saveAbility,
    halfOnSave: saveAbility ? /half\s+as\s+much|half\s+(?:the\s+)?damage/i.test(plain) : undefined,
    damageDice,
    damageType: damageDice ? normalizeDamageType(String(asList(raw.damageInflict)[0] || '')) || auto.damageType : undefined,
    healDice: heal ? heal[1].replace(/\s+/g, '') : undefined,
    healAddsMod: heal && heal[2] ? true : undefined,
    upcastDice,
    upcastEvery: upcastDice && everyTwo ? 2 : undefined,
    cantripDice: Object.keys(cantripDice).length > 0 ? cantripDice : undefined,
    aoe:
      auto.aoe ||
      (selfArea && Number(dist.amount)
        ? {
            shape: (['radius', 'emanation', 'hemisphere'].includes(String(rangeObj.type)) ? 'sphere' : rangeObj.type) as AoeShape,
            sizeFt: Number(dist.amount),
          }
        : undefined),
    conditionOnFail,
    conditionDuration: conditionOnFail ? durationRounds : undefined,
    autoTriggers:
      conditionOnFail && saveAbility && repeats
        ? [
            {
              id: `trig-${slugifyId('sp', source, name)}-repeat`,
              name: `${name} (Repeat Save)`,
              timing: 'end_of_turn',
              checkType: 'save',
              ability: saveAbility,
              dc: 0, // the caster's own spell save DC is used when the spell is cast
              repeatSaveEndOfTurn: true,
            },
          ]
        : undefined,
  });
}

const DAMAGE_CODE: Record<string, DamageType> = {
  A: 'acid', B: 'bludgeoning', C: 'cold', F: 'fire', O: 'force', L: 'lightning', N: 'necrotic', P: 'piercing',
  I: 'poison', Y: 'psychic', R: 'radiant', S: 'slashing', T: 'thunder',
};

const ITEM_TYPE_BY_CODE: Record<string, ItemCategory> = {
  M: 'weapon', R: 'weapon', LA: 'armor', MA: 'armor', HA: 'armor', S: 'shield', P: 'potion', SC: 'scroll', WD: 'wand',
  RD: 'staff', RG: 'ring', T: 'tool', AT: 'tool', INS: 'tool', GS: 'tool',
};

export function parseItem5e(raw: Record<string, unknown>, isHomebrew?: boolean): Item5e {
  const name = String(raw.name || 'Unknown Item');
  const source = String(raw.source || (isHomebrew ? 'HB' : 'DMG'));
  const edition = detectEdition(source, isHomebrew);
  const typeCode = codeOf(raw.type).toUpperCase();
  const rarityRaw = String(raw.rarity || 'none').toLowerCase();
  const rarity = (['none', 'common', 'uncommon', 'rare', 'very rare', 'legendary', 'artifact'].includes(rarityRaw)
    ? rarityRaw
    : 'none') as ItemRarity;
  const description = flatten5eEntries(raw.entries);
  const plain = plain5eText(description);

  const itemType: ItemCategory =
    ITEM_TYPE_BY_CODE[typeCode] ||
    (raw.staff ? 'staff' : raw.dmg1 ? 'weapon' : raw.wondrous ? 'wondrous' : rarity !== 'none' ? 'magic_item' : 'gear');

  const rangeFt = raw.range ? String(raw.range).replace(/\s*ft\.?/, '') : undefined;
  const properties = asList(raw.property)
    .map((p) => codeOf(typeof p === 'string' ? p : asRecord(p).uid).toUpperCase())
    .map((code) => {
      switch (code) {
        case 'F': return 'Finesse';
        case 'H': return 'Heavy';
        case 'L': return 'Light';
        case '2H': return 'Two-Handed';
        case 'R': return 'Reach';
        case 'V': return raw.dmg2 ? `Versatile (${raw.dmg2})` : 'Versatile';
        case 'T': return `Thrown (${rangeFt || '20/60'} ft)`;
        case 'A':
        case 'AF': return `Ammunition (${rangeFt || '80/320'} ft)`;
        case 'LD': return 'Loading';
        case 'RLD': return 'Reload';
        case 'BF': return 'Burst Fire';
        case 'S': return 'Special';
        default: return code;
      }
    })
    .filter(Boolean);
  if (rarity !== 'none') properties.push('Magic');

  const masteryCode = codeOf(asList(raw.mastery).map((m) => (typeof m === 'string' ? m : asRecord(m).uid))[0]).toLowerCase();
  const mastery = (['vex', 'topple', 'sap', 'push', 'slow', 'graze', 'cleave', 'nick'] as const).find((m) => m === masteryCode);

  const weapon: Item5e['weapon'] = raw.dmg1
    ? {
        kind: raw.weaponCategory === 'martial' ? 'martial' : 'simple',
        range: typeCode === 'R' ? 'ranged' : 'melee',
        damageDice: String(raw.dmg1),
        damageType: DAMAGE_CODE[codeOf(raw.dmgType || 'S').toUpperCase()] || 'slashing',
        properties,
        rangeFt,
        magicBonus: raw.bonusWeapon ? Number(raw.bonusWeapon) : undefined,
        mastery,
      }
    : undefined;

  const armor: Item5e['armor'] =
    raw.ac && (itemType === 'armor' || itemType === 'shield')
      ? {
          kind: itemType === 'shield' ? 'shield' : typeCode === 'LA' ? 'light' : typeCode === 'MA' ? 'medium' : 'heavy',
          baseAc: Number(raw.ac),
          dexCap: typeCode === 'HA' ? 0 : typeCode === 'MA' ? 2 : undefined,
          strReq: raw.strength ? Number(raw.strength) : undefined,
          stealthDisadv: Boolean(raw.stealth),
          magicBonus: raw.bonusAc ? Number(raw.bonusAc) : undefined,
        }
      : undefined;

  const modifiers: NonNullable<Item5e['modifiers']> = [];
  const addBonus = (value: unknown, target: NonNullable<Item5e['modifiers']>[number]['target']) => {
    const n = Number(value);
    if (value && Number.isFinite(n)) modifiers.push({ target, value: n });
  };
  if (!armor) addBonus(raw.bonusAc, 'ac');
  addBonus(raw.bonusSavingThrow, 'save_bonus');
  addBonus(raw.bonusSpellAttack, 'spell_attack_bonus');
  addBonus(raw.bonusSpellSaveDc, 'spell_dc_bonus');

  // Charges ("charges": 7, "rechargeAmount": "{@dice 1d6+1}") and the spells they cast
  const attached = raw.attachedSpells;
  const byCost = asRecord(asRecord(attached).charges);
  const firstCost = Object.keys(byCost).sort((a, b) => parseInt(a, 10) - parseInt(b, 10))[0];
  const spellRef =
    asList(firstCost ? byCost[firstCost] : Array.isArray(attached) ? attached : undefined)[0] ||
    description.match(/\{@spell ([^}|]+)/i)?.[1];
  const linkedSpell = spellRef ? titleCase(codeOf(spellRef).replace(/#.*$/, '')) : undefined;
  const maxCharges = Number(raw.charges) || 0;
  const costText = plain.match(/(?:expend|use) (\d+)(?: or more)?(?: of its)? charges?/i);
  const charges: Item5e['charges'] =
    maxCharges > 0
      ? {
          max: maxCharges,
          recharge: `${raw.rechargeAmount ? `${plain5eText(String(raw.rechargeAmount)).replace(/\s+/g, '')} ` : ''}${raw.recharge || 'dawn'}`,
          linkedSpell,
          costPerUse: firstCost ? parseInt(firstCost, 10) || 1 : costText ? Number(costText[1]) : undefined,
        }
      : undefined;

  const consumable = itemType === 'potion' || itemType === 'scroll' || typeCode === 'EXP';
  const healDice = consumable ? plain.match(/regains?\s+(\d+d\d+(?:\s*\+\s*\d+)?)\s+hit points/i)?.[1] : undefined;
  const consumableEffect: Item5e['consumableEffect'] = healDice
    ? { healDice: healDice.replace(/\s+/g, '') }
    : itemType === 'scroll' && linkedSpell
      ? { linkedSpell }
      : undefined;

  return {
    id: slugifyId('it', source, name),
    name,
    category: 'item',
    source,
    edition,
    isHomebrew,
    itemType,
    rarity,
    costGp: raw.value ? Math.round(Number(raw.value)) / 100 : 0,
    weightLb: Number(raw.weight || 0),
    reqAttune: Boolean(raw.reqAttune),
    description: description || `${name} (${source})`,
    weapon,
    armor,
    charges,
    consumableEffect,
    modifiers: modifiers.length > 0 ? modifiers : undefined,
  };
}

/** Sums the fixed racial bonuses, e.g. [{ con: 2 }]. */
function parseAbilityBonuses(raw: unknown): Partial<Record<AbilityKey, number>> {
  const out: Partial<Record<AbilityKey, number>> = {};
  for (const [k, v] of Object.entries(asRecord(asList(raw)[0]))) {
    const ak = ABILITY_WORD_MAP[k.toLowerCase()];
    if (ak && Number(v)) out[ak] = Number(v);
  }
  return out;
}

function parseSpecies(raw: Record<string, unknown>, isHomebrew?: boolean): Race5e {
  const name = String(raw.name || 'Species');
  const source = String(raw.source || 'PHB');
  const speedObj = asRecord(raw.speed);
  const abilityBonuses = parseAbilityBonuses(raw.ability);
  const languages = Object.keys(asRecord(asList(raw.languageProficiencies)[0]))
    .filter((l) => !/^any|choose|other/i.test(l))
    .map(titleCase);
  const skills = parseSkillBlock(raw.skillProficiencies).fixed;
  const description = flatten5eEntries(raw.entries);
  const resist = parseDamageList(raw.resist, 'resist');
  return enrichSpeciesAutomation(
    {
      id: slugifyId('rc', source, name),
      name,
      category: 'race',
      source,
      edition: detectEdition(source, isHomebrew),
      isHomebrew,
      size: String(asList(raw.size)[0] || 'M') as CreatureSize,
      speed: typeof raw.speed === 'number' ? raw.speed : Number(speedObj.walk) || 30,
      darkvision: raw.darkvision ? Number(raw.darkvision) : undefined,
      abilityBonuses: Object.keys(abilityBonuses).length > 0 ? abilityBonuses : undefined,
      skills: skills.length > 0 ? skills : undefined,
      traits: asList(raw.entries)
        .map((e) => clean5eName(String(asRecord(e).name || '')))
        .filter((n) => n && !/^(age|alignment|size|speed|languages?)$/i.test(n)),
      languages: languages.length > 0 ? languages : ['Common'],
      resist: resist.length > 0 ? resist : undefined,
      description: description || `${name} (${source})`,
    },
    description
  );
}

/** Joins each subrace to its base ("Dwarf" + "Hill" → "Dwarf (Hill)"). */
function expandSubraces(
  races: Record<string, unknown>[],
  subraces: Record<string, unknown>[],
  onMissing: (missing: MissingCopyBase) => void
): Record<string, unknown>[] {
  const byKey = new Map(races.map((r) => [copyKey(r.name, r.source), r]));
  const out: Record<string, unknown>[] = [];
  const replaced = new Set<string>();
  for (const sub of subraces) {
    const baseKey = copyKey(sub.raceName, sub.raceSource || 'PHB');
    const base = byKey.get(baseKey);
    if (!base) {
      onMissing({
        name: `${sub.raceName} (${sub.name || 'variant'})`,
        source: String(sub.source || ''),
        baseName: String(sub.raceName),
        baseSource: String(sub.raceSource || 'PHB'),
      });
      continue;
    }
    const overwrite = asRecord(sub.overwrite);
    const ability: Record<string, unknown> = overwrite.ability ? {} : { ...asRecord(asList(base.ability)[0]) };
    for (const [k, v] of Object.entries(asRecord(asList(sub.ability)[0]))) {
      ability[k] = typeof v === 'number' && typeof ability[k] === 'number' ? Number(ability[k]) + v : v;
    }
    // Entries that say "replaces" carry the name of the trait they stand in for.
    const subEntries = asList(sub.entries);
    const overwritten = subEntries.map((e) => String(asRecord(asRecord(e).data).overwrite || '')).filter(Boolean);
    const merged: Record<string, unknown> = {
      ...base,
      ...sub,
      name: sub.name ? `${base.name} (${sub.name})` : base.name,
      source: sub.source || base.source,
      ability: Object.keys(ability).length > 0 ? [ability] : undefined,
      resist: [...asList(base.resist), ...asList(sub.resist)],
      entries: [
        ...asList(base.entries).filter((e) => !overwritten.includes(String(asRecord(e).name))),
        ...subEntries,
      ],
    };
    if (!sub.name) replaced.add(baseKey);
    out.push(merged);
  }
  return [...races.filter((r) => !replaced.has(copyKey(r.name, r.source))), ...out];
}

function parseBackground(raw: Record<string, unknown>, isHomebrew?: boolean): Background5e {
  const name = String(raw.name || 'Background');
  const source = String(raw.source || 'PHB');
  const skills = parseSkillBlock(raw.skillProficiencies);
  const tools = Object.entries(asRecord(asList(raw.toolProficiencies)[0])).map(([k, v]) =>
    k === 'choose' ? 'Tool of your choice' : typeof v === 'number' ? `${titleCase(k.replace(/^any\s*/i, ''))} (choose ${v})` : titleCase(k)
  );
  const languages = Object.entries(asRecord(asList(raw.languageProficiencies)[0])).reduce(
    (n, [k, v]) => n + (k === 'choose' ? Number(asRecord(v).count) || 1 : typeof v === 'number' ? v : 1),
    0
  );
  const featKey = Object.keys(asRecord(asList(raw.feats)[0]))[0];
  const originFeat = featKey ? titleCase(codeOf(featKey)).replace(/;\s*(.+)$/, ' ($1)') : undefined;
  const choose = asRecord(asRecord(asList(raw.ability)[0]).choose);
  const abilityOptions = asList(asRecord(choose.weighted).from ?? choose.from)
    .map((a) => ABILITY_WORD_MAP[String(a).toLowerCase()])
    .filter(Boolean);

  // Starting equipment: names, plus any coins (in copper) from the fixed list or option A
  const equipment: string[] = [];
  let copper = 0;
  const packs = asList(raw.startingEquipment).map(asRecord);
  const firstOption = packs.flatMap((p) => (p._ ? asList(p._) : [])).concat(
    packs.flatMap((p) => {
      const key = Object.keys(p).find((k) => k !== '_');
      return key && !p._ ? asList(p[key]) : [];
    })
  );
  for (const it of firstOption) {
    if (typeof it === 'string') equipment.push(titleCase(codeOf(it)));
    else {
      const obj = asRecord(it);
      copper += Number(obj.value || 0) + Number(obj.containsValue || 0);
      const label = obj.displayName || (obj.item ? codeOf(obj.item) : obj.special);
      if (label) equipment.push(`${Number(obj.quantity) > 1 ? `${obj.quantity}x ` : ''}${titleCase(String(label))}`);
    }
  }

  return {
    id: slugifyId('bg', source, name),
    name,
    category: 'background',
    source,
    edition: detectEdition(source, isHomebrew),
    isHomebrew,
    skills: skills.fixed,
    skillChoices: skills.choice,
    tools: tools.length > 0 ? tools : undefined,
    languages: languages || undefined,
    originFeat,
    abilityOptions: abilityOptions.length > 0 ? Array.from(new Set(abilityOptions)) : undefined,
    startingGoldGp: copper > 0 ? Math.floor(copper / 100) : 15,
    equipment,
    description: flatten5eEntries(raw.entries) || `${name} (${source})`,
  };
}

const CASTER_BY_PROGRESSION: Record<string, Class5e['spellcastingType']> = {
  full: 'full',
  '1/2': 'half',
  artificer: 'half',
  pact: 'pact',
};

export interface OrphanSubclass {
  className: string;
  classSource: string;
  subclass: Subclass5e;
}

function parseSubclass(
  sc: Record<string, unknown>,
  features: Record<string, unknown>[],
  isHomebrew?: boolean
): Subclass5e {
  const name = String(sc.name || 'Subclass');
  const short = String(sc.shortName || name).toLowerCase();
  const source = String(sc.source || 'PHB');
  const own = features
    .filter(
      (sf) =>
        String(sf.className || '').toLowerCase() === String(sc.className || '').toLowerCase() &&
        (!sf.classSource || !sc.classSource || String(sf.classSource).toUpperCase() === String(sc.classSource).toUpperCase()) &&
        (!sf.subclassSource || String(sf.subclassSource).toUpperCase() === source.toUpperCase()) &&
        (String(sf.subclassShortName || '').toLowerCase() === short ||
          String(sf.subclassName || '').toLowerCase() === name.toLowerCase())
    )
    .map((sf) => ({
      level: Number(sf.level || 3),
      name: clean5eName(String(sf.name || 'Subclass Feature')),
      description: flatten5eEntries(sf.entries),
    }))
    .sort((a, b) => a.level - b.level);
  const expandedSpells: Record<number, string[]> = {};
  const extra = asRecord(asList(sc.additionalSpells)[0]);
  for (const group of ['prepared', 'expanded', 'known']) {
    for (const [k, list] of Object.entries(asRecord(extra[group]))) {
      const lv = parseInt(k.replace(/^s/, ''), 10);
      const names = asList(list).filter((s): s is string => typeof s === 'string').map((s) => titleCase(codeOf(s).replace(/#.*$/, '')));
      if (lv && names.length > 0) expandedSpells[lv] = [...(expandedSpells[lv] || []), ...names];
    }
  }
  return {
    name,
    source,
    edition: detectEdition(source, isHomebrew),
    level: own[0]?.level || 3,
    description: flatten5eEntries(sc.entries) || own[0]?.description.split('\n')[0] || '',
    features: own,
    expandedSpells: Object.keys(expandedSpells).length > 0 ? expandedSpells : undefined,
  };
}

function parseClass(
  raw: Record<string, unknown>,
  bundle: Full5eToolsBundle,
  subclasses: Subclass5e[],
  isHomebrew?: boolean
): Class5e {
  const name = String(raw.name || 'Class');
  const source = String(raw.source || 'PHB');
  const saves = asList(raw.proficiency).map((p) => ABILITY_WORD_MAP[String(p).toLowerCase()]).filter(Boolean);
  const spellAbility = raw.spellcastingAbility ? ABILITY_WORD_MAP[String(raw.spellcastingAbility).toLowerCase()] : undefined;
  const progression = String(raw.casterProgression || '');
  const spellcastingType = CASTER_BY_PROGRESSION[progression] || (spellAbility && !progression ? 'full' : 'none');
  const start = asRecord(raw.startingProficiencies);
  const profName = (p: unknown): string => {
    const obj = asRecord(p);
    return titleCase(plain5eText(String(typeof p === 'string' ? p.replace(/^([\w\s-]+)\|\w+$/, '$1') : obj.full || obj.proficiency || '')));
  };
  const skillBlock = parseSkillBlock(start.skills);
  const primary = asList(raw.primaryAbility)
    .flatMap((p) => Object.keys(asRecord(p)))
    .map((k) => ABILITY_WORD_MAP[k.toLowerCase()])
    .filter(Boolean);

  const requirement: NonNullable<Class5e['multiclassRequirement']> = {};
  const req = asRecord(asRecord(raw.multiclassing).requirements);
  const numeric = (obj: Record<string, unknown>) =>
    Object.fromEntries(
      Object.entries(obj)
        .map(([k, v]) => [ABILITY_WORD_MAP[k.toLowerCase()], Number(v)] as const)
        .filter(([k, v]) => k && v)
    ) as Partial<Record<AbilityKey, number>>;
  const all = numeric(req);
  const any = numeric(asRecord(asList(req.or)[0]));
  if (Object.keys(all).length > 0) requirement.all = all;
  if (Object.keys(any).length > 0) requirement.any = any;

  const features = (bundle.classFeature || [])
    .filter(
      (cf) =>
        String(cf.className || '').toLowerCase() === name.toLowerCase() &&
        (!cf.classSource || String(cf.classSource).toUpperCase() === source.toUpperCase())
    )
    .map((cf) => ({
      level: Number(cf.level || 1),
      name: clean5eName(String(cf.name || 'Feature')),
      description: flatten5eEntries(cf.entries),
    }))
    .sort((a, b) => a.level - b.level);

  const equipmentLines = asList(asRecord(raw.startingEquipment).default ?? asRecord(raw.startingEquipment).entries)
    .map((e) => plain5eText(flatten5eEntries(e)))
    .filter(Boolean);

  return enrichClassAutomation({
    id: slugifyId('cls', source, name),
    name,
    className: name as ClassName,
    category: 'class',
    source,
    edition: detectEdition(source, isHomebrew),
    isHomebrew,
    hitDie: Number(asRecord(raw.hd).faces) || 8,
    primaryAbility: primary.length > 0 ? Array.from(new Set(primary)) : spellAbility ? [spellAbility] : saves.slice(0, 1),
    savingThrows: saves.slice(0, 2),
    armorProficiencies: asList(start.armor).map(profName).filter(Boolean),
    weaponProficiencies: asList(start.weapons).map(profName).filter(Boolean),
    skillChoices: skillBlock.choice || { count: 0, from: [] },
    spellcastingType,
    spellcastingAbility: spellcastingType === 'none' ? undefined : spellAbility,
    multiclassRequirement: requirement.all || requirement.any ? requirement : undefined,
    description: `${name} (${source})`,
    features,
    subclasses,
    startingEquipment: equipmentLines.length > 0 ? [{ label: 'Starting equipment', items: equipmentLines }] : [],
  });
}

/** Reads "01–50", "7", "00" or a { roll } cell as a die range. */
function parseRollCell(cell: unknown, dieMax: number): { min: number; max: number } | undefined {
  const roll = asRecord(asRecord(cell).roll);
  const fix = (n: number) => (n === 0 ? dieMax : n);
  if (roll.exact !== undefined) return { min: fix(Number(roll.exact)), max: fix(Number(roll.exact)) };
  if (roll.min !== undefined && roll.max !== undefined) return { min: Number(roll.min), max: fix(Number(roll.max)) };
  const text = plain5eText(flatten5eEntries(cell)).trim();
  const range = text.match(/^(\d+)\s*[-–—]\s*(\d+)$/);
  if (range) return { min: Number(range[1]), max: fix(Number(range[2])) };
  const open = text.match(/^(\d+)\s*(?:\+|or (?:higher|more))$/i);
  if (open) return { min: Number(open[1]), max: Math.max(dieMax, Number(open[1])) };
  if (/^\d+$/.test(text)) return { min: fix(Number(text)), max: fix(Number(text)) };
  return undefined;
}

function parseTable(raw: Record<string, unknown>, isHomebrew?: boolean): Table5e {
  const name = String(raw.name || raw.caption || 'Table');
  const source = String(raw.source || 'DMG');
  const rawRows = asList(raw.rows).map((r) => (Array.isArray(r) ? r : asList(asRecord(r).row ?? r)));
  const labelDice = plain5eText(flatten5eEntries(asList(raw.colLabels)[0])).match(/^\s*(\d*)d(\d+|%)/i);
  const sides = labelDice ? (labelDice[2] === '%' ? 100 : Number(labelDice[2])) : 0;
  const count = labelDice ? Number(labelDice[1]) || 1 : 1;
  const looksLikePercent = rawRows.some((r) => /^0\d|^00$|[-–—]00$/.test(plain5eText(flatten5eEntries(r[0])).trim()));
  const dieMax = sides ? sides * count : looksLikePercent ? 100 : 0;
  const ranges = rawRows.map((r) => parseRollCell(r[0], dieMax || rawRows.length));
  const usesRanges = rawRows.length > 0 && ranges.every(Boolean) && (Boolean(labelDice) || rawRows.every((r) => r.length > 1));
  const rows = rawRows.map((r, i) => {
    const cells = usesRanges ? r.slice(1) : r;
    return {
      min: usesRanges ? ranges[i]!.min : i + 1,
      max: usesRanges ? ranges[i]!.max : i + 1,
      result: cells.map(flatten5eEntries).filter(Boolean).join(' — '),
    };
  });
  const top = Math.max(1, ...rows.map((r) => r.max));
  return {
    id: slugifyId('tbl', source, name),
    name,
    category: 'table',
    source,
    edition: detectEdition(source, isHomebrew),
    isHomebrew,
    tableType: 'custom',
    dice: usesRanges && sides ? `${count}d${sides}` : `1d${top}`,
    rows,
  };
}

export function parseFull5eToolsDataset(
  bundle: Full5eToolsBundle,
  options: {
    baseUrl?: string;
    spellSourcesMap?: SpellSourcesMap;
    isHomebrew?: boolean;
    allowedSources?: Set<string>;
  } = {}
): {
  entities: AnyEntity5e[];
  warnings: string[];
  orphanSubclasses: OrphanSubclass[];
  metaName?: string;
  sourceCode?: string;
  author?: string;
} {
  const entities: AnyEntity5e[] = [];
  const orphanSubclasses: OrphanSubclass[] = [];
  const allowed = options.allowedSources;
  const { isHomebrew } = options;
  const keepSource = (src: unknown) =>
    !allowed || allowed.size === 0 || allowed.has(String(src || '').toUpperCase());

  const sources = bundle._meta?.sources || [];
  const sourceCode = sources[0]?.json;
  const metaName = sources[0]?.full;
  const author = sources[0]?.authors?.join(', ');

  // Copies whose original is not in the import are left out: without it they have no stats at all.
  const missing = new Map<string, string[]>();
  const noteMissing = (m: MissingCopyBase) => {
    if (!keepSource(m.source)) return;
    const key = m.baseSource.toUpperCase();
    const line = `${m.name} (needs ${m.baseName})`;
    const list = missing.get(key) || [];
    if (!list.includes(line)) missing.set(key, [...list, line]);
  };
  const resolved = (list: Record<string, unknown>[] | undefined): Record<string, unknown>[] =>
    resolve5eCopies(list || [], undefined, noteMissing).filter((e) => !e._copy);
  const kept = (list: Record<string, unknown>[] | undefined) => resolved(list).filter((e) => keepSource(e.source));

  for (const m of kept(bundle.monster)) entities.push(parseMonster5e(m, options));
  for (const s of kept(bundle.spell)) entities.push(parseSpell5e(s, options));
  for (const it of kept([...(bundle.baseitem || []), ...(bundle.item || [])])) {
    entities.push(enrichMagicItemAutomation(parseItem5e(it, isHomebrew)));
  }

  for (const raw of kept(bundle.feat)) {
    const name = String(raw.name || 'Feat');
    const source = String(raw.source || 'PHB');
    const catRaw = codeOf(raw.category || 'G').toUpperCase();
    const featCategory: Feat5e['featCategory'] =
      catRaw === 'O' ? 'Origin' : catRaw.startsWith('FS') ? 'Fighting Style' : catRaw === 'EB' ? 'Epic Boon' : 'General';
    entities.push(
      enrichFeatAutomation({
        id: slugifyId('ft', source, name),
        name,
        category: 'feat',
        source,
        edition: detectEdition(source, isHomebrew),
        isHomebrew,
        featCategory,
        prerequisite: parse5ePrerequisite(raw.prerequisite),
        description: flatten5eEntries(raw.entries),
      })
    );
  }

  for (const raw of kept(bundle.optionalfeature)) {
    const name = String(raw.name || 'Optional Feature');
    const source = String(raw.source || 'PHB');
    entities.push(
      enrichOptionalFeatureAutomation({
        id: slugifyId('opt', source, name),
        name,
        category: 'optionalfeature',
        source,
        edition: detectEdition(source, isHomebrew),
        isHomebrew,
        featureType: Array.isArray(raw.featureType) ? (raw.featureType as string[]) : ['OTHER'],
        prerequisite: parse5ePrerequisite(raw.prerequisite)?.text,
        description: flatten5eEntries(raw.entries),
      })
    );
  }

  const races = resolved(bundle.race);
  const wantedSubraces = resolved(bundle.subrace).filter((s) => keepSource(s.source || s.raceSource));
  for (const raw of expandSubraces(races, wantedSubraces, noteMissing)) {
    if (keepSource(raw.source)) entities.push(parseSpecies(raw, isHomebrew));
  }

  for (const raw of kept(bundle.background)) entities.push(parseBackground(raw, isHomebrew));

  const classes = kept(bundle.class);
  const subclassFeatures = resolved(bundle.subclassFeature);
  const subclassesByClass = new Map<string, Subclass5e[]>();
  for (const sc of kept(bundle.subclass)) {
    const className = String(sc.className || '');
    const parsed = parseSubclass(sc, subclassFeatures, isHomebrew);
    const owner =
      classes.find((c) => copyKey(c.name, c.source) === copyKey(className, sc.classSource || c.source)) ||
      (sc.classSource ? undefined : classes.find((c) => String(c.name).toLowerCase() === className.toLowerCase()));
    if (owner) {
      const key = copyKey(owner.name, owner.source);
      subclassesByClass.set(key, [...(subclassesByClass.get(key) || []), parsed]);
    } else {
      orphanSubclasses.push({ className, classSource: String(sc.classSource || 'PHB'), subclass: parsed });
    }
  }
  for (const raw of classes) {
    entities.push(parseClass(raw, bundle, subclassesByClass.get(copyKey(raw.name, raw.source)) || [], isHomebrew));
  }

  for (const raw of kept(bundle.table)) entities.push(parseTable(raw, isHomebrew));

  for (const raw of kept(bundle.condition)) {
    const name = String(raw.name || 'Condition');
    const source = String(raw.source || 'PHB');
    entities.push({
      id: slugifyId('cond', source, name),
      name,
      category: 'condition',
      source,
      edition: detectEdition(source, isHomebrew),
      isHomebrew,
      color: '#f59e0b',
      shortLabel: name.slice(0, 3).toUpperCase(),
      effects: [flatten5eEntries(raw.entries)],
      automationNotes: '',
    } as Condition5e);
  }

  for (const ent of bundle.entities || []) {
    if (ent && ent.id && ent.name && ent.category) {
      entities.push({ ...ent, isHomebrew: isHomebrew ?? ent.isHomebrew });
    }
  }

  const warnings = Array.from(missing.entries()).map(([book, lines]) => {
    const shown = lines.slice(0, 5).join(', ');
    const more = lines.length > 5 ? ` and ${lines.length - 5} more` : '';
    return `Not imported, because the book they are based on is missing: ${shown}${more}. Import ${getOfficialBookTitle(book)} together with this book.`;
  });

  return { entities, warnings, orphanSubclasses, metaName, sourceCode, author };
}
