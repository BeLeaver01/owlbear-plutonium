import type { ReactionRule } from '../engine/featureTypes';
import type { ActiveEffectModifier, DamageType, Spell5e, SpellOption, SpellRoll } from '../types/dnd';
import { plain5eText } from './tagParser';
import { ABILITY_WORD_MAP, ABILITY_WORDS, CONDITION_NAMES, DAMAGE_TYPES, DAMAGE_WORDS, findDamage, firstCondition } from './textPatterns';

const NUMBERS: Record<string, number> = {
  two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10, twelve: 12,
};
const NUMBER = `(${Object.keys(NUMBERS).join('|')}|\\d+)`;
const toNumber = (word: string) => NUMBERS[word.toLowerCase()] ?? Number(word);
const PLUS_MOD = '(?:\\+|plus)\\s*your spellcasting (?:ability )?modifier';
const TYPE_LIST = `(?:${DAMAGE_WORDS})(?:(?:,\\s*(?:or\\s+)?|\\s+or\\s+)(?:${DAMAGE_WORDS}))*`;

const sentencesOf = (paragraph: string): string[] => paragraph.split(/(?<=[.!?])\s+(?=[A-Z"“])/).filter(Boolean);
const typesIn = (text: string): DamageType[] => DAMAGE_TYPES.filter((t) => new RegExp(`\\b${t}\\b`, 'i').test(text));

/** The damage types of "Acid, Cold, or Fire damage (your choice)". */
function chosenTypes(text: string): DamageType[] | undefined {
  const m =
    text.match(new RegExp(`(${TYPE_LIST})\\s+damage\\s*\\((?:your choice|you choose)`, 'i')) ||
    text.match(new RegExp(`(${TYPE_LIST})\\s+damage[^.]{0,40}\\(your choice`, 'i'));
  if (!m) return undefined;
  const words = m[1].toLowerCase();
  const types = typesIn(words).sort((a, b) => words.indexOf(a) - words.indexOf(b));
  return types.length > 1 ? types : undefined;
}

/** "takes Force damage equal to 1d8 plus your spellcasting ability modifier", or "2d6 Fire damage". */
export function readDamage(text: string): Pick<SpellRoll, 'damageDice' | 'damageType' | 'damageTypes' | 'damageAddsMod'> {
  const damageTypes = chosenTypes(text);
  const equal = text.match(
    new RegExp(`(${TYPE_LIST}) damage(?: \\([^)]*\\))? equal to (\\d+d\\d+(?:\\s*\\+\\s*\\d+)?)(\\s*${PLUS_MOD})?`, 'i')
  );
  if (equal) {
    return { damageDice: equal[2].replace(/\s+/g, ''), damageType: damageTypes?.[0] ?? typesIn(equal[1])[0], damageTypes, damageAddsMod: equal[3] ? true : undefined };
  }
  const plus = text.match(new RegExp(`(\\d+d\\d+)\\s*${PLUS_MOD}\\s+(${DAMAGE_WORDS}) damage`, 'i'));
  if (plus) return { damageDice: plus[1], damageType: plus[2].toLowerCase() as DamageType, damageAddsMod: true };
  const [first] = findDamage(text).filter((d) => !d.alternative);
  return first ? { damageDice: first.dice, damageType: damageTypes?.[0] ?? first.type, damageTypes } : {};
}

function readHealing(text: string): Pick<SpellRoll, 'healDice' | 'healAddsMod'> {
  const heal =
    text.match(new RegExp(`regains?\\s+(?:a number of\\s+)?hit points\\s+equal to\\s+(\\d+d\\d+(?:\\s*\\+\\s*\\d+)?|\\d+)(\\s*${PLUS_MOD})?`, 'i')) ||
    text.match(new RegExp(`regains?\\s+(\\d+d\\d+(?:\\s*\\+\\s*\\d+)?|\\d+)(\\s*${PLUS_MOD})?\\s+hit\\s+points`, 'i'));
  return heal ? { healDice: heal[1].replace(/\s+/g, ''), healAddsMod: heal[2] ? true : undefined } : {};
}

const conditionsIn = (text: string) => CONDITION_NAMES.filter((c) => new RegExp(`\\b${c}\\b`, 'i').test(text));

/** "On a hit, … has the Poisoned condition until the end of your next turn." */
function readHitCondition(text: string): SpellRoll['hitCondition'] {
  const hit = text.match(new RegExp(`on a hit,[^.]*?\\bhas the (${CONDITION_NAMES.join('|')}) condition([^.]*)`, 'i'));
  if (!hit) return undefined;
  const names = [conditionsIn(hit[1])[0]];
  const also = text.match(new RegExp(`while ${names[0]},? the target (?:also )?has the (${CONDITION_NAMES.join('|')}) condition`, 'i'));
  if (also) names.push(conditionsIn(also[1])[0]);
  const until = hit[2].match(/until the (start|end) of your next turn/i)?.[1].toLowerCase();
  return { names, until: until === 'start' ? 'start' : until === 'end' ? 'next-end' : undefined };
}

const attackCount = (text: string): number | undefined => {
  const m = text.match(new RegExp(`\\bmake (?:up to )?${NUMBER} (?:melee|ranged) spell attacks\\b`, 'i'));
  return m ? toNumber(m[1]) : undefined;
};

export function readRoll(text: string): SpellRoll {
  const attack = text.match(/\b(melee|ranged) spell attack/i)?.[1].toLowerCase() as SpellRoll['attackType'];
  const save = text.match(new RegExp(`\\b(${ABILITY_WORDS})\\s+saving throw`, 'i'))?.[1].toLowerCase();
  const heal = readHealing(text);
  return {
    attackType: attack,
    attacks: attackCount(text),
    saveAbility: save && !attack ? ABILITY_WORD_MAP[save] : undefined,
    halfOnSave: save && /half\s+as\s+much|half\s+(?:the\s+)?damage/i.test(text) ? true : undefined,
    ...(heal.healDice ? heal : readDamage(text)),
    hitCondition: attack ? readHitCondition(text) : undefined,
  };
}

const START = '(?:(?:on (?:each of )?(?:your|any) (?:later |subsequent )?turns?|until the spell ends|(?:while|as long as) the spell (?:lasts|is active)|for the duration|thereafter)[^.]*?,\\s*)?';
/** A sentence about something the caster may do on a later turn. */
const LATER = new RegExp(`^${START}(?:as a (magic|bonus) action\\b|you can (?:use|take) (?:a|your) (magic |bonus )?action\\b)`, 'i');
const BOTH = /^when you cast (?:this|the) spell,? and as a (magic|bonus) action on (?:your )?(?:later|subsequent) turns,?\s*/i;
const ACTION_WORDS = /\bas a (magic|bonus) action\b|\b(?:use|take|using) (?:a|your) (magic |bonus )?action\b/i;
const MOVES_MARK = /\b(?:drops? to 0 hit points|drops? to 0 hp)\b[^.]*\byou can (?:use|take) a bonus action\b[^.]*\bnew (?:creature|target)\b/i;

const costIn = (text: string): SpellOption['cost'] => {
  const m = text.match(ACTION_WORDS);
  return /bonus/i.test(m?.[1] || m?.[2] || '') ? 'bonus' : 'action';
};

const doesSomething = (r: SpellRoll) => Boolean(r.damageDice || r.healDice || r.saveAbility || r.hitCondition);

/** Reactions with wording that leaves no doubt about when and what. */
function readReaction(name: string, text: string, spends: boolean, endsEffect?: string): ReactionRule | undefined {
  const id = `spell-${name.toLowerCase().replace(/[^a-z0-9]+/g, '-')}`;
  const absorbs = text.match(new RegExp(`^when you take (${TYPE_LIST}) damage, you can (?:take a|use your) reaction`, 'i'));
  if (absorbs && /resistance to (?:the triggering|that) damage type until the start of your next turn/i.test(text)) {
    return { id, name, on: 'damaged', usesReaction: true, types: typesIn(absorbs[1]), resistType: true, ...(spends ? { pool: '$charges' } : {}), endsEffect };
  }
  const succeeds = text.match(/^when you fail a saving throw to avoid or end the ([^.]*?) conditions?, you can (?:take a|use your) reaction to succeed/i);
  if (succeeds) return { id, name, on: 'save-failed', usesReaction: true, succeed: true, againstConditions: conditionsIn(succeeds[1]), endsEffect };
  return undefined;
}

export interface SpellReading {
  /** The text that applies when the spell is cast, without what comes later. */
  castText: string;
  options: SpellOption[];
  reactions: ReactionRule[];
}

/** Separates what a spell does when it is cast from what its caster may do on later turns. */
export function splitSpellText(name: string, text: string, lasts: boolean): SpellReading {
  const cast: string[] = [];
  const options: SpellOption[] = [];
  const reactions: ReactionRule[] = [];
  let endsSpell = false;
  const charge = chargesIn(text);
  const spends = (t: string) => Boolean(charge) && new RegExp(`\\b(?:expend|send|use|launch|hurl)s?\\b[^.]*\\b(?:one|a|1) ${charge!.name.replace(/s$/, '')}\\b`, 'i').test(t);
  const add = (optionName: string, body: string, cost: SpellOption['cost']) => {
    const roll = readRoll(body);
    if (!doesSomething(roll)) return;
    const range = body.match(/within (\d+) feet(?! of (?!you\b|yourself\b))/i) || (/within the area/i.test(body) ? text.match(/(\d+)-foot emanation/i) : null);
    const failed = roll.saveAbility ? firstCondition(body.split(/saving throw/i).slice(1).join(' ').split(/on a success/i)[0]) : undefined;
    options.push({
      name: optionName, cost, ...roll, conditionOnFail: failed, rangeFt: range ? Number(range[1]) : undefined,
      spends: spends(body) || undefined, endsSpell: endsSpell || undefined,
    });
  };
  for (const line of text.split('\n').map((l) => l.trim()).filter(Boolean)) {
    if (!lasts) {
      cast.push(line);
      continue;
    }
    if (/\b(?:following|these|two) (?:options|effects|benefits)\b[^.]*\bending the spell\b/i.test(line)) endsSpell = true;
    const item = line.match(/^•\s*(?:([^:.]{2,40})[:.]\s+)?(.*)$/);
    if (item) {
      const label = item[1] ? item[1].trim() : name;
      const body = item[2];
      const reaction = readReaction(label, body, spends(body), endsSpell ? name : undefined);
      if (reaction) reactions.push(reaction);
      else if (LATER.test(body)) add(label, body, costIn(body));
      else if (!/\b(?:you can|you may) (?:take a|use your) reaction\b/i.test(body)) cast.push(line);
      continue;
    }
    const sentences = sentencesOf(line);
    const at = sentences.findIndex((x) => LATER.test(x) || BOTH.test(x) || MOVES_MARK.test(x) || (/\b(?:again|repeat)\b/i.test(x) && ACTION_WORDS.test(x) && /\byou(?:r)?\b/i.test(x)));
    if (at < 0) {
      cast.push(line);
      continue;
    }
    const first = sentences[at];
    const body = sentences.slice(at).join(' ');
    cast.push(...sentences.slice(0, at));
    if (MOVES_MARK.test(first)) options.push({ name: `Move ${name}`, cost: 'bonus', movesMark: true });
    else if (BOTH.test(first)) {
      const now = body.replace(BOTH, '');
      cast.push(now.charAt(0).toUpperCase() + now.slice(1));
      add(name, now, costIn(first));
    } else if (/\b(?:again|repeat)\b/i.test(first)) {
      add(name, cast.join(' '), costIn(first));
    } else add(name, body, costIn(first));
  }
  return { castText: cast.join('\n'), options, reactions };
}

/** "Six chromatic spheres orbit you" in a spell that spends them. */
function chargesIn(text: string): { name: string; count: number } | undefined {
  const m = text.match(new RegExp(`\\b${NUMBER}\\s+(?:[a-z-]+\\s+){0,3}?([a-z]+s)\\s+(?:orbit|appear|hover|surround|circle|float|encircle)`, 'i'));
  if (!m) return undefined;
  const name = m[2].toLowerCase();
  const single = name.replace(/s$/, '');
  return new RegExp(`\\bexpend(?:s|ed|ing)?\\b[^.]*\\b${single}|\\b${single}\\b[^.]*\\bexpended\\b`, 'i').test(text) ? { name, count: toNumber(m[1]) } : undefined;
}

const RESIST = new RegExp(`resistance to (${TYPE_LIST.replace(/or/g, '(?:or|and)')}) damage`, 'i');
const coverIn = (text: string) => (/three-quarters cover/i.test(text) ? 5 : /half cover/i.test(text) ? 2 : 0);

/** Adds what the text says beyond a single roll on casting: later options, extra attacks, Temp HP, charges and so on. */
export function readSpell(spell: Spell5e): { spell: Spell5e; castText: string } {
  const text = plain5eText(spell.description);
  const higher = plain5eText(spell.higherLevel || '');
  const lasts = spell.concentration || !/^instant/i.test(spell.duration || 'Instantaneous');
  const { castText, options, reactions } = splitSpellText(spell.name, text, lasts);
  const next: Spell5e = { ...spell };
  const level = spell.level;

  // Rolls that belong to a later option were read as part of the cast.
  if (options.some((o) => !o.movesMark) || reactions.length > 0) {
    const roll = readRoll(castText);
    const casts = doesSomething(roll);
    next.attackType = casts ? roll.attackType : undefined;
    next.saveAbility = casts ? roll.saveAbility : undefined;
    next.halfOnSave = casts ? roll.halfOnSave : undefined;
    next.damageDice = roll.damageDice;
    next.damageType = roll.damageDice ? roll.damageType : undefined;
    next.healDice = roll.healDice;
    next.healAddsMod = roll.healAddsMod;
    if (!roll.saveAbility) {
      next.conditionOnFail = undefined;
      next.conditionDuration = undefined;
      next.autoTriggers = undefined;
    }
    if (!roll.damageDice && !roll.healDice) next.upcastDice = undefined;
  }
  if (!next.healDice && (next.attackType || next.saveAbility)) {
    const damage = readDamage(castText);
    if (damage.damageDice && (damage.damageAddsMod || !next.damageDice)) Object.assign(next, damage);
    else if (damage.damageTypes) next.damageTypes = damage.damageTypes;
  }
  if (next.attackType) {
    const reach = castText.match(/within (\d+) feet of (?:yourself|you)\b/i);
    if (reach && /^self$/i.test(next.range)) next.range = `Self (${reach[1]} ft)`;
    next.hitCondition = readHitCondition(castText);
    if (/no benefit from half cover|ignores? half cover/i.test(castText)) next.ignoresCover = true;
  }

  // More attack rolls
  if (next.attackType) next.attacks = attackCount(castText) ?? next.attacks;
  if (next.attackType && /\battack(?: roll)? for each\b|\beach (?:ray|beam|blast|bolt)\b/i.test(`${castText} ${higher}`)) {
    const start = castText.match(new RegExp(`\\b(?:create|hurl|launch|fire|shoot)s?\\s+${NUMBER}\\s+(?:[a-z-]+\\s+){0,3}?(?:rays|beams|blasts|bolts)\\b`, 'i'));
    if (start) next.attacks = toNumber(start[1]);
    if (/\b(?:one|an) additional (?:ray|beam|blast|bolt|missile) for (?:each|every)\b/i.test(higher)) {
      next.attacksPerSlot = 1;
      next.upcastDice = undefined;
    }
    if (level === 0 && /\b(?:more than one beam|two beams)\b/i.test(`${castText} ${higher}`)) next.cantripBeams = true;
  }

  // What stays on a creature
  const mods: ActiveEffectModifier[] = [];
  const self = /^\s*self\b/i.test(spell.range);
  const effect: Partial<NonNullable<Spell5e['grantsEffect']>> = {};
  const temp = castText.split(/(?<=\.)\s+/).find((x) => /\bgains? (?:\d+d\d+(?:\s*\+\s*\d+)?|\d+) temporary hit points\b/i.test(x) && !/\b(?:start|end) of|whenever|each time/i.test(x));
  if (temp) {
    next.tempHp = temp.match(/gains? (\d+d\d+(?:\s*\+\s*\d+)?|\d+) temporary/i)![1].replace(/\s+/g, '');
    const more = higher.match(/temporary hit points(?: you gain)?(?: from this spell)? increases? by (\d+d\d+|\d+)|gain (\d+) additional temporary hit points/i);
    if (more) next.tempHpPerSlot = more[1] || more[2];
  }
  if (/spell ends(?: early)? if (?:you|the target) (?:have|has) no temporary hit points/i.test(text)) effect.endsWhen = 'no-temp-hp';
  const thorns = castText.match(
    new RegExp(`(once per turn, )?(?:if|when(?:ever)?) a creature (?:within 5 feet of (?:you|the target) )?hits (?:you|it|the target) with a melee attack(?: roll)?[^.]*?, (?:the (?:attacker|creature) takes|the shield erupts[^.]*\\. the attacker takes) (\\d+d\\d+|\\d+) (${DAMAGE_WORDS}) damage`, 'i')
  );
  if (thorns) {
    mods.push({ target: 'melee_thorns', value: `${thorns[2]} ${thorns[3].toLowerCase()}`, label: spell.name, ...(thorns[1] ? { oncePerTurn: true } : {}) });
    if (!next.attackType && !next.saveAbility) {
      next.damageDice = undefined;
      next.damageType = undefined;
    }
  }
  if (/advantage on death saving throws/i.test(castText)) mods.push({ target: 'advantage_on', value: 'death_save' });
  const mark = castText.match(new RegExp(`extra (\\d+d\\d+) (?:(${DAMAGE_WORDS}) )?damage to (?:the|that) target whenever you hit (?:it|the target) with an? (?:weapon )?attack`, 'i'));
  if (mark) {
    mods.push({ target: 'damage_bonus', value: `+${mark[1]}${mark[2] ? ` ${mark[2].toLowerCase()}` : ''}`, label: spell.name });
    effect.marks = true;
    next.damageDice = undefined;
    next.damageType = undefined;
    next.saveAbility = undefined;
  }
  const group = castText.match(/(\d+)-foot emanation[^.]*\.\s+[^.]*\byou and your allies (?:have|gain) ([^.]*)\./i);
  if (group && !next.grantsAuraOrZone) {
    const passive: ActiveEffectModifier[] = typesIn(group[2].match(RESIST)?.[1] || '').map((t) => ({ target: 'resist_add', value: t }));
    const cover = coverIn(group[2]);
    if (cover) passive.push({ target: 'cover', value: cover });
    if (passive.length > 0) {
      next.grantsAuraOrZone = {
        kind: 'aura', name: spell.name, source: spell.name, radiusFt: Number(group[1]), color: '#a5b4fc', affects: 'allies',
        linkedConcentration: spell.concentration ? spell.name : undefined, passiveModifiers: passive,
      };
      next.aoe = undefined;
    }
  } else if (/\byou have (?:half|three-quarters) cover\b/i.test(castText)) mods.push({ target: 'cover', value: coverIn(castText) });

  const charges = lasts ? chargesIn(text) : undefined;
  if (charges) {
    const more = higher.match(new RegExp(`number of ${charges.name} increases by (\\d+)`, 'i'));
    effect.charges = { ...charges, perSlot: more ? Number(more[1]) : undefined };
  }
  if (reactions.length > 0) effect.reactions = reactions;

  // Higher slots improve the later rolls when the cast itself rolls nothing.
  const grows = higher.match(/\bdamage[^.]*? increases by (\d+d\d+)/i) || higher.match(/\bincreases by (\d+d\d+)/i);
  if (options.length > 0) {
    next.options = options.map((o) => (grows && (o.damageDice || o.healDice) ? { ...o, upcastDice: grows[1] } : o));
  }

  if (mods.length > 0 || Object.keys(effect).length > 0) {
    next.grantsEffect = {
      name: spell.name,
      targetScope: self ? 'self' : 'targets',
      durationRounds: roundsIn(spell.duration),
      ...effect,
      modifiers: mods,
    };
  }
  return { spell: next, castText };
}

function roundsIn(duration: string): number | undefined {
  const m = (duration || '').match(/(\d+)\s*(round|minute|hour|day)/i);
  if (!m) return undefined;
  return Number(m[1]) * ({ round: 1, minute: 10, hour: 600, day: 14400 } as Record<string, number>)[m[2].toLowerCase()];
}
