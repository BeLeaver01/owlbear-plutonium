import type { ClassRules, FeatureRule, HitRule, RuleModifier } from '../../engine/featureTypes';
import { asi, ask, auto, BPS, button, epicBoon, extraAttack, manual, RAGE, subclassChoice, weaponMastery } from './shared';

const RAGE_DAMAGE: [number, number][] = [[1, 2], [9, 3], [16, 4]];
const RAGE_USES: [number, number][] = [[1, 2], [3, 3], [6, 4], [12, 5], [17, 6]];

const rage = (edition: '2014' | '2024'): FeatureRule =>
  ask('rage', 'Rage', 1, 'Bonus Action: resistance to bludgeoning, piercing and slashing damage, extra damage with Strength attacks, and Advantage on Strength checks and saves.', {
    pools: [{
      id: 'res-rage', name: 'Rage', max: edition === '2014' ? [...RAGE_USES, [20, 999]] : RAGE_USES,
      reset: 'long_rest', shortRestGain: edition === '2024' ? 1 : undefined,
    }],
    buttons: [
      button('rage', 'Rage', 'bonus', {
        pool: 'res-rage',
        when: ['no-heavy-armor', 'no-effect:Rage'],
        effect: {
          name: 'Rage',
          rounds: edition === '2024' ? 100 : 10,
          endsWhen: edition === '2024' ? 'incapacitated' : 'unconscious',
          mods: [
            ...BPS.map((t): RuleModifier => ({ target: 'resist_add', value: t })),
            { target: 'advantage_on', value: 'check_str' },
            { target: 'advantage_on', value: 'save_str' },
            { target: 'damage_bonus', value: RAGE_DAMAGE, only: edition === '2024' ? ['str'] : ['str', 'melee', 'weapon'] },
          ],
        },
        note: edition === '2024'
          ? 'Lasts until the end of your next turn unless you attack, force a save or use a Bonus Action to keep it going, up to 10 minutes'
          : 'Lasts 1 minute, and ends early if you neither attack nor take damage for a turn',
      }),
      button('end-rage', 'End Rage', 'none', { when: [RAGE], endEffect: 'Rage' }),
    ],
  });

const recklessAttack = (edition: '2014' | '2024'): FeatureRule =>
  ask('reckless-attack', 'Reckless Attack', 2, 'Advantage on Strength attacks this turn, but attacks against you have Advantage until your next turn.', {
    buttons: [button('reckless-attack', 'Reckless Attack', 'none', {
      when: ['no-effect:Reckless Attack'],
      effect: {
        name: 'Reckless Attack', untilMyTurn: 'start',
        mods: [
          { target: 'advantage_on', value: 'attack', only: edition === '2024' ? ['str'] : ['str', 'melee', 'weapon', 'own-turn'] },
          { target: 'attackers_adv', value: 1 },
        ],
      },
    })],
  });

const unarmoredDefense = auto('unarmored-defense', 'Unarmored Defense', 1, 'Without armor your AC is 10 + DEX + CON. A shield still counts.', {
  mods: [{ target: 'ac_set', value: '10+dex+con', when: ['no-armor'] }],
});
const fastMovement = auto('fast-movement', 'Fast Movement', 5, '+10 ft Speed without Heavy armor.', {
  mods: [{ target: 'speed', value: 10, when: ['no-heavy-armor'] }],
});
const feralInstinct = (text: string, reason?: string) => auto('feral-instinct', 'Feral Instinct', 7, text, {
  mods: [{ target: 'advantage_on', value: 'initiative' }], reason,
});
const relentlessRage = (hp: string) => ask('relentless-rage', 'Relentless Rage', 11, 'Dropping to 0 HP while raging: a CON save keeps you up. The DC starts at 10 and rises by 5 each time until you rest.', {
  pools: [{ id: 'res-relentless-rage', name: 'Relentless Rage', max: 6, reset: 'short_rest' }],
  reactions: [{ id: 'relentless-rage', name: 'Relentless Rage', on: 'dropped', when: [RAGE], stayUp: { hp, pool: 'res-relentless-rage' } }],
});
const primalChampion = (cap: number) => auto('primal-champion', 'Primal Champion', 20, `STR and CON increase by 4, up to ${cap}.`, {
  mods: [{ target: 'str_add', value: 4, cap }, { target: 'con_add', value: 4, cap }],
});

const SKILLS = ['animal handling', 'athletics', 'intimidation', 'nature', 'perception', 'survival'];

