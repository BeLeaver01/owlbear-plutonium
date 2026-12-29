import type { ClassRules, FeatureRule } from '../../engine/featureTypes';
import { asi, ask, auto, button, epicBoon, manual, spellcasting, subclassChoice, typedHits } from './shared';

const CHANNEL = 'res-channel-divinity';
const CHANNEL_NAME = 'Channel Divinity (Cleric)';
const DC = '8+wis+pb';

const healingBonus = (id: string, name: string, level: number) =>
  auto(id, name, level, 'Your healing spells cast with a slot restore 2 + the slot level more HP.', {
    spells: [{ id, name, on: { slot: true, heals: true }, healBonus: '2+slot' }],
  });
const blessedHealer = auto('blessed-healer', 'Blessed Healer', 6, 'Healing someone else with a spell slot also heals you: 2 + the slot level.', {
  spells: [{ id: 'blessed-healer', name: 'Blessed Healer', on: { slot: true, heals: true }, healSelf: '2+slot' }],
});
const supremeHealing = auto('supreme-healing', 'Supreme Healing', 17, 'Your healing dice always count as their highest number.', {
  spells: [{ id: 'supreme-healing', name: 'Supreme Healing', on: { heals: true }, maxHeal: true }],
});
const preserveLife = (id: string, name: string, level: number, text: string, note: string): FeatureRule =>
  ask(id, name, level, text, {
    buttons: [button('preserve-life', 'Preserve Life', 'action', {
      pool: CHANNEL, target: 'many', rangeFt: 30, heal: '{lv*5}', share: true, toHalf: true, note,
    })],
  });

