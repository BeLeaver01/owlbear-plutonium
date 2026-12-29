import type { AbilityKey, ActiveEffect, ActiveEffectModifier, AoeShape, DamageType } from '../types/dnd';
import type { Amount, DiceText } from './formula';

/** auto: happens by itself. ask: a button, switch or question. manual: shown as text, with the reason. */
export type FeatureStatus = 'auto' | 'ask' | 'manual';

/** Something that must be true about the character or the attack for a rule to apply. */
export type RuleCondition =
  | 'no-armor'
  | 'no-heavy-armor'
  | 'armored'
  | 'no-shield'
  | 'bloodied'
  | 'above-0'
  | 'can-act'
  | `effect:${string}`
  | `no-effect:${string}`
  // Only for attacks
  | 'own-turn'
  | 'advantage'
  | 'advantage-or-ally'
  | 'target-hurt'
  | 'finesse-or-ranged'
  | 'target-marked'
  | `target:${string}`;

export interface RuleModifier extends Omit<ActiveEffectModifier, 'value'> {
  value: Amount | '$choice';
  when?: RuleCondition[];
}

export interface RulePool {
  id: string;
  name: string;
  max: Amount;
  reset: 'short_rest' | 'long_rest';
  shortRestGain?: Amount;
}

export interface RuleEffect {
  name: string;
  rounds?: number;
  mods: RuleModifier[];
  on?: 'self' | 'targets';
  once?: ActiveEffect['once'];
  endsWhen?: ActiveEffect['endsWhen'];
  /** "next-end" is the end of your next turn, "end" the end of this one. */
  untilMyTurn?: 'start' | 'end' | 'next-end';
  /** The modifiers count only against the creature that was attacked. */
  againstTarget?: boolean;
}

export interface RuleSave {
  ability: AbilityKey;
  dc: Amount;
  dice?: DiceText;
  type?: DamageType | '$choice' | 'weapon';
  half?: boolean;
  condition?: string;
  rounds?: number;
  repeat?: boolean;
  endsOnDamage?: boolean;
  /** "next-end" is the end of your next turn, "end" the end of this one. */
  untilMyTurn?: 'start' | 'end' | 'next-end';
  effect?: RuleEffect;
  /** Left on a creature that succeeds. */
  passEffect?: RuleEffect;
  pushFt?: number;
}

/** A button on the sheet. */
export interface RuleButton {
  id: string;
  name: string;
  cost: 'action' | 'bonus' | 'reaction' | 'none';
  pool?: string;
  poolCost?: Amount;
  slotLevel?: number;
  target?: 'self' | 'one' | 'many';
  maxTargets?: Amount;
  rangeFt?: number;
  heal?: DiceText;
  tempHp?: DiceText;
  askAmount?: boolean;
  share?: boolean;
  toHalf?: boolean;
  effect?: RuleEffect;
  save?: RuleSave;
  aoe?: { shape: AoeShape; sizeFt: number };
  /** The area is centered on the character. */
  fromSelf?: boolean;
  oncePerTurn?: boolean;
  onlyTypes?: string[];
  sparesAllies?: boolean;
  alsoHeals?: DiceText;
  roll?: DiceText;
  endConditions?: string[];
  endOne?: boolean;
  endEffect?: string;
  regain?: { pool: string; amount: Amount };
  regainSlot?: number;
  extraAction?: boolean;
  unarmedStrikes?: Amount;
  when?: RuleCondition[];
  note?: string;
  addsTag?: string;
}

/** Something that happens when an attack hits. Armed riders wait for the player's switch. */
export interface HitRule {
  id: string;
  name: string;
  /** Tags the attack needs: weapon, unarmed, melee, ranged, str, spell, flurry. Every one must match. */
  attack?: string[];
  when?: RuleCondition[];
  oncePerTurn?: boolean;
  armed?: boolean;
  pool?: string;
  poolCost?: Amount;
  /** Spends the lowest spell slot, and adds this much for each level above 1. */
  slotDice?: { base: string; perLevel: string; max: string };
  dice?: DiceText;
  flat?: Amount;
  type?: DamageType | '$choice';
  bonusVs?: { types: string[]; dice: string };
  save?: RuleSave;
  effect?: RuleEffect;
  pushFt?: number;
  tempHp?: DiceText;
  /** Dice taken out of another rule's damage to pay for this one (Cunning Strike). */
  takesDice?: { from: string; dice: number };
  /** Only when that other rule also applies on this hit. */
  needs?: string;
  /** At most this many armed rules of the same group on one hit. */
  group?: { id: string; max: Amount; dice?: DiceText };
  onMiss?: boolean;
  /** Uses this mastery property instead of the weapon's own. */
  mastery?: 'push' | 'sap' | 'slow';
  /** The attack must give up its advantage to use this (Brutal Strike). */
  dropsAdvantage?: boolean;
  condition?: { name: string; rounds?: number };
}

