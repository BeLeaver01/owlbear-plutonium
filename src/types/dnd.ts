import type { ReactionRule } from '../engine/featureTypes';

export type RulesetMode = 'both' | '2014' | '2024';
export type SourceEdition = '2014' | '2024' | 'homebrew';

export type AbilityKey = 'str' | 'dex' | 'con' | 'int' | 'wis' | 'cha';

export type SkillKey =
  | 'acrobatics'
  | 'animal handling'
  | 'arcana'
  | 'athletics'
  | 'deception'
  | 'history'
  | 'insight'
  | 'intimidation'
  | 'investigation'
  | 'medicine'
  | 'nature'
  | 'perception'
  | 'performance'
  | 'persuasion'
  | 'religion'
  | 'sleight of hand'
  | 'stealth'
  | 'survival';

export type ClassName =
  | 'Artificer'
  | 'Barbarian'
  | 'Bard'
  | 'Cleric'
  | 'Druid'
  | 'Fighter'
  | 'Monk'
  | 'Paladin'
  | 'Ranger'
  | 'Rogue'
  | 'Sorcerer'
  | 'Warlock'
  | 'Wizard';

export type DamageType =
  | 'acid'
  | 'bludgeoning'
  | 'cold'
  | 'fire'
  | 'force'
  | 'lightning'
  | 'necrotic'
  | 'piercing'
  | 'poison'
  | 'psychic'
  | 'radiant'
  | 'slashing'
  | 'thunder';

export type CreatureSize = 'T' | 'S' | 'M' | 'L' | 'H' | 'G';

export type AoeShape = 'sphere' | 'cone' | 'line' | 'cube' | 'cylinder';

export type PlayerVisibilityMode = 'bar_only' | 'missing_health' | 'status_label' | 'full';

export type EntityCategory =
  | 'monster'
  | 'spell'
  | 'item'
  | 'class'
  | 'race'
  | 'background'
  | 'feat'
  | 'optionalfeature'
  | 'condition'
  | 'table';

export interface BaseEntity5e {
  id: string;
  name: string;
  source: string;
  edition: SourceEdition;
  page?: number;
  isHomebrew?: boolean;
}

export interface AbilityScores {
  str: number;
  dex: number;
  con: number;
  int: number;
  wis: number;
  cha: number;
}

export interface AutoTriggerEffect {
  id: string;
  name: string;
  timing: 'on_hit' | 'on_cast' | 'start_of_turn' | 'end_of_turn';
  checkType: 'save' | 'ability_check' | 'contested_check';
  ability: AbilityKey;
  skill?: SkillKey;
  contestedBy?: {
    ability: AbilityKey;
    skill?: SkillKey;
  };
  dc: number;
  damageDice?: string;
  damageType?: DamageType;
  halfOnSuccess?: boolean;
  conditionOnFail?: string;
  conditionDuration?: number;
  repeatSaveEndOfTurn?: boolean;
  escapeActionCheck?: {
    ability: AbilityKey;
    skill?: SkillKey;
    dc: number;
  };
  notes?: string;
}

export type WeaponMasteryType = 'vex' | 'topple' | 'sap' | 'push' | 'slow' | 'graze' | 'cleave' | 'nick';

export interface ConditionalTargetBonus {
  creatureTypes: string[];
  extraDice: string;
  damageType?: DamageType;
  label: string;
}

export interface MonsterAction {
  id: string;
  name: string;
  category: 'action' | 'bonus' | 'reaction' | 'legendary' | 'trait';
  description: string;
  attackBonus?: number;
  attackType?: 'melee' | 'ranged' | 'spell';
  reachOrRange?: string;
  damageDice?: string;
  damageType?: DamageType;
  secondaryDamageDice?: string;
  secondaryDamageType?: DamageType;
  recharge?: string; // e.g., "5-6"
  multiattackRefs?: string[]; // names of actions rolled automatically
  saveAbility?: AbilityKey;
  saveDc?: number;
  halfOnSave?: boolean;
  aoe?: {
    shape: AoeShape;
    sizeFt: number;
  };
  autoTriggers?: AutoTriggerEffect[];
  /** A condition that lands with the hit itself, with no saving throw (common in 2024 stat blocks). */
  conditionOnHit?: { name: string; escapeDc?: number; rounds?: number; untilTurnOf?: TurnLimit; also?: string[] };
  /** The user picks one of these damage types; the first counts otherwise. */
  damageTypes?: DamageType[];
  ignoresCover?: boolean;
  uses?: {
    current: number;
    max: number;
    reset: 'short' | 'long' | 'turn' | 'recharge';
  };
  resourceId?: string;
  healDice?: string;
  tempHpDice?: string;
  isHeavyWeapon?: boolean;
  usesFinesseOrMental?: boolean;
  mastery?: WeaponMasteryType;
  mastered?: boolean;
  abilityModForGraze?: number;
  isLightWeapon?: boolean;
  conditionalTargetBonus?: ConditionalTargetBonus;
  /** What kind of attack this is, e.g. ["weapon", "melee", "str", "simple"], so features know when they apply. */
  tags?: string[];
  /** What a class feature button does beyond healing, saves and damage. */
  rule?: FeatureButtonRule;
}

