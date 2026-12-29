import type { ClassRules, FeatureRule, RuleButton, RuleModifier } from '../../engine/featureTypes';
import type { DamageType } from '../../types/dnd';
import { asi, ask, auto, BPS, button, disengage, dodge, epicBoon, evasion, extraAttack, manual, subclassChoice } from './shared';

const DIE_2024: [number, string][] = [[1, '1d6'], [5, '1d8'], [11, '1d10'], [17, '1d12']];
const DIE_2014: [number, string][] = [[1, '1d4'], [5, '1d6'], [11, '1d8'], [17, '1d10']];
/** Two rolls of the 2024 Martial Arts die. */
const TWO_DICE: [number, string][] = [[1, '2d6'], [5, '2d8'], [11, '2d10'], [17, '2d12']];
const DC = '8+wis+pb';
const KI = 'res-ki-points';
const ALL_TYPES: DamageType[] = ['acid', 'bludgeoning', 'cold', 'fire', 'force', 'lightning', 'necrotic', 'piercing', 'poison', 'psychic', 'radiant', 'slashing', 'thunder'];

const martialArts = (die: [number, string][], text: string): FeatureRule =>
  ask('martial-arts', 'Martial Arts', 1, text, {
    mods: [{ target: 'monk_die', value: die, when: ['no-armor', 'no-shield'] }],
    buttons: [button('bonus-unarmed-strike', 'Bonus Unarmed Strike', 'bonus', { unarmedStrikes: 1, when: ['no-armor', 'no-shield'] })],
  });
const unarmoredDefense = auto('unarmored-defense', 'Unarmored Defense', 1, 'Without armor and shield your AC is 10 + DEX + WIS.', {
  mods: [{ target: 'ac_set', value: '10+dex+wis', when: ['no-armor', 'no-shield'] }],
});
const unarmoredMovement = auto('unarmored-movement', 'Unarmored Movement', 2, 'Extra Speed without armor and shield: 10 ft, rising to 30 ft at level 18.', {
  mods: [{ target: 'speed', value: [[2, 10], [6, 15], [10, 20], [14, 25], [18, 30]], when: ['no-armor', 'no-shield'] }],
});
const points = (name: string) => [{ id: KI, name, max: 'lv', reset: 'short_rest' as const }];
const flurry = (strikes: RuleButton['unarmedStrikes']) =>
  button('flurry-of-blows', 'Flurry of Blows', 'bonus', { pool: KI, unarmedStrikes: strikes, addsTag: 'flurry' });
const diamondSoul = (id: string, name: string, text: string) => ask(id, name, 14, text, {
  mods: ['str', 'dex', 'con', 'int', 'wis', 'cha'].map((a): RuleModifier => ({ target: 'save_prof', value: a })),
  reactions: [{ id: 'disciplined-survivor', name, on: 'save-failed', pool: KI, reroll: {} }],
});
const slowFall = manual('slow-fall', 'Slow Fall', 4, 'Reaction when you fall: the damage is reduced by five times your Monk level.', 'The app does not know when a creature falls. Take the reduced damage by hand.');

