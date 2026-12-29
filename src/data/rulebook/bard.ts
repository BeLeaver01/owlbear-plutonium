import type { ClassRules, FeatureRule, ReactionRule } from '../../engine/featureTypes';
import { asi, ask, auto, button, epicBoon, expertise, manual, spellcasting, subclassChoice } from './shared';

const POOL = 'res-bardic-insp';
const DIE: [number, string][] = [[1, 'd6'], [5, 'd8'], [10, 'd10'], [15, 'd12']];
const ONE_DIE = DIE.map(([level, die]): [number, string] => [level, `1${die}`]);

const inspiration = (edition: '2014' | '2024') =>
  ask('bardic-inspiration', 'Bardic Inspiration', 1,
    `Bonus Action: a creature within 60 ft gets a die (d6, growing to d12) to add to a failed d20 roll within ${edition === '2024' ? '1 hour' : '10 minutes'}. Uses equal to your CHA modifier.`, {
    pools: [{ id: POOL, name: 'Bardic Inspiration', max: 'max(1,cha)', reset: 'long_rest', shortRestGain: [[1, 0], [5, 99]] }],
    buttons: [button('bardic-inspiration', 'Bardic Inspiration', 'bonus', {
      pool: POOL, target: 'one', rangeFt: 60,
      effect: { name: 'Bardic Inspiration', on: 'targets', rounds: edition === '2024' ? 600 : 100, mods: [{ target: 'inspiration_die', value: DIE }] },
    })],
  });

const jack = (edition: '2014' | '2024') =>
  auto('jack-of-all-trades', 'Jack of All Trades', 2,
    edition === '2024' ? 'Half your Proficiency Bonus on skill checks without proficiency.' : 'Half your proficiency bonus on ability checks that do not use it already, initiative included.', {
    mods: [{ target: 'unskilled_bonus', value: 'floor(pb/2)', ...(edition === '2024' ? { only: ['skill'] } : {}) }],
  });

const secrets = (id: string, name: string, level: number, text: string) =>
  manual(id, name, level, text, 'Add the spells you choose on the Spells tab.');

const loreSkills = auto('bonus-proficiencies', 'Bonus Proficiencies', 3, 'Proficiency in three skills of your choice.', {
  choice: { label: 'Skills', count: 3, from: 'skills' },
  mods: [{ target: 'skill_prof', value: '$choice' }],
});

const cutting = { on: 'enemy-hits-ally', usesReaction: true, pool: POOL, rangeFt: 60, subtractDie: ONE_DIE } satisfies Partial<ReactionRule>;
const cuttingWords: FeatureRule = ask('cutting-words', 'Cutting Words', 3, 'Reaction and one Bardic Inspiration: take the die off the attack roll or damage of an enemy within 60 ft.', {
  reason: 'It also works on ability checks. Lower those by hand.',
  reactions: [
    { ...cutting, id: 'cutting-words-attack', name: 'Cutting Words (attack roll)', subtractFrom: 'attack' },
    { ...cutting, id: 'cutting-words-damage', name: 'Cutting Words (damage)', subtractFrom: 'damage' },
  ],
});

