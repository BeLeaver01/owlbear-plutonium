import type { ClassRules, RuleModifier, RuleOption } from '../../engine/featureTypes';
import { asi, ask, auto, button, epicBoon, manual, slotRecovery, spellcasting, subclassChoice, typedHits } from './shared';

const SHAPE = 'res-wild-shape';
const DC = '8+wis+pb';

/** The four lands of 2024 with their spells and the resistance of Nature's Ward. */
const land = (id: string, name: string, resists: string, prepared: Record<number, string[]>): RuleOption & { resists: string } => ({
  id, name, resists, text: `Always prepared: ${Object.values(prepared).flat().join(', ')}.`, prepared,
});
const LANDS = [
  land('arid', 'Arid', 'fire', { 3: ['Blur', 'Burning Hands', 'Fire Bolt'], 5: ['Fireball'], 7: ['Blight'], 9: ['Wall of Stone'] }),
  land('polar', 'Polar', 'cold', { 3: ['Fog Cloud', 'Hold Person', 'Ray of Frost'], 5: ['Sleet Storm'], 7: ['Ice Storm'], 9: ['Cone of Cold'] }),
  land('temperate', 'Temperate', 'lightning', { 3: ['Misty Step', 'Shocking Grasp', 'Sleep'], 5: ['Lightning Bolt'], 7: ['Freedom of Movement'], 9: ['Tree Stride'] }),
  land('tropical', 'Tropical', 'poison', { 3: ['Acid Splash', 'Ray of Sickness', 'Web'], 5: ['Stinking Cloud'], 7: ['Polymorph'], 9: ['Insect Plague'] }),
];
const landResistance = LANDS.map((l): RuleModifier => ({ target: 'resist_add', value: l.resists, when: [`chose:circle-spells:${l.id}`] }));

const AID_DICE: [number, string][] = [[3, '2d6'], [10, '3d6'], [14, '4d6']];

