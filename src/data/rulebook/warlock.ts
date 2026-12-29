import type { ClassRules, FeatureRule, RuleOption } from '../../engine/featureTypes';
import { asi, ask, auto, button, epicBoon, manual, spellcasting, subclassChoice, typedHits } from './shared';

const EB = 'Eldritch Blast';
const PACT_WEAPON = ['weapon', 'melee'];

const info = (id: string, name: string, minLevel: number, text: string, reason: string): RuleOption => ({ id, name, minLevel, text, status: 'manual', reason });
/** An invocation that lets the warlock cast one spell without a slot whenever they like. */
const atWill = (id: string, name: string, minLevel: number, spell: string, extra: Partial<RuleOption> = {}): RuleOption => ({
  id, name, minLevel, text: `Cast ${spell} without a spell slot.`, atWill: [spell], ...extra,
});
/** 2014: a spell once each long rest, with a slot. */
const oncePerRest = (id: string, name: string, minLevel: number, spell: string): RuleOption => ({
  id, name, minLevel, text: `Cast ${spell} with a warlock slot, once each long rest.`, prepared: { 1: [spell] }, reason: 'The app does not stop a second cast before a long rest.',
});

const agonizing: RuleOption = {
  id: 'agonizing-blast', name: 'Agonizing Blast', text: `Add your CHA modifier to the damage of each ${EB} beam.`,
  mods: [{ target: 'damage_bonus', value: 'max(0,cha)', only: [`spell:${EB.toLowerCase()}`] }],
};
const repelling = (edition: '2014' | '2024'): RuleOption => ({
  id: 'repelling-blast', name: 'Repelling Blast', text: `${EB} hits push the target 10 ft away${edition === '2024' ? ' if it is Large or smaller' : ''}.`, status: 'ask',
  hits: [{ id: 'repelling-blast', name: 'Repelling Blast', armed: true, staysOn: true, attack: [`spell:${EB.toLowerCase()}`], pushFt: 10, ...(edition === '2024' ? { maxSize: 'L' as const } : {}) }],
});
const OTHER_CANTRIP = `The app uses ${EB}. For another cantrip, add the bonus by hand.`;