/** The parts of a class feature button that depend on the character, already worked out as numbers. */
export interface FeatureButtonRule {
  id: string;
  poolCost?: number;
  /** A second use that is spent as well, such as one that comes back on a Long Rest. */
  alsoPool?: string;
  /** Spends a spell slot of this level instead of, or besides, the pool. */
  slotLevel?: number;
  /** Spends the lowest spell slot that is left; a Pact Magic slot with "pact". */
  anySlot?: boolean | 'pact';
  target?: 'self' | 'one' | 'many';
  maxTargets?: number;
  rangeFt?: number;
  /** The user types how much of the pool to spend; healing equals that amount. */
  askAmount?: boolean;
  /** Healing or Temp HP shared between the targets, up to half their maximum HP when `toHalf` is set. */
  share?: boolean;
  toHalf?: boolean;
  effect?: Omit<ActiveEffect, 'id' | 'enabled'> & { on: 'self' | 'targets' };
  endConditions?: string[];
  /** End only the first of these conditions instead of all of them. */
  endOne?: boolean;
  endEffect?: string;
  regain?: { poolId: string; amount: number };
  regainSlot?: number;
  overMax?: boolean;
  regainPact?: number;
  extraAction?: boolean;
  extraAttack?: boolean;
  /** One attack with the best weapon of this kind against every target. */
  strikeEach?: 'melee' | 'ranged';
  /** Opens the window for choosing a form. */
  opensForms?: boolean;
  alsoConditions?: string[];
  destroysCr?: number;
  attacks?: { action: MonsterAction; count: number };
  onlyTypes?: string[];
  /** Friendly creatures are left out of the area. */
  sparesAllies?: boolean;
  fromSelf?: boolean;
  oncePerTurn?: boolean;
  /** Left on creatures by a failed or successful save. */
  onFail?: ActiveEffect;
  onPass?: ActiveEffect;
  pushFt?: number;
  untilTurnOf?: AppliedCondition['untilTurnOf'];
  endsOnDamage?: boolean;
  /** Damage the target takes with no roll. */
  hits?: { dice: string; type: DamageType };
  /** The app cannot check this; it is shown as a reminder. */
  note?: string;
  addsTag?: string;
  /** Moves the spell's mark to the target. */
  movesMark?: string;
}

export interface Monster5e extends BaseEntity5e {
  category: 'monster';
  size: CreatureSize;
  type: string;
  alignment: string;
  ac: number;
  acNotes?: string;
  hp: number;
  hpFormula: string;
  speed: string;
  abilities: AbilityScores;
  saves?: Partial<Record<AbilityKey, number>>;
  skills?: Partial<Record<SkillKey, number>>;
  senses?: string;
  languages?: string;
  cr: string;
  xp: number;
  resist?: DamageType[];
  immune?: DamageType[];
  vulnerable?: DamageType[];
  conditionImmune?: string[];
  legendaryMax?: number;
  tokenUrl?: string;
  traits: MonsterAction[];
  actions: MonsterAction[];
  bonusActions?: MonsterAction[];
  reactions?: MonsterAction[];
  legendaryActions?: MonsterAction[];
  spellcasting?: {
    ability: AbilityKey;
    dc: number;
    attackBonus: number;
    spells: string[]; // spell names
    /** Spell level → number of slots, for creatures that cast from slots. */
    slots?: Record<number, number>;
    /** Lower-case spell name → uses per day ("1/Day each"). */
    dailyUses?: Record<string, number>;
  };
}

export interface SpellEffectGrant {
  name: string;
  targetScope: 'self' | 'targets';
  durationRounds?: number;
  modifiers: ActiveEffectModifier[];
  /** The caster's own bonus that counts only against the targets, which carry a mark (Hex, Hunter's Mark). */
  marks?: boolean;
  endsWhen?: ActiveEffect['endsWhen'];
  /** Things to spend while the spell lasts, such as orbiting spheres. The spell ends with the last one. */
  charges?: { name: string; count: number; perSlot?: number };
  reactions?: ReactionRule[];
}

/** One roll a spell makes: when it is cast, or later while it lasts. */
export interface SpellRoll {
  attackType?: 'melee' | 'ranged';
  attacks?: number;
  saveAbility?: AbilityKey;
  halfOnSave?: boolean;
  damageDice?: string;
  damageType?: DamageType;
  /** The caster picks one of these. */
  damageTypes?: DamageType[];
  damageAddsMod?: boolean;
  healDice?: string;
  healAddsMod?: boolean;
  /** Conditions that land with a hit, with no saving throw. */
  hitCondition?: { names: string[]; until?: 'start' | 'end' | 'next-end' };
}

/** What a spell lets its caster do again on later turns, without another slot. */
export interface SpellOption extends SpellRoll {
  name: string;
  cost: 'action' | 'bonus';
  rangeFt?: number;
  upcastDice?: string;
  conditionOnFail?: string;
  /** Uses one of the spell's charges. */
  spends?: boolean;
  endsSpell?: boolean;
  /** Moves the mark to another creature. */
  movesMark?: boolean;
}

/** Parts of a spell beyond a single roll when it is cast. */
export interface SpellExtras {
  damageTypes?: DamageType[];
  damageAddsMod?: boolean;
  hitCondition?: SpellRoll['hitCondition'];
  /** Attack rolls in one cast, and how many more for each slot level above the spell's own. */
  attacks?: number;
  attacksPerSlot?: number;
  /** A cantrip that makes one more attack at levels 5, 11 and 17 instead of rolling more dice. */
  cantripBeams?: boolean;
  tempHp?: string;
  tempHpPerSlot?: string;
  ignoresCover?: boolean;
  options?: SpellOption[];
}

export interface MapAuraOrZone {
  id: string;
  kind: 'aura' | 'zone';
  name: string;
  source: string;
  ownerTokenId: string;
  ownerActorId: string;
  ownerFaction: 'pc' | 'npc';
  origin?: { x: number; y: number }; // used when kind === 'zone'
  radiusFt: number;
  color: string;
  affects: 'allies' | 'enemies' | 'all';
  linkedConcentration?: string;
  passiveModifiers?: ActiveEffectModifier[];
  turnTrigger?: {
    timing: 'start_of_turn' | 'end_of_turn';
    saveAbility?: AbilityKey;
    saveDc: number;
    damageDice?: string;
    damageType?: DamageType;
    halfOnSave?: boolean;
    tempHpDice?: string;
    conditionOnFail?: string;
  };
}

