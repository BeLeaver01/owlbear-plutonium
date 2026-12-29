import type { ClassRules, FeatureRule, ReactionRule } from '../../engine/featureTypes';
import { asi, ask, auto, button, epicBoon, extraAttack, fightingStyle, manual, subclassChoice, weaponMastery } from './shared';

const secondWind = (edition: '2014' | '2024'): FeatureRule =>
  ask('second-wind', 'Second Wind', 1, 'Bonus Action: regain 1d10 + your Fighter level HP.', {
    pools: [{
      id: 'res-second-wind', name: 'Second Wind',
      ...(edition === '2024' ? { max: [[1, 2], [4, 3], [10, 4]], reset: 'long_rest', shortRestGain: 1 } : { max: 1, reset: 'short_rest' }),
    }],
    buttons: [button('second-wind', 'Second Wind', 'bonus', { pool: 'res-second-wind', heal: '1d10+{lv}' })],
  });

const actionSurge = (text: string): FeatureRule =>
  ask('action-surge', 'Action Surge', 2, text, {
    pools: [{ id: 'res-action-surge', name: 'Action Surge', max: [[2, 1], [17, 2]], reset: 'short_rest' }],
    buttons: [button('action-surge', 'Action Surge', 'none', { pool: 'res-action-surge', extraAction: true, oncePerTurn: true })],
  });

const indomitable = (bonus: string | undefined, text: string): FeatureRule =>
  ask('indomitable', 'Indomitable', 9, text, {
    pools: [{ id: 'res-indomitable', name: 'Indomitable', max: [[9, 1], [13, 2], [17, 3]], reset: 'long_rest' }],
    reactions: [{ id: 'indomitable', name: 'Indomitable', on: 'save-failed', pool: 'res-indomitable', reroll: { bonus: bonus ?? 0 } }],
  });

const criticals = [
  auto('improved-critical', 'Improved Critical', 3, 'Weapon and unarmed attacks are critical hits on 19–20.', {
    mods: [{ target: 'crit_threshold', value: 19, only: ['weapon-or-unarmed'] }],
  }),
  auto('superior-critical', 'Superior Critical', 15, 'Weapon and unarmed attacks are critical hits on 18–20.', {
    mods: [{ target: 'crit_threshold', value: 18, only: ['weapon-or-unarmed'] }], replaces: ['improved-critical'],
  }),
];
const rally = { turns: [{ at: 'start' as const, when: ['bloodied' as const, 'above-0' as const], heal: '5+con' }] };

const inspiration = (on: ReactionRule['on']): ReactionRule => ({
  id: `heroic-inspiration-${on}`, name: 'Heroic Inspiration', on, pool: 'res-heroic-inspiration', reroll: {},
});

