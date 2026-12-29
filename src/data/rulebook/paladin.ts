import type { ClassRules, FeatureRule, RuleButton, RuleModifier } from '../../engine/featureTypes';
import { asi, ask, auto, button, epicBoon, extraAttack, fightingStyle, manual, spellcasting, subclassChoice, weaponMastery } from './shared';

const DC = '8+cha+pb';
const LAY = 'res-lay-on-hands';
const CHANNEL = 'res-channel-divinity-paladin';
const CHANNEL_NAME = 'Channel Divinity (Paladin)';

const layPool = { id: LAY, name: 'Lay On Hands', max: 'lv*5', reset: 'long_rest' as const };
const layButtons = (cost: RuleButton['cost'], removes: string, conditions: string[]): RuleButton[] => [
  button('lay-on-hands', 'Lay On Hands: Heal', cost, { pool: LAY, target: 'one', rangeFt: 5, askAmount: true }),
  button('lay-on-hands-cure', `Lay On Hands: ${removes}`, cost, { pool: LAY, poolCost: 5, target: 'one', rangeFt: 5, endConditions: conditions, endOne: true }),
];

const smite = (edition: '2014' | '2024'): FeatureRule =>
  ask('divine-smite', edition === '2024' ? "Paladin's Smite" : 'Divine Smite', 2,
    edition === '2024'
      ? 'After a hit in melee, a Bonus Action and a spell slot add 2d8 radiant damage, 1d8 more for each slot level above 1, and 1d8 more against Fiends and Undead. Once each Long Rest it needs no slot.'
      : 'After a hit with a melee weapon, a spell slot adds 2d8 radiant damage, 1d8 more for each slot level above 1 (5d8 at most), and 1d8 more against fiends and undead.', {
    ...(edition === '2024' ? { pools: [{ id: 'res-paladins-smite', name: 'Divine Smite without a slot', max: 1, reset: 'long_rest' as const }] } : {}),
    hits: [
      {
        id: 'divine-smite', name: 'Divine Smite', armed: true, type: 'radiant',
        attack: edition === '2024' ? ['melee', 'weapon-or-unarmed'] : ['melee', 'weapon'],
        slotDice: { base: '2d8', perLevel: '1d8', ...(edition === '2014' ? { max: '5d8' } : {}) },
        bonusVs: { types: ['fiend', 'undead'], dice: '1d8' },
        ...(edition === '2024' ? { usesBonus: true } : {}),
      },
      ...(edition === '2024'
        ? [{
            id: 'divine-smite-free', name: 'Divine Smite', armed: true, type: 'radiant' as const, attack: ['melee', 'weapon-or-unarmed'], usesBonus: true,
            pool: 'res-paladins-smite', dice: '2d8', bonusVs: { types: ['fiend', 'undead'], dice: '1d8' }, group: { id: 'divine-smite', max: 1 },
          }]
        : []),
    ],
  });

const saveAura = (text: string, radius: [number, number][], awake: 'can-act' | 'conscious') =>
  auto('aura-of-protection', 'Aura of Protection', 6, text, {
    auras: [{ id: 'aura-of-protection', name: 'Aura of Protection', radiusFt: radius, affects: 'allies', when: [awake], mods: [{ target: 'save_bonus', value: 'max(1,cha)' }] }],
  });
const immunityAura = (id: string, name: string, level: number, condition: string, awake: 'can-act' | 'conscious') =>
  auto(id, name, level, `You and allies in the aura cannot be ${condition}.`, {
    auras: [{ id, name, radiusFt: [[level, 10], [18, 30]], affects: 'allies', when: [awake], mods: [{ target: 'condition_immune_add', value: condition }] }],
  });

const radiantHits = (id: string, name: string, attack: string[]) =>
  auto(id, name, 11, 'Your melee hits deal 1d8 more radiant damage.', { hits: [{ id, name, attack, dice: '1d8', type: 'radiant' }] });

/** Creatures of these kinds have Disadvantage on attacks against someone under Protection from Evil and Good. */
const guardedFrom: RuleModifier[] = ['aberration', 'celestial', 'elemental', 'fey', 'fiend', 'undead'].map((type) => ({
  target: 'attackers_dis', value: 1, only: [`by:${type}`],
}));