const INVOCATIONS_2024: RuleOption[] = [
  {
    id: 'pact-of-the-blade', name: 'Pact of the Blade', text: 'Bonus Action: conjure a pact weapon. It uses CHA for attack and damage rolls, and can deal necrotic, psychic or radiant damage.', status: 'ask',
    reason: 'Every melee weapon you hold counts as the pact weapon.',
    mods: [{ target: 'weapon_ability', value: 'cha' }],
    hits: typedHits('pact-weapon', 'Pact weapon damage', ['necrotic', 'psychic', 'radiant'], { attack: PACT_WEAPON }),
  },
  { id: 'pact-of-the-chain', name: 'Pact of the Chain', text: 'Find Familiar without a spell slot, with special forms.', atWill: ['Find Familiar'], reason: "Give up one attack to let the familiar attack: roll that attack from the familiar's token." },
  info('pact-of-the-tome', 'Pact of the Tome', 1, 'Three cantrips and two level 1 Ritual spells from any class.', 'Add the spells you choose on the Spells tab.'),
  atWill('armor-of-shadows', 'Armor of Shadows', 1, 'Mage Armor'),
  { id: 'eldritch-mind', name: 'Eldritch Mind', text: 'Advantage on saves to keep Concentration.', mods: [{ target: 'concentration_adv', value: 1 }] },
  { ...agonizing, minLevel: 2, reason: OTHER_CANTRIP },
  info('devils-sight', "Devil's Sight", 2, 'You see normally in Dim Light and Darkness within 120 ft, magical or not.', 'The app does not know what you can see. Tell the GM.'),
  {
    id: 'eldritch-spear', name: 'Eldritch Spear', minLevel: 2, text: `${EB} reaches 30 ft further for each Warlock level.`, reason: OTHER_CANTRIP,
    spells: [{ id: 'eldritch-spear', name: 'Eldritch Spear', on: { name: EB }, rangeBonus: 'lv*30' }],
  },
  atWill('fiendish-vigor', 'Fiendish Vigor', 2, 'False Life', {
    text: 'Cast False Life without a spell slot, always with the highest roll: 12 Temporary HP.', status: 'ask',
    buttons: [button('fiendish-vigor', 'Fiendish Vigor (False Life)', 'action', { tempHp: '12' })], atWill: undefined,
  }),
  info('lessons-of-the-first-ones', 'Lessons of the First Ones', 2, 'One Origin feat of your choice.', 'Add the feat on the Features tab.'),
  atWill('mask-of-many-faces', 'Mask of Many Faces', 2, 'Disguise Self'),
  atWill('misty-visions', 'Misty Visions', 2, 'Silent Image'),
  atWill('otherworldly-leap', 'Otherworldly Leap', 2, 'Jump'),
  { ...repelling('2024'), minLevel: 2, reason: OTHER_CANTRIP },
  atWill('ascendant-step', 'Ascendant Step', 5, 'Levitate'),
  {
    id: 'eldritch-smite', name: 'Eldritch Smite', minLevel: 5, status: 'ask', text: 'Once per turn after a hit with the pact weapon, a Pact Magic slot adds 1d8 force damage plus 1d8 for each slot level, and knocks a Huge or smaller target Prone.',
    hits: [
      { id: 'eldritch-smite', name: 'Eldritch Smite', armed: true, oncePerTurn: true, attack: PACT_WEAPON, slotDice: { base: '2d8', perLevel: '1d8', pact: true }, type: 'force' },
      { id: 'eldritch-smite-prone', name: 'Eldritch Smite: Prone', needs: 'eldritch-smite', maxSize: 'H', condition: { name: 'Prone' } },
    ],
  },
  info('gaze-of-two-minds', 'Gaze of Two Minds', 5, 'Bonus Action: perceive through a willing creature you touch.', 'Ask the GM what it perceives.'),
  {
    id: 'gift-of-the-depths', name: 'Gift of the Depths', minLevel: 5, text: 'Breathe underwater, a Swim Speed equal to your Speed, and Water Breathing once each Long Rest without a slot.',
    mods: [{ target: 'swim_speed', value: 'speed' }], prepared: { 1: ['Water Breathing'] }, freeCasts: { 'Water Breathing': 1 },
  },
  info('investment-of-the-chain-master', 'Investment of the Chain Master', 5, 'Your familiar flies or swims 40 ft, uses your save DC, and attacks as your Bonus Action.', "Change these on the familiar's own sheet."),
  atWill('master-of-myriad-forms', 'Master of Myriad Forms', 5, 'Alter Self'),
  atWill('one-with-shadows', 'One with Shadows', 5, 'Invisibility', { text: 'In Dim Light or Darkness, cast Invisibility on yourself without a spell slot.', reason: 'The app does not know how bright it is.' }),
  { id: 'thirsting-blade', name: 'Thirsting Blade', minLevel: 5, text: 'Two attacks with the pact weapon when you take the Attack action.', attacks: 2 },
  atWill('whispers-of-the-grave', 'Whispers of the Grave', 7, 'Speak with Dead'),
  info('gift-of-the-protectors', 'Gift of the Protectors', 9, 'A creature named in your Book of Shadows drops to 1 HP instead of 0, once each Long Rest.', 'Set the HP to 1 by hand.'),
  {
    id: 'lifedrinker', name: 'Lifedrinker', minLevel: 9, status: 'ask', text: 'Once per turn a hit with the pact weapon deals 1d6 more necrotic, psychic or radiant damage, and you may spend a Hit Point Die to heal.',
    reason: 'Spend the Hit Point Die with the Rest window, then heal by hand.',
    hits: typedHits('lifedrinker', 'Lifedrinker', ['necrotic', 'psychic', 'radiant'], { attack: PACT_WEAPON, oncePerTurn: true, dice: '1d6' }),
  },
  atWill('visions-of-distant-realms', 'Visions of Distant Realms', 9, 'Arcane Eye'),
  { id: 'devouring-blade', name: 'Devouring Blade', minLevel: 12, text: 'Three attacks with the pact weapon instead of two.', attacks: 3 },
  info('witch-sight', 'Witch Sight', 15, 'Truesight within 30 ft.', 'The app does not know what you can see. Tell the GM.'),
];