export const cleric2024: ClassRules = {
  className: 'Cleric',
  edition: '2024',
  features: [
    spellcasting(),
    auto('divine-order', 'Divine Order', 1, 'Choose a sacred role.', {
      choice: {
        label: 'Divine Order', count: 1,
        options: [
          { id: 'protector', name: 'Protector', text: 'Proficiency with Martial weapons and training with Heavy armor.' },
          {
            id: 'thaumaturge', name: 'Thaumaturge', text: 'One more cantrip, and your WIS modifier (at least +1) on Arcana and Religion checks.',
            reason: 'Add the cantrip on the Spells tab.',
            mods: ['skill:arcana', 'skill:religion'].map((skill) => ({ target: 'check_bonus', value: 'max(1,wis)', only: [skill] })),
          },
        ],
      },
    }),
    ask('channel-divinity', 'Channel Divinity', 2, 'Divine Spark heals or harms one creature within 30 ft. Turn Undead makes Undead within 30 ft Frightened and Incapacitated. One use comes back on a Short Rest, all on a Long Rest.', {
      pools: [{ id: CHANNEL, name: CHANNEL_NAME, max: [[2, 2], [6, 3], [18, 4]], reset: 'long_rest', shortRestGain: 1 }],
      buttons: [
        button('divine-spark-heal', 'Divine Spark: Heal', 'action', {
          pool: CHANNEL, target: 'one', rangeFt: 30, heal: [[2, '1d8+{wis}'], [7, '2d8+{wis}'], [13, '3d8+{wis}'], [18, '4d8+{wis}']], healMaxedBy: 'supreme-healing',
        }),
        button('divine-spark-harm', 'Divine Spark: Harm', 'action', {
          pool: CHANNEL, target: 'one', rangeFt: 30, types: ['radiant', 'necrotic'],
          save: { ability: 'con', dc: DC, half: true, dice: [[2, '1d8+{wis}'], [7, '2d8+{wis}'], [13, '3d8+{wis}'], [18, '4d8+{wis}']] },
        }),
        button('turn-undead', 'Turn Undead', 'action', {
          pool: CHANNEL, aoe: { shape: 'sphere', sizeFt: 30 }, fromSelf: true, onlyTypes: ['undead'], sparesAllies: true,
          // Sear Undead adds the damage from level 5.
          save: {
            ability: 'wis', dc: DC, dice: [[1, ''], [5, '{max(1,wis)}d8']], type: 'radiant',
            condition: 'Frightened', also: ['Incapacitated'], rounds: 10, endsOnDamage: true,
          },
          note: 'A turned creature moves away from you',
        }),
      ],
    }),
    subclassChoice('Cleric Subclass', 3),
    asi(),
    auto('sear-undead', 'Sear Undead', 5, 'Undead that fail against Turn Undead also take your WIS modifier in d8s of radiant damage. It does not end the turning.'),
    ask('blessed-strikes', 'Blessed Strikes', 7, 'Choose Divine Strike or Potent Spellcasting.', {
      choice: {
        label: 'Blessed Strikes', count: 1,
        options: [
          {
            id: 'divine-strike', name: 'Divine Strike', text: 'Once on each of your turns a weapon hit deals 1d8 more necrotic or radiant damage, 2d8 from level 14.',
            hits: typedHits('divine-strike', 'Divine Strike', ['radiant', 'necrotic'], {
              attack: ['weapon'], when: ['own-turn'], oncePerTurn: true, dice: [[7, '1d8'], [14, '2d8']],
            }),
          },
          {
            id: 'potent-spellcasting', name: 'Potent Spellcasting', text: 'Add your WIS modifier to the damage of Cleric cantrips.',
            spells: [{ id: 'potent-spellcasting', name: 'Potent Spellcasting', on: { cantrip: true, damage: true }, damageBonus: 'max(0,wis)' }],
          },
        ],
      },
    }),
    ask('divine-intervention', 'Divine Intervention', 10, 'Cast a Cleric spell of level 5 or lower without a slot or Material components, once each Long Rest.', {
      reason: 'Turn the switch on, then cast the spell at its own level. The spell does not have to be prepared: add it on the Spells tab for the cast.',
      pools: [{ id: 'res-divine-intervention', name: 'Divine Intervention', max: 1, reset: 'long_rest' }],
      spells: [{ id: 'divine-intervention', name: 'Divine Intervention', armed: true, pool: 'res-divine-intervention', free: true, on: { slot: true, maxSlot: 5 } }],
    }),
    ask('improved-blessed-strikes', 'Improved Blessed Strikes', 14, 'Divine Strike deals 2d8, or Potent Spellcasting gives Temporary HP equal to twice your WIS modifier to you or a creature within 60 ft.', {
      buttons: [button('potent-temp-hp', 'Potent Spellcasting: Temporary HP', 'none', {
        when: ['chose:blessed-strikes:potent-spellcasting'], target: 'one', rangeFt: 60, tempHp: '{max(1,wis*2)}', oncePerTurn: true,
        note: 'After a Cleric cantrip of yours dealt damage',
      })],
    }),
    epicBoon(),
    ask('greater-divine-intervention', 'Greater Divine Intervention', 20, 'Divine Intervention may be Wish. Then you cannot use it again until you finish 2d4 Long Rests.', {
      reason: 'The app does not count the 2d4 Long Rests.',
      spells: [{ id: 'greater-divine-intervention', name: 'Greater Divine Intervention (Wish)', armed: true, pool: 'res-divine-intervention', free: true, on: { name: 'Wish' } }],
    }),
  ],
  subclasses: [{
    names: ['Life Domain', 'Life'],
    features: [
      healingBonus('disciple-of-life', 'Disciple of Life', 3),
      auto('life-domain-spells', 'Life Domain Spells', 3, 'Spells that are always prepared.', {
        prepared: {
          3: ['Aid', 'Bless', 'Cure Wounds', 'Lesser Restoration'], 5: ['Mass Healing Word', 'Revivify'],
          7: ['Aura of Life', 'Death Ward'], 9: ['Greater Restoration', 'Mass Cure Wounds'],
        },
      }),
      preserveLife('preserve-life', 'Preserve Life', 3, 'Magic action and one Channel Divinity: share 5 HP for each Cleric level between Bloodied creatures within 30 ft, up to half their HP maximum.', 'The HP are shared evenly'),
      blessedHealer,
      supremeHealing,
    ],
  }],
};