export const paladin2024: ClassRules = {
  className: 'Paladin',
  edition: '2024',
  features: [
    ask('lay-on-hands', 'Lay On Hands', 1, 'A pool of 5 HP for each Paladin level. A Bonus Action and a touch give any amount of it, or 5 of it end Poisoned.', {
      pools: [layPool],
      buttons: layButtons('bonus', 'End Poisoned', ['Poisoned']),
    }),
    spellcasting(),
    weaponMastery('two'),
    fightingStyle('2024', 2, { cantrips: ['blessed-warrior', 'Blessed Warrior', 'Cleric'] }),
    smite('2024'),
    ask('channel-divinity', 'Channel Divinity', 3, 'Holy power for Divine Sense and other effects. One use comes back on a Short Rest, all on a Long Rest.', {
      pools: [{ id: CHANNEL, name: CHANNEL_NAME, max: [[3, 2], [11, 3]], reset: 'long_rest', shortRestGain: 1 }],
      buttons: [button('divine-sense', 'Divine Sense', 'bonus', {
        pool: CHANNEL, effect: { name: 'Divine Sense', rounds: 100, endsWhen: 'incapacitated', mods: [] },
        note: 'You sense Celestials, Fiends and Undead within 60 ft. Ask the GM what is there',
      })],
    }),
    subclassChoice('Paladin Subclass', 3),
    asi(),
    extraAttack(),
    auto('faithful-steed', 'Faithful Steed', 5, 'Find Steed is always prepared, and needs no slot once each Long Rest.', {
      prepared: { 5: ['Find Steed'] }, freeCasts: { 'Find Steed': 1 },
    }),
    saveAura('You and allies within 10 ft (30 ft from level 18) add your CHA modifier to saves, at least +1.', [[6, 10], [18, 30]], 'can-act'),
    ask('abjure-foes', 'Abjure Foes', 9, 'Magic action and one Channel Divinity: up to your CHA modifier in creatures within 60 ft save or are Frightened for 1 minute or until hurt.', {
      buttons: [button('abjure-foes', 'Abjure Foes', 'action', {
        pool: CHANNEL, target: 'many', maxTargets: 'max(1,cha)', rangeFt: 60,
        save: { ability: 'wis', dc: DC, condition: 'Frightened', rounds: 10, endsOnDamage: true },
        note: 'While Frightened this way, a creature can only move, take an action or take a Bonus Action on its turn',
      })],
    }),
    immunityAura('aura-of-courage', 'Aura of Courage', 10, 'Frightened', 'can-act'),
    radiantHits('radiant-strikes', 'Radiant Strikes', ['melee', 'weapon-or-unarmed']),
    ask('restoring-touch', 'Restoring Touch', 14, 'Lay On Hands can also end Blinded, Charmed, Deafened, Frightened, Paralyzed or Stunned, for 5 points each.', {
      buttons: layButtons('bonus', 'End a Condition', ['Poisoned', 'Blinded', 'Charmed', 'Deafened', 'Frightened', 'Paralyzed', 'Stunned']),
    }),
    auto('aura-expansion', 'Aura Expansion', 18, 'Your Aura of Protection reaches 30 ft.'),
    epicBoon(),
  ],
  subclasses: [{
    names: ['Oath of Devotion', 'Devotion'],
    features: [
      ask('sacred-weapon', 'Sacred Weapon', 3, 'As part of the Attack action, one Channel Divinity blesses your melee weapon for 10 minutes: your CHA modifier (at least +1) to its attack rolls, and radiant damage if you like.', {
        buttons: [button('sacred-weapon', 'Sacred Weapon', 'none', {
          pool: CHANNEL, when: ['no-effect:Sacred Weapon'],
          effect: { name: 'Sacred Weapon', rounds: 100, mods: [{ target: 'attack_bonus', value: 'max(1,cha)', only: ['weapon', 'melee'] }] },
        })],
        hits: [{ id: 'sacred-weapon-radiant', name: 'Sacred Weapon: Radiant damage', armed: true, attack: ['weapon', 'melee'], when: ['effect:Sacred Weapon'], type: 'radiant' }],
      }),
      auto('oath-spells', 'Oath of Devotion Spells', 3, 'Spells that are always prepared.', {
        prepared: {
          3: ['Protection from Evil and Good', 'Shield of Faith'], 5: ['Aid', 'Zone of Truth'], 9: ['Beacon of Hope', 'Dispel Magic'],
          13: ['Freedom of Movement', 'Guardian of Faith'], 17: ['Commune', 'Flame Strike'],
        },
      }),
      immunityAura('aura-of-devotion', 'Aura of Devotion', 7, 'Charmed', 'can-act'),
      auto('smite-of-protection', 'Smite of Protection', 15, 'After you use Divine Smite, you and allies in your aura have Half Cover until your next turn starts.', {
        // Applies on the same hit as any of the Divine Smite switches.
        hits: [{ id: 'smite-of-protection', name: 'Smite of Protection', needs: 'divine-smite', effect: { name: 'Smite of Protection', untilMyTurn: 'start', mods: [] } }],
        auras: [{ id: 'smite-of-protection', name: 'Smite of Protection', radiusFt: [[15, 10], [18, 30]], affects: 'allies', when: ['effect:Smite of Protection', 'can-act'], mods: [{ target: 'cover', value: 2 }] }],
      }),
      ask('holy-nimbus', 'Holy Nimbus', 20, 'Bonus Action: for 10 minutes enemies that start their turn in your aura take radiant damage equal to your CHA modifier plus Proficiency Bonus.', {
        reason: 'You also have Advantage on saves forced by a Fiend or an Undead. Choose Advantage for those saves yourself.',
        pools: [{ id: 'res-holy-nimbus', name: 'Holy Nimbus', max: 1, reset: 'long_rest' }],
        buttons: [
          button('holy-nimbus', 'Holy Nimbus', 'bonus', { pool: 'res-holy-nimbus', effect: { name: 'Holy Nimbus', rounds: 100, mods: [] } }),
          button('holy-nimbus-restore', 'Restore Holy Nimbus', 'none', { slotLevel: 5, when: ['empty:res-holy-nimbus'], regain: { pool: 'res-holy-nimbus', amount: 1 } }),
        ],
        auras: [{ id: 'holy-nimbus', name: 'Holy Nimbus', radiusFt: 30, affects: 'enemies', when: ['effect:Holy Nimbus'], turnDamage: { dice: '{cha+pb}', type: 'radiant' } }],
      }),
    ],
  }],
};