export const fighter2024: ClassRules = {
  className: 'Fighter',
  edition: '2024',
  features: [
    fightingStyle('2024', 1),
    secondWind('2024'),
    weaponMastery('three (four at level 4, five at 10, six at 16)'),
    actionSurge('One more action this turn, except the Magic action. Twice per rest from level 17.'),
    ask('tactical-mind', 'Tactical Mind', 2, 'When you fail an ability check, spend a use of Second Wind to add 1d10. The use is kept if you still fail.', {
      reactions: [{ id: 'tactical-mind', name: 'Tactical Mind', on: 'check-failed', pool: 'res-second-wind', addDie: '1d10', freeOnFailure: true }],
    }),
    subclassChoice('Fighter Subclass', 3),
    asi(),
    extraAttack('Attack twice with the Attack action, three times from level 11 and four times at level 20.', [[5, 2], [11, 3], [20, 4]]),
    manual('tactical-shift', 'Tactical Shift', 5, 'When you use Second Wind, move up to half your Speed without provoking Opportunity Attacks.', 'You move your own token. Decline the Opportunity Attack question.'),
    indomitable('lv', 'Reroll a failed save and add your Fighter level. Once per Long Rest, twice from level 13, three times from 17.'),
    ask('tactical-master', 'Tactical Master', 9, 'Replace the mastery property of your weapon with Push, Sap or Slow for an attack.', {
      hits: (['push', 'sap', 'slow'] as const).map((m) => ({
        id: `tactical-master-${m}`, name: `Tactical Master: ${m[0].toUpperCase()}${m.slice(1)}`, armed: true, attack: ['weapon', 'mastered'], mastery: m,
      })),
    }),
    auto('two-extra-attacks', 'Two Extra Attacks', 11, 'Three attacks with the Attack action.'),
    auto('studied-attacks', 'Studied Attacks', 13, 'After you miss a creature, your next attack against it before the end of your next turn has Advantage.', {
      hits: [{
        id: 'studied-attacks', name: 'Studied Attacks', onMiss: true,
        effect: { name: 'Studied Attacks', untilMyTurn: 'next-end', once: 'attack', againstTarget: true, mods: [{ target: 'advantage_on', value: 'attack' }] },
      }],
    }),
    epicBoon(),
    auto('three-extra-attacks', 'Three Extra Attacks', 20, 'Four attacks with the Attack action.'),
  ],
  subclasses: [{
    names: ['Champion'],
    features: [
      ...criticals,
      auto('remarkable-athlete', 'Remarkable Athlete', 3, 'Advantage on Initiative and Athletics checks. After a critical hit you may move half your Speed safely.', {
        mods: [{ target: 'advantage_on', value: 'initiative' }, { target: 'advantage_on', value: 'skill_athletics' }],
        reason: 'You move your own token after a critical hit.',
      }),
      fightingStyle('2024', 7, { id: 'additional-fighting-style', name: 'Additional Fighting Style' }),
      ask('heroic-warrior', 'Heroic Warrior', 10, 'You gain Heroic Inspiration at the start of your turn when you have none. Spend it to reroll a d20.', {
        pools: [{ id: 'res-heroic-inspiration', name: 'Heroic Inspiration', max: 1, reset: 'long_rest' }],
        turns: [{ at: 'start', regain: { pool: 'res-heroic-inspiration', amount: 1 } }],
        reactions: [inspiration('save-failed'), inspiration('check-failed'), inspiration('attack-missed')],
      }),
      auto('survivor', 'Survivor', 18, 'Advantage on Death Saves, and 18–20 counts as 20. When Bloodied, regain 5 + CON HP at the start of your turn.', {
        mods: [{ target: 'advantage_on', value: 'death_save' }, { target: 'death_save_crit', value: 18 }],
        ...rally,
      }),
    ],
  }],
};

export const fighter2014: ClassRules = {
  className: 'Fighter',
  edition: '2014',
  features: [
    fightingStyle('2014', 1),
    secondWind('2014'),
    actionSurge('One more action this turn. Twice per rest from level 17.'),
    subclassChoice('Martial Archetype', 3),
    asi(),
    extraAttack('Attack twice with the Attack action, three times from level 11 and four times at level 20.', [[5, 2], [11, 3], [20, 4]]),
    indomitable(undefined, 'Reroll a failed save. Once per Long Rest, twice from level 13, three times from 17.'),
  ],
  subclasses: [{
    names: ['Champion'],
    features: [
      ...criticals,
      auto('remarkable-athlete', 'Remarkable Athlete', 7, 'Add half your Proficiency Bonus (rounded up) to STR, DEX and CON checks that do not already use it.', {
        mods: ['str', 'dex', 'con'].map((a) => ({ target: 'unskilled_bonus' as const, value: 'ceil(pb/2)', only: [a] })),
      }),
      fightingStyle('2014', 10, { id: 'additional-fighting-style', name: 'Additional Fighting Style' }),
      auto('survivor', 'Survivor', 18, 'At half HP or less, regain 5 + CON HP at the start of your turn.', rally),
    ],
  }],
};