export interface Spell5e extends BaseEntity5e, SpellExtras {
  category: 'spell';
  level: number; // 0 = cantrip
  school: 'Abjuration' | 'Conjuration' | 'Divination' | 'Enchantment' | 'Evocation' | 'Illusion' | 'Necromancy' | 'Transmutation';
  castingTime: string;
  range: string;
  components: string;
  duration: string;
  concentration: boolean;
  ritual: boolean;
  classes: ClassName[];
  subclassAccess?: string[]; // e.g. ["Light Domain", "Fiend Patron"]
  description: string;
  higherLevel?: string;
  attackType?: 'melee' | 'ranged';
  saveAbility?: AbilityKey;
  halfOnSave?: boolean;
  damageDice?: string;
  damageType?: DamageType;
  healDice?: string;
  /** Healing also adds the caster's spellcasting ability modifier. */
  healAddsMod?: boolean;
  upcastDice?: string;
  /** Slot levels needed for each upcastDice step (2 = "every two slot levels"). */
  upcastEvery?: number;
  /** Total cantrip dice at character levels 1, 5, 11 and 17, when the book lists them. */
  cantripDice?: Record<number, string>;
  aoe?: {
    shape: AoeShape;
    sizeFt: number;
  };
  conditionOnFail?: string;
  conditionDuration?: number;
  autoTriggers?: AutoTriggerEffect[];
  grantsEffect?: SpellEffectGrant;
  grantsAuraOrZone?: Omit<MapAuraOrZone, 'id' | 'ownerTokenId' | 'ownerActorId' | 'ownerFaction' | 'origin'>;
}

export type ItemCategory =
  | 'weapon'
  | 'armor'
  | 'shield'
  | 'gear'
  | 'consumable'
  | 'magic_item'
  | 'wondrous'
  | 'ring'
  | 'wand'
  | 'staff'
  | 'potion'
  | 'scroll'
  | 'tool';

export type ItemRarity = 'none' | 'common' | 'uncommon' | 'rare' | 'very rare' | 'legendary' | 'artifact';

export type ResourceResetType = 'short_rest' | 'long_rest' | 'dawn' | 'turn';

export interface ResourcePool {
  id: string;
  name: string;
  source: string;
  current: number;
  max: number;
  reset: ResourceResetType;
  scaleWithPb?: boolean;
  /** Uses that come back on a Short Rest when the pool itself refills on a Long Rest. */
  shortRestGain?: number;
}

export interface CombatToggleOption {
  id: string;
  label: string;
  source: string;
  kind:
    | 'gwm_2014'
    | 'sharpshooter_2014'
    | 'lucky_adv'
    | 'elven_accuracy'
    | 'sneak_attack'
    | 'divine_smite'
    | 'bonus_dice'
    | 'reckless'
    /** Carried out by the class feature engine; the id names the rule. */
    | 'feature'
    | 'custom';
  attackDelta?: number;
  damageDelta?: number;
  damageDice?: string;
  damageType?: DamageType;
  appliesTo?: 'all' | 'melee' | 'ranged' | 'spell';
  critDoubles?: boolean;
  grantsAdvantage?: boolean;
  usesResourceId?: string;
  autoResetAfterRoll?: boolean;
  conditionalTargetBonus?: ConditionalTargetBonus;
  enabled: boolean;
}

export interface ReactionPrompt {
  id: string;
  kind:
    | 'relentless_endurance'
    | 'stones_endurance'
    | 'halfling_lucky'
    | 'shield_spell'
    | 'absorb_elements'
    | 'counterspell'
    | 'uncanny_dodge'
    | 'deflect_attacks'
    | 'opportunity_attack'
    | 'legendary_resistance'
    /** Offered by a class feature; ruleId says which one. */
    | 'feature';
  ruleId?: string;
  /** The attack to roll again when a feature changes a miss. */
  retry?: { action: MonsterAction; targetTokenId: string; d20: number; otherD20?: number; total: number; ac: number; mode: 'normal' | 'adv' | 'dis' | 'ea'; offhand?: boolean };
  /** Hit points and effects from just before the damage, so it can be reduced afterwards. */
  before?: { hp: number; tempHp: number; hpAfter: number; effects: ActiveEffect[] };
  /** The creature that caused this, such as the attacker. */
  sourceTokenId?: string;
  /** Who an opportunity attack is made against. */
  targetTokenId?: string;
  /** Results of the spell, held back until everyone who could counter it has answered. */
  castId?: string;
  heldCommands?: GmCommand[];
  tokenId: string;
  actorId: string;
  actorName: string;
  title: string;
  description: string;
  resourceId?: string;
  incomingDamage?: number;
  damageType?: DamageType;
  attackLogId?: string;
  attackTotal?: number;
  targetAc?: number;
  spellPromptId?: string;
  spellName?: string;
  spellLevel?: number;
  casterTokenId?: string;
  promptId?: string;
  promptTargetTokenId?: string;
  requiredSlotLevel?: number;
  rollContext?: {
    expr: string;
    originalRollTotal: number;
    label: string;
  };
  resolved?: boolean;
  createdAt: number;
}

