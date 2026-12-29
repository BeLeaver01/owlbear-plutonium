/**
 * Resolves 5e.tools `_copy` entries: a creature, item or species that says
 * "same as that one, with these changes".
 */
type Raw = Record<string, unknown>;

export interface MissingCopyBase {
  name: string;
  source: string;
  baseName: string;
  baseSource: string;
}

const LIST_PROPS = ['trait', 'action', 'bonus', 'reaction', 'legendary', 'mythic', 'spellcasting', 'entries'];
const ABILITIES = ['str', 'dex', 'con', 'int', 'wis', 'cha'];

const toArray = <T,>(value: T | T[] | undefined | null): T[] =>
  value === undefined || value === null ? [] : Array.isArray(value) ? value : [value];

const entryName = (entry: unknown): string =>
  entry && typeof entry === 'object' ? String((entry as Raw).name || '').toLowerCase() : String(entry).toLowerCase();

export function copyKey(name: unknown, source: unknown): string {
  return `${String(name || '').toLowerCase()}|${String(source || '').toLowerCase()}`;
}

function safeRegex(pattern: string, flags: string): RegExp | null {
  try {
    return new RegExp(pattern, flags);
  } catch {
    return null;
  }
}

function mapStrings(value: unknown, fn: (s: string) => string): unknown {
  if (typeof value === 'string') return fn(value);
  if (Array.isArray(value)) return value.map((v) => mapStrings(v, fn));
  if (value && typeof value === 'object') {
    const out: Raw = {};
    for (const [k, v] of Object.entries(value as Raw)) {
      out[k] = k === 'type' || k === 'source' ? v : mapStrings(v, fn);
    }
    return out;
  }
  return value;
}

const mergeUnique = (current: unknown, added: unknown): unknown[] => {
  const out = [...toArray(current as unknown)];
  for (const el of toArray(added as unknown)) {
    if (!out.some((o) => JSON.stringify(o) === JSON.stringify(el))) out.push(el);
  }
  return out;
};

function findIndex(list: unknown[], ref: unknown): number {
  if (ref && typeof ref === 'object') {
    const r = ref as { index?: number; regex?: string; flags?: string; name?: string };
    if (typeof r.index === 'number') return r.index;
    if (r.regex) {
      const re = safeRegex(r.regex, r.flags || '');
      return re ? list.findIndex((e) => re.test(e && typeof e === 'object' ? String((e as Raw).name) : String(e))) : -1;
    }
    if (r.name) return findIndex(list, r.name);
    return -1;
  }
  return list.findIndex((e) => entryName(e) === String(ref).toLowerCase());
}

const signed = (n: number) => (n >= 0 ? `+${n}` : String(n));

const pbForCr = (cr: unknown): number => {
  const raw = cr && typeof cr === 'object' ? (cr as Raw).cr : cr;
  const n = String(raw || '0').includes('/') ? 0 : Number(raw) || 0;
  return Math.max(2, 2 + Math.floor((n - 1) / 4));
};

