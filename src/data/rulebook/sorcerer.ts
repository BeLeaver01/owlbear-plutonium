import type { DamageType } from '../../types/dnd';
import type { ClassRules, FeatureRule, RuleButton, RuleOption, SpellRule } from '../../engine/featureTypes';
import { asi, ask, auto, button, epicBoon, spellcasting, subclassChoice } from './shared';

const POINTS = 'res-sorcery-points';
const DC = '8+cha+pb';
const INNATE = 'effect:Innate Sorcery' as const;
const SLOT_COST = [2, 3, 5, 6, 7];

/** Slots into points, and points into slots of up to level 5. */
const fontOfMagic = (edition: '2014' | '2024'): FeatureRule =>
  ask('font-of-magic', 'Font of Magic', 2, 'One Sorcery Point for each Sorcerer level. A spell slot becomes points equal to its level, and a Bonus Action turns points into a slot of up to level 5 that lasts until a long rest.', {
    pools: [{ id: POINTS, name: 'Sorcery Points', max: 'lv', reset: 'long_rest', ...(edition === '2014' ? { shortRestGain: [[1, 0], [20, 4]] } : {}) }],
    buttons: [
      ...[1, 2, 3, 4, 5, 6, 7, 8, 9].map((n) => button(`slot-to-points-${n}`, `Level ${n} slot → ${n} Sorcery Point${n > 1 ? 's' : ''}`, edition === '2024' ? 'none' : 'bonus', {
        slotLevel: n, regain: { pool: POINTS, amount: n }, when: [`slot:${n}`],
      })),
      ...SLOT_COST.map((cost, i): RuleButton => button(`points-to-slot-${i + 1}`, `${cost} Sorcery Points → Level ${i + 1} slot`, 'bonus', {
        pool: POINTS, poolCost: cost, regainSlot: i + 1, overMax: true,
        when: [`pool:${POINTS}:${cost}`, ...(edition === '2024' ? [`level:Sorcerer:${[2, 3, 5, 7, 9][i]}` as const] : [])],
      })),
    ],
  });

const TRANSMUTE: DamageType[] = ['acid', 'cold', 'fire', 'lightning', 'poison', 'thunder'];

function metamagic(edition: '2014' | '2024', level: number, count: [number, number][]): FeatureRule {
  // Two options on one spell only with Sorcery Incarnate. Empowered and Seeking do not count.
  const group = { id: 'metamagic', max: 1, ...(edition === '2024' ? { more: { when: [INNATE, 'level:Sorcerer:7' as const], max: 2 } } : {}) };
  const option = (id: string, name: string, cost: number | string, text: string, rule: Partial<SpellRule>, reason?: string): RuleOption => ({
    id, name, text, reason, spells: [{ id, name, armed: true, pool: POINTS, poolCost: cost, group, ...rule }],
  });
  const options = [
    option('careful-spell', 'Careful Spell', 1, 'Up to your CHA modifier in creatures succeed on their save against the spell.', {
      on: { save: true }, spareAllies: 'max(1,cha)', ...(edition === '2014' ? { spareSaveOnly: true } : {}),
    }),
    option('distant-spell', 'Distant Spell', 1, 'Double the range of the spell, or 30 ft for a range of touch.', { doubleRange: true }),
    option('empowered-spell', 'Empowered Spell', 1, 'Reroll up to your CHA modifier in low damage dice.', { on: { damage: true }, rerollLowDice: 'max(1,cha)', group: undefined }),
    option('extended-spell', 'Extended Spell', 1, 'Double the duration of the spell.', { doubleDuration: true },
      edition === '2024' ? 'You also have Advantage on saves to keep Concentration on it. Choose Advantage for those saves yourself.' : undefined),
    option('heightened-spell', 'Heightened Spell', edition === '2024' ? 2 : 3, 'One target has Disadvantage on its save against the spell.', { on: { save: true }, saveDisadvantage: true },
      'With several targets, set the others back to a normal roll.'),
    option('quickened-spell', 'Quickened Spell', 2, 'Cast the spell as a Bonus Action.', { castAsBonus: true }),
    option('subtle-spell', 'Subtle Spell', 1, 'No Verbal or Somatic components, so it cannot be countered.', { noCounterspell: true }),
    option('twinned-spell', 'Twinned Spell', edition === '2024' ? 1 : 'max(1,slot)', edition === '2024'
      ? 'One more target for a spell that could have more targets with a higher slot.'
      : 'A second target for a spell that targets only one creature. It costs the level of the spell in points.', { extraTargets: 1 },
      'Mark both targets before casting. You decide whether the spell qualifies.'),
  ];
  if (edition === '2024') {
    options.push(
      {
        id: 'seeking-spell', name: 'Seeking Spell', text: 'Reroll a missed spell attack for 1 Sorcery Point.',
        reactions: [{ id: 'seeking-spell', name: 'Seeking Spell', on: 'attack-missed', pool: POINTS, attack: ['spell'], reroll: {} }],
      },
      {
        id: 'transmuted-spell', name: 'Transmuted Spell', text: 'Change acid, cold, fire, lightning, poison or thunder damage into another of these types.',
        spells: TRANSMUTE.map((type): SpellRule => ({
          id: `transmuted-${type}`, name: `Transmuted Spell: ${type}`, armed: true, pool: POINTS, group, on: { types: TRANSMUTE }, changeType: type,
        })),
      }
    );
  }
  return ask('metamagic', 'Metamagic', level, 'Ways to change a spell for Sorcery Points. Turn the switch on before you cast.', { choice: { label: 'Metamagic', count, options } });
}