export interface ActiveEffectModifier {
  target:
    | 'ac'
    | 'ac_set'
    | 'attack_bonus'
    | 'damage_bonus'
    | 'save_bonus'
    | 'check_bonus'
    | 'spell_dc_bonus'
    | 'spell_attack_bonus'
    | 'initiative'
    | 'speed'
    | 'hp_max_per_level'
    | 'str_set'
    | 'dex_set'
    | 'con_set'
    | 'int_set'
    | 'wis_set'
    | 'cha_set'
    | 'str_add'
    | 'dex_add'
    | 'con_add'
    | 'int_add'
    | 'wis_add'
    | 'cha_add'
    | 'damage_reduction'
    | 'concentration_adv'
    | 'resist_add'
    | 'immune_add'
    | 'condition_immune_add'
    | 'advantage_on'
    | 'disadvantage_on'
    | 'crit_threshold'
    | 'pb_to_initiative'
    | 'pb_to_heavy_damage'
    | 'reroll_nat_1'
    | 'elven_accuracy'
    // Attacks made against this creature
    | 'attackers_adv'
    | 'attackers_dis'
    | 'attackers_no_adv'
    // Rolls
    | 'evasion'
    | 'skill_floor'
    | 'str_total_floor'
    | 'unskilled_bonus'
    | 'death_save_crit'
    | 'save_prof'
    | 'skill_prof'
    | 'skill_expert'
    | 'inspiration_die'
    // Weapons and movement
    | 'crit_dice'
    | 'damage_dice_floor'
    | 'offhand_ability_damage'
    | 'bonus_attack'
    | 'no_opportunity'
    | 'skill_with_str'
    | 'attunement_slots'
    | 'monk_die'
    | 'unarmed_die'
    | 'fly_speed'
    | 'climb_speed'
    | 'swim_speed'
    | 'extra_attacks'
    | 'spell_pierces_cover'
    // A creature that hits this one in melee takes this damage: "2d4 necrotic"
    | 'melee_thorns'
    /** 2 for Half Cover, 5 for Three-Quarters Cover. */
    | 'cover'
    /** Melee weapon attacks may use this ability. */
    | 'weapon_ability';
  value: number | string; // supports numbers, formulas like "+1d4", or tags like "fire"/"save_poison"
  /** The roll must carry every one of these tags, e.g. ["weapon", "str"]. Such modifiers never count in general totals. */
  only?: string[];
  /** What to call it in the log. */
  label?: string;
  /** At most once on each turn. */
  oncePerTurn?: boolean;
  /** Counts only against this creature (an actor id). */
  vs?: string;
  /** Highest score a "_add" modifier may raise an ability to. */
  cap?: number;
}

export interface Item5e extends BaseEntity5e {
  category: 'item';
  itemType: ItemCategory;
  rarity: ItemRarity;
  costGp: number;
  weightLb: number;
  reqAttune?: boolean;
  description: string;
  weapon?: {
    kind: 'simple' | 'martial';
    range: 'melee' | 'ranged';
    damageDice: string;
    damageType: DamageType;
    properties: string[]; // e.g., ["Finesse", "Light", "Versatile (1d10)"]
    /** Normal/long range in feet, e.g. "80/320" (also set on thrown weapons). */
    rangeFt?: string;
    magicBonus?: number;
    extraDamageDice?: string;
    extraDamageType?: DamageType;
    mastery?: WeaponMasteryType;
    conditionalTargetBonus?: ConditionalTargetBonus;
  };
  armor?: {
    kind: 'light' | 'medium' | 'heavy' | 'shield';
    baseAc: number;
    dexCap?: number; // undefined = full dex, 0 = no dex, 2 = max +2
    strReq?: number;
    stealthDisadv?: boolean;
    magicBonus?: number;
  };
  charges?: {
    max: number;
    recharge: string; // e.g. "1d6+1 dawn"
    linkedSpell?: string;
    costPerUse?: number;
  };
  consumableEffect?: {
    healDice?: string;
    damageDice?: string;
    damageType?: DamageType;
    linkedSpell?: string;
    condition?: string;
  };
  modifiers?: ActiveEffectModifier[];
}

export interface BuffPreset {
  id: string;
  name: string;
  durationRounds?: number;
  resourceId?: string;
  modifiers: ActiveEffectModifier[];
}

export interface Subclass5e {
  name: string;
  source: string;
  edition: SourceEdition;
  level: number;
  description: string;
  expandedSpells?: Record<number, string[]>;
  features: { level: number; name: string; description: string }[];
  modifiers?: ActiveEffectModifier[];
  resources?: Omit<ResourcePool, 'current'>[];
  toggles?: Omit<CombatToggleOption, 'enabled'>[];
  grantsActions?: MonsterAction[];
  buffPresets?: BuffPreset[];
}

export interface Class5e extends BaseEntity5e {
  category: 'class';
  className: ClassName;
  hitDie: number; // 6, 8, 10, 12
  primaryAbility: AbilityKey[];
  savingThrows: AbilityKey[];
  armorProficiencies: string[];
  weaponProficiencies: string[];
  skillChoices: { count: number; from: SkillKey[] };
  spellcastingType: 'none' | 'full' | 'half' | 'pact';
  spellcastingAbility?: AbilityKey;
  /** Ability minimums for multiclassing: every key in "all", and one key of each "any" group. */
  multiclassRequirement?: { all?: Partial<Record<AbilityKey, number>>; any?: Partial<Record<AbilityKey, number>> };
  description: string;
  features: { level: number; name: string; description: string }[];
  subclasses: Subclass5e[];
  startingEquipment: { label: string; items: string[]; goldGp?: number }[];
  modifiers?: ActiveEffectModifier[];
  resources?: Omit<ResourcePool, 'current'>[];
  toggles?: Omit<CombatToggleOption, 'enabled'>[];
  grantsActions?: MonsterAction[];
  buffPresets?: BuffPreset[];
}

export interface SpeciesSpellGrant {
  name: string;
  minLevel: number;
  freeUsesPerLr?: number;
}

export interface SpeciesAncestryChoice {
  id: string;
  label: string;
  resist?: DamageType;
  breathShape?: 'cone' | 'line';
  breathSizeFt?: number;
  innateSpells?: SpeciesSpellGrant[];
  grantsAction?: MonsterAction;
  resource?: Omit<ResourcePool, 'current'>;
  modifiers?: ActiveEffectModifier[];
}

export interface Race5e extends BaseEntity5e {
  category: 'race';
  size: CreatureSize;
  speed: number;
  abilityBonuses?: Partial<Record<AbilityKey, number>>;
  traits: string[];
  languages: string[];
  description: string;
  darkvision?: number;
  skills?: SkillKey[];
  resist?: DamageType[];
  modifiers?: ActiveEffectModifier[];
  grantsSpells?: SpeciesSpellGrant[];
  grantsActions?: MonsterAction[];
  resources?: Omit<ResourcePool, 'current'>[];
  ancestryChoices?: SpeciesAncestryChoice[];
}