const INVOCATIONS_2014: RuleOption[] = [
  agonizing,
  atWill('armor-of-shadows', 'Armor of Shadows', 2, 'Mage Armor'),
  atWill('beast-speech', 'Beast Speech', 2, 'Speak with Animals'),
  {
    id: 'beguiling-influence', name: 'Beguiling Influence', text: 'Proficiency in Deception and Persuasion.',
    mods: [{ target: 'skill_prof', value: 'deception' }, { target: 'skill_prof', value: 'persuasion' }],
  },
  info('book-of-ancient-secrets', 'Book of Ancient Secrets', 3, 'Pact of the Tome: rituals of any class in your Book of Shadows.', 'Add the rituals on the Spells tab.'),
  info('devils-sight', "Devil's Sight", 2, 'You see normally in darkness within 120 ft, magical or not.', 'The app does not know what you can see. Tell the GM.'),
  atWill('eldritch-sight', 'Eldritch Sight', 2, 'Detect Magic'),
  { id: 'eldritch-spear', name: 'Eldritch Spear', text: `${EB} has a range of 300 ft.`, spells: [{ id: 'eldritch-spear', name: 'Eldritch Spear', on: { name: EB }, rangeBonus: 180 }] },
  info('eyes-of-the-rune-keeper', 'Eyes of the Rune Keeper', 2, 'You can read all writing.', 'Used in conversation.'),
  atWill('fiendish-vigor', 'Fiendish Vigor', 2, 'False Life', {
    text: 'Cast False Life on yourself without a spell slot: 1d4 + 4 Temporary HP.', status: 'ask',
    buttons: [button('fiendish-vigor', 'Fiendish Vigor (False Life)', 'action', { tempHp: '1d4+4' })], atWill: undefined,
  }),
  info('gaze-of-two-minds', 'Gaze of Two Minds', 2, 'Action: perceive through a willing humanoid you touch.', 'Ask the GM what it perceives.'),
  atWill('mask-of-many-faces', 'Mask of Many Faces', 2, 'Disguise Self'),
  atWill('misty-visions', 'Misty Visions', 2, 'Silent Image'),
  repelling('2014'),
  oncePerRest('thief-of-five-fates', 'Thief of Five Fates', 2, 'Bane'),
  info('voice-of-the-chain-master', 'Voice of the Chain Master', 3, 'Pact of the Chain: speak and perceive through your familiar.', 'Used in conversation.'),
  oncePerRest('mire-the-mind', 'Mire the Mind', 5, 'Slow'),
  info('one-with-shadows', 'One with Shadows', 5, 'Action in dim light or darkness: invisible until you move or act.', 'The app does not know how bright it is. Add the Invisible condition by hand.'),
  oncePerRest('sign-of-ill-omen', 'Sign of Ill Omen', 5, 'Bestow Curse'),
  { id: 'thirsting-blade', name: 'Thirsting Blade', minLevel: 5, text: 'Pact of the Blade: two attacks when you take the Attack action.', attacks: 2 },
  oncePerRest('bewitching-whispers', 'Bewitching Whispers', 7, 'Compulsion'),
  oncePerRest('dreadful-word', 'Dreadful Word', 7, 'Confusion'),
  oncePerRest('sculptor-of-flesh', 'Sculptor of Flesh', 7, 'Polymorph'),
  atWill('ascendant-step', 'Ascendant Step', 9, 'Levitate'),
  oncePerRest('minions-of-chaos', 'Minions of Chaos', 9, 'Conjure Elemental'),
  atWill('otherworldly-leap', 'Otherworldly Leap', 9, 'Jump'),
  atWill('whispers-of-the-grave', 'Whispers of the Grave', 9, 'Speak with Dead'),
  {
    id: 'lifedrinker', name: 'Lifedrinker', minLevel: 12, text: 'Pact of the Blade: melee weapon hits deal more necrotic damage equal to your CHA modifier, at least 1.',
    hits: [{ id: 'lifedrinker', name: 'Lifedrinker', attack: PACT_WEAPON, flat: 'max(1,cha)', type: 'necrotic' }],
  },
  atWill('chains-of-carceri', 'Chains of Carceri', 15, 'Hold Monster', { reason: 'Pact of the Chain, and only against celestials, fiends and elementals, once each long rest for the same creature.' }),
  atWill('master-of-myriad-forms', 'Master of Myriad Forms', 15, 'Alter Self'),
  atWill('visions-of-distant-realms', 'Visions of Distant Realms', 15, 'Arcane Eye'),
  info('witch-sight', 'Witch Sight', 15, 'You see the true form of shapechangers and hidden creatures within 30 ft.', 'The app does not know what you can see. Tell the GM.'),
];

