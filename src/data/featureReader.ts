import type {
  FeatureRule, HitRule, ImportedRules, ReactionRule, RuleButton, RuleCondition, RuleEffect, RuleModifier, RuleOption, RuleParts, RulePool, RuleSave,
} from '../engine/featureTypes';
import type { AbilityKey, Class5e, DamageType, Subclass5e } from '../types/dnd';
import { SRD_CLASSES } from './srd/classesRacesBackgrounds';
import { plain5eText } from './tagParser';
import { ABILITY_WORD_MAP, ABILITY_WORDS, CONDITION_NAMES, DAMAGE_TYPES, DAMAGE_WORDS, findArea } from './textPatterns';

/**
 * Reads the wording of a class or subclass feature into the same rules the hand-written rulebook uses.
 * Every pattern must match a whole sentence. Anything with a condition the reader does not know stays manual: it never guesses.
 */

interface Source {
  className: string;
  level: number;
  slug: string;
  name: string;
}

const COUNTS: Record<string, number> = { a: 1, an: 1, one: 1, once: 1, two: 2, twice: 2, three: 3, four: 4, five: 5, six: 6 };
const COUNT = '(\\d+|one|two|three|four|five|six)';
const count = (word: string) => COUNTS[word.toLowerCase()] ?? Number(word);
const CONDITIONS = CONDITION_NAMES.join('|');
const TYPES = `(?:${DAMAGE_WORDS})(?:(?:,\\s*(?:and\\s+)?|\\s+and\\s+)(?:${DAMAGE_WORDS}))*`;
const NAMES = `(?:${CONDITIONS})(?:(?:,\\s*(?:and\\s+|or\\s+)?|\\s+and\\s+|\\s+or\\s+)(?:${CONDITIONS}))*`;
const SKILLS = 'acrobatics|animal handling|arcana|athletics|deception|history|insight|intimidation|investigation|medicine|nature|perception|performance|persuasion|religion|sleight of hand|stealth|survival';
const typesIn = (text: string) => DAMAGE_TYPES.filter((t) => new RegExp(`\\b${t}\\b`, 'i').test(text));
const conditionsIn = (text: string) => CONDITION_NAMES.filter((c) => new RegExp(`\\b${c}\\b`, 'i').test(text));
const slugOf = (name: string) => name.toLowerCase().replace(/['’]/g, '').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
const whole = (pattern: string, text: string) => text.match(new RegExp(`^(?:${pattern})\\.?$`, 'i'));

const POOLS: [RegExp, string][] = [
  [/channel divinity/i, 'res-channel-divinity'],
  [/wild shape/i, 'res-wild-shape'],
  [/bardic inspiration/i, 'res-bardic-insp'],
  [/(?:focus|ki) points?/i, 'res-ki-points'],
  [/sorcery points?/i, 'res-sorcery-points'],
  [/\brage\b/i, 'res-rage'],
  [/superiority di(?:e|ce)/i, 'res-superiority-dice'],
];
const poolNamed = (text: string, src: Source): string | undefined => {
  const id = POOLS.find(([name]) => name.test(text))?.[1];
  return id === 'res-channel-divinity' && src.className.toLowerCase() === 'paladin' ? 'res-channel-divinity-paladin' : id;
};

/** "2d8 plus your Wisdom modifier (minimum of 1)" as dice text the engine understands; undefined when any part is unknown. */
function readAmount(text: string, src: Source): string | undefined {
  let rest = text.trim().replace(/\s+/g, ' ');
  const least = rest.match(/\s*\((?:a )?minimum (?:of )?(\d+|one|once)[^)]*\)$/i);
  if (least) rest = rest.slice(0, least.index);
  const dice: string[] = [];
  const flat: string[] = [];
  for (const part of rest.split(/\s*(?:\+|\bplus\b|\band\b)\s*/i)) {
    const ability = part.match(new RegExp(`^(twice |half )?your (${ABILITY_WORDS})(?: modifier)?$`, 'i'));
    const level = part.match(/^(twice |half )?your (\w+) level(?: \(round(?:ed)? (up|down)\))?$/i);
    if (/^\d+d\d+$/.test(part)) dice.push(part);
    else if (/^\d+$/.test(part)) flat.push(part);
    else if (ability) flat.push(`${ability[1]?.toLowerCase() === 'twice ' ? '2*' : ''}${ABILITY_WORD_MAP[ability[2].toLowerCase()]}`);
    else if (/^(?:twice )?your proficiency bonus$/i.test(part)) flat.push(/^twice/i.test(part) ? '2*pb' : 'pb');
    else if (/^your spellcasting ability modifier$/i.test(part)) flat.push('cast');
    else if (level && level[2].toLowerCase() === src.className.toLowerCase()) {
      const how = level[1]?.trim().toLowerCase();
      flat.push(how === 'twice' ? '2*lv' : how === 'half' ? `${level[3] === 'up' ? 'ceil' : 'floor'}(lv/2)` : 'lv');
    } else return undefined;
    if (/^half/i.test(part) && ability) return undefined;
  }
  const sum = flat.length > 0 ? `{${least && dice.length === 0 ? `max(1,${flat.join('+')})` : flat.join('+')}}` : '';
  return [...dice, sum].filter(Boolean).join('+') || undefined;
}

/** What a formula in braces says, for numbers without dice. */
const asNumber = (amount: string | undefined) => (amount && /^\{[^}]+\}$/.test(amount) ? amount.slice(1, -1) : amount && /^\d+$/.test(amount) ? Number(amount) : undefined);

