import type { Amount } from '../../engine/formula';
import type { FeatureRule, HitRule, RuleButton, RuleEffect, RuleOption, RuleParts } from '../../engine/featureTypes';
import type { DamageType } from '../../types/dnd';

type Extra = RuleParts & Pick<FeatureRule, 'choice' | 'choiceOf' | 'replaces' | 'reason'>;

export const auto = (id: string, name: string, level: number, text: string, parts: Extra = {}): FeatureRule => ({
  id, name, level, text, status: 'auto', ...parts,
});
export const ask = (id: string, name: string, level: number, text: string, parts: Extra = {}): FeatureRule => ({
  id, name, level, text, status: 'ask', ...parts,
});
export const manual = (id: string, name: string, level: number, text: string, reason: string, parts: Extra = {}): FeatureRule => ({
  id, name, level, text, status: 'manual', reason, ...parts,
});

export const asi = (level = 4): FeatureRule =>
  auto('asi', 'Ability Score Improvement', level, 'Raise ability scores or take a feat. The level-up window asks for it.');
export const epicBoon = (): FeatureRule =>
  auto('epic-boon', 'Epic Boon', 19, 'Take an Epic Boon feat. The level-up window asks for it.');
export const subclassChoice = (name: string, level: number): FeatureRule =>
  auto('subclass', name, level, 'Choose a subclass. The level-up window asks for it, and its features appear at the right levels.');
export const spellcasting = (level = 1, name = 'Spellcasting'): FeatureRule =>
  auto('spellcasting', name, level, 'Spell slots, spell save DC and spell attack bonus follow your class level.');

export const extraAttack = (text = 'Attack twice when you take the Attack action.', attacks: Amount = 2, id = 'extra-attack', name = 'Extra Attack', level = 5) =>
  auto(id, name, level, text, { attacks });

export const weaponMastery = (count: string): FeatureRule =>
  ask('weapon-mastery', 'Weapon Mastery', 1, `Use the mastery property of ${count} kinds of weapon. Star the weapons on the Inventory tab.`);

export const evasion = (level = 7): FeatureRule =>
  auto('evasion', 'Evasion', level, 'DEX saves for half damage: none on a success, half on a failure.', {
    mods: [{ target: 'evasion', value: 1, when: ['can-act'] }],
  });

const SKILLS_TEXT = 'Your Proficiency Bonus counts twice for the skills you choose.';
export const expertise = (level: number, count: Amount, id = 'expertise', name = 'Expertise'): FeatureRule =>
  auto(id, name, level, SKILLS_TEXT, {
    choice: { label: 'Skills with Expertise', count, from: 'my-skills' },
    mods: [{ target: 'skill_expert', value: '$choice' }],
  });

export const disengage: RuleEffect = { name: 'Disengage', mods: [], untilMyTurn: 'end' };
export const dodge: RuleEffect = {
  name: 'Dodge',
  mods: [{ target: 'attackers_dis', value: 1 }, { target: 'advantage_on', value: 'save_dex' }],
  untilMyTurn: 'start',
  endsWhen: 'incapacitated',
};

export const button = (id: string, name: string, cost: RuleButton['cost'], parts: Partial<RuleButton> = {}): RuleButton => ({
  id, name, cost, ...parts,
});

const archery: RuleOption = {
  id: 'archery', name: 'Archery', text: '+2 to attack rolls with ranged weapons.',
  mods: [{ target: 'attack_bonus', value: 2, only: ['weapon', 'ranged'] }],
};
const defense: RuleOption = {
  id: 'defense', name: 'Defense', text: '+1 AC while wearing armor.', mods: [{ target: 'ac', value: 1, when: ['armored'] }],
};
const twoWeapon: RuleOption = {
  id: 'two-weapon', name: 'Two-Weapon Fighting', text: 'The extra attack with a Light weapon adds your ability modifier to its damage.',
  mods: [{ target: 'offhand_ability_damage', value: 1 }],
};
const dueling: RuleOption = {
  id: 'dueling', name: 'Dueling', text: '+2 damage with a one-handed melee weapon while you hold no other weapon.',
  mods: [{ target: 'damage_bonus', value: 2, only: ['weapon', 'melee', 'one-handed', 'only-weapon'] }],
};
const greatWeapon = (edition: '2014' | '2024'): RuleOption => ({
  id: 'great-weapon', name: 'Great Weapon Fighting',
  text: edition === '2024' ? 'Damage dice of two-handed melee weapons count at least 3.' : 'Reroll 1s and 2s on the damage dice of two-handed melee weapons once.',
  mods: [{ target: 'damage_dice_floor', value: edition === '2024' ? 'mi3' : 'ro<2', only: ['weapon', 'melee', 'two-handed'] }],
});
const protection: RuleOption = {
  id: 'protection', name: 'Protection', text: 'Reaction with a shield: an attack against an ally within 5 ft has Disadvantage.',
  status: 'manual', reason: 'It must be used before the attack is rolled. Tell the attacker to roll with Disadvantage.',
};
const extraCantrips = (id: string, name: string, list: string): RuleOption => ({
  id, name, text: `Learn two ${list} cantrips.`, status: 'manual', reason: 'Add the two cantrips you choose on the Spells tab.',
});

const STYLES = {
  2014: { archery, defense, dueling, greatWeapon: greatWeapon('2014'), protection, twoWeapon },
  2024: { archery, defense, greatWeapon: greatWeapon('2024'), twoWeapon },
};

export function fightingStyle(
  edition: '2014' | '2024',
  level: number,
  options: { id?: string; name?: string; only?: string[]; cantrips?: [string, string, string] } = {}
): FeatureRule {
  const all: RuleOption[] = Object.values(STYLES[edition]);
  return auto(options.id || 'fighting-style', options.name || 'Fighting Style', level, 'Choose a style of fighting.', {
    choice: {
      label: 'Fighting Style',
      count: 1,
      options: [
        ...all.filter((o) => !options.only || options.only.includes(o.id)),
        ...(options.cantrips ? [extraCantrips(...options.cantrips)] : []),
      ],
    },
  });
}

export const RAGE = 'effect:Rage' as const;
export const BPS = ['bludgeoning', 'piercing', 'slashing'] as const;

/** Half the class level (rounded up) in spell slot levels comes back, once each Long Rest. */
export const slotRecovery = (id: string, name: string, level: number, when: string): FeatureRule =>
  ask(id, name, level, `${when} regain spell slots with a combined level of up to half your class level (rounded up), none above level 5. Once each Long Rest.`, {
    reason: 'Choose all the slots at one time. The app counts the slot levels, not the rest they belong to.',
    pools: [{ id: `res-${id}`, name: `${name} (slot levels)`, max: 'ceil(lv/2)', reset: 'long_rest' }],
    buttons: [1, 2, 3, 4, 5].map((n) =>
      button(`${id}-${n}`, `${name}: Level ${n} slot`, 'none', { pool: `res-${id}`, poolCost: n, regainSlot: n, when: [`slot-spent:${n}`, `pool:res-${id}:${n}`] })),
  });

/** One switch for each damage type a rule may deal. A switch stays on until it is changed. */
export const typedHits = (id: string, name: string, types: DamageType[], rule: Omit<HitRule, 'id' | 'name'>): HitRule[] =>
  types.map((type) => ({ ...rule, id: `${id}-${type}`, name: `${name}: ${type}`, type, armed: true, staysOn: true, group: { id, max: 1 } }));