const invocations = (level: number, count: [number, number][], options: RuleOption[]): FeatureRule =>
  ask('eldritch-invocations', 'Eldritch Invocations', level, 'Choose pieces of forbidden lore. You learn more as you gain levels.', { choice: { label: 'Eldritch Invocations', count, options } });

const arcanum = (spellLevel: number, level: number): FeatureRule =>
  auto(`mystic-arcanum-${spellLevel}`, `Mystic Arcanum (level ${spellLevel})`, level, `One level ${spellLevel} spell that you cast without a slot once each Long Rest.`, {
    choice: { label: `Level ${spellLevel} spell`, count: 1, from: 'my-spells', spellLevel },
    chosenSpells: { freeCasts: 1 },
  });
const arcana = [arcanum(6, 11), arcanum(7, 13), arcanum(8, 15), arcanum(9, 17)];

const blessing = (level: number, nearbyFt?: number) =>
  auto('dark-ones-blessing', "Dark One's Blessing", level,
    `Temporary HP equal to your CHA modifier plus Warlock level when you reduce an enemy to 0 HP${nearbyFt ? `, or when someone else does within ${nearbyFt} ft of you` : ''}.`, {
    onKill: { tempHp: 'max(1,cha+lv)', nearbyFt },
  });
const luck = (edition: '2014' | '2024') =>
  ask('dark-ones-own-luck', "Dark One's Own Luck", 6, `Add 1d10 to a failed ability check or save. ${edition === '2024' ? 'CHA modifier uses each Long Rest' : 'Once each short or long rest'}.`, {
    pools: [{ id: 'res-dark-ones-luck', name: "Dark One's Own Luck", ...(edition === '2024' ? { max: 'max(1,cha)', reset: 'long_rest' } : { max: 1, reset: 'short_rest' }) }],
    reactions: (['save-failed', 'check-failed'] as const).map((on) => ({ id: `dark-ones-luck-${on}`, name: "Dark One's Own Luck", on, pool: 'res-dark-ones-luck', addDie: '1d10' })),
  });
const TYPES = ['acid', 'bludgeoning', 'cold', 'fire', 'lightning', 'necrotic', 'piercing', 'poison', 'psychic', 'radiant', 'slashing', 'thunder'];
const fiendishResilience = (text: string, list: string[], reason?: string) =>
  auto('fiendish-resilience', 'Fiendish Resilience', 10, text, {
    reason, choice: { label: 'Damage type', count: 1, list }, mods: [{ target: 'resist_add', value: '$choice' }],
  });
const HURL = 'res-hurl-through-hell';

export const warlock2024: ClassRules = {
  className: 'Warlock',
  edition: '2024',
  features: [
    invocations(1, [[1, 1], [2, 3], [5, 5], [7, 6], [9, 7], [12, 8], [15, 9], [18, 10]], INVOCATIONS_2024),
    spellcasting(1, 'Pact Magic'),
    ask('magical-cunning', 'Magical Cunning', 2, 'A 1-minute rite brings back half of your Pact Magic slots (rounded up). Once each Long Rest.', {
      pools: [{ id: 'res-magical-cunning', name: 'Magical Cunning', max: 1, reset: 'long_rest' }],
      buttons: [button('magical-cunning', 'Magical Cunning', 'none', { pool: 'res-magical-cunning', regainPact: [[2, 1], [11, 2], [20, 99]], note: 'It takes 1 minute' })],
    }),
    subclassChoice('Warlock Subclass', 3),
    asi(),
    auto('contact-patron', 'Contact Patron', 9, 'Contact Other Plane is always prepared, and needs no slot once each Long Rest.', {
      reason: 'You succeed on the save of that cast by yourself.',
      prepared: { 9: ['Contact Other Plane'] }, freeCasts: { 'Contact Other Plane': 1 },
    }),
    ...arcana,
    epicBoon(),
    auto('eldritch-master', 'Eldritch Master', 20, 'Magical Cunning brings back all of your Pact Magic slots.'),
  ],
  subclasses: [{
    names: ['Fiend Patron', 'The Fiend', 'Fiend'],
    features: [
      blessing(3, 10),
      auto('fiend-spells', 'Fiend Spells', 3, 'Spells that are always prepared.', {
        prepared: {
          3: ['Burning Hands', 'Command', 'Scorching Ray', 'Suggestion'], 5: ['Fireball', 'Stinking Cloud'],
          7: ['Fire Shield', 'Wall of Fire'], 9: ['Geas', 'Insect Plague'],
        },
      }),
      luck('2024'),
      fiendishResilience('After a Short or Long Rest, choose a damage type other than Force. You resist it.', TYPES),
      ask('hurl-through-hell', 'Hurl Through Hell', 14, 'Once per turn after a hit, the target makes a CHA save or takes 8d10 psychic damage (unless it is a Fiend) and is Incapacitated until the end of your next turn. Once each Long Rest, or again for a Pact Magic slot.', {
        reason: 'The target is gone until the end of your next turn. Hide its token if you like.',
        pools: [{ id: HURL, name: 'Hurl Through Hell', max: 1, reset: 'long_rest' }],
        hits: [{
          id: 'hurl-through-hell', name: 'Hurl Through Hell', armed: true, oncePerTurn: true, pool: HURL,
          save: { ability: 'cha', dc: '8+cha+pb', dice: '8d10', type: 'psychic', condition: 'Incapacitated', untilMyTurn: 'next-end' },
        }],
        buttons: [button('hurl-restore', 'Restore Hurl Through Hell', 'none', { anySlot: 'pact', when: [`empty:${HURL}`], regain: { pool: HURL, amount: 1 } })],
      }),
    ],
  }],
};

