import type { ClassRules, FeatureRule } from '../../engine/featureTypes';
import { asi, ask, auto, epicBoon, manual, slotRecovery, spellcasting, subclassChoice } from './shared';

const mastery = (level: number, id: string): FeatureRule =>
  auto(id, `Spell Mastery (level ${level})`, 18, `Choose a level ${level} spell. You cast it at its own level without a slot.`, {
    reason: 'In 2024 the spell must have a casting time of one action.',
    choice: { label: `Level ${level} spell`, count: 1, from: 'my-spells', spellLevel: level },
    chosenSpells: { atWill: true },
  });
const signature = auto('signature-spells', 'Signature Spells', 20, 'Two level 3 spells are always prepared, and each needs no slot once each Short or Long Rest.', {
  choice: { label: 'Level 3 spells', count: 2, from: 'my-spells', spellLevel: 3 },
  chosenSpells: { freeCasts: 1, reset: 'short_rest' },
});

const sculpt = (level: number) =>
  auto('sculpt-spells', 'Sculpt Spells', level, 'Up to 1 + the spell level of your allies succeed on their saves against your Evocation spells and take no damage.', {
    spells: [{ id: 'sculpt-spells', name: 'Sculpt Spells', on: { school: 'Evocation', save: true }, spareAllies: '1+slot' }],
  });
const potentCantrip = (level: number, savesOnly: boolean) =>
  auto('potent-cantrip', 'Potent Cantrip', level, `Your cantrips deal half damage when ${savesOnly ? '' : 'the attack misses or '}the target succeeds on its save.`, {
    spells: [{ id: 'potent-cantrip', name: 'Potent Cantrip', on: { cantrip: true, damage: true, ...(savesOnly ? { save: true } : {}) }, halfOnMiss: true }],
  });
const empowered = auto('empowered-evocation', 'Empowered Evocation', 10, 'Add your INT modifier to one damage roll of your Evocation spells.', {
  spells: [{ id: 'empowered-evocation', name: 'Empowered Evocation', on: { school: 'Evocation', damage: true }, damageBonus: 'max(0,int)' }],
});
const overchannel = ask('overchannel', 'Overchannel', 14, 'A damage spell cast with a slot of level 1 to 5 deals its maximum damage. The first use after a Long Rest is free of harm.', {
  reason: 'The switch covers the first use. Further uses cost you 2d12 necrotic damage for each slot level, and 1d12 more for each earlier use: roll those by hand.',
  pools: [{ id: 'res-overchannel', name: 'Overchannel', max: 1, reset: 'long_rest' }],
  spells: [{ id: 'overchannel', name: 'Overchannel', armed: true, pool: 'res-overchannel', on: { slot: true, damage: true, maxSlot: 5 }, maxDamage: true }],
});

export const wizard2024: ClassRules = {
  className: 'Wizard',
  edition: '2024',
  features: [
    spellcasting(),
    manual('ritual-adept', 'Ritual Adept', 1, 'Cast rituals from your spellbook without preparing them.', 'A ritual takes 10 more minutes. Cast it without the app, or let the GM allow it without a slot.'),
    slotRecovery('arcane-recovery', 'Arcane Recovery', 1, 'After a Short Rest,'),
    auto('scholar', 'Scholar', 2, 'Expertise in Arcana, History, Investigation, Medicine, Nature or Religion.', {
      choice: { label: 'Skill with Expertise', count: 1, list: ['arcana', 'history', 'investigation', 'medicine', 'nature', 'religion'] },
      mods: [{ target: 'skill_expert', value: '$choice' }],
    }),
    subclassChoice('Wizard Subclass', 3),
    asi(),
    manual('memorize-spell', 'Memorize Spell', 5, 'After a Short Rest, replace one prepared spell with another from your spellbook.', 'Change the prepared spells on the Spells tab.'),
    mastery(1, 'spell-mastery-1'),
    mastery(2, 'spell-mastery-2'),
    epicBoon(),
    signature,
  ],
  subclasses: [{
    names: ['Evoker', 'School of Evocation', 'Evocation'],
    features: [
      manual('evocation-savant', 'Evocation Savant', 3, 'Two Evocation spells for your spellbook, and one more with each new level of spell slots.', 'Add the spells on the Spells tab.'),
      potentCantrip(3, false),
      sculpt(6),
      empowered,
      overchannel,
    ],
  }],
};

export const wizard2014: ClassRules = {
  className: 'Wizard',
  edition: '2014',
  features: [
    spellcasting(),
    slotRecovery('arcane-recovery', 'Arcane Recovery', 1, 'After a short rest,'),
    subclassChoice('Arcane Tradition', 2),
    asi(),
    mastery(1, 'spell-mastery-1'),
    mastery(2, 'spell-mastery-2'),
    signature,
  ],
  subclasses: [{
    names: ['School of Evocation', 'Evoker', 'Evocation'],
    features: [
      manual('evocation-savant', 'Evocation Savant', 2, 'Copying Evocation spells costs half the gold and time.', 'Not part of play at the table.'),
      sculpt(2),
      potentCantrip(6, true),
      empowered,
      overchannel,
    ],
  }],
};