export interface Background5e extends BaseEntity5e {
  category: 'background';
  skills: SkillKey[];
  /** Extra skills the player picks, when the background offers a choice. */
  skillChoices?: { count: number; from: SkillKey[] };
  tools?: string[];
  languages?: number;
  originFeat?: string; // 2024 XPHB Origin Feat
  startingGoldGp: number;
  equipment: string[];
  abilityOptions?: AbilityKey[];
  description: string;
}

export interface FeatPrerequisite {
  minLevel?: number;
  abilities?: Partial<Record<AbilityKey, number>>; // e.g., { str: 13 } -> STR >= 13
  abilitiesAny?: Partial<Record<AbilityKey, number>>; // e.g., { str: 13, dex: 13 } -> STR 13 OR DEX 13
  spellcasting?: boolean;
  armorProficiency?: string; // e.g., "heavy", "medium", "light"
  classes?: ClassName[];
  races?: string[];
  text: string;
}

export interface Feat5e extends BaseEntity5e {
  category: 'feat';
  featCategory: 'Origin' | 'General' | 'Fighting Style' | 'Epic Boon';
  prerequisite?: FeatPrerequisite;
  abilityIncrease?: Partial<Record<AbilityKey, number>>;
  repeatable?: boolean;
  description: string;
  grantsSpells?: string[];
  modifiers?: ActiveEffectModifier[];
  resources?: Omit<ResourcePool, 'current'>[];
  toggles?: Omit<CombatToggleOption, 'enabled'>[];
}

export interface Condition5e extends BaseEntity5e {
  category: 'condition';
  color: string;
  shortLabel: string;
  effects: string[];
  automationNotes: string;
}

export interface TableRow5e {
  min: number;
  max: number;
  result: string;
  lootGp?: number;
  itemRef?: string;
}

export interface Table5e extends BaseEntity5e {
  category: 'table';
  tableType: 'loot_individual' | 'loot_hoard' | 'wild_magic' | 'trinket' | 'encounter' | 'madness' | 'custom';
  crTier?: string;
  dice: string;
  rows: TableRow5e[];
}

export interface OptionalFeature5e extends BaseEntity5e {
  category: 'optionalfeature';
  featureType: string[]; // e.g., ['EI'] Invocations, ['MM'] Metamagic, ['MV:B'] Maneuver, ['FS'] Fighting Style
  prerequisite?: string;
  description: string;
  modifiers?: ActiveEffectModifier[];
  resources?: Omit<ResourcePool, 'current'>[];
  toggles?: Omit<CombatToggleOption, 'enabled'>[];
  grantsSpells?: string[];
}

export interface ActorOptionalFeatureEntry {
  featureId: string;
  name: string;
  featureType: string[];
  source: string;
  description: string;
  modifiers?: ActiveEffectModifier[];
}

export interface InstalledBookRecord {
  id: string;
  sourceCode: string;
  title: string;
  origin: 'srd' | 'open5e' | '5etools_mirror' | '5etools_local' | 'campaign_pack' | 'homebrew';
  license?: string;
  edition: SourceEdition;
  counts: Partial<Record<EntityCategory, number>>;
  totalCount: number;
  enabled: boolean;
  installedAt: number;
  slug?: string;
}

export type AnyEntity5e =
  | Monster5e
  | Spell5e
  | Item5e
  | Class5e
  | Race5e
  | Background5e
  | Feat5e
  | OptionalFeature5e
  | Condition5e
  | Table5e;

export interface BlocklistEntry {
  displayName: string;
  hash: string; // "*" for wildcard
  category: string; // "*" or EntityCategory
  source: string; // e.g., "XPHB", "XMM", "XDMG"
}

export interface BlocklistFile {
  fileType: 'content-blocklist';
  moduleVersion: string;
  blocklist: BlocklistEntry[];
}

export interface Currency {
  pp: number;
  gp: number;
  ep: number;
  sp: number;
  cp: number;
}

export interface InventoryItem {
  instanceId: string;
  itemId: string;
  name: string;
  itemType: ItemCategory;
  rarity: ItemRarity;
  quantity: number;
  weightLb: number;
  costGp: number;
  equipped: boolean;
  attuned: boolean;
  reqAttune?: boolean;
  mastered?: boolean;
  chargesCurrent?: number;
  chargesMax?: number;
  recharge?: string;
  linkedSpell?: string;
  weapon?: Item5e['weapon'];
  armor?: Item5e['armor'];
  consumableEffect?: Item5e['consumableEffect'];
  modifiers?: ActiveEffectModifier[];
  description?: string;
  grantedByDm?: boolean;
}

export interface ActorSpellEntry extends SpellExtras {
  /** Set while casting from a wand or scroll: the item pays instead of a slot. */
  paidByItemId?: string;
  spellId: string;
  name: string;
  level: number;
  school: Spell5e['school'];
  castingTime: string;
  range: string;
  concentration: boolean;
  ritual: boolean;
  prepared: boolean;
  grantedByDm?: boolean;
  freeUsesMax?: number;
  freeUsesCurrent?: number;
  freeUsesReset?: 'short_rest';
  /** Its free casts come from a class feature, and go when the feature does. */
  featureUses?: boolean;
  /** The class feature that keeps this spell prepared. */
  fromFeature?: string;
  /** Cast without spending a slot (monster "At Will" spells). */
  atWill?: boolean;
  attackType?: 'melee' | 'ranged';
  saveAbility?: AbilityKey;
  halfOnSave?: boolean;
  damageDice?: string;
  damageType?: DamageType;
  healDice?: string;
  healAddsMod?: boolean;
  upcastDice?: string;
  upcastEvery?: number;
  cantripDice?: Record<number, string>;
  aoe?: Spell5e['aoe'];
  conditionOnFail?: string;
  conditionDuration?: number;
  autoTriggers?: AutoTriggerEffect[];
  grantsEffect?: SpellEffectGrant;
  grantsAuraOrZone?: Spell5e['grantsAuraOrZone'];
  description: string;
}

