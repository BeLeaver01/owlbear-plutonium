#!/usr/bin/env node
/**
 * Turns a D&D book exported as Markdown into 5e.tools-style JSON that the Book Shelf can import.
 *
 *   node scripts/markdown-to-5etools.mjs <book.md|book.json> <output.json> --source CODE --name "Book name"
 *
 * The input may also be a .json file whose only value is the Markdown text.
 * Converts spells, feats, priced items and roll tables. Anything the text only names is reported, never made up.
 */
import { readFileSync, writeFileSync } from 'node:fs';

const DICE = /\b\d+d\d+(?:\s*[+-]\s*\d+)?\b/g;
const DAMAGE = 'acid|bludgeoning|cold|fire|force|lightning|necrotic|piercing|poison|psychic|radiant|slashing|thunder';
const CONDITIONS = 'blinded|charmed|deafened|frightened|grappled|incapacitated|invisible|paralyzed|petrified|poisoned|prone|restrained|stunned|unconscious';
const ABILITIES = 'strength|dexterity|constitution|intelligence|wisdom|charisma';
const SCHOOLS = {
  abjuration: 'A', conjuration: 'C', divination: 'D', enchantment: 'E',
  evocation: 'V', illusion: 'I', necromancy: 'N', transmutation: 'T',
};
const FEAT_CATEGORIES = { origin: 'O', general: 'G', 'epic boon': 'EB', 'fighting style': 'FS' };
const COPPER = { cp: 1, sp: 10, ep: 50, gp: 100, pp: 1000 };

// ---------- Text ----------

/** Removes Markdown marks. Dice become clickable, and "*Name* spell" becomes a spell link. */
function inline(text) {
  return text
    .replace(/!\[[^\]]*\]\([^)]*\)/g, '')
    .replace(/\*([^*]+)\*(?=\s+(?:spells?|cantrips?)\b)/g, '{@spell $1}')
    .replace(/\*+([^*]+)\*+/g, '$1')
    .replace(DICE, (dice, at, all) => {
      const after = all.slice(at + dice.length).split('.')[0];
      const isDamage = new RegExp(`^\\s+(?:extra\\s+)?(?:${DAMAGE})\\b[^.]*?\\bdamage`, 'i').test(after);
      return `{@${isDamage ? 'damage' : 'dice'} ${dice}}`;
    })
    .trim();
}

const plain = (text) => text.replace(/\*+/g, '').trim();
const unique = (list) => [...new Set(list)];
const isSkipped = (line) => !line.trim() || /^\s*!\[.*\]\(.*\)\s*$/.test(line) || /^\s*(?:-{3,}|_{3,})\s*$/.test(line);

function splitRow(line) {
  return line.trim().replace(/^\||\|$/g, '').split(/(?<!\\)\|/).map((c) => c.trim().replace(/\\\|/g, '|'));
}

/** Reads the Markdown table that starts at a line, or nothing when there is none. */
function readTable(lines, at) {
  if (!lines[at]?.trim().startsWith('|') || !/^\s*\|[\s:|-]+\|\s*$/.test(lines[at + 1] || '')) return undefined;
  let end = at + 2;
  while (lines[end]?.trim().startsWith('|')) end++;
  return { labels: splitRow(lines[at]).map(plain), rows: lines.slice(at + 2, end).map(splitRow), end };
}

/** Paragraphs, bullet lists, tables and ***named*** parts, in the shape 5e.tools uses. */
function toEntries(lines) {
  const entries = [];
  const higherLevel = [];
  let into = entries;
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (isSkipped(line)) continue;
    const heading = line.match(/^#+\s+(.*)/);
    const table = readTable(lines, i);
    const named = line.match(/^\*\*\*(.+?)\.?\*\*\*\s*(.*)/);
    const bullet = line.match(/^\s*[-*]\s+(.*)/);
    if (heading) {
      const part = { type: 'entries', name: plain(heading[1]), entries: [] };
      entries.push(part);
      into = part.entries;
    } else if (table) {
      into.push({ type: 'table', colLabels: table.labels, rows: table.rows.map((r) => r.map(inline)) });
      i = table.end - 1;
    } else if (named) {
      const part = { type: 'entries', name: plain(named[1]), entries: named[2] ? [inline(named[2])] : [] };
      // This part is always one paragraph. What follows belongs to the part before it.
      if (/^(?:using a higher-level spell slot|at higher levels|cantrip upgrade)$/i.test(part.name)) higherLevel.push(part);
      else {
        entries.push(part);
        into = part.entries;
      }
    } else if (bullet) {
      const item = bullet[1].match(/^\*\*(.+?)\.?\*\*\s*(.*)/);
      const value = item ? { type: 'item', name: plain(item[1]), entries: [inline(item[2])] } : inline(bullet[1]);
      const last = into.at(-1);
      if (last?.type === 'list') last.items.push(value);
      else into.push({ type: 'list', items: [value] });
    } else into.push(inline(line));
  }
  return { entries, higherLevel };
}

