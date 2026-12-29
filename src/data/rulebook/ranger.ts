import type { ClassRules, RuleOption } from '../../engine/featureTypes';
import { asi, ask, auto, button, epicBoon, evasion, expertise, extraAttack, fightingStyle, manual, spellcasting, subclassChoice, weaponMastery } from './shared';

const MARK = "Hunter's Mark";

const colossusSlayer: RuleOption = {
  id: 'colossus-slayer', name: 'Colossus Slayer', text: 'Once per turn, 1d8 more damage on a weapon hit against a creature that is missing HP.',
  hits: [{ id: 'colossus-slayer', name: 'Colossus Slayer', attack: ['weapon'], when: ['target-hurt'], oncePerTurn: true, dice: '1d8' }],
};
const hordeBreaker: RuleOption = {
  id: 'horde-breaker', name: 'Horde Breaker', text: 'Once on your turn, one more weapon attack against a different creature within 5 ft of the first target.',
  buttons: [button('horde-breaker', 'Horde Breaker: Extra attack', 'none', { extraAttack: true, oncePerTurn: true, note: 'Attack a different creature within 5 ft of the first one' })],
};
const escapeTheHorde: RuleOption = {
  id: 'escape-the-horde', name: 'Escape the Horde', text: 'Opportunity attacks against you have Disadvantage.',
  mods: [{ target: 'attackers_dis', value: 1, only: ['opportunity'] }],
};

export const ranger2024: ClassRules = {
  className: 'Ranger',
  edition: '2024',
  features: [
    spellcasting(),
    auto('favored-enemy', 'Favored Enemy', 1, "Hunter's Mark is always prepared, with some casts that need no slot each Long Rest.", {
      prepared: { 1: [MARK] }, freeCasts: { [MARK]: [[1, 2], [5, 3], [9, 4], [13, 5], [17, 6]] },
    }),
    weaponMastery('two'),
    { ...expertise(2, 1, 'deft-explorer', 'Deft Explorer'), reason: 'You also learn two languages. Write them on the sheet.' },
    fightingStyle('2024', 2, { cantrips: ['druidic-warrior', 'Druidic Warrior', 'Druid'] }),
    subclassChoice('Ranger Subclass', 3),
    asi(),
    extraAttack(),
    auto('roving', 'Roving', 6, '+10 ft Speed without Heavy armor, and a Climb and Swim Speed equal to your Speed.', {
      mods: [
        { target: 'speed', value: 10, when: ['no-heavy-armor'] },
        { target: 'climb_speed', value: 'speed' },
        { target: 'swim_speed', value: 'speed' },
      ],
    }),
    expertise(9, 2),
    ask('tireless', 'Tireless', 10, 'Magic action: 1d8 plus your WIS modifier in Temporary HP. WIS modifier uses each Long Rest.', {
      reason: 'A Short Rest also lowers Exhaustion by 1. The app does not track Exhaustion.',
      pools: [{ id: 'res-tireless', name: 'Tireless', max: 'max(1,wis)', reset: 'long_rest' }],
      buttons: [button('tireless', 'Tireless', 'action', { pool: 'res-tireless', tempHp: '1d8+{wis}' })],
    }),
    auto('relentless-hunter', 'Relentless Hunter', 13, "Damage cannot break your Concentration on Hunter's Mark.", { steadySpell: MARK }),
    ask('natures-veil', "Nature's Veil", 14, 'Bonus Action: you are Invisible until the end of your next turn. WIS modifier uses each Long Rest.', {
      pools: [{ id: 'res-natures-veil', name: "Nature's Veil", max: 'max(1,wis)', reset: 'long_rest' }],
      buttons: [button('natures-veil', "Nature's Veil", 'bonus', {
        pool: 'res-natures-veil',
        effect: { name: 'Invisible', untilMyTurn: 'next-end', mods: [{ target: 'advantage_on', value: 'attack' }, { target: 'attackers_dis', value: 1 }] },
      })],
    }),
    auto('precise-hunter', 'Precise Hunter', 17, "You have Advantage on attacks against the creature under your Hunter's Mark.", {
      mods: [{ target: 'advantage_on', value: 'attack', only: ['marked'] }],
    }),
    manual('feral-senses', 'Feral Senses', 18, 'You have Blindsight within 30 ft.', 'The app does not know what you can see. Tell the GM.'),
    epicBoon(),
    auto('foe-slayer', 'Foe Slayer', 20, "The damage die of your Hunter's Mark is a d10.", { spellDie: { spell: MARK, from: 'd6', to: 'd10' } }),
  ],
  subclasses: [{
    names: ['Hunter'],
    features: [
      manual('hunters-lore', "Hunter's Lore", 3, "You know the Immunities, Resistances and Vulnerabilities of the creature under your Hunter's Mark.", 'Ask the GM what they are.'),
      auto('hunters-prey', "Hunter's Prey", 3, 'Choose one option. You can change it after a Short or Long Rest.', {
        choice: { label: "Hunter's Prey", count: 1, options: [colossusSlayer, hordeBreaker] },
      }),
      auto('defensive-tactics', 'Defensive Tactics', 7, 'Choose one option. You can change it after a Short or Long Rest.', {
        choice: {
          label: 'Defensive Tactics', count: 1,
          options: [
            escapeTheHorde,
            {
              id: 'multiattack-defense', name: 'Multiattack Defense', text: 'A creature that hits you has Disadvantage on its other attacks against you this turn.',
              whenHit: { name: 'Multiattack Defense', mods: [{ target: 'attackers_dis', value: 1 }] },
            },
          ],
        },
      }),
      ask('superior-hunters-prey', "Superior Hunter's Prey", 11, "Once per turn when you damage the marked creature, the damage of Hunter's Mark also hits a creature within 30 ft of it.", {
        buttons: [button('superior-hunters-prey', "Superior Hunter's Prey", 'none', {
          target: 'one', oncePerTurn: true, damage: { dice: [[11, '1d6'], [20, '1d10']], type: 'force' },
          note: 'After you damaged the marked creature: a different creature within 30 ft of it',
        })],
      }),
      ask('superior-hunters-defense', "Superior Hunter's Defense", 15, 'Reaction when you take damage: Resistance to that damage type for the rest of the turn.', {
        reactions: [{ id: 'superior-hunters-defense', name: "Superior Hunter's Defense", on: 'damaged', usesReaction: true, resistType: true, resistUntil: 'turn-end' }],
      }),
    ],
  }],
};