export const monk2024: ClassRules = {
  className: 'Monk',
  edition: '2024',
  features: [
    martialArts(DIE_2024, 'Unarmed Strikes and Monk weapons use your Martial Arts die and may use DEX. You can make an Unarmed Strike as a Bonus Action.'),
    unarmoredDefense,
    ask('monks-focus', "Monk's Focus", 2, 'Focus Points pay for Flurry of Blows, Patient Defense and Step of the Wind.', {
      pools: points('Focus Points'),
      buttons: [
        flurry([[2, 2], [10, 3]]),
        button('patient-defense', 'Patient Defense: Disengage', 'bonus', { effect: disengage }),
        button('patient-defense-focus', 'Patient Defense: Disengage and Dodge', 'bonus', {
          pool: KI, effect: { ...dodge, name: 'Disengage and Dodge' }, tempHp: [[10, '2d8'], [11, '2d10'], [17, '2d12']],
        }),
        button('step-of-the-wind', 'Step of the Wind: Dash', 'bonus', { note: 'Your Speed doubles for this turn' }),
        button('step-of-the-wind-focus', 'Step of the Wind: Dash and Disengage', 'bonus', { pool: KI, effect: disengage, note: 'Your Speed and jump distance double for this turn' }),
      ],
    }),
    unarmoredMovement,
    ask('uncanny-metabolism', 'Uncanny Metabolism', 2, 'On Initiative, once per Long Rest: regain all Focus Points, and HP equal to your Monk level plus a Martial Arts die.', {
      pools: [{ id: 'res-uncanny-metabolism', name: 'Uncanny Metabolism', max: 1, reset: 'long_rest' }],
      reactions: [{
        id: 'uncanny-metabolism', name: 'Uncanny Metabolism', on: 'initiative', pool: 'res-uncanny-metabolism', regain: { pool: KI, amount: 99 },
        heal: DIE_2024.map(([from, die]): [number, string] => [from, `${die}+{lv}`]),
      }],
    }),
    ask('deflect-attacks', 'Deflect Attacks', 3, 'Reaction when an attack hits you: reduce its damage by 1d10 + DEX + Monk level. If nothing is left, spend a Focus Point to redirect it.', {
      reactions: [{ id: 'deflect-attacks', name: 'Deflect Attacks', on: 'hit', usesReaction: true, types: [...BPS], reduce: '1d10+{dex}+{lv}' }],
      buttons: [button('redirect-attack', 'Redirect Attack', 'none', {
        pool: KI, target: 'one', rangeFt: 60, save: { ability: 'dex', dc: DC, dice: TWO_DICE.map(([from, dice]): [number, string] => [from, `${dice}+{dex}`]), type: 'bludgeoning' },
        note: 'Only when Deflect Attacks reduced the damage to 0. Within 5 ft for a melee attack',
      })],
    }),
    subclassChoice('Monk Subclass', 3),
    asi(),
    slowFall,
    extraAttack(),
    ask('stunning-strike', 'Stunning Strike', 5, 'Once per turn on a hit with an Unarmed Strike or Monk weapon, spend a Focus Point: CON save or Stunned. A success still slows the target and gives the next attack Advantage.', {
      hits: [{
        id: 'stunning-strike', name: 'Stunning Strike', armed: true, attack: ['monk'], oncePerTurn: true, pool: KI,
        save: {
          ability: 'con', dc: DC, condition: 'Stunned', untilMyTurn: 'start',
          passEffect: { name: 'Staggered', on: 'targets', untilMyTurn: 'start', once: 'attacked', mods: [{ target: 'attackers_adv', value: 1 }] },
        },
      }],
      reason: 'Halve the Speed of a creature that succeeds yourself.',
    }),
    ask('empowered-strikes', 'Empowered Strikes', 6, 'Your Unarmed Strikes may deal Force damage.', {
      hits: [{ id: 'empowered-strikes', name: 'Empowered Strikes (Force)', armed: true, attack: ['unarmed'], type: 'force' }],
    }),
    evasion(),
    manual('acrobatic-movement', 'Acrobatic Movement', 9, 'Move along walls and across liquids on your turn.', 'The app does not limit where a token moves.'),
    auto('heightened-focus', 'Heightened Focus', 10, 'Flurry of Blows makes three strikes, Patient Defense also gives Temp HP, and Step of the Wind may carry a willing creature.', {
      reason: 'Move the carried creature yourself.',
    }),
    auto('self-restoration', 'Self-Restoration', 10, 'At the end of your turn, one of Charmed, Frightened or Poisoned ends on you.', {
      turns: [{ at: 'end', endOneOf: ['Charmed', 'Frightened', 'Poisoned'] }],
    }),
    ask('deflect-energy', 'Deflect Energy', 13, 'Deflect Attacks works against every damage type.', {
      reactions: [{ id: 'deflect-attacks', name: 'Deflect Attacks', on: 'hit', usesReaction: true, reduce: '1d10+{dex}+{lv}' }],
    }),
    diamondSoul('disciplined-survivor', 'Disciplined Survivor', 'Proficient in every save. Spend a Focus Point to reroll a failed save.'),
    auto('perfect-focus', 'Perfect Focus', 15, 'On Initiative, you have at least 4 Focus Points.', { initiative: [{ pool: KI, upTo: 4 }] }),
    ask('superior-defense', 'Superior Defense', 18, 'Spend 3 Focus Points: resistance to all damage except Force for 1 minute.', {
      buttons: [button('superior-defense', 'Superior Defense', 'none', {
        pool: KI, poolCost: 3,
        effect: {
          name: 'Superior Defense', rounds: 10, endsWhen: 'incapacitated',
          mods: ALL_TYPES.filter((t) => t !== 'force').map((t): RuleModifier => ({ target: 'resist_add', value: t })),
        },
      })],
    }),
    epicBoon(),
    auto('body-and-mind', 'Body and Mind', 20, 'DEX and WIS increase by 4, up to 25.', {
      mods: [{ target: 'dex_add', value: 4, cap: 25 }, { target: 'wis_add', value: 4, cap: 25 }],
    }),
  ],
  subclasses: [{
    names: ['Warrior of the Open Hand', 'Way of the Open Hand', 'Open Hand'],
    features: [
      ask('open-hand-technique', 'Open Hand Technique', 3, 'A Flurry of Blows hit may stop Opportunity Attacks, push the target 15 ft (STR save) or knock it Prone (DEX save).', {
        hits: [
          { id: 'open-hand-addle', name: 'Open Hand: Addle', armed: true, attack: ['flurry'], group: { id: 'open-hand', max: 1 }, effect: { name: 'Addled', on: 'targets', rounds: 1, mods: [{ target: 'no_opportunity', value: 1 }] } },
          { id: 'open-hand-push', name: 'Open Hand: Push', armed: true, attack: ['flurry'], group: { id: 'open-hand', max: 1 }, save: { ability: 'str', dc: DC, pushFt: 15 } },
          { id: 'open-hand-topple', name: 'Open Hand: Topple', armed: true, attack: ['flurry'], group: { id: 'open-hand', max: 1 }, save: { ability: 'dex', dc: DC, condition: 'Prone' } },
        ],
      }),
      ask('wholeness-of-body', 'Wholeness of Body', 6, 'Bonus Action: regain HP equal to a Martial Arts die plus WIS. Uses equal to your WIS modifier per Long Rest.', {
        pools: [{ id: 'res-wholeness-of-body', name: 'Wholeness of Body', max: 'max(1,wis)', reset: 'long_rest' }],
        buttons: [button('wholeness-of-body', 'Wholeness of Body', 'bonus', { pool: 'res-wholeness-of-body', heal: [[6, '1d8+{wis}'], [11, '1d10+{wis}'], [17, '1d12+{wis}']] })],
      }),
      ask('fleet-step', 'Fleet Step', 11, 'After any other Bonus Action, also use Step of the Wind.', {
        buttons: [
          button('fleet-step', 'Fleet Step: Dash', 'none', { note: 'Right after a Bonus Action other than Step of the Wind' }),
          button('fleet-step-focus', 'Fleet Step: Dash and Disengage', 'none', { pool: KI, effect: disengage, note: 'Right after a Bonus Action other than Step of the Wind' }),
        ],
      }),
      ask('quivering-palm', 'Quivering Palm', 17, 'On an Unarmed Strike hit, spend 4 Focus Points to set up vibrations. End them as an action: 10d12 Force damage, CON save for half.', {
        hits: [{
          id: 'quivering-palm', name: 'Quivering Palm', armed: true, attack: ['unarmed'], pool: KI, poolCost: 4,
          effect: { name: 'Quivering Palm', on: 'targets', mods: [] },
        }],
        buttons: [button('end-quivering-palm', 'End Quivering Palm', 'action', {
          target: 'one', save: { ability: 'con', dc: DC, dice: '10d12', type: 'force', half: true }, note: 'Target the creature with the Quivering Palm effect',
        })],
      }),
    ],
  }],
};

