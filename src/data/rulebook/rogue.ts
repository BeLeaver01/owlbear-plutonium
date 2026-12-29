import type { ClassRules, FeatureRule, HitRule, ReactionRule } from '../../engine/featureTypes';
import { asi, ask, auto, button, disengage, epicBoon, evasion, expertise, manual, subclassChoice, weaponMastery } from './shared';

const DC = '8+dex+pb';

const sneakAttack = auto('sneak-attack', 'Sneak Attack', 1, 'Once per turn, extra damage on a hit with a Finesse or Ranged weapon when you have Advantage, or an ally stands next to the target and you have no Disadvantage.', {
  hits: [{ id: 'sneak-attack', name: 'Sneak Attack', attack: ['weapon'], when: ['finesse-or-ranged', 'advantage-or-ally'], oncePerTurn: true, dice: '{ceil(lv/2)}d6' }],
});
const cunningAction = ask('cunning-action', 'Cunning Action', 2, 'Dash, Disengage or Hide as a Bonus Action.', {
  buttons: [
    button('cunning-dash', 'Cunning Action: Dash', 'bonus', { note: 'Your Speed doubles for this turn' }),
    button('cunning-disengage', 'Cunning Action: Disengage', 'bonus', { effect: disengage }),
    button('cunning-hide', 'Cunning Action: Hide', 'bonus', { note: 'Roll Stealth from the skill list' }),
  ],
});
const uncannyDodge = ask('uncanny-dodge', 'Uncanny Dodge', 5, 'Reaction when an attack hits you: halve its damage.', {
  reactions: [{ id: 'uncanny-dodge', name: 'Uncanny Dodge', on: 'hit', usesReaction: true, halve: true }],
});
const reliableTalent = (level: number): FeatureRule =>
  auto('reliable-talent', 'Reliable Talent', level, 'On checks with a skill you are proficient in, a d20 roll of 9 or lower counts as 10.', { mods: [{ target: 'skill_floor', value: 10 }] });
const elusive = auto('elusive', 'Elusive', 18, 'No attack roll has Advantage against you unless you are Incapacitated.', {
  mods: [{ target: 'attackers_no_adv', value: 1, when: ['can-act'] }],
});

const cunning = (id: string, name: string, dice: number, parts: Partial<HitRule>): HitRule => ({
  id, name: `Cunning Strike: ${name}`, armed: true, takesDice: { from: 'sneak-attack', dice }, group: { id: 'cunning-strike', max: [[5, 1], [11, 2]] }, ...parts,
});
const luck = (on: ReactionRule['on']): ReactionRule => ({ id: `stroke-of-luck-${on}`, name: 'Stroke of Luck', on, pool: 'res-stroke-of-luck', succeed: true });
const strokeOfLuck = (text: string, on: ReactionRule['on'][]) => ask('stroke-of-luck', 'Stroke of Luck', 20, text, {
  pools: [{ id: 'res-stroke-of-luck', name: 'Stroke of Luck', max: 1, reset: 'short_rest' }],
  reactions: on.map(luck),
});
const thiefsReflexes = manual('thiefs-reflexes', "Thief's Reflexes", 17, 'Two turns in the first round: one at your Initiative, one at your Initiative minus 10.', 'Take the second turn when that count comes up; the tracker lists you once.');