/** A sentence that changes the character's numbers for as long as it holds. */
function readPassive(sentence: string, src: Source): RuleParts | undefined {
  const s = sentence.replace(/^(?:in addition|additionally|moreover|also),?\s*/i, '').replace(/^(?:thanks to|because of) [^,]+, /i, '').replace(/^you also\b/i, 'you').replace(/\bcan now\b/i, 'can').trim();
  const mods = (...list: RuleModifier[]): RuleParts => ({ mods: list });
  let m = whole(`you (?:have|gain) (resistance|immunity) to (${TYPES})(?: damage)?(?: and (?:to )?(?:the )?(${NAMES}) conditions?)?`, s)
    || whole(`you are (resistant|immune) to (${TYPES})(?: damage)?`, s);
  if (m) {
    const target = /^resist/i.test(m[1]) ? 'resist_add' : 'immune_add';
    return mods(...typesIn(m[2]).map((value): RuleModifier => ({ target, value })), ...conditionsIn(m[3] || '').map((value): RuleModifier => ({ target: 'condition_immune_add', value })));
  }
  m = whole(`you (?:have|gain) (?:resistance|immunity) to (?:the )?(${NAMES}) conditions?`, s) && /immunity/i.test(s) ? whole(`you (?:have|gain) immunity to (?:the )?(${NAMES}) conditions?`, s) : null;
  m = m || whole(`you (?:can['’]t|cannot) be (${NAMES})`, s) || whole(`you are immune to (?:being )?(${NAMES})`, s);
  if (m) return mods(...conditionsIn(m[1]).map((value): RuleModifier => ({ target: 'condition_immune_add', value })));

  m = whole('you (?:have|gain) an? (fly|flying|climb|climbing|swim|swimming) speed (?:equal to your (?:walking )?speed|of (\\d+) (?:feet|ft))', s);
  if (m) {
    const kind = m[1].toLowerCase();
    return mods({ target: kind.startsWith('fl') ? 'fly_speed' : kind.startsWith('cl') ? 'climb_speed' : 'swim_speed', value: m[2] ? Number(m[2]) : 'speed' });
  }
  m = whole("your (?:walking )?speed increases by (\\d+) (?:feet|ft)( while you aren['’]t wearing heavy armor)?", s);
  if (m) return mods({ target: 'speed', value: Number(m[1]), ...(m[2] ? { when: ['no-heavy-armor' as const] } : {}) });

  m = whole(`you (?:have|gain) advantage on (${ABILITY_WORDS}) saving throws`, s);
  if (m) return mods({ target: 'advantage_on', value: `save_${ABILITY_WORD_MAP[m[1].toLowerCase()]}` });
  m = whole('you (?:have|gain) advantage on saving throws (?:to avoid or end the|against being) (charmed|frightened|poisoned)(?: condition)?', s);
  if (m) return mods({ target: 'advantage_on', value: m[1].toLowerCase() === 'poisoned' ? 'save_poison' : `save_${m[1].toLowerCase()}` });
  m = whole('you (?:have|gain) advantage on (initiative rolls?|death saving throws?)(?: and (.+))?', s);
  if (m) {
    const first: RuleModifier = { target: 'advantage_on', value: /^init/i.test(m[1]) ? 'initiative' : 'death_save' };
    const more = m[2] ? readPassive(`you have advantage on ${m[2]}`, src)?.mods : [];
    return more && mods(first, ...more);
  }
  m = whole(`you (?:have|gain) advantage on (?:${ABILITY_WORDS}) \\((${SKILLS})(?: (?:and|or) (${SKILLS}))?\\) checks`, s);
  if (m) return mods(...m.slice(1, 3).filter(Boolean).map((skill): RuleModifier => ({ target: 'advantage_on', value: `skill_${skill.toLowerCase()}` })));
  m = whole(`you (?:have|gain) advantage on (${ABILITY_WORDS}) checks`, s);
  if (m) return mods({ target: 'advantage_on', value: `check_${ABILITY_WORD_MAP[m[1].toLowerCase()]}` });

  m = whole(`you (?:have|gain) proficiency in (${ABILITY_WORDS}) saving throws`, s) || whole(`you (?:have|gain) saving throw proficiency in (${ABILITY_WORDS})`, s);
  if (m) return mods({ target: 'save_prof', value: ABILITY_WORD_MAP[m[1].toLowerCase()] });
  m = whole(`you (?:have|gain) proficiency (?:in|with) (?:the )?(${SKILLS})(?: and (${SKILLS}))?(?: skills?)?`, s);
  if (m) return mods(...m.slice(1, 3).filter(Boolean).map((skill): RuleModifier => ({ target: 'skill_prof', value: skill.toLowerCase() })));

  m = whole('your hit point maximum increases by (\\d+)[,;]? and (?:it )?increases by 1 (?:again |more )?whenever you gain (?:a|another) (?:level in this class|\\w+ level)', s);
  if (m && Number(m[1]) === src.level) return { hpPerLevel: 1 };
  m = whole('your (?:attacks|weapon attacks|attack rolls with weapons(?: and unarmed strikes)?) (?:can )?score a critical hit on a roll of (18|19)(?:\\s*[–-]\\s*20| or 20)(?: on the d20)?', s);
  if (m) {
    const only = /unarmed/i.test(s) ? 'weapon-or-unarmed' : /weapon/i.test(s) ? 'weapon' : undefined;
    return mods({ target: 'crit_threshold', value: Number(m[1]), ...(only ? { only: [only] } : {}) });
  }
  m = whole(`(?:you can )?add your (${ABILITY_WORDS}) modifier to your initiative rolls?`, s) || whole(`you (?:can )?add your (${ABILITY_WORDS}) modifier to (?:your )?initiative rolls?`, s);
  if (m) return mods({ target: 'initiative', value: `max(0,${ABILITY_WORD_MAP[m[1].toLowerCase()]})` });
  if (whole('you (?:can )?add your proficiency bonus to (?:your )?initiative rolls?', s)) return mods({ target: 'pb_to_initiative', value: 1 });
  m = whole(`(?:while|when) you aren['’]t wearing (?:any )?armor, your (?:base )?armor class (?:equals|is) (\\d+) (?:\\+|plus) your dexterity modifier(?: (?:\\+|plus|and) your (${ABILITY_WORDS}) modifier)?`, s)
    || whole(`(?:while|when) you aren['’]t wearing (?:any )?armor, your (?:base )?armor class (?:equals|is) (\\d+) plus your dexterity(?: and (${ABILITY_WORDS}))? modifiers`, s);
  if (m) return mods({ target: 'ac_set', value: `${m[1]}+dex${m[2] ? `+${ABILITY_WORD_MAP[m[2].toLowerCase()]}` : ''}`, when: ['no-armor'] });
  m = whole(`(?:you (?:can )?)?add your (${ABILITY_WORDS}) modifier to the damage you deal with any \\w+ cantrip`, s);
  if (m) return { spells: [{ id: src.slug, name: src.name, on: { cantrip: true, damage: true }, damageBonus: `max(0,${ABILITY_WORD_MAP[m[1].toLowerCase()]})` }] };
  m = whole(`when(?:ever)? you cast an? (?:\\w+ )?spell (?:from the|of the) (abjuration|conjuration|divination|enchantment|evocation|illusion|necromancy|transmutation) school(?: that deals damage)?, you (?:can )?add your (${ABILITY_WORDS}) modifier to one damage roll of that spell`, s);
  if (m) return { spells: [{ id: src.slug, name: src.name, on: { school: capital(m[1].toLowerCase()), damage: true }, damageBonus: `max(0,${ABILITY_WORD_MAP[m[2].toLowerCase()]})` }] };
  m = whole('when you reduce (?:an enemy|a creature|a hostile creature) to 0 hit points, you gain temporary hit points equal to (.+?)', s);
  if (m) {
    const tempHp = asNumber(readAmount(m[1], src));
    return tempHp === undefined ? undefined : { onKill: { tempHp } };
  }
  m = whole('at the start of each of your turns, you regain hit points equal to (.+?)(?: if you (?:are|have) (bloodied|no more than half of your hit points left)( and have at least 1 hit point)?)?', s);
  if (m) {
    const heal = asNumber(readAmount(m[1], src));
    return heal === undefined ? undefined : { turns: [{ at: 'start', heal, when: [...(m[2] ? ['bloodied' as const] : []), 'above-0'] }] };
  }
  if (whole('you can attack twice(?:,)? instead of once(?:,)? (?:whenever|when) you take the attack action on your turn', s)) return { attacks: 2 };
  return undefined;
}