export const paladin2014: ClassRules = {
  className: 'Paladin',
  edition: '2014',
  features: [
    ask('divine-sense', 'Divine Sense', 1, 'Action: until the end of your next turn you sense celestials, fiends and undead within 60 ft. 1 + CHA modifier uses each long rest.', {
      pools: [{ id: 'res-divine-sense', name: 'Divine Sense', max: 'max(1,1+cha)', reset: 'long_rest' }],
      buttons: [button('divine-sense', 'Divine Sense', 'action', {
        pool: 'res-divine-sense', effect: { name: 'Divine Sense', untilMyTurn: 'next-end', mods: [] }, note: 'Ask the GM what is there',
      })],
    }),
    ask('lay-on-hands', 'Lay on Hands', 1, 'A pool of 5 HP for each paladin level. An action and a touch give any amount of it, or 5 of it cure a disease or a poison.', {
      pools: [layPool],
      buttons: layButtons('action', 'Cure Poison', ['Poisoned']),
    }),
    spellcasting(2),
    fightingStyle('2014', 2, { only: ['defense', 'dueling', 'great-weapon', 'protection'] }),
    smite('2014'),
    manual('divine-health', 'Divine Health', 3, 'You are immune to disease.', 'The app does not track diseases.'),
    subclassChoice('Sacred Oath', 3),
    asi(),
    extraAttack(),
    saveAura('While you are conscious, you and allies within 10 ft (30 ft from level 18) add your CHA modifier to saves, at least +1.', [[6, 10], [18, 30]], 'conscious'),
    immunityAura('aura-of-courage', 'Aura of Courage', 10, 'Frightened', 'conscious'),
    radiantHits('improved-divine-smite', 'Improved Divine Smite', ['melee', 'weapon']),
    ask('cleansing-touch', 'Cleansing Touch', 14, 'Action: end one spell on yourself or a willing creature you touch. CHA modifier uses each long rest.', {
      reason: 'The button spends the use. Remove the effect of the spell on the target yourself.',
      pools: [{ id: 'res-cleansing-touch', name: 'Cleansing Touch', max: 'max(1,cha)', reset: 'long_rest' }],
      buttons: [button('cleansing-touch', 'Cleansing Touch', 'action', { pool: 'res-cleansing-touch', target: 'one', rangeFt: 5, note: 'Remove one spell effect from the target' })],
    }),
  ],
  subclasses: [{
    names: ['Oath of Devotion', 'Devotion'],
    features: [
      manual('tenets-of-devotion', 'Tenets of Devotion', 3, 'Honesty, courage, compassion, honor and duty guide your oath.', 'The oath guides how you play. It has no game rules.'),
      ask('channel-divinity', 'Channel Divinity', 3, 'One use each short or long rest. Sacred Weapon: CHA modifier (at least +1) to attacks with your weapon for 1 minute. Turn the Unholy: fiends and undead within 30 ft save or are turned.', {
        pools: [{ id: CHANNEL, name: CHANNEL_NAME, max: 1, reset: 'short_rest' }],
        buttons: [
          button('sacred-weapon', 'Sacred Weapon', 'action', {
            pool: CHANNEL, effect: { name: 'Sacred Weapon', rounds: 10, endsWhen: 'unconscious', mods: [{ target: 'attack_bonus', value: 'max(1,cha)', only: ['weapon'] }] },
          }),
          button('turn-the-unholy', 'Turn the Unholy', 'action', {
            pool: CHANNEL, aoe: { shape: 'sphere', sizeFt: 30 }, fromSelf: true, onlyTypes: ['fiend', 'undead'], sparesAllies: true,
            save: { ability: 'wis', dc: DC, effect: { name: 'Turned', on: 'targets', rounds: 10, endsWhen: 'damaged', mods: [{ target: 'no_opportunity', value: 'all' }] } },
            note: 'A turned creature must move away from you and can only Dash or escape',
          }),
        ],
      }),
      auto('oath-spells', 'Oath Spells', 3, 'Spells that are always prepared.', {
        prepared: {
          3: ['Protection from Evil and Good', 'Sanctuary'], 5: ['Lesser Restoration', 'Zone of Truth'], 9: ['Beacon of Hope', 'Dispel Magic'],
          13: ['Freedom of Movement', 'Guardian of Faith'], 17: ['Commune', 'Flame Strike'],
        },
      }),
      immunityAura('aura-of-devotion', 'Aura of Devotion', 7, 'Charmed', 'conscious'),
      auto('purity-of-spirit', 'Purity of Spirit', 15, 'You always have the benefits of Protection from Evil and Good: aberrations, celestials, elementals, fey, fiends and undead have Disadvantage on attacks against you.', {
        reason: 'Those creatures also cannot charm, frighten or possess you. Remove such a condition yourself.',
        mods: guardedFrom,
      }),
      ask('holy-nimbus', 'Holy Nimbus', 20, 'Action: for 1 minute enemies that start their turn within 30 ft take 10 radiant damage. Once each long rest.', {
        reason: 'You also have Advantage on saves against spells of fiends and undead. Choose Advantage for those saves yourself.',
        pools: [{ id: 'res-holy-nimbus', name: 'Holy Nimbus', max: 1, reset: 'long_rest' }],
        buttons: [button('holy-nimbus', 'Holy Nimbus', 'action', { pool: 'res-holy-nimbus', effect: { name: 'Holy Nimbus', rounds: 10, mods: [] } })],
        auras: [{ id: 'holy-nimbus', name: 'Holy Nimbus', radiusFt: 30, affects: 'enemies', when: ['effect:Holy Nimbus'], turnDamage: { dice: '10', type: 'radiant' } }],
      }),
    ],
  }],
};