export interface ActorFeatEntry {
  featId: string;
  name: string;
  featCategory: Feat5e['featCategory'];
  grantedByDm?: boolean;
  description: string;
  modifiers?: ActiveEffectModifier[];
  grantsSpells?: string[];
}

/** Ends at the start or end of a creature's turn. `next` skips the end of the turn it began on. */
export interface TurnLimit {
  actorId: string;
  at: 'start' | 'end';
  next?: boolean;
}

export interface ActiveEffect {
  id: string;
  name: string;
  source: string;
  durationRounds?: number;
  linkedConcentration?: string;
  enabled: boolean;
  modifiers: ActiveEffectModifier[];
  /** Ends after the next roll of this kind that it changes. "attacked" is an attack made against the creature. */
  once?: 'attack' | 'save' | 'check' | 'attacked';
  /** Ends early when this happens to the creature. */
  endsWhen?: 'incapacitated' | 'unconscious' | 'damaged' | 'no-temp-hp';
  /** The effect counts down on this creature's turns instead of its bearer's, e.g. "until your next turn". */
  untilTurnOf?: TurnLimit;
  /** Buttons the effect offers while it lasts, such as the healing of a protective spell. */
  buttons?: MonsterAction[];
  /** Reactions the bearer may use while it lasts. */
  reactions?: ReactionRule[];
  /** Uses that belong to the effect. It ends when they run out, and they go when it ends. */
  pool?: { id: string; name: string; max: number };
}

export interface AppliedCondition {
  name: string;
  /** Ends as soon as the creature takes damage. */
  endsOnDamage?: boolean;
  untilTurnOf?: TurnLimit;
  roundsRemaining?: number;
  sourceName?: string;
  repeatSave?: {
    ability: AbilityKey;
    dc: number;
    timing: 'start_of_turn' | 'end_of_turn';
  };
  escapeCheck?: {
    ability: AbilityKey;
    skill?: SkillKey;
    dc: number;
  };
}

export interface ClassLevel {
  className: ClassName;
  level: number;
  subclass?: string;
  hitDie: number;
  /** Saved from the class itself, so imported classes get the right spell slots. */
  spellcastingType?: Class5e['spellcastingType'];
}

export interface SpellSlotPool {
  level: number;
  max: number;
  current: number;
  isPact?: boolean;
}

export interface PolymorphBackup {
  originalName: string;
  originalAc: number;
  originalHp: number;
  originalMaxHp: number;
  originalTempHp: number;
  originalSize: CreatureSize;
  originalAbilities: AbilityScores;
  originalActions: MonsterAction[];
  originalSpeed: string;
  originalImage?: {
    url: string;
    width: number;
    height: number;
    mime: string;
    dpi: number;
  };
  mode: 'wild_shape' | 'polymorph' | 'custom';
  formName: string;
  formTokenUrl?: string;
  /**
   * 'form': the form has its own HP and extra damage carries over (2014).
   * 'own': the creature keeps its HP (2024 Wild Shape). 'temp': the form ends when its Temp HP run out (2024 Polymorph).
   */
  hpModel?: 'form' | 'own' | 'temp';
}

/** What a creature has used since its last turn began. Kept on the sheet so every window agrees. */
export interface TurnUsage {
  actionsUsed: number;
  extraActions: number;
  attacksLeft: number;
  bonusUsed: boolean;
  reactionUsed: boolean;
  nickUsed?: boolean;
  /** Rules already used, with the turn they were used on: "once per turn" also counts on other creatures' turns. */
  ruleTurns?: Record<string, string>;
}

export interface ActorSheet {
  id: string;
  name: string;
  kind: 'pc' | 'npc';
  ownerPlayerId?: string;
  summonOwnerId?: string;
  cover?: 'none' | 'half' | 'three_quarters';
  size: CreatureSize;
  type: string;
  alignment: string;
  sourceRef?: string;
  edition: SourceEdition;
  level: number;
  cr?: string;
  classes: ClassLevel[];
  race?: string;
  raceId?: string;
  speciesAncestry?: string;
  background?: string;
  speed: string;
  senses?: string;
  languages?: string;
  abilities: AbilityScores;
  hp: number;
  maxHp: number;
  tempHp: number;
  ac: number;
  acBaseOverride?: number;
  initiativeBonus?: number;
  proficiencyBonus: number;
  saveProficiencies: AbilityKey[];
  skillProficiencies: SkillKey[];
  skillExpertise: SkillKey[];
  saveBonuses?: Partial<Record<AbilityKey, number>>;
  skillBonuses?: Partial<Record<SkillKey, number>>;
  resist: DamageType[];
  immune: DamageType[];
  vulnerable: DamageType[];
  conditionImmune: string[];
  hitDice: { die: number; max: number; current: number };
  deathSaves: { successes: number; failures: number };
  actions: MonsterAction[];
  spells: ActorSpellEntry[];
  /** Fixed values printed in a monster's stat block. */
  spellDcOverride?: number;
  spellAttackOverride?: number;
  spellcastingAbility?: AbilityKey;
  spellSlots: SpellSlotPool[];
  /** Choices made for class features, by feature id: a fighting style, a damage type, skills. */
  featureChoices?: Record<string, string[]>;
  /** Rules of features from imported books. Built-in rules are looked up instead of saved. */
  importedRules?: import('../engine/featureTypes').ImportedRules[];
  feats: ActorFeatEntry[];
  optionalFeatures?: ActorOptionalFeatureEntry[];
  inventory: InventoryItem[];
  currency: Currency;
  activeEffects: ActiveEffect[];
  resources?: ResourcePool[];
  combatToggles?: CombatToggleOption[];
  conditions: AppliedCondition[];
  concentratingOn?: {
    spellName: string;
    targetTokenIds?: string[];
  };
  polymorph?: PolymorphBackup;
  legendaryMax?: number;
  legendaryCurrent?: number;
  turnUsage?: TurnUsage;
  /** Classes the GM allowed without meeting the ability requirement. */
  allowedMulticlass?: string[];
  /** Hit points that class features add to maxHp, so they can be updated when levels change. */
  featureHp?: number;
  tokenUrl?: string;
  notes?: string;
  updatedAt: number;
}