const WHILE: [RegExp, RuleCondition][] = [
  [/^while (?:you are |you're )?raging, /i, 'effect:Rage'],
  [/^while your rage is active, /i, 'effect:Rage'],
  [/^while your innate sorcery feature is active, /i, 'effect:Innate Sorcery'],
];

/** A passive sentence with a condition the engine can check, before or after it. */
function readConditional(sentence: string, src: Source): RuleParts | undefined {
  const add = (parts: RuleParts | undefined, when: RuleCondition): RuleParts | undefined =>
    parts?.mods && Object.keys(parts).length === 1 ? { mods: parts.mods.map((m) => ({ ...m, when: [...(m.when || []), when] })) } : undefined;
  for (const [opening, when] of WHILE) if (opening.test(sentence)) return add(readPassive(sentence.replace(opening, ''), src), when);
  const after = sentence.match(/^(.*?) while (?:you(?: are|'re) raging|your rage is active)\.?$/i);
  return after ? add(readPassive(after[1], src), 'effect:Rage') : readPassive(sentence, src);
}

const ATTACKS: [RegExp, string[]][] = [
  [/^(?:a weapon attack|a weapon|weapons|an attack using a weapon|an attack roll using a weapon|a weapon attack roll)$/i, ['weapon']],
  [/^(?:a weapon attack or an unarmed strike|a weapon or an unarmed strike|an attack roll using a weapon or an unarmed strike)$/i, ['weapon-or-unarmed']],
  [/^(?:a melee weapon attack|a melee weapon|an attack using a melee weapon)$/i, ['weapon', 'melee']],
  [/^(?:a melee weapon or an unarmed strike|an attack roll using a melee weapon or an unarmed strike)$/i, ['melee', 'weapon-or-unarmed']],
  [/^(?:a ranged weapon attack|a ranged weapon)$/i, ['weapon', 'ranged']],
  [/^an unarmed strike$/i, ['unarmed']],
  [/^(?:an attack roll|an attack)$/i, []],
];

/** "Once per turn when you hit a creature with a weapon attack, you can deal an extra 1d8 Fire damage to the target." */
function readHit(sentence: string, src: Source): HitRule | undefined {
  const m = sentence.match(new RegExp(
    `^(?:(once per turn|once on each of your turns|once during each of your turns),? )?(?:when(?:ever)?|if|the first time each turn) you hit (?:a creature|a target|an enemy|a creature or an object)(?: with (.+?))?( on your turn)?, (you can |)(?:(expend .+?|spend .+?) (?:and|to) )?(?:you )?(?:(?:the target|that target|the creature|that creature) takes|deals?|cause it to take|the attack deals) (?:an )?(?:extra|additional) (\\d+d\\d+) (?:(${DAMAGE_WORDS}) )?damage(?: to (?:the target|that target|it|the creature))?\\.?$`,
    'i'
  ));
  if (!m) return undefined;
  const [, once, how, ownTurn, may, price, dice, type] = m;
  const attack = how ? ATTACKS.find(([text]) => text.test(how.trim()))?.[1] : [];
  if (!attack) return undefined;
  const cost = price ? readPrice(price, src) : undefined;
  if (price && !cost) return undefined;
  const onOwnTurn = Boolean(ownTurn) || /your turns/i.test(once || '');
  return {
    id: src.slug, name: src.name, dice, type: type?.toLowerCase() as DamageType | undefined,
    ...(attack.length > 0 ? { attack } : {}),
    ...(once ? { oncePerTurn: true } : {}),
    ...(onOwnTurn ? { when: ['own-turn' as const] } : {}),
    ...(cost || (may && !once) ? { armed: true } : {}),
    ...cost,
  };
}

/** "expend a use of your Channel Divinity" or "spend 2 Focus Points". */
function readPrice(text: string, src: Source): { pool: string; poolCost?: number } | undefined {
  const m = text.match(new RegExp(`^(?:you )?(?:can )?(?:expend|spend) (?:${COUNT}|an?) (.+)$`, 'i'));
  const what = m?.[2].match(/^(?:use(?:s)? of (?:your |the )?(.+?)(?: feature)?|((?:focus|ki|sorcery) points?|superiority di(?:e|ce)))$/i);
  const pool = what && poolNamed(what[1] || what[2], src);
  if (!pool) return undefined;
  const cost = count(m![1] || 'one');
  return cost === 1 ? { pool } : { pool, poolCost: cost };
}

const DURATION = 'for (1 minute|10 minutes|1 hour|8 hours)|until the (start|end) of your next turn';
function readDuration(text: string): Pick<RuleEffect, 'rounds' | 'untilMyTurn'> | undefined {
  const m = text.match(new RegExp(DURATION, 'i'));
  if (!m) return undefined;
  if (m[1]) return { rounds: { '1 minute': 10, '10 minutes': 100, '1 hour': 600, '8 hours': 4800 }[m[1].toLowerCase()] };
  return { untilMyTurn: m[2].toLowerCase() === 'start' ? 'start' : 'next-end' };
}

/** "increases to 2d8 when you reach level 10 and 3d8 at level 17", in either order. */
function readGrowth(sentence: string, src: Source, first: string): [number, string][] | undefined {
  if (!/\bincreases? to \d+d\d+/i.test(sentence) || !/^(?:the|this|when you reach|at|your)/i.test(sentence)) return undefined;
  const steps: [number, string][] = [];
  const either = /(\d+d\d+)[^.\d]*?(?:at|when you reach|reach)[^.\d]*?(\d+)(?:st|nd|rd|th)?(?: level)?|(?:level (\d+)|(\d+)(?:st|nd|rd|th) level)[^.\d]*?(?:increases? )?to (\d+d\d+)/gi;
  for (const m of sentence.matchAll(either)) steps.push([Number(m[2] || m[3] || m[4]), m[1] || m[5]]);
  const all = (sentence.match(/\d+d\d+/g) || []).length;
  return steps.length === all && steps.length > 0 ? [[src.level, first], ...steps.sort((a, b) => a[0] - b[0])] : undefined;
}

interface Uses { max: number | string; reset?: RulePool['reset']; shortRestGain?: number }

/** How often the feature may be used. */
function readUses(sentence: string, src: Source, known: Uses | undefined): Uses | undefined {
  if (/^once you use this (?:feature|benefit|action|bonus action|reaction)[^,]*, you (?:can['’]t|cannot|must finish) /i.test(sentence)) {
    const rest = sentence.replace(/ unless you .+? to restore your use of it(?=\.?$)/i, '').match(/finish a (short or long|long|short) rest(?: (?:before|to) .+)?\.?$/i)?.[1].toLowerCase();
    return rest ? { max: 1, reset: rest === 'long' ? 'long_rest' : 'short_rest' } : undefined;
  }
  const times = sentence.match(new RegExp(`^you can (?:use|take) this (?:feature|benefit|action|bonus action|reaction) (?:a number of times equal to (.+?)|(once|twice)|${COUNT} times)(?:(?:, and you regain all expended uses when you finish| before you finish| before) a (short or long|long) rest)?\\.?$`, 'i'));
  if (times) {
    const max = times[1] ? asNumber(readAmount(times[1], src)) : count(times[2] || times[3]);
    const reset = times[4] ? (times[4].toLowerCase() === 'long' ? 'long_rest' : 'short_rest') : undefined;
    return max ? { max, reset } : undefined;
  }
  if (known) {
    const all = whole('you regain all (?:of your )?(?:its |your )?expended uses(?: of (?:it|this feature))? when(?:ever)? you finish a (short or long|long) rest', sentence);
    if (all) return { ...known, reset: all[1].toLowerCase() === 'long' ? 'long_rest' : 'short_rest' };
    if (whole('you regain one expended use when(?:ever)? you finish a short rest,? and (?:you regain )?all expended uses when you finish a long rest', sentence)) {
      return { ...known, reset: 'long_rest', shortRestGain: 1 };
    }
  }
  return undefined;
}

const SELF_DC = (text: string, casts: boolean): string | undefined => {
  const own = text.match(new RegExp(`dc (?:equals |equal to )?8 (?:\\+|plus) your (${ABILITY_WORDS}) modifier (?:\\+|plus|and) (?:your )?proficiency bonus`, 'i'))
    || text.match(new RegExp(`dc (?:equals |equal to )?8 (?:\\+|plus) your proficiency bonus (?:\\+|plus|and) your (${ABILITY_WORDS}) modifier`, 'i'));
  if (own) return `8+${ABILITY_WORD_MAP[own[1].toLowerCase()]}+pb`;
  return casts && /spell save dc/i.test(text) ? '8+cast+pb' : undefined;
};

/** Reads one feature that starts with an action, and the sentences that say what the action does. */
class ActionReader {
  readonly button: RuleButton;
  done = false;
  private effect?: RuleEffect;

  constructor(private readonly src: Source, cost: RuleButton['cost'], private readonly opening: string) {
    this.button = { id: src.slug, name: src.name, cost };
    const duration = readDuration(opening);
    if (duration) this.effect = { name: src.name, ...duration, mods: [] };
  }

  /** The first sentence without "As a Bonus Action, you can". */
  start(): boolean {
    let body = this.opening;
    const price = body.match(/^(?:you )?(?:can )?((?:expend|spend) .+?) (?:and|to) (.+)$/i);
    if (price) {
      const paid = readPrice(price[1], this.src);
      if (!paid) return false;
      Object.assign(this.button, paid);
      body = price[2];
    }
    this.add(body);
    return true;
  }

  add(sentence: string): boolean {
    if (this.lasts(sentence)) return true;
    const s = sentence.trim().replace(/^(?:when you do(?: so)?|for the duration|(?:during this time|until (?:then|the effect ends)|while (?:it|this effect) lasts)), /i, '');
    const { src, button } = this;
    let m = s.match(/^(?:you )?(?:can )?(?:(?:touch (?:a|one|another)(?: willing)? creature|choose (?:a|one) creature[^,.]*?|(?:a|one) creature[^,.]*?)(?: and|, and| to)?\s*)?(?:(?:it|that creature|the creature|the target|you) )?(regains?|restores?|gains?)(?: a number of)? (temporary )?hit points equal to (.+?)\.?$/i);
    if (m && /regain|restore/i.test(m[1]) !== Boolean(m[2])) {
      const amount = readAmount(m[3], src);
      if (!amount) return false;
      if (m[2]) button.tempHp = amount; else button.heal = amount;
      const range = s.match(/within (\d+) (?:feet|ft) of you/i);
      if (range || /touch|creature/i.test(s.slice(0, s.search(/hit points/i)))) Object.assign(button, { target: 'one', rangeFt: range ? Number(range[1]) : 5 });
      return (this.done = true);
    }
    m = s.match(new RegExp(`\\b(?:must |to |has to )?(?:make|succeed on|makes|succeeds on) an? (${ABILITY_WORDS}) saving throw`, 'i'));
    if (m && !button.save) return this.readSave(s, ABILITY_WORD_MAP[m[1].toLowerCase()]);
    if (button.save) return this.readOutcome(s);
    const passive = this.effect && readPassive(s.replace(new RegExp(`,? ?(?:${DURATION})`, 'i'), ''), src);
    if (passive?.mods && Object.keys(passive).length === 1) {
      this.effect!.mods.push(...passive.mods);
      return (this.done = true);
    }
    return false;
  }

  /** "The wings last for 1 hour" gives the effect its length. */
  lasts(s: string): boolean {
    if (this.effect || this.button.save || !/^(?:the|this|these|your|it|they)\b[^.]*\blasts? (?:for|until)\b/i.test(s)) return false;
    const duration = readDuration(s);
    if (!duration) return false;
    this.effect = { name: this.src.name, ...duration, mods: [] };
    return true;
  }

  private readSave(s: string, ability: AbilityKey): boolean {
    const dc = SELF_DC(s, true);
    const area = findArea(s);
    const range = s.match(/within (\d+) (?:feet|ft) of you/i);
    const each = /\beach\b/i.test(s);
    if (!dc) return false;
    if (area && !/emanation|originating from you|centered on you/i.test(s)) this.button.aoe = area;
    else if (area || (each && range)) Object.assign(this.button, { aoe: { shape: 'sphere', sizeFt: area?.sizeFt ?? Number(range![1]) }, fromSelf: true });
    else if (range) Object.assign(this.button, { target: 'one', rangeFt: Number(range[1]) });
    else return false;
    if (/of your choice|you choose|enemy|enemies/i.test(s) && this.button.aoe) this.button.sparesAllies = true;
    this.button.save = { ability, dc };
    const or = s.match(/saving throw(?:[^,.]*?)(?:,)? or (.+)$/i);
    if (or) this.readFailure(or[1]);
    return true;
  }

  private readFailure(text: string): boolean {
    const save = this.button.save as RuleSave;
    const hurt = text.match(new RegExp(`takes? (\\d+d\\d+) (${DAMAGE_WORDS}) damage`, 'i'));
    const had = text.match(new RegExp(`(?:has|have|gains?|is|be) (?:the )?(${CONDITIONS})(?: condition)?`, 'i'));
    if (!hurt && !had) return false;
    if (hurt) Object.assign(save, { dice: hurt[1], type: hurt[2].toLowerCase() });
    if (had) {
      const time = readDuration(text);
      // A condition with no known end is left to the table.
      if (!time && !/prone/i.test(had[1])) return Boolean(hurt);
      save.condition = conditionsIn(had[1])[0];
      if (time?.rounds) save.rounds = time.rounds;
      if (time?.untilMyTurn) save.untilMyTurn = time.untilMyTurn;
      if (/until (?:it takes|taking) (?:any )?damage|or until it takes (?:any )?damage/i.test(text)) save.endsOnDamage = true;
    }
    return (this.done = true);
  }

  private readOutcome(s: string): boolean {
    const save = this.button.save!;
    const failed = s.match(/^on a failed save, (.+)$/i) || s.match(/^(?:a creature|a target) (.+? on a failed save.*)$/i);
    if (/half (?:as much|the)(?: damage)?(?: on a successful one| only)?/i.test(s) && save.dice) save.half = true;
    else if (/half as much/i.test(s)) save.half = true;
    if (failed) return this.readFailure(failed[1]);
    if (/^on a (?:successful save|success), .*half/i.test(s)) return Boolean(save.half);
    if (save.condition && /(?:repeats?|can repeat|makes? another) (?:the|this) sav/i.test(s) && /at the end of each of/i.test(s)) {
      save.repeat = true;
      return true;
    }
    return false;
  }

  finish(): RuleButton | undefined {
    if (!this.done) return undefined;
    if (this.effect && this.effect.mods.length > 0) this.button.effect = this.effect;
    return this.button;
  }
}

function readReaction(sentence: string, src: Source): ReactionRule[] | undefined {
  const either = whole('when you make an ability check or a saving throw, you can (?:use this feature to )?add (\\d+d\\d+) to (?:the|your) roll', sentence);
  if (either) return (['save-failed', 'check-failed'] as const).map((on) => ({ id: `${src.slug}-${on}`, name: src.name, on, addDie: either[1] }));
  const one = readOneReaction(sentence, src);
  return one && [one];
}

function readOneReaction(sentence: string, src: Source): ReactionRule | undefined {
  const base = { id: src.slug, name: src.name };
  let m = sentence.match(/^when (?:you take damage|an attack (?:roll )?hits you|a creature hits you with an attack(?: roll)?|you are hit by an attack(?: roll)?)(?: from .+?)?, you can (?:take a|use your) reaction to (.+?)\.?$/i);
  if (m && !/ from /i.test(sentence.split(',')[0])) {
    const on = /take damage/i.test(sentence) ? 'damaged' as const : 'hit' as const;
    if (whole("(?:halve|reduce by half) the (?:attack's )?damage(?: (?:against you|you take))?(?: \\(round(?:ed)? down\\))?", m[1])) return { ...base, on, usesReaction: true, halve: true };
    const less = m[1].match(/^reduce the damage(?: you take)? by (.+)$/i);
    const amount = less && readAmount(less[1], src);
    return amount ? { ...base, on, usesReaction: true, reduce: amount } : undefined;
  }
  m = whole('when (?:you take damage from a creature (?:that is )?within (\\d+) (?:feet|ft) of you|a creature within (\\d+) (?:feet|ft) of you deals damage to you), you can (?:take a|use your) reaction to make (?:a|one) melee (?:weapon )?attack against (?:that creature|it)(?:, using a weapon or an unarmed strike)?', sentence);
  if (m) return { ...base, on: 'damaged', usesReaction: true, rangeFt: Number(m[1] || m[2]), strikeBack: true };
  if (whole('when you take damage, you can (?:take a|use your) reaction to give yourself resistance to that damage(?: and any other damage of the same type until the end of the current turn)?', sentence)) {
    return { ...base, on: 'damaged', usesReaction: true, resistType: true, resistUntil: 'turn-end' };
  }
  m = whole('when you (?:fail|make) (an ability check|a saving throw|an attack roll), you can (?:use this feature to )?add (\\d+d\\d+) to (?:the|your) roll', sentence);
  if (m) return { ...base, on: /check/i.test(m[1]) ? 'check-failed' : /saving/i.test(m[1]) ? 'save-failed' : 'attack-missed', addDie: m[2] };
  return undefined;
}

const LEAD = /^(?:when you join [^,]+ at \d+(?:st|nd|rd|th) level|(?:starting|beginning) (?:at|when you (?:reach|choose)[^,]*?at) \d+(?:st|nd|rd|th) level|(?:also )?(?:starting )?at \d+(?:st|nd|rd|th) level|by \d+(?:st|nd|rd|th) level|when you (?:reach|choose this)[^,]*level), /i;
const sentencesOf = (text: string) => text.split(/(?<=[.!?])\s+(?=[A-Z"“])/).map((s) => s.trim()).filter(Boolean);
const capital = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

interface Read { parts: RuleParts; unread: string[]; read: number; options?: RuleOption[]; asks?: boolean }

/** Reads the paragraphs of a feature. */
function readText(raw: string, src: Source): Read {
  const parts: RuleParts = {};
  const unread: string[] = [];
  let read = 0;
  const put = <K extends 'mods' | 'buttons' | 'hits' | 'reactions' | 'spells' | 'turns'>(key: K, ...items: NonNullable<RuleParts[K]>) => {
    (parts[key] as unknown[]) = [...((parts[key] as unknown[]) || []), ...items];
    read++;
  };
  let allUncertain = false;
  let restore: { pool: string; poolCost?: number } | undefined;
  let uses: Uses | undefined;
  let action: ActionReader | undefined;
  const close = () => {
    const button = action?.finish();
    if (button) put('buttons', button);
    else if (action) unread.push(action.button.name);
    action = undefined;
  };

  let listsSpells = false;
  for (const paragraph of raw.split(/\n+/)) {
    close();
    // "Name: text" starts a part of its own; a sentence with an unknown condition makes the rest of its paragraph uncertain.
    let uncertain = allUncertain;
    const spells = [...paragraph.matchAll(/\{@spell ([^|}]+)[^}]*\}/gi)].map((m) => m[1].replace(/\b[a-z](?=[a-z']{3,})/g, (c) => c.toUpperCase()).replace(/^[a-z]/, (c) => c.toUpperCase()));
    const text = plain5eText(paragraph).replace(/^•\s*/, '').replace(/^[A-Z][\w'’ -]{2,40}: (?=[A-Z])/, '').replace(/\*/g, '').trim();
    const row = text.match(/^\|?\s*(\d+)(?:st|nd|rd|th)?\s*\|\s*([^|]+?)\s*\|?$/);
    if (row && listsSpells) {
      parts.prepared = { ...parts.prepared, [Number(row[1])]: spells.length > 0 ? spells : row[2].split(/,\s*/) };
      read++;
      continue;
    }
    if (/^\|?[^|]+\|[^|]*\bspells\b[^|]*\|?$/i.test(text) && /always have (?:the listed|certain) spells|always have the listed spells prepared/i.test(plain5eText(raw))) { listsSpells = true; continue; }
    if (/^[|\s-]+$/.test(text)) continue;
    for (const original of sentencesOf(text)) {
      const sentence = capital(original.replace(LEAD, ''));
      const nextUses = readUses(sentence, src, uses);
      if (nextUses) {
        uses = nextUses;
        const paid = sentence.match(/ unless you (.+?) \(no action required\) to restore your use of it\.?$/i);
        if (paid) restore = readPrice(paid[1], src);
        if (paid && !restore) unread.push(original);
        continue;
      }
      const always = spells.length > 0 && whole('you always have (?:the )?.+? spells? prepared(?:,? and (?:you )?can cast (?:it|each of them) (?:once )?without (?:expending )?a spell slot)?', sentence);
      if (always) {
        parts.prepared = { [src.level]: spells };
        read++;
        continue;
      }
      if (/^if you (?:do so|use this feature)/i.test(sentence)) { unread.push(original); continue; }
      const opening = sentence.match(/^as an? (?:(magic|bonus) )?action, (?:you can )?(.+?)\.?$/i)
        || sentence.match(/^you can (?:use|take) (?:an?|your) (?:(magic|bonus) )?action to (.+?)\.?$/i);
      if (opening && !uncertain) {
        close();
        action = new ActionReader(src, opening[1]?.toLowerCase() === 'bonus' ? 'bonus' : 'action', opening[2]);
        if (!action.start()) {
          action = undefined;
          uncertain = true;
          unread.push(original);
        }
        continue;
      }
      if (action) {
        const growth = action.button.save?.dice && readGrowth(sentence, src, String(action.button.save.dice))
          || action.button.heal && readGrowth(sentence, src, String(action.button.heal));
        if (growth && action.button.save?.dice) { action.button.save.dice = growth; continue; }
        if (growth) { action.button.heal = growth; continue; }
        if (action.add(sentence)) continue;
        unread.push(original);
        continue;
      }
      const hit = !uncertain && readHit(sentence, src);
      if (hit) { put('hits', hit); continue; }
      const last = parts.hits?.at(-1);
      const growth = last && typeof last.dice === 'string' ? readGrowth(sentence, src, last.dice) : undefined;
      if (last && growth) { last.dice = growth; continue; }
      const reaction = !uncertain && readReaction(sentence, src);
      if (reaction) { put('reactions', ...reaction); continue; }
      const listed = /\b(?:always have|have) the listed spells prepared\.?$/i.test(sentence);
      if (listed) continue;
      const passive = !uncertain && readConditional(sentence, src);
      if (passive) {
        const { mods, spells: castRules, turns, ...rest } = passive;
        if (mods) put('mods', ...mods);
        if (castRules) put('spells', ...castRules);
        if (turns) put('turns', ...turns);
        if (Object.keys(rest).length > 0) { Object.assign(parts, rest); read++; }
        continue;
      }
      if (RULE_WORDS.test(sentence)) unread.push(original);
      if (/^(?:when|while|if|during|until|unless|once|for|whenever|as)\b|\bone of the following\b/i.test(sentence)) uncertain = true;
      // "While raging, you gain the following benefits:" is about every line below it.
      if (uncertain && /\b(?:following|benefits|these|below)\b/i.test(sentence)) allUncertain = true;
    }
  }
  close();

  // The uses belong to whatever the feature does.
  const spends = [...(parts.buttons || []), ...(parts.reactions || []), ...(parts.hits || [])];
  // Uses of something the reader does not understand can still be counted.
  const countsOnly = Boolean(uses?.reset) && spends.length === 0;
  if (countsOnly) read++;
  if (uses?.reset) {
    const pool: RulePool = { id: `res-f-${src.slug}`, name: src.name, max: uses.max, reset: uses.reset, ...(uses.shortRestGain ? { shortRestGain: uses.shortRestGain } : {}) };
    parts.pools = [pool];
    for (const it of spends) {
      const button = it as RuleButton;
      if (button.pool) button.alsoPool = pool.id;
      else it.pool = pool.id;
      if (parts.hits?.includes(it as HitRule)) (it as HitRule).armed = true;
    }
    if (restore) {
      parts.buttons = [...(parts.buttons || []), {
        id: `${src.slug}-restore`, name: `Restore ${src.name}`, cost: 'none', ...restore, when: [`empty:${pool.id}`], regain: { pool: pool.id, amount: 1 },
      }];
    }
  } else if (uses) {
    unread.push('The number of uses');
  }
  // "You lose this benefit if …" puts a condition on something that would otherwise always apply.
  if (unread.some((s) => LIMITS.test(s))) {
    for (const key of ['mods', 'attacks', 'hpPerLevel', 'onKill', 'turns', 'spells'] as const) {
      if (parts[key] !== undefined) delete parts[key];
    }
  }
  const asks = spends.some((it) => 'cost' in it || 'on' in it || (it as HitRule).armed);
  return { parts, unread, read, asks: asks || countsOnly };
}

const LIMITS = /\b(?:only|unless|lose|don['’]t|doesn['’]t|can['’]t|cannot|ends? (?:early )?if)\b.*\b(?:this|these|the) (?:benefits?|bonus|feature|resistance|immunity|advantage|effect)|\b(?:this|these|the) (?:benefits?|bonus|feature|resistance|immunity|advantage|effect)\b.*\b(?:only|unless|don['’]t|doesn['’]t|can['’]t|cannot|ends? (?:early )?if|is lost)\b/i;
/** A sentence without any of these only sets the scene. */
const RULE_WORDS = /\d|\b(?:you can|you must|you may|gain|gains|have|has|hit|hits|damage|rolls?|saving|saves?|checks?|action|reaction|spells?|slots?|speed|advantage|disadvantage|bonus|proficien\w+|resistance|immun\w+|conditions?|armor|attacks?|ends?|lasts?|regain|expend|spend|temporary|rest|target|creature|choose)\b/i;

const PARTLY = 'Only a part of this feature could be read. Check its text for the rest.';
const UNCLEAR = 'The app could not read this feature with certainty. Use it from its text.';

/** A short text for the token. The whole text stays in the book. */
function shortText(raw: string): string {
  const text = plain5eText(raw).replace(/\s+/g, ' ').trim();
  if (text.length <= 160) return text;
  const cut = text.slice(0, 160);
  return `${cut.slice(0, cut.lastIndexOf(' '))}…`;
}

export function readFeature(feature: { level: number; name: string; description: string }, className: string): FeatureRule {
  const slug = slugOf(feature.name);
  const src: Source = { className, level: feature.level, slug, name: feature.name };
  const base = { id: slug, name: feature.name, level: feature.level, text: shortText(feature.description) };

  // "You gain one of the following options of your choice" with named paragraphs.
  const lines = feature.description.split('\n').map((l) => l.trim()).filter(Boolean);
  const asksAt = lines.findIndex((l) => /\b(?:you gain one of the following|(?:^|\. )choose one of the following|one of the following (?:feature )?options of your choice)\b/i.test(plain5eText(l)) && !/\b(?:when you hit|as an?(?: bonus| magic)? action|whenever you (?!finish))/i.test(plain5eText(l)));
  const named = asksAt < 0 ? [] : lines.slice(asksAt + 1).map((l) => l.match(/^(?:•\s*)?([A-Z][\w'’ -]{2,40}): (.+)$/)).filter((m) => m !== null);
  if (named.length >= 2 && named.length === lines.length - asksAt - 1) {
    const options = named.map((m): RuleOption => {
      const id = slugOf(m[1]);
      const r = readText(m[2], { ...src, slug: `${slug}-${id}`, name: m[1] });
      const ok = r.read > 0;
      return {
        id, name: m[1], text: shortText(m[2]), ...(ok ? r.parts : { status: 'manual' as const }),
        ...(!ok ? { reason: UNCLEAR } : r.unread.length > 0 ? { reason: PARTLY } : {}),
      };
    });
    if (options.every((o) => o.status === 'manual')) return { ...base, status: 'manual', reason: UNCLEAR };
    return { ...base, status: 'ask', choice: { label: feature.name, count: 1, options }, ...(options.some((o) => o.reason) ? { reason: PARTLY } : {}) };
  }

  const picks = whole(`you (?:gain|have) proficiency (?:in|with) ${COUNT} skills? of your choice`, plain5eText(feature.description).replace(LEAD, '').trim());
  if (picks) {
    return { ...base, status: 'auto', choice: { label: 'Skills', count: count(picks[1]), from: 'skills' }, mods: [{ target: 'skill_prof', value: '$choice' }] };
  }
  const { parts, unread, read, asks } = readText(feature.description, src);
  if (read === 0 || Object.keys(parts).length === 0) return { ...base, status: 'manual', reason: UNCLEAR };
  return { ...base, status: asks ? 'ask' : 'auto', ...parts, ...(unread.length > 0 ? { reason: PARTLY } : {}) };
}

/** Choices about the character that the level-up window already handles. */
const HANDLED = /^(?:ability score improvement|epic boon|.*subclass(?: feature)?|spellcasting|pact magic)$/i;

/** The features of an imported class or subclass, as rules. */
export function readFeatures(
  className: string,
  features: { level: number; name: string; description: string }[],
  preparedSpells?: Record<number, string[]>
): FeatureRule[] {
  const seen = new Map<string, number>();
  const rules = features
    .filter((f) => f.description && !HANDLED.test(f.name.trim()))
    .map((f) => {
      const rule = readFeature(f, className);
      const n = (seen.get(rule.id) || 0) + 1;
      seen.set(rule.id, n);
      return n > 1 ? { ...rule, id: `${rule.id}-${n}` } : rule;
    });
  if (preparedSpells && Object.keys(preparedSpells).length > 0) {
    rules.push({
      id: 'always-prepared-spells', name: 'Always-prepared spells', level: Math.min(...Object.keys(preparedSpells).map(Number)), status: 'auto',
      text: 'Spells that are always prepared.', prepared: preparedSpells,
    });
  }
  return rules;
}

/** The subclasses that come with the app are only short summaries. Their rules need the book. */
export const isBuiltInSummary = (classDef: Class5e, sc: Subclass5e): boolean =>
  SRD_CLASSES.some((c) => c.className === classDef.className && c.subclasses.some((s) => s.name === sc.name && s.features[0]?.description === sc.features[0]?.description));

/** What a character needs to keep from an imported book for one class. */
export function importedRulesFor(
  classDef: Class5e,
  subclassName: string | undefined,
  known: { classRules: boolean; subclassRules: boolean }
): ImportedRules[] {
  const out: ImportedRules[] = [];
  if (!known.classRules && classDef.features.length > 0) out.push({ className: classDef.className, features: readFeatures(classDef.className, classDef.features) });
  const sc = subclassName ? classDef.subclasses.find((s) => s.name.toLowerCase() === subclassName.toLowerCase()) : undefined;
  if (sc && !known.subclassRules && !isBuiltInSummary(classDef, sc)) {
    out.push({ className: classDef.className, subclass: sc.name, features: readFeatures(classDef.className, sc.features, sc.preparedSpells) });
  }
  return out;
}