export const rogue2024: ClassRules = {
  className: 'Rogue',
  edition: '2024',
  features: [
    expertise(1, [[1, 2], [6, 4]]),
    sneakAttack,
    manual('thieves-cant', "Thieves' Cant", 1, "You know Thieves' Cant and one more language.", 'Used in conversation. Write the language on the sheet.'),
    weaponMastery('two'),
    cunningAction,
    subclassChoice('Rogue Subclass', 3),
    ask('steady-aim', 'Steady Aim', 3, 'Bonus Action, if you have not moved: Advantage on your next attack this turn, and your Speed becomes 0.', {
      buttons: [button('steady-aim', 'Steady Aim', 'bonus', {
        effect: { name: 'Steady Aim', untilMyTurn: 'end', once: 'attack', mods: [{ target: 'advantage_on', value: 'attack' }] },
        note: 'Only if you have not moved. Your Speed is 0 until the end of the turn',
      })],
    }),
    asi(),
    ask('cunning-strike', 'Cunning Strike', 5, 'Give up Sneak Attack dice for an effect: Poison, Trip or Withdraw.', {
      hits: [
        cunning('cunning-poison', 'Poison', 1, { save: { ability: 'con', dc: DC, condition: 'Poisoned', rounds: 10, repeat: true } }),
        cunning('cunning-trip', 'Trip', 1, { save: { ability: 'dex', dc: DC, condition: 'Prone' } }),
        cunning('cunning-withdraw', 'Withdraw', 1, { effect: disengage }),
      ],
      reason: "Poison needs a Poisoner's Kit, and Trip a Large or smaller target. The table checks that.",
    }),
    uncannyDodge,
    evasion(),
    reliableTalent(7),
    auto('improved-cunning-strike', 'Improved Cunning Strike', 11, 'Up to two Cunning Strike effects on one Sneak Attack.'),
    ask('devious-strikes', 'Devious Strikes', 14, 'Three more Cunning Strike effects: Daze, Knock Out and Obscure.', {
      hits: [
        cunning('devious-daze', 'Daze', 2, { save: { ability: 'con', dc: DC, effect: { name: 'Dazed', rounds: 1, mods: [] } } }),
        cunning('devious-knock-out', 'Knock Out', 6, { save: { ability: 'con', dc: DC, condition: 'Unconscious', rounds: 10, repeat: true, endsOnDamage: true } }),
        cunning('devious-obscure', 'Obscure', 3, { save: { ability: 'dex', dc: DC, condition: 'Blinded', rounds: 1 } }),
      ],
      reason: 'A Dazed creature may only move, act or take a Bonus Action. The table keeps to that.',
    }),
    auto('slippery-mind', 'Slippery Mind', 15, 'Proficient in WIS and CHA saves.', { mods: [{ target: 'save_prof', value: 'wis' }, { target: 'save_prof', value: 'cha' }] }),
    elusive,
    epicBoon(),
    strokeOfLuck('Turn a failed d20 roll into a 20. Once per Short or Long Rest.', ['save-failed', 'check-failed', 'attack-missed']),
  ],
  subclasses: [{
    names: ['Thief'],
    features: [
      ask('fast-hands', 'Fast Hands', 3, "Bonus Action: a Sleight of Hand check with Thieves' Tools or to pick a pocket, or use an object or magic item.", {
        buttons: [button('fast-hands', 'Fast Hands', 'bonus', { note: 'Roll Sleight of Hand from the skill list, or use the item on the Inventory tab' })],
      }),
      manual('second-story-work', 'Second-Story Work', 3, 'You climb as fast as you walk, and jump with DEX instead of STR.', 'The app does not limit movement.'),
      ask('supreme-sneak', 'Supreme Sneak', 9, 'Cunning Strike option (1d6): this attack does not reveal you if you end the turn behind cover.', {
        hits: [cunning('stealth-attack', 'Stealth Attack', 1, {})],
        reason: 'The GM decides whether your cover is good enough.',
      }),
      auto('use-magic-device', 'Use Magic Device', 13, 'Attune to four items. A d6 roll of 6 saves the charges of an item, and you can use any Spell Scroll.', {
        mods: [{ target: 'attunement_slots', value: 4 }],
        reason: 'Roll the d6 for charges, and the Arcana check for scrolls above level 1, yourself.',
      }),
      thiefsReflexes,
    ],
  }],
};

export const rogue2014: ClassRules = {
  className: 'Rogue',
  edition: '2014',
  features: [
    expertise(1, [[1, 2], [6, 4]]),
    sneakAttack,
    manual('thieves-cant', "Thieves' Cant", 1, "You know the secret language of thieves.", 'Used in conversation.'),
    cunningAction,
    subclassChoice('Roguish Archetype', 3),
    asi(),
    uncannyDodge,
    evasion(),
    reliableTalent(11),
    manual('blindsense', 'Blindsense', 14, 'You notice hidden or invisible creatures within 10 ft if you can hear.', 'The GM tells you what you notice.'),
    auto('slippery-mind', 'Slippery Mind', 15, 'Proficient in WIS saves.', { mods: [{ target: 'save_prof', value: 'wis' }] }),
    elusive,
    strokeOfLuck('Turn a miss into a hit, or treat a failed ability check as a 20. Once per Short or Long Rest.', ['check-failed', 'attack-missed']),
  ],
  subclasses: [{
    names: ['Thief'],
    features: [
      ask('fast-hands', 'Fast Hands', 3, "Cunning Action may also be a Sleight of Hand check, thieves' tools or using an object.", {
        buttons: [button('fast-hands', 'Fast Hands', 'bonus', { note: 'Roll Sleight of Hand from the skill list, or use the object' })],
      }),
      manual('second-story-work', 'Second-Story Work', 3, 'Climbing costs no extra movement, and you jump farther.', 'The app does not limit movement.'),
      ask('supreme-sneak', 'Supreme Sneak', 9, 'Advantage on Stealth if you move no more than half your Speed this turn.', {
        buttons: [button('supreme-sneak', 'Supreme Sneak', 'none', {
          effect: { name: 'Supreme Sneak', untilMyTurn: 'end', once: 'check', mods: [{ target: 'advantage_on', value: 'skill_stealth' }] },
          note: 'Only if you move no more than half your Speed this turn',
        })],
      }),
      auto('use-magic-device', 'Use Magic Device', 13, 'Ignore class, race and level requirements of magic items.', { reason: 'The app does not enforce those requirements.' }),
      thiefsReflexes,
    ],
  }],
};