export interface PendingCheckTarget {
  tokenId: string;
  tokenName: string;
  ability: AbilityKey;
  skill?: SkillKey;
  dc: number;
  rolled?: boolean;
  d20?: number;
  modifier?: number;
  total?: number;
  passed?: boolean;
  /** Failed without a roll, so nothing can improve the roll. */
  autoFailed?: boolean;
  applied?: boolean;
  damageToApply?: number;
  damageType?: DamageType;
  conditionToApply?: string;
  conditionDuration?: number;
  isConcentration?: boolean;
  isDeathSave?: boolean;
  legendaryResistanceUsed?: boolean;
  /** Succeeds without a roll and takes no damage (Careful Spell, Sculpt Spells). */
  spared?: boolean;
  /** Spared, but still takes what a successful save leaves. */
  sparedHalf?: boolean;
  rollMode?: 'adv' | 'dis';
  /** A repeat save or escape check that ends this condition on a success. */
  endsConditionOnPass?: string;
  repeatSave?: AppliedCondition['repeatSave'];
}

export interface PendingCheckPrompt {
  id: string;
  title: string;
  sourceName: string;
  sourceTokenId?: string;
  checkType: 'save' | 'ability_check' | 'contested_check' | 'concentration' | 'death_save';
  dc: number;
  ability: AbilityKey;
  skill?: SkillKey;
  damageDice?: string;
  rolledDamage?: number;
  damageType?: DamageType;
  halfOnSuccess?: boolean;
  conditionOnFail?: string;
  conditionDuration?: number;
  targets: PendingCheckTarget[];
  createdAt: number;
  resolved?: boolean;
  hideDc?: boolean;
  blindRoll?: boolean;
  conditionEndsOnDamage?: boolean;
  /** Conditions that come with conditionOnFail. */
  alsoOnFail?: string[];
  /** Creatures up to this Challenge Rating are destroyed by a failed save. */
  destroysCr?: number;
  conditionUntilTurnOf?: AppliedCondition['untilTurnOf'];
  /** Effects a failed save leaves on the target. */
  effectOnFail?: ActiveEffect;
  effectOnPass?: ActiveEffect;
  pushOnFailFt?: number;
  requestedByDm?: boolean;
  repeatSaveTiming?: 'start_of_turn' | 'end_of_turn';
  /** This copy had its hidden DC and results removed before it was sent to players. */
  redacted?: boolean;
}

export interface DiceDieResult {
  sides: number;
  value: number;
  kept: boolean;
  exploded?: boolean;
  crit?: boolean;
  fumble?: boolean;
}

export interface DiceGroupResult {
  sides: number;
  count: number;
  expression: string;
  dice: DiceDieResult[];
  subtotal: number;
  damageType?: string;
  sign: 1 | -1;
}

export interface VirtualDiceRoll {
  id: string;
  command: string;
  label: string;
  actorName: string;
  actorId?: string;
  groups: DiceGroupResult[];
  flatModifier: number;
  total: number;
  breakdownText: string;
  damageByType: Record<string, number>;
  dc?: number;
  passed?: boolean;
  isCrit?: boolean;
  isFumble?: boolean;
  mode?: 'normal' | 'adv' | 'dis' | 'ea';
  targetName?: string;
  timestamp: number;
}

export interface CombatLogEntry {
  id: string;
  timestamp: number;
  actorName: string;
  actorTokenId?: string;
  kind: 'attack' | 'multiattack' | 'spell' | 'save' | 'check' | 'damage' | 'heal' | 'condition' | 'dice' | 'system' | 'concentration';
  title: string;
  body: string;
  roll?: VirtualDiceRoll;
  attackSummary?: {
    targetTokenId: string;
    targetName: string;
    targetAc: number;
    attackTotal: number;
    attackD20: number;
    isCrit: boolean;
    isFumble: boolean;
    hit: boolean;
    damageTotal: number;
    damageType: DamageType;
    damageDice: string;
    applied?: boolean;
    grazeApplied?: boolean;
    /** What kind of attack it was, for reactions that only stop some. */
    tags?: string[];
    blockedByShield?: boolean;
    /** Damage by type, so each part meets its own resistance. */
    parts?: DamagePart[];
    conditionOnHit?: AppliedCondition;
  };
  undoSnapshot?: {
    tokenId: string;
    actorId: string;
    prevHp: number;
    prevTempHp: number;
    prevConditions: AppliedCondition[];
    prevConcentratingOn?: { spellName: string; targetTokenIds?: string[] };
    prevDeathSaves?: { successes: number; failures: number };
    /** HP and Temp HP right after the change, so undoing an older entry keeps newer damage. */
    nextHp?: number;
    nextTempHp?: number;
    /** Conditions this change added and removed. */
    addedConditions?: string[];
    removedConditions?: AppliedCondition[];
    /** The whole sheet in saved form, kept when the change also ended a transformation. */
    prevSheet?: unknown;
    undone?: boolean;
  };
  pendingPromptId?: string;
  isHidden?: boolean;
  /** Text for players when the full text would give away a monster's exact HP. */
  publicBody?: string;
}

export interface DamagePart {
  amount: number;
  type: DamageType;
}

/** A change to a creature that only the GM's window may make. Players' windows send these as requests. */
export type GmCommand =
  | { op: 'damage'; tokenId: string; amount: number; damageType: DamageType; parts?: DamagePart[]; isAttack?: boolean; attackTags?: string[]; isCrit?: boolean; logId?: string; condition?: AppliedCondition; sourceTokenId?: string }
  | { op: 'heal'; tokenId: string; amount: number; toHalf?: boolean }
  | { op: 'temp_hp'; tokenId: string; amount: number }
  | { op: 'end_effects'; tokenId: string; ids: string[] }
  | { op: 'end_conditions'; tokenId: string; names: string[] }
  /** Marks a once-per-turn rule as used on this turn. */
  | { op: 'rule_used'; tokenId: string; ruleId: string; turn: string }
  /** Lets the GM's window carry out a reaction to a roll whose DC the player may not see. */
  | { op: 'resolve_reaction'; reactionId: string }
  | { op: 'effects'; tokenId: string; effects: ActiveEffect[] }
  | { op: 'condition'; tokenId: string; condition: AppliedCondition; logId?: string }
  | { op: 'move'; tokenId: string; position: { x: number; y: number } }
  | { op: 'roll_prompt'; promptId: string; tokenId: string }
  | { op: 'cancel_prompt'; promptId: string }
  | { op: 'end_concentration'; actorId: string; spellName: string }
  | { op: 'end_turn'; tokenId: string };

