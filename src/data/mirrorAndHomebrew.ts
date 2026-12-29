import type { AnyEntity5e, CreatureSize, HomebrewPack, Monster5e, Spell5e, Item5e, ClassName } from '../types/dnd';
import { db, toStoredEntity } from './db';

function parseCrValue(cr: unknown): string {
  if (!cr) return '0';
  if (typeof cr === 'string') return cr;
  if (typeof cr === 'object' && cr !== null && 'cr' in cr) {
    return String((cr as Record<string, unknown>).cr);
  }
  return '0';
}

function parseAcValue(ac: unknown): number {
  if (typeof ac === 'number') return ac;
  if (Array.isArray(ac) && ac.length > 0) {
    const first = ac[0];
    if (typeof first === 'number') return first;
    if (typeof first === 'object' && first !== null && 'ac' in first) {
      return Number((first as Record<string, unknown>).ac) || 10;
    }
  }
  return 10;
}

function normalize5eMonster(raw: Record<string, unknown>, baseUrl?: string, isHomebrew?: boolean): Monster5e {
  const name = String(raw.name || 'Unknown Creature');
  const source = String(raw.source || (isHomebrew ? 'HB' : 'MM'));
  const edition = source.startsWith('X') ? '2024' : isHomebrew ? 'homebrew' : '2014';
  const hpObj = (raw.hp || {}) as Record<string, unknown>;
  const sizeArr = Array.isArray(raw.size) ? raw.size : ['M'];
  const typeRaw = raw.type;
  const type = typeof typeRaw === 'string' ? typeRaw : String((typeRaw as Record<string, unknown>)?.type || 'Humanoid');
  const imgUrl = baseUrl
    ? `${baseUrl.replace(/\/$/, '')}/img/bestiary/tokens/${encodeURIComponent(source)}/${encodeURIComponent(name)}.webp`
    : undefined;

  const actionsRaw = Array.isArray(raw.action) ? raw.action : [];
  const traitsRaw = Array.isArray(raw.trait) ? raw.trait : [];

  return {
    id: `${isHomebrew ? 'hb' : 'mir'}-mon-${source}-${name.toLowerCase().replace(/[^a-z0-9]+/g, '-')}`,
    name,
    category: 'monster',
    source,
    edition,
    isHomebrew,
    size: (sizeArr[0] || 'M') as CreatureSize,
    type,
    alignment: 'Unaligned',
    ac: parseAcValue(raw.ac),
    hp: Number(hpObj.average || hpObj.special || 10),
    hpFormula: String(hpObj.formula || '2d8'),
    speed: typeof raw.speed === 'object' && raw.speed !== null ? `${(raw.speed as Record<string, unknown>).walk || 30} ft` : '30 ft',
    abilities: {
      str: Number(raw.str || 10),
      dex: Number(raw.dex || 10),
      con: Number(raw.con || 10),
      int: Number(raw.int || 10),
      wis: Number(raw.wis || 10),
      cha: Number(raw.cha || 10),
    },
    cr: parseCrValue(raw.cr),
    xp: 0,
    tokenUrl: imgUrl,
    traits: traitsRaw.map((t: Record<string, unknown>, i: number) => ({
      id: `tr-${i}`,
      name: String(t.name || 'Trait'),
      category: 'trait',
      description: Array.isArray(t.entries) ? t.entries.filter((e) => typeof e === 'string').join(' ') : '',
    })),
    actions: actionsRaw.map((a: Record<string, unknown>, i: number) => ({
      id: `act-${i}`,
      name: String(a.name || 'Action'),
      category: 'action',
      description: Array.isArray(a.entries) ? a.entries.filter((e) => typeof e === 'string').join(' ') : '',
    })),
  };
}

function normalize5eSpell(raw: Record<string, unknown>, isHomebrew?: boolean): Spell5e {
  const name = String(raw.name || 'Unknown Spell');
  const source = String(raw.source || (isHomebrew ? 'HB' : 'PHB'));
  const edition = source.startsWith('X') ? '2024' : isHomebrew ? 'homebrew' : '2014';
  const schoolMap: Record<string, Spell5e['school']> = {
    A: 'Abjuration',
    C: 'Conjuration',
    D: 'Divination',
    E: 'Enchantment',
    V: 'Evocation',
    I: 'Illusion',
    N: 'Necromancy',
    T: 'Transmutation',
  };
  const classListRaw = ((raw.classes as Record<string, unknown>)?.fromClassList || []) as Record<string, unknown>[];
  const classes = Array.isArray(raw.classes)
    ? (raw.classes as ClassName[])
    : classListRaw.map((c) => String(c.name) as ClassName).filter(Boolean);

  return {
    id: `${isHomebrew ? 'hb' : 'mir'}-sp-${source}-${name.toLowerCase().replace(/[^a-z0-9]+/g, '-')}`,
    name,
    category: 'spell',
    source,
    edition,
    isHomebrew,
    level: Number(raw.level ?? 0),
    school: schoolMap[String(raw.school || 'V')] || 'Evocation',
    castingTime: '1 Action',
    range: '60 ft',
    components: 'V, S',
    duration: 'Instantaneous',
    concentration: false,
    ritual: false,
    classes: classes.length > 0 ? classes : ['Wizard'],
    description: Array.isArray(raw.entries) ? raw.entries.filter((e) => typeof e === 'string').join(' ') : '',
    damageDice: raw.damageDice ? String(raw.damageDice) : undefined,
    damageType: raw.damageType ? (String(raw.damageType) as Spell5e['damageType']) : undefined,
  };
}

