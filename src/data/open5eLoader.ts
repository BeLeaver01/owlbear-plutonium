import type {
  AbilityKey,
  AnyEntity5e,
  ClassName,
  CreatureSize,
  DamageType,
  InstalledBookRecord,
  Item5e,
  ItemRarity,
  Monster5e,
  MonsterAction,
  Spell5e,
} from '../types/dnd';
import { computeCountsByCategory, db, saveInstalledBook, toStoredEntity } from './db';
import { extractActionAutomation, slugifyId } from './deepParser5e';
import {
  enrichFeatAutomation,
  enrichMagicItemAutomation,
  enrichSpeciesAutomation,
  enrichSpellAutomation,
} from './automationParsers';

export interface Open5eBookDef {
  slug: string;
  sourceCode: string;
  title: string;
  subtitle: string;
  license: string;
  endpoints: ('monsters' | 'spells' | 'magicitems' | 'weapons' | 'armor' | 'feats' | 'races' | 'backgrounds')[];
}

export const OPEN5E_CATALOG: Open5eBookDef[] = [
  {
    slug: 'wotc-srd',
    sourceCode: 'WOTC-SRD',
    title: '5e Core Rules (Full SRD 5.1)',
    subtitle: '322 Monsters • 319 Spells • 237 Magic Items • Weapons & Armor',
    license: 'OGL',
    endpoints: ['monsters', 'spells', 'magicitems', 'weapons', 'armor', 'feats', 'races', 'backgrounds'],
  },
  {
    slug: 'tob',
    sourceCode: 'TOB',
    title: 'Tome of Beasts',
    subtitle: 'Kobold Press — 400+ legendary monsters',
    license: 'OGL',
    endpoints: ['monsters'],
  },
  {
    slug: 'tob2',
    sourceCode: 'TOB2',
    title: 'Tome of Beasts 2',
    subtitle: 'Kobold Press — 400+ new monsters',
    license: 'OGL',
    endpoints: ['monsters'],
  },
  {
    slug: 'tob3',
    sourceCode: 'TOB3',
    title: 'Tome of Beasts 3',
    subtitle: 'Kobold Press — 400+ monsters, volume 3',
    license: 'OGL',
    endpoints: ['monsters'],
  },
  {
    slug: 'tob-2023',
    sourceCode: 'TOB-2023',
    title: 'Tome of Beasts 2023',
    subtitle: 'Kobold Press — revised 2023 edition',
    license: 'OGL',
    endpoints: ['monsters'],
  },
  {
    slug: 'cc',
    sourceCode: 'CC',
    title: 'Creature Codex',
    subtitle: 'Kobold Press — monsters and bosses across many CRs',
    license: 'OGL',
    endpoints: ['monsters'],
  },
  {
    slug: 'dmag',
    sourceCode: 'DMAG',
    title: 'Deep Magic 5e',
    subtitle: 'Kobold Press — 700+ additional spells',
    license: 'OGL',
    endpoints: ['spells'],
  },
  {
    slug: 'dmag-e',
    sourceCode: 'DMAG-E',
    title: 'Deep Magic Extended',
    subtitle: 'Kobold Press — supplementary spells for special traditions',
    license: 'OGL',
    endpoints: ['spells'],
  },
  {
    slug: 'vom',
    sourceCode: 'VOM',
    title: 'Vault of Magic',
    subtitle: 'Kobold Press — library of 900+ Magic Items',
    license: 'OGL',
    endpoints: ['magicitems'],
  },
  {
    slug: 'toh',
    sourceCode: 'TOH',
    title: 'Tome of Heroes',
    subtitle: 'Kobold Press — character options, ancestries, items and spells',
    license: 'OGL',
    endpoints: ['spells', 'magicitems', 'feats', 'races', 'backgrounds'],
  },
  {
    slug: 'a5e',
    sourceCode: 'A5E',
    title: 'Level Up Advanced 5e',
    subtitle: 'EN Publishing — CC-BY-4.0 library of spells and items',
    license: 'CC-BY-4.0',
    endpoints: ['spells', 'magicitems', 'feats'],
  },
  {
    slug: 'menagerie',
    sourceCode: 'MENAGERIE',
    title: 'A5E Monstrous Menagerie',
    subtitle: 'EN Publishing — monsters designed for deep tactics',
    license: 'OGL',
    endpoints: ['monsters'],
  },
  {
    slug: 'taldorei',
    sourceCode: 'TALDOREI',
    title: "Critical Role: Tal'Dorei",
    subtitle: 'Monsters and options from the world of Exandria',
    license: 'OGL',
    endpoints: ['monsters', 'feats', 'backgrounds'],
  },
  {
    slug: 'blackflag',
    sourceCode: 'BFRD',
    title: 'Black Flag SRD',
    subtitle: 'Tales of the Valiant — 5e system under the ORC License',
    license: 'ORC',
    endpoints: ['monsters', 'spells', 'magicitems'],
  },
  {
    slug: 'kp',
    sourceCode: 'KP',
    title: 'Kobold Press Compilation',
    subtitle: 'Curated monsters, spells and items',
    license: 'OGL',
    endpoints: ['monsters', 'spells', 'magicitems'],
  },
  {
    slug: 'warlock',
    sourceCode: 'WARLOCK',
    title: 'Warlock Archives',
    subtitle: 'Dark fantasy monster and spell collection',
    license: 'OGL',
    endpoints: ['monsters', 'spells'],
  },
  {
    slug: 'o5e',
    sourceCode: 'O5E',
    title: 'Open5e Original Content',
    subtitle: 'Original supplementary content from Open5e',
    license: 'OGL',
    endpoints: ['monsters', 'spells', 'magicitems'],
  },
];