const turnUndead2014 = ask('channel-divinity', 'Channel Divinity', 2, 'Turn Undead: undead within 30 ft save or are turned for 1 minute or until hurt. One use each short or long rest, 2 from level 6 and 3 from level 18.', {
  pools: [{ id: CHANNEL, name: CHANNEL_NAME, max: [[2, 1], [6, 2], [18, 3]], reset: 'short_rest' }],
  buttons: [button('turn-undead', 'Turn Undead', 'action', {
    pool: CHANNEL, aoe: { shape: 'sphere', sizeFt: 30 }, fromSelf: true, onlyTypes: ['undead'], sparesAllies: true,
    save: {
      ability: 'wis', dc: DC, destroysCr: [[1, -1], [5, 0.5], [8, 1], [11, 2], [14, 3], [17, 4]],
      effect: { name: 'Turned', on: 'targets', rounds: 10, endsWhen: 'damaged', mods: [{ target: 'no_opportunity', value: 'all' }] },
    },
    note: 'A turned creature must move away from you and can only Dash or escape',
  })],
});

export const cleric2014: ClassRules = {
  className: 'Cleric',
  edition: '2014',
  features: [
    spellcasting(),
    subclassChoice('Divine Domain', 1),
    turnUndead2014,
    asi(),
    auto('destroy-undead', 'Destroy Undead', 5, 'Undead that fail against Turn Undead are destroyed at once up to CR 1/2, rising to CR 4 at level 17.'),
    ask('divine-intervention', 'Divine Intervention', 10, 'Action: roll d100. If the roll is equal to or lower than your cleric level, your deity helps. At level 20 it always works.', {
      reason: 'The GM chooses what happens. After a success it returns after 7 days, which the app does not count.',
      pools: [{ id: 'res-divine-intervention', name: 'Divine Intervention', max: 1, reset: 'long_rest' }],
      buttons: [button('divine-intervention', 'Divine Intervention', 'action', {
        pool: 'res-divine-intervention', roll: '1d100', note: 'It works on your cleric level or lower, and always at level 20',
      })],
    }),
  ],
  subclasses: [{
    names: ['Life Domain', 'Life'],
    features: [
      manual('bonus-proficiency', 'Bonus Proficiency', 1, 'You are proficient with heavy armor.', 'The app does not limit which armor a character can wear.'),
      healingBonus('disciple-of-life', 'Disciple of Life', 1),
      auto('life-domain-spells', 'Life Domain Spells', 1, 'Spells that are always prepared.', {
        prepared: {
          1: ['Bless', 'Cure Wounds'], 3: ['Lesser Restoration', 'Spiritual Weapon'], 5: ['Beacon of Hope', 'Revivify'],
          7: ['Death Ward', 'Guardian of Faith'], 9: ['Mass Cure Wounds', 'Raise Dead'],
        },
      }),
      preserveLife('preserve-life', 'Channel Divinity: Preserve Life', 2, 'Action and one Channel Divinity: share 5 HP for each cleric level between creatures within 30 ft, up to half their HP maximum.', 'The HP are shared evenly. It does not work on undead or constructs'),
      blessedHealer,
      auto('divine-strike', 'Divine Strike', 8, 'Once on each of your turns a weapon hit deals 1d8 more radiant damage, 2d8 from level 14.', {
        hits: [{ id: 'divine-strike', name: 'Divine Strike', attack: ['weapon'], when: ['own-turn'], oncePerTurn: true, dice: [[8, '1d8'], [14, '2d8']], type: 'radiant' }],
      }),
      supremeHealing,
    ],
  }],
};