/** Something a player tried that a rule blocks, waiting for the GM to allow or refuse it. */
export interface OverrideRequest {
  id: string;
  playerId: string;
  actorId: string;
  actorName: string;
  label: string;
  reasons: string[];
  intent:
    | { kind: 'attack'; tokenId: string; action: MonsterAction; mode: 'normal' | 'adv' | 'dis'; targetIds: string[] }
    | { kind: 'spell'; tokenId: string; spell: ActorSpellEntry; slotLevel: number; targetIds: string[]; origin?: { x: number; y: number }; damageType?: DamageType }
    | { kind: 'ability'; tokenId: string; action: MonsterAction; targetIds: string[]; amount?: number; damageType?: DamageType }
    | { kind: 'multiclass'; className: string };
  createdAt: number;
}

export interface RoomSettings {
  ruleset: RulesetMode;
  mirrorUrl: string;
  playerVisibilityMode: PlayerVisibilityMode;
  metricMode: boolean;
  streamerMode: boolean;
  autoTargetOnSelect: boolean;
  autoRollMultiattack: boolean;
  turnChimeEnabled?: boolean;
  autoRollNpcSaves?: boolean;
  alertChimeEnabled?: boolean;
  /** 'auto' applies damage and failed saves at once (with Undo); 'confirm' waits for the GM. */
  damageMode?: 'auto' | 'confirm';
  /** Players are stopped by range, slot, action and multiclass limits until the GM allows it. */
  enforceLimits?: boolean;
  paused: boolean;
  pausedBy?: string;
  pausedAt?: number;
  lockedBeforePause?: Record<string, boolean>;
  blocklist: BlocklistFile;
  syncedBooks?: {
    mirrorUrl?: string;
    open5eSlugs?: string[];
    bookCodes?: string[];
  };
}

export interface CombatState {
  active: boolean;
  round: number;
  turnIndex: number;
  order: {
    tokenId: string;
    name: string;
    initiative: number;
    dexMod: number;
    isLairAction?: boolean;
    label?: string;
  }[];
  targetsByPlayer: Record<string, string[]>; // playerId -> targeted tokenIds
}

export interface JournalEntry {
  id: string;
  title: string;
  category: 'handout' | 'lore' | 'encounter' | 'npc' | 'loot';
  content: string; // supports 5e.tools tags {@creature Goblin}, {@spell Fireball}
  sharedWithPlayers: boolean;
  updatedAt: number;
}

export interface CharacterVaultEntry {
  id: string;
  name: string;
  subtitle: string;
  level: number;
  classSummary: string;
  race?: string;
  ownerPlayerId?: string;
  edition: SourceEdition;
  sheet: ActorSheet;
  updatedAt: number;
}

export interface HomebrewPack {
  id: string;
  name: string;
  sourceCode: string;
  author?: string;
  version?: string;
  entities: AnyEntity5e[];
  importedAt: number;
}

export interface TokenVisualPayload {
  tokenId: string;
  actorId: string;
  name: string;
  kind: 'pc' | 'npc';
  hp: number;
  maxHp: number;
  tempHp: number;
  ac: number;
  size: CreatureSize;
  initiative?: number;
  concentrating?: boolean;
  conditions: string[];
  isActiveTurn: boolean;
  isTargeted: boolean;
  ownerPlayerId?: string;
}

export interface SceneTokenItem {
  id: string;
  name: string;
  imageUrl: string;
  position: { x: number; y: number };
  scale: { x: number; y: number };
  width: number;
  height: number;
  layer: 'CHARACTER' | 'MOUNT' | 'PROP' | 'ATTACHMENT' | 'DRAWING';
  visible: boolean;
  locked: boolean;
  attachedTo?: string;
  createdUserId?: string;
  metadata: Record<string, unknown>;
}

export interface ActiveAoeTemplate {
  id: string;
  shape: AoeShape;
  sizeFt: number;
  origin: { x: number; y: number }; // px in battlemap coordinates
  color: string;
  label: string;
  spellName?: string;
  targetTokenIds: string[];
}

export interface FloatingToast {
  id: string;
  tokenId: string;
  text: string;
  color: 'red' | 'green' | 'amber' | 'cyan' | 'purple';
  createdAt: number;
}

export interface PartyPlayerInfo {
  id: string;
  name: string;
  role: 'GM' | 'PLAYER';
  color: string;
}

export interface SavedEncounter {
  id: string;
  name: string;
  partySize: number;
  partyLevel: number;
  ruleset: '2014' | '2024';
  entries: {
    monsterId: string;
    name: string;
    cr: string;
    count: number;
    rollHp?: boolean;
  }[];
  updatedAt: number;
}

export interface PendingMapPlacement {
  kind: 'aoe' | 'zone';
  shape: ActiveAoeTemplate['shape'];
  sizeFt: number;
  label: string;
  color: string;
  casterTokenId?: string;
  spell?: ActorSpellEntry;
  slotLevel?: number;
  /** A monster action or class ability with an area, used once the point is chosen. */
  action?: MonsterAction;
}

export interface CampaignBackupFile {
  schemaVersion: number;
  exportedAt: number;
  vault: CharacterVaultEntry[];
  encounters: SavedEncounter[];
  journals: JournalEntry[];
  settings?: Partial<RoomSettings>;
}