function applyMod(target: Raw, prop: string, mod: unknown): void {
  if (mod === 'remove') {
    delete target[prop];
    return;
  }
  if (!mod || typeof mod !== 'object') return;
  const m = mod as Raw;
  const list = () => [...toArray(target[prop] as unknown)];
  const items = toArray(m.items as unknown);
  const forEachObject = (fn: (obj: Raw) => Raw) => {
    if (Array.isArray(target[prop])) {
      target[prop] = (target[prop] as unknown[]).map((e) => (e && typeof e === 'object' ? fn(e as Raw) : e));
    }
  };

  switch (m.mode) {
    case 'appendArr':
      target[prop] = [...list(), ...items];
      return;
    case 'prependArr':
      target[prop] = [...items, ...list()];
      return;
    case 'appendIfNotExistsArr':
      target[prop] = mergeUnique(target[prop], items);
      return;
    case 'insertArr': {
      const next = list();
      next.splice(Number(m.index) || 0, 0, ...items);
      target[prop] = next;
      return;
    }
    case 'replaceArr':
    case 'replaceOrAppendArr': {
      const next = list();
      const at = findIndex(next, m.replace);
      if (at >= 0) next.splice(at, 1, ...items);
      else if (m.mode === 'replaceOrAppendArr') next.push(...items);
      target[prop] = next;
      return;
    }
    case 'removeArr': {
      const names = [...toArray(m.names as unknown), ...items].map((n) => entryName(n));
      target[prop] = list().filter((e) => !names.includes(entryName(e)));
      return;
    }
    case 'renameArr': {
      const next = list();
      for (const r of toArray(m.renames as Raw | Raw[])) {
        const at = findIndex(next, r.rename);
        if (at >= 0) next[at] = { ...(next[at] as Raw), name: r.with };
      }
      target[prop] = next;
      return;
    }
    case 'replaceTxt': {
      const re = safeRegex(String(m.replace), `g${String(m.flags || '').replace(/g/g, '')}`);
      if (!re) return;
      const swap = (s: string) => s.replace(re, String(m.with ?? ''));
      if (typeof target[prop] === 'string') target[prop] = swap(target[prop] as string);
      else {
        const props = Array.isArray(m.props)
          ? (m.props as unknown[]).filter((p): p is string => typeof p === 'string')
          : ['entries', 'headerEntries', 'footerEntries'];
        target[prop] = toArray(target[prop] as unknown).map((e) => {
          if (typeof e === 'string') return swap(e);
          if (!e || typeof e !== 'object') return e;
          const out = { ...(e as Raw) };
          for (const p of props) if (out[p] !== undefined) out[p] = mapStrings(out[p], swap);
          return out;
        });
      }
      return;
    }
    case 'appendStr':
      target[prop] = target[prop] ? `${target[prop]}${m.joiner ?? ''}${m.str}` : m.str;
      return;
    case 'setProp': {
      const path = String(m.prop || prop).split('.');
      let node = m.prop && prop !== '_' ? ((target[prop] ||= {}) as Raw) : target;
      while (path.length > 1) node = (node[path.shift()!] ||= {}) as Raw;
      node[path[0]] = m.value;
      return;
    }
    case 'scalarAddProp':
    case 'scalarMultProp': {
      const obj = target[prop] as Raw | undefined;
      if (!obj || typeof obj !== 'object') return;
      const keys = m.prop === '*' ? Object.keys(obj) : [String(m.prop)];
      for (const k of keys) {
        const wasString = typeof obj[k] === 'string';
        const n = Number(obj[k]);
        if (Number.isNaN(n)) continue;
        const next = m.mode === 'scalarAddProp' ? n + Number(m.scalar) : Math.floor(n * Number(m.scalar));
        obj[k] = wasString ? signed(next) : next;
      }
      return;
    }
    case 'scalarAddHit':
      forEachObject(
        (o) =>
          mapStrings(o, (s) =>
            s.replace(/\{@hit ([+-]?\d+)/g, (_, n) => `{@hit ${Number(n) + Number(m.scalar)}`)
          ) as Raw
      );
      return;
    case 'scalarAddDc':
      forEachObject(
        (o) => mapStrings(o, (s) => s.replace(/\{@dc (\d+)/g, (_, n) => `{@dc ${Number(n) + Number(m.scalar)}`)) as Raw
      );
      return;
    case 'scalarMultXp': {
      const cr = target.cr;
      if (cr && typeof cr === 'object' && typeof (cr as Raw).xp === 'number') {
        (cr as Raw).xp = Math.floor(Number((cr as Raw).xp) * Number(m.scalar));
      }
      return;
    }
    case 'maxSize': {
      const order = ['T', 'S', 'M', 'L', 'H', 'G'];
      const limit = order.indexOf(String(m.max));
      target.size = toArray(target.size as string | string[]).filter((s) => order.indexOf(s) <= limit);
      if ((target.size as string[]).length === 0) target.size = [String(m.max)];
      return;
    }
    case 'addSenses':
      target.senses = mergeUnique(
        target.senses,
        toArray(m.senses as Raw | Raw[]).map((s) => `${s.type} ${s.range} ft.`)
      );
      return;
    case 'addSaves':
    case 'addAllSaves': {
      const wanted = m.mode === 'addSaves' ? (m.saves as Raw) : Object.fromEntries(ABILITIES.map((a) => [a, m.saves]));
      const save = { ...((target.save as Raw) || {}) };
      for (const [ab, rank] of Object.entries(wanted || {})) {
        const abMod = Math.floor((Number(target[ab] ?? 10) - 10) / 2);
        save[ab] = signed(abMod + Number(rank) * pbForCr(target.cr));
      }
      target.save = save;
      return;
    }
    case 'addSkills': {
      const byAbility: Record<string, string> = {
        athletics: 'str', acrobatics: 'dex', 'sleight of hand': 'dex', stealth: 'dex', arcana: 'int', history: 'int',
        investigation: 'int', nature: 'int', religion: 'int', 'animal handling': 'wis', insight: 'wis', medicine: 'wis',
        perception: 'wis', survival: 'wis', deception: 'cha', intimidation: 'cha', performance: 'cha', persuasion: 'cha',
      };
      const skill = { ...((target.skill as Raw) || {}) };
      for (const [sk, rank] of Object.entries((m.skills as Raw) || {})) {
        const abMod = Math.floor((Number(target[byAbility[sk]] ?? 10) - 10) / 2);
        skill[sk] = signed(abMod + Number(rank) * pbForCr(target.cr));
      }
      target.skill = skill;
      return;
    }
    case 'addSpells':
    case 'removeSpells':
    case 'replaceSpells': {
      const blocks = toArray(target.spellcasting as Raw | Raw[]);
      if (blocks.length === 0) return;
      const sc = blocks[0];
      const edit = (holder: Raw, key: string, change: unknown, nested?: string) => {
        const node = nested ? ((holder[key] ||= {}) as Raw) : holder;
        const k = nested || key;
        let cur = toArray(node[k] as unknown);
        if (m.mode === 'addSpells') {
          cur = [...cur, ...toArray((nested ? (change as Raw)[nested] : change) as unknown)];
        } else if (m.mode === 'removeSpells') {
          const gone = toArray(change as unknown).map((s) => String(s).toLowerCase());
          cur = cur.filter((s) => !gone.includes(String(s).toLowerCase()));
        } else {
          for (const r of toArray(change as Raw | Raw[])) {
            const at = cur.findIndex((s) => String(s).toLowerCase() === String(r.replace).toLowerCase());
            if (at >= 0) cur.splice(at, 1, ...toArray(r.with as unknown));
          }
        }
        node[k] = cur;
      };
      for (const [lv, change] of Object.entries((m.spells as Raw) || {})) {
        const levels = (sc.spells ||= {}) as Raw;
        levels[lv] ||= { spells: [] };
        if (m.mode === 'addSpells' && (change as Raw).slots) (levels[lv] as Raw).slots = (change as Raw).slots;
        edit(levels, lv, change, 'spells');
      }
      for (const group of ['will', 'constant', 'ritual']) if (m[group]) edit(sc, group, m[group]);
      for (const group of ['daily', 'rest', 'weekly']) {
        for (const [k, change] of Object.entries((m[group] as Raw) || {})) {
          edit((sc[group] ||= {}) as Raw, k, change);
        }
      }
      return;
    }
    default:
  }
}

export function resolve5eCopies(
  rawItems: Raw[],
  externalBase?: Map<string, Raw>,
  onMissing?: (missing: MissingCopyBase) => void
): Raw[] {
  const index = new Map<string, Raw>(externalBase || []);
  for (const item of rawItems) {
    if (item.name && item.source) index.set(copyKey(item.name, item.source), item);
  }

  const resolveOne = (item: Raw, depth = 0): Raw => {
    const copy = item._copy as Raw | undefined;
    if (!copy) return item;
    const baseRaw = depth > 8 ? undefined : index.get(copyKey(copy.name, copy.source));
    if (!baseRaw || baseRaw === item) {
      onMissing?.({
        name: String(item.name || 'Unknown'),
        source: String(item.source || ''),
        baseName: String(copy.name || 'Unknown'),
        baseSource: String(copy.source || ''),
      });
      return item;
    }
    const baseResolved = resolveOne(baseRaw, depth + 1);
    if (baseResolved._copy) return item;

    const merged: Raw = { ...(JSON.parse(JSON.stringify(baseResolved)) as Raw), ...item };
    delete merged._copy;
    for (const [k, v] of Object.entries(item)) if (v === null) delete merged[k];

    const mods = copy._mod as Raw | undefined;
    if (mods) {
      for (const [prop, change] of Object.entries(mods)) {
        const props = prop === '*' ? LIST_PROPS.filter((p) => merged[p] !== undefined) : [prop];
        for (const p of props) for (const one of toArray(change as unknown)) applyMod(merged, p, one);
      }
    }
    return merged;
  };

  return rawItems.map((it) => resolveOne(it));
}