const resilience = (level: number, ac: string) =>
  auto('draconic-resilience', 'Draconic Resilience', level, `One more HP for each Sorcerer level. Without armor your AC is ${ac.replace('dex', 'DEX').replace('cha', 'CHA').replace(/\+/g, ' + ')}.`, {
    hpPerLevel: 1, mods: [{ target: 'ac_set', value: ac, when: ['no-armor'] }],
  });
const affinityDamage: SpellRule = { id: 'elemental-affinity', name: 'Elemental Affinity', on: { damage: true, type: '$choice' }, damageBonus: 'max(0,cha)' };
const DRAGON_TYPES = ['acid', 'cold', 'fire', 'lightning', 'poison'];

export const sorcerer2024: ClassRules = {
  className: 'Sorcerer',
  edition: '2024',
  features: [
    spellcasting(),
    ask('innate-sorcery', 'Innate Sorcery', 1, 'Bonus Action: for 1 minute your Sorcerer spells have +1 save DC and Advantage on attack rolls. Two uses each Long Rest.', {
      pools: [{ id: 'res-innate-sorcery', name: 'Innate Sorcery', max: 2, reset: 'long_rest' }],
      buttons: [button('innate-sorcery', 'Innate Sorcery', 'bonus', {
        pool: 'res-innate-sorcery', effect: { name: 'Innate Sorcery', rounds: 10, mods: [{ target: 'spell_dc_bonus', value: 1 }, { target: 'advantage_on', value: 'attack', only: ['spell'] }] },
      })],
    }),
    fontOfMagic('2024'),
    metamagic('2024', 2, [[2, 2], [10, 4], [17, 6]]),
    subclassChoice('Sorcerer Subclass', 3),
    asi(),
    ask('sorcerous-restoration', 'Sorcerous Restoration', 5, 'After a Short Rest, regain Sorcery Points up to half your Sorcerer level. Once each Long Rest.', {
      pools: [{ id: 'res-sorcerous-restoration', name: 'Sorcerous Restoration', max: 1, reset: 'long_rest' }],
      buttons: [button('sorcerous-restoration', 'Sorcerous Restoration', 'none', { pool: 'res-sorcerous-restoration', regain: { pool: POINTS, amount: 'floor(lv/2)' }, note: 'After a Short Rest' })],
    }),
    ask('sorcery-incarnate', 'Sorcery Incarnate', 7, 'With no Innate Sorcery left, 2 Sorcery Points activate it. While it is active, a spell can have two Metamagic options.', {
      buttons: [button('sorcery-incarnate', 'Innate Sorcery (2 Sorcery Points)', 'bonus', {
        pool: POINTS, poolCost: 2, when: ['empty:res-innate-sorcery'],
        effect: { name: 'Innate Sorcery', rounds: 10, mods: [{ target: 'spell_dc_bonus', value: 1 }, { target: 'advantage_on', value: 'attack', only: ['spell'] }] },
      })],
    }),
    epicBoon(),
    auto('arcane-apotheosis', 'Arcane Apotheosis', 20, 'While Innate Sorcery is active, one Metamagic option on each of your turns costs no Sorcery Points.', {
      spells: [{ id: 'arcane-apotheosis', name: 'Arcane Apotheosis', waives: POINTS, when: [INNATE] }],
    }),
  ],
  subclasses: [{
    names: ['Draconic Sorcery', 'Draconic Bloodline', 'Draconic'],
    features: [
      resilience(3, '10+dex+cha'),
      auto('draconic-spells', 'Draconic Spells', 3, 'Spells that are always prepared.', {
        prepared: {
          3: ['Alter Self', 'Chromatic Orb', 'Command', "Dragon's Breath"], 5: ['Fear', 'Fly'], 7: ['Arcane Eye', 'Charm Monster'], 9: ['Legend Lore', 'Summon Dragon'],
        },
      }),
      auto('elemental-affinity', 'Elemental Affinity', 6, 'Choose a type: you resist it, and add your CHA modifier to one damage roll of spells that deal it.', {
        choice: { label: 'Damage type', count: 1, list: DRAGON_TYPES },
        mods: [{ target: 'resist_add', value: '$choice' }],
        spells: [affinityDamage],
      }),
      ask('dragon-wings', 'Dragon Wings', 14, 'Bonus Action: wings for 1 hour with a Fly Speed of 60 ft. Once each Long Rest, or again for 3 Sorcery Points.', {
        pools: [{ id: 'res-dragon-wings', name: 'Dragon Wings', max: 1, reset: 'long_rest' }],
        buttons: [
          button('dragon-wings', 'Dragon Wings', 'bonus', { pool: 'res-dragon-wings', effect: { name: 'Dragon Wings', rounds: 600, mods: [{ target: 'fly_speed', value: 60 }] } }),
          button('dragon-wings-restore', 'Restore Dragon Wings (3 Sorcery Points)', 'none', { pool: POINTS, poolCost: 3, when: ['empty:res-dragon-wings'], regain: { pool: 'res-dragon-wings', amount: 1 } }),
        ],
      }),
      auto('dragon-companion', 'Dragon Companion', 19, 'Summon Dragon needs no Material component, and no slot once each Long Rest.', {
        reason: 'You may cast it without Concentration for 1 minute. End the Concentration by hand then.',
        prepared: { 19: ['Summon Dragon'] }, freeCasts: { 'Summon Dragon': 1 },
      }),
    ],
  }],
};