const ENEMIES = ['Aberration', 'Beast', 'Celestial', 'Construct', 'Dragon', 'Elemental', 'Fey', 'Fiend', 'Giant', 'Humanoid', 'Monstrosity', 'Ooze', 'Plant', 'Undead'];
const STRIDE = 'Nonmagical difficult terrain and plants do not slow or hurt you, and you have Advantage on saves against plants made by magic to hinder you.';

export const ranger2014: ClassRules = {
  className: 'Ranger',
  edition: '2014',
  features: [
    auto('favored-enemy', 'Favored Enemy', 1, 'Advantage on Survival checks to track your favored enemies and on Intelligence checks to recall facts about them. More kinds at levels 6 and 14.', {
      reason: 'Choose Advantage for those checks yourself.',
      choice: { label: 'Favored enemies', count: [[1, 1], [6, 2], [14, 3]], list: ENEMIES },
    }),
    manual('natural-explorer', 'Natural Explorer', 1, 'Travel benefits and doubled proficiency on Intelligence and Wisdom checks in your favored terrain.', 'The app does not know the terrain. Add the bonus when it applies.'),
    spellcasting(2),
    fightingStyle('2014', 2, { only: ['archery', 'defense', 'dueling', 'two-weapon'] }),
    ask('primeval-awareness', 'Primeval Awareness', 3, 'Action and a spell slot: sense aberrations, celestials, dragons, elementals, fey, fiends and undead within 1 mile for 1 minute per slot level.', {
      buttons: [button('primeval-awareness', 'Primeval Awareness', 'action', { anySlot: true, note: 'Ask the GM which kinds of creatures are within 1 mile (6 miles in favored terrain)' })],
    }),
    subclassChoice('Ranger Archetype', 3),
    asi(),
    extraAttack(),
    manual('lands-stride', "Land's Stride", 8, STRIDE, 'The app does not track difficult terrain. Choose Advantage for those saves yourself.'),
    ask('hide-in-plain-sight', 'Hide in Plain Sight', 10, 'After 1 minute of camouflage: +10 to Stealth while you stay still.', {
      buttons: [
        button('camouflage', 'Camouflage', 'none', { when: ['no-effect:Camouflage'], effect: { name: 'Camouflage', mods: [{ target: 'check_bonus', value: 10, only: ['skill:stealth'] }] }, note: 'Ends when you move or act' }),
        button('end-camouflage', 'End Camouflage', 'none', { when: ['effect:Camouflage'], endEffect: 'Camouflage' }),
      ],
    }),
    ask('vanish', 'Vanish', 14, 'Hide as a bonus action. You leave no trail unless you want to.', {
      buttons: [button('vanish', 'Vanish: Hide', 'bonus', { note: 'Roll Stealth from the skill list' })],
    }),
    manual('feral-senses', 'Feral Senses', 18, 'Not seeing a creature gives you no Disadvantage against it, and you notice invisible creatures within 30 ft.', 'The app does not know what you can see. Choose Advantage to cancel the Disadvantage.'),
    ask('foe-slayer', 'Foe Slayer', 20, 'Once on each of your turns, add your WIS modifier to the damage of a hit against a favored enemy.', {
      reason: 'You may add it to the attack roll instead. Do that by hand.',
      choiceOf: 'favored-enemy',
      hits: [{ id: 'foe-slayer', name: 'Foe Slayer', when: ['own-turn', 'target-chosen'], oncePerTurn: true, flat: 'max(0,wis)' }],
    }),
  ],
  subclasses: [{
    names: ['Hunter'],
    features: [
      auto('hunters-prey', "Hunter's Prey", 3, 'Choose one option.', {
        choice: {
          label: "Hunter's Prey", count: 1,
          options: [
            colossusSlayer,
            {
              id: 'giant-killer', name: 'Giant Killer', text: 'Reaction when a Large or larger creature within 5 ft attacks you: attack it.',
              reactions: [{ id: 'giant-killer', name: 'Giant Killer', on: 'attacked', usesReaction: true, sizes: ['L', 'H', 'G'], rangeFt: 5, strikeBack: true }],
            },
            hordeBreaker,
          ],
        },
      }),
      auto('defensive-tactics', 'Defensive Tactics', 7, 'Choose one option.', {
        choice: {
          label: 'Defensive Tactics', count: 1,
          options: [
            escapeTheHorde,
            {
              id: 'multiattack-defense', name: 'Multiattack Defense', text: 'After a creature hits you, +4 AC against its other attacks this turn.',
              whenHit: { name: 'Multiattack Defense', mods: [{ target: 'ac', value: 4 }] },
            },
            { id: 'steel-will', name: 'Steel Will', text: 'Advantage on saves against being frightened.', mods: [{ target: 'advantage_on', value: 'save_frightened' }] },
          ],
        },
      }),
      ask('multiattack', 'Multiattack', 11, 'Choose one option.', {
        choice: {
          label: 'Multiattack', count: 1,
          options: [
            {
              id: 'volley', name: 'Volley', text: 'Action: a ranged attack against every creature you choose within 10 ft of a point.',
              buttons: [button('volley', 'Volley', 'action', { strikeEach: 'ranged', note: 'All targets stand within 10 ft of one point' })],
            },
            {
              id: 'whirlwind-attack', name: 'Whirlwind Attack', text: 'Action: a melee attack against every creature you choose within 5 ft.',
              buttons: [button('whirlwind-attack', 'Whirlwind Attack', 'action', { strikeEach: 'melee' })],
            },
          ],
        },
      }),
      ask('superior-hunters-defense', "Superior Hunter's Defense", 15, 'Choose one option.', {
        choice: {
          label: "Superior Hunter's Defense", count: 1,
          options: [
            { id: 'evasion', name: 'Evasion', text: evasion().text, mods: evasion().mods },
            {
              id: 'stand-against-the-tide', name: 'Stand Against the Tide', text: 'Reaction when a creature misses you in melee: it repeats the attack against another creature of your choice.',
              status: 'manual', reason: 'Ask the GM to roll that attack against the creature you choose.',
            },
            {
              id: 'uncanny-dodge', name: 'Uncanny Dodge', text: 'Reaction when an attack hits you: halve its damage.',
              reactions: [{ id: 'uncanny-dodge', name: 'Uncanny Dodge', on: 'hit', usesReaction: true, halve: true }],
            },
          ],
        },
      }),
    ],
  }],
};