const SIZE_MAP: Record<string, CreatureSize> = {
  tiny: 'T',
  small: 'S',
  medium: 'M',
  large: 'L',
  huge: 'H',
  gargantuan: 'G',
};

const VALID_CLASSES: ClassName[] = [
  'Barbarian',
  'Bard',
  'Cleric',
  'Druid',
  'Fighter',
  'Monk',
  'Paladin',
  'Ranger',
  'Rogue',
  'Sorcerer',
  'Warlock',
  'Wizard',
];

const VALID_DAMAGE: DamageType[] = [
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

function parseDmgTypes(raw: unknown): DamageType[] {
  if (!raw) return [];
  const str = String(raw).toLowerCase();
  return VALID_DAMAGE.filter((dt) => str.includes(dt));
}

export function normalizeOpen5eMonster(raw: Record<string, unknown>, sourceCode: string): Monster5e {
  const name = String(raw.name || 'Creature');
  const rawActions = Array.isArray(raw.actions) ? (raw.actions as Record<string, unknown>[]) : [];
  const allNames = rawActions.map((a) => String(a.name || '')).filter(Boolean);

  const mapAction = (a: Record<string, unknown>, i: number, category: MonsterAction['category']): MonsterAction => {
    const aName = String(a.name || 'Action');
    const description = String(a.desc || '');
    const auto = extractActionAutomation(aName, description, allNames);
    const atkBonus = typeof a.attack_bonus === 'number' ? a.attack_bonus : auto.attackBonus;
    const dmgDice = typeof a.damage_dice === 'string' && a.damage_dice ? a.damage_dice : auto.damageDice;
    return {
      id: `${slugifyId('o5e-act', sourceCode, `${name}-${aName}`)}-${i}`,
      name: aName,
      category,
      description,
      ...auto,
      attackBonus: atkBonus,
      damageDice: dmgDice,
    };
  };

  const speedObj = (raw.speed || {}) as Record<string, unknown>;
  const speedStr = Object.entries(speedObj)
    .filter(([, v]) => v !== null && v !== undefined && v !== false)
    .map(([k, v]) => (k === 'walk' ? `${v} ft` : `${k} ${v} ft`))
    .join(', ') || '30 ft';

  const saves: Partial<Record<AbilityKey, number>> = {};
  for (const [k, field] of [
    ['str', 'strength_save'],
    ['dex', 'dexterity_save'],
    ['con', 'constitution_save'],
    ['int', 'intelligence_save'],
    ['wis', 'wisdom_save'],
    ['cha', 'charisma_save'],
  ] as [AbilityKey, string][]) {
    if (typeof raw[field] === 'number') saves[k] = raw[field] as number;
  }

  return {
    id: slugifyId('o5e-mon', sourceCode, name),
    name,
    category: 'monster',
    source: sourceCode,
    edition: '2014',
    size: SIZE_MAP[String(raw.size || 'medium').toLowerCase()] || 'M',
    type: String(raw.type || 'Humanoid'),
    alignment: String(raw.alignment || 'Unaligned'),
    ac: Number(raw.armor_class ?? 10),
    acNotes: raw.armor_desc ? String(raw.armor_desc) : undefined,
    hp: Number(raw.hit_points ?? 10),
    hpFormula: String(raw.hit_dice || '2d8'),
    speed: speedStr,
    abilities: {
      str: Number(raw.strength ?? 10),
      dex: Number(raw.dexterity ?? 10),
      con: Number(raw.constitution ?? 10),
      int: Number(raw.intelligence ?? 10),
      wis: Number(raw.wisdom ?? 10),
      cha: Number(raw.charisma ?? 10),
    },
    saves: Object.keys(saves).length ? saves : undefined,
    senses: raw.senses ? String(raw.senses) : undefined,
    languages: raw.languages ? String(raw.languages) : undefined,
    cr: String(raw.challenge_rating ?? '0'),
    xp: 0,
    resist: parseDmgTypes(raw.damage_resistances),
    immune: parseDmgTypes(raw.damage_immunities),
    vulnerable: parseDmgTypes(raw.damage_vulnerabilities),
    conditionImmune: raw.condition_immunities
      ? String(raw.condition_immunities).split(',').map((s) => s.trim()).filter(Boolean)
      : undefined,
    traits: (Array.isArray(raw.special_abilities) ? (raw.special_abilities as Record<string, unknown>[]) : []).map((t, i) => mapAction(t, i, 'trait')),
    actions: rawActions.map((a, i) => mapAction(a, i, 'action')),
    reactions: Array.isArray(raw.reactions)
      ? (raw.reactions as Record<string, unknown>[]).map((r, i) => mapAction(r, i, 'reaction'))
      : undefined,
    legendaryActions: Array.isArray(raw.legendary_actions)
      ? (raw.legendary_actions as Record<string, unknown>[]).map((l, i) => mapAction(l, i, 'legendary'))
      : undefined,
  };
}

export function normalizeOpen5eSpell(raw: Record<string, unknown>, sourceCode: string): Spell5e {
  const name = String(raw.name || 'Spell');
  const desc = String(raw.desc || '');
  const higherLevel = raw.higher_level ? String(raw.higher_level) : undefined;
  const classStr = String(raw.dnd_class || raw.spell_lists || '');
  const classes = VALID_CLASSES.filter((c) => classStr.toLowerCase().includes(c.toLowerCase()));
  const schoolRaw = String(raw.school || 'Evocation');
  const school = (['Abjuration', 'Conjuration', 'Divination', 'Enchantment', 'Evocation', 'Illusion', 'Necromancy', 'Transmutation'].find(
    (s) => s.toLowerCase() === schoolRaw.toLowerCase()
  ) || 'Evocation') as Spell5e['school'];

  const auto = extractActionAutomation(name, `${desc}\n${higherLevel || ''}`);
  const saveWordMatch = desc.match(/(strength|dexterity|constitution|intelligence|wisdom|charisma)\s+saving\s+throw/i);
  const saveWordMap: Record<string, AbilityKey> = {
    strength: 'str',
    dexterity: 'dex',
    constitution: 'con',
    intelligence: 'int',
    wisdom: 'wis',
    charisma: 'cha',
  };
  const saveAbility = auto.saveAbility || (saveWordMatch ? saveWordMap[saveWordMatch[1].toLowerCase()] : undefined);
  const halfOnSave = auto.halfOnSave ?? (saveAbility ? /half\s+as\s+much\s+damage|half\s+damage/i.test(desc) : undefined);
  const healMatch = desc.match(/regains?\s+(\d+d\d+(?:\s*\+\s*\d+)?)\s+hit\s+points/i);
  const attackType = /ranged spell attack/i.test(desc)
    ? 'ranged'
    : /melee spell attack/i.test(desc)
      ? 'melee'
      : undefined;

  return {
    id: slugifyId('o5e-sp', sourceCode, name),
    name,
    category: 'spell',
    source: sourceCode,
    edition: '2014',
    level: Number(raw.level_int ?? 0),
    school,
    castingTime: String(raw.casting_time || '1 Action'),
    range: String(raw.range || '60 ft'),
    components: String(raw.components || 'V, S'),
    duration: String(raw.duration || 'Instantaneous'),
    concentration: String(raw.requires_concentration || raw.concentration || '').toLowerCase() === 'yes' || raw.concentration === true,
    ritual: String(raw.can_be_cast_as_ritual || raw.ritual || '').toLowerCase() === 'yes' || raw.ritual === true,
    classes: classes.length > 0 ? classes : ['Wizard'],
    description: desc,
    higherLevel,
    attackType,
    saveAbility,
    halfOnSave,
    damageDice: auto.damageDice,
    damageType: auto.damageType,
    healDice: healMatch ? healMatch[1].replace(/\s+/g, '') : undefined,
    aoe: auto.aoe,
    conditionOnFail: auto.autoTriggers?.[0]?.conditionOnFail,
  };
}

export function normalizeOpen5eMagicItem(raw: Record<string, unknown>, sourceCode: string): Item5e {
  const name = String(raw.name || 'Magic Item');
  const rarityRaw = String(raw.rarity || 'uncommon').toLowerCase();
  const rarity = (['none', 'common', 'uncommon', 'rare', 'very rare', 'legendary', 'artifact'].includes(rarityRaw)
    ? rarityRaw
    : 'uncommon') as ItemRarity;
  const typeLower = String(raw.type || '').toLowerCase();
  const itemType: Item5e['itemType'] = typeLower.includes('potion')
    ? 'potion'
    : typeLower.includes('scroll')
      ? 'scroll'
      : typeLower.includes('wand')
        ? 'wand'
        : typeLower.includes('staff')
          ? 'staff'
          : typeLower.includes('ring')
            ? 'ring'
            : typeLower.includes('weapon')
              ? 'weapon'
              : typeLower.includes('armor')
                ? 'armor'
                : 'magic_item';

  return enrichMagicItemAutomation({
    id: slugifyId('o5e-it', sourceCode, name),
    name,
    category: 'item',
    source: sourceCode,
    edition: '2014',
    itemType,
    rarity,
    costGp: rarity === 'common' ? 75 : rarity === 'uncommon' ? 350 : rarity === 'rare' ? 2000 : rarity === 'very rare' ? 10000 : 500,
    weightLb: 1,
    reqAttune: Boolean(raw.requires_attunement && String(raw.requires_attunement).trim().length > 0),
    description: String(raw.desc || ''),
  });
}

async function fetchOpen5ePages(
  endpoint: string,
  slug: string,
  onProgress?: (msg: string, pct?: number) => void
): Promise<Record<string, unknown>[]> {
  const results: Record<string, unknown>[] = [];
  let url: string | null = `https://api.open5e.com/v1/${endpoint}/?document__slug=${encodeURIComponent(slug)}&limit=200`;
  let totalCount = 0;

  while (url) {
    const res = await fetch(url);
    if (!res.ok) break;
    const data = (await res.json()) as { count?: number; next?: string | null; results?: Record<string, unknown>[] };
    if (typeof data.count === 'number') totalCount = data.count;
    if (Array.isArray(data.results)) results.push(...data.results);
    const pct = totalCount > 0 ? Math.min(99, Math.round((results.length / totalCount) * 100)) : undefined;
    onProgress?.(`Downloading ${endpoint}: ${results.length}${totalCount ? `/${totalCount}` : ''}`, pct);
    url = data.next || null;
  }
  return results;
}

export async function installOpen5eBook(
  slug: string,
  onProgress?: (msg: string, pct?: number) => void
): Promise<{ book: InstalledBookRecord; error?: string }> {
  const def = OPEN5E_CATALOG.find((b) => b.slug === slug);
  if (!def) {
    throw new Error(`Open5e book not found, slug: ${slug}`);
  }

  const collected: AnyEntity5e[] = [];
  try {
    for (let i = 0; i < def.endpoints.length; i++) {
      const ep = def.endpoints[i];
      onProgress?.(`[${def.sourceCode}] Fetching category ${ep}...`, Math.round((i / def.endpoints.length) * 100));
      const rows = await fetchOpen5ePages(ep, slug, (m) => onProgress?.(`[${def.sourceCode}] ${m}`, Math.round(((i + 0.5) / def.endpoints.length) * 100)));
      if (ep === 'monsters') {
        collected.push(...rows.map((r) => normalizeOpen5eMonster(r, def.sourceCode)));
      } else if (ep === 'spells') {
        collected.push(...rows.map((r) => enrichSpellAutomation(normalizeOpen5eSpell(r, def.sourceCode))));
      } else if (ep === 'magicitems') {
        collected.push(...rows.map((r) => normalizeOpen5eMagicItem(r, def.sourceCode)));
      } else if (ep === 'weapons') {
        collected.push(
          ...rows.map((r): Item5e => ({
            id: slugifyId('o5e-wpn', def.sourceCode, String(r.name || 'Weapon')),
            name: String(r.name || 'Weapon'),
            category: 'item',
            source: def.sourceCode,
            edition: '2014',
            itemType: 'weapon',
            rarity: 'none',
            costGp: Number(String(r.cost || '1').replace(/[^0-9.]/g, '')) || 1,
            weightLb: Number(String(r.weight || '1').replace(/[^0-9.]/g, '')) || 1,
            description: `${r.category || ''} — ${r.damage_dice || ''} ${r.damage_type || ''}`,
            weapon: {
              kind: String(r.category || '').toLowerCase().includes('martial') ? 'martial' : 'simple',
              range: String(r.category || '').toLowerCase().includes('ranged') ? 'ranged' : 'melee',
              damageDice: String(r.damage_dice || '1d4'),
              damageType: parseDmgTypes(r.damage_type)[0] || 'slashing',
              properties: Array.isArray(r.properties) ? (r.properties as string[]) : [],
            },
          }))
        );
      } else if (ep === 'armor') {
        collected.push(
          ...rows.map((r): Item5e => ({
            id: slugifyId('o5e-arm', def.sourceCode, String(r.name || 'Armor')),
            name: String(r.name || 'Armor'),
            category: 'item',
            source: def.sourceCode,
            edition: '2014',
            itemType: String(r.category || '').toLowerCase().includes('shield') ? 'shield' : 'armor',
            rarity: 'none',
            costGp: Number(String(r.cost || '10').replace(/[^0-9.]/g, '')) || 10,
            weightLb: Number(String(r.weight || '10').replace(/[^0-9.]/g, '')) || 10,
            description: `${r.category || ''} — AC ${r.ac_string || r.base_ac || 10}`,
            armor: {
              kind: String(r.category || '').toLowerCase().includes('heavy')
                ? 'heavy'
                : String(r.category || '').toLowerCase().includes('medium')
                  ? 'medium'
                  : String(r.category || '').toLowerCase().includes('shield')
                    ? 'shield'
                    : 'light',
              baseAc: Number(r.base_ac ?? 10),
              dexCap: r.plus_dex_mod === false ? 0 : String(r.category || '').toLowerCase().includes('medium') ? 2 : undefined,
              stealthDisadv: Boolean(r.stealth_disadvantage),
            },
          }))
        );
      } else if (ep === 'feats') {
        collected.push(
          ...rows.map((r) =>
            enrichFeatAutomation({
              id: slugifyId('o5e-ft', def.sourceCode, String(r.name || 'Feat')),
              name: String(r.name || 'Feat'),
              category: 'feat' as const,
              source: def.sourceCode,
              edition: '2014' as const,
              featCategory: 'General' as const,
              prerequisite: r.prerequisite ? { text: String(r.prerequisite) } : undefined,
              description: String(r.desc || ''),
            })
          )
        );
      } else if (ep === 'races') {
        collected.push(
          ...rows.map((r) =>
            enrichSpeciesAutomation(
              {
                id: slugifyId('o5e-rc', def.sourceCode, String(r.name || 'Race')),
                name: String(r.name || 'Race'),
                category: 'race' as const,
                source: def.sourceCode,
                edition: '2014' as const,
                size: 'M' as const,
                speed: Number((r.speed as Record<string, unknown> | undefined)?.walk || 30),
                traits: [],
                languages: ['Common'],
                description: String(r.desc || ''),
              },
              `${r.traits || ''} ${r.vision || ''} ${r.size || ''}`
            )
          )
        );
      } else if (ep === 'backgrounds') {
        collected.push(
          ...rows.map((r) => ({
            id: slugifyId('o5e-bg', def.sourceCode, String(r.name || 'Background')),
            name: String(r.name || 'Background'),
            category: 'background' as const,
            source: def.sourceCode,
            edition: '2014' as const,
            skills: [],
            startingGoldGp: 15,
            equipment: [],
            description: String(r.desc || ''),
          }))
        );
      }
    }

    if (collected.length > 0) {
      await db.entities.bulkPut(collected.map(toStoredEntity));
    }

    const book: InstalledBookRecord = {
      id: `book-open5e-${def.slug}`,
      sourceCode: def.sourceCode,
      title: def.title,
      origin: 'open5e',
      license: def.license,
      edition: '2014',
      counts: computeCountsByCategory(collected),
      totalCount: collected.length,
      enabled: true,
      installedAt: Date.now(),
      slug: def.slug,
    };
    await saveInstalledBook(book);
    onProgress?.(`Installed ${def.title} (${collected.length} entries)`, 100);
    return { book };
  } catch (err) {
    return {
      book: {
        id: `book-open5e-${def.slug}`,
        sourceCode: def.sourceCode,
        title: def.title,
        origin: 'open5e',
        edition: '2014',
        counts: {},
        totalCount: 0,
        enabled: false,
        installedAt: Date.now(),
        slug: def.slug,
      },
      error: err instanceof Error ? err.message : 'Could not connect to the Open5e API',
    };
  }
}