const presence = (id: string, name: string, condition: 'Charmed' | 'Frightened') => ({
  button: button(id, name, 'action', { pool: POINTS, poolCost: 5, effect: { name, rounds: 10, endsWhen: 'incapacitated' as const, mods: [] }, note: 'It needs concentration, as a spell does. End the effect when you lose it' }),
  aura: { id, name, radiusFt: 60, affects: 'enemies' as const, when: [`effect:${name}` as const], turnSave: { ability: 'wis' as const, dc: DC, condition } },
});
const awe = presence('draconic-presence-awe', 'Draconic Presence (Awe)', 'Charmed');
const fear = presence('draconic-presence-fear', 'Draconic Presence (Fear)', 'Frightened');

export const sorcerer2014: ClassRules = {
  className: 'Sorcerer',
  edition: '2014',
  features: [
    spellcasting(),
    subclassChoice('Sorcerous Origin', 1),
    fontOfMagic('2014'),
    metamagic('2014', 3, [[3, 2], [10, 3], [17, 4]]),
    asi(),
    auto('sorcerous-restoration', 'Sorcerous Restoration', 20, 'You regain 4 Sorcery Points on a short rest.'),
  ],
  subclasses: [{
    names: ['Draconic Bloodline', 'Draconic Sorcery', 'Draconic'],
    features: [
      auto('dragon-ancestor', 'Dragon Ancestor', 1, 'Choose the damage type of your dragon ancestor. Your proficiency bonus is doubled on Charisma checks with dragons.', {
        reason: 'Add the doubled bonus with dragons yourself.',
        choice: { label: 'Damage type of your ancestor', count: 1, list: DRAGON_TYPES },
      }),
      resilience(1, '13+dex'),
      ask('elemental-affinity', 'Elemental Affinity', 6, 'Add your CHA modifier to one damage roll of spells of your ancestor\'s type. For 1 Sorcery Point you also resist it for 1 hour.', {
        choiceOf: 'dragon-ancestor',
        spells: [affinityDamage],
        buttons: [button('elemental-affinity', 'Elemental Affinity: Resistance', 'none', {
          pool: POINTS, effect: { name: 'Elemental Affinity', rounds: 600, mods: [{ target: 'resist_add', value: '$choice' }] }, note: 'When you cast a spell of that type',
        })],
      }),
      ask('dragon-wings', 'Dragon Wings', 14, 'Bonus action: wings with a flying speed equal to your speed, until you dismiss them.', {
        buttons: [
          button('dragon-wings', 'Dragon Wings', 'bonus', { when: ['no-effect:Dragon Wings'], effect: { name: 'Dragon Wings', mods: [{ target: 'fly_speed', value: 'speed' }] } }),
          button('dragon-wings-end', 'Dismiss Dragon Wings', 'bonus', { when: ['effect:Dragon Wings'], endEffect: 'Dragon Wings' }),
        ],
      }),
      ask('draconic-presence', 'Draconic Presence', 18, 'Action and 5 Sorcery Points: for 1 minute enemies that start their turn within 60 ft save or are charmed or frightened.', {
        reason: 'A creature that succeeds is immune for 24 hours. Skip its later saves.',
        buttons: [awe.button, fear.button],
        auras: [awe.aura, fear.aura],
      }),
    ],
  }],
};