const brutal = (id: string, name: string, parts: Partial<HitRule>): HitRule => ({
  id, name, armed: true, attack: ['str'], when: ['effect:Reckless Attack', 'own-turn'], oncePerTurn: true, dropsAdvantage: true,
  group: { id: 'brutal-strike', max: [[9, 1], [17, 2]], dice: [[9, '1d10'], [17, '2d10']] }, ...parts,
});

const berserkerMind = auto('mindless-rage', 'Mindless Rage', 6, 'You cannot be Charmed or Frightened while raging.', {
  mods: [
    { target: 'condition_immune_add', value: 'Charmed', when: [RAGE] },
    { target: 'condition_immune_add', value: 'Frightened', when: [RAGE] },
  ],
});
const retaliation = (level: number) => ask('retaliation', 'Retaliation', level, 'Reaction when a creature within 5 ft damages you: make a melee attack against it.', {
  reactions: [{ id: 'retaliation', name: 'Retaliation', on: 'damaged', usesReaction: true, rangeFt: 5, strikeBack: true }],
});

export const barbarian2024: ClassRules = {
  className: 'Barbarian',
  edition: '2024',
  features: [
    rage('2024'),
    unarmoredDefense,
    weaponMastery('two (three at level 4, four at level 10)'),
    auto('danger-sense', 'Danger Sense', 2, 'Advantage on DEX saves unless you are Incapacitated.', {
      mods: [{ target: 'advantage_on', value: 'save_dex', when: ['can-act'] }],
    }),
    recklessAttack('2024'),
    subclassChoice('Barbarian Subclass', 3),
    auto('primal-knowledge', 'Primal Knowledge', 3, 'One more skill. While raging, Acrobatics, Intimidation, Perception, Stealth and Survival checks may use Strength.', {
      choice: { label: 'Skill', count: 1, from: 'skills', list: SKILLS },
      mods: [
        { target: 'skill_prof', value: '$choice' },
        ...['acrobatics', 'intimidation', 'perception', 'stealth', 'survival'].map((s): RuleModifier => ({ target: 'skill_with_str', value: s, when: [RAGE] })),
      ],
    }),
    asi(),
    extraAttack(),
    fastMovement,
    feralInstinct('Advantage on Initiative.'),
    manual('instinctive-pounce', 'Instinctive Pounce', 7, 'Move up to half your Speed as part of entering Rage.', 'You move your own token; the app does not limit movement.'),
    ask('brutal-strike', 'Brutal Strike', 9, 'After Reckless Attack, give up Advantage on one Strength attack for extra damage and an effect.', {
      hits: [
        brutal('forceful-blow', 'Forceful Blow', { pushFt: 15 }),
        brutal('hamstring-blow', 'Hamstring Blow', { effect: { name: 'Hamstring Blow', on: 'targets', untilMyTurn: 'start', mods: [{ target: 'speed', value: -15 }] } }),
      ],
    }),
    relentlessRage('lv*2'),
    ask('improved-brutal-strike', 'Improved Brutal Strike', 13, 'Two more Brutal Strike effects. From level 17 the extra damage is 2d10 and you may use two effects.', {
      hits: [
        brutal('staggering-blow', 'Staggering Blow', {
          effect: { name: 'Staggering Blow', on: 'targets', untilMyTurn: 'start', once: 'save', mods: [{ target: 'disadvantage_on', value: 'save_all' }, { target: 'no_opportunity', value: 1 }] },
        }),
        brutal('sundering-blow', 'Sundering Blow', {
          effect: { name: 'Sundering Blow', on: 'targets', untilMyTurn: 'start', once: 'attacked', mods: [{ target: 'attackers_adv', value: '+5' }] },
        }),
      ],
    }),
    ask('persistent-rage', 'Persistent Rage', 15, 'On Initiative, once per Long Rest, regain every use of Rage. Rage lasts 10 minutes without upkeep.', {
      pools: [{ id: 'res-persistent-rage', name: 'Persistent Rage', max: 1, reset: 'long_rest' }],
      reactions: [{ id: 'persistent-rage', name: 'Persistent Rage', on: 'initiative', pool: 'res-persistent-rage', regain: { pool: 'res-rage', amount: 99 } }],
    }),
    auto('improved-brutal-strike-2', 'Improved Brutal Strike (level 17)', 17, 'Brutal Strike deals 2d10 and may use two effects.'),
    auto('indomitable-might', 'Indomitable Might', 18, 'Strength checks and saves count at least your Strength score.', {
      mods: [{ target: 'str_total_floor', value: 'save' }],
    }),
    epicBoon(),
    primalChampion(25),
  ],
  subclasses: [{
    names: ['Path of the Berserker', 'Berserker'],
    features: [
      auto('frenzy', 'Frenzy', 3, 'While raging, the first Strength hit after Reckless Attack on your turn deals extra d6s equal to your Rage damage.', {
        hits: [{
          id: 'frenzy', name: 'Frenzy', attack: ['str'], when: [RAGE, 'effect:Reckless Attack', 'own-turn'], oncePerTurn: true,
          dice: [[3, '2d6'], [9, '3d6'], [16, '4d6']],
        }],
      }),
      berserkerMind,
      retaliation(10),
      ask('intimidating-presence', 'Intimidating Presence', 14, 'Bonus Action: enemies within 30 ft make a WIS save or are Frightened for 1 minute. Spend a use of Rage to use it again.', {
        pools: [{ id: 'res-intimidating-presence', name: 'Intimidating Presence', max: 1, reset: 'long_rest' }],
        buttons: [
          button('intimidating-presence', 'Intimidating Presence', 'bonus', {
            pool: 'res-intimidating-presence', aoe: { shape: 'sphere', sizeFt: 30 }, fromSelf: true, sparesAllies: true,
            save: { ability: 'wis', dc: '8+str+pb', condition: 'Frightened', rounds: 10, repeat: true },
          }),
          button('intimidating-presence-again', 'Restore Intimidating Presence', 'none', {
            pool: 'res-rage', regain: { pool: 'res-intimidating-presence', amount: 1 },
          }),
        ],
      }),
    ],
  }],
};

