import {
  enrichClassAutomation,
  enrichFeatAutomation,
  enrichMagicItemAutomation,
  enrichOptionalFeatureAutomation,
  enrichSpeciesAutomation,
  enrichSpellAutomation,
} from './automationParsers';
import { is2024SourceCode } from './sourceRegistry';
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
  Table5e,
} from '../types/dnd';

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
  if (!entries) return '';
  if (typeof entries === 'string') return entries;
  if (Array.isArray(entries)) {
    return entries.map(flatten5eEntries).filter(Boolean).join('\n');
  }
  if (typeof entries === 'object') {
    const obj = entries as Record<string, unknown>;
    if (Array.isArray(obj.items)) {
      return obj.items.map(flatten5eEntries).filter(Boolean).join('\n• ');
    }
    if (obj.type === 'table' && Array.isArray(obj.rows)) {
      return (obj.rows as unknown[])
        .map((r) => (Array.isArray(r) ? r.map(flatten5eEntries).join(' | ') : flatten5eEntries(r)))
        .join('\n');
    }
    const header = typeof obj.name === 'string' ? `${obj.name}: ` : '';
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

/**
 * Parses 5e.tools or plain prose action/spell text into structured combat automation fields:
 * attackBonus, attackType, damageDice/Type, secondary damage, recharge, save DC/ability,
 * halfOnSave, AoE template, autoTriggers (on-hit save + condition + repeat save), and multiattackRefs.
 */
export function extractActionAutomation(
  name: string,
  desc: string,
  allActionNames: string[] = []
): Partial<MonsterAction> {
  const out: Partial<MonsterAction> = {};

  // Recharge (e.g., "Fire Breath (Recharge 5-6)" or "{@recharge 5}")
  const rechargeTag = name.match(/Recharge\s+(\d)(?:\s*[–-]\s*6)?/i) || desc.match(/\{@recharge\s*(\d)?\}/i);
  if (rechargeTag) {
    const min = rechargeTag[1] || '6';
    out.recharge = min === '6' ? '6' : `${min}-6`;
    out.uses = { current: 1, max: 1, reset: 'recharge' };
  }

  // Attack type
  if (/\{@atk\s+mw/i.test(desc) || /Melee Weapon Attack/i.test(desc) || /Melee Attack Roll/i.test(desc)) {
    out.attackType = 'melee';
  } else if (/\{@atk\s+rw/i.test(desc) || /Ranged Weapon Attack/i.test(desc) || /Ranged Attack Roll/i.test(desc)) {
    out.attackType = 'ranged';
  } else if (/\{@atk\s+[mr]s/i.test(desc) || /Spell Attack/i.test(desc)) {
    out.attackType = 'spell';
  }

  // Attack bonus ({@hit 7} or "+7 to hit")
  const hitMatch = desc.match(/\{@hit\s+([+-]?\d+)\}/i) || desc.match(/([+-]?\d+)\s+to\s+hit/i);
  if (hitMatch) {
    out.attackBonus = Number(hitMatch[1]);
    if (!out.attackType) out.attackType = 'melee';
  }

  // Damage dice ({@damage 2d6+3} slashing  OR  "(2d6 + 3) slashing damage")
  const dmgRegex = /(?:\{@damage\s+([^}|]+)\}|(\d+d\d+(?:\s*[+-]\s*\d+)?))\s*\)?\s*(acid|bludgeoning|cold|fire|force|lightning|necrotic|piercing|poison|psychic|radiant|slashing|thunder)(?:\s+damage)?/gi;
  const dmgHits: { dice: string; type: DamageType }[] = [];
  let dm: RegExpExecArray | null;
  while ((dm = dmgRegex.exec(desc)) !== null) {
    const dice = (dm[1] || dm[2] || '').replace(/\s+/g, '');
    const type = normalizeDamageType(dm[3]);
    if (dice && type) dmgHits.push({ dice, type });
  }
  if (dmgHits.length > 0) {
    out.damageDice = dmgHits[0].dice;
    out.damageType = dmgHits[0].type;
  }
  if (dmgHits.length > 1 && out.attackBonus !== undefined) {
    out.secondaryDamageDice = dmgHits[1].dice;
    out.secondaryDamageType = dmgHits[1].type;
  }

  // Reach or range
  const reachMatch = desc.match(/(?:reach|range)\s+(\d+(?:\/\d+)?\s*ft)/i);
  if (reachMatch) out.reachOrRange = reachMatch[1];

  // AoE Shape & Size
  const aoeMatch = desc.match(/(\d+)[\s-]*(?:ft|foot|feet)[\s-]*(?:radius\s+)?(sphere|cone|line|cube|cylinder)/i)
    || desc.match(/(sphere|cone|line|cube|cylinder)[^.]{0,20}?(\d+)[\s-]*(?:ft|foot|feet)/i);
  if (aoeMatch) {
    const isNumFirst = !Number.isNaN(Number(aoeMatch[1]));
    const sizeFt = Number(isNumFirst ? aoeMatch[1] : aoeMatch[2]);
    const shape = (isNumFirst ? aoeMatch[2] : aoeMatch[1]).toLowerCase() as AoeShape;
    if (sizeFt > 0) out.aoe = { shape, sizeFt };
  }

  // Save DC & Ability (e.g. "{@dc 13} Strength saving throw" or "DC 15 DEX save")
  const saveMatch =
    desc.match(/(?:\{@dc\s+(\d+)\}|DC\s+(\d+))\s+(strength|dexterity|constitution|intelligence|wisdom|charisma|str|dex|con|int|wis|cha)\s+sav/i) ||
    desc.match(/(strength|dexterity|constitution|intelligence|wisdom|charisma|str|dex|con|int|wis|cha)\s+sav(?:e|ing throw)[^.]{0,20}?(?:\{@dc\s+(\d+)\}|DC\s+(\d+))/i);

  if (saveMatch) {
    const rawFirst = saveMatch[1];
    const isDcFirst = !Number.isNaN(Number(rawFirst)) || (!rawFirst && !Number.isNaN(Number(saveMatch[2])));
    const dc = Number(isDcFirst ? saveMatch[1] || saveMatch[2] : saveMatch[2] || saveMatch[3]);
    const abWord = (isDcFirst ? saveMatch[3] : saveMatch[1]).toLowerCase();
    const ability = ABILITY_WORD_MAP[abWord];

    if (dc > 0 && ability) {
      const halfOnSave = /half\s+as\s+much\s+damage|half\s+damage/i.test(desc);
      const condTag = desc.match(/\{@condition\s+([^}|]+)/i)?.[1];
      const condWord = condTag ? normalizeCondition(condTag) : normalizeCondition(desc);
      const repeatEnd = /end of each of its turns|repeat the saving throw/i.test(desc);

      if (out.attackBonus !== undefined) {
        // On-hit Auto-Trigger (e.g., Dire Wolf Bite -> DC 13 STR Save -> Prone!)
        const trig: AutoTriggerEffect = {
          id: `trig-${name.toLowerCase().replace(/[^a-z0-9]+/g, '-')}-${ability}`,
          name: `${name} (${ability.toUpperCase()} Save)`,
          timing: 'on_hit',
          checkType: 'save',
          ability,
          dc,
          damageDice: dmgHits.length > 1 && /saving throw|save/i.test(desc) ? dmgHits[1].dice : undefined,
          damageType: dmgHits.length > 1 && /saving throw|save/i.test(desc) ? dmgHits[1].type : undefined,
          halfOnSuccess: halfOnSave,
          conditionOnFail: condWord,
          repeatSaveEndOfTurn: repeatEnd,
        };
        out.autoTriggers = [trig];
      } else {
        // Save-based action (e.g., Dragon Fire Breath / Frightful Presence)
        out.saveAbility = ability;
        out.saveDc = dc;
        out.halfOnSave = halfOnSave;
        if (condWord) {
          out.autoTriggers = [
            {
              id: `trig-${name.toLowerCase().replace(/[^a-z0-9]+/g, '-')}-${ability}`,
              name: `${name} (${ability.toUpperCase()} Save)`,
              timing: 'on_cast',
              checkType: 'save',
              ability,
              dc,
              damageDice: out.damageDice,
              damageType: out.damageType,
              halfOnSuccess: halfOnSave,
              conditionOnFail: condWord,
              repeatSaveEndOfTurn: repeatEnd,
            },
          ];
        }
      }
    }
  }

  // Multiattack parser (matches sub-action names cleanly)
  if (/^multiattack$/i.test(name.trim()) && allActionNames.length > 0) {
    const refs: string[] = [];
    const lowerDesc = desc.toLowerCase();
    const candidates = allActionNames.filter((n) => !/^multiattack$/i.test(n.trim()));
    for (const cand of candidates) {
      const cleanCand = cand.replace(/\s*\([^)]*\)/g, '').trim().toLowerCase();
      if (!cleanCand || cleanCand.length < 3) continue;
      // Look for "two scimitar attacks" / "2 bite" / "one with its bite"
      const numRe = new RegExp(`\\b(one|two|three|four|five|\\d+)\\s+(?:with\\s+its\\s+)?${cleanCand.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}s?\\b`, 'i');
      const m = lowerDesc.match(numRe);
      if (m) {
        const count = WORD_COUNT[m[1].toLowerCase()] ?? Number(m[1]) ?? 1;
        for (let i = 0; i < Math.min(5, count); i++) refs.push(cand);
      } else if (lowerDesc.includes(cleanCand)) {
        refs.push(cand);
      }
    }
    if (refs.length > 0) out.multiattackRefs = refs;
  }

  return out;
}

/**
 * Resolves 5e.tools `_copy` inheritance chains cleanly across raw entity arrays.
 */
export function resolve5eCopies(
  rawItems: Record<string, unknown>[],
  externalBase?: Map<string, Record<string, unknown>>
): Record<string, unknown>[] {
  const index = new Map<string, Record<string, unknown>>(externalBase || []);
  for (const item of rawItems) {
    const name = String(item.name || '').toLowerCase();
    const source = String(item.source || '').toLowerCase();
    if (name && source) index.set(`${name}|${source}`, item);
  }

  const resolveOne = (item: Record<string, unknown>, depth = 0): Record<string, unknown> => {
    const copy = item._copy as Record<string, unknown> | undefined;
    if (!copy || depth > 5) return item;
    const baseKey = `${String(copy.name || '').toLowerCase()}|${String(copy.source || '').toLowerCase()}`;
    const baseRaw = index.get(baseKey);
    if (!baseRaw) return item;
    const baseResolved = resolveOne(baseRaw, depth + 1);
    const merged: Record<string, unknown> = {
      ...JSON.parse(JSON.stringify(baseResolved)),
      ...item,
    };
    delete merged._copy;

    // Basic _mod.action append/replace support
    const mod = copy._mod as Record<string, unknown> | undefined;
    if (mod?.action && Array.isArray(merged.action)) {
      const actionMods = Array.isArray(mod.action) ? mod.action : [mod.action];
      let nextActions = [...(merged.action as Record<string, unknown>[])];
      for (const am of actionMods as Record<string, unknown>[]) {
        if (am.mode === 'appendArr' && am.items) {
          const toAdd = Array.isArray(am.items) ? am.items : [am.items];
          nextActions.push(...(toAdd as Record<string, unknown>[]));
        } else if (am.mode === 'replaceArr' && am.replace && am.items) {
          const replName = String(am.replace).toLowerCase();
          const replItems = (Array.isArray(am.items) ? am.items : [am.items]) as Record<string, unknown>[];
          nextActions = nextActions.flatMap((a) =>
            String(a.name || '').toLowerCase() === replName ? replItems : [a]
          );
        }
      }
      merged.action = nextActions;
    }
    return merged;
  };

  return rawItems.map((it) => resolveOne(it));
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
  background?: Record<string, unknown>[];
  feat?: Record<string, unknown>[];
  optionalfeature?: Record<string, unknown>[];
  table?: Record<string, unknown>[];
  condition?: Record<string, unknown>[];
  entities?: AnyEntity5e[];
}

export function parseMonster5e(
  raw: Record<string, unknown>,
  options: { baseUrl?: string; isHomebrew?: boolean } = {}
): Monster5e {
  const name = String(raw.name || 'Unknown Creature');
  const source = String(raw.source || (options.isHomebrew ? 'HB' : 'MM'));
  const edition = detectEdition(source, options.isHomebrew);
  const hpObj = (raw.hp || {}) as Record<string, unknown>;
  const sizeArr = Array.isArray(raw.size) ? raw.size : ['M'];
  const typeRaw = raw.type;
  const type =
    typeof typeRaw === 'string'
      ? typeRaw
      : String((typeRaw as Record<string, unknown>)?.type || 'Humanoid');
  const crRaw = raw.cr;
  const cr =
    typeof crRaw === 'string'
      ? crRaw
      : crRaw && typeof crRaw === 'object' && 'cr' in crRaw
        ? String((crRaw as Record<string, unknown>).cr)
        : '0';

  const acVal = (() => {
    const ac = raw.ac;
    if (typeof ac === 'number') return ac;
    if (Array.isArray(ac) && ac.length > 0) {
      const f = ac[0];
      if (typeof f === 'number') return f;
      if (f && typeof f === 'object' && 'ac' in f) return Number((f as Record<string, unknown>).ac) || 10;
    }
    return 10;
  })();

  const speedStr = (() => {
    const sp = raw.speed;
    if (typeof sp === 'string') return sp;
    if (sp && typeof sp === 'object') {
      const parts: string[] = [];
      for (const [k, v] of Object.entries(sp as Record<string, unknown>)) {
        if (typeof v === 'number') parts.push(k === 'walk' ? `${v} ft` : `${k} ${v} ft`);
        else if (v && typeof v === 'object' && 'number' in v) {
          parts.push(k === 'walk' ? `${(v as Record<string, unknown>).number} ft` : `${k} ${(v as Record<string, unknown>).number} ft`);
        }
      }
      return parts.join(', ') || '30 ft';
    }
    return '30 ft';
  })();

  const parseDmgList = (arr: unknown): DamageType[] => {
    if (!Array.isArray(arr)) return [];
    const out: DamageType[] = [];
    for (const el of arr) {
      if (typeof el === 'string') {
        const dt = normalizeDamageType(el);
        if (dt && !out.includes(dt)) out.push(dt);
      } else if (el && typeof el === 'object') {
        const inner = (el as Record<string, unknown>).resist || (el as Record<string, unknown>).immune || (el as Record<string, unknown>).vulnerable;
        if (Array.isArray(inner)) {
          for (const s of inner) {
            const dt = typeof s === 'string' ? normalizeDamageType(s) : undefined;
            if (dt && !out.includes(dt)) out.push(dt);
          }
        }
      }
    }
    return out;
  };

  const actionsRaw = Array.isArray(raw.action) ? (raw.action as Record<string, unknown>[]) : [];
  const allActionNames = actionsRaw.map((a) => String(a.name || '')).filter(Boolean);

  const mapAction = (a: Record<string, unknown>, i: number, category: MonsterAction['category']): MonsterAction => {
    const aName = String(a.name || 'Action');
    const description = flatten5eEntries(a.entries);
    const auto = extractActionAutomation(aName, description, allActionNames);
    return {
      id: `${slugifyId('act', source, `${name}-${aName}`)}-${i}`,
      name: aName,
      category,
      description,
      ...auto,
    };
  };

  const traitsRaw = Array.isArray(raw.trait) ? (raw.trait as Record<string, unknown>[]) : [];
  const bonusRaw = Array.isArray(raw.bonus) ? (raw.bonus as Record<string, unknown>[]) : [];
  const reactionRaw = Array.isArray(raw.reaction) ? (raw.reaction as Record<string, unknown>[]) : [];
  const legRaw = Array.isArray(raw.legendary) ? (raw.legendary as Record<string, unknown>[]) : [];

  const saves: Partial<Record<AbilityKey, number>> = {};
  if (raw.save && typeof raw.save === 'object') {
    for (const [k, v] of Object.entries(raw.save as Record<string, string>)) {
      const ak = ABILITY_WORD_MAP[k.toLowerCase()];
      if (ak) saves[ak] = Number(v);
    }
  }

  const skills: Partial<Record<SkillKey, number>> = {};
  if (raw.skill && typeof raw.skill === 'object') {
    for (const [k, v] of Object.entries(raw.skill as Record<string, string>)) {
      skills[k.toLowerCase() as SkillKey] = Number(v);
    }
  }

  return {
    id: slugifyId('mon', source, name),
    name,
    category: 'monster',
    source,
    edition,
    isHomebrew: options.isHomebrew,
    size: (sizeArr[0] || 'M') as CreatureSize,
    type,
    alignment: Array.isArray(raw.alignment) ? raw.alignment.join('') : 'Unaligned',
    ac: acVal,
    hp: Number(hpObj.average || hpObj.special || 10),
    hpFormula: String(hpObj.formula || '2d8'),
    speed: speedStr,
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
    resist: parseDmgList(raw.resist),
    immune: parseDmgList(raw.immune),
    vulnerable: parseDmgList(raw.vulnerable),
    conditionImmune: Array.isArray(raw.conditionImmune)
      ? raw.conditionImmune.filter((c) => typeof c === 'string') as string[]
      : undefined,
    senses: Array.isArray(raw.senses) ? raw.senses.join(', ') : undefined,
    languages: Array.isArray(raw.languages) ? raw.languages.join(', ') : undefined,
    cr,
    xp: 0,
    tokenUrl: options.baseUrl
      ? `${options.baseUrl.replace(/\/$/, '')}/img/bestiary/tokens/${encodeURIComponent(source)}/${encodeURIComponent(name)}.webp`
      : undefined,
    traits: traitsRaw.map((t, i) => mapAction(t, i, 'trait')),
    actions: actionsRaw.map((a, i) => mapAction(a, i, 'action')),
    bonusActions: bonusRaw.length ? bonusRaw.map((b, i) => mapAction(b, i, 'bonus')) : undefined,
    reactions: reactionRaw.length ? reactionRaw.map((r, i) => mapAction(r, i, 'reaction')) : undefined,
    legendaryActions: legRaw.length ? legRaw.map((l, i) => mapAction(l, i, 'legendary')) : undefined,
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

  // Resolve classes from raw.classes OR spells/sources.json map!
  let classes: ClassName[] = [];
  let subclassAccess: string[] = [];
  if (Array.isArray(raw.classes)) {
    classes = raw.classes as ClassName[];
  } else if (raw.classes && typeof raw.classes === 'object') {
    const clsList = ((raw.classes as Record<string, unknown>).fromClassList || []) as Record<string, unknown>[];
    classes = clsList.map((c) => String(c.name) as ClassName).filter(Boolean);
  }
  const srcLookup = options.spellSourcesMap?.[source]?.[name];
  if (srcLookup?.class && classes.length === 0) {
    classes = Array.from(new Set(srcLookup.class.map((c) => c.name as ClassName).filter(Boolean)));
  }
  if (srcLookup?.subclass) {
    subclassAccess = Array.from(
      new Set(srcLookup.subclass.map((sc) => sc.subclass?.name).filter(Boolean) as string[])
    );
  }

  const timeArr = Array.isArray(raw.time) ? (raw.time as Record<string, unknown>[]) : [];
  const castingTime = timeArr[0] ? `${timeArr[0].number || 1} ${timeArr[0].unit || 'action'}` : '1 Action';
  const durationArr = Array.isArray(raw.duration) ? (raw.duration as Record<string, unknown>[]) : [];
  const concentration = durationArr.some((d) => Boolean(d.concentration));
  const duration = durationArr[0]
    ? `${concentration ? 'Concentration, ' : ''}${(durationArr[0].duration as Record<string, unknown>)?.amount || ''} ${(durationArr[0].duration as Record<string, unknown>)?.type || durationArr[0].type || 'Instantaneous'}`.trim()
    : 'Instantaneous';
  const ritual = Boolean((raw.meta as Record<string, unknown> | undefined)?.ritual);
  const rangeObj = raw.range as Record<string, unknown> | undefined;
  const distObj = rangeObj?.distance as Record<string, unknown> | undefined;
  const range = distObj?.amount ? `${distObj.amount} ${distObj.type || 'ft'}` : String(distObj?.type || 'Self');

  const auto = extractActionAutomation(name, `${description}\n${higherLevel}`);
  const saveArr = Array.isArray(raw.savingThrow) ? (raw.savingThrow as string[]) : [];
  const saveAbility = saveArr[0] ? ABILITY_WORD_MAP[saveArr[0].toLowerCase()] : auto.saveAbility;
  const dmgInflict = Array.isArray(raw.damageInflict) ? (raw.damageInflict as string[]) : [];
  const condInflict = Array.isArray(raw.conditionInflict) ? (raw.conditionInflict as string[]) : [];
  const spellAttack = Array.isArray(raw.spellAttack) ? (raw.spellAttack as string[]) : [];
  const attackType = spellAttack[0] === 'M' ? 'melee' : spellAttack[0] === 'R' ? 'ranged' : undefined;
  const healMatch = description.match(/regains?\s+(?:\{@dice\s+([^}|]+)\}|(\d+d\d+(?:\s*\+\s*\d+)?))\s+hit\s+points/i);

  return enrichSpellAutomation({
    id: slugifyId('sp', source, name),
    name,
    category: 'spell',
    source,
    edition,
    isHomebrew: options.isHomebrew,
    level: Number(raw.level ?? 0),
    school: SCHOOL_MAP[String(raw.school || 'V')] || 'Evocation',
    castingTime,
    range,
    components: raw.components ? Object.keys(raw.components as Record<string, unknown>).join(', ').toUpperCase() : 'V, S',
    duration,
    concentration,
    ritual,
    classes: classes.length > 0 ? classes : ['Wizard'],
    subclassAccess: subclassAccess.length > 0 ? subclassAccess : undefined,
    description,
    higherLevel: higherLevel || undefined,
    attackType,
    saveAbility,
    halfOnSave: auto.halfOnSave ?? /half\s+as\s+much/i.test(description),
    damageDice: auto.damageDice,
    damageType: normalizeDamageType(dmgInflict[0]) || auto.damageType,
    healDice: healMatch ? (healMatch[1] || healMatch[2]).replace(/\s+/g, '') : undefined,
    aoe: auto.aoe,
    conditionOnFail: normalizeCondition(condInflict[0]) || auto.autoTriggers?.[0]?.conditionOnFail,
  });
}

export function parseItem5e(raw: Record<string, unknown>, isHomebrew?: boolean): Item5e {
  const name = String(raw.name || 'Unknown Item');
  const source = String(raw.source || (isHomebrew ? 'HB' : 'DMG'));
  const edition = detectEdition(source, isHomebrew);
  const typeCode = String(raw.type || '').toUpperCase();
  const rarityRaw = String(raw.rarity || 'none').toLowerCase();
  const rarity = (['none', 'common', 'uncommon', 'rare', 'very rare', 'legendary', 'artifact'].includes(rarityRaw)
    ? rarityRaw
    : 'none') as ItemRarity;

  const itemType: ItemCategory =
    typeCode.startsWith('M') || typeCode.startsWith('R')
      ? 'weapon'
      : typeCode.startsWith('LA') || typeCode.startsWith('MA') || typeCode.startsWith('HA')
        ? 'armor'
        : typeCode === 'S'
          ? 'shield'
          : typeCode === 'P'
            ? 'potion'
            : typeCode === 'SC'
              ? 'scroll'
              : typeCode === 'WD'
                ? 'wand'
                : typeCode === 'ST' || typeCode === 'RD'
                  ? 'staff'
                  : typeCode === 'RG'
                    ? 'ring'
                    : typeCode === 'T' || typeCode === 'AT'
                      ? 'tool'
                      : rarity !== 'none'
                        ? 'magic_item'
                        : 'gear';

  const dmgTypeMap: Record<string, DamageType> = {
    S: 'slashing',
    P: 'piercing',
    B: 'bludgeoning',
  };

  const weapon = raw.dmg1
    ? {
        kind: (raw.weaponCategory === 'martial' ? 'martial' : 'simple') as 'simple' | 'martial',
        range: (typeCode.startsWith('R') ? 'ranged' : 'melee') as 'melee' | 'ranged',
        damageDice: String(raw.dmg1),
        damageType: dmgTypeMap[String(raw.dmgType || 'S')] || 'slashing',
        properties: Array.isArray(raw.property) ? (raw.property as string[]) : [],
        magicBonus: raw.bonusWeapon ? Number(raw.bonusWeapon) : undefined,
      }
    : undefined;

  const armor =
    raw.ac && (itemType === 'armor' || itemType === 'shield')
      ? {
          kind: (itemType === 'shield'
            ? 'shield'
            : typeCode.startsWith('LA')
              ? 'light'
              : typeCode.startsWith('MA')
                ? 'medium'
                : 'heavy') as 'light' | 'medium' | 'heavy' | 'shield',
          baseAc: Number(raw.ac),
          dexCap: typeCode.startsWith('HA') ? 0 : typeCode.startsWith('MA') ? 2 : undefined,
          strReq: raw.strength ? Number(raw.strength) : undefined,
          stealthDisadv: Boolean(raw.stealth),
          magicBonus: raw.bonusAc ? Number(raw.bonusAc) : undefined,
        }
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
    costGp: raw.value ? Math.round((Number(raw.value) / 100) * 100) / 100 : 0,
    weightLb: Number(raw.weight || 0),
    reqAttune: Boolean(raw.reqAttune),
    description: flatten5eEntries(raw.entries) || `${itemType} (${source})`,
    weapon,
    armor,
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
): { entities: AnyEntity5e[]; metaName?: string; sourceCode?: string; author?: string } {
  const entities: AnyEntity5e[] = [];
  const allowed = options.allowedSources;
  const keepSource = (src: unknown) => {
    if (!allowed || allowed.size === 0) return true;
    return allowed.has(String(src || '').toUpperCase());
  };

  const sources = bundle._meta?.sources || [];
  const sourceCode = sources[0]?.json;
  const metaName = sources[0]?.full;
  const author = sources[0]?.authors?.join(', ');

  if (Array.isArray(bundle.monster)) {
    const resolved = resolve5eCopies(bundle.monster);
    for (const m of resolved) {
      if (keepSource(m.source)) entities.push(parseMonster5e(m, options));
    }
  }

  if (Array.isArray(bundle.spell)) {
    const resolved = resolve5eCopies(bundle.spell);
    for (const s of resolved) {
      if (keepSource(s.source)) entities.push(parseSpell5e(s, options));
    }
  }

  const rawItems = [
    ...(Array.isArray(bundle.baseitem) ? bundle.baseitem : []),
    ...(Array.isArray(bundle.item) ? bundle.item : []),
  ];
  if (rawItems.length > 0) {
    const resolved = resolve5eCopies(rawItems);
    for (const it of resolved) {
      if (keepSource(it.source)) entities.push(enrichMagicItemAutomation(parseItem5e(it, options.isHomebrew)));
    }
  }

  if (Array.isArray(bundle.feat)) {
    for (const raw of bundle.feat) {
      if (!keepSource(raw.source)) continue;
      const name = String(raw.name || 'Feat');
      const source = String(raw.source || 'PHB');
      const catRaw = String(raw.category || 'G');
      const featCategory: Feat5e['featCategory'] =
        catRaw === 'O' ? 'Origin' : catRaw === 'FS' ? 'Fighting Style' : catRaw === 'EB' ? 'Epic Boon' : 'General';
      entities.push(
        enrichFeatAutomation({
          id: slugifyId('ft', source, name),
          name,
          category: 'feat',
          source,
          edition: detectEdition(source, options.isHomebrew),
          isHomebrew: options.isHomebrew,
          featCategory,
          prerequisite: parse5ePrerequisite(raw.prerequisite),
          description: flatten5eEntries(raw.entries),
        })
      );
    }
  }

  if (Array.isArray(bundle.optionalfeature)) {
    for (const raw of bundle.optionalfeature) {
      if (!keepSource(raw.source)) continue;
      const name = String(raw.name || 'Optional Feature');
      const source = String(raw.source || 'PHB');
      const prereq = parse5ePrerequisite(raw.prerequisite);
      entities.push(
        enrichOptionalFeatureAutomation({
          id: slugifyId('opt', source, name),
          name,
          category: 'optionalfeature',
          source,
          edition: detectEdition(source, options.isHomebrew),
          isHomebrew: options.isHomebrew,
          featureType: Array.isArray(raw.featureType) ? (raw.featureType as string[]) : ['OTHER'],
          prerequisite: prereq?.text,
          description: flatten5eEntries(raw.entries),
        })
      );
    }
  }

  if (Array.isArray(bundle.race)) {
    for (const raw of bundle.race) {
      if (!keepSource(raw.source)) continue;
      const name = String(raw.name || 'Race');
      const source = String(raw.source || 'PHB');
      const size = (Array.isArray(raw.size) ? raw.size[0] : 'M') as CreatureSize;
      const speed = typeof raw.speed === 'number' ? raw.speed : Number((raw.speed as Record<string, unknown> | undefined)?.walk || 30);
      const rawText = JSON.stringify(raw.resist || '') + ' ' + flatten5eEntries(raw.entries);
      entities.push(
        enrichSpeciesAutomation(
          {
            id: slugifyId('rc', source, name),
            name,
            category: 'race',
            source,
            edition: detectEdition(source, options.isHomebrew),
            isHomebrew: options.isHomebrew,
            size,
            speed,
            darkvision: raw.darkvision ? Number(raw.darkvision) : undefined,
            traits: [],
            languages: ['Common'],
            description: flatten5eEntries(raw.entries) || `${name} (${source})`,
          },
          rawText
        )
      );
    }
  }

  if (Array.isArray(bundle.background)) {
    for (const raw of bundle.background) {
      if (!keepSource(raw.source)) continue;
      const name = String(raw.name || 'Background');
      const source = String(raw.source || 'PHB');
      entities.push({
        id: slugifyId('bg', source, name),
        name,
        category: 'background',
        source,
        edition: detectEdition(source, options.isHomebrew),
        isHomebrew: options.isHomebrew,
        skills: [],
        startingGoldGp: 15,
        equipment: [],
        description: flatten5eEntries(raw.entries) || `${name} (${source})`,
      });
    }
  }

  if (Array.isArray(bundle.class)) {
    const allClassFeatures = Array.isArray(bundle.classFeature) ? bundle.classFeature : [];
    const allSubFeatures = Array.isArray(bundle.subclassFeature) ? bundle.subclassFeature : [];
    for (const raw of bundle.class) {
      if (!keepSource(raw.source)) continue;
      const name = String(raw.name || 'Class');
      const source = String(raw.source || 'PHB');
      const hd = Number((raw.hd as Record<string, unknown> | undefined)?.faces || 8);
      const profs = Array.isArray(raw.proficiency) ? (raw.proficiency as AbilityKey[]) : [];
      const spellAb = raw.spellcastingAbility ? ABILITY_WORD_MAP[String(raw.spellcastingAbility).toLowerCase()] : undefined;
      const clsFeatures = allClassFeatures
        .filter(
          (cf) =>
            String(cf.className || '').toLowerCase() === name.toLowerCase() &&
            (!cf.classSource || String(cf.classSource).toUpperCase() === source.toUpperCase())
        )
        .map((cf) => ({
          level: Number(cf.level || 1),
          name: String(cf.name || 'Feature'),
          description: flatten5eEntries(cf.entries),
        }));
      const subs = (Array.isArray(bundle.subclass) ? bundle.subclass : [])
        .filter((sc) => String(sc.className || '').toLowerCase() === name.toLowerCase())
        .map((sc) => {
          const scName = String(sc.name || 'Subclass');
          const scShort = String(sc.shortName || scName);
          const scSource = String(sc.source || source);
          const scFeatures = allSubFeatures
            .filter(
              (sf) =>
                String(sf.className || '').toLowerCase() === name.toLowerCase() &&
                (String(sf.subclassShortName || '').toLowerCase() === scShort.toLowerCase() ||
                  String(sf.subclassName || '').toLowerCase() === scName.toLowerCase())
            )
            .map((sf) => ({
              level: Number(sf.level || 3),
              name: String(sf.name || 'Subclass Feature'),
              description: flatten5eEntries(sf.entries),
            }));
          return {
            name: scName,
            source: scSource,
            edition: detectEdition(scSource, options.isHomebrew),
            level: Number(scFeatures[0]?.level || 3),
            description: flatten5eEntries(sc.entries),
            features: scFeatures,
          };
        });
      entities.push(
        enrichClassAutomation({
          id: slugifyId('cls', source, name),
          name,
          className: name as ClassName,
          category: 'class',
          source,
          edition: detectEdition(source, options.isHomebrew),
          isHomebrew: options.isHomebrew,
          hitDie: hd,
          primaryAbility: profs.slice(0, 1),
          savingThrows: profs.slice(0, 2),
          armorProficiencies: [],
          weaponProficiencies: [],
          skillChoices: { count: 2, from: [] },
          spellcastingType: spellAb ? 'full' : name.toLowerCase() === 'artificer' ? 'half' : 'none',
          spellcastingAbility: spellAb,
          description: `${name} (${source})`,
          features: clsFeatures,
          subclasses: subs,
          startingEquipment: [],
        } as Class5e)
      );
    }
  }

  if (Array.isArray(bundle.table)) {
    for (const raw of bundle.table) {
      if (!keepSource(raw.source)) continue;
      const name = String(raw.name || 'Table');
      const source = String(raw.source || 'DMG');
      const rawRows = Array.isArray(raw.rows) ? (raw.rows as unknown[][]) : [];
      entities.push({
        id: slugifyId('tbl', source, name),
        name,
        category: 'table',
        source,
        edition: detectEdition(source, options.isHomebrew),
        isHomebrew: options.isHomebrew,
        tableType: 'custom',
        dice: `1d${Math.max(1, rawRows.length)}`,
        rows: rawRows.map((r, i) => ({
          min: i + 1,
          max: i + 1,
          result: Array.isArray(r) ? r.map(flatten5eEntries).join(' — ') : flatten5eEntries(r),
        })),
      } as Table5e);
    }
  }

  if (Array.isArray(bundle.condition)) {
    for (const raw of bundle.condition) {
      if (!keepSource(raw.source)) continue;
      const name = String(raw.name || 'Condition');
      const source = String(raw.source || 'PHB');
      entities.push({
        id: slugifyId('cond', source, name),
        name,
        category: 'condition',
        source,
        edition: detectEdition(source, options.isHomebrew),
        isHomebrew: options.isHomebrew,
        color: '#f59e0b',
        shortLabel: name.slice(0, 3).toUpperCase(),
        effects: [flatten5eEntries(raw.entries)],
        automationNotes: '',
      } as Condition5e);
    }
  }

  if (Array.isArray(bundle.entities)) {
    for (const ent of bundle.entities) {
      if (ent && ent.id && ent.name && ent.category) {
        entities.push({ ...ent, isHomebrew: options.isHomebrew ?? ent.isHomebrew });
      }
    }
  }

  return { entities, metaName, sourceCode, author };
}