export const druid2024: ClassRules = {
  className: 'Druid',
  edition: '2024',
  features: [
    spellcasting(),
    auto('druidic', 'Druidic', 1, 'You know the secret language of Druids, and Speak with Animals is always prepared.', { prepared: { 1: ['Speak with Animals'] } }),
    auto('primal-order', 'Primal Order', 1, 'Choose a sacred role.', {
      choice: {
        label: 'Primal Order', count: 1,
        options: [
          {
            id: 'magician', name: 'Magician', text: 'One more cantrip, and your WIS modifier (at least +1) on Arcana and Nature checks.', reason: 'Add the cantrip on the Spells tab.',
            mods: ['skill:arcana', 'skill:nature'].map((skill) => ({ target: 'check_bonus', value: 'max(1,wis)', only: [skill] })),
          },
          { id: 'warden', name: 'Warden', text: 'Proficiency with Martial weapons and training with Medium armor.' },
        ],
      },
    }),
    ask('wild-shape', 'Wild Shape', 2, 'Bonus Action: take the form of a Beast (CR 1/4, 1/2 from level 4, 1 from level 8) and gain your Druid level in Temporary HP. One use comes back on a Short Rest, all on a Long Rest.', {
      pools: [{ id: SHAPE, name: 'Wild Shape', max: [[2, 2], [6, 3], [17, 4]], reset: 'long_rest', shortRestGain: 1 }],
      buttons: [button('wild-shape', 'Wild Shape', 'bonus', { pool: SHAPE, opensForms: true })],
    }),
    ask('wild-companion', 'Wild Companion', 2, 'Magic action: cast Find Familiar for a spell slot or a use of Wild Shape. The familiar is Fey and leaves after a Long Rest.', {
      reason: 'Add the familiar with Create PC or the monster list.',
      buttons: [
        button('wild-companion-shape', 'Wild Companion (Wild Shape use)', 'action', { pool: SHAPE, note: 'Find Familiar without Material components' }),
        button('wild-companion-slot', 'Wild Companion (spell slot)', 'action', { anySlot: true, note: 'Find Familiar without Material components' }),
      ],
    }),
    subclassChoice('Druid Subclass', 3),
    asi(),
    ask('wild-resurgence', 'Wild Resurgence', 5, 'Once on each turn, a spell slot gives a use of Wild Shape when you have none. Once each Long Rest, a use of Wild Shape gives a level 1 spell slot.', {
      pools: [{ id: 'res-wild-resurgence', name: 'Wild Resurgence (slot)', max: 1, reset: 'long_rest' }],
      buttons: [
        button('wild-resurgence-use', 'Spell slot → Wild Shape', 'none', { anySlot: true, when: [`empty:${SHAPE}`], oncePerTurn: true, regain: { pool: SHAPE, amount: 1 } }),
        button('wild-resurgence-slot', 'Wild Shape → Level 1 slot', 'none', { pool: SHAPE, alsoPool: 'res-wild-resurgence', regainSlot: 1 }),
      ],
    }),
    ask('elemental-fury', 'Elemental Fury', 7, 'Choose Potent Spellcasting or Primal Strike.', {
      choice: {
        label: 'Elemental Fury', count: 1,
        options: [
          {
            id: 'potent-spellcasting', name: 'Potent Spellcasting', text: 'Add your WIS modifier to the damage of Druid cantrips. From level 15 those with a range of 10 ft or more reach 300 ft further.',
            spells: [
              { id: 'potent-spellcasting', name: 'Potent Spellcasting', on: { cantrip: true, damage: true }, damageBonus: 'max(0,wis)' },
              { id: 'potent-range', name: 'Improved Elemental Fury', on: { cantrip: true, minRangeFt: 10 }, when: ['level:Druid:15'], rangeBonus: 300 },
            ],
          },
          {
            id: 'primal-strike', name: 'Primal Strike', text: 'Once on each of your turns a hit with a weapon or in Beast form deals 1d8 more cold, fire, lightning or thunder damage, 2d8 from level 15.',
            hits: typedHits('primal-strike', 'Primal Strike', ['cold', 'fire', 'lightning', 'thunder'], { when: ['own-turn'], attack: ['weapon'], oncePerTurn: true, dice: [[7, '1d8'], [15, '2d8']] }),
          },
        ],
      },
    }),
    auto('improved-elemental-fury', 'Improved Elemental Fury', 15, 'Your Elemental Fury grows: longer range for cantrips, or 2d8 for Primal Strike.'),
    auto('beast-spells', 'Beast Spells', 18, 'You can cast spells in Beast form, except those whose Material component costs something or is used up.', {
      reason: 'The app does not stop spells in Beast form at lower levels either.',
    }),
    epicBoon(),
    ask('archdruid', 'Archdruid', 20, 'Rolling Initiative with no Wild Shape left gives one use. Once each Long Rest, uses of Wild Shape become one spell slot of 2 levels for each use.', {
      initiative: [{ pool: SHAPE, upTo: 1, onlyWhenEmpty: true }],
      pools: [{ id: 'res-nature-magician', name: 'Nature Magician', max: 1, reset: 'long_rest' }],
      buttons: [1, 2, 3, 4].map((n) => button(`nature-magician-${n}`, `Nature Magician: Level ${n * 2} slot`, 'none', {
        pool: SHAPE, poolCost: n, alsoPool: 'res-nature-magician', regainSlot: n * 2, overMax: true, when: [`pool:${SHAPE}:${n}`],
      })),
    }),
  ],
  subclasses: [{
    names: ['Circle of the Land', 'Land'],
    features: [
      auto('circle-spells', 'Circle of the Land Spells', 3, 'Choose a land after each Long Rest. Its spells are always prepared.', {
        choice: { label: 'Land', count: 1, options: LANDS.map(({ resists: _resists, ...option }) => option) },
      }),
      ask('lands-aid', "Land's Aid", 3, 'Magic action and one use of Wild Shape: in a 10-ft sphere within 60 ft, enemies save or take 2d6 necrotic damage (half on a success), and one creature regains 2d6 HP. More dice at levels 10 and 14.', {
        buttons: [
          button('lands-aid', "Land's Aid", 'action', {
            pool: SHAPE, rangeFt: 60, aoe: { shape: 'sphere', sizeFt: 10 }, sparesAllies: true,
            save: { ability: 'con', dc: DC, dice: AID_DICE, type: 'necrotic', half: true },
            effect: { name: "Land's Aid", untilMyTurn: 'end', mods: [] },
          }),
          button('lands-aid-heal', "Land's Aid: Heal", 'none', { when: ["effect:Land's Aid"], endEffect: "Land's Aid", target: 'one', rangeFt: 70, heal: AID_DICE, note: 'One creature in the area' }),
        ],
      }),
      ask('free-circle-spell', 'Natural Recovery: Free spell', 6, 'Cast one of your Circle Spells without a slot, once each Long Rest.', {
        pools: [{ id: 'res-free-circle-spell', name: 'Free Circle Spell', max: 1, reset: 'long_rest' }],
        spells: [{ id: 'free-circle-spell', name: 'Free Circle Spell', armed: true, pool: 'res-free-circle-spell', free: true, on: { slot: true, fromFeature: 'circle-spells' } }],
      }),
      slotRecovery('natural-recovery', 'Natural Recovery', 6, 'After a Short Rest,'),
      auto('natures-ward', "Nature's Ward", 10, 'You cannot be Poisoned, and you resist the damage of your land: fire, cold, lightning or poison.', {
        mods: [{ target: 'condition_immune_add', value: 'Poisoned' }, ...landResistance],
      }),
      ask('natures-sanctuary', "Nature's Sanctuary", 14, 'Magic action and one use of Wild Shape: for 1 minute a 15-ft cube within 120 ft gives you and your allies in it Half Cover and the resistance of your Nature\'s Ward.', {
        reason: 'Target the allies inside. Remove the effect from anyone who leaves the cube. You may move it 60 ft as a Bonus Action.',
        buttons: [button('natures-sanctuary', "Nature's Sanctuary", 'action', {
          pool: SHAPE, target: 'many', rangeFt: 120,
          effect: { name: "Nature's Sanctuary", on: 'targets', rounds: 10, mods: [{ target: 'cover', value: 2 }, ...landResistance] },
        })],
      }),
    ],
  }],
};