/** Every heading with the lines below it, up to the next heading of the same or a higher rank. */
function sections(lines) {
  const heads = lines.flatMap((line, at) => {
    const m = line.match(/^(#+)\s+(.+?)\s*$/);
    return m ? [{ at, rank: m[1].length, name: plain(m[2]) }] : [];
  });
  return heads.map((h, i) => {
    const next = heads.slice(i + 1).find((o) => o.rank <= h.rank);
    return { ...h, body: lines.slice(h.at + 1, next ? next.at : lines.length) };
  });
}

// ---------- Spells ----------

const SPELL_LINE = new RegExp(`^\\*(?:Level (\\d) (${Object.keys(SCHOOLS).join('|')})|(${Object.keys(SCHOOLS).join('|')}) cantrip)\\b(.*)\\*$`, 'i');

function parseTime(text) {
  const condition = text.match(/^Reaction,\s*(.+)/i)?.[1];
  if (/^Reaction/i.test(text)) return { number: 1, unit: 'reaction', ...(condition && { condition }) };
  if (/^(?:1 )?Bonus action/i.test(text)) return { number: 1, unit: 'bonus' };
  const m = text.match(/^(\d+)\s+(minute|hour)/i);
  if (m) return { number: Number(m[1]), unit: m[2].toLowerCase() };
  return /^(?:1 )?(?:Magic )?Action/i.test(text) ? { number: 1, unit: 'action' } : undefined;
}

function parseRange(text) {
  const m = text.match(/^([\d,]+)\s*(feet|foot|miles?)/i);
  if (m) {
    const type = /^mile/i.test(m[2]) ? 'miles' : 'feet';
    return { type: 'point', distance: { type, amount: Number(m[1].replace(/,/g, '')) } };
  }
  const word = text.match(/^(self|touch|sight|unlimited)/i)?.[1].toLowerCase();
  if (word) return { type: 'point', distance: { type: word } };
  return /^special/i.test(text) ? { type: 'special' } : undefined;
}

function parseDuration(text) {
  const timed = text.match(/(\d+)\s+(round|minute|hour|day)s?\b/i);
  const concentration = /^Concentration/i.test(text) ? { concentration: true } : {};
  if (timed) return { type: 'timed', duration: { type: timed[2].toLowerCase(), amount: Number(timed[1]) }, ...concentration };
  if (/^Instantaneous/i.test(text)) return { type: 'instant' };
  if (/until dispelled/i.test(text)) return { type: 'permanent', ends: ['dispel'], ...concentration };
  return /^special/i.test(text) ? { type: 'special' } : undefined;
}

function parseComponents(text) {
  const letters = text.replace(/\(.*\)/, '');
  const material = text.match(/\((.*)\)/)?.[1];
  const cost = material?.match(/([\d,]+)\+?\s*(CP|SP|EP|GP|PP)\b/i);
  const m = cost
    ? {
        text: material,
        cost: Number(cost[1].replace(/,/g, '')) * COPPER[cost[2].toLowerCase()],
        ...(/\bconsumes\b/i.test(material) && { consume: true }),
      }
    : material;
  return {
    ...(/\bV\b/.test(letters) && { v: true }),
    ...(/\bS\b/.test(letters) && { s: true }),
    ...(/\bM\b/.test(letters) && { m: m || true }),
  };
}

function parseSpell(section, source, problems) {
  const first = section.body.findIndex((l) => l.trim());
  const kind = section.body[first]?.trim().match(SPELL_LINE);
  if (!kind) return undefined;
  const fields = {};
  const text = [];
  for (const line of section.body.slice(first + 1)) {
    const m = line.match(/^(?:-\s+)?\*\*(Casting Time|Range|Components|Duration|Classes):\*\*\s*(.+?)\s*$/i);
    if (m && !fields[m[1].toLowerCase()]) fields[m[1].toLowerCase()] = m[2];
    else text.push(line);
  }
  const read = { time: parseTime(fields['casting time'] || ''), range: parseRange(fields.range || ''), duration: parseDuration(fields.duration || '') };
  for (const [part, value] of Object.entries(read)) if (!value) problems.push(`${section.name}: could not read the ${part}`);
  if (!fields.classes) problems.push(`${section.name}: no class list`);

  const { entries, higherLevel } = toEntries(text);
  // Rules for casting as a group are kept as text, but are not what a normal cast does.
  const normal = entries.filter((e) => !/circle spell/i.test(e.name || ''));
  const rules = JSON.stringify(normal).replace(/\{@\w+ ([^}|]+)[^}]*\}/g, '$1');
  const saves = [...rules.matchAll(new RegExp(`\\b(?:makes?|succeeds? on|repeats?) an? (${ABILITIES}) saving throw`, 'gi'))];
  const damage = [...rules.matchAll(new RegExp(`(?:\\d+d\\d+|\\btakes?)\\s+((?:${DAMAGE})\\b[^."]*?)\\bdamage`, 'gi'))]
    .flatMap((m) => m[1].match(new RegExp(`\\b(?:${DAMAGE})\\b`, 'gi')));
  const conditions = [...rules.matchAll(new RegExp(`\\bha(?:s|ve) the (${CONDITIONS}) condition`, 'gi'))].map((m) => m[1]);
  const attack = rules.match(/\b(melee|ranged) spell attack/i)?.[1];
  const lower = (list) => unique(list.map((x) => x.toLowerCase()));
  return {
    name: section.name,
    source,
    level: Number(kind[1] || 0),
    school: SCHOOLS[(kind[2] || kind[3]).toLowerCase()],
    ...(/ritual/i.test(`${fields['casting time']} ${kind[4]}`) && { meta: { ritual: true } }),
    time: [read.time || { number: 1, unit: 'action' }],
    range: read.range || { type: 'special' },
    components: parseComponents(fields.components || ''),
    duration: [read.duration || { type: 'special' }],
    entries,
    ...(higherLevel.length > 0 && { entriesHigherLevel: higherLevel }),
    ...(damage.length > 0 && { damageInflict: lower(damage) }),
    ...(conditions.length > 0 && { conditionInflict: lower(conditions) }),
    ...(saves.length > 0 && { savingThrow: lower(saves.map((m) => m[1])) }),
    ...(attack && { spellAttack: [attack[0].toUpperCase()] }),
    classes: { fromClassList: (fields.classes || '').split(',').map((n) => n.trim()).filter(Boolean).map((name) => ({ name, source: 'XPHB' })) },
  };
}