/** A change to spells while casting. */
export interface SpellRule {
  id: string;
  name: string;
  armed?: boolean;
  pool?: string;
  poolCost?: Amount;
  on?: { school?: string; cantrip?: boolean; slot?: boolean; maxSlot?: number; heals?: boolean; type?: string; damage?: boolean; name?: string; attack?: boolean; save?: boolean };
  when?: RuleCondition[];
  /** May use "slot" for the slot level. */
  healBonus?: Amount;
  healSelf?: Amount;
  maxHeal?: boolean;
  maxDamage?: boolean;
  damageBonus?: Amount;
  halfOnMiss?: boolean;
  /** Friendly creatures in the area that are spared; may use "slot". */
  spareAllies?: Amount;
  /** Spared creatures still take the damage of a successful save. */
  spareSaveOnly?: boolean;
  saveDisadvantage?: boolean;
  castAsBonus?: boolean;
  noCounterspell?: boolean;
  doubleRange?: boolean;
  doubleDuration?: boolean;
  rerollLowDice?: Amount;
  changeType?: '$choice';
  selfEffect?: RuleEffect;
}

/** A question asked when something happens. */
export interface ReactionRule {
  id: string;
  name: string;
  on: 'hit' | 'damaged' | 'dropped' | 'save-failed' | 'check-failed' | 'attack-missed' | 'ally-save-failed' | 'enemy-hits-ally' | 'initiative' | 'fall';
  usesReaction?: boolean;
  pool?: string;
  poolCost?: Amount;
  when?: RuleCondition[];
  attack?: string[];
  types?: DamageType[];
  againstConditions?: string[];
  rangeFt?: number;
  halve?: boolean;
  reduce?: DiceText;
  resistType?: boolean;
  strikeBack?: boolean;
  reroll?: { bonus?: Amount; advantage?: boolean };
  addDie?: DiceText;
  subtractDie?: DiceText;
  succeed?: boolean;
  /** Stay up at this many HP after a save whose DC grows by 5 each use. */
  stayUp?: { hp: Amount; pool: string };
  regain?: { pool: string; amount: Amount };
  heal?: DiceText;
  /** Using it ends this effect, such as the spell that offers it. */
  endsEffect?: string;
  /** The use is spent only when the roll turns into a success. */
  freeOnFailure?: boolean;
}

export interface TurnRule {
  at: 'start' | 'end';
  when?: RuleCondition[];
  heal?: Amount;
  endOneOf?: string[];
  regain?: { pool: string; amount: Amount };
}

export interface AuraRule {
  id: string;
  name: string;
  radiusFt: Amount;
  affects: 'allies' | 'enemies';
  mods?: RuleModifier[];
  when?: RuleCondition[];
  turnDamage?: { dice: DiceText; type: DamageType };
}

export interface RuleParts {
  mods?: RuleModifier[];
  pools?: RulePool[];
  buttons?: RuleButton[];
  hits?: HitRule[];
  spells?: SpellRule[];
  reactions?: ReactionRule[];
  turns?: TurnRule[];
  auras?: AuraRule[];
  /** Regained when initiative is rolled: the pool is filled up to this many uses. */
  initiative?: { pool: string; upTo: Amount; onlyWhenEmpty?: boolean }[];
  /** Temp HP when an enemy drops to 0 HP: by this character, or by anyone within the distance. */
  onKill?: { tempHp: Amount; nearbyFt?: number };
  /** Attacks with one Attack action. */
  attacks?: Amount;
  /** Spells always prepared, by class level. */
  prepared?: Record<number, string[]>;
  /** Casts without a slot each Long Rest, by spell name. */
  freeCasts?: Record<string, Amount>;
  /** HP added for each class level. */
  hpPerLevel?: number;
  /** Added to the damage die or bonus of a spell the class improves, e.g. a larger die for one spell. */
  spellDie?: { spell: string; from: string; to: string };
  /** The spell's concentration is not broken by damage. */
  steadySpell?: string;
}

export interface RuleOption extends RuleParts {
  id: string;
  name: string;
  text: string;
  status?: FeatureStatus;
  reason?: string;
  minLevel?: number;
}

export interface RuleChoice {
  /** What is asked, e.g. "Fighting Style". */
  label: string;
  count: Amount;
  options?: RuleOption[];
  /** Options come from a list the app already has. */
  from?: 'skills' | 'my-skills' | 'damage-types';
  list?: string[];
}

export interface FeatureRule extends RuleParts {
  id: string;
  name: string;
  level: number;
  text: string;
  status: FeatureStatus;
  /** Required for manual features, and used to say what part of an automatic one is left to the table. */
  reason?: string;
  choice?: RuleChoice;
  /** Uses the choice made for another feature instead of asking again. */
  choiceOf?: string;
  /** Features this one takes the place of. */
  replaces?: string[];
}

export interface SubclassRules {
  /** The name first, then other names for the same subclass. */
  names: string[];
  features: FeatureRule[];
}

export interface ClassRules {
  className: string;
  edition: '2014' | '2024';
  features: FeatureRule[];
  subclasses: SubclassRules[];
}

/** Rules read from an imported book, saved with the character. */
export interface ImportedRules {
  className: string;
  subclass?: string;
  features: FeatureRule[];
}