function normalize5eItem(raw: Record<string, unknown>, isHomebrew?: boolean): Item5e {
  const name = String(raw.name || 'Unknown Item');
  const source = String(raw.source || (isHomebrew ? 'HB' : 'DMG'));
  const edition = source.startsWith('X') ? '2024' : isHomebrew ? 'homebrew' : '2014';
  return {
    id: `${isHomebrew ? 'hb' : 'mir'}-it-${source}-${name.toLowerCase().replace(/[^a-z0-9]+/g, '-')}`,
    name,
    category: 'item',
    source,
    edition,
    isHomebrew,
    itemType: 'magic_item',
    rarity: (String(raw.rarity || 'none').toLowerCase() as Item5e['rarity']) || 'none',
    costGp: Number(raw.value || 0) / 100,
    weightLb: Number(raw.weight || 0),
    reqAttune: Boolean(raw.reqAttune),
    description: Array.isArray(raw.entries) ? raw.entries.filter((e) => typeof e === 'string').join(' ') : '',
  };
}

export function parse5eToolsJsonBundle(
  json: Record<string, unknown>,
  options: { baseUrl?: string; isHomebrew?: boolean } = {}
): { entities: AnyEntity5e[]; metaName?: string; sourceCode?: string; author?: string } {
  const entities: AnyEntity5e[] = [];
  const meta = (json._meta || {}) as Record<string, unknown>;
  const sources = Array.isArray(meta.sources) ? (meta.sources as Record<string, unknown>[]) : [];
  const sourceCode = sources[0]?.json ? String(sources[0].json) : options.isHomebrew ? 'HB' : undefined;
  const metaName = sources[0]?.full ? String(sources[0].full) : undefined;
  const author = sources[0]?.authors && Array.isArray(sources[0].authors) ? sources[0].authors.join(', ') : undefined;

  if (Array.isArray(json.monster)) {
    for (const m of json.monster as Record<string, unknown>[]) {
      entities.push(normalize5eMonster(m, options.baseUrl, options.isHomebrew));
    }
  }
  if (Array.isArray(json.spell)) {
    for (const s of json.spell as Record<string, unknown>[]) {
      entities.push(normalize5eSpell(s, options.isHomebrew));
    }
  }
  if (Array.isArray(json.item)) {
    for (const it of json.item as Record<string, unknown>[]) {
      entities.push(normalize5eItem(it, options.isHomebrew));
    }
  }
  // Also accept direct Plutonium OBR export arrays
  if (Array.isArray(json.entities)) {
    for (const ent of json.entities as AnyEntity5e[]) {
      if (ent && ent.id && ent.name && ent.category) {
        entities.push({ ...ent, isHomebrew: options.isHomebrew ?? ent.isHomebrew });
      }
    }
  }

  return { entities, metaName, sourceCode, author };
}

export async function loadFromMirrorUrl(
  baseUrl: string,
  onProgress?: (msg: string) => void
): Promise<{ importedCount: number; error?: string }> {
  const cleanBase = baseUrl.trim().replace(/\/$/, '');
  if (!cleanBase) return { importedCount: 0, error: 'Please enter the URL of a 5e.tools mirror' };

  const collected: AnyEntity5e[] = [];
  const targets = [
    `${cleanBase}/data/bestiary/bestiary-mm.json`,
    `${cleanBase}/data/bestiary/bestiary-xmm.json`,
    `${cleanBase}/data/spells/spells-phb.json`,
    `${cleanBase}/data/spells/spells-xphb.json`,
    `${cleanBase}/data/items.json`,
  ];

  try {
    // Allow pointing directly to a single JSON file too
    if (cleanBase.endsWith('.json')) {
      onProgress?.(`Downloading ${cleanBase}...`);
      const res = await fetch(cleanBase);
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const json = (await res.json()) as Record<string, unknown>;
      const parsed = parse5eToolsJsonBundle(json, { baseUrl: cleanBase });
      collected.push(...parsed.entities);
    } else {
      for (const url of targets) {
        onProgress?.(`Fetching data from ${url.split('/').pop()}...`);
        const res = await fetch(url);
        if (!res.ok) continue;
        const json = (await res.json()) as Record<string, unknown>;
        const parsed = parse5eToolsJsonBundle(json, { baseUrl: cleanBase });
        collected.push(...parsed.entities);
      }
    }

    if (collected.length === 0) {
      return {
        importedCount: 0,
        error: 'No data found, or the mirror refused access (CORS) — try uploading a JSON file in the Homebrew tab instead',
      };
    }

    await db.entities.bulkPut(collected.map(toStoredEntity));
    await db.mirrors.put({ url: cleanBase, loadedAt: Date.now(), count: collected.length });
    return { importedCount: collected.length };
  } catch (err) {
    return {
      importedCount: 0,
      error: `Could not connect to the mirror (${err instanceof Error ? err.message : 'CORS / Network Error'}) — you can use the built-in SRD data or import a JSON file instead`,
    };
  }
}

export async function importHomebrewJsonText(jsonText: string): Promise<HomebrewPack> {
  const json = JSON.parse(jsonText) as Record<string, unknown>;
  const parsed = parse5eToolsJsonBundle(json, { isHomebrew: true });
  if (parsed.entities.length === 0) {
    throw new Error('No monster / spell / item data found in this Homebrew JSON file');
  }
  const pack: HomebrewPack = {
    id: `hb-pack-${Date.now()}`,
    name: parsed.metaName || `Homebrew Pack (${parsed.entities.length} items)`,
    sourceCode: parsed.sourceCode || 'HB',
    author: parsed.author,
    entities: parsed.entities,
    importedAt: Date.now(),
  };
  await db.homebrew.put(pack);
  await db.entities.bulkPut(parsed.entities.map(toStoredEntity));
  return pack;
}