export const warlock2014: ClassRules = {
  className: 'Warlock',
  edition: '2014',
  features: [
    subclassChoice('Otherworldly Patron', 1),
    spellcasting(1, 'Pact Magic'),
    invocations(2, [[2, 2], [5, 3], [7, 4], [9, 5], [12, 6], [15, 7], [18, 8]], INVOCATIONS_2014),
    ask('pact-boon', 'Pact Boon', 3, 'Choose the gift of your patron.', {
      choice: {
        label: 'Pact Boon', count: 1,
        options: [
          info('pact-of-the-blade', 'Pact of the Blade', 3, 'Action: create a melee pact weapon. You are proficient with it, and it counts as magical.', 'Add the weapon on the Inventory tab.'),
          { id: 'pact-of-the-chain', name: 'Pact of the Chain', text: 'You know Find Familiar, with special forms. Give up one attack to let the familiar attack.', prepared: { 1: ['Find Familiar'] }, reason: "Roll the familiar's attack from its own token." },
          info('pact-of-the-tome', 'Pact of the Tome', 3, 'Three cantrips from any class.', 'Add the cantrips on the Spells tab.'),
        ],
      },
    }),
    asi(),
    ...arcana,
    ask('eldritch-master', 'Eldritch Master', 20, 'One minute with your patron brings back all Pact Magic slots. Once each long rest.', {
      pools: [{ id: 'res-eldritch-master', name: 'Eldritch Master', max: 1, reset: 'long_rest' }],
      buttons: [button('eldritch-master', 'Eldritch Master', 'none', { pool: 'res-eldritch-master', regainPact: 99, note: 'It takes 1 minute' })],
    }),
  ],
  subclasses: [{
    names: ['The Fiend', 'Fiend Patron', 'Fiend'],
    features: [
      blessing(1),
      manual('expanded-spells', 'Expanded Spell List', 1, 'More spells to choose from: Burning Hands, Command, Blindness/Deafness, Scorching Ray, Fireball, Stinking Cloud, Fire Shield, Wall of Fire, Flame Strike and Hallow.', 'Add those you learn on the Spells tab.'),
      luck('2014'),
      fiendishResilience('After a short or long rest, choose a damage type. You resist it.', [...TYPES, 'force'], 'Magical and silvered weapons ignore it. Correct that damage by hand.'),
      ask('hurl-through-hell', 'Hurl Through Hell', 14, 'After a hit, the target vanishes until the end of your next turn, and then takes 10d10 psychic damage unless it is a fiend. Once each long rest.', {
        reason: 'The damage is rolled at once. Hide the token until the end of your next turn, and take the damage back for a fiend.',
        pools: [{ id: HURL, name: 'Hurl Through Hell', max: 1, reset: 'long_rest' }],
        hits: [{ id: 'hurl-through-hell', name: 'Hurl Through Hell', armed: true, pool: HURL, dice: '10d10', type: 'psychic' }],
      }),
    ],
  }],
};