export const monk2014: ClassRules = {
  className: 'Monk',
  edition: '2014',
  features: [
    martialArts(DIE_2014, 'Unarmed strikes and monk weapons use your Martial Arts die and may use DEX. After the Attack action you can make an unarmed strike as a Bonus Action.'),
    unarmoredDefense,
    ask('ki', 'Ki', 2, 'Ki points pay for Flurry of Blows, Patient Defense and Step of the Wind.', {
      pools: points('Ki Points'),
      buttons: [
        flurry(2),
        button('patient-defense', 'Patient Defense', 'bonus', { pool: KI, effect: dodge }),
        button('step-of-the-wind-focus', 'Step of the Wind: Disengage', 'bonus', { pool: KI, effect: disengage }),
        button('step-of-the-wind', 'Step of the Wind: Dash', 'bonus', { pool: KI, note: 'Your Speed and jump distance double for this turn' }),
      ],
    }),
    unarmoredMovement,
    ask('deflect-missiles', 'Deflect Missiles', 3, 'Reaction when a ranged weapon hits you: reduce the damage by 1d10 + DEX + monk level.', {
      reactions: [{ id: 'deflect-attacks', name: 'Deflect Missiles', on: 'hit', usesReaction: true, attack: ['ranged', 'weapon'], reduce: '1d10+{dex}+{lv}' }],
      reason: 'Throwing a caught missile back is a normal ranged attack: spend the ki point yourself.',
    }),
    subclassChoice('Monastic Tradition', 3),
    asi(),
    slowFall,
    extraAttack(),
    ask('stunning-strike', 'Stunning Strike', 5, 'On a hit with a melee weapon attack, spend 1 ki point: CON save or Stunned until the end of your next turn.', {
      hits: [
        { id: 'stunning-strike', name: 'Stunning Strike', armed: true, attack: ['melee', 'weapon-or-unarmed'], pool: KI, save: { ability: 'con', dc: DC, condition: 'Stunned', untilMyTurn: 'next-end' } },
      ],
    }),
    auto('ki-empowered-strikes', 'Ki-Empowered Strikes', 6, 'Your unarmed strikes count as magical.', { reason: 'The app does not reduce damage for nonmagical attacks, so nothing changes.' }),
    evasion(),
    ask('stillness-of-mind', 'Stillness of Mind', 7, 'Action: end Charmed or Frightened on yourself.', {
      buttons: [button('stillness-of-mind', 'Stillness of Mind', 'action', { endConditions: ['Charmed', 'Frightened'], endOne: true })],
    }),
    auto('purity-of-body', 'Purity of Body', 10, 'Immune to poison and disease.', {
      mods: [{ target: 'immune_add', value: 'poison' }, { target: 'condition_immune_add', value: 'Poisoned' }],
    }),
    manual('tongue-of-the-sun-and-moon', 'Tongue of the Sun and Moon', 13, 'You understand every spoken language, and are understood.', 'Used in conversation.'),
    diamondSoul('diamond-soul', 'Diamond Soul', 'Proficient in every save. Spend 1 ki point to reroll a failed save.'),
    manual('timeless-body', 'Timeless Body', 15, 'You do not suffer from old age and need no food or water.', 'Used in the story.'),
    ask('empty-body', 'Empty Body', 18, 'Action, 4 ki points: Invisible and resistant to all damage except Force for 1 minute. 8 ki points: cast Astral Projection.', {
      buttons: [
        button('empty-body', 'Empty Body', 'action', {
          pool: KI, poolCost: 4,
          effect: {
            name: 'Empty Body', rounds: 10,
            mods: [
              { target: 'advantage_on', value: 'attack' }, { target: 'attackers_dis', value: 1 },
              ...ALL_TYPES.filter((t) => t !== 'force').map((t): RuleModifier => ({ target: 'resist_add', value: t })),
            ],
          },
        }),
        button('empty-body-astral', 'Empty Body: Astral Projection', 'action', { pool: KI, poolCost: 8, note: 'You cast Astral Projection on yourself' }),
      ],
    }),
    auto('perfect-self', 'Perfect Self', 20, 'On Initiative with no ki points left, regain 4.', { initiative: [{ pool: KI, upTo: 4, onlyWhenEmpty: true }] }),
  ],
  subclasses: [{
    names: ['Way of the Open Hand', 'Warrior of the Open Hand', 'Open Hand'],
    features: [
      ask('open-hand-technique', 'Open Hand Technique', 3, 'A Flurry of Blows hit may knock the target Prone (DEX save), push it 15 ft (STR save) or stop its reactions.', {
        hits: [
          { id: 'open-hand-topple', name: 'Open Hand: Prone', armed: true, attack: ['flurry'], group: { id: 'open-hand', max: 1 }, save: { ability: 'dex', dc: DC, condition: 'Prone' } },
          { id: 'open-hand-push', name: 'Open Hand: Push', armed: true, attack: ['flurry'], group: { id: 'open-hand', max: 1 }, save: { ability: 'str', dc: DC, pushFt: 15 } },
          { id: 'open-hand-addle', name: 'Open Hand: No Reactions', armed: true, attack: ['flurry'], group: { id: 'open-hand', max: 1 }, effect: { name: 'No Reactions', on: 'targets', untilMyTurn: 'next-end', mods: [{ target: 'no_opportunity', value: 'all' }] } },
        ],
      }),
      ask('wholeness-of-body', 'Wholeness of Body', 6, 'Action, once per Long Rest: regain three times your monk level HP.', {
        pools: [{ id: 'res-wholeness-of-body', name: 'Wholeness of Body', max: 1, reset: 'long_rest' }],
        buttons: [button('wholeness-of-body', 'Wholeness of Body', 'action', { pool: 'res-wholeness-of-body', heal: '{lv*3}' })],
      }),
      manual('tranquility', 'Tranquility', 11, 'After a Long Rest you are under a Sanctuary effect.', 'A creature must choose to attack you first; the GM asks for its WIS save.'),
      ask('quivering-palm', 'Quivering Palm', 17, 'On an unarmed strike hit, spend 3 ki points to set up vibrations. End them as an action: CON save or drop to 0 HP, 10d10 necrotic on a success.', {
        hits: [{ id: 'quivering-palm', name: 'Quivering Palm', armed: true, attack: ['unarmed'], pool: KI, poolCost: 3, effect: { name: 'Quivering Palm', on: 'targets', mods: [] } }],
        buttons: [button('end-quivering-palm', 'End Quivering Palm', 'action', {
          target: 'one', save: { ability: 'con', dc: DC }, note: 'On a failure the target drops to 0 HP; on a success roll 10d10 necrotic damage',
        })],
        reason: 'The app rolls the save. Set the HP to 0 or apply the 10d10 yourself.',
      }),
    ],
  }],
};