// ---------- Feats ----------

function parseFeatPrerequisite(text) {
  const level = text.match(/^Level (\d+)\+?\s*[,;]?\s*/i);
  const rest = level ? text.slice(level[0].length).trim() : text.trim();
  const isCaster = /^Spellcasting(?: or Pact Magic)? Features?$/i.test(rest);
  return [
    {
      ...(level && { level: Number(level[1]) }),
      ...(isCaster && { spellcasting: true }),
      // Anything else, above all an "A or B" choice, stays as wording so that no half of it blocks a character.
      ...(rest && !isCaster && { other: rest }),
    },
  ];
}

function parseFeat(section, source) {
  const first = section.body.findIndex((l) => l.trim());
  const m = plain(section.body[first] || '').match(/^(Origin|General|Epic Boon|Fighting Style) Feat(?:\s*\(Prerequisites?:\s*(.+)\))?$/i);
  if (!m) return undefined;
  return {
    name: section.name,
    source,
    category: FEAT_CATEGORIES[m[1].toLowerCase()],
    ...(m[2] && { prerequisite: parseFeatPrerequisite(m[2]) }),
    entries: toEntries(section.body.slice(first + 1)).entries,
  };
}

// ---------- Items and roll tables ----------

function itemType(title, context) {
  if (/instrument/i.test(title) || (/tool/i.test(title) && /musical instrument/i.test(context))) return 'INS';
  if (/tool/i.test(title)) return 'AT';
  if (/mount|animal/i.test(title)) return 'MNT';
  if (/vehicle/i.test(title)) return 'VEH';
  return 'G';
}

function parseItems(table, title, context, source) {
  const col = (name) => table.labels.findIndex((l) => l.toLowerCase() === name);
  const [nameAt, costAt, weightAt] = [col('item'), col('cost'), col('weight')];
  if (nameAt < 0 || costAt < 0) return [];
  return table.rows.map((row) => {
    const cost = row[costAt].match(/([\d,.]+)\s*(CP|SP|EP|GP|PP)/i);
    const weight = weightAt < 0 ? undefined : row[weightAt].match(/([\d,.]+)\s*lb/i);
    const number = (s) => Number(s.replace(/,/g, ''));
    const details = table.labels.flatMap((label, i) =>
      [nameAt, costAt, weightAt].includes(i) || !/\w/.test(row[i] || '') ? [] : [`${label}: ${inline(row[i])}`]
    );
    return {
      name: plain(row[nameAt]),
      source,
      type: itemType(title, context),
      rarity: 'none',
      ...(cost && { value: number(cost[1]) * COPPER[cost[2].toLowerCase()] }),
      ...(weight && { weight: number(weight[1]) }),
      ...(details.length > 0 && { entries: details }),
    };
  });
}