export const bard2024: ClassRules = {
  className: 'Bard',
  edition: '2024',
  features: [
    inspiration('2024'),
    spellcasting(),
    expertise(2, [[2, 2], [9, 4]]),
    jack('2024'),
    subclassChoice('Bard Subclass', 3),
    asi(),
    ask('font-of-inspiration', 'Font of Inspiration', 5, 'Bardic Inspiration also comes back on a Short Rest, and a spell slot gives one use back.', {
      buttons: [button('font-of-inspiration', 'Spell slot → Bardic Inspiration', 'none', { anySlot: true, regain: { pool: POOL, amount: 1 } })],
    }),
    ask('countercharm', 'Countercharm', 7, 'Reaction: when you or a creature within 30 ft fails a save against Charmed or Frightened, it rolls again with Advantage.', {
      reactions: [{
        id: 'countercharm', name: 'Countercharm', on: 'ally-save-failed', usesReaction: true, rangeFt: 30,
        againstConditions: ['Charmed', 'Frightened'], reroll: { advantage: true },
      }],
    }),
    secrets('magical-secrets', 'Magical Secrets', 10, 'New prepared spells may also come from the Cleric, Druid and Wizard lists.'),
    auto('superior-inspiration', 'Superior Inspiration', 18, 'When you roll Initiative you have at least two uses of Bardic Inspiration.', {
      initiative: [{ pool: POOL, upTo: 2 }],
    }),
    epicBoon(),
    auto('words-of-creation', 'Words of Creation', 20, 'Power Word Heal and Power Word Kill are always prepared, and may target a second creature within 10 ft of the first.', {
      reason: 'For the second creature, cast the spell once more with the GM override.',
      prepared: { 20: ['Power Word Heal', 'Power Word Kill'] },
    }),
  ],
  subclasses: [{
    names: ['College of Lore', 'Lore'],
    features: [
      loreSkills,
      cuttingWords,
      secrets('magical-discoveries', 'Magical Discoveries', 6, 'Two extra prepared spells from the Cleric, Druid or Wizard lists.'),
      ask('peerless-skill', 'Peerless Skill', 14, 'When you fail an ability check or attack roll, add a Bardic Inspiration die. The use is spent only if that makes it a success.', {
        reactions: (['check-failed', 'attack-missed'] as const).map((on): ReactionRule => ({
          id: `peerless-skill-${on}`, name: 'Peerless Skill', on, pool: POOL, addDie: ONE_DIE, freeOnFailure: true,
        })),
      }),
    ],
  }],
};

export const bard2014: ClassRules = {
  className: 'Bard',
  edition: '2014',
  features: [
    inspiration('2014'),
    spellcasting(),
    jack('2014'),
    ask('song-of-rest', 'Song of Rest', 2, 'Creatures that spend Hit Dice during a short rest with you regain an extra die of HP: d6, growing to d12.', {
      buttons: [button('song-of-rest', 'Song of Rest', 'none', {
        target: 'many', heal: [[2, '1d6'], [9, '1d8'], [13, '1d10'], [17, '1d12']], note: 'During a short rest, for creatures that spend Hit Dice',
      })],
    }),
    subclassChoice('Bard College', 3),
    expertise(3, [[3, 2], [10, 4]]),
    asi(),
    auto('font-of-inspiration', 'Font of Inspiration', 5, 'Bardic Inspiration also comes back on a short rest.'),
    ask('countercharm', 'Countercharm', 6, 'Action: until the end of your next turn, you and allies within 30 ft have Advantage on saves against being frightened or charmed.', {
      buttons: [button('countercharm', 'Countercharm', 'action', { effect: { name: 'Countercharm', untilMyTurn: 'next-end', endsWhen: 'incapacitated', mods: [] } })],
      auras: [{
        id: 'countercharm', name: 'Countercharm', radiusFt: 30, affects: 'allies', when: ['effect:Countercharm'],
        mods: [{ target: 'advantage_on', value: 'save_charmed' }, { target: 'advantage_on', value: 'save_frightened' }],
      }],
    }),
    secrets('magical-secrets', 'Magical Secrets', 10, 'Two spells from any class, and two more at levels 14 and 18.'),
    auto('superior-inspiration', 'Superior Inspiration', 20, 'When you roll initiative with no Bardic Inspiration left, you regain one use.', {
      initiative: [{ pool: POOL, upTo: 1, onlyWhenEmpty: true }],
    }),
  ],
  subclasses: [{
    names: ['College of Lore', 'Lore'],
    features: [
      loreSkills,
      cuttingWords,
      secrets('additional-magical-secrets', 'Additional Magical Secrets', 6, 'Two spells of your choice from any class.'),
      ask('peerless-skill', 'Peerless Skill', 14, 'When you make an ability check, add a Bardic Inspiration die.', {
        reactions: [{ id: 'peerless-skill', name: 'Peerless Skill', on: 'check-failed', pool: POOL, addDie: ONE_DIE }],
      }),
    ],
  }],
};