export const barbarian2014: ClassRules = {
  className: 'Barbarian',
  edition: '2014',
  features: [
    rage('2014'),
    unarmoredDefense,
    auto('danger-sense', 'Danger Sense', 2, 'Advantage on DEX saves against effects you can see.', {
      mods: [{ target: 'advantage_on', value: 'save_dex', when: ['can-act'] }],
      reason: 'If you are Blinded or Deafened, or cannot see the effect, the GM rolls without Advantage.',
    }),
    recklessAttack('2014'),
    subclassChoice('Primal Path', 3),
    asi(),
    extraAttack(),
    fastMovement,
    feralInstinct('Advantage on Initiative. You may act while surprised if you enter your rage first.', 'Surprise is decided by the GM.'),
    auto('brutal-critical', 'Brutal Critical', 9, 'Extra weapon damage dice on a critical hit with a melee attack: one, two at level 13, three at level 17.', {
      mods: [{ target: 'crit_dice', value: [[9, 1], [13, 2], [17, 3]], only: ['weapon', 'melee'] }],
    }),
    relentlessRage('1'),
    auto('persistent-rage', 'Persistent Rage', 15, 'Rage ends early only when you fall unconscious or end it.'),
    auto('indomitable-might', 'Indomitable Might', 18, 'Strength checks count at least your Strength score.', { mods: [{ target: 'str_total_floor', value: 'check' }] }),
    primalChampion(24),
  ],
  subclasses: [{
    names: ['Path of the Berserker', 'Berserker'],
    features: [
      ask('frenzy', 'Frenzy', 3, 'While raging, one melee weapon attack as a Bonus Action on each of your turns. One level of Exhaustion when the rage ends.', {
        buttons: [button('frenzy', 'Frenzy', 'none', {
          when: [RAGE, 'no-effect:Frenzy'],
          effect: { name: 'Frenzy', rounds: 10, endsWhen: 'unconscious', mods: [{ target: 'bonus_attack', value: 'melee' }] },
        })],
        reason: 'Add the level of Exhaustion yourself when the rage ends.',
      }),
      berserkerMind,
      ask('intimidating-presence', 'Intimidating Presence', 10, 'Action: one creature within 30 ft makes a WIS save or is Frightened until the end of your next turn.', {
        buttons: [button('intimidating-presence', 'Intimidating Presence', 'action', {
          target: 'one', rangeFt: 30, save: { ability: 'wis', dc: '8+pb+cha', condition: 'Frightened', untilMyTurn: 'next-end' },
          note: 'Use your action on later turns to extend it. A creature that succeeds is immune for 24 hours',
        })],
      }),
      retaliation(14),
    ],
  }],
};