// ---------- Book ----------

function convertBook(markdown, { source, name }) {
  const lines = markdown.split(/\r?\n/);
  const all = sections(lines);
  const problems = [];
  const spell = all.flatMap((s) => parseSpell(s, source, problems) || []);
  const feat = all.flatMap((s) => parseFeat(s, source) || []);
  const item = [];
  const table = [];
  const onlyNamed = { subclasses: [], backgrounds: [] };

  let heading = { name: '', at: 0 };
  for (let i = 0; i < lines.length; i++) {
    const head = all.find((s) => s.at === i);
    if (head) heading = head;
    const found = readTable(lines, i);
    if (found) {
      const above = lines.slice(Math.max(0, i - 6), i).join(' ');
      item.push(...parseItems(found, heading.name, above, source));
      if (/^\d*d\d+$|^d%$/i.test(found.labels[0])) {
        // One row without a number would make the importer ignore the dice for the whole table.
        const [rollable, rest] = [true, false].map((want) => found.rows.filter((r) => /\d/.test(r[0]) === want));
        table.push({ name: heading.name, source, colLabels: found.labels, rows: rollable.map((r) => r.map(inline)) });
        rest.forEach((r) => problems.push(`Table "${heading.name}": left out "${r.slice(1).map(plain).join(' | ')}", it has no roll number`));
      }
      if (/^background$/i.test(found.labels[0])) onlyNamed.backgrounds.push(...found.rows.map((r) => plain(r[0])));
      i = found.end - 1;
    } else if (/^subclasses$/i.test(heading.name)) {
      const listed = lines[i].match(/^-\s+([^:]+):/);
      if (listed) onlyNamed.subclasses.push(plain(listed[1]));
    }
    for (const m of lines[i].matchAll(/\bthe ((?:[A-Z][\w']+ ){1,3})background\b/g)) onlyNamed.backgrounds.push(m[1].trim());
  }

  for (const [kind, list] of Object.entries({ spell, feat, item })) {
    const names = list.map((e) => e.name);
    unique(names.filter((n, i) => names.indexOf(n) !== i)).forEach((n) => problems.push(`${kind} "${n}" appears more than once`));
  }
  const listed = all.find((s) => /^feat list$/i.test(s.name));
  const listedFeats = listed ? readTable(listed.body, listed.body.findIndex((l) => l.startsWith('|')))?.rows.map((r) => plain(r[0])) || [] : [];
  listedFeats.filter((n) => !feat.some((f) => f.name === n)).forEach((n) => problems.push(`Feat "${n}" is listed but has no text`));

  return {
    book: { _meta: { sources: [{ json: source, abbreviation: source, full: name }] }, spell, feat, item, table },
    problems,
    onlyNamed: { subclasses: unique(onlyNamed.subclasses), backgrounds: unique(onlyNamed.backgrounds) },
  };
}

function readMarkdown(path) {
  const text = readFileSync(path, 'utf8');
  if (!path.toLowerCase().endsWith('.json')) return text;
  const values = Object.values(JSON.parse(text));
  if (values.length !== 1 || typeof values[0] !== 'string') {
    throw new Error('This JSON file is not a text export. If it is 5e.tools data, import it in the Book Shelf directly.');
  }
  return values[0];
}

function main(argv) {
  const files = [];
  const options = {};
  for (let i = 0; i < argv.length; i++) {
    if (argv[i].startsWith('--')) options[argv[i].slice(2)] = argv[++i];
    else files.push(argv[i]);
  }
  if (files.length !== 2 || !options.source || !options.name) {
    throw new Error('Use: node scripts/markdown-to-5etools.mjs <book.md|book.json> <output.json> --source CODE --name "Book name"');
  }
  const { book, problems, onlyNamed } = convertBook(readMarkdown(files[0]), options);
  const counts = ['spell', 'feat', 'item', 'table'].map((k) => `${book[k].length} ${k}s`);
  if (counts.every((c) => c.startsWith('0 '))) throw new Error('No spells, feats, items or roll tables found in this file.');
  writeFileSync(files[1], JSON.stringify(book, null, 1));
  console.log(`Converted ${counts.join(', ')}`);
  for (const [kind, names] of Object.entries(onlyNamed)) {
    if (names.length > 0) console.log(`Not converted, the file only names these ${names.length} ${kind}: ${names.join(', ')}`);
  }
  console.log(problems.length > 0 ? `Please check:\n- ${problems.join('\n- ')}` : 'No problems found');
}

try {
  main(process.argv.slice(2));
} catch (err) {
  console.error(err instanceof Error ? err.message : err);
  process.exitCode = 1;
}