const CIRCLES: RuleOption[] = [
  land('arctic', 'Arctic', '', { 3: ['Hold Person', 'Spike Growth'], 5: ['Sleet Storm', 'Slow'], 7: ['Freedom of Movement', 'Ice Storm'], 9: ['Commune with Nature', 'Cone of Cold'] }),
  land('coast', 'Coast', '', { 3: ['Mirror Image', 'Misty Step'], 5: ['Water Breathing', 'Water Walk'], 7: ['Control Water', 'Freedom of Movement'], 9: ['Conjure Elemental', 'Scrying'] }),
  land('desert', 'Desert', '', { 3: ['Blur', 'Silence'], 5: ['Create Food and Water', 'Protection from Energy'], 7: ['Blight', 'Hallucinatory Terrain'], 9: ['Insect Plague', 'Wall of Stone'] }),
  land('forest', 'Forest', '', { 3: ['Barkskin', 'Spider Climb'], 5: ['Call Lightning', 'Plant Growth'], 7: ['Divination', 'Freedom of Movement'], 9: ['Commune with Nature', 'Tree Stride'] }),
  land('grassland', 'Grassland', '', { 3: ['Invisibility', 'Pass without Trace'], 5: ['Daylight', 'Haste'], 7: ['Divination', 'Freedom of Movement'], 9: ['Dream', 'Insect Plague'] }),
  land('mountain', 'Mountain', '', { 3: ['Spider Climb', 'Spike Growth'], 5: ['Lightning Bolt', 'Meld into Stone'], 7: ['Stone Shape', 'Stoneskin'], 9: ['Passwall', 'Wall of Stone'] }),
  land('swamp', 'Swamp', '', { 3: ['Acid Arrow', 'Darkness'], 5: ['Water Walk', 'Stinking Cloud'], 7: ['Freedom of Movement', 'Locate Creature'], 9: ['Insect Plague', 'Scrying'] }),
].map(({ resists: _resists, ...option }) => option);

export const druid2014: ClassRules = {
  className: 'Druid',
  edition: '2014',
  features: [
    manual('druidic', 'Druidic', 1, 'You know the secret language of druids.', 'Used in conversation.'),
    spellcasting(),
    ask('wild-shape', 'Wild Shape', 2, 'Action: take the form of a beast (CR 1/4 without flying or swimming, 1/2 from level 4, 1 from level 8). Two uses each short or long rest, without limit at level 20.', {
      pools: [{ id: SHAPE, name: 'Wild Shape', max: [[2, 2], [20, 99]], reset: 'short_rest' }],
      buttons: [button('wild-shape', 'Wild Shape', 'action', { pool: SHAPE, opensForms: true })],
    }),
    subclassChoice('Druid Circle', 2),
    asi(),
    manual('timeless-body', 'Timeless Body', 18, 'You age ten times more slowly.', 'Not part of play at the table.'),
    auto('beast-spells', 'Beast Spells', 18, 'You can cast many of your druid spells in beast form.', { reason: 'The app does not stop spells in beast form at lower levels either.' }),
    auto('archdruid', 'Archdruid', 20, 'Unlimited Wild Shape. Druid spells need no verbal, somatic or free material components.'),
  ],
  subclasses: [{
    names: ['Circle of the Land', 'Land'],
    features: [
      manual('bonus-cantrip', 'Bonus Cantrip', 2, 'One more druid cantrip.', 'Add the cantrip on the Spells tab.'),
      slotRecovery('natural-recovery', 'Natural Recovery', 2, 'During a short rest,'),
      auto('circle-spells', 'Circle Spells', 3, 'The spells of your land are always prepared.', { choice: { label: 'Land', count: 1, options: CIRCLES } }),
      manual('lands-stride', "Land's Stride", 6, 'Nonmagical difficult terrain and plants do not slow or hurt you, and you have Advantage on saves against plants made by magic to hinder you.', 'The app does not track difficult terrain. Choose Advantage for those saves yourself.'),
      auto('natures-ward', "Nature's Ward", 10, 'You are immune to poison and disease, and elementals and fey cannot charm or frighten you.', {
        reason: 'If an elemental or fey charms or frightens you, remove the condition.',
        mods: [{ target: 'immune_add', value: 'poison' }, { target: 'condition_immune_add', value: 'Poisoned' }],
      }),
      ask('natures-sanctuary', "Nature's Sanctuary", 14, 'A beast or plant creature that attacks you must first make a WIS save or choose another target.', {
        buttons: [button('natures-sanctuary', "Nature's Sanctuary", 'none', {
          target: 'one', onlyTypes: ['beast', 'plant'], save: { ability: 'wis', dc: DC }, note: 'Before its attack. On a failure it must choose another target or miss; on a success it is immune for 24 hours',
        })],
      }),
    ],
  }],
};
