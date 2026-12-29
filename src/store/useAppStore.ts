import { create } from 'zustand';
import type {
  AbilityKey,
  AppliedCondition,
  ActiveAoeTemplate,
  ActiveEffect,
  ActorSheet,
  CombatLogEntry,
  CombatState,
  CombatToggleOption,
  FloatingToast,
  GmCommand,
  JournalEntry,
  MapAuraOrZone,
  OptionalFeature5e,
  OverrideRequest,
  PartyPlayerInfo,
  PendingCheckPrompt,
  PendingMapPlacement,
  ReactionPrompt,
  ResourcePool,
  RoomSettings,
  SavedEncounter,
  SceneTokenItem,
  SkillKey,
  VirtualDiceRoll,
  CharacterVaultEntry,
  DamagePart,
  DamageType,
  Monster5e,
  MonsterAction,
  ActorSpellEntry,
  Spell5e,
  Feat5e,
  Item5e,
} from '../types/dnd';
import {
  decodeActorMetadata,
  DEFAULT_ROOM_SETTINGS,
  encodeActorMetadata,
  measureJsonBytes,
  SCENE_COMBAT_KEY,
  validateRoomMetadataBudget,
} from '../obr/metadata';
import { togglePauseState, canUserAct } from '../obr/pauseManager';
import { generateSvgTokenDataUrl, getHostedTokenUrl, sizeToGridCells } from '../obr/svgTokenGenerator';
import {
  monsterToActorSheet,
  applyPolymorph,
  restoreTransformation,
  buildCharacterFromWizard,
} from '../rules/characterBuilders';
import { canEditActor, formatPromptTitleForRole } from '../rules/permissions';
import {
  SRD_MONSTERS,
  SRD_SPELLS,
  SRD_ITEMS,
  SRD_FEATS,
  SRD_OPTIONAL_FEATURES,
  SRD_RACES,
  SRD_CLASSES,
  SRD_BACKGROUNDS,
} from '../data/srd';
import { buildSummonActor } from '../data/srd/summons';
import { enrichMagicItemAutomation, enrichSpellAutomation } from '../data/automationParsers';
import {
  applyConditionToActor,
  applyDamageToActor,
  applyHealToActor,
  buildTurnTransitionChecks,
  removeConditionFromActor,
  resolveAttackAction,
  resolveSpellCast,
  rollTargetInPrompt,
} from '../features/combat/combatEngine';
import { executeAvraeCommand, rollDiceExpression } from '../features/dice/avraeParser';
import {
  abilityMod,
  getEffectiveAbilities,
  getInitiativeModifier,
  collectActiveModifiers,
  endAtTurn,
  getD20Rules,
  getSpellSaveDc,
  crValue,
  resetActorResources,
  tickActiveEffectsRound,
  usedUpEffects,
} from '../rules/actorMath';
import { buildWeaponActionsFromInventory, item5eToInventory, recalculateActorAc, spendChargeOrConsume, toggleWeaponMastered } from '../rules/inventoryEngine';
import { spellToActorEntry, grantSpellAsDm, getSpellSlotsForClassLevels } from '../rules/spellClassRules';
import { applyFeatToActor } from '../rules/featPrereqRules';
import { applyOptionalFeatureToActor, removeOptionalFeatureFromActor } from '../rules/optionalFeatureRules';
import { applyClassFeatures } from '../rules/classFeatures';
import { missingMulticlassRequirements } from '../rules/multiclassRules';
import { applyLevelUpToActor, type LevelUpInput } from '../rules/levelUpEngine';
import {
  areLimitsEnforced,
  bestMeleeAttack,
  strongestAttack,
  canReact,
  cannotActReason,
  checkAttackRange,
  costOfAction,
  costOfSpell,
  findOpportunityAttacks,
  gapFtBetween,
  getTurnUsage,
  isTrackedInCombat,
  isWithinSpellRange,
  missingSlotReason,
  spellRangeFt,
  spendTurnCost,
  type ActionCost,
} from '../rules/turnRules';
import { armedRules } from '../engine/attackRules';
import { featureAuras, withAuras, withoutAuras } from '../engine/auraRules';
import { compileFeatures, meets, resolveAmount, resolveModifier, unarmedStrike } from '../engine/compileFeatures';
import { checkReactionTrigger, failureOffers, helperOffers, reactionPrompt, reactionRule, reactionsFor } from '../engine/reactionRules';
import { missingPreparedSpells, syncFeatures } from '../engine/syncFeatures';
import {
  addEffectPools, endSpentEffects, markOn, slotSteps, spellAttackAction, spellAttackCount, spreadAttacks, upcastDice,
} from '../engine/spellEffects';
import { damageRng, planCast } from '../engine/spellRules';
import { runFeatureReaction } from './featureReactions';
import { playAlertChime, playTurnChime } from '../rules/turnChime';
import {
  DEFAULT_PX_PER_5FT,
  distanceFtBetweenTokens,
  evaluateAurasForTurn,
  findFreePosition,
  getAuraSaveBonusForToken,
  pushTokenPositionAway,
} from '../rules/spatialEngine';
import {
  saveCharacterToVault,
  deleteCharacterFromVault,
  ensureSeeded,
  listVaultCharacters,
  listJournals,
  saveJournal,
  listEncounters,
  saveEncounter,
  deleteEncounter,
  findSpellsByName,
} from '../data/db';
import OBR from '@owlbear-rodeo/sdk';
import {
  liveApplyPauseLocks,
  liveBindActorToToken,
  liveBroadcastEvent,
  liveClearAoeTemplates,
  liveMoveToken,
  livePatchActor,
  livePersistActor,
  liveSendGmCommand,
  livePersistActors,
  livePersistRoomSettings,
  livePersistSceneCombat,
  livePlaceAoeTemplate,
  liveSpawnTokens,
  liveUpdateTokenImage,
  notifyObrAlert,
  updateActionBadge,
  type LiveBroadcastEvent,
} from '../obr/liveBridge';
import {
  isSecretPrompt,
  logForPlayers,
  mergeLogVersions,
  mergePromptVersions,
  mergeSessionSnapshot,
  redactPromptForPlayers,
  resolveLiveOwnerId,
} from '../obr/liveSync';
import { computeTokenOverlayPlan, countShapesForDescriptor } from '../obr/localOverlayRenderer';

export type ActivePerspective = 'GM' | 'player-aldric' | 'player-lyra';
export type ModalTab = 'bookshelf' | 'compendium' | 'charactermancer' | 'vault' | 'blocklist' | 'dm_tools' | 'settings';
export type SceneId = 'scene-dragon-lair' | 'scene-tavern-ambush' | 'scene-v13-arena' | 'scene-empty';

export const DEFAULT_PARTY_PLAYERS: PartyPlayerInfo[] = [
  { id: 'GM', name: 'GM', role: 'GM', color: '#f59e0b' },
  { id: 'player-aldric', name: 'Aldric Player', role: 'PLAYER', color: '#38bdf8' },
  { id: 'player-lyra', name: 'Lyra Player', role: 'PLAYER', color: '#a855f7' },
];

export interface SceneSnapshot {
  id: SceneId;
  name: string;
  ready: boolean;
  tokens: SceneTokenItem[];
  actors: Record<string, ActorSheet>;
  combat: CombatState;
  aoeTemplates: ActiveAoeTemplate[];
  mapAuras?: MapAuraOrZone[];
  lockedBeforePause?: Record<string, boolean>;
}

export interface ObrDiagnosticsStats {
  roomMetaBytes: number;
  roomMetaQuotaBytes: number;
  roomMetaStatus: 'ok' | 'warn' | 'exceeded';
  sceneMetaBytes: number;
  localOverlayCount: number;
  batchWriteCount: number;
}

function makeBaseParty() {
  const aldric: ActorSheet = {
    id: 'actor-aldric',
    name: 'Aldric',
    kind: 'pc',
    ownerPlayerId: 'player-aldric',
    size: 'M',
    type: 'Humanoid',
    alignment: 'Lawful Good',
    edition: '2024',
    level: 5,
    classes: [{ className: 'Paladin', level: 5, subclass: 'Oath of Vengeance', hitDie: 10 }],
    race: 'Human',
    background: 'Soldier',
    speed: '30 ft',
    languages: 'Common, Celestial',
    abilities: { str: 18, dex: 10, con: 14, int: 10, wis: 12, cha: 16 },
    hp: 38,
    maxHp: 44,
    tempHp: 6,
    ac: 18,
    proficiencyBonus: 3,
    saveProficiencies: ['wis', 'cha'],
    skillProficiencies: ['athletics', 'intimidation', 'persuasion', 'religion'],
    skillExpertise: [],
    resist: [],
    immune: [],
    vulnerable: [],
    conditionImmune: [],
    hitDice: { die: 10, max: 5, current: 5 },
    deathSaves: { successes: 0, failures: 0 },
    actions: [
      { id: 'act-ald-multi', name: 'Extra Attack (2× Longsword)', category: 'action', multiattackRefs: ['+1 Longsword', '+1 Longsword'], description: '2 attacks with the +1 Longsword (Auto-Roll Multiattack)' },
      { id: 'act-ald-sword', name: '+1 Longsword', category: 'action', attackBonus: 8, attackType: 'melee', reachOrRange: '5 ft', damageDice: '1d8+5', damageType: 'slashing', description: '+8 to hit, 1d8+5 slashing (+1 Magic)' },
      { id: 'act-ald-smite', name: 'Divine Smite', category: 'bonus', attackBonus: 8, attackType: 'melee', damageDice: '2d8', damageType: 'radiant', description: 'Adds +2d8 Radiant holy power on a hit' },
      {
        id: 'act-ald-shove',
        name: 'Shield Bash (Shove)',
        category: 'action',
        attackBonus: 8,
        attackType: 'melee',
        damageDice: '1d4+4',
        damageType: 'bludgeoning',
        autoTriggers: [{ id: 'trig-shield-bash', name: 'Topple (Shield Bash)', timing: 'on_hit', checkType: 'save', ability: 'str', dc: 15, conditionOnFail: 'Prone', notes: 'Falls Prone on a failed STR Save' }],
        description: 'Shield slam: forces a DC 15 STR Save or the target falls Prone',
      },
    ],
    spells: [
      spellToActorEntry(SRD_SPELLS.find((s) => s.name === 'Bless')!),
      spellToActorEntry(SRD_SPELLS.find((s) => s.name === 'Cure Wounds')!),
      spellToActorEntry(SRD_SPELLS.find((s) => s.name === 'Command')!),
      spellToActorEntry(SRD_SPELLS.find((s) => s.name === 'Hold Person')!),
    ],
    spellcastingAbility: 'cha',
    spellSlots: getSpellSlotsForClassLevels([{ className: 'Paladin', level: 5, hitDie: 10 }]),
    feats: [],
    inventory: [
      item5eToInventory(SRD_ITEMS.find((i) => i.name === '+1 Longsword')!, 1, { equipped: true }),
      item5eToInventory(SRD_ITEMS.find((i) => i.name === 'Chain Mail')!, 1, { equipped: true }),
      item5eToInventory(SRD_ITEMS.find((i) => i.name === 'Shield')!, 1, { equipped: true }),
      item5eToInventory(SRD_ITEMS.find((i) => i.name === 'Cloak of Protection')!, 1, { equipped: false, attuned: false }),
      item5eToInventory(SRD_ITEMS.find((i) => i.name === 'Potion of Healing')!, 2),
    ],
    currency: { pp: 0, gp: 185, ep: 0, sp: 4, cp: 0 },
    activeEffects: [
      { id: 'eff-bless', name: 'Bless (+1d4)', source: 'Lyra', durationRounds: 8, enabled: true, modifiers: [{ target: 'attack_bonus', value: '+1d4' }, { target: 'save_bonus', value: '+1d4' }] },
    ],
    conditions: [],
    updatedAt: Date.now(),
  };
  aldric.ac = recalculateActorAc(aldric);

  const lyraBase: ActorSheet = {
    id: 'actor-lyra',
    name: 'Lyra',
    kind: 'pc',
    ownerPlayerId: 'player-lyra',
    size: 'M',
    type: 'Humanoid',
    alignment: 'Chaotic Good',
    edition: '2024',
    level: 5,
    classes: [{ className: 'Wizard', level: 5, subclass: 'Evoker', hitDie: 6 }],
    race: 'Elf',
    background: 'Sage',
    speed: '30 ft',
    senses: 'Darkvision 60 ft',
    languages: 'Common, Elvish, Draconic',
    abilities: { str: 8, dex: 16, con: 14, int: 18, wis: 12, cha: 10 },
    hp: 32,
    maxHp: 32,
    tempHp: 0,
    ac: 13,
    proficiencyBonus: 3,
    saveProficiencies: ['int', 'wis'],
    skillProficiencies: ['arcana', 'history', 'investigation', 'perception'],
    skillExpertise: [],
    resist: [],
    immune: [],
    vulnerable: [],
    conditionImmune: [],
    hitDice: { die: 6, max: 5, current: 5 },
    deathSaves: { successes: 0, failures: 0 },
    actions: [
      { id: 'act-lyra-staff', name: 'Quarterstaff', category: 'action', attackBonus: 2, attackType: 'melee', damageDice: '1d6-1', damageType: 'bludgeoning', description: 'Quarterstaff' },
    ],
    spells: [
      spellToActorEntry(SRD_SPELLS.find((s) => s.name === 'Fire Bolt')!),
      spellToActorEntry(SRD_SPELLS.find((s) => s.name === 'Shield')!),
      spellToActorEntry(SRD_SPELLS.find((s) => s.name === 'Magic Missile')!),
      spellToActorEntry(SRD_SPELLS.find((s) => s.name === 'Misty Step')!),
      spellToActorEntry(SRD_SPELLS.find((s) => s.name === 'Hold Person')!),
      spellToActorEntry(SRD_SPELLS.find((s) => s.name === 'Web')!),
      spellToActorEntry(SRD_SPELLS.find((s) => s.name === 'Fireball')!),
      spellToActorEntry(SRD_SPELLS.find((s) => s.name === 'Counterspell')!),
    ],
    spellcastingAbility: 'int',
    spellSlots: getSpellSlotsForClassLevels([{ className: 'Wizard', level: 5, hitDie: 6 }]),
    feats: [],
    inventory: [
      item5eToInventory(SRD_ITEMS.find((i) => i.name === 'Wand of Magic Missiles')!, 1, { equipped: true }),
      item5eToInventory(SRD_ITEMS.find((i) => i.name === 'Potion of Greater Healing')!, 1),
      item5eToInventory(SRD_ITEMS.find((i) => i.name === 'Bag of Holding')!, 1),
    ],
    currency: { pp: 0, gp: 240, ep: 0, sp: 0, cp: 0 },
    activeEffects: [],
    conditions: [],
    concentratingOn: { spellName: 'Hold Person' },
    updatedAt: Date.now(),
  };
  const lyra = applyFeatToActor(lyraBase, SRD_FEATS.find((f) => f.id === 'feat-war-caster-2014')!);

  const vex: ActorSheet = {
    id: 'actor-vex',
    name: 'Vex',
    kind: 'pc',
    ownerPlayerId: 'player-aldric',
    size: 'M',
    type: 'Humanoid',
    alignment: 'Chaotic Neutral',
    edition: '2024',
    level: 5,
    classes: [{ className: 'Rogue', level: 5, subclass: 'Assassin', hitDie: 8 }],
    race: 'Halfling',
    background: 'Criminal',
    speed: '30 ft',
    abilities: { str: 10, dex: 18, con: 14, int: 12, wis: 12, cha: 14 },
    hp: 38,
    maxHp: 38,
    tempHp: 0,
    ac: 16,
    proficiencyBonus: 3,
    saveProficiencies: ['dex', 'int'],
    skillProficiencies: ['acrobatics', 'deception', 'perception', 'sleight of hand', 'stealth'],
    skillExpertise: ['stealth', 'perception'],
    resist: [],
    immune: [],
    vulnerable: [],
    conditionImmune: [],
    hitDice: { die: 8, max: 5, current: 5 },
    deathSaves: { successes: 0, failures: 0 },
    actions: [
      { id: 'act-vex-rapier', name: 'Rapier + Sneak Attack', category: 'action', attackBonus: 7, attackType: 'melee', damageDice: '1d8+4+3d6', damageType: 'piercing', description: '+7 to hit, 1d8+4 + 3d6 Sneak Attack' },
      { id: 'act-vex-bow', name: 'Shortbow', category: 'action', attackBonus: 7, attackType: 'ranged', reachOrRange: '80/320 ft', damageDice: '1d6+4', damageType: 'piercing', description: '+7 to hit, 1d6+4 piercing' },
    ],
    spells: [],
    spellSlots: [],
    feats: [],
    inventory: [
      item5eToInventory(SRD_ITEMS.find((i) => i.name === 'Studded Leather')!, 1, { equipped: true }),
      item5eToInventory(SRD_ITEMS.find((i) => i.name === 'Rapier')!, 1, { equipped: true }),
      item5eToInventory(SRD_ITEMS.find((i) => i.name === 'Thieves\' Tools')!, 1),
      item5eToInventory(SRD_ITEMS.find((i) => i.name === 'Potion of Healing')!, 1),
    ],
    currency: { pp: 0, gp: 130, ep: 0, sp: 15, cp: 0 },
    activeEffects: [],
    conditions: [],
    updatedAt: Date.now(),
  };

  return { aldric, lyra, vex };
}

export function createInitialScenes(): Record<SceneId, SceneSnapshot> {
  const party = makeBaseParty();
  const library = { classes: SRD_CLASSES, spells: SRD_SPELLS };
  const [aldric, lyra, vex] = [party.aldric, party.lyra, party.vex].map((hero) => applyClassFeatures(hero, library));

  const goblin = monsterToActorSheet(SRD_MONSTERS.find((m) => m.name === 'Goblin Boss')!);
  goblin.id = 'actor-goblin-boss';
  goblin.hp = 14;
  goblin.conditions = [{ name: 'Prone' }];

  const wolf = monsterToActorSheet(SRD_MONSTERS.find((m) => m.name === 'Dire Wolf')!);
  wolf.id = 'actor-dire-wolf';

  const dragon = monsterToActorSheet(SRD_MONSTERS.find((m) => m.name === 'Young Red Dragon')!);
  dragon.id = 'actor-dragon';
  dragon.hp = 112;

  const scene1: SceneSnapshot = {
    id: 'scene-dragon-lair',
    name: 'Scene 1: Red Dragon Lair',
    ready: true,
    tokens: [
      { id: 'tok-aldric', name: 'Aldric', imageUrl: generateSvgTokenDataUrl({ name: 'Aldric', type: 'pc', isPc: true, accentColor: '#38bdf8' }), position: { x: 470, y: 215 }, scale: { x: 1, y: 1 }, width: 58, height: 58, layer: 'CHARACTER', visible: true, locked: false, metadata: { actorId: aldric.id, kind: 'pc', ownerPlayerId: 'player-aldric' } },
      { id: 'tok-lyra', name: 'Lyra', imageUrl: generateSvgTokenDataUrl({ name: 'Lyra', type: 'pc', isPc: true, accentColor: '#a855f7' }), position: { x: 455, y: 365 }, scale: { x: 1, y: 1 }, width: 58, height: 58, layer: 'CHARACTER', visible: true, locked: false, metadata: { actorId: lyra.id, kind: 'pc', ownerPlayerId: 'player-lyra' } },
      { id: 'tok-vex', name: 'Vex', imageUrl: generateSvgTokenDataUrl({ name: 'Vex', type: 'pc', isPc: true, accentColor: '#22c55e' }), position: { x: 565, y: 425 }, scale: { x: 1, y: 1 }, width: 58, height: 58, layer: 'CHARACTER', visible: true, locked: false, metadata: { actorId: vex.id, kind: 'pc', ownerPlayerId: 'player-aldric' } },
      { id: 'tok-goblin', name: 'Goblin Boss', imageUrl: generateSvgTokenDataUrl({ name: 'Goblin Boss', type: 'Fey', cr: '1' }), position: { x: 760, y: 195 }, scale: { x: 1, y: 1 }, width: 58, height: 58, layer: 'CHARACTER', visible: true, locked: false, metadata: { actorId: goblin.id, kind: 'npc' } },
      { id: 'tok-wolf', name: 'Dire Wolf', imageUrl: generateSvgTokenDataUrl({ name: 'Dire Wolf', type: 'Beast', cr: '1' }), position: { x: 745, y: 350 }, scale: { x: 2, y: 2 }, width: 82, height: 82, layer: 'CHARACTER', visible: true, locked: false, metadata: { actorId: wolf.id, kind: 'npc' } },
      { id: 'tok-dragon', name: 'Young Red Dragon', imageUrl: generateSvgTokenDataUrl({ name: 'Red Dragon', type: 'Dragon', cr: '10' }), position: { x: 965, y: 255 }, scale: { x: 2, y: 2 }, width: 102, height: 102, layer: 'CHARACTER', visible: true, locked: false, metadata: { actorId: dragon.id, kind: 'npc' } },
    ],
    actors: {
      [aldric.id]: aldric,
      [lyra.id]: lyra,
      [vex.id]: vex,
      [goblin.id]: goblin,
      [wolf.id]: wolf,
      [dragon.id]: dragon,
    },
    combat: {
      active: true,
      round: 2,
      turnIndex: 0,
      order: [
        { tokenId: 'tok-aldric', name: 'Aldric', initiative: 21, dexMod: 0 },
        { tokenId: 'tok-goblin', name: 'Goblin Boss', initiative: 16, dexMod: 2 },
        { tokenId: 'tok-lyra', name: 'Lyra', initiative: 14, dexMod: 3 },
        { tokenId: 'tok-wolf', name: 'Dire Wolf', initiative: 12, dexMod: 2 },
        { tokenId: 'tok-vex', name: 'Vex', initiative: 11, dexMod: 4 },
        { tokenId: 'tok-dragon', name: 'Young Red Dragon', initiative: 9, dexMod: 0 },
      ],
      targetsByPlayer: {
        GM: ['tok-goblin'],
        'player-aldric': ['tok-goblin'],
        'player-lyra': ['tok-goblin', 'tok-wolf'],
      },
    },
    aoeTemplates: [],
  };

  // Scene 2: Independent Tavern Ambush encounter
  const bandit = monsterToActorSheet(SRD_MONSTERS.find((m) => m.name === 'Bandit Captain')!);
  bandit.id = 'actor-bandit-cap';
  const mimic = monsterToActorSheet(SRD_MONSTERS.find((m) => m.name === 'Mimic')!);
  mimic.id = 'actor-mimic';
  const owlbear = monsterToActorSheet(SRD_MONSTERS.find((m) => m.name === 'Owlbear')!);
  owlbear.id = 'actor-owlbear';

  const scene2: SceneSnapshot = {
    id: 'scene-tavern-ambush',
    name: 'Scene 2: Tavern Ambush',
    ready: true,
    tokens: [
      { id: 'tok-s2-aldric', name: 'Aldric', imageUrl: generateSvgTokenDataUrl({ name: 'Aldric', type: 'pc', isPc: true, accentColor: '#38bdf8' }), position: { x: 495, y: 270 }, scale: { x: 1, y: 1 }, width: 58, height: 58, layer: 'CHARACTER', visible: true, locked: false, metadata: { actorId: aldric.id, kind: 'pc', ownerPlayerId: 'player-aldric' } },
      { id: 'tok-s2-lyra', name: 'Lyra', imageUrl: generateSvgTokenDataUrl({ name: 'Lyra', type: 'pc', isPc: true, accentColor: '#a855f7' }), position: { x: 525, y: 405 }, scale: { x: 1, y: 1 }, width: 58, height: 58, layer: 'CHARACTER', visible: true, locked: false, metadata: { actorId: lyra.id, kind: 'pc', ownerPlayerId: 'player-lyra' } },
      { id: 'tok-s2-bandit', name: 'Bandit Captain', imageUrl: generateSvgTokenDataUrl({ name: 'Bandit Cap', type: 'Humanoid', cr: '2' }), position: { x: 760, y: 225 }, scale: { x: 1, y: 1 }, width: 58, height: 58, layer: 'CHARACTER', visible: true, locked: false, metadata: { actorId: bandit.id, kind: 'npc' } },
      { id: 'tok-s2-mimic', name: 'Mimic', imageUrl: generateSvgTokenDataUrl({ name: 'Mimic', type: 'Monstrosity', cr: '2' }), position: { x: 840, y: 375 }, scale: { x: 1, y: 1 }, width: 58, height: 58, layer: 'CHARACTER', visible: true, locked: false, metadata: { actorId: mimic.id, kind: 'npc' } },
      { id: 'tok-s2-owlbear', name: 'Owlbear', imageUrl: generateSvgTokenDataUrl({ name: 'Owlbear', type: 'Monstrosity', cr: '3' }), position: { x: 960, y: 270 }, scale: { x: 2, y: 2 }, width: 84, height: 84, layer: 'CHARACTER', visible: true, locked: false, metadata: { actorId: owlbear.id, kind: 'npc' } },
    ],
    actors: {
      [aldric.id]: aldric,
      [lyra.id]: lyra,
      [bandit.id]: bandit,
      [mimic.id]: mimic,
      [owlbear.id]: owlbear,
    },
    combat: {
      active: true,
      round: 1,
      turnIndex: 0,
      order: [
        { tokenId: 'tok-s2-bandit', name: 'Bandit Captain', initiative: 19, dexMod: 3 },
        { tokenId: 'tok-s2-aldric', name: 'Aldric', initiative: 15, dexMod: 0 },
        { tokenId: 'tok-s2-owlbear', name: 'Owlbear', initiative: 13, dexMod: 1 },
        { tokenId: 'tok-s2-lyra', name: 'Lyra', initiative: 10, dexMod: 3 },
        { tokenId: 'tok-s2-mimic', name: 'Mimic', initiative: 7, dexMod: 1 },
      ],
      targetsByPlayer: { GM: ['tok-s2-bandit'] },
    },
    aoeTemplates: [],
  };

  // Scene 3: v1.5.0 Full Automation Arena (Weapon Mastery, Reactions, Auras, Boss & Optional Features)
  const fighterCls = SRD_CLASSES.find((c) => c.className === 'Fighter')!;
  const wizardCls = SRD_CLASSES.find((c) => c.className === 'Wizard')!;
  const rogueCls = SRD_CLASSES.find((c) => c.className === 'Rogue')!;
  const paladinCls = SRD_CLASSES.find((c) => c.className === 'Paladin')!;
  const soldierBg = SRD_BACKGROUNDS.find((b) => b.name === 'Soldier')!;
  const sageBg = SRD_BACKGROUNDS.find((b) => b.name === 'Sage')!;
  const criminalBg = SRD_BACKGROUNDS.find((b) => b.name === 'Criminal')!;

  const humanRace = SRD_RACES.find((r) => r.name === 'Human')!;
  const elfRace = SRD_RACES.find((r) => r.name === 'Elf')!;
  const orcRace = SRD_RACES.find((r) => r.id === 'race-orc-2024')!;
  const halflingRace = SRD_RACES.find((r) => r.id === 'race-halfling-2024')!;

  const gwm2014 = SRD_FEATS.find((f) => f.id === 'feat-gwm-2014')!;
  const lucky2024 = SRD_FEATS.find((f) => f.id === 'feat-lucky-2024')!;
  const alert2024 = SRD_FEATS.find((f) => f.id === 'feat-alert-2024')!;
  const warCasterFeat = SRD_FEATS.find((f) => f.name.toLowerCase().includes('war caster'));

  const greatsword1: Item5e = enrichMagicItemAutomation({
    id: 'arena-greatsword-plus1',
    name: 'Greatsword +1',
    category: 'item',
    source: 'DMG',
    edition: '2014',
    itemType: 'weapon',
    rarity: 'uncommon',
    costGp: 500,
    weightLb: 6,
    description: 'Magic greatsword, +1 to attack and damage (Heavy, Two-Handed, Mastery: Graze)',
    weapon: {
      kind: 'martial',
      range: 'melee',
      damageDice: '2d6',
      damageType: 'slashing',
      properties: ['Heavy', 'Two-Handed'],
      magicBonus: 1,
      mastery: 'graze',
    },
  });
  const warhammerItem: Item5e = enrichMagicItemAutomation({
    id: 'arena-warhammer-push',
    name: 'Warhammer',
    category: 'item',
    source: 'XPHB',
    edition: '2024',
    itemType: 'weapon',
    rarity: 'none',
    costGp: 15,
    weightLb: 2,
    description: 'Warhammer (Versatile 1d10, Mastery: Push 10 ft)',
    weapon: {
      kind: 'martial',
      range: 'melee',
      damageDice: '1d8',
      damageType: 'bludgeoning',
      properties: ['Versatile (1d10)'],
      mastery: 'push',
    },
  });
  const longswordSap: Item5e = enrichMagicItemAutomation({
    id: 'arena-longsword-sap',
    name: 'Longsword +1',
    category: 'item',
    source: 'XPHB',
    edition: '2024',
    itemType: 'weapon',
    rarity: 'uncommon',
    costGp: 500,
    weightLb: 3,
    description: 'Magic longsword +1 (Versatile 1d10, Mastery: Sap)',
    weapon: {
      kind: 'martial',
      range: 'melee',
      damageDice: '1d8',
      damageType: 'slashing',
      properties: ['Versatile (1d10)'],
      magicBonus: 1,
      mastery: 'sap',
    },
  });
  const rapierVex: Item5e = enrichMagicItemAutomation({
    id: 'arena-rapier-vex',
    name: 'Rapier +1',
    category: 'item',
    source: 'XPHB',
    edition: '2024',
    itemType: 'weapon',
    rarity: 'uncommon',
    costGp: 500,
    weightLb: 2,
    description: 'Magic rapier +1 (Finesse, Mastery: Vex)',
    weapon: {
      kind: 'martial',
      range: 'melee',
      damageDice: '1d8',
      damageType: 'piercing',
      properties: ['Finesse'],
      magicBonus: 1,
      mastery: 'vex',
    },
  });
  const chainMail = SRD_ITEMS.find((i) => i.name === 'Chain Mail')!;
  const shieldItem = SRD_ITEMS.find((i) => i.name === 'Shield')!;
  const cloakProt = SRD_ITEMS.find((i) => i.name === 'Cloak of Protection')!;

  const precisionOpt = SRD_OPTIONAL_FEATURES.find((o) => o.name === 'Precision Attack');

  let serAldric = buildCharacterFromWizard({
    name: 'Ser Aldric',
    level: 6,
    classDef: paladinCls,
    raceDef: humanRace,
    bgDef: soldierBg,
    abilities: { str: 16, dex: 10, con: 14, int: 10, wis: 12, cha: 16 },
    selectedSpellDefs: SRD_SPELLS.filter((s) => ['Shield of Faith', 'Bless', 'Cure Wounds'].includes(s.name)).map(enrichSpellAutomation),
    selectedFeatDefs: [],
    selectedItemDefs: [chainMail, shieldItem, longswordSap].filter(Boolean),
    startingGoldGp: 150,
    ownerPlayerId: 'player-aldric',
    edition: '2024',
  });
  serAldric.id = 'actor-ser-aldric';
  serAldric.inventory = serAldric.inventory.map((i) => (i.weapon ? { ...i, equipped: true, mastered: true } : i));
  serAldric.ac = recalculateActorAc(serAldric);

  const arenaLyraSpells = [
    ...SRD_SPELLS.filter((s) => ['Fire Bolt', 'Fireball', 'Shield', 'Mage Armor'].includes(s.name)).map(enrichSpellAutomation),
    enrichSpellAutomation({
      id: 'sp-arena-absorb',
      name: 'Absorb Elements',
      category: 'spell',
      source: 'XGE',
      edition: '2014',
      level: 1,
      school: 'Abjuration',
      castingTime: '1 Reaction',
      range: 'Self',
      components: 'S',
      duration: '1 round',
      concentration: false,
      ritual: false,
      classes: ['Wizard', 'Sorcerer', 'Druid', 'Ranger', 'Artificer'],
      description: 'Reaction: resist acid/cold/fire/lightning/thunder damage and add +1d6 on next melee hit.',
    }),
    enrichSpellAutomation({
      id: 'sp-arena-counterspell',
      name: 'Counterspell',
      category: 'spell',
      source: 'PHB',
      edition: '2014',
      level: 3,
      school: 'Abjuration',
      castingTime: '1 Reaction',
      range: '60 ft',
      components: 'S',
      duration: 'Instantaneous',
      concentration: false,
      ritual: false,
      classes: ['Wizard', 'Sorcerer', 'Warlock'],
      description: 'Reaction: interrupt a creature casting a spell within 60 ft.',
    }),
    enrichSpellAutomation({
      id: 'sp-arena-sg',
      name: 'Spirit Guardians',
      category: 'spell',
      source: 'PHB',
      edition: '2014',
      level: 3,
      school: 'Conjuration',
      castingTime: '1 Action',
      range: 'Self (15-foot radius)',
      components: 'V, S, M',
      duration: 'Concentration, 10 minutes',
      concentration: true,
      ritual: false,
      classes: ['Cleric', 'Wizard'],
      description: 'Enemies starting their turn within 15 ft make a WIS Save or take 3d8 radiant damage (half on save).',
    }),
  ];
  const lyraArena = buildCharacterFromWizard({
    name: 'Lyra',
    level: 5,
    classDef: wizardCls,
    raceDef: elfRace,
    bgDef: sageBg,
    abilities: { str: 8, dex: 14, con: 14, int: 18, wis: 12, cha: 10 },
    selectedSpellDefs: arenaLyraSpells,
    selectedFeatDefs: warCasterFeat ? [warCasterFeat] : [],
    selectedItemDefs: cloakProt ? [cloakProt] : [],
    startingGoldGp: 180,
    ownerPlayerId: 'player-lyra',
    edition: '2024',
  });
  lyraArena.id = 'actor-lyra-arena';
  lyraArena.inventory = lyraArena.inventory.map((i) =>
    i.name === 'Cloak of Protection' ? { ...i, equipped: true, attuned: true } : i
  );
  lyraArena.ac = recalculateActorAc(lyraArena);

  let korak = buildCharacterFromWizard({
    name: 'Korak',
    level: 5,
    classDef: fighterCls,
    subclassName: fighterCls.subclasses[0]?.name,
    raceDef: orcRace,
    bgDef: soldierBg,
    abilities: { str: 16, dex: 12, con: 15, int: 8, wis: 10, cha: 10 },
    selectedSpellDefs: [],
    selectedFeatDefs: [gwm2014, alert2024],
    selectedItemDefs: [greatsword1, warhammerItem],
    startingGoldGp: 100,
    ownerPlayerId: 'player-aldric',
    edition: '2024',
  });
  korak.id = 'actor-korak';
  korak.inventory = korak.inventory.map((i) => (i.weapon ? { ...i, equipped: true, mastered: true } : i));
  if (precisionOpt) korak = applyOptionalFeatureToActor(korak, precisionOpt);

  const pip = buildCharacterFromWizard({
    name: 'Pip',
    level: 5,
    classDef: rogueCls,
    subclassName: rogueCls.subclasses[0]?.name,
    raceDef: halflingRace,
    bgDef: criminalBg,
    abilities: { str: 8, dex: 17, con: 14, int: 12, wis: 12, cha: 10 },
    selectedSpellDefs: [],
    selectedFeatDefs: [lucky2024],
    selectedItemDefs: [rapierVex],
    startingGoldGp: 120,
    ownerPlayerId: 'player-aldric',
    edition: '2024',
  });
  pip.id = 'actor-pip';
  pip.inventory = pip.inventory.map((i) => (i.weapon ? { ...i, equipped: true, mastered: true } : i));

  const dreadLich = monsterToActorSheet(
    SRD_MONSTERS.find((m) => m.type.toLowerCase().includes('undead') && m.legendaryMax) || SRD_MONSTERS[0]
  );
  dreadLich.id = 'actor-dread-lich';
  dreadLich.name = 'Dread Lich';
  dreadLich.type = 'Undead';
  dreadLich.ac = 14;
  dreadLich.acBaseOverride = 14;
  dreadLich.hp = 135;
  dreadLich.maxHp = 135;
  dreadLich.legendaryMax = 3;
  dreadLich.legendaryCurrent = 3;
  dreadLich.spellcastingAbility = 'int';
  dreadLich.spellSlots = [
    { level: 1, max: 4, current: 4 },
    { level: 3, max: 3, current: 3 },
  ];
  dreadLich.spells = SRD_SPELLS.filter((s) => ['Fireball', 'Shield'].includes(s.name)).map((s) =>
    spellToActorEntry(enrichSpellAutomation(s), { prepared: true })
  );
  dreadLich.resources = [
    {
      id: 'res-legendary_resistance',
      name: 'Legendary Resistance',
      source: 'Boss Trait',
      current: 3,
      max: 3,
      reset: 'long_rest',
    },
  ];
  dreadLich.actions = [
    {
      id: 'lich-touch',
      name: 'Paralyzing Touch',
      category: 'action',
      attackBonus: 7,
      attackType: 'melee',
      reachOrRange: '5 ft',
      damageDice: '3d6',
      damageType: 'cold',
      description: 'Melee Spell Attack: +7 to hit, 3d6 cold damage.',
    },
    {
      id: 'lich-fireball',
      name: 'Fireball (Boss)',
      category: 'action',
      saveAbility: 'dex',
      saveDc: 15,
      halfOnSave: true,
      damageDice: '6d6',
      damageType: 'fire',
      aoe: { shape: 'sphere', sizeFt: 20 },
      description: 'Boss Fireball: DC 15 DEX Save, 6d6 fire damage (half on save).',
    },
  ];

  const scene3Auras: MapAuraOrZone[] = [
    {
      id: 'aura-aldric-prot',
      kind: 'aura',
      name: 'Aura of Protection',
      source: 'Paladin Lv 6',
      ownerTokenId: 'tok-ser-aldric',
      ownerActorId: serAldric.id,
      ownerFaction: 'pc',
      radiusFt: 10,
      color: '#38bdf8',
      affects: 'allies',
      passiveModifiers: [{ target: 'save_bonus', value: 3 }],
    },
  ];

  const scene3Arena: SceneSnapshot = {
    id: 'scene-v13-arena',
    name: 'Scene 3: v1.5.0 Full Automation Arena',
    ready: true,
    tokens: [
      { id: 'tok-ser-aldric', name: 'Ser Aldric', imageUrl: generateSvgTokenDataUrl({ name: 'Aldric', type: 'pc', isPc: true, accentColor: '#38bdf8' }), position: { x: 520, y: 240 }, scale: { x: 1, y: 1 }, width: 58, height: 58, layer: 'CHARACTER', visible: true, locked: false, metadata: { actorId: serAldric.id, kind: 'pc', ownerPlayerId: 'player-aldric' } },
      { id: 'tok-lyra-arena', name: 'Lyra', imageUrl: generateSvgTokenDataUrl({ name: 'Lyra', type: 'pc', isPc: true, accentColor: '#a855f7' }), position: { x: 520, y: 310 }, scale: { x: 1, y: 1 }, width: 56, height: 56, layer: 'CHARACTER', visible: true, locked: false, metadata: { actorId: lyraArena.id, kind: 'pc', ownerPlayerId: 'player-lyra' } },
      { id: 'tok-korak', name: 'Korak', imageUrl: generateSvgTokenDataUrl({ name: 'Korak', type: 'pc', isPc: true, accentColor: '#ef4444' }), position: { x: 640, y: 205 }, scale: { x: 1, y: 1 }, width: 58, height: 58, layer: 'CHARACTER', visible: true, locked: false, metadata: { actorId: korak.id, kind: 'pc', ownerPlayerId: 'player-aldric' } },
      { id: 'tok-pip', name: 'Pip', imageUrl: generateSvgTokenDataUrl({ name: 'Pip', type: 'pc', isPc: true, accentColor: '#22c55e' }), position: { x: 640, y: 315 }, scale: { x: 1, y: 1 }, width: 54, height: 54, layer: 'CHARACTER', visible: true, locked: false, metadata: { actorId: pip.id, kind: 'pc', ownerPlayerId: 'player-aldric' } },
      { id: 'tok-dread-lich', name: 'Dread Lich', imageUrl: generateSvgTokenDataUrl({ name: 'Lich', type: 'Undead', cr: '12', accentColor: '#a855f7' }), position: { x: 710, y: 255 }, scale: { x: 1.5, y: 1.5 }, width: 76, height: 76, layer: 'CHARACTER', visible: true, locked: false, metadata: { actorId: dreadLich.id, kind: 'npc' } },
    ],
    actors: {
      [serAldric.id]: serAldric,
      [lyraArena.id]: lyraArena,
      [korak.id]: korak,
      [pip.id]: pip,
      [dreadLich.id]: dreadLich,
    },
    combat: {
      active: true,
      round: 1,
      turnIndex: 0,
      order: [
        { tokenId: 'lair-action', name: 'Lair Action', initiative: 20, dexMod: -99, isLairAction: true, label: '🏰 Lair Action' },
        { tokenId: 'tok-ser-aldric', name: 'Ser Aldric', initiative: 18, dexMod: 0 },
        { tokenId: 'tok-korak', name: 'Korak', initiative: 16, dexMod: 1 },
        { tokenId: 'tok-lyra-arena', name: 'Lyra', initiative: 14, dexMod: 2 },
        { tokenId: 'tok-pip', name: 'Pip', initiative: 12, dexMod: 3 },
        { tokenId: 'tok-dread-lich', name: 'Dread Lich', initiative: 9, dexMod: 2 },
      ],
      targetsByPlayer: {
        GM: ['tok-dread-lich'],
        'player-aldric': ['tok-dread-lich'],
        'player-lyra': ['tok-dread-lich'],
      },
    },
    aoeTemplates: [],
    mapAuras: scene3Auras,
  };

  const sceneEmpty: SceneSnapshot = {
    id: 'scene-empty',
    name: 'No Scene Loaded (Test Empty)',
    ready: false,
    tokens: [],
    actors: {},
    combat: { active: false, round: 1, turnIndex: 0, order: [], targetsByPlayer: {} },
    aoeTemplates: [],
    mapAuras: [],
  };

  return {
    'scene-dragon-lair': scene1,
    'scene-tavern-ambush': scene2,
    'scene-v13-arena': scene3Arena,
    'scene-empty': sceneEmpty,
  };
}

function computeStats(
  settings: RoomSettings,
  combat: CombatState,
  tokens: SceneTokenItem[],
  actors: Record<string, ActorSheet>,
  perspective: ActivePerspective,
  prevBatchCount: number,
  lockedBeforePause?: Record<string, boolean>,
  incrementBatch = false
): ObrDiagnosticsStats {
  const budget = validateRoomMetadataBudget(settings);
  const sceneBytes = measureJsonBytes({ [SCENE_COMBAT_KEY]: { combat, lockedBeforePause } });
  const plan = computeTokenOverlayPlan(tokens, actors, {
    role: perspective === 'GM' ? 'GM' : 'PLAYER',
    visibilityMode: settings.playerVisibilityMode,
    activeTurnTokenId: combat.order[combat.turnIndex]?.tokenId,
    myTargets: combat.targetsByPlayer[perspective] || [],
  });
  const localOverlayCount = Object.values(plan).reduce((s, d) => s + countShapesForDescriptor(d), 0);
  return {
    roomMetaBytes: budget.bytes,
    roomMetaQuotaBytes: budget.quotaBytes,
    roomMetaStatus: budget.status,
    sceneMetaBytes: sceneBytes,
    localOverlayCount,
    batchWriteCount: incrementBatch ? prevBatchCount + 1 : prevBatchCount,
  };
}

export interface DmRollPromptInput {
  title?: string;
  checkType: 'save' | 'ability_check';
  ability: AbilityKey;
  skill?: SkillKey;
  dc: number;
  hideDc?: boolean;
  blindRoll?: boolean;
  targetTokenIds: string[];
  damageDice?: string;
  damageType?: DamageType;
  halfOnSuccess?: boolean;
  conditionOnFail?: string;
}

export interface AlertBannerState {
  id: string;
  text: string;
  kind: 'reaction' | 'prompt';
  targetPlayerIds: string[]; // ownerPlayerId values who should see it (GM always sees)
}

function getPromptOwnerIds(
  prompts: PendingCheckPrompt[],
  tokens: SceneTokenItem[],
  actors: Record<string, ActorSheet>
): string[] {
  const ids = new Set<string>();
  for (const p of prompts) {
    for (const t of p.targets) {
      if (t.rolled) continue;
      const tok = tokens.find((tk) => tk.id === t.tokenId);
      const actor = tok ? actors[tok.metadata.actorId as string] : undefined;
      if (actor?.kind === 'pc' && actor.ownerPlayerId) ids.add(actor.ownerPlayerId);
    }
  }
  return Array.from(ids);
}

/** How an attack, spell or ability is carried out when it is not a plain click. */
export interface ActOptions {
  /** The GM allowed it although a limit was broken. */
  override?: boolean;
  /** Targets to use instead of the ones marked now. */
  targetIds?: string[];
  /** Point on the map an area is centred on. */
  originOverride?: { x: number; y: number };
  /** An opportunity attack: it was already paid for with the reaction. */
  asReaction?: boolean;
  opportunity?: boolean;
  /** Which of the offered damage types to use. */
  damageType?: DamageType;
  /** How much of a pool to spend, for features that let the player choose. */
  amount?: number;
  /** The form picked for a shape change. */
  form?: Monster5e;
}

interface NewResults {
  logs?: CombatLogEntry[];
  prompts?: PendingCheckPrompt[];
  reactions?: ReactionPrompt[];
  roll?: VirtualDiceRoll;
}

interface AppState {
  initialized: boolean;
  liveObrMode: boolean;
  /** The background window lives as long as the room does. The GM's is the one that changes other people's creatures. */
  isBackgroundWindow: boolean;
  overrideRequests: OverrideRequest[];
  obrRole: 'GM' | 'PLAYER';
  obrPlayerId: string;
  partyPlayers: PartyPlayerInfo[];
  sceneGridDpi: number;
  pendingBindTokenId: string | null;
  pendingMapPlacement: PendingMapPlacement | null;
  savedEncounters: SavedEncounter[];
  alertBanner: AlertBannerState | null;
  sceneReady: boolean;
  activeSceneId: SceneId;
  scenes: Record<SceneId, SceneSnapshot>;
  obrStats: ObrDiagnosticsStats;
  perspective: ActivePerspective;
  settings: RoomSettings;
  tokens: SceneTokenItem[];
  actors: Record<string, ActorSheet>;
  combat: CombatState;
  logs: CombatLogEntry[];
  pendingPrompts: PendingCheckPrompt[];
  pendingReactions: ReactionPrompt[];
  adjustActorResource: (actorId: string, resourceId: string, delta: number) => void;
  addActorResource: (actorId: string, pool: Omit<ResourcePool, 'id'>) => void;
  removeActorResource: (actorId: string, resourceId: string) => void;
  useActorResourceAction: (tokenId: string, action: MonsterAction, options?: ActOptions) => void;
  toggleCombatOption: (actorId: string, toggleId: string) => void;
  addCombatToggle: (actorId: string, toggle: Omit<CombatToggleOption, 'id'>) => void;
  removeCombatToggle: (actorId: string, toggleId: string) => void;
  addActorBuff: (actorId: string, buff: Omit<ActiveEffect, 'id'>) => void;
  removeActorBuff: (actorId: string, effectId: string) => void;
  clearActorConcentration: (actorId: string) => void;
  resolveReactionPrompt: (promptId: string, accept: boolean) => void;
  aoeTemplates: ActiveAoeTemplate[];
  mapAuras: MapAuraOrZone[];
  toasts: FloatingToast[];
  latestRoll: VirtualDiceRoll | null;
  showDiceOverlay: boolean;
  activeSheetTokenId: string | null;
  activeModalTab: ModalTab | null;
  polymorphTokenId: string | null;
  /** The feature button that opened the window for choosing a form. */
  polymorphAction?: MonsterAction;
  vaultEntries: CharacterVaultEntry[];
  journals: JournalEntry[];
  entitiesVersion: number;

  bootstrap: () => Promise<void>;
  attachLiveState: (patch: Partial<Pick<AppState, 'liveObrMode' | 'isBackgroundWindow' | 'obrRole' | 'obrPlayerId' | 'partyPlayers' | 'sceneGridDpi' | 'sceneReady' | 'perspective' | 'settings' | 'tokens' | 'actors' | 'combat' | 'mapAuras'>>) => void;
  applyLiveBroadcast: (ev: LiveBroadcastEvent) => void;
  setLiveOverlayStats: (shapeCount: number, changed: boolean) => void;
  setPendingBindTokenId: (id: string | null) => void;
  pushAlertBanner: (text: string, kind: 'reaction' | 'prompt', targetPlayerIds: string[]) => void;
  dismissAlertBanner: () => void;
  switchScene: (sceneId: SceneId) => void;
  bumpEntitiesVersion: () => void;
  setPerspective: (p: ActivePerspective) => void;
  updateSettings: (patch: Partial<RoomSettings>) => void;
  togglePause: () => void;
  setActiveSheetTokenId: (id: string | null) => void;
  setActiveModalTab: (tab: ModalTab | null) => void;
  setPolymorphTokenId: (id: string | null) => void;
  dismissDiceOverlay: () => void;

  moveToken: (tokenId: string, pos: { x: number; y: number }) => void;
  toggleTokenTarget: (tokenId: string) => void;
  setMyTargets: (targetIds: string[]) => void;
  /** Marks targets from tokens clicked on the map, when that room setting is on. */
  targetFromSelection: (tokenIds: string[]) => void;
  publishResults: (results: NewResults) => void;
  /** Changes a creature through the GM's side of the room, wherever this window runs. */
  requestGmCommand: (command: GmCommand) => boolean;
  executeGmCommand: (command: GmCommand) => void;
  /** Applies every finished, unapplied result of a prompt that nothing is holding back. */
  settlePrompt: (promptId: string, force?: boolean) => void;
  noticeTokenMoves: (previous: SceneTokenItem[], next: SceneTokenItem[]) => void;
  resolveOverrideRequest: (requestId: string, allow: boolean) => void;
  getMyTargets: () => string[];
  updateActor: (actorId: string, updater: (a: ActorSheet) => ActorSheet) => void;
  assignActorOwner: (actorId: string, ownerPlayerId: string) => void;
  setActorCover: (actorId: string, cover: 'none' | 'half' | 'three_quarters') => void;
  updateTokenArtwork: (tokenId: string, url: string | undefined) => Promise<void>;
  levelUpActor: (actorId: string, input: LevelUpInput) => { ok: boolean; summary?: string };
  adjustTokenHp: (tokenId: string, delta: number, dmgType?: DamageType, options?: { isAttackDamage?: boolean; attackTags?: string[]; isCrit?: boolean; parts?: DamagePart[]; sourceTokenId?: string }) => void;
  undoCombatLog: (logId: string) => void;
  toggleTokenCondition: (tokenId: string, condName: string) => void;
  spawnMonsterToken: (monster: Monster5e, options?: { rollHp?: boolean; count?: number }) => Promise<{ ok: boolean; error?: string; ids?: string[] }>;
  bindMonsterToToken: (tokenId: string, monster: Monster5e, spellDefs?: Spell5e[]) => void;
  bindVaultCharacterToToken: (tokenId: string, entry: CharacterVaultEntry) => void;
  spawnVaultCharacter: (entry: CharacterVaultEntry) => Promise<{ ok: boolean; error?: string }>;
  spawnSummonForToken: (ownerTokenId: string, presetId: string) => Promise<{ ok: boolean; tokenId?: string; error?: string }>;
  saveActorToVault: (actor: ActorSheet) => Promise<void>;
  deleteVaultEntry: (id: string) => Promise<void>;
  saveJournalEntry: (entry: JournalEntry) => Promise<void>;
  saveEncounterEntry: (enc: SavedEncounter) => Promise<void>;
  deleteEncounterEntry: (id: string) => Promise<void>;
  refreshPersistedData: () => Promise<void>;
  spawnEncounter: (enc: SavedEncounter, allMonsters: Monster5e[], options?: { rollInit?: boolean }) => Promise<{ ok: boolean; count: number; error?: string }>;
  polymorphToken: (tokenId: string, form: Monster5e, mode: 'wild_shape' | 'polymorph' | 'custom') => void;
  restoreTokenForm: (tokenId: string) => void;

  rollAvrae: (cmd: string, actorTokenId?: string) => VirtualDiceRoll | null;
  rollTokenAttack: (attackerTokenId: string, action: MonsterAction, mode?: 'normal' | 'adv' | 'dis', options?: ActOptions) => void;
  applyAttackDamageFromLog: (logId: string, factor?: 1 | 0.5 | 2) => void;
  castTokenSpell: (casterTokenId: string, spell: ActorSpellEntry, slotLevel?: number, options?: ActOptions) => void;
  startMapPlacement: (req: PendingMapPlacement) => void;
  confirmMapPlacement: (pos: { x: number; y: number }) => void;
  cancelMapPlacement: () => void;
  createDmRollPrompt: (input: DmRollPromptInput) => PendingCheckPrompt | null;
  rollPromptTarget: (promptId: string, targetTokenId: string) => void;
  rollAllPromptTargets: (promptId: string) => void;
  applyPromptResults: (promptId: string) => void;
  dismissPrompt: (promptId: string) => void;
  placeAoeTemplate: (shape: ActiveAoeTemplate['shape'], sizeFt: number, label: string, origin?: { x: number; y: number }) => string[];
  clearAoeTemplates: () => void;
  addMapAura: (aura: Omit<MapAuraOrZone, 'id'>) => void;
  removeMapAura: (auraId: string) => void;
  toggleLairAction: () => void;
  spendLegendaryAction: (actorId: string, cost?: number) => void;
  equipOptionalFeature: (actorId: string, opt: OptionalFeature5e) => void;
  unequipOptionalFeature: (actorId: string, featureId: string) => void;
  toggleWeaponMastery: (actorId: string, instanceId: string) => void;

  rollInitiativeAll: () => void;
  addTokenToInitiative: (tokenId: string, value?: number) => void;
  setInitiativeValue: (tokenId: string, value: number) => void;
  removeFromInitiative: (tokenId: string) => void;
  nextTurn: () => void;
  shortRestAll: () => void;
  longRestAll: () => void;
  grantSpellToActor: (actorId: string, spell: Spell5e) => void;
  grantFeatToActor: (actorId: string, feat: Feat5e) => void;
  grantItemToActor: (actorId: string, item: Item5e) => void;
  pushToast: (tokenId: string, text: string, color: FloatingToast['color']) => void;
  addLog: (entry: CombatLogEntry) => void;
  clearLogs: () => void;
}

const initialScenes = createInitialScenes();
const firstScene = initialScenes['scene-dragon-lair'];
const initialStats = computeStats(DEFAULT_ROOM_SETTINGS, firstScene.combat, firstScene.tokens, firstScene.actors, 'GM', 1);

/** Above zero while the GM's side of a rule is being carried out, also when a player's action started it. */
let actingAsGm = 0;

function asGm<T>(run: () => T): T {
  actingAsGm++;
  try {
    return run();
  } finally {
    actingAsGm--;
  }
}

function currentRoleAndPlayer(s: AppState): { role: 'GM' | 'PLAYER'; playerId: string } {
  const playerId = s.liveObrMode ? s.obrPlayerId : s.perspective;
  if (actingAsGm > 0) return { role: 'GM', playerId };
  return { role: s.liveObrMode ? s.obrRole : s.perspective === 'GM' ? 'GM' : 'PLAYER', playerId };
}

/**
 * Whether this window carries out changes to other people's creatures.
 * In a live room that is one GM's background window; the Pretend Room has only one window.
 */
function isAuthority(s: AppState): boolean {
  if (!s.liveObrMode) return true;
  if (!s.isBackgroundWindow || s.obrRole !== 'GM') return false;
  return s.partyPlayers.every((p) => p.role !== 'GM' || p.id >= s.obrPlayerId);
}

const actorOfToken = (s: AppState, tokenId: string): ActorSheet | undefined =>
  s.actors[s.tokens.find((t) => t.id === tokenId)?.metadata.actorId as string];

const newId = (prefix: string) => `${prefix}-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;

/** Sends a prompt to every window. Players' browsers only get what they may know about hidden ones. */
function sharePrompt(s: AppState, type: 'prompt_add' | 'prompt_update', prompt: PendingCheckPrompt): void {
  if (!s.liveObrMode) return;
  if (!isSecretPrompt(prompt)) {
    liveBroadcastEvent({ type, prompt });
    return;
  }
  liveBroadcastEvent({ type, prompt }, 'LOCAL');
  if (prompt.redacted) return;
  const publicCopy = redactPromptForPlayers(prompt, (id) => actorOfToken(s, id)?.kind === 'pc');
  if (publicCopy.targets.length > 0) liveBroadcastEvent({ type, prompt: publicCopy }, 'REMOTE');
}

/** Sends this window's version of a prompt or log to every other window after changing it. */
function shareLivePrompt(s: AppState, promptId: string): void {
  const prompt = s.pendingPrompts.find((p) => p.id === promptId);
  if (prompt) sharePrompt(s, 'prompt_update', prompt);
}

/** A monster's reactions are for the GM alone, unless a player's window noticed them first. */
function shareReaction(s: AppState, reaction: ReactionPrompt): void {
  if (!s.liveObrMode) return;
  const gmOnly = s.obrRole === 'GM' && s.actors[reaction.actorId]?.kind === 'npc';
  liveBroadcastEvent({ type: 'reaction_add', reaction }, gmOnly ? 'LOCAL' : 'ALL');
}

function shareLog(s: AppState, type: 'log' | 'log_update', entry: CombatLogEntry): void {
  if (!s.liveObrMode) return;
  const publicCopy = logForPlayers(entry);
  if (publicCopy === entry) {
    liveBroadcastEvent({ type, entry });
    return;
  }
  liveBroadcastEvent({ type, entry }, 'LOCAL');
  if (publicCopy) liveBroadcastEvent({ type, entry: publicCopy }, 'REMOTE');
}

function shareLiveLog(s: AppState, logId: string): void {
  const entry = s.logs.find((l) => l.id === logId);
  if (entry) shareLog(s, 'log_update', entry);
}

function persistLivePartyActors(s: AppState): void {
  if (!s.liveObrMode) return;
  livePersistActors(
    s.tokens.flatMap((t) => {
      const actor = s.actors[t.metadata.actorId as string];
      return actor?.kind === 'pc' ? [{ itemId: t.id, actor }] : [];
    })
  );
}

/** Reactions that use up the creature's one reaction per round. */
const SPENDS_REACTION: ReactionPrompt['kind'][] = [
  'stones_endurance', 'shield_spell', 'absorb_elements', 'counterspell', 'opportunity_attack',
];

type CreatureChange = (a: ActorSheet) => ActorSheet;

/** What a change did to a creature, kept with its log entry so exactly that can be undone. */
function undoSnapshotFor(tokenId: string, before: ActorSheet, after: ActorSheet): NonNullable<CombatLogEntry['undoSnapshot']> {
  const names = (list: AppliedCondition[]) => new Set(list.map((c) => c.name));
  const had = names(before.conditions);
  const has = names(after.conditions);
  const savesChanged =
    before.deathSaves.successes !== after.deathSaves.successes || before.deathSaves.failures !== after.deathSaves.failures;
  return {
    actorId: before.id,
    tokenId,
    prevHp: before.hp,
    prevTempHp: before.tempHp,
    nextHp: after.hp,
    nextTempHp: after.tempHp,
    prevConditions: before.conditions,
    addedConditions: after.conditions.filter((c) => !had.has(c.name)).map((c) => c.name),
    removedConditions: before.conditions.filter((c) => !has.has(c.name)),
    prevConcentratingOn: before.concentratingOn && !after.concentratingOn ? before.concentratingOn : undefined,
    prevDeathSaves: savesChanged ? before.deathSaves : undefined,
    prevSheet: before.polymorph && !after.polymorph ? encodeActorMetadata(before).payload : undefined,
  };
}

function undoChange(a: ActorSheet, snap: NonNullable<CombatLogEntry['undoSnapshot']>): ActorSheet {
  const form = snap.prevSheet ? decodeActorMetadata(snap.prevSheet) : undefined;
  if (form) return { ...form, id: a.id, updatedAt: Date.now() };
  // Damage or healing taken since then stays.
  const back = (now: number, prev: number, next: number | undefined, max: number) =>
    next === undefined || now === next ? prev : Math.max(0, Math.min(max, now + prev - next));
  const added = new Set(snap.addedConditions || []);
  const kept = a.conditions.filter((c) => !added.has(c.name));
  const returning = (snap.removedConditions || []).filter((c) => !kept.some((k) => k.name === c.name));
  return {
    ...a,
    hp: back(a.hp, snap.prevHp, snap.nextHp, a.maxHp),
    tempHp: back(a.tempHp, snap.prevTempHp, snap.nextTempHp, Number.MAX_SAFE_INTEGER),
    conditions: [...kept, ...returning],
    concentratingOn: a.concentratingOn ?? snap.prevConcentratingOn,
    deathSaves: snap.prevDeathSaves ?? a.deathSaves,
    updatedAt: Date.now(),
  };
}

/** A log entry for damage that needs no roll to hit. The GM can apply it from the log when damage waits for them. */
function damageLog(
  source: ActorSheet,
  sourceTokenId: string,
  target: ActorSheet,
  targetTokenId: string,
  name: string,
  amount: number,
  damageType: DamageType
): CombatLogEntry {
  return {
    id: newId('log-auto'),
    timestamp: Date.now(),
    actorName: source.name,
    actorTokenId: sourceTokenId,
    kind: 'spell',
    title: `${name} hits ${target.name}`,
    body: `${amount} ${damageType}`,
    attackSummary: {
      targetTokenId, targetName: target.name, targetAc: target.ac, attackTotal: 0, attackD20: 0,
      isCrit: false, isFumble: false, hit: true, damageTotal: amount, damageType, damageDice: '',
    },
  };
}

/** The damage an attack log still has to deal, or undefined for a miss. */
function damageCommandFor(log: CombatLogEntry, factor = 1): Extract<GmCommand, { op: 'damage' }> | undefined {
  const hit = log.attackSummary;
  if (!hit || hit.blockedByShield || !(hit.hit || hit.grazeApplied)) return undefined;
  if (hit.damageTotal <= 0 && !hit.conditionOnHit) return undefined;
  return {
    op: 'damage',
    tokenId: hit.targetTokenId,
    amount: Math.floor(hit.damageTotal * factor),
    damageType: hit.damageType,
    parts: hit.parts?.map((p) => ({ ...p, amount: Math.floor(p.amount * factor) })),
    isAttack: log.kind === 'attack',
    attackTags: hit.tags,
    sourceTokenId: log.actorTokenId,
    isCrit: hit.isCrit,
    logId: log.id,
    condition: hit.hit ? hit.conditionOnHit : undefined,
  };
}

const damagesAtOnce = (settings: RoomSettings) => settings.damageMode !== 'confirm';

/** Damage lowered by a flat amount, taken from its parts in order. */
function lessDamage(hit: { amount: number; parts?: DamagePart[] }, by: number): { amount: number; parts?: DamagePart[] } {
  let left = by;
  const parts = hit.parts?.map((p) => {
    const cut = Math.min(left, p.amount);
    left -= cut;
    return { ...p, amount: p.amount - cut };
  });
  return { amount: Math.max(0, hit.amount - by), parts };
}

/** Whose turn it is. */
const turnOwner = (s: AppState): ActorSheet | undefined =>
  s.combat.active ? actorOfToken(s, s.combat.order[s.combat.turnIndex]?.tokenId || '') : undefined;

/** Whether an unanswered reaction could still change this creature's result. */
/** Which turn it is, so a rule can be used once per turn. Undefined outside combat. */
const turnStamp = (s: AppState): string | undefined => (s.combat.active ? `${s.combat.round}-${s.combat.turnIndex}` : undefined);

/** Auras from spells and zones, and those that class features give. */
const aurasOf = (s: AppState): MapAuraOrZone[] => [...s.mapAuras, ...featureAuras(s.tokens, s.actors)];

const inAuras = (s: AppState, actor: ActorSheet, tokenId: string): ActorSheet =>
  withAuras(actor, tokenId, { tokens: s.tokens, auras: aurasOf(s), pxPer5Ft: s.sceneGridDpi });

const isHeldBack = (s: AppState, promptId: string, tokenId: string): boolean =>
  s.pendingReactions.some(
    (rx) =>
      !rx.resolved &&
      (rx.spellPromptId === promptId || (rx.promptId === promptId && rx.promptTargetTokenId === tokenId))
  );

/** Tokens a rule has just moved. Their next change of position is not a step that provokes attacks. */
const movedByRule = new Set<string>();

const ownersOf = (s: AppState, reactions: ReactionPrompt[]): string[] =>
  Array.from(new Set(reactions.map((rx) => s.actors[rx.actorId]?.ownerPlayerId).filter((id): id is string => Boolean(id))));

const saveActionAsSpell = (action: MonsterAction): ActorSpellEntry => ({
  spellId: action.id,
  name: action.name,
  level: 0,
  school: 'Evocation',
  castingTime: '1 Action',
  range: 'Self',
  concentration: false,
  ritual: false,
  prepared: true,
  saveAbility: action.saveAbility,
  halfOnSave: action.halfOnSave,
  damageDice: action.damageDice,
  damageType: action.damageType,
  aoe: action.aoe,
  conditionOnFail: action.autoTriggers?.[0]?.conditionOnFail,
  conditionDuration: action.autoTriggers?.[0]?.conditionDuration,
  autoTriggers: action.autoTriggers,
  description: action.description,
});

const HEALS_SELF_ONLY = /second wind|you regain|yourself|adrenaline/i;

/** Shows a message only to the person using this window. */
function tellUser(s: AppState, text: string): void {
  if (s.liveObrMode) notifyObrAlert(text, 'WARNING');
  else useAppStore.getState().pushAlertBanner(text, 'prompt', [s.perspective]);
}

const freePretendPosition = (tokens: SceneTokenItem[], start: { x: number; y: number }, cells: number) =>
  findFreePosition(
    start,
    cells,
    tokens.map((t) => ({ ...t.position, cells: t.scale.x })),
    72,
    (p) => p.x >= 40 && p.x <= 1100 && p.y >= 50 && p.y <= 540
  );

export const useAppStore = create<AppState>((set, get) => {
  interface Creature {
    tokenId: string;
    token: SceneTokenItem;
    actor: ActorSheet;
  }
  const creaturesFor = (tokenIds: string[]): Creature[] => {
    const s = get();
    return tokenIds.flatMap((tokenId) => {
      const token = s.tokens.find((t) => t.id === tokenId);
      const actor = actorOfToken(s, tokenId);
      return token && actor ? [{ tokenId, token, actor }] : [];
    });
  };

  const tokensInArea = (center: { x: number; y: number }, sizeFt: number): string[] => {
    const { tokens, sceneGridDpi } = get();
    const radiusPx = Math.max(40, (sizeFt / 5) * sceneGridDpi) + sceneGridDpi * 0.45;
    return tokens.filter((t) => Math.hypot(t.position.x - center.x, t.position.y - center.y) <= radiusPx).map((t) => t.id);
  };

  const askForTarget = (tokenId: string, what: string) => {
    get().pushToast(tokenId, 'Choose a target first', 'amber');
    tellUser(get(), `🎯 Choose a target for ${what} first`);
  };

  const rollTargets = (prompt: PendingCheckPrompt, tokenIds: string[]) => {
    const s = get();
    let rolled = prompt;
    let auraBonus = 0;
    const reactions: ReactionPrompt[] = [];
    for (const tokenId of tokenIds) {
      const actor = actorOfToken(s, tokenId);
      if (!actor) continue;
      const aura =
        prompt.checkType === 'save' || prompt.checkType === 'concentration'
          ? getAuraSaveBonusForToken(tokenId, s.tokens, s.actors, aurasOf(s), s.sceneGridDpi)
          : { bonus: 0, sources: [] };
      auraBonus = aura.bonus;
      rolled = rollTargetInPrompt(rolled, tokenId, inAuras(s, actor, tokenId), undefined, { extraSaveBonus: aura.bonus, auraSources: aura.sources });
      const result = rolled.targets.find((t) => t.tokenId === tokenId);
      const trigger = checkReactionTrigger(prompt);
      const spent = trigger ? usedUpEffects(actor, trigger === 'save-failed' ? 'save' : 'check') : [];
      if (spent.length > 0) get().requestGmCommand({ op: 'end_effects', tokenId, ids: spent });
      if (trigger && result && !result.passed && !result.autoFailed) {
        const what = prompt.hideDc || prompt.blindRoll ? `Failed the ${prompt.sourceName} roll` : `Failed ${prompt.sourceName} (${result.total} vs DC ${result.dc})`;
        reactions.push(...failureOffers(actor, tokenId, trigger, what, { promptId: prompt.id, promptTargetTokenId: tokenId }, {
          conditions: [prompt.conditionOnFail, result.endsConditionOnPass],
        }));
        for (const helper of trigger === 'save-failed' ? creaturesFor(s.tokens.map((t) => t.id)) : []) {
          if (helper.actor.kind !== actor.kind) continue;
          const [self] = creaturesFor([tokenId]);
          const gap = gapFtBetween(
            { position: helper.token.position, size: helper.actor.size }, { position: self.token.position, size: actor.size }, s.sceneGridDpi
          );
          reactions.push(...failureOffers(helper.actor, helper.tokenId, 'ally-save-failed', `${actor.name}: ${what}`, { promptId: prompt.id, promptTargetTokenId: tokenId }, {
            conditions: [prompt.conditionOnFail, result.endsConditionOnPass],
          }).filter((x) => gap <= (reactionRule(helper.actor, x.ruleId)?.it.rangeFt ?? 0)));
        }
      }
      const resistance = (actor.resources || []).find((x) => /legendary_resistance/i.test(x.id) && x.current > 0);
      if (prompt.checkType === 'save' && result && !result.passed && resistance) {
        reactions.push({
          id: newId('rxn-lr'),
          kind: 'legendary_resistance',
          tokenId,
          actorId: actor.id,
          actorName: actor.name,
          title: `Legendary Resistance (${actor.name})`,
          description: `${actor.name} failed the ${prompt.sourceName} Save (${result.total} vs DC ${result.dc}) — use LR (${resistance.current}/${resistance.max}) to turn it into a PASS?`,
          resourceId: resistance.id,
          promptId: prompt.id,
          promptTargetTokenId: tokenId,
          createdAt: Date.now(),
        });
      }
    }
    return { prompts: [rolled], reactions, auraBonus };
  };

  const rollForNpcs = (prompt: PendingCheckPrompt) => {
    const s = get();
    const npcs =
      s.settings.autoRollNpcSaves === false
        ? []
        : prompt.targets.filter((t) => !t.rolled && actorOfToken(s, t.tokenId)?.kind === 'npc').map((t) => t.tokenId);
    const { prompts, reactions } = rollTargets(prompt, npcs);
    return { prompts, reactions };
  };

  /** Changes the token's picture and size to match a new form. */
  const showForm = (tokenId: string, actor: ActorSheet, url: string | undefined) => {
    const cells = sizeToGridCells(actor.size);
    const isPc = actor.kind === 'pc' && !actor.polymorph;
    const fallback = getHostedTokenUrl(isPc ? 'pc' : actor.type, isPc);
    set((s) => ({
      tokens: s.tokens.map((t) =>
        t.id === tokenId
          ? {
              ...t,
              scale: { x: cells, y: cells },
              imageUrl: url || (s.liveObrMode ? fallback : generateSvgTokenDataUrl({ name: actor.name, type: isPc ? 'pc' : actor.type, isPc })),
            }
          : t
      ),
    }));
    if (get().liveObrMode) liveUpdateTokenImage(tokenId, url, fallback, cells);
  };

  const showOriginalForm = (tokenId: string, before: ActorSheet, restored: ActorSheet) =>
    showForm(tokenId, restored, before.polymorph?.originalImage?.url || restored.tokenUrl);

  /** Removes what a spell left on other creatures and on the map. Runs where everyone can be edited. */
  const endLinkedEffects = (actorId: string, spellName: string) => {
    const lower = spellName.toLowerCase();
    if (get().actors[actorId]?.concentratingOn?.spellName.toLowerCase() === lower) {
      get().updateActor(actorId, (a) => ({ ...a, concentratingOn: undefined, updatedAt: Date.now() }));
    }
    for (const other of Object.values(get().actors)) {
      if (!other.activeEffects.some((e) => e.linkedConcentration?.toLowerCase() === lower)) continue;
      get().updateActor(other.id, (a) => {
        const next = {
          ...a,
          activeEffects: a.activeEffects.filter((e) => e.linkedConcentration?.toLowerCase() !== lower),
          updatedAt: Date.now(),
        };
        return { ...next, ac: recalculateActorAc(next) };
      });
    }
    const s = get();
    const mapAuras = s.mapAuras.filter((a) => a.ownerActorId !== actorId || a.linkedConcentration?.toLowerCase() !== lower);
    if (mapAuras.length === s.mapAuras.length) return;
    set({ mapAuras });
    if (s.liveObrMode) livePersistSceneCombat({ combat: s.combat, mapAuras, lockedBeforePause: s.settings.lockedBeforePause });
  };

  /** Carries out one creature's result of a save, check, concentration check or death save. */
  const applyPromptTarget = (prompt: PendingCheckPrompt, t: PendingCheckPrompt['targets'][number]) => {
    const before = actorOfToken(get(), t.tokenId);
    if (!before) return;
    if (t.isConcentration) {
      if (!t.passed) {
        get().clearActorConcentration(before.id);
        get().pushToast(t.tokenId, 'Conc. Lost!', 'purple');
      }
      return;
    }
    if (t.isDeathSave) {
      const change: CreatureChange = (a) => {
        if (t.d20 === 20) return applyHealToActor(a, 1);
        const { successes, failures } = a.deathSaves;
        return {
          ...a,
          deathSaves: t.passed
            ? { successes: Math.min(3, successes + 1), failures }
            : { successes, failures: Math.min(3, failures + (t.d20 === 1 ? 2 : 1)) },
          updatedAt: Date.now(),
        };
      };
      get().updateActor(before.id, change);
      const after = get().actors[before.id];
      const { successes, failures } = after.deathSaves;
      const outcome =
        t.d20 === 20
          ? 'Natural 20: back up with 1 HP!'
          : failures >= 3
            ? 'Dead: 3 failed Death Saves'
            : successes >= 3
              ? 'Stable at 0 HP'
              : `${t.d20 === 1 ? 'Natural 1 counts twice • ' : ''}Successes ${successes}/3, failures ${failures}/3`;
      get().pushToast(t.tokenId, t.d20 === 20 ? '+1 HP' : t.passed ? 'Death Save ✓' : 'Death Save ✗', t.passed ? 'green' : 'red');
      get().addLog({
        id: newId('log-death'),
        timestamp: Date.now(),
        actorName: before.name,
        actorTokenId: t.tokenId,
        kind: 'save',
        title: `${before.name} rolls a Death Save: ${t.total}`,
        body: outcome,
        undoSnapshot: undoSnapshotFor(t.tokenId, before, after),
      });
      return;
    }
    if (t.endsConditionOnPass) {
      if (!t.passed) return;
      get().updateActor(before.id, (a) => removeConditionFromActor(a, t.endsConditionOnPass!));
      get().pushToast(t.tokenId, `${t.endsConditionOnPass} ends`, 'green');
      get().addLog({
        id: newId('log-cond'),
        timestamp: Date.now(),
        actorName: before.name,
        actorTokenId: t.tokenId,
        kind: 'condition',
        title: `${before.name} is no longer ${t.endsConditionOnPass}`,
        body: '',
        undoSnapshot: undoSnapshotFor(t.tokenId, before, get().actors[before.id]),
      });
      return;
    }
    if (t.damageToApply && t.damageType) get().adjustTokenHp(t.tokenId, -t.damageToApply, t.damageType, { sourceTokenId: prompt.sourceTokenId });
    if (prompt.destroysCr !== undefined && !t.passed && before.cr && crValue(before.cr) <= prompt.destroysCr) {
      get().pushToast(t.tokenId, 'Destroyed!', 'red');
      get().updateActor(before.id, (a) => ({ ...a, hp: 0, tempHp: 0, updatedAt: Date.now() }));
      get().addLog({
        id: newId('log-destroyed'), timestamp: Date.now(), actorName: before.name, actorTokenId: t.tokenId, kind: 'damage',
        title: `${before.name} is destroyed`, body: prompt.sourceName, undoSnapshot: undoSnapshotFor(t.tokenId, before, get().actors[before.id]),
      });
      return;
    }
    if (t.conditionToApply && !t.passed) {
      const timing = prompt.repeatSaveTiming ?? (prompt.requestedByDm ? 'end_of_turn' : undefined);
      for (const name of [t.conditionToApply, ...(prompt.alsoOnFail || [])]) get().executeGmCommand({
        op: 'condition',
        tokenId: t.tokenId,
        condition: {
          name,
          roundsRemaining: t.conditionDuration,
          sourceName: prompt.sourceName,
          repeatSave: timing && prompt.checkType === 'save' ? { ability: t.ability, dc: t.dc, timing } : undefined,
          endsOnDamage: prompt.conditionEndsOnDamage,
          untilTurnOf: prompt.conditionUntilTurnOf,
        },
      });
    }
    const left = t.spared ? undefined : t.passed ? prompt.effectOnPass : prompt.effectOnFail;
    if (left) get().executeGmCommand({ op: 'effects', tokenId: t.tokenId, effects: [left] });
    const source = prompt.pushOnFailFt && !t.passed ? get().tokens.find((x) => x.id === prompt.sourceTokenId) : undefined;
    const pushed = source && get().tokens.find((x) => x.id === t.tokenId);
    if (source && pushed) {
      const position = pushTokenPositionAway(source.position, pushed.position, prompt.pushOnFailFt!, get().sceneGridDpi);
      get().executeGmCommand({ op: 'move', tokenId: t.tokenId, position });
    }
  };

  /** Tells a player what stops them, and asks the GM once whether to allow it anyway. */
  const askGmToAllow = (actor: ActorSheet, reasons: string[], label: string, intent: OverrideRequest['intent']) => {
    const s = get();
    const hasGm = !s.liveObrMode || s.partyPlayers.some((p) => p.role === 'GM');
    tellUser(s, `⛔ ${reasons.join(' • ')}${hasGm ? ' — the GM was asked to allow it' : ''}`);
    if (!hasGm || s.overrideRequests.some((o) => o.actorId === actor.id && o.label === label)) return;
    const request: OverrideRequest = {
      id: newId('override'),
      playerId: currentRoleAndPlayer(s).playerId,
      actorId: actor.id,
      actorName: actor.name,
      label,
      reasons,
      intent,
      createdAt: Date.now(),
    };
    set((st) => ({ overrideRequests: [request, ...st.overrideRequests] }));
    if (s.liveObrMode) liveBroadcastEvent({ type: 'override_add', request });
  };

  /**
   * Spends the action, uses or reaction for something a creature does. Players are stopped when a limit is
   * broken and the GM is asked; the GM is only warned. Returns whether it may go ahead.
   */
  const payFor = (
    tokenId: string,
    actor: ActorSheet,
    options: ActOptions,
    reasons: string[],
    what: {
      label: string;
      cost: ActionCost;
      attacks?: number;
      action?: MonsterAction;
      intent: OverrideRequest['intent'];
    }
  ): boolean => {
    const s = get();
    const { role } = currentRoleAndPlayer(s);
    const tracked = isTrackedInCombat(s.combat, tokenId) && !options.asReaction;
    const spent = spendTurnCost(actor, what.cost, {
      attacks: what.attacks,
      light: what.action?.isLightWeapon,
      nick: what.action?.mastery === 'nick' && what.action.mastered,
      melee: what.action?.attackType === 'melee',
    });
    const problems = [...new Set(reasons)];
    const uses = what.action?.uses;
    if (uses && uses.current <= 0) problems.push(`${what.action!.name} has no uses left`);
    if (tracked && what.cost !== 'none') {
      const unable = cannotActReason(actor);
      if (unable) problems.push(unable);
      const offTurn = s.combat.order[s.combat.turnIndex]?.tokenId !== tokenId;
      if (offTurn && what.cost !== 'reaction' && what.cost !== 'legendary') problems.push(`It is not ${actor.name}'s turn`);
      if (spent.error) problems.push(spent.error);
    }

    if (problems.length > 0 && !options.override) {
      if (areLimitsEnforced(s.settings, role)) {
        get().pushToast(tokenId, problems[0], 'amber');
        askGmToAllow(actor, problems, what.label, what.intent);
        return false;
      }
      tellUser(s, `⚠️ ${problems.join(' • ')}`);
    }

    if (tracked || uses) {
      get().updateActor(actor.id, (a) => ({
        ...a,
        turnUsage: tracked
          ? spendTurnCost(a, what.cost, {
              attacks: what.attacks,
              light: what.action?.isLightWeapon,
              nick: what.action?.mastery === 'nick' && what.action.mastered,
              melee: what.action?.attackType === 'melee',
            }).usage
          : a.turnUsage,
        actions: uses
          ? a.actions.map((x) =>
              x.id === what.action!.id && x.uses ? { ...x, uses: { ...x.uses, current: Math.max(0, x.uses.current - 1) } } : x
            )
          : a.actions,
      }));
    }
    return true;
  };

  const dealDamage = (
    source: ActorSheet, sourceTokenId: string, target: ActorSheet, targetTokenId: string, name: string, amount: number, type: DamageType
  ) => {
    const entry = damageLog(source, sourceTokenId, target, targetTokenId, name, amount, type);
    get().publishResults({ logs: [entry] });
    const command = damagesAtOnce(get().settings) ? damageCommandFor(entry) : undefined;
    if (command) get().requestGmCommand(command);
  };

  /** Gives a creature another form: its numbers, size and picture. */
  const takeForm = (tokenId: string, form: Monster5e, mode: 'wild_shape' | 'polymorph' | 'custom') => {
    const s = get();
    const tok = s.tokens.find((t) => t.id === tokenId);
    const actorId = tok?.metadata?.actorId as string | undefined;
    if (!actorId || !s.actors[actorId]) return;
    const scale = sizeToGridCells(form.size);
    const transformed = applyPolymorph(s.actors[actorId], form, mode);
    if (transformed.polymorph && !transformed.polymorph.originalImage) {
      const hosted = typeof tok?.metadata.hostedTokenUrl === 'string' ? tok.metadata.hostedTokenUrl : undefined;
      const prevUrl = hosted || (tok?.imageUrl.startsWith('http') ? tok.imageUrl : undefined);
      if (prevUrl) {
        transformed.polymorph.originalImage = {
          url: prevUrl,
          width: 256,
          height: 256,
          mime: 'image/png',
          dpi: 256,
        };
      }
    }
    const formUrl = form.tokenUrl || getHostedTokenUrl(form.type, false);
    set({
      actors: { ...s.actors, [actorId]: transformed },
      tokens: s.tokens.map((t) =>
        t.id === tokenId
          ? {
              ...t,
              scale: { x: scale, y: scale },
              imageUrl: s.liveObrMode
                ? formUrl
                : generateSvgTokenDataUrl({ name: form.name, type: form.type, cr: form.cr, accentColor: '#f59e0b' }),
            }
          : t
      ),
    });
    if (s.liveObrMode) {
      livePersistActor(tokenId, transformed);
      liveUpdateTokenImage(tokenId, formUrl, getHostedTokenUrl(form.type, false), scale);
    }
    get().pushToast(tokenId, `→ ${form.name}`, 'purple');
  };

  /** Carries out a button that a class feature or an ongoing spell gives. */
  const runFeatureButton = (tokenId: string, action: MonsterAction, options: ActOptions) => {
    const s = get();
    const rule = action.rule!;
    const [self] = creaturesFor([tokenId]);
    if (!self) return;
    const { actor } = self;
    if (rule.opensForms && !options.form) {
      set({ polymorphTokenId: tokenId, polymorphAction: action });
      return;
    }
    const type = options.damageType && action.damageTypes?.includes(options.damageType) ? options.damageType : action.damageType;
    const label = action.name;
    const stamp = turnStamp(s);

    // Who it is about
    const wantsOthers = rule.target !== 'self' || Boolean(rule.attacks);
    let targetIds = [tokenId];
    if (action.aoe && (rule.fromSelf || options.originOverride)) {
      targetIds = tokensInArea(options.originOverride || self.token.position, action.aoe.sizeFt).filter((id) => id !== tokenId);
    } else if (wantsOthers) {
      targetIds = options.targetIds ?? get().getMyTargets();
      if (targetIds.length === 0 && action.aoe) {
        get().startMapPlacement({
          kind: 'aoe', shape: action.aoe.shape, sizeFt: action.aoe.sizeFt, label, color: '#ef4444', casterTokenId: tokenId, action,
        });
        return;
      }
      if (targetIds.length === 0) {
        askForTarget(tokenId, label);
        return;
      }
    }
    let targets = creaturesFor(targetIds);
    const strikes = rule.strikeEach && strongestAttack(actor, rule.strikeEach);
    if (rule.sparesAllies) targets = targets.filter((t) => t.actor.kind !== actor.kind);
    if (rule.onlyTypes) {
      targets = targets.filter((t) => rule.onlyTypes!.some((type) => t.actor.type.toLowerCase().includes(type)));
      if (targets.length === 0) {
        tellUser(s, `${label} only affects: ${rule.onlyTypes.join(', ')}`);
        return;
      }
    }

    // What it costs
    const reasons: string[] = [];
    const pool = action.resourceId ? (actor.resources || []).find((x) => x.id === action.resourceId) : undefined;
    const amount = rule.askAmount ? Math.max(1, Math.floor(options.amount ?? 1)) : 0;
    const poolCost = rule.askAmount ? amount : rule.poolCost ?? 0;
    if (action.resourceId && (!pool || pool.current < poolCost)) {
      const left = pool?.current ?? 0;
      reasons.push(left === 0 ? `${pool?.name || label} is used up` : `${label} needs ${poolCost}, and only ${left} ${pool!.name} left`);
    }
    const slot = rule.anySlot
      ? [...actor.spellSlots].sort((a, b) => a.level - b.level).find((p) => p.current > 0 && (rule.anySlot !== 'pact' || p.isPact))
      : rule.slotLevel === undefined ? undefined : actor.spellSlots.find((p) => p.level === rule.slotLevel && p.current > 0);
    if (rule.anySlot && !slot) reasons.push('No spell slot left');
    if (rule.slotLevel !== undefined && !slot) reasons.push(`No level ${rule.slotLevel} spell slot left`);
    const second = rule.alsoPool ? (actor.resources || []).find((x) => x.id === rule.alsoPool) : undefined;
    if (rule.alsoPool && !second?.current) reasons.push(`${second?.name || label} is used up`);
    if (rule.strikeEach && !strikes) reasons.push(`No ${rule.strikeEach} weapon is ready`);
    if (rule.endConditions && !rule.effect && !action.healDice && !targets.some((t) => t.actor.conditions.some((c) => rule.endConditions!.includes(c.name)))) {
      reasons.push(`No target has one of these conditions: ${rule.endConditions.join(', ')}`);
    }
    if (rule.oncePerTurn && stamp && actor.turnUsage?.ruleTurns?.[rule.id] === stamp) reasons.push(`${label} was already used this turn`);
    if (rule.blocked) reasons.push(rule.blocked);
    if (rule.maxTargets && targets.length > rule.maxTargets) reasons.push(`${label} affects at most ${rule.maxTargets} creatures`);
    const reach = rule.rangeFt ?? (rule.attacks || rule.strikeEach === 'melee' ? 5 : undefined);
    if (reach !== undefined && !action.aoe) {
      for (const t of targets) {
        if (t.tokenId === tokenId) continue;
        const gap = gapFtBetween(
          { position: self.token.position, size: actor.size }, { position: t.token.position, size: t.actor.size }, s.sceneGridDpi
        );
        if (gap > reach + 2) reasons.push(`${t.actor.name} is ${Math.round(gap)} ft away (range ${reach} ft)`);
      }
    }
    if (rule.regain) {
      const refilled = (actor.resources || []).find((x) => x.id === rule.regain!.poolId);
      if (refilled && refilled.current >= refilled.max) reasons.push(`${refilled.name} is already full`);
    }
    if (rule.regainSlot && !rule.overMax && !actor.spellSlots.some((p) => p.level === rule.regainSlot && !p.isPact && p.current < p.max)) {
      reasons.push(`No spent level ${rule.regainSlot} spell slot`);
    }
    const paid = payFor(tokenId, actor, options, reasons, {
      label, cost: costOfAction({ ...action, attackBonus: undefined }), action,
      intent: { kind: 'ability', tokenId, action, targetIds, amount: options.amount, damageType: options.damageType },
    });
    if (!paid) return;

    // What happens to the character
    get().updateActor(actor.id, (a) => {
      let slotPaid = !slot;
      const usage = getTurnUsage(a);
      const next: ActorSheet = {
        ...a,
        resources: (a.resources || []).map((x) => {
          const gain = x.id === rule.regain?.poolId ? rule.regain.amount : 0;
          const cost = (x.id === pool?.id ? poolCost : 0) + (x.id === rule.alsoPool ? 1 : 0);
          return gain || cost ? { ...x, current: Math.max(0, Math.min(x.max, x.current - cost + gain)) } : x;
        }),
        spellSlots: a.spellSlots.map((p) => {
          if (!slotPaid && p.level === slot!.level && Boolean(p.isPact) === Boolean(slot!.isPact)) {
            slotPaid = true;
            return { ...p, current: p.current - 1 };
          }
          if (rule.regainPact && p.isPact) return { ...p, current: Math.min(p.max, p.current + rule.regainPact) };
          return p.level === rule.regainSlot && !p.isPact ? { ...p, current: rule.overMax ? p.current + 1 : Math.min(p.max, p.current + 1) } : p;
        }),
        turnUsage:
          ((rule.extraAction || rule.extraAttack) && isTrackedInCombat(s.combat, tokenId)) || (rule.oncePerTurn && stamp)
            ? {
                ...usage,
                extraActions: usage.extraActions + (rule.extraAction ? 1 : 0),
                attacksLeft: usage.attacksLeft + (rule.extraAttack ? 1 : 0),
                ruleTurns: rule.oncePerTurn && stamp ? { ...usage.ruleTurns, [rule.id]: stamp } : usage.ruleTurns,
              }
            : a.turnUsage,
        updatedAt: Date.now(),
      };
      return next;
    });
    if (rule.endEffect) endEffectNamed(actor.id, rule.endEffect);
    if (options.form) takeForm(tokenId, options.form, 'wild_shape');

    const notes: string[] = [];
    let shown: VirtualDiceRoll | undefined;
    const rollNamed = (dice: string): number => {
      if (/^\d+$/.test(dice)) return Number(dice);
      shown = rollDiceExpression(dice, { label, actorName: actor.name, actorId: actor.id });
      return shown.total;
    };
    const names = targets.map((t) => t.actor.name).join(', ');

    if (rule.movesMark) {
      const held = actor.activeEffects.find((e) => e.source === rule.movesMark && e.modifiers.some((m) => m.vs));
      const source = `${rule.movesMark}|${actor.id}`;
      for (const c of creaturesFor(s.tokens.map((t) => t.id))) {
        const ids = c.actor.activeEffects.filter((e) => e.source === source).map((e) => e.id);
        if (ids.length > 0) get().requestGmCommand({ op: 'end_effects', tokenId: c.tokenId, ids });
      }
      const marked = targets[0];
      if (held && marked) {
        get().updateActor(actor.id, (a) => ({
          ...a,
          activeEffects: a.activeEffects.map((e) => (e.id === held.id ? { ...e, modifiers: e.modifiers.map((m) => ({ ...m, vs: marked.actor.id })) } : e)),
        }));
        get().requestGmCommand({ op: 'effects', tokenId: marked.tokenId, effects: [markOn(actor, held)] });
        notes.push(`now on ${marked.actor.name}`);
      }
    }
    if (rule.effect) {
      const { on, ...effect } = rule.effect;
      const given: ActiveEffect = { ...effect, id: newId('eff-f'), enabled: true };
      const receivers = on === 'targets' ? targets.map((t) => t.tokenId) : [tokenId];
      receivers.forEach((id) => get().requestGmCommand({ op: 'effects', tokenId: id, effects: [given] }));
      notes.push(on === 'targets' ? `${effect.name}: ${names}` : effect.name);
    }
    const share = (total: number): number[] =>
      targets.map((_, i) => (rule.share ? Math.floor(total / targets.length) + (i < total % targets.length ? 1 : 0) : total));
    const healing = rule.askAmount ? amount : action.healDice ? rollNamed(action.healDice) : 0;
    if (healing > 0) {
      share(healing).forEach((hp, i) => get().requestGmCommand({ op: 'heal', tokenId: targets[i].tokenId, amount: hp, toHalf: rule.toHalf }));
      notes.push(`${healing} HP${wantsOthers ? ` to ${names}` : ''}`);
    }
    if (action.tempHpDice) {
      const gained = rollNamed(action.tempHpDice);
      const receivers = rule.target === 'self' ? [tokenId] : targets.map((t) => t.tokenId);
      receivers.forEach((id) => get().requestGmCommand({ op: 'temp_hp', tokenId: id, amount: gained }));
      notes.push(`${gained} Temp HP`);
    }
    for (const t of targets) {
      const had = rule.endConditions?.filter((n) => t.actor.conditions.some((c) => c.name === n)) || [];
      const ending = rule.endOne ? had.slice(0, 1) : had;
      if (ending.length === 0) continue;
      get().requestGmCommand({ op: 'end_conditions', tokenId: t.tokenId, names: ending });
      notes.push(`${ending.join(', ')} ends on ${t.actor.name}`);
    }
    if (rule.regain) notes.push(`${(actor.resources || []).find((x) => x.id === rule.regain!.poolId)?.name || 'Uses'} +${rule.regain.amount >= 99 ? 'all' : rule.regain.amount}`);
    if (rule.regainSlot) notes.push(`a level ${rule.regainSlot} spell slot is back`);
    if (rule.regainPact) notes.push(`Pact Magic slots +${rule.regainPact >= 99 ? 'all' : rule.regainPact}`);
    if (rule.extraAction) notes.push('one more action this turn');
    if (rule.extraAttack) notes.push('one more attack this turn');

    if (action.saveAbility) {
      if (action.aoe) get().placeAoeTemplate(action.aoe.shape, action.aoe.sizeFt, label, options.originOverride || self.token.position);
      const dc = action.saveDc ?? getSpellSaveDc(actor);
      const rolledDamage = action.damageDice ? rollNamed(action.damageDice) : undefined;
      const trigger = action.autoTriggers?.[0];
      const prompt: PendingCheckPrompt = {
        id: newId('prompt-f'), title: `${label} (DC ${dc} ${action.saveAbility.toUpperCase()} Save)`, sourceName: label, sourceTokenId: tokenId,
        checkType: 'save', dc, ability: action.saveAbility, damageDice: action.damageDice, rolledDamage, damageType: type,
        halfOnSuccess: action.halfOnSave, conditionOnFail: trigger?.conditionOnFail, conditionDuration: trigger?.conditionDuration,
        repeatSaveTiming: trigger?.repeatSaveEndOfTurn ? 'end_of_turn' : undefined, conditionUntilTurnOf: rule.untilTurnOf,
        alsoOnFail: rule.alsoConditions, destroysCr: rule.destroysCr, conditionEndsOnDamage: rule.endsOnDamage, effectOnFail: rule.onFail, effectOnPass: rule.onPass, pushOnFailFt: rule.pushFt,
        targets: targets.map((t) => ({
          tokenId: t.tokenId, tokenName: t.actor.name, ability: action.saveAbility!, dc, damageType: type,
          conditionToApply: trigger?.conditionOnFail, conditionDuration: trigger?.conditionDuration,
        })),
        createdAt: Date.now(),
      };
      const saves = targets.length > 0 ? rollForNpcs(prompt) : { prompts: [], reactions: [] };
      get().publishResults(saves);
      notes.push(`DC ${dc} ${action.saveAbility.toUpperCase()} save: ${names || 'nobody in the area'}`);
    } else if (rule.hits) {
      const dealt = rollNamed(rule.hits.dice);
      targets.forEach((t) => dealDamage(actor, tokenId, t.actor, t.tokenId, label, dealt, type || rule.hits!.type));
    } else if (action.damageDice) {
      notes.push(`rolled ${rollNamed(action.damageDice)}`);
    }

    if (rule.note) notes.push(rule.note);
    get().pushToast(tokenId, label, 'cyan');
    get().publishResults({
      logs: [{
        id: newId('log-act'), timestamp: Date.now(), actorName: actor.name, actorTokenId: tokenId,
        kind: healing > 0 ? 'heal' : 'system', title: `${actor.name} uses ${label}`, body: notes.join(' • '), roll: shown,
      }],
      roll: shown,
    });
    if (rule.attacks) {
      const strike = { ...rule.attacks.action, damageType: type || rule.attacks.action.damageType, tags: [...(rule.attacks.action.tags || []), ...(rule.addsTag ? [rule.addsTag] : [])] };
      for (let i = 0; i < rule.attacks.count; i++) makeAttack(tokenId, strike, targets[i % targets.length].tokenId, 'normal');
    }
    if (strikes) targets.forEach((t) => makeAttack(tokenId, strikes, t.tokenId, 'normal'));
  };

  /** Ends an effect of a character early, and its spell with it. */
  const endEffectNamed = (actorId: string, name: string) => {
    const actor = get().actors[actorId];
    const ending = actor?.activeEffects.find((e) => e.name === name || e.source === name);
    if (!ending) return;
    if (ending.linkedConcentration && actor.concentratingOn?.spellName === ending.linkedConcentration) {
      get().clearActorConcentration(actorId);
    }
    get().updateActor(actorId, (a) => {
      const next = { ...a, activeEffects: a.activeEffects.filter((e) => e.id !== ending.id), updatedAt: Date.now() };
      return { ...next, ac: recalculateActorAc(next) };
    });
  };

  /** Ends what lasts until this creature's turn starts or ends, on every creature. */
  const endTurnLimits = (actorId: string, at: 'start' | 'end') => {
    for (const a of Object.values(get().actors)) {
      if (endAtTurn(a, actorId, at) === a) continue;
      get().updateActor(a.id, (cur) => {
        const next = endAtTurn(cur, actorId, at);
        return next === cur ? cur : { ...next, ac: recalculateActorAc(next) };
      });
    }
  };

  /** Class features that do something by themselves at the start or end of a turn. */
  const runTurnRules = (tokenId: string, at: 'start' | 'end') => {
    const actor = actorOfToken(get(), tokenId);
    if (!actor) return;
    for (const o of compileFeatures(actor).turns) {
      if (o.it.at !== at || !(o.it.when || []).every((w) => meets(actor, w))) continue;
      const heal = o.it.heal ? resolveAmount(o.it.heal, o) : 0;
      if (heal > 0 && actor.hp < actor.maxHp) get().requestGmCommand({ op: 'heal', tokenId, amount: heal });
      const ending = o.it.endOneOf?.find((n) => actor.conditions.some((c) => c.name === n));
      if (ending) get().requestGmCommand({ op: 'end_conditions', tokenId, names: [ending] });
      if (o.it.regain) get().adjustActorResource(actor.id, o.it.regain.pool, resolveAmount(o.it.regain.amount, o));
    }
  };

  /** Uses that come back when Initiative is rolled, and the questions some features ask then. */
  const startOfCombat = (tokenId: string, actor: ActorSheet): ReactionPrompt[] => {
    const offers = reactionsFor(actor, 'initiative').filter((o) => {
      const pool = (actor.resources || []).find((r) => r.id === o.it.regain?.pool);
      return !pool || pool.current < pool.max;
    });
    for (const o of compileFeatures(actor).initiative) {
      const pool = (actor.resources || []).find((r) => r.id === o.it.pool);
      const upTo = resolveAmount(o.it.upTo, o);
      if (!pool || pool.current >= Math.min(upTo, pool.max) || (o.it.onlyWhenEmpty && pool.current > 0)) continue;
      get().adjustActorResource(actor.id, pool.id, upTo - pool.current);
    }
    return offers.map((o) => reactionPrompt(actor, tokenId, o, 'Combat begins.'));
  };

  /** Rolls one attack against one target and sends out everything that follows from it. */
  const makeAttack = (
    attackerTokenId: string,
    action: MonsterAction,
    targetId: string,
    mode: 'normal' | 'adv' | 'dis',
    options: {
      offhand?: boolean;
      settled?: { d20: number; bonus: number };
      rng?: (sides: number) => number;
      opportunity?: boolean;
      /** Half of the damage lands even on a miss. */
      halfOnMiss?: boolean;
      /** Several attacks of one spell: their results are held together until everyone has answered. */
      cast?: { commands: GmCommand[]; held: boolean };
    } = {}
  ) => {
    const s = get();
    const atkTok = s.tokens.find((t) => t.id === attackerTokenId);
    const targetTok = s.tokens.find((t) => t.id === targetId);
    const attacker = actorOfToken(s, attackerTokenId);
    const target = actorOfToken(s, targetId);
    if (!atkTok || !targetTok || !attacker || !target) return;

    const gapTo = (a: { token: SceneTokenItem; actor: ActorSheet }) =>
      gapFtBetween({ position: a.token.position, size: a.actor.size }, { position: targetTok.position, size: target.size }, s.sceneGridDpi);
    const gapFt = gapTo({ token: atkTok, actor: attacker });
    const stamp = turnStamp(s);
    const {
      log, autoPrompts, reactionPrompts, consumedResourceIds, resetToggleIds, masteryEffects, features, tags, mode: rolledMode,
    } = resolveAttackAction(attacker, inAuras(s, target, targetId), targetId, action, {
      attackerTokenId,
      mode,
      settled: options.settled,
      rng: options.rng,
      moment: {
        turnStamp: stamp,
        ownTurn: !s.combat.active || s.combat.order[s.combat.turnIndex]?.tokenId === attackerTokenId,
        allyByTarget: creaturesFor(s.tokens.map((t) => t.id)).some(
          (c) =>
            c.tokenId !== attackerTokenId && c.tokenId !== targetId && c.actor.kind === attacker.kind &&
            !cannotActReason(c.actor) && gapTo(c) <= 5
        ),
        gapFt,
        offhand: options.offhand,
        opportunity: options.opportunity,
      },
    });
    const dropVex = Boolean(masteryEffects?.consumeVexOnAttacker);
    const dropSap = Boolean(masteryEffects?.consumeSapOnAttacker);
    const addVex = Boolean(masteryEffects?.vexOnAttacker);
    const { spent } = features;
    const usedUp = options.settled ? [] : usedUpEffects(attacker, 'attack', target.id);
    const selfNames = new Set(features.selfEffects.map((e) => e.name));
    const poolsSpent = Object.keys(spent.pools).length > 0 || spent.slotLevel !== undefined || spent.bonus || spent.onceIds.length > 0;
    if (
      consumedResourceIds.length > 0 || resetToggleIds.length > 0 || dropVex || dropSap || addVex ||
      usedUp.length > 0 || selfNames.size > 0 || poolsSpent || spent.toggles.length > 0
    ) {
      let slotPaid = spent.slotLevel === undefined;
      get().updateActor(attacker.id, (a) => ({
        ...a,
        turnUsage:
          stamp && (spent.onceIds.length > 0 || spent.bonus)
            ? { ...getTurnUsage(a), ...(spent.bonus && isTrackedInCombat(s.combat, attackerTokenId) ? { bonusUsed: true } : {}), ruleTurns: { ...a.turnUsage?.ruleTurns, ...Object.fromEntries(spent.onceIds.map((id) => [id, stamp])) } }
            : a.turnUsage,
        spellSlots: a.spellSlots.map((p) => {
          if (slotPaid || p.level !== spent.slotLevel || p.current <= 0) return p;
          slotPaid = true;
          return { ...p, current: p.current - 1 };
        }),
        activeEffects: [
          ...features.selfEffects,
          ...a.activeEffects.filter((e) => {
            if (usedUp.includes(e.id) || selfNames.has(e.name)) return false;
            const lower = e.name.toLowerCase();
            return !((dropVex || addVex) && lower.includes('vexed')) && !(dropSap && lower.includes('sapped'));
          }),
          ...(addVex
            ? [
                {
                  id: newId('eff-vex'),
                  name: 'Vexed (Adv next)',
                  source: `${action.name} [Vex]`,
                  // Lasts until the end of the attacker's next turn, and effects count down at the end of each turn.
                  durationRounds: 2,
                  enabled: true,
                  modifiers: [{ target: 'advantage_on' as const, value: 'attack_next' }],
                },
              ]
            : []),
        ],
        resources: (a.resources || []).map((x) =>
          consumedResourceIds.includes(x.id) || spent.pools[x.id]
            ? { ...x, current: Math.max(0, x.current - (spent.pools[x.id] || 0) - (consumedResourceIds.includes(x.id) ? 1 : 0)) }
            : x
        ),
        combatToggles: (a.combatToggles || []).map((t) => (resetToggleIds.includes(t.id) || spent.toggles.includes(t.id) ? { ...t, enabled: false } : t)),
      }));
    }

    // Damage and the marks a weapon leaves wait while the target can still turn the hit into a miss.
    const commands: GmCommand[] = [];
    const extraLogs: CombatLogEntry[] = [];
    if (action.conditionOnHit && log.attackSummary?.hit) {
      const { name, escapeDc, rounds, untilTurnOf, also = [] } = action.conditionOnHit;
      const land = (condition: string): AppliedCondition => ({
        name: condition,
        sourceName: `${attacker.name}: ${action.name}`,
        roundsRemaining: rounds,
        untilTurnOf,
        escapeCheck: escapeDc ? { ability: 'str', skill: 'athletics', dc: escapeDc } : undefined,
      });
      log.attackSummary.conditionOnHit = land(name);
      also.forEach((n) => commands.push({ op: 'condition', tokenId: targetId, condition: land(n) }));
    }
    if (options.halfOnMiss && log.attackSummary && !log.attackSummary.hit && action.damageDice) {
      const half = Math.floor(rollDiceExpression(action.damageDice, { rng: options.rng }).total / 2);
      extraLogs.push(damageLog(attacker, attackerTokenId, target, targetId, `${action.name} (half on a miss)`, half, action.damageType || 'force'));
    }

    const damage = damagesAtOnce(s.settings) ? damageCommandFor(log) : undefined;
    if (damage) commands.push(damage);
    const attacked = options.settled ? [] : usedUpEffects(target, 'attacked', attacker.id);
    if (attacked.length > 0) get().requestGmCommand({ op: 'end_effects', tokenId: targetId, ids: attacked });
    const marks: ActiveEffect[] = [...features.targetEffects];
    if (masteryEffects?.sapOnTarget) {
      marks.push({
        id: newId('eff-sap'),
        name: 'Sapped (Disadv next)',
        source: `${action.name} [Sap]`,
        durationRounds: 1,
        enabled: true,
        modifiers: [{ target: 'disadvantage_on', value: 'attack_next' }],
      });
    }
    if (masteryEffects?.slowOnTarget) {
      marks.push({
        id: newId('eff-slow'),
        name: 'Slowed (-10 ft)',
        source: `${action.name} [Slow]`,
        durationRounds: 1,
        enabled: true,
        modifiers: [{ target: 'speed', value: -10 }],
      });
    }
    const turnActorId = turnOwner(s)?.id || attacker.id;
    if (log.attackSummary?.hit) {
      // Some defenses work against a creature once it has hit.
      for (const o of compileFeatures(target).whenHit) {
        marks.push({
          id: newId('eff-guard'), name: `${o.it.name}: ${attacker.name}`, source: o.it.name, enabled: true,
          modifiers: o.it.mods.map((m) => ({ ...resolveModifier(m, o.vars, o.chosen), vs: attacker.id })), untilTurnOf: { actorId: turnActorId, at: 'end' },
        });
      }
    }
    if (marks.length > 0) commands.push({ op: 'effects', tokenId: targetId, effects: marks });
    if (features.condition) {
      commands.push({
        op: 'condition',
        tokenId: targetId,
        condition: { name: features.condition.name, roundsRemaining: features.condition.rounds, sourceName: `${attacker.name}: ${action.name}` },
      });
    }
    if (features.selfTempHp) {
      const gained = rollDiceExpression(features.selfTempHp.includes('d') ? features.selfTempHp : `0d4+${features.selfTempHp}`).total;
      commands.push({ op: 'temp_hp', tokenId: attackerTokenId, amount: gained });
    }
    // Some protections hurt a creature that hits in melee, once on each turn.
    const thorns = log.attackSummary?.hit && (action.attackType === 'melee' || tags.has('melee-spell')) && gapFt <= 5
      ? collectActiveModifiers(target).filter((m) => m.target === 'melee_thorns') : [];
    for (const m of thorns) {
      const [dice, type] = String(m.value).split(' ');
      const ruleId = `thorns:${m.value}`;
      if (m.oncePerTurn && stamp) {
        if (target.turnUsage?.ruleTurns?.[ruleId] === stamp) continue;
        commands.push({ op: 'rule_used', tokenId: targetId, ruleId, turn: stamp });
      }
      extraLogs.push(damageLog(target, targetId, attacker, attackerTokenId, m.label || 'Protection', rollDiceExpression(dice.includes('d') ? dice : `0d4+${dice}`).total, (type || 'force') as DamageType));
    }
    for (const entry of extraLogs) {
      const back = damagesAtOnce(s.settings) ? damageCommandFor(entry) : undefined;
      if (back) commands.push(back);
    }
    const pushFt = Math.max(masteryEffects?.pushTargetFt || 0, features.pushFt || 0);
    if (pushFt) {
      const position = pushTokenPositionAway(atkTok.position, targetTok.position, pushFt, s.sceneGridDpi);
      commands.push({ op: 'move', tokenId: targetId, position });
      get().pushToast(targetId, `💨 Push ${pushFt} ft!`, 'cyan');
    }
    const shield = reactionPrompts.find((x) => x.kind === 'shield_spell');
    if (shield) Object.assign(shield, { heldCommands: commands, castId: log.id });

    const saves = autoPrompts.map((p) => rollForNpcs(p));
    const hit = log.attackSummary;
    if (hit) hit.tags = [...tags];
    // A miss may still become a hit, so its results wait for the answer.
    const again =
      hit && !hit.hit && !options.settled
        ? failureOffers(attacker, attackerTokenId, 'attack-missed', `${action.name} missed ${target.name} (${hit.attackTotal} vs AC ${hit.targetAc})`, {
            castId: log.id,
            heldCommands: commands,
            retry: {
              action,
              targetTokenId: targetId,
              d20: hit.attackD20,
              otherD20: rolledMode === 'normal' ? undefined : log.roll?.groups[0]?.dice.find((d) => !d.kept)?.value,
              total: hit.attackTotal,
              ac: hit.targetAc,
              mode: rolledMode,
              offhand: options.offhand,
            },
          }, { tags: [...tags] })
        : [];
    const helpers =
      hit?.hit && !options.settled
        ? creaturesFor(s.tokens.map((t) => t.id))
            .filter((c) => c.actor.kind !== attacker.kind)
            .flatMap((c) =>
              helperOffers(c.actor, c.tokenId, {
                attacker: attacker.name, target: target.name, total: hit.attackTotal, ac: hit.targetAc, damage: hit.damageTotal, isCrit: hit.isCrit,
                gapToAttackerFt: gapFtBetween(
                  { position: c.token.position, size: c.actor.size }, { position: atkTok.position, size: attacker.size }, s.sceneGridDpi
                ),
              }, { castId: log.id, heldCommands: commands, attackLogId: log.id })
            )
        : [];
    const strikeBacks = reactionsFor(target, 'attacked')
      .filter((o) => gapFt <= (o.it.rangeFt ?? 5) && (!o.it.sizes || o.it.sizes.includes(attacker.size)))
      .map((o) => reactionPrompt(target, targetId, o, `${attacker.name} attacked: strike back.`, { sourceTokenId: attackerTokenId }));
    get().pushToast(
      targetId,
      hit?.isCrit ? 'CRIT!' : hit?.hit ? `HIT (${hit.damageTotal})` : hit?.grazeApplied ? `GRAZE (${hit.damageTotal})` : 'MISS',
      hit?.hit || hit?.grazeApplied ? 'amber' : 'cyan'
    );
    get().publishResults({
      logs: [log, ...extraLogs],
      roll: log.roll,
      prompts: saves.flatMap((x) => x.prompts),
      reactions: [...reactionPrompts, ...helpers, ...strikeBacks, ...again, ...saves.flatMap((x) => x.reactions)],
    });
    if (shield || helpers.length > 0 || again.length > 0) return;
    if (options.cast?.held) options.cast.commands.push(...commands);
    else commands.forEach((c) => get().requestGmCommand(c));
  };

  return {
  initialized: false,
  liveObrMode: false,
  isBackgroundWindow: false,
  overrideRequests: [],
  obrRole: 'GM',
  obrPlayerId: 'GM',
  partyPlayers: DEFAULT_PARTY_PLAYERS,
  sceneGridDpi: DEFAULT_PX_PER_5FT,
  pendingBindTokenId: null,
  pendingMapPlacement: null,
  savedEncounters: [],
  alertBanner: null,
  sceneReady: true,
  activeSceneId: 'scene-dragon-lair',
  scenes: initialScenes,
  obrStats: initialStats,
  perspective: 'GM',
  settings: DEFAULT_ROOM_SETTINGS,
  tokens: firstScene.tokens,
  actors: firstScene.actors,
  combat: firstScene.combat,
  logs: [
    {
      id: 'log-welcome',
      timestamp: Date.now(),
      actorName: 'Plutonium OBR v2.1',
      kind: 'system',
      title: 'Pretend Room v2.1.0 — DM Request Roll & Strict Private Prompts are ready!',
      body: 'Includes the 📢 Request Roll button (Skill/Ability/Save, Hide DC, Blind Roll), Auto-Roll NPC Saves, per-player Prompt/Reaction visibility, and OBR Toast + Red Badge + sound alerts!',
    },
  ],
  pendingPrompts: [],
  pendingReactions: [],
  aoeTemplates: [],
  mapAuras: firstScene.mapAuras || [],
  toasts: [],
  latestRoll: null,
  showDiceOverlay: false,
  activeSheetTokenId: null,
  activeModalTab: null,
  polymorphTokenId: null,
  vaultEntries: [],
  journals: [],
  entitiesVersion: 0,

  bootstrap: async () => {
    if (get().initialized) return;
    await ensureSeeded();
    const [vaultEntries, journals, savedEncounters] = await Promise.all([
      listVaultCharacters(),
      listJournals(),
      listEncounters(),
    ]);
    if (vaultEntries.length === 0) {
      const seedEntries: CharacterVaultEntry[] = ['actor-aldric', 'actor-lyra', 'actor-vex']
        .map((id) => get().actors[id])
        .filter(Boolean)
        .map((sheet) => ({
          id: `vault-${sheet.id}`,
          name: sheet.name,
          subtitle: `${sheet.race || ''} ${sheet.classes.map((c) => `${c.className} ${c.level}`).join('/')}`.trim(),
          level: sheet.level,
          classSummary: sheet.classes.map((c) => `${c.className} ${c.level}`).join(', '),
          race: sheet.race,
          ownerPlayerId: sheet.ownerPlayerId,
          edition: sheet.edition,
          sheet,
          updatedAt: Date.now(),
        }));
      for (const e of seedEntries) await saveCharacterToVault(e);
      set({ vaultEntries: seedEntries, journals, savedEncounters, initialized: true });
      return;
    }
    set({ vaultEntries, journals, savedEncounters, initialized: true });
  },

  attachLiveState: (patch) => {
    set((s) => {
      const next = { ...s, ...patch };
      return {
        ...patch,
        obrStats: computeStats(
          next.settings,
          next.combat,
          next.tokens,
          next.actors,
          next.perspective,
          s.obrStats.batchWriteCount,
          next.settings.lockedBeforePause
        ),
      };
    });
  },

  applyLiveBroadcast: (ev) => {
    if (ev.type === 'log') {
      // This window's own messages come back too, and may be older than what it has done since.
      set((s) => (s.logs.some((l) => l.id === ev.entry.id) ? s : { logs: [ev.entry, ...s.logs].slice(0, 80) }));
    } else if (ev.type === 'log_update') {
      set((s) => ({ logs: s.logs.map((l) => (l.id === ev.entry.id ? mergeLogVersions(l, ev.entry) : l)) }));
    } else if (ev.type === 'roll') {
      set({ latestRoll: ev.roll, showDiceOverlay: true });
    } else if (ev.type === 'prompt_add' || ev.type === 'prompt_update') {
      set((s) => {
        const known = s.pendingPrompts.find((p) => p.id === ev.prompt.id);
        if (!known) return ev.type === 'prompt_add' ? { pendingPrompts: [ev.prompt, ...s.pendingPrompts] } : s;
        const merged = mergePromptVersions(known, ev.prompt);
        return { pendingPrompts: s.pendingPrompts.map((p) => (p.id === merged.id ? merged : p)) };
      });
      if (isAuthority(get())) get().settlePrompt(ev.prompt.id);
    } else if (ev.type === 'prompt_dismiss') {
      set((s) => ({ pendingPrompts: s.pendingPrompts.filter((p) => p.id !== ev.promptId) }));
    } else if (ev.type === 'reaction_add') {
      set((s) =>
        s.pendingReactions.some((x) => x.id === ev.reaction.id) ? s : { pendingReactions: [ev.reaction, ...s.pendingReactions] }
      );
    } else if (ev.type === 'reaction_resolve') {
      const reaction = get().pendingReactions.find((x) => x.id === ev.promptId);
      set((s) => ({
        pendingReactions: s.pendingReactions.map((x) => (x.id === ev.promptId ? { ...x, resolved: true } : x)),
      }));
      if (reaction && isAuthority(get())) {
        for (const id of [reaction.promptId, reaction.spellPromptId]) if (id) get().settlePrompt(id);
      }
    } else if (ev.type === 'target_sync') {
      set((s) => ({
        combat: {
          ...s.combat,
          targetsByPlayer: { ...s.combat.targetsByPlayer, [ev.playerId]: ev.targetIds },
        },
      }));
    } else if (ev.type === 'gm_command') {
      if (!isAuthority(get()) || (ev.fromPlayer && get().settings.paused)) return;
      const run = () => asGm(() => get().executeGmCommand(ev.command));
      const hasSheet = () => {
        const sheet = ev.after && actorOfToken(get(), ev.after.itemId);
        return !sheet || sheet.updatedAt >= ev.after!.updatedAt;
      };
      if (hasSheet()) run();
      else {
        // The sender's own change is still on its way here. Changing the older sheet would erase it.
        const finish = () => {
          stop();
          clearTimeout(timer);
          run();
        };
        const stop = useAppStore.subscribe(() => hasSheet() && finish());
        const timer = setTimeout(finish, 1000);
      }
    } else if (ev.type === 'override_add') {
      set((s) =>
        s.overrideRequests.some((o) => o.id === ev.request.id) ? s : { overrideRequests: [ev.request, ...s.overrideRequests] }
      );
    } else if (ev.type === 'override_resolve') {
      set((s) => ({ overrideRequests: s.overrideRequests.filter((o) => o.id !== ev.requestId) }));
    } else if (ev.type === 'placement_start') {
      set({ pendingMapPlacement: ev.request });
    } else if (ev.type === 'state_snapshot') {
      set((s) => {
        // A player's copy of a hidden roll has no DC, so it is of no use to the GM.
        const prompts = s.obrRole === 'GM' ? ev.state.prompts?.filter((p) => !p.redacted) : ev.state.prompts;
        const merged = mergeSessionSnapshot(
          {
            prompts: s.pendingPrompts,
            reactions: s.pendingReactions,
            logs: s.logs,
            targetsByPlayer: s.combat.targetsByPlayer,
            overrides: s.overrideRequests,
          },
          { ...ev.state, prompts }
        );
        return {
          pendingPrompts: merged.prompts,
          pendingReactions: merged.reactions,
          logs: merged.logs,
          overrideRequests: merged.overrides || [],
          combat: { ...s.combat, targetsByPlayer: merged.targetsByPlayer },
        };
      });
    }
  },

  setPendingBindTokenId: (pendingBindTokenId) => set({ pendingBindTokenId }),

  pushAlertBanner: (text, kind, targetPlayerIds) => {
    const id = `alert-${Date.now()}-${Math.random().toString(36).slice(2, 5)}`;
    set({ alertBanner: { id, text, kind, targetPlayerIds } });
    if (get().settings.alertChimeEnabled !== false) {
      playAlertChime(kind);
    }
    if (typeof window !== 'undefined') {
      window.setTimeout(() => {
        set((s) => (s.alertBanner?.id === id ? { alertBanner: null } : s));
      }, 4500);
    }
  },

  dismissAlertBanner: () => set({ alertBanner: null }),

  setLiveOverlayStats: (shapeCount, changed) => {
    set((s) => ({
      obrStats: {
        ...s.obrStats,
        localOverlayCount: shapeCount,
        batchWriteCount: changed ? s.obrStats.batchWriteCount + 1 : s.obrStats.batchWriteCount,
      },
    }));
  },

  switchScene: (sceneId) => {
    const s = get();
    if (s.liveObrMode) return;
    // Save current scene snapshot before switching
    const updatedScenes: Record<SceneId, SceneSnapshot> = {
      ...s.scenes,
      [s.activeSceneId]: {
        ...s.scenes[s.activeSceneId],
        tokens: s.tokens,
        actors: s.actors,
        combat: s.combat,
        aoeTemplates: s.aoeTemplates,
        mapAuras: s.mapAuras,
        lockedBeforePause: s.settings.lockedBeforePause,
      },
    };
    const target = updatedScenes[sceneId];
    set({
      scenes: updatedScenes,
      activeSceneId: sceneId,
      sceneReady: target.ready,
      tokens: target.tokens,
      actors: target.actors,
      combat: target.combat,
      aoeTemplates: target.aoeTemplates,
      mapAuras: target.mapAuras || [],
      pendingReactions: [],
      activeSheetTokenId: null,
      obrStats: computeStats(s.settings, target.combat, target.tokens, target.actors, s.perspective, s.obrStats.batchWriteCount, target.lockedBeforePause, true),
    });
    get().addLog({
      id: `log-scn-${Date.now()}`,
      timestamp: Date.now(),
      actorName: 'OBR Scene',
      kind: 'system',
      title: `Switched scene → ${target.name}`,
      body: target.ready
        ? `Loaded ${target.tokens.length} Tokens and Initiative Round ${target.combat.round}, kept separately for each scene`
        : 'Simulating OBR.scene.isReady() === false (no map is open in the room)',
    });
  },

  bumpEntitiesVersion: () => set((s) => ({ entitiesVersion: s.entitiesVersion + 1 })),

  setPerspective: (perspective) =>
    set((s) => ({
      perspective,
      obrStats: computeStats(s.settings, s.combat, s.tokens, s.actors, perspective, s.obrStats.batchWriteCount, s.settings.lockedBeforePause),
    })),

  updateSettings: (patch) => {
    const s = get();
    if (currentRoleAndPlayer(s).role !== 'GM') return;
    const nextSettings: RoomSettings = { ...s.settings, ...patch };
    const budget = validateRoomMetadataBudget(nextSettings);
    if (budget.status === 'exceeded') {
      get().addLog({
        id: `log-quota-${Date.now()}`,
        timestamp: Date.now(),
        actorName: 'Metadata Guard',
        kind: 'system',
        title: '⚠️ Room Metadata was not saved',
        body: budget.error || 'Exceeds the safe 12 KB quota',
      });
      return;
    }
    set({
      settings: nextSettings,
      obrStats: computeStats(nextSettings, s.combat, s.tokens, s.actors, s.perspective, s.obrStats.batchWriteCount, nextSettings.lockedBeforePause, true),
    });
    if (s.liveObrMode) livePersistRoomSettings(nextSettings);
  },

  togglePause: () => {
    const s = get();
    const { role } = currentRoleAndPlayer(s);
    if (role !== 'GM') return;
    const res = togglePauseState(s.settings, s.tokens, 'GM');
    set({
      settings: res.settings,
      tokens: res.tokens,
      obrStats: computeStats(res.settings, s.combat, res.tokens, s.actors, s.perspective, s.obrStats.batchWriteCount, res.settings.lockedBeforePause, true),
    });
    if (s.liveObrMode) {
      livePersistRoomSettings(res.settings);
      livePersistSceneCombat({ combat: s.combat, mapAuras: s.mapAuras, lockedBeforePause: res.settings.lockedBeforePause });
      liveApplyPauseLocks(res.settings.paused);
      updateActionBadge(res.settings.paused ? '⏸' : undefined, '#f59e0b');
    }
    get().addLog({
      id: `log-pause-${Date.now()}`,
      timestamp: Date.now(),
      actorName: 'GM',
      kind: 'system',
      title: res.settings.paused ? '⏸ Game Paused (Freeze Players)' : '▶️ Game Resumed (Unpaused)',
      body: res.settings.paused
        ? 'Locked all player Tokens (their previous lock state is remembered) and disabled player dice rolls'
        : 'Player Tokens are back to their previous lock state',
    });
  },

  setActiveSheetTokenId: (activeSheetTokenId) => set({ activeSheetTokenId }),
  setActiveModalTab: (activeModalTab) => set({ activeModalTab }),
  setPolymorphTokenId: (polymorphTokenId) => set({ polymorphTokenId, polymorphAction: undefined }),
  dismissDiceOverlay: () => set({ showDiceOverlay: false }),

  moveToken: (tokenId, pos) => {
    const s = get();
    const { role, playerId } = currentRoleAndPlayer(s);
    const tok = s.tokens.find((t) => t.id === tokenId);
    if (!tok) return;
    if (!canUserAct(s.settings, role)) return;
    if (role === 'PLAYER' && tok.locked) return;
    const actor = s.actors[tok.metadata?.actorId as string];
    if (role === 'PLAYER' && actor && !canEditActor(actor, role, playerId, s.settings.paused)) return;
    const moved = s.tokens.map((t) => (t.id === tokenId ? { ...t, position: pos } : t));
    set((st) => ({
      tokens: moved,
      obrStats: { ...st.obrStats, batchWriteCount: st.obrStats.batchWriteCount + 1 },
    }));
    get().noticeTokenMoves(s.tokens, moved);
  },

  noticeTokenMoves: (previous, next) => {
    const s = get();
    if (!isAuthority(s) || !s.combat.active) return;
    const reactions: ReactionPrompt[] = [];
    for (const tok of next) {
      const before = previous.find((t) => t.id === tok.id);
      if (!before || (before.position.x === tok.position.x && before.position.y === tok.position.y)) continue;
      if (movedByRule.delete(tok.id)) continue;
      const mover = s.actors[tok.metadata.actorId as string];
      const scene = { tokens: next, actors: s.actors, combat: s.combat, pxPer5Ft: s.sceneGridDpi };
      for (const found of findOpportunityAttacks(tok, before.position, tok.position, scene)) {
        const asked = s.pendingReactions.some(
          (x) =>
            !x.resolved && x.kind === 'opportunity_attack' && x.tokenId === found.reactorTokenId && x.targetTokenId === tok.id
        );
        if (asked) continue;
        reactions.push({
          id: newId('rxn-oa'),
          kind: 'opportunity_attack',
          tokenId: found.reactorTokenId,
          targetTokenId: tok.id,
          actorId: found.reactor.id,
          actorName: found.reactor.name,
          title: `Opportunity Attack (${found.reactor.name})`,
          description: `${mover.name} left ${found.reactor.name}'s ${found.reachFt} ft reach — use the Reaction to attack?`,
          createdAt: Date.now(),
        });
      }
    }
    if (reactions.length > 0) get().publishResults({ reactions });
  },

  toggleTokenTarget: (tokenId) => {
    const cur = get().getMyTargets();
    get().setMyTargets(cur.includes(tokenId) ? cur.filter((id) => id !== tokenId) : [...cur, tokenId]);
  },

  setMyTargets: (targetIds) => {
    const s = get();
    const { playerId } = currentRoleAndPlayer(s);
    const nextCombat = {
      ...s.combat,
      targetsByPlayer: { ...s.combat.targetsByPlayer, [playerId]: targetIds },
    };
    set({
      combat: nextCombat,
      obrStats: computeStats(s.settings, nextCombat, s.tokens, s.actors, s.perspective, s.obrStats.batchWriteCount, s.settings.lockedBeforePause, true),
    });
    if (s.liveObrMode) {
      liveBroadcastEvent({ type: 'target_sync', playerId, targetIds });
    }
  },

  targetFromSelection: (tokenIds) => {
    const s = get();
    if (!s.settings.autoTargetOnSelect) return;
    const { role, playerId } = currentRoleAndPlayer(s);
    // Players never target what they own. The GM targets the side opposite the creature whose turn it is.
    const current = s.combat.active ? actorOfToken(s, s.combat.order[s.combat.turnIndex]?.tokenId) : undefined;
    const gmTargets = current?.kind === 'pc' ? 'npc' : 'pc';
    const picked = tokenIds.filter((id) => {
      const actor = actorOfToken(s, id);
      if (!actor) return false;
      return role === 'GM' ? actor.kind === gmTargets : actor.ownerPlayerId !== playerId;
    });
    if (picked.length > 0 && picked.join() !== get().getMyTargets().join()) get().setMyTargets(picked);
  },

  getMyTargets: () => {
    const s = get();
    const { playerId } = currentRoleAndPlayer(s);
    return s.combat.targetsByPlayer[playerId] || [];
  },

  updateActor: (actorId, updater) => {
    const s = get();
    const existing = s.actors[actorId];
    if (!existing) return;
    const { role, playerId } = currentRoleAndPlayer(s);
    if (!canEditActor(existing, role, playerId, s.settings.paused)) return;
    const change = (a: ActorSheet) => {
      const next = updater(a);
      return next === a ? a : endSpentEffects(next);
    };
    const updated = change(existing);
    if (updated === existing) return;
    const nextActors = { ...s.actors, [actorId]: updated };
    set({
      actors: nextActors,
      obrStats: computeStats(s.settings, s.combat, s.tokens, nextActors, s.perspective, s.obrStats.batchWriteCount, s.settings.lockedBeforePause, true),
    });
    if (s.liveObrMode) {
      const tok = s.tokens.find((t) => t.metadata.actorId === actorId);
      if (tok) livePatchActor(tok.id, updated, change);
    }
  },

  publishResults: ({ logs = [], prompts = [], reactions = [], roll }) => {
    set((s) => ({
      logs: [...logs, ...s.logs].slice(0, 80),
      pendingPrompts: [...prompts, ...s.pendingPrompts],
      pendingReactions: [...reactions, ...s.pendingReactions],
      ...(roll ? { latestRoll: roll, showDiceOverlay: true } : {}),
    }));
    const s = get();
    // Reactions go out before prompts, so the GM's side knows what to wait for.
    logs.forEach((entry) => shareLog(s, 'log', entry));
    reactions.forEach((reaction) => shareReaction(s, reaction));
    prompts.forEach((prompt) => sharePrompt(s, 'prompt_add', prompt));
    if (roll && s.liveObrMode) liveBroadcastEvent({ type: 'roll', roll });

    const rollers = getPromptOwnerIds(prompts, s.tokens, s.actors);
    const reactors = ownersOf(s, reactions);
    const everyone = Array.from(new Set([...reactors, ...rollers]));
    if (reactors.length > 0 || (reactions.length > 0 && rollers.length === 0)) {
      get().pushAlertBanner(`⚡ Reaction: ${reactions[0].title}`, 'reaction', everyone);
    } else if (rollers.length > 0) {
      const first = prompts.find((p) => getPromptOwnerIds([p], s.tokens, s.actors).length > 0)!;
      get().pushAlertBanner(`🎲 Roll request: ${formatPromptTitleForRole(first, 'PLAYER')}`, 'prompt', everyone);
    }
    if (isAuthority(s)) prompts.forEach((p) => get().settlePrompt(p.id));
  },

  requestGmCommand: (command) => {
    const s = get();
    if (isAuthority(s)) {
      asGm(() => get().executeGmCommand(command));
      return true;
    }
    const isGm = s.obrRole === 'GM';
    if (isGm || s.partyPlayers.some((p) => p.role === 'GM')) {
      void liveSendGmCommand(command, !isGm);
      return true;
    }
    const own = 'tokenId' in command ? actorOfToken(s, command.tokenId) : undefined;
    if (own && canEditActor(own, 'PLAYER', s.obrPlayerId, s.settings.paused) && command.op !== 'end_turn') {
      get().executeGmCommand(command);
      return true;
    }
    tellUser(s, 'No GM is in the room, so this could not be applied');
    return false;
  },

  executeGmCommand: (command) => {
    const s = get();
    if (command.op === 'damage') {
      const log = command.logId ? s.logs.find((l) => l.id === command.logId) : undefined;
      if (log?.attackSummary?.applied || log?.attackSummary?.blockedByShield) return;
      if (command.amount > 0) {
        get().adjustTokenHp(command.tokenId, -command.amount, command.damageType, {
          isAttackDamage: command.isAttack,
          isCrit: command.isCrit,
          parts: command.parts,
          attackTags: command.attackTags,
          sourceTokenId: command.sourceTokenId,
        });
      }
      if (command.condition) get().executeGmCommand({ op: 'condition', tokenId: command.tokenId, condition: command.condition });
      if (log) {
        set((st) => ({
          logs: st.logs.map((l) =>
            l.id === log.id && l.attackSummary ? { ...l, attackSummary: { ...l.attackSummary, applied: true } } : l
          ),
        }));
        shareLiveLog(get(), log.id);
      }
    } else if (command.op === 'heal') {
      const actor = actorOfToken(s, command.tokenId);
      const room = command.toHalf && actor ? Math.max(0, Math.floor(actor.maxHp / 2) - actor.hp) : command.amount;
      get().adjustTokenHp(command.tokenId, Math.min(command.amount, room));
    } else if (command.op === 'temp_hp') {
      const actor = actorOfToken(s, command.tokenId);
      if (!actor || command.amount <= actor.tempHp) return;
      get().updateActor(actor.id, (a) => ({ ...a, tempHp: Math.max(a.tempHp, command.amount), updatedAt: Date.now() }));
      get().pushToast(command.tokenId, `${command.amount} Temp HP`, 'cyan');
    } else if (command.op === 'end_effects') {
      const actor = actorOfToken(s, command.tokenId);
      if (!actor) return;
      get().updateActor(actor.id, (a) => {
        const next = { ...a, activeEffects: a.activeEffects.filter((e) => !command.ids.includes(e.id)), updatedAt: Date.now() };
        return { ...next, ac: recalculateActorAc(next) };
      });
    } else if (command.op === 'end_conditions') {
      const actor = actorOfToken(s, command.tokenId);
      if (!actor) return;
      const names = command.names.map((n) => n.toLowerCase());
      get().updateActor(actor.id, (a) => ({
        ...a, conditions: a.conditions.filter((c) => !names.includes(c.name.toLowerCase())), updatedAt: Date.now(),
      }));
      get().pushToast(command.tokenId, `${command.names.join(', ')} ends`, 'green');
    } else if (command.op === 'rule_used') {
      const actor = actorOfToken(s, command.tokenId);
      if (!actor) return;
      get().updateActor(actor.id, (a) => ({
        ...a, turnUsage: { ...getTurnUsage(a), ruleTurns: { ...a.turnUsage?.ruleTurns, [command.ruleId]: command.turn } },
      }));
    } else if (command.op === 'resolve_reaction') {
      get().resolveReactionPrompt(command.reactionId, true);
    } else if (command.op === 'effects') {
      const actor = actorOfToken(s, command.tokenId);
      if (!actor) return;
      get().updateActor(actor.id, (a) => {
        const names = new Set(command.effects.map((e) => e.name.toLowerCase()));
        const next = addEffectPools({
          ...a,
          activeEffects: [...a.activeEffects.filter((e) => !names.has(e.name.toLowerCase())), ...command.effects],
          updatedAt: Date.now(),
        }, command.effects);
        return { ...next, ac: recalculateActorAc(next) };
      });
      get().pushToast(command.tokenId, `✨ ${command.effects.map((e) => e.name).join(', ')}`, 'cyan');
    } else if (command.op === 'condition') {
      const before = actorOfToken(s, command.tokenId);
      if (!before) return;
      const { name, roundsRemaining, sourceName, repeatSave, escapeCheck, endsOnDamage, untilTurnOf } = command.condition;
      get().updateActor(before.id, (a) =>
        withoutAuras(
          applyConditionToActor(inAuras(get(), a, command.tokenId), name, {
            durationRounds: roundsRemaining, sourceName, repeatSave, escapeCheck, endsOnDamage, untilTurnOf,
          })
        )
      );
      const after = get().actors[before.id];
      if (!after.conditions.some((c) => c.name === name)) {
        get().pushToast(command.tokenId, `Immune to ${name}`, 'cyan');
        return;
      }
      get().pushToast(command.tokenId, name, 'amber');
      get().addLog({
        id: newId('log-cond'),
        timestamp: Date.now(),
        actorName: before.name,
        actorTokenId: command.tokenId,
        kind: 'condition',
        title: `${before.name} is now ${name}`,
        body: sourceName ? `From ${sourceName}` : '',
        undoSnapshot: undoSnapshotFor(command.tokenId, before, after),
      });
    } else if (command.op === 'move') {
      movedByRule.add(command.tokenId);
      set((st) => ({
        tokens: st.tokens.map((t) => (t.id === command.tokenId ? { ...t, position: command.position } : t)),
      }));
      if (s.liveObrMode) liveMoveToken(command.tokenId, command.position);
      else movedByRule.delete(command.tokenId);
    } else if (command.op === 'roll_prompt') {
      get().rollPromptTarget(command.promptId, command.tokenId);
    } else if (command.op === 'cancel_prompt') {
      get().dismissPrompt(command.promptId);
    } else if (command.op === 'end_concentration') {
      endLinkedEffects(command.actorId, command.spellName);
    } else if (command.op === 'end_turn') {
      if (s.combat.order[s.combat.turnIndex]?.tokenId === command.tokenId) get().nextTurn();
    }
  },

  settlePrompt: (promptId, force = false) => {
    const s = get();
    const prompt = s.pendingPrompts.find((p) => p.id === promptId);
    if (!prompt || prompt.resolved || prompt.redacted) return;
    if (!force && !damagesAtOnce(s.settings)) return;
    const ready = prompt.targets.filter((t) => t.rolled && !t.applied && (force || !isHeldBack(s, promptId, t.tokenId)));
    if (ready.length === 0 && !force) return;

    const settled = new Set(ready.map((t) => t.tokenId));
    set((st) => ({
      pendingPrompts: st.pendingPrompts.map((p) => {
        if (p.id !== promptId) return p;
        const targets = p.targets.map((t) => (force || settled.has(t.tokenId) ? { ...t, applied: true } : t));
        // The GM closes their own roll requests, so they have time to read the results.
        return { ...p, targets, resolved: force || (!p.requestedByDm && targets.every((t) => t.applied)) };
      }),
    }));

    asGm(() => {
      if (ready.length > 0 && !prompt.targets[0].isDeathSave && !prompt.blindRoll) {
        get().addLog({
          id: newId('log-save'),
          timestamp: Date.now(),
          actorName: prompt.sourceName,
          kind: prompt.checkType === 'save' ? 'save' : 'check',
          title: prompt.title,
          body: ready
            .map((t) => `${t.tokenName}: ${t.total} vs DC ${t.dc} → ${t.passed ? 'PASS ✅' : 'FAIL ❌'}`)
            .join(' • '),
          isHidden: isSecretPrompt(prompt),
        });
      }
      ready.forEach((t) => applyPromptTarget(prompt, t));
    });
    shareLivePrompt(get(), promptId);
  },

  resolveOverrideRequest: (requestId, allow) => {
    const s = get();
    const request = s.overrideRequests.find((o) => o.id === requestId);
    if (!request || currentRoleAndPlayer(s).role !== 'GM') return;
    set((st) => ({ overrideRequests: st.overrideRequests.filter((o) => o.id !== requestId) }));
    if (s.liveObrMode) {
      liveBroadcastEvent({
        type: 'override_resolve',
        requestId,
        playerId: request.playerId,
        label: request.label,
        allowed: allow,
      });
    }
    get().addLog({
      id: newId('log-ovr'),
      timestamp: Date.now(),
      actorName: 'GM',
      kind: 'system',
      title: `${allow ? '✅ The GM allowed' : '🚫 The GM refused'} ${request.actorName}: ${request.label}`,
      body: request.reasons.join(' • '),
    });
    if (!allow) return;
    const { intent } = request;
    if (intent.kind === 'attack') {
      get().rollTokenAttack(intent.tokenId, intent.action, intent.mode, { override: true, targetIds: intent.targetIds });
    } else if (intent.kind === 'spell') {
      get().castTokenSpell(intent.tokenId, intent.spell, intent.slotLevel, {
        override: true,
        targetIds: intent.targetIds,
        damageType: intent.damageType,
        originOverride: intent.origin,
      });
    } else if (intent.kind === 'ability') {
      get().useActorResourceAction(intent.tokenId, intent.action, { override: true, targetIds: intent.targetIds, amount: intent.amount, damageType: intent.damageType });
    } else {
      get().updateActor(request.actorId, (a) => ({
        ...a,
        allowedMulticlass: [...(a.allowedMulticlass || []), intent.className],
        updatedAt: Date.now(),
      }));
    }
  },

  assignActorOwner: (actorId, ownerPlayerId) => {
    const s = get();
    if (currentRoleAndPlayer(s).role !== 'GM') return;
    const existing = s.actors[actorId];
    if (!existing) return;
    const updated: ActorSheet = { ...existing, ownerPlayerId, updatedAt: Date.now() };
    const nextActors = { ...s.actors, [actorId]: updated };
    const nextTokens = s.tokens.map((t) =>
      t.metadata.actorId === actorId
        ? { ...t, metadata: { ...t.metadata, ownerPlayerId } }
        : t
    );
    set({
      actors: nextActors,
      tokens: nextTokens,
      obrStats: computeStats(s.settings, s.combat, nextTokens, nextActors, s.perspective, s.obrStats.batchWriteCount, s.settings.lockedBeforePause, true),
    });
    if (s.liveObrMode) {
      const tok = nextTokens.find((t) => t.metadata.actorId === actorId);
      if (tok) liveBindActorToToken(tok.id, updated);
    }
  },

  setActorCover: (actorId, cover) => {
    get().updateActor(actorId, (a) => ({ ...a, cover, updatedAt: Date.now() }));
  },

  updateTokenArtwork: async (tokenId, url) => {
    const s = get();
    const tok = s.tokens.find((t) => t.id === tokenId);
    if (!tok) return;
    const actorId = tok.metadata?.actorId as string | undefined;
    const actor = actorId ? s.actors[actorId] : undefined;
    const cleanUrl = url?.trim() || undefined;
    const fallbackUrl = getHostedTokenUrl(actor?.type || 'default', actor?.kind === 'pc');

    if (actor && actorId) {
      get().updateActor(actorId, (a) => ({ ...a, tokenUrl: cleanUrl, updatedAt: Date.now() }));
    }

    const previewUrl =
      cleanUrl ||
      generateSvgTokenDataUrl({
        name: actor?.name || tok.name,
        type: actor?.kind === 'pc' ? 'pc' : actor?.type || 'default',
        isPc: actor?.kind === 'pc',
      });
    set((st) => ({
      tokens: st.tokens.map((t) =>
        t.id === tokenId
          ? {
              ...t,
              imageUrl: st.liveObrMode ? cleanUrl || fallbackUrl : previewUrl,
              metadata: { ...t.metadata, hostedTokenUrl: cleanUrl || fallbackUrl },
            }
          : t
      ),
    }));
    if (s.liveObrMode) {
      const gridCells = actor ? sizeToGridCells(actor.size) : 1;
      await liveUpdateTokenImage(tokenId, cleanUrl, fallbackUrl, gridCells);
    }
    get().pushToast(tokenId, 'Token image updated', 'cyan');
  },

  levelUpActor: (actorId, input) => {
    const s = get();
    const actor = s.actors[actorId];
    if (!actor || actor.level >= 20) return { ok: false };
    const { role, playerId } = currentRoleAndPlayer(s);
    if (!canEditActor(actor, role, playerId, s.settings.paused)) return { ok: false };
    const missing = missingMulticlassRequirements(actor, input.classDef);
    if (missing.length > 0 && !actor.allowedMulticlass?.includes(input.classDef.className)) {
      if (areLimitsEnforced(s.settings, role)) {
        askGmToAllow(actor, missing, `Multiclass into ${input.classDef.className}`, {
          kind: 'multiclass',
          className: input.classDef.className,
        });
        return { ok: false, summary: missing.join(' • ') };
      }
      tellUser(s, `⚠️ ${missing.join(' • ')}`);
    }
    const res = applyLevelUpToActor(actor, input);
    get().updateActor(actorId, () => res.actor);
    get().addLog({
      id: `log-lvl-${Date.now()}`,
      timestamp: Date.now(),
      actorName: actor.name,
      kind: 'system',
      title: `⬆️ ${res.summary}`,
      body: `HP ${actor.hp}/${actor.maxHp} → ${res.actor.hp}/${res.actor.maxHp} • Classes: ${res.actor.classes.map((c) => `${c.className} ${c.level}`).join(' / ')}`,
    });
    const tok = s.tokens.find((t) => t.metadata.actorId === actorId);
    if (tok) get().pushToast(tok.id, `Lv ${res.actor.level}!`, 'amber');
    return { ok: true, summary: res.summary };
  },

  adjustTokenHp: (tokenId, delta, dmgType = 'bludgeoning', options) => {
    const s = get();
    const { role, playerId } = currentRoleAndPlayer(s);
    const actor = actorOfToken(s, tokenId);
    if (!actor || delta === 0) return;
    if (!canEditActor(actor, role, playerId, s.settings.paused)) return;

    if (delta > 0) {
      get().updateActor(actor.id, (a) => applyHealToActor(a, delta));
      const updated = get().actors[actor.id];
      get().pushToast(tokenId, `+${updated.hp - actor.hp} HP`, 'green');
      get().addLog({
        id: newId('log-heal'),
        timestamp: Date.now(),
        actorName: actor.name,
        actorTokenId: tokenId,
        kind: 'heal',
        title: `${actor.name} regains +${updated.hp - actor.hp} HP`,
        body: `HP ${actor.hp} → ${updated.hp}/${updated.maxHp}`,
        publicBody: actor.kind === 'npc' ? '' : undefined,
        undoSnapshot: undoSnapshotFor(tokenId, actor, updated),
      });
      return;
    }

    const damageOptions = {
      tokenId,
      isAttackDamage: options?.isAttackDamage,
      isCrit: options?.isCrit,
      parts: options?.parts,
      attackTags: options?.attackTags,
      sourceTokenId: options?.sourceTokenId,
    };
    const { calc, concentrationPrompt: concentrationCheck, reactionPrompts: offered } = applyDamageToActor(inAuras(s, actor, tokenId), Math.abs(delta), dmgType, damageOptions);
    get().updateActor(actor.id, (a) => withoutAuras(applyDamageToActor(inAuras(get(), a, tokenId), Math.abs(delta), dmgType, damageOptions).actor));
    // Damage cannot break the concentration on some spells.
    const steady = compileFeatures(actor).steadySpells.some((n) => n.toLowerCase() === actor.concentratingOn?.spellName.toLowerCase());
    const concentrationPrompt = steady ? undefined : concentrationCheck;
    const [hurtBy] = options?.sourceTokenId ? creaturesFor([options.sourceTokenId]) : [];
    const ownToken = s.tokens.find((t) => t.id === tokenId)!;
    // A reaction against whoever dealt the damage needs that creature within its distance.
    const reactionPrompts = offered.filter((rx) => {
      const limit = rx.ruleId ? reactionRule(actor, rx.ruleId)?.it.rangeFt : undefined;
      if (limit === undefined) return true;
      return Boolean(
        hurtBy && hurtBy.tokenId !== tokenId &&
          gapFtBetween({ position: ownToken.position, size: actor.size }, { position: hurtBy.token.position, size: hurtBy.actor.size }, s.sceneGridDpi) <= limit
      );
    });
    if (calc.droppedToZero && !calc.formEnded) {
      for (const c of creaturesFor(s.tokens.map((t) => t.id))) {
        if (c.actor.kind === actor.kind || c.actor.hp <= 0) continue;
        for (const o of compileFeatures(c.actor).onKill) {
          const isNear = o.it.nearbyFt !== undefined && gapFtBetween(
            { position: ownToken.position, size: actor.size }, { position: c.token.position, size: c.actor.size }, s.sceneGridDpi
          ) <= o.it.nearbyFt;
          if (c.tokenId === hurtBy?.tokenId || isNear) {
            get().requestGmCommand({ op: 'temp_hp', tokenId: c.tokenId, amount: resolveAmount(o.it.tempHp, o) });
          }
        }
      }
    }
    const updated = get().actors[actor.id];
    if (calc.formEnded) showOriginalForm(tokenId, actor, updated);
    if (actor.concentratingOn && !updated.concentratingOn) {
      get().requestGmCommand({ op: 'end_concentration', actorId: actor.id, spellName: actor.concentratingOn.spellName });
    }
    const notes = [
      `HP ${actor.hp} → ${updated.hp}/${updated.maxHp}${calc.tempHpAbsorbed ? ` (Temp HP absorbed ${calc.tempHpAbsorbed})` : ''}`,
      calc.formEnded && `The ${calc.formEnded} form ends`,
      calc.droppedToZero && 'Unconscious!',
      calc.died
        ? 'Dead: 3 failed Death Saves'
        : updated.deathSaves.failures > actor.deathSaves.failures && `Death Save failures ${updated.deathSaves.failures}/3`,
      concentrationPrompt && `⚠️ Check Concentration DC ${calc.concentrationDc}!`,
    ].filter(Boolean) as string[];
    get().pushToast(tokenId, `-${calc.final} ${dmgType}${calc.reason ? ` (${calc.reason})` : ''}`, 'red');
    get().publishResults({
      logs: [
        {
          id: newId('log-dmg'),
          timestamp: Date.now(),
          actorName: actor.name,
          actorTokenId: tokenId,
          kind: 'damage',
          title: `${actor.name} loses ${calc.final} HP`,
          body: notes.join(' • '),
          publicBody: actor.kind === 'npc' ? notes.slice(1).join(' • ') : undefined,
          undoSnapshot: undoSnapshotFor(tokenId, actor, updated),
        },
      ],
      reactions: reactionPrompts,
      prompts: concentrationPrompt
        ? [{ ...concentrationPrompt, targets: [{ ...concentrationPrompt.targets[0], tokenId }] }]
        : [],
    });
  },

  undoCombatLog: (logId) => {
    const s = get();
    const entry = s.logs.find((l) => l.id === logId);
    const snap = entry?.undoSnapshot;
    if (!entry || !snap || snap.undone) return;
    const actor = s.actors[snap.actorId];
    if (!actor) return;
    const { role, playerId } = currentRoleAndPlayer(s);
    if (!canEditActor(actor, role, playerId, s.settings.paused)) return;

    set((st) => ({
      logs: st.logs.map((l) =>
        l.id === logId && l.undoSnapshot
          ? {
              ...l,
              body: `${l.body} • ↩ UNDONE`,
              publicBody: l.publicBody === undefined ? undefined : `${l.publicBody} • ↩ UNDONE`,
              undoSnapshot: { ...l.undoSnapshot, undone: true, prevSheet: undefined },
            }
          : l
      ),
    }));
    get().updateActor(snap.actorId, (a) => undoChange(a, snap));
    const restored = get().actors[snap.actorId];
    if (snap.prevSheet) showForm(snap.tokenId, restored, restored.tokenUrl || restored.polymorph?.formTokenUrl);
    shareLiveLog(get(), logId);
    get().pushToast(snap.tokenId, `↩ Restored to ${restored.hp} HP`, 'cyan');
  },

  toggleTokenCondition: (tokenId, condName) => {
    const tok = get().tokens.find((t) => t.id === tokenId);
    const actorId = tok?.metadata?.actorId as string | undefined;
    if (!actorId) return;
    get().updateActor(actorId, (a) => {
      const exists = a.conditions.some((c) => c.name.toLowerCase() === condName.toLowerCase());
      return exists ? removeConditionFromActor(a, condName) : applyConditionToActor(a, condName);
    });
    get().pushToast(tokenId, condName, 'amber');
  },

  spawnMonsterToken: async (monster, options = {}) => {
    const s = get();
    if (currentRoleAndPlayer(s).role !== 'GM') return { ok: false, error: 'Only the GM can place monsters' };
    const isLive = s.liveObrMode || OBR.isAvailable;
    if (!s.sceneReady && !isLive) {
      const error = 'Please open a map (Scene) before placing Tokens';
      get().addLog({ id: `log-noscene-${Date.now()}`, timestamp: Date.now(), actorName: 'OBR Scene', kind: 'system', title: '⚠️ No Scene is open', body: error });
      return { ok: false, error };
    }
    const count = Math.max(1, Math.min(8, options.count ?? 1));
    const scale = sizeToGridCells(monster.size);
    const newTokens: SceneTokenItem[] = [];
    const newActors: Record<string, ActorSheet> = {};
    const liveEntries: { actor: ActorSheet; imageUrl?: string }[] = [];
    const hostedUrl = getHostedTokenUrl(monster.type, false);
    const spellDefs = await findSpellsByName(monster.spellcasting?.spells);

    for (let i = 0; i < count; i++) {
      let hp = monster.hp;
      if (options.rollHp && monster.hpFormula) {
        hp = Math.max(1, executeAvraeCommand(monster.hpFormula).total);
      }
      const actor = monsterToActorSheet(monster, {
        hpOverride: hp,
        spellDefs,
        nameOverride: count > 1 ? `${monster.name} ${i + 1}` : monster.name,
      });
      actor.tokenUrl = monster.tokenUrl || hostedUrl;
      if (isLive) {
        liveEntries.push({ actor, imageUrl: actor.tokenUrl });
        continue;
      }
      const tokId = `tok-${Date.now()}-${i}-${Math.random().toString(36).slice(2, 5)}`;
      newActors[actor.id] = actor;
      newTokens.push({
        id: tokId,
        name: actor.name,
        imageUrl: monster.tokenUrl || generateSvgTokenDataUrl({ name: monster.name, type: monster.type, cr: monster.cr }),
        position: freePretendPosition([...s.tokens, ...newTokens], { x: 640, y: 120 }, scale),
        scale: { x: scale, y: scale },
        width: Math.max(46, Math.round(56 * Math.min(scale, 2.2))),
        height: Math.max(46, Math.round(56 * Math.min(scale, 2.2))),
        layer: 'CHARACTER',
        visible: true,
        locked: false,
        metadata: { actorId: actor.id, kind: 'npc', hostedTokenUrl: actor.tokenUrl },
      });
    }

    let spawnedIds: string[] = [];
    if (isLive) {
      const res = await liveSpawnTokens(liveEntries);
      if (!res.ok) {
        get().addLog({
          id: `log-spawn-err-${Date.now()}`,
          timestamp: Date.now(),
          actorName: 'Plutonium Spawner',
          kind: 'system',
          title: `⚠️ Could not place ${monster.name}`,
          body: res.error || 'An error occurred while creating the Token in Owlbear Rodeo',
        });
        return { ok: false, error: res.error };
      }
      spawnedIds = res.ids;
    } else {
      const nextTokens = [...s.tokens, ...newTokens];
      const nextActors = { ...s.actors, ...newActors };
      spawnedIds = newTokens.map((t) => t.id);
      set({
        tokens: nextTokens,
        actors: nextActors,
        obrStats: computeStats(s.settings, s.combat, nextTokens, nextActors, s.perspective, s.obrStats.batchWriteCount, s.settings.lockedBeforePause, true),
      });
    }
    get().addLog({
      id: `log-spawn-${Date.now()}`,
      timestamp: Date.now(),
      actorName: 'Plutonium Spawner',
      kind: 'system',
      title: `Placed ${monster.name} ×${count} on the map`,
      body: `AC ${monster.ac} • Size ${monster.size} • CR ${monster.cr} • Artwork: ${hostedUrl.split('/').pop()}`,
    });
    return { ok: true, ids: spawnedIds };
  },

  bindMonsterToToken: (tokenId, monster, spellDefs) => {
    const s = get();
    const { role } = currentRoleAndPlayer(s);
    if (role !== 'GM') return;
    const tok = s.tokens.find((t) => t.id === tokenId);
    if (!tok) return;
    if (monster.spellcasting && !spellDefs) {
      void findSpellsByName(monster.spellcasting.spells).then((defs) => get().bindMonsterToToken(tokenId, monster, defs));
      return;
    }
    const actor = monsterToActorSheet(monster, { spellDefs });
    // Preserve the token's existing artwork URL
    const hosted = typeof tok.metadata.hostedTokenUrl === 'string' ? tok.metadata.hostedTokenUrl : undefined;
    actor.tokenUrl = hosted || (tok.imageUrl.startsWith('http') ? tok.imageUrl : undefined);
    set({
      actors: { ...s.actors, [actor.id]: actor },
      tokens: s.tokens.map((t) =>
        t.id === tokenId
          ? { ...t, name: monster.name, metadata: { ...t.metadata, actorId: actor.id, kind: 'npc' } }
          : t
      ),
      pendingBindTokenId: null,
    });
    if (s.liveObrMode) liveBindActorToToken(tokenId, actor);
    get().addLog({
      id: `log-bind-${Date.now()}`,
      timestamp: Date.now(),
      actorName: 'GM Bind',
      kind: 'system',
      title: `Bound Statblock "${monster.name}" to the Token`,
      body: `Kept the current Token image (AC ${actor.ac} • HP ${actor.hp}/${actor.maxHp})`,
    });
    get().pushToast(tokenId, `Bound: ${monster.name}`, 'cyan');
  },

  bindVaultCharacterToToken: (tokenId, entry) => {
    const s = get();
    const { role } = currentRoleAndPlayer(s);
    if (role !== 'GM') return;
    const tok = s.tokens.find((t) => t.id === tokenId);
    if (!tok) return;
    const boundSheet: ActorSheet = {
      ...entry.sheet,
      id: `${entry.sheet.id}-bound-${Date.now()}`,
      ownerPlayerId: s.liveObrMode
        ? resolveLiveOwnerId(entry.sheet.ownerPlayerId, s.obrRole, s.obrPlayerId)
        : entry.sheet.ownerPlayerId,
      tokenUrl: entry.sheet.tokenUrl || (tok.imageUrl.startsWith('http') ? tok.imageUrl : undefined),
      updatedAt: Date.now(),
    };
    set({
      actors: { ...s.actors, [boundSheet.id]: boundSheet },
      tokens: s.tokens.map((t) =>
        t.id === tokenId
          ? {
              ...t,
              name: boundSheet.name,
              metadata: {
                ...t.metadata,
                actorId: boundSheet.id,
                kind: boundSheet.kind,
                ownerPlayerId: boundSheet.ownerPlayerId,
              },
            }
          : t
      ),
      pendingBindTokenId: null,
    });
    if (s.liveObrMode) liveBindActorToToken(tokenId, boundSheet);
    get().addLog({
      id: `log-bind-v-${Date.now()}`,
      timestamp: Date.now(),
      actorName: 'GM Bind',
      kind: 'system',
      title: `Bound character "${boundSheet.name}" from the Vault to the Token`,
      body: `Kept the current Token image • HP ${boundSheet.hp}/${boundSheet.maxHp} • AC ${boundSheet.ac}`,
    });
    get().pushToast(tokenId, `Bound: ${boundSheet.name}`, 'cyan');
  },

  spawnVaultCharacter: async (entry) => {
    const s = get();
    const isLive = s.liveObrMode || OBR.isAvailable;
    if (!s.sceneReady && !isLive) {
      return { ok: false, error: 'Please open a map (Scene) before placing a Token' };
    }
    const sheetCopy: ActorSheet = {
      ...entry.sheet,
      id: `${entry.sheet.id}-${Date.now()}`,
      ownerPlayerId: s.liveObrMode
        ? resolveLiveOwnerId(entry.sheet.ownerPlayerId, s.obrRole, s.obrPlayerId)
        : entry.sheet.ownerPlayerId,
      updatedAt: Date.now(),
    };
    const hostedUrl = getHostedTokenUrl('pc', true);
    if (isLive) {
      const res = await liveSpawnTokens([{ actor: sheetCopy, imageUrl: sheetCopy.tokenUrl || hostedUrl }]);
      if (!res.ok) {
        get().addLog({
          id: `log-vspawn-err-${Date.now()}`,
          timestamp: Date.now(),
          actorName: 'Character Vault',
          kind: 'system',
          title: `⚠️ Could not place the character ${sheetCopy.name}`,
          body: res.error || 'An error occurred while creating the Token in Owlbear Rodeo',
        });
        return { ok: false, error: res.error };
      }
      get().addLog({
        id: `log-vspawn-${Date.now()}`,
        timestamp: Date.now(),
        actorName: 'Character Vault',
        kind: 'system',
        title: `Placed the character ${sheetCopy.name} on the map`,
        body: `${entry.subtitle} • HP ${sheetCopy.hp}/${sheetCopy.maxHp} • AC ${sheetCopy.ac}`,
      });
      return { ok: true };
    }
    const tokId = `tok-pc-${Date.now()}`;
    const tok: SceneTokenItem = {
      id: tokId,
      name: sheetCopy.name,
      imageUrl: sheetCopy.tokenUrl || generateSvgTokenDataUrl({ name: sheetCopy.name, type: 'pc', isPc: true, accentColor: '#38bdf8' }),
      position: freePretendPosition(s.tokens, { x: 470, y: 145 }, 1),
      scale: { x: 1, y: 1 },
      width: 56,
      height: 56,
      layer: 'CHARACTER',
      visible: true,
      locked: false,
      metadata: { actorId: sheetCopy.id, kind: 'pc', ownerPlayerId: sheetCopy.ownerPlayerId || 'player-aldric', hostedTokenUrl: sheetCopy.tokenUrl || hostedUrl },
    };
    const nextTokens = [...s.tokens, tok];
    const nextActors = { ...s.actors, [sheetCopy.id]: sheetCopy };
    set({
      tokens: nextTokens,
      actors: nextActors,
      obrStats: computeStats(s.settings, s.combat, nextTokens, nextActors, s.perspective, s.obrStats.batchWriteCount, s.settings.lockedBeforePause, true),
    });
    get().addLog({
      id: `log-vspawn-${Date.now()}`,
      timestamp: Date.now(),
      actorName: 'Character Vault',
      kind: 'system',
      title: `Placed the character ${sheetCopy.name} on the map`,
      body: `${entry.subtitle} • HP ${sheetCopy.hp}/${sheetCopy.maxHp} • AC ${sheetCopy.ac}`,
    });
    return { ok: true };
  },

  spawnSummonForToken: async (ownerTokenId, presetId) => {
    const s = get();
    const ownerTok = s.tokens.find((t) => t.id === ownerTokenId);
    const ownerActor = ownerTok ? s.actors[ownerTok.metadata.actorId as string] : undefined;
    if (!ownerTok || !ownerActor) return { ok: false, error: 'Summon owner not found' };

    const summonActor = buildSummonActor(ownerActor, presetId);
    const hostedUrl = getHostedTokenUrl(summonActor.type, false);
    summonActor.tokenUrl = hostedUrl;

    const isLive = s.liveObrMode || OBR.isAvailable;
    let tokId = '';
    if (isLive) {
      const res = await liveSpawnTokens([{ actor: summonActor, imageUrl: hostedUrl }]);
      if (!res.ok) return { ok: false, error: res.error };
      tokId = res.ids[0] || `tok-sum-${Date.now()}`;
    } else {
      tokId = `tok-sum-${Date.now()}-${Math.random().toString(36).slice(2, 5)}`;
      const tok: SceneTokenItem = {
        id: tokId,
        name: summonActor.name,
        imageUrl: generateSvgTokenDataUrl({ name: summonActor.name.split(' (')[0], type: summonActor.type, accentColor: '#22d3ee' }),
        position: freePretendPosition(s.tokens, { x: ownerTok.position.x + 72, y: ownerTok.position.y }, sizeToGridCells(summonActor.size)),
        scale: { x: sizeToGridCells(summonActor.size), y: sizeToGridCells(summonActor.size) },
        width: 48,
        height: 48,
        layer: 'CHARACTER',
        visible: true,
        locked: false,
        metadata: { actorId: summonActor.id, kind: summonActor.kind, ownerPlayerId: summonActor.ownerPlayerId, hostedTokenUrl: hostedUrl },
      };
      set((st) => ({
        tokens: [...st.tokens, tok],
        actors: { ...st.actors, [summonActor.id]: summonActor },
      }));
    }

    // Insert into Initiative immediately after owner
    const curCombat = get().combat;
    if (curCombat.active && curCombat.order.length > 0) {
      const ownerIdx = curCombat.order.findIndex((o) => o.tokenId === ownerTokenId);
      const ownerInit = ownerIdx >= 0 ? curCombat.order[ownerIdx].initiative : 10;
      const entry = {
        tokenId: tokId,
        name: summonActor.name,
        initiative: ownerInit,
        dexMod: Math.floor((summonActor.abilities.dex - 10) / 2) - 1,
      };
      const nextOrder = [...curCombat.order];
      if (ownerIdx >= 0) nextOrder.splice(ownerIdx + 1, 0, entry);
      else nextOrder.push(entry);
      const nextCombat = { ...curCombat, order: nextOrder };
      set({ combat: nextCombat });
      if (s.liveObrMode) {
        livePersistSceneCombat({ combat: nextCombat, mapAuras: get().mapAuras, lockedBeforePause: s.settings.lockedBeforePause });
      }
    }

    get().addLog({
      id: `log-sum-${Date.now()}`,
      timestamp: Date.now(),
      actorName: ownerActor.name,
      actorTokenId: ownerTokenId,
      kind: 'system',
      title: `✨ Summoned ${summonActor.name} onto the map!`,
      body: `HP ${summonActor.hp}/${summonActor.maxHp} • AC ${summonActor.ac} • owner assigned + added to Initiative after ${ownerActor.name}`,
    });
    get().pushToast(ownerTokenId, `Summon: ${summonActor.name.split(' (')[0]}`, 'cyan');
    return { ok: true, tokenId: tokId };
  },

  saveActorToVault: async (actor) => {
    const entry: CharacterVaultEntry = {
      id: `vault-${actor.id}`,
      name: actor.name,
      subtitle: `${actor.race || ''} ${actor.classes.map((c) => `${c.className} ${c.level}`).join('/')}`.trim() || actor.type,
      level: actor.level,
      classSummary: actor.classes.map((c) => `${c.className} ${c.level}`).join(', ') || actor.type,
      race: actor.race,
      ownerPlayerId: actor.ownerPlayerId,
      edition: actor.edition,
      sheet: actor,
      updatedAt: Date.now(),
    };
    await saveCharacterToVault(entry);
    set({ vaultEntries: await listVaultCharacters() });
  },

  deleteVaultEntry: async (id) => {
    await deleteCharacterFromVault(id);
    set({ vaultEntries: await listVaultCharacters() });
  },

  saveJournalEntry: async (entry) => {
    await saveJournal(entry);
    set({ journals: await listJournals() });
  },

  saveEncounterEntry: async (enc) => {
    await saveEncounter(enc);
    set({ savedEncounters: await listEncounters() });
  },

  deleteEncounterEntry: async (id) => {
    await deleteEncounter(id);
    set({ savedEncounters: await listEncounters() });
  },

  refreshPersistedData: async () => {
    const [vaultEntries, journals, savedEncounters] = await Promise.all([
      listVaultCharacters(),
      listJournals(),
      listEncounters(),
    ]);
    set({ vaultEntries, journals, savedEncounters });
  },

  spawnEncounter: async (enc, allMonsters, options = {}) => {
    let total = 0;
    for (const slot of enc.entries) {
      const m =
        allMonsters.find((x) => x.id === slot.monsterId) ||
        allMonsters.find((x) => x.name.toLowerCase() === slot.name.toLowerCase());
      if (!m) continue;
      const res = await get().spawnMonsterToken(m, { count: slot.count, rollHp: slot.rollHp });
      if (res.ok) total += slot.count;
    }
    if (options.rollInit && total > 0) {
      get().rollInitiativeAll();
    }
    get().addLog({
      id: `log-enc-${Date.now()}`,
      timestamp: Date.now(),
      actorName: 'Encounter Builder',
      kind: 'system',
      title: `⚔️ Placed Encounter "${enc.name}" (${total} creatures)`,
      body: options.rollInit ? 'Added to the scene and rolled Initiative for everyone' : 'All monsters in the set are on the map',
    });
    return { ok: total > 0, count: total };
  },

  polymorphToken: (tokenId, form, mode) => {
    if (currentRoleAndPlayer(get()).role === 'GM') takeForm(tokenId, form, mode);
  },

  restoreTokenForm: (tokenId) => {
    const s = get();
    const actor = actorOfToken(s, tokenId);
    const { role, playerId } = currentRoleAndPlayer(s);
    if (!actor?.polymorph || !canEditActor(actor, role, playerId, s.settings.paused)) return;
    get().updateActor(actor.id, restoreTransformation);
    showOriginalForm(tokenId, actor, get().actors[actor.id]);
    get().pushToast(tokenId, 'Restored!', 'cyan');
  },

  rollAvrae: (cmd, actorTokenId) => {
    const s = get();
    const { role } = currentRoleAndPlayer(s);
    if (!canUserAct(s.settings, role)) {
      get().addLog({ id: `log-blocked-${Date.now()}`, timestamp: Date.now(), actorName: 'System', kind: 'system', title: '⏸ The game is paused', body: 'You cannot roll dice until the GM unpauses the game' });
      return null;
    }
    const tok = actorTokenId ? s.tokens.find((t) => t.id === actorTokenId) : undefined;
    const actor = tok ? s.actors[tok.metadata.actorId as string] : undefined;
    const roll = executeAvraeCommand(cmd, actor);
    set({ latestRoll: roll, showDiceOverlay: true });
    if (s.liveObrMode) liveBroadcastEvent({ type: 'roll', roll });
    get().addLog({
      id: `log-roll-${Date.now()}`,
      timestamp: Date.now(),
      actorName: actor?.name || (role === 'GM' ? 'GM' : s.perspective),
      actorTokenId,
      kind: 'dice',
      title: roll.label,
      body: `${roll.breakdownText} = **${roll.total}**${typeof roll.dc === 'number' ? ` • ${roll.passed ? 'PASS ✅' : 'FAIL ❌'} (DC ${roll.dc})` : ''}`,
      roll,
    });
    return roll;
  },

  rollTokenAttack: (attackerTokenId, action, mode = 'normal', options = {}) => {
    const s = get();
    const { role, playerId } = currentRoleAndPlayer(s);
    if (!canUserAct(s.settings, role)) return;
    const atkTok = s.tokens.find((t) => t.id === attackerTokenId);
    const attacker = actorOfToken(s, attackerTokenId);
    if (!atkTok || !attacker || !canEditActor(attacker, role, playerId, s.settings.paused)) return;

    if (action.saveAbility && !action.attackBonus && !action.multiattackRefs) {
      get().useActorResourceAction(attackerTokenId, action, options);
      return;
    }

    const known = [...attacker.actions, ...buildWeaponActionsFromInventory(attacker)];
    const strikes = action.multiattackRefs?.length
      ? action.multiattackRefs.flatMap((ref) => known.find((a) => a.name.toLowerCase() === ref.toLowerCase()) || [])
      : [action];
    const targets = creaturesFor(options.targetIds ?? get().getMyTargets()).filter((t) => t.tokenId !== attackerTokenId);
    if (targets.length === 0) {
      askForTarget(attackerTokenId, action.name);
      return;
    }

    const reasons: string[] = [];
    const isFar = new Set<string>();
    if (!options.asReaction) {
      for (const t of targets) {
        for (const strike of strikes) {
          if (strike.saveAbility && !strike.attackBonus) continue;
          const gap = gapFtBetween(
            { position: atkTok.position, size: attacker.size },
            { position: t.token.position, size: t.actor.size },
            s.sceneGridDpi
          );
          const range = checkAttackRange(strike, gap);
          if (range === 'long') isFar.add(`${t.tokenId}|${strike.id}`);
          if (range === 'out') {
            reasons.push(`${t.actor.name} is ${Math.round(gap)} ft away (${strike.name}: ${strike.reachOrRange || '5 ft'})`);
          }
        }
      }
    }
    const paid = payFor(attackerTokenId, attacker, options, reasons, {
      label: `${action.name} against ${targets.map((t) => t.actor.name).join(', ')}`,
      cost: costOfAction(action),
      attacks: targets.length,
      action,
      intent: { kind: 'attack', tokenId: attackerTokenId, action, mode, targetIds: targets.map((t) => t.tokenId) },
    });
    if (!paid) return;

    // An attack that Light or Nick adds leaves the ability modifier out of its damage.
    let usage = attacker;
    const countsTurns = isTrackedInCombat(s.combat, attackerTokenId) && !options.asReaction && costOfAction(action) === 'attack';
    const isExtraLight = (strike: MonsterAction): boolean => {
      if (!countsTurns || !strike.isLightWeapon) return false;
      const before = getTurnUsage(usage);
      const next = spendTurnCost(usage, 'attack', { light: true, nick: strike.mastery === 'nick' && strike.mastered, melee: true }).usage;
      usage = { ...usage, turnUsage: next };
      return Boolean(next.nickUsed && !before.nickUsed) || (next.bonusUsed && !before.bonusUsed);
    };

    for (const strike of strikes) {
      if (strike.saveAbility && !strike.attackBonus) {
        get().useActorResourceAction(attackerTokenId, strike, { asReaction: true, targetIds: targets.map((t) => t.tokenId) });
        continue;
      }
      for (const t of targets) {
        const far = isFar.has(`${t.tokenId}|${strike.id}`);
        makeAttack(attackerTokenId, strike, t.tokenId, !far ? mode : mode === 'adv' ? 'normal' : 'dis', { offhand: isExtraLight(strike), opportunity: options.opportunity });
      }
    }
  },

  applyAttackDamageFromLog: (logId, factor = 1) => {
    if (currentRoleAndPlayer(get()).role !== 'GM') return;
    const log = get().logs.find((l) => l.id === logId);
    if (!log?.attackSummary || log.attackSummary.applied) return;
    const command = damageCommandFor(log, factor);
    if (command) get().requestGmCommand(command);
  },

  castTokenSpell: (casterTokenId, asked, slotLevel, options = {}) => {
    let spell = asked;
    const s = get();
    const { role, playerId } = currentRoleAndPlayer(s);
    if (!canUserAct(s.settings, role)) return;
    const cTok = s.tokens.find((t) => t.id === casterTokenId);
    const caster = actorOfToken(s, casterTokenId);
    if (!cTok || !caster || !canEditActor(caster, role, playerId, s.settings.paused)) return;

    const useLevel = slotLevel ?? spell.level;
    const plan = planCast(
      caster,
      options.damageType && spell.damageTypes?.includes(options.damageType) ? { ...spell, damageType: options.damageType } : spell,
      useLevel,
      turnStamp(s)
    );
    spell = plan.spell;
    const zone = spell.grantsAuraOrZone;
    const fromSelf = /^self/i.test(spell.range);
    const needsTarget = Boolean(
      spell.attackType || spell.saveAbility || spell.damageDice || spell.healDice || spell.grantsEffect || spell.tempHp
    );
    const marked = options.targetIds ?? get().getMyTargets();
    let origin = options.originOverride;
    let targetIds: string[];
    if (origin && spell.aoe) {
      targetIds = tokensInArea(origin, spell.aoe.sizeFt);
    } else if (fromSelf && !spell.aoe && !spell.attackType && !spell.saveAbility) {
      targetIds = [casterTokenId];
    } else if (marked.length > 0 || !needsTarget || zone?.kind === 'aura') {
      targetIds = marked;
    } else if (fromSelf && spell.aoe) {
      origin = cTok.position;
      targetIds = tokensInArea(origin, spell.aoe.sizeFt).filter((id) => id !== casterTokenId);
    } else {
      targetIds = [];
    }

    if (!origin && targetIds.length === 0 && (spell.aoe || zone?.kind === 'zone')) {
      get().startMapPlacement({
        kind: zone?.kind === 'zone' ? 'zone' : 'aoe',
        shape: spell.aoe?.shape || 'sphere',
        sizeFt: spell.aoe?.sizeFt || zone?.radiusFt || 15,
        label: spell.name,
        color: zone?.color || '#ef4444',
        casterTokenId,
        spell,
        slotLevel: useLevel,
      });
      return;
    }
    const targets = creaturesFor(targetIds);
    if (needsTarget && targets.length === 0 && !origin && zone?.kind !== 'aura') {
      askForTarget(casterTokenId, spell.name);
      return;
    }

    const reasons: string[] = [];
    const missingSlot = plan.free ? undefined : missingSlotReason(caster, spell, useLevel);
    if (missingSlot) reasons.push(missingSlot);
    const casterPlace = { position: cTok.position, size: caster.size };
    if (origin && !fromSelf) {
      const gap = gapFtBetween(casterPlace, { position: origin }, s.sceneGridDpi);
      if (!isWithinSpellRange(spell.range, gap)) reasons.push(`That point is ${Math.round(gap)} ft away (range ${spell.range})`);
    } else if (!origin && spellRangeFt(spell.range) !== undefined) {
      for (const t of targets) {
        if (t.tokenId === casterTokenId) continue;
        const gap = gapFtBetween(casterPlace, { position: t.token.position, size: t.actor.size }, s.sceneGridDpi);
        if (!isWithinSpellRange(spell.range, gap)) {
          reasons.push(`${t.actor.name} is ${Math.round(gap)} ft away (range ${spell.range})`);
        }
      }
    }
    for (const [id, cost] of Object.entries(plan.pools)) {
      const pool = (caster.resources || []).find((r) => r.id === id);
      if (!pool || pool.current < cost) reasons.push(`Needs ${cost} ${pool?.name || 'uses'}, only ${pool?.current ?? 0} left`);
    }
    let shots = spellAttackCount(caster, spell, useLevel);
    if (shots !== undefined && targets.length > shots) shots += Math.min(plan.extraTargets, targets.length - shots);
    if (spell.attackType && shots !== undefined && targets.length > shots) {
      reasons.push(`${spell.name} makes ${shots} attack${shots === 1 ? '' : 's'}, and ${targets.length} targets are marked`);
    }
    const paid = payFor(casterTokenId, caster, options, reasons, {
      label: `${spell.name}${spell.level > 0 ? ` (level ${useLevel})` : ''}`,
      cost: plan.castAsBonus ? 'bonus' : costOfSpell(spell),
      intent: { kind: 'spell', tokenId: casterTokenId, spell: asked, slotLevel: useLevel, targetIds, origin: options.originOverride, damageType: options.damageType },
    });
    if (!paid) return;

    // Free uses only cover the spell at its own level.
    const paysWithFreeUse = (spell.freeUsesCurrent ?? 0) > 0 && useLevel === spell.level;
    if (spell.concentration && caster.concentratingOn) get().clearActorConcentration(caster.id);
    get().updateActor(caster.id, (a) => {
      let next: ActorSheet = spell.concentration ? { ...a, concentratingOn: { spellName: spell.name } } : a;
      const stamp = turnStamp(s);
      if (plan.onceIds.length > 0 && stamp) {
        const usage = getTurnUsage(a);
        next = { ...next, turnUsage: { ...usage, ruleTurns: { ...usage.ruleTurns, ...Object.fromEntries(plan.onceIds.map((id) => [id, stamp])) } } };
      }
      if (Object.keys(plan.pools).length > 0 || plan.toggles.length > 0) {
        next = {
          ...next,
          resources: (a.resources || []).map((r) => (plan.pools[r.id] ? { ...r, current: Math.max(0, r.current - plan.pools[r.id]) } : r)),
          combatToggles: (a.combatToggles || []).map((t) => (plan.toggles.includes(t.id) ? { ...t, enabled: false } : t)),
        };
      }
      if (spell.paidByItemId) return spendChargeOrConsume(next, spell.paidByItemId, 1).actor;
      if (spell.level === 0 || spell.atWill || plan.free) return next;
      if (paysWithFreeUse) {
        return {
          ...next,
          spells: a.spells.map((sp) =>
            sp.spellId === spell.spellId ? { ...sp, freeUsesCurrent: Math.max(0, (sp.freeUsesCurrent ?? 1) - 1) } : sp
          ),
        };
      }
      const pool = a.spellSlots.findIndex((p) => p.level === useLevel && p.current > 0);
      next = { ...next, spellSlots: a.spellSlots.map((p, i) => (i === pool ? { ...p, current: p.current - 1 } : p)) };
      return next;
    });

    if (spell.aoe) {
      get().placeAoeTemplate(spell.aoe.shape, spell.aoe.sizeFt, spell.name, origin || targets[0]?.token.position || cTok.position);
    }
    // Spawn Map-Aware Aura or Zone if spell grants one (e.g. Spirit Guardians, Moonbeam, Wall of Fire)
    if (zone) {
      get().addMapAura({
        ...zone,
        ownerTokenId: cTok.id,
        ownerActorId: caster.id,
        ownerFaction: caster.kind,
        origin: zone.kind === 'zone' ? origin || targets[0]?.token.position || cTok.position : undefined,
        linkedConcentration: spell.concentration ? spell.name : zone.linkedConcentration,
        turnTrigger: zone.turnTrigger
          ? {
              ...zone.turnTrigger,
              saveDc: zone.turnTrigger.saveAbility ? getSpellSaveDc(caster) : 0,
              damageDice: upcastDice(zone.turnTrigger.damageDice, spell.upcastDice, slotSteps(spell, useLevel)),
            }
          : undefined,
      });
    }

    const res = resolveSpellCast(caster, spell, targets, { casterTokenId, slotLevel: useLevel, plan, skipAttacks: true });
    const logs = [...res.logs];
    const castId = newId('cast');
    const commands: GmCommand[] = [];
    const { healing, tempHp } = res;
    if (healing) {
      targets.forEach((t) => commands.push({ op: 'heal', tokenId: t.tokenId, amount: healing }));
      if (plan.healSelf > 0 && targets.some((t) => t.tokenId !== casterTokenId)) {
        commands.push({ op: 'heal', tokenId: casterTokenId, amount: plan.healSelf });
      }
    }
    // Temp HP first: some effects end as soon as there are none.
    tempHp?.tokenIds.forEach((tokenId) => commands.push({ op: 'temp_hp', tokenId, amount: tempHp.amount }));
    if (plan.selfEffects.length > 0) commands.push({ op: 'effects', tokenId: casterTokenId, effects: plan.selfEffects });
    for (const given of res.appliedEffects || []) {
      given.targetTokenIds.forEach((tokenId) => commands.push({ op: 'effects', tokenId, effects: [given.effect] }));
    }
    for (const hit of res.autoHits || []) {
      const target = targets.find((t) => t.tokenId === hit.tokenId)!.actor;
      logs.push(damageLog(caster, casterTokenId, target, hit.tokenId, spell.name, hit.amount, hit.damageType));
    }
    for (const log of logs) {
      const damage = damagesAtOnce(s.settings) ? damageCommandFor(log) : undefined;
      if (damage) commands.push(damage);
    }

    // Opposing creatures within 60 ft may Counterspell. Nothing takes effect until they have answered.
    const counters: ReactionPrompt[] = [];
    if (spell.name.toLowerCase() !== 'counterspell' && useLevel >= 1 && !plan.noCounterspell) {
      for (const other of s.tokens) {
        const otherActor = s.actors[other.metadata.actorId as string];
        if (!otherActor || otherActor.kind === caster.kind || !canReact(otherActor)) continue;
        const dist = distanceFtBetweenTokens(cTok, other, s.sceneGridDpi);
        if (dist > 60) continue;
        const knows = otherActor.spells.some((sp) => sp.prepared && sp.name.toLowerCase() === 'counterspell');
        if (!knows || !otherActor.spellSlots.some((p) => p.level >= 3 && p.current > 0)) continue;
        counters.push({
          id: newId('rxn-cs'),
          kind: 'counterspell',
          tokenId: other.id,
          actorId: otherActor.id,
          actorName: otherActor.name,
          title: `Counterspell (${otherActor.name})`,
          description: `${caster.name} casts ${spell.name} (Lv ${useLevel}) within ${Math.round(dist)} ft — use your Reaction & a Lv3 Slot to Counterspell?`,
          spellPromptId: res.pendingPrompt?.id,
          castId,
          heldCommands: commands,
          spellName: spell.name,
          spellLevel: useLevel,
          casterTokenId: cTok.id,
          requiredSlotLevel: 3,
          createdAt: Date.now(),
        });
      }
    }

    if (spell.attackType) {
      const cast = { commands, held: counters.length > 0 };
      const rng = damageRng(plan);
      const strike = spellAttackAction(caster, spell, useLevel);
      spreadAttacks(targets, shots).forEach((t, i) => {
        const damageDice = i === 0 && plan.damageBonus && strike.damageDice ? `${strike.damageDice}+${plan.damageBonus}` : strike.damageDice;
        makeAttack(casterTokenId, { ...strike, damageDice }, t.tokenId, 'normal', { rng, halfOnMiss: plan.halfOnMiss, cast });
      });
    }

    const saves = res.pendingPrompt ? rollForNpcs(res.pendingPrompt) : { prompts: [], reactions: [] };
    get().publishResults({
      logs,
      roll: logs.find((l) => l.roll)?.roll,
      prompts: saves.prompts,
      reactions: [...counters, ...saves.reactions],
    });
    if (counters.length === 0) commands.forEach((c) => get().requestGmCommand(c));
  },

  startMapPlacement: (req) => {
    if (get().liveObrMode) {
      // Map clicks reach only the background window, and this window may close before the click.
      liveBroadcastEvent({ type: 'placement_start', request: req }, 'LOCAL');
      return;
    }
    set({ pendingMapPlacement: req });
  },

  cancelMapPlacement: () => {
    set({ pendingMapPlacement: null });
  },

  confirmMapPlacement: (pos) => {
    const s = get();
    const req = s.pendingMapPlacement;
    if (!req) return;
    set({ pendingMapPlacement: null });
    if (req.spell && req.casterTokenId) {
      get().castTokenSpell(req.casterTokenId, req.spell, req.slotLevel, { originOverride: pos });
      return;
    }
    if (req.action && req.casterTokenId) {
      get().useActorResourceAction(req.casterTokenId, req.action, { originOverride: pos });
      return;
    }
    const affected = get().placeAoeTemplate(req.shape, req.sizeFt, req.label, pos);
    get().addLog({
      id: `log-aoe-${Date.now()}`,
      timestamp: Date.now(),
      actorName: 'AoE Tool',
      kind: 'system',
      title: `📍 Placed ${req.label} (${req.shape.toUpperCase()} ${req.sizeFt} ft)`,
      body: `Position (${Math.round(pos.x)}, ${Math.round(pos.y)}) • ${affected.length} targets affected`,
    });
  },

  createDmRollPrompt: (input) => {
    const s = get();
    if (currentRoleAndPlayer(s).role !== 'GM') return null;
    if (input.targetTokenIds.length === 0) return null;

    const label = (input.skill || input.ability).toUpperCase();
    const kindLabel = input.checkType === 'save' ? 'Save' : 'Check';
    const baseName = input.title?.trim() || `DM Request: ${label} ${kindLabel}`;
    const rolledDamage =
      input.damageDice && input.damageDice.trim()
        ? rollDiceExpression(input.damageDice.trim(), { label: baseName }).total
        : undefined;

    const targets = input.targetTokenIds
      .map((tid) => {
        const tok = s.tokens.find((tk) => tk.id === tid);
        const actor = tok ? s.actors[tok.metadata.actorId as string] : undefined;
        if (!tok || !actor) return null;
        return {
          tokenId: tok.id,
          tokenName: actor.name,
          ability: input.ability,
          skill: input.checkType === 'ability_check' ? input.skill : undefined,
          dc: input.dc,
          damageType: input.damageType,
          conditionToApply: input.conditionOnFail,
        };
      })
      .filter(Boolean) as PendingCheckPrompt['targets'];

    if (targets.length === 0) return null;

    const rawPrompt: PendingCheckPrompt = {
      id: `dm-prompt-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      title: `${baseName} (DC ${input.dc} ${label} ${kindLabel})`,
      sourceName: baseName,
      checkType: input.checkType,
      dc: input.dc,
      ability: input.ability,
      skill: input.checkType === 'ability_check' ? input.skill : undefined,
      damageDice: input.damageDice?.trim() || undefined,
      rolledDamage,
      damageType: input.damageType,
      halfOnSuccess: input.halfOnSuccess,
      conditionOnFail: input.conditionOnFail,
      hideDc: Boolean(input.hideDc),
      blindRoll: Boolean(input.blindRoll),
      requestedByDm: true,
      targets,
      createdAt: Date.now(),
    };

    const { prompts, reactions } = rollForNpcs(rawPrompt);
    const finalPrompt = prompts[0];
    get().publishResults({ prompts, reactions });

    get().addLog({
      id: `log-dmp-${Date.now()}-${Math.random().toString(36).slice(2, 5)}`,
      timestamp: Date.now(),
      actorName: 'GM Request',
      kind: 'system',
      title: `📢 ${finalPrompt.title}`,
      body: `Targets: ${targets.map((t) => t.tokenName).join(', ')}${finalPrompt.blindRoll ? ' • 🔒 Blind Roll' : finalPrompt.hideDc ? ' • DC hidden' : ''}`,
      isHidden: Boolean(finalPrompt.hideDc || finalPrompt.blindRoll),
    });

    return finalPrompt;
  },

  rollPromptTarget: (promptId, targetTokenId) => {
    const s = get();
    const { role, playerId } = currentRoleAndPlayer(s);
    const prompt = s.pendingPrompts.find((p) => p.id === promptId);
    const actor = actorOfToken(s, targetTokenId);
    if (!prompt || !actor || prompt.targets.find((t) => t.tokenId === targetTokenId)?.rolled) return;
    if (!canEditActor(actor, role, playerId, s.settings.paused)) return;
    if (prompt.redacted) {
      // This browser does not know the DC, so the GM's side rolls and keeps the result.
      if (get().requestGmCommand({ op: 'roll_prompt', promptId, tokenId: targetTokenId })) {
        get().pushToast(targetTokenId, prompt.blindRoll ? '🔒 Blind Rolled' : 'Rolled', 'purple');
      }
      return;
    }

    const { prompts, reactions, auraBonus } = rollTargets(prompt, [targetTokenId]);
    const updated = prompts[0];
    const tRes = updated.targets.find((t) => t.tokenId === targetTokenId);
    set((st) => ({ pendingPrompts: st.pendingPrompts.map((p) => (p.id === promptId ? updated : p)) }));
    if (reactions.length > 0) get().publishResults({ reactions });
    shareLivePrompt(get(), promptId);
    if (tRes) {
      if (prompt.blindRoll) {
        get().addLog({
          id: newId('log-blind'),
          timestamp: Date.now(),
          actorName: actor.name,
          actorTokenId: targetTokenId,
          kind: prompt.checkType === 'save' ? 'save' : 'check',
          title: `🔒 [GM Only] ${actor.name} — ${prompt.sourceName}`,
          body: `Rolled **${tRes.total}** vs DC ${tRes.dc} → ${tRes.passed ? 'PASS ✅' : 'FAIL ❌'}`,
          isHidden: true,
        });
        get().pushToast(targetTokenId, '🔒 Blind Rolled', 'purple');
      } else if (prompt.hideDc) {
        get().pushToast(targetTokenId, `Rolled ${tRes.total}`, 'cyan');
      } else {
        const auraTag = auraBonus > 0 ? ` (+${auraBonus} Aura)` : '';
        get().pushToast(targetTokenId, `${tRes.passed ? 'PASS!' : 'FAIL!'}${auraTag}`, tRes.passed ? 'green' : 'red');
      }
    }
    if (isAuthority(get())) get().settlePrompt(promptId);
  },

  rollAllPromptTargets: (promptId) => {
    if (currentRoleAndPlayer(get()).role !== 'GM') return;
    const prompt = get().pendingPrompts.find((p) => p.id === promptId);
    if (!prompt) return;
    for (const t of prompt.targets) {
      if (!t.rolled) get().rollPromptTarget(promptId, t.tokenId);
    }
  },

  applyPromptResults: (promptId) => {
    if (currentRoleAndPlayer(get()).role !== 'GM') return;
    get().settlePrompt(promptId, true);
  },

  dismissPrompt: (promptId) => {
    if (currentRoleAndPlayer(get()).role !== 'GM') return;
    set((s) => ({ pendingPrompts: s.pendingPrompts.filter((p) => p.id !== promptId) }));
    if (get().liveObrMode) liveBroadcastEvent({ type: 'prompt_dismiss', promptId });
  },

  placeAoeTemplate: (shape, sizeFt, label, origin) => {
    const s = get();
    const center = origin || { x: 750, y: 270 };
    const affected = tokensInArea(center, sizeFt);
    const tpl: ActiveAoeTemplate = {
      id: `aoe-${Date.now()}`,
      shape,
      sizeFt,
      origin: center,
      color: shape === 'cone' ? '#f97316' : '#ef4444',
      label: `${label} (${sizeFt} ft)`,
      spellName: label,
      targetTokenIds: affected,
    };
    set((st) => ({ aoeTemplates: [...st.aoeTemplates.slice(-1), tpl] }));
    if (s.liveObrMode) {
      livePlaceAoeTemplate(tpl).catch((err) =>
        notifyObrAlert(`Could not place the AoE on the map: ${err instanceof Error ? err.message : 'no permission to draw on the map'}`, 'ERROR')
      );
    }
    return affected;
  },

  clearAoeTemplates: () => {
    set({ aoeTemplates: [] });
    if (get().liveObrMode) liveClearAoeTemplates();
  },

  addMapAura: (aura) => {
    const id = `aura-${Date.now()}-${Math.random().toString(36).slice(2, 5)}`;
    const nextAura: MapAuraOrZone = { ...aura, id };
    const s = get();
    const nextMapAuras = [
      ...s.mapAuras.filter(
        (a) =>
          !(
            a.ownerTokenId === aura.ownerTokenId &&
            a.name.toLowerCase() === aura.name.toLowerCase()
          )
      ),
      nextAura,
    ];
    set({ mapAuras: nextMapAuras });
    if (s.liveObrMode) {
      livePersistSceneCombat({ combat: s.combat, mapAuras: nextMapAuras, lockedBeforePause: s.settings.lockedBeforePause });
    }
  },

  removeMapAura: (auraId) => {
    const s = get();
    if (currentRoleAndPlayer(s).role !== 'GM') return;
    const nextMapAuras = s.mapAuras.filter((a) => a.id !== auraId);
    set({ mapAuras: nextMapAuras });
    if (s.liveObrMode) {
      livePersistSceneCombat({ combat: s.combat, mapAuras: nextMapAuras, lockedBeforePause: s.settings.lockedBeforePause });
    }
  },

  toggleLairAction: () => {
    const s = get();
    if (currentRoleAndPlayer(s).role !== 'GM') return;
    const exists = s.combat.order.some((o) => o.isLairAction || o.tokenId === 'lair-action');
    const order = exists
      ? s.combat.order.filter((o) => !o.isLairAction && o.tokenId !== 'lair-action')
      : [
          ...s.combat.order,
          {
            tokenId: 'lair-action',
            name: 'Lair Action',
            initiative: 20,
            dexMod: -99,
            isLairAction: true,
            label: '🏰 Lair Action',
          },
        ].sort((a, b) => b.initiative - a.initiative || b.dexMod - a.dexMod);
    const nextCombat = {
      ...s.combat,
      order,
      turnIndex: Math.min(s.combat.turnIndex, Math.max(0, order.length - 1)),
    };
    set({
      combat: nextCombat,
      obrStats: computeStats(s.settings, nextCombat, s.tokens, s.actors, s.perspective, s.obrStats.batchWriteCount, s.settings.lockedBeforePause, true),
    });
    if (s.liveObrMode) livePersistSceneCombat({ combat: nextCombat, mapAuras: s.mapAuras, lockedBeforePause: s.settings.lockedBeforePause });
  },

  spendLegendaryAction: (actorId, cost = 1) => {
    if (currentRoleAndPlayer(get()).role !== 'GM') return;
    get().updateActor(actorId, (a) => {
      if (!a.legendaryMax) return a;
      const cur = a.legendaryCurrent ?? a.legendaryMax;
      return {
        ...a,
        legendaryCurrent: Math.max(0, cur - cost),
        updatedAt: Date.now(),
      };
    });
    const actor = get().actors[actorId];
    if (actor) {
      get().addLog({
        id: `log-la-${Date.now()}`,
        timestamp: Date.now(),
        actorName: actor.name,
        kind: 'system',
        title: `${actor.name} uses a Legendary Action (-${cost})`,
        body: `${actor.legendaryCurrent ?? 0}/${actor.legendaryMax ?? 0} LA left`,
      });
    }
  },

  equipOptionalFeature: (actorId, opt) => {
    get().updateActor(actorId, (a) => applyOptionalFeatureToActor(a, opt));
  },

  unequipOptionalFeature: (actorId, featureId) => {
    get().updateActor(actorId, (a) => removeOptionalFeatureFromActor(a, featureId));
  },

  toggleWeaponMastery: (actorId, instanceId) => {
    get().updateActor(actorId, (a) => toggleWeaponMastered(a, instanceId));
  },

  rollInitiativeAll: () => {
    const s = get();
    if (currentRoleAndPlayer(s).role !== 'GM') return;
    const hasLair = s.combat.order.some((o) => o.isLairAction || o.tokenId === 'lair-action');
    const order: CombatState['order'] = s.tokens
      .map((t) => {
        const a = s.actors[t.metadata.actorId as string];
        const dexMod = a ? Math.floor((a.abilities.dex - 10) / 2) : 0;
        const initMod = a ? getInitiativeModifier(a) : 0;
        const mode = a ? getD20Rules(a, { kind: 'initiative' }).mode : 'normal';
        return { tokenId: t.id, name: t.name, initiative: rollDiceExpression('1d20', { mode }).total + initMod, dexMod };
      });
    if (hasLair) {
      order.push({
        tokenId: 'lair-action',
        name: 'Lair Action',
        initiative: 20,
        dexMod: -99,
        isLairAction: true,
        label: '🏰 Lair Action',
      });
    }
    order.sort((a, b) => b.initiative - a.initiative || b.dexMod - a.dexMod);
    const nextCombat = { ...s.combat, active: true, round: 1, turnIndex: 0, order };
    set({
      combat: nextCombat,
      obrStats: computeStats(s.settings, nextCombat, s.tokens, s.actors, s.perspective, s.obrStats.batchWriteCount, s.settings.lockedBeforePause, true),
    });
    if (s.liveObrMode) livePersistSceneCombat({ combat: nextCombat, mapAuras: s.mapAuras, lockedBeforePause: s.settings.lockedBeforePause });
    // A new fight starts with a full turn for everyone.
    for (const a of Object.values(s.actors)) {
      if (a.turnUsage) get().updateActor(a.id, (cur) => ({ ...cur, turnUsage: undefined }));
    }
    const offers = creaturesFor(s.tokens.map((t) => t.id)).flatMap(({ tokenId, actor }) => startOfCombat(tokenId, actor));
    get().addLog({ id: `log-init-${Date.now()}`, timestamp: Date.now(), actorName: 'Initiative Tracker', kind: 'system', title: 'Initiative rolled for everyone!', body: order.map((o, i) => `${i + 1}. ${o.name} (${o.initiative})`).join(' • ') });
    if (offers.length > 0) get().publishResults({ reactions: offers });
  },

  addTokenToInitiative: (tokenId, value) => {
    const s = get();
    if (currentRoleAndPlayer(s).role !== 'GM') return;
    if (s.combat.order.some((o) => o.tokenId === tokenId)) return;
    const tok = s.tokens.find((t) => t.id === tokenId);
    if (!tok) return;
    const actor = s.actors[tok.metadata.actorId as string];
    const dexMod = actor ? Math.floor((actor.abilities.dex - 10) / 2) : 0;
    const initMod = actor ? getInitiativeModifier(actor) : 0;
    const mode = actor ? getD20Rules(actor, { kind: 'initiative' }).mode : 'normal';
    const initiative = typeof value === 'number' ? value : rollDiceExpression('1d20', { mode }).total + initMod;
    const order = [
      ...s.combat.order,
      { tokenId: tok.id, name: tok.name, initiative, dexMod },
    ].sort((a, b) => b.initiative - a.initiative || b.dexMod - a.dexMod);
    const nextCombat = { ...s.combat, active: true, order };
    set({
      combat: nextCombat,
      obrStats: computeStats(s.settings, nextCombat, s.tokens, s.actors, s.perspective, s.obrStats.batchWriteCount, s.settings.lockedBeforePause, true),
    });
    if (s.liveObrMode) livePersistSceneCombat({ combat: nextCombat, mapAuras: s.mapAuras, lockedBeforePause: s.settings.lockedBeforePause });
    get().pushToast(tokenId, `Init ${initiative}`, 'amber');
    const offers = actor ? startOfCombat(tokenId, actor) : [];
    if (offers.length > 0) get().publishResults({ reactions: offers });
  },

  setInitiativeValue: (tokenId, value) => {
    const s = get();
    if (currentRoleAndPlayer(s).role !== 'GM') return;
    const currentTurnTokenId = s.combat.order[s.combat.turnIndex]?.tokenId;
    const order = s.combat.order
      .map((o) => (o.tokenId === tokenId ? { ...o, initiative: value } : o))
      .sort((a, b) => b.initiative - a.initiative || b.dexMod - a.dexMod);
    const nextTurnIdx = Math.max(0, order.findIndex((o) => o.tokenId === currentTurnTokenId));
    const nextCombat = { ...s.combat, order, turnIndex: nextTurnIdx };
    set({
      combat: nextCombat,
      obrStats: computeStats(s.settings, nextCombat, s.tokens, s.actors, s.perspective, s.obrStats.batchWriteCount, s.settings.lockedBeforePause, true),
    });
    if (s.liveObrMode) livePersistSceneCombat({ combat: nextCombat, mapAuras: s.mapAuras, lockedBeforePause: s.settings.lockedBeforePause });
  },

  removeFromInitiative: (tokenId) => {
    const s = get();
    if (currentRoleAndPlayer(s).role !== 'GM') return;
    const order = s.combat.order.filter((o) => o.tokenId !== tokenId);
    const nextCombat = {
      ...s.combat,
      order,
      turnIndex: Math.min(s.combat.turnIndex, Math.max(0, order.length - 1)),
    };
    set({
      combat: nextCombat,
      obrStats: computeStats(s.settings, nextCombat, s.tokens, s.actors, s.perspective, s.obrStats.batchWriteCount, s.settings.lockedBeforePause, true),
    });
    if (s.liveObrMode) livePersistSceneCombat({ combat: nextCombat, mapAuras: s.mapAuras, lockedBeforePause: s.settings.lockedBeforePause });
  },

  nextTurn: () => {
    const s = get();
    if (s.combat.order.length === 0) return;
    const prevEntry = s.combat.order[s.combat.turnIndex];
    const { role, playerId } = currentRoleAndPlayer(s);
    if (role !== 'GM') {
      // Players may end their own turn, nobody else's.
      const current = actorOfToken(s, prevEntry?.tokenId);
      if (!current || !canEditActor(current, role, playerId, s.settings.paused)) return;
    }
    if (role !== 'GM' || !isAuthority(s)) {
      get().requestGmCommand({ op: 'end_turn', tokenId: prevEntry.tokenId });
      return;
    }
    const prevTok = s.tokens.find((t) => t.id === prevEntry?.tokenId);
    const prevActor = prevTok ? s.actors[prevTok.metadata.actorId as string] : undefined;

    const nextIdx = (s.combat.turnIndex + 1) % s.combat.order.length;
    const nextRound = nextIdx === 0 ? s.combat.round + 1 : s.combat.round;
    const nextEntry = s.combat.order[nextIdx];
    const nextTok = s.tokens.find((t) => t.id === nextEntry?.tokenId);
    const nextActor = nextTok ? s.actors[nextTok.metadata.actorId as string] : undefined;

    const newPrompts: PendingCheckPrompt[] = [];
    const recharged: string[] = [];

    if (prevActor && prevTok) {
      const endRes = buildTurnTransitionChecks(prevActor, prevTok.id, 'end_of_turn');
      newPrompts.push(...endRes.prompts);
      const auraEnd = evaluateAurasForTurn(prevTok.id, 'end_of_turn', s.tokens, s.actors, aurasOf(s), s.sceneGridDpi);
      newPrompts.push(...auraEnd.prompts);
      get().updateActor(prevActor.id, (a) => {
        const ticked = tickActiveEffectsRound(buildTurnTransitionChecks(a, prevTok.id, 'end_of_turn').updatedActor);
        return ticked.activeEffects.length === a.activeEffects.length ? ticked : { ...ticked, ac: recalculateActorAc(ticked) };
      });
      endTurnLimits(prevActor.id, 'end');
      runTurnRules(prevTok.id, 'end');
    }

    if (nextActor && nextTok) {
      const startRes = buildTurnTransitionChecks(nextActor, nextTok.id, 'start_of_turn');
      newPrompts.push(...startRes.prompts);
      recharged.push(...startRes.rechargedActions);
      const auraStart = evaluateAurasForTurn(nextTok.id, 'start_of_turn', s.tokens, s.actors, aurasOf(s), s.sceneGridDpi);
      newPrompts.push(...auraStart.prompts);
      const bestTemp = Math.max(0, ...auraStart.tempHpGrants.map((g) => g.amount));
      get().updateActor(nextActor.id, (a) => ({
        ...resetActorResources({ ...a, actions: startRes.updatedActor.actions }, 'turn'),
        legendaryCurrent: a.legendaryMax ? a.legendaryMax : a.legendaryCurrent,
        tempHp: Math.max(a.tempHp, bestTemp),
        turnUsage: undefined,
      }));
      endTurnLimits(nextActor.id, 'start');
      runTurnRules(nextTok.id, 'start');
      for (const hit of auraStart.damage) {
        const [owner] = creaturesFor([hit.sourceTokenId]);
        if (owner) dealDamage(owner.actor, owner.tokenId, nextActor, nextTok.id, hit.source, hit.amount, hit.damageType);
      }
    }

    const nextCombat = { ...s.combat, round: nextRound, turnIndex: nextIdx };
    set((st) => ({
      combat: nextCombat,
      obrStats: computeStats(st.settings, nextCombat, st.tokens, st.actors, st.perspective, st.obrStats.batchWriteCount, st.settings.lockedBeforePause, true),
    }));
    if (s.settings.turnChimeEnabled) {
      playTurnChime();
    }
    if (s.liveObrMode) {
      livePersistSceneCombat({ combat: nextCombat, mapAuras: s.mapAuras, lockedBeforePause: s.settings.lockedBeforePause });
    }
    const rolled = newPrompts.map((p) => rollForNpcs(p));
    get().publishResults({
      prompts: rolled.flatMap((x) => x.prompts),
      reactions: rolled.flatMap((x) => x.reactions),
    });
    const isLair = Boolean(nextEntry?.isLairAction || nextEntry?.tokenId === 'lair-action');
    get().addLog({
      id: `log-turn-${Date.now()}`,
      timestamp: Date.now(),
      actorName: isLair ? 'Lair Action' : nextEntry.name,
      kind: 'system',
      title: isLair
        ? `Round ${nextRound} — 🏰 Lair Action (Initiative 20)`
        : `Round ${nextRound} — ${nextEntry.name}'s turn`,
      body: isLair
        ? 'The DM can use the lair\'s Lair Action now, at Initiative 20!'
        : [
            recharged.length ? `Recharged: ${recharged.join(', ')}` : '',
            nextActor?.legendaryMax ? `LA reset ${nextActor.legendaryMax}/${nextActor.legendaryMax}` : '',
            newPrompts.length ? `Auto Check/Save: ${newPrompts.map((p) => p.title).join(', ')}` : '',
          ].filter(Boolean).join(' • ') || 'New turn started',
    });
  },

  shortRestAll: () => {
    if (currentRoleAndPlayer(get()).role !== 'GM') return;
    set((s) => {
      const nextActors: Record<string, ActorSheet> = {};
      for (const [id, a] of Object.entries(s.actors)) {
        if (a.kind !== 'pc') { nextActors[id] = a; continue; }
        const heal = Math.floor(a.hitDice.die / 2) + 1 + Math.floor((a.abilities.con - 10) / 2);
        const isPureWarlock =
          a.classes.length === 1 && a.classes[0].className === 'Warlock';
        const restored = resetActorResources(a, 'short_rest');
        nextActors[id] = {
          ...restored,
          hp: Math.min(a.maxHp, a.hp + Math.max(1, heal)),
          spellSlots: a.spellSlots.map((p) =>
            p.isPact || isPureWarlock ? { ...p, current: p.max } : p
          ),
          spells: a.spells.map((sp) => (sp.freeUsesReset === 'short_rest' ? { ...sp, freeUsesCurrent: sp.freeUsesMax } : sp)),
        };
      }
      return { actors: nextActors };
    });
    persistLivePartyActors(get());
    get().addLog({ id: `log-sr-${Date.now()}`, timestamp: Date.now(), actorName: 'Party', kind: 'heal', title: 'Short Rest complete', body: 'Restored some HP and reset Short Rest Resources and Warlock Pact Magic (Standard Slots unchanged)' });
  },

  longRestAll: () => {
    if (currentRoleAndPlayer(get()).role !== 'GM') return;
    set((s) => {
      const nextActors: Record<string, ActorSheet> = {};
      for (const [id, a] of Object.entries(s.actors)) {
        if (a.kind !== 'pc') { nextActors[id] = a; continue; }
        const restored = resetActorResources(a, 'long_rest');
        nextActors[id] = {
          ...restored,
          hp: a.maxHp,
          tempHp: 0,
          deathSaves: { successes: 0, failures: 0 },
          spellSlots: a.spellSlots.map((p) => ({ ...p, current: p.max })),
          spells: a.spells.map((sp) => ({ ...sp, freeUsesCurrent: sp.freeUsesMax })),
          hitDice: { ...a.hitDice, current: a.hitDice.max },
          inventory: restored.inventory.map((it) => (it.chargesMax ? { ...it, chargesCurrent: it.chargesMax } : it)),
        };
      }
      return { actors: nextActors };
    });
    persistLivePartyActors(get());
    get().addLog({ id: `log-lr-${Date.now()}`, timestamp: Date.now(), actorName: 'Party', kind: 'heal', title: 'Long Rest complete', body: 'Restored full HP, cleared Temp HP, and reset all Spell Slots, Resources & Charges' });
  },

  adjustActorResource: (actorId, resourceId, delta) => {
    get().updateActor(actorId, (a) => ({
      ...a,
      resources: (a.resources || []).map((r) =>
        r.id === resourceId ? { ...r, current: Math.max(0, Math.min(r.max, r.current + delta)) } : r
      ),
      updatedAt: Date.now(),
    }));
  },

  toggleCombatOption: (actorId, toggleId) => {
    get().updateActor(actorId, (a) => ({
      ...a,
      combatToggles: (a.combatToggles || []).map((t) =>
        t.id === toggleId ? { ...t, enabled: !t.enabled } : t
      ),
      updatedAt: Date.now(),
    }));
  },

  addActorResource: (actorId, pool) => {
    get().updateActor(actorId, (a) => {
      const nextMax = pool.scaleWithPb ? Math.max(1, a.proficiencyBonus) : Math.max(1, pool.max);
      const nextPool: ResourcePool = {
        ...pool,
        id: `res-custom-${Date.now()}-${Math.random().toString(36).slice(2, 5)}`,
        max: nextMax,
        current: Math.min(nextMax, Math.max(0, pool.current ?? nextMax)),
      };
      return {
        ...a,
        resources: [...(a.resources || []), nextPool],
        updatedAt: Date.now(),
      };
    });
  },

  removeActorResource: (actorId, resourceId) => {
    get().updateActor(actorId, (a) => ({
      ...a,
      resources: (a.resources || []).filter((r) => r.id !== resourceId),
      updatedAt: Date.now(),
    }));
  },

  addCombatToggle: (actorId, toggle) => {
    get().updateActor(actorId, (a) => {
      const nextToggle: CombatToggleOption = {
        ...toggle,
        id: `tog-custom-${Date.now()}-${Math.random().toString(36).slice(2, 5)}`,
      };
      return {
        ...a,
        combatToggles: [...(a.combatToggles || []), nextToggle],
        updatedAt: Date.now(),
      };
    });
  },

  removeCombatToggle: (actorId, toggleId) => {
    get().updateActor(actorId, (a) => ({
      ...a,
      combatToggles: (a.combatToggles || []).filter((t) => t.id !== toggleId),
      updatedAt: Date.now(),
    }));
  },

  addActorBuff: (actorId, buff) => {
    get().updateActor(actorId, (a) => {
      const nextEffect: ActiveEffect = {
        ...buff,
        id: `eff-custom-${Date.now()}-${Math.random().toString(36).slice(2, 5)}`,
      };
      const nextActor = {
        ...a,
        activeEffects: [
          ...a.activeEffects.filter((e) => e.name.toLowerCase() !== buff.name.toLowerCase()),
          nextEffect,
        ],
        updatedAt: Date.now(),
      };
      return { ...nextActor, ac: recalculateActorAc(nextActor) };
    });
  },

  removeActorBuff: (actorId, effectId) => {
    get().updateActor(actorId, (a) => {
      const nextActor = {
        ...a,
        activeEffects: a.activeEffects.filter((e) => e.id !== effectId),
        updatedAt: Date.now(),
      };
      return { ...nextActor, ac: recalculateActorAc(nextActor) };
    });
  },

  clearActorConcentration: (actorId) => {
    const actor = get().actors[actorId];
    const spellName = actor?.concentratingOn?.spellName;
    if (!actor) return;
    get().updateActor(actorId, (a) => ({ ...a, concentratingOn: undefined, updatedAt: Date.now() }));
    // The spell may be on creatures this user cannot edit.
    if (spellName) get().requestGmCommand({ op: 'end_concentration', actorId, spellName });
  },

  useActorResourceAction: (tokenId, action, options = {}) => {
    const s = get();
    const { role, playerId } = currentRoleAndPlayer(s);
    if (!canUserAct(s.settings, role)) return;
    const tok = s.tokens.find((t) => t.id === tokenId);
    const actor = actorOfToken(s, tokenId);
    if (!tok || !actor || !canEditActor(actor, role, playerId, s.settings.paused)) return;

    if (action.rule) {
      runFeatureButton(tokenId, action, options);
      return;
    }

    const pool = action.resourceId ? (actor.resources || []).find((x) => x.id === action.resourceId) : undefined;
    if (pool && pool.current <= 0) {
      get().pushToast(tokenId, `${pool.name} is used up!`, 'amber');
      return;
    }

    const healsSelf = Boolean(action.healDice) && HEALS_SELF_ONLY.test(`${action.name} ${action.description}`);
    const needsTarget = Boolean(action.saveAbility || (action.healDice && !healsSelf));
    const marked = (options.targetIds ?? get().getMyTargets()).filter((id) => id !== tokenId || !action.saveAbility);
    const targetIds =
      options.originOverride && action.aoe
        ? tokensInArea(options.originOverride, action.aoe.sizeFt).filter((id) => id !== tokenId)
        : healsSelf
          ? [tokenId]
          : marked;
    const targets = creaturesFor(targetIds);
    if (needsTarget && targets.length === 0 && !options.originOverride) {
      if (action.aoe) {
        get().startMapPlacement({
          kind: 'aoe',
          shape: action.aoe.shape,
          sizeFt: action.aoe.sizeFt,
          label: action.name,
          color: '#ef4444',
          casterTokenId: tokenId,
          action,
        });
      } else askForTarget(tokenId, action.name);
      return;
    }

    if (
      !options.asReaction &&
      !payFor(tokenId, actor, options, [], {
        label: action.name,
        cost: /action surge/i.test(action.name) ? 'none' : costOfAction(action),
        action,
        intent: { kind: 'ability', tokenId, action, targetIds },
      })
    ) {
      return;
    }
    if (pool) get().adjustActorResource(actor.id, pool.id, -1);

    if (/action surge/i.test(action.name) && isTrackedInCombat(s.combat, tokenId)) {
      get().updateActor(actor.id, (a) => {
        const usage = getTurnUsage(a);
        return { ...a, turnUsage: { ...usage, extraActions: usage.extraActions + 1 } };
      });
    }

    if (action.saveAbility) {
      if (action.aoe) {
        get().placeAoeTemplate(action.aoe.shape, action.aoe.sizeFt, action.name, options.originOverride || targets[0]?.token.position);
      }
      const res = resolveSpellCast(actor, saveActionAsSpell(action), targets, { casterTokenId: tokenId });
      if (res.pendingPrompt && action.saveDc) {
        res.pendingPrompt.dc = action.saveDc;
        res.pendingPrompt.title = `${action.name} (DC ${action.saveDc} ${action.saveAbility.toUpperCase()} Save)`;
        res.pendingPrompt.targets = res.pendingPrompt.targets.map((pt) => ({ ...pt, dc: action.saveDc! }));
        if (res.logs[0]) {
          res.logs[0] = { ...res.logs[0], body: res.logs[0].body.replace(/DC\s+\d+/, `DC ${action.saveDc}`) };
        }
      }
      const saves = res.pendingPrompt ? rollForNpcs(res.pendingPrompt) : { prompts: [], reactions: [] };
      get().publishResults({ logs: res.logs, ...saves });
      get().pushToast(tokenId, `${action.name}!`, 'amber');
      return;
    }

    const rollNamed = (dice: string) => rollDiceExpression(dice, { label: action.name, actorName: actor.name, actorId: actor.id });
    const logUse = (kind: CombatLogEntry['kind'], body: string, roll?: VirtualDiceRoll) =>
      get().publishResults({
        logs: [
          { id: newId('log-act'), timestamp: Date.now(), actorName: actor.name, actorTokenId: tokenId, kind, title: `${actor.name} uses ${action.name}`, body, roll },
        ],
        roll,
      });

    if (action.healDice) {
      const roll = rollNamed(action.healDice);
      logUse('heal', `Restored ${roll.total} HP`, roll);
      targets.forEach((t) => get().requestGmCommand({ op: 'heal', tokenId: t.tokenId, amount: roll.total }));
      return;
    }
    if (action.tempHpDice) {
      const dice = action.tempHpDice.trim();
      const gained = /^\d+$/.test(dice) ? Number(dice) : rollNamed(dice).total;
      get().updateActor(actor.id, (a) => ({ ...a, tempHp: Math.max(a.tempHp, gained), updatedAt: Date.now() }));
      get().pushToast(tokenId, `+${gained} Temp HP`, 'cyan');
      logUse('system', `Gained +${gained} Temporary HP`);
      return;
    }
    if (action.damageDice) {
      const roll = rollNamed(action.damageDice);
      logUse('damage', `Bonus damage ${roll.total} ${action.damageType || ''}`, roll);
      return;
    }
    get().pushToast(tokenId, `Used ${action.name}`, 'cyan');
    logUse('system', action.description);
  },

  resolveReactionPrompt: (promptId, accept) => {
    const s = get();
    const rxn = s.pendingReactions.find((r) => r.id === promptId);
    if (!rxn || rxn.resolved) return;
    const actor = s.actors[rxn.actorId];
    const { role, playerId } = currentRoleAndPlayer(s);
    if (actor && !canEditActor(actor, role, playerId, s.settings.paused)) return;
    if (accept && rxn.ruleId && rxn.promptId && s.pendingPrompts.find((p) => p.id === rxn.promptId)?.redacted) {
      // This window does not know the DC, so the GM's side finishes the roll.
      get().requestGmCommand({ op: 'resolve_reaction', reactionId: promptId });
      return;
    }

    set((st) => ({
      pendingReactions: st.pendingReactions.map((r) => (r.id === promptId ? { ...r, resolved: true } : r)),
    }));
    const closeOffers = (isSame: (x: ReactionPrompt) => boolean) => {
      const ids = new Set(get().pendingReactions.filter((x) => !x.resolved && x.id !== rxn.id && isSame(x)).map((x) => x.id));
      if (ids.size === 0) return;
      set((st) => ({ pendingReactions: st.pendingReactions.map((x) => (ids.has(x.id) ? { ...x, resolved: true } : x)) }));
      if (s.liveObrMode) ids.forEach((id) => liveBroadcastEvent({ type: 'reaction_resolve', promptId: id, accept: false }));
    };
    const changeLog = (logId: string | undefined, change: (hit: NonNullable<CombatLogEntry['attackSummary']>) => Partial<CombatLogEntry['attackSummary']>, note: string) => {
      if (!logId) return;
      set((st) => ({
        logs: st.logs.map((l) =>
          l.id === logId && l.attackSummary ? { ...l, body: `${l.body} • ${note}`, attackSummary: { ...l.attackSummary, ...change(l.attackSummary) } } : l
        ),
      }));
      shareLiveLog(get(), logId);
    };
    /** Tells the other windows, once the reaction has taken effect, and lets go of what was waiting for it. */
    const finish = (stopped: boolean) => {
      if (s.liveObrMode) liveBroadcastEvent({ type: 'reaction_resolve', promptId, accept });
      const waiting =
        Boolean(rxn.castId && rxn.heldCommands) &&
        get().pendingReactions.some((x) => x.heldCommands && x.castId === rxn.castId && !x.resolved);
      if (stopped && waiting) closeOffers((x) => Boolean(x.heldCommands) && x.castId === rxn.castId);
      // An answer may have changed what is waiting, such as less damage.
      const held = get().pendingReactions.find((x) => x.id === promptId)?.heldCommands;
      if (!stopped && !waiting) held?.forEach((c) => get().requestGmCommand(c));
      if (isAuthority(get())) {
        for (const id of [rxn.promptId, rxn.spellPromptId]) if (id) get().settlePrompt(id);
      }
    };

    const spendsReaction =
      (rxn.ruleId ? Boolean(actor && reactionRule(actor, rxn.ruleId)?.it.usesReaction) : SPENDS_REACTION.includes(rxn.kind)) &&
      isTrackedInCombat(s.combat, rxn.tokenId);
    if (accept && actor && spendsReaction && actor.turnUsage?.reactionUsed) {
      tellUser(s, `${actor.name} has already used the Reaction this round`);
      if (areLimitsEnforced(s.settings, role)) {
        finish(false);
        return;
      }
    }
    if (!accept || !actor) {
      finish(false);
      return;
    }
    if (spendsReaction) {
      get().updateActor(actor.id, (a) => ({ ...a, turnUsage: { ...getTurnUsage(a), reactionUsed: true } }));
    }
    let stopped = rxn.kind === 'shield_spell';

    if (rxn.ruleId) {
      stopped = runFeatureReaction(rxn, get().actors[actor.id], {
        update: (id, change) => get().updateActor(id, change),
        spendPool: (id, poolId, amount) => get().adjustActorResource(id, poolId, -amount),
        showRoll: (roll) => set({ latestRoll: roll, showDiceOverlay: true }),
        log: (tokenId, who, kind, title, body, roll) =>
          get().addLog({ id: newId('log-rule'), timestamp: Date.now(), actorName: who.name, actorTokenId: tokenId, kind, title, body, roll }),
        toast: (tokenId, text, color) => get().pushToast(tokenId, text, color),
        command: (command) => get().requestGmCommand(command),
        attackAgain: ({ tokenId, retry }, settled) =>
          makeAttack(tokenId, retry!.action, retry!.targetTokenId, 'normal', { settled, offhand: retry!.offhand }),
        strike: (tokenId, action, targetId) => get().rollTokenAttack(tokenId, action, 'normal', { asReaction: true, targetIds: [targetId] }),
        findPrompt: (id) => get().pendingPrompts.find((p) => p.id === id),
        changeTarget: (id, tokenId, change) => {
          set((st) => ({
            pendingPrompts: st.pendingPrompts.map((p) =>
              p.id === id ? { ...p, targets: p.targets.map((t) => (t.tokenId === tokenId ? change(t) : t)) } : p
            ),
          }));
          shareLivePrompt(get(), id);
        },
        endEffect: (id, name) => endEffectNamed(id, name),
        closeOffers: (isSame) => closeOffers((x) => Boolean(x.ruleId) && isSame(x)),
        creature: (tokenId) => actorOfToken(get(), tokenId),
        turnOf: () => turnOwner(get())?.id,
        reduceHeld: ({ castId, attackLogId }, amount) => {
          set((st) => ({
            pendingReactions: st.pendingReactions.map((x) =>
              x.castId === castId && x.heldCommands
                ? { ...x, heldCommands: x.heldCommands.map((c) => (c.op === 'damage' ? { ...c, ...lessDamage(c, amount) } : c)) }
                : x
            ),
          }));
          changeLog(attackLogId, (hit) => {
            const less = lessDamage({ amount: hit.damageTotal, parts: hit.parts }, amount);
            return { damageTotal: less.amount, parts: less.parts };
          }, `${amount} less damage`);
        },
        markMissed: ({ attackLogId }) => changeLog(attackLogId, () => ({ hit: false, applied: true, blockedByShield: true }), 'turned into a MISS'),
      });
    } else if (rxn.kind === 'relentless_endurance') {
      if (rxn.resourceId) get().adjustActorResource(actor.id, rxn.resourceId, -1);
      get().updateActor(actor.id, (a) => ({
        ...a,
        hp: 1,
        conditions: a.conditions.filter((c) => c.name !== 'Unconscious'),
        updatedAt: Date.now(),
      }));
      get().pushToast(rxn.tokenId, 'Relentless Endurance! 1 HP', 'green');
      get().addLog({
        id: `log-rel-${Date.now()}`,
        timestamp: Date.now(),
        actorName: actor.name,
        actorTokenId: rxn.tokenId,
        kind: 'heal',
        title: `${actor.name} uses Relentless Endurance!`,
        body: 'Defied death — stays at 1 HP and is no longer Unconscious',
      });
    } else if (rxn.kind === 'stones_endurance') {
      if (rxn.resourceId) get().adjustActorResource(actor.id, rxn.resourceId, -1);
      const eff = getEffectiveAbilities(actor);
      const conMod = abilityMod(eff.con);
      const expr = `1d12${conMod >= 0 ? `+${conMod}` : conMod}`;
      const roll = rollDiceExpression(expr, { label: "Stone's Endurance", actorName: actor.name, actorId: actor.id });
      const prevented = Math.max(0, Math.min(rxn.incomingDamage || roll.total, Math.max(1, roll.total)));
      get().updateActor(actor.id, (a) => {
        const nextHp = Math.min(a.maxHp, a.hp + prevented);
        return {
          ...a,
          hp: nextHp,
          conditions: nextHp > 0 ? a.conditions.filter((c) => c.name !== 'Unconscious') : a.conditions,
          updatedAt: Date.now(),
        };
      });
      set({ latestRoll: roll, showDiceOverlay: true });
      get().pushToast(rxn.tokenId, `Reduced damage by ${prevented}!`, 'green');
      get().addLog({
        id: `log-stn-${Date.now()}`,
        timestamp: Date.now(),
        actorName: actor.name,
        actorTokenId: rxn.tokenId,
        kind: 'heal',
        title: `${actor.name} uses Stone's Endurance!`,
        body: `Damage reduction roll ${expr} = ${roll.total} (restored ${prevented} HP)`,
        roll,
      });
    } else if (rxn.kind === 'halfling_lucky' && rxn.rollContext) {
      const roll = rollDiceExpression(rxn.rollContext.expr, {
        label: rxn.rollContext.label,
        actorName: actor.name,
        actorId: actor.id,
      });
      set({ latestRoll: roll, showDiceOverlay: true });
      get().pushToast(rxn.tokenId, `Lucky Reroll: ${roll.total}`, 'amber');
      get().addLog({
        id: `log-hl-${Date.now()}`,
        timestamp: Date.now(),
        actorName: actor.name,
        actorTokenId: rxn.tokenId,
        kind: 'dice',
        title: `${actor.name} uses Halfling Lucky (Reroll)!`,
        body: `Old result ${rxn.rollContext.originalRollTotal} → new result ${roll.total} (${rxn.rollContext.expr})`,
        roll,
      });
    } else if (rxn.kind === 'shield_spell') {
      // Spend free use or lowest slot >= 1
      get().updateActor(actor.id, (a) => {
        let spentFree = false;
        const nextSpells = a.spells.map((sp) => {
          if (!spentFree && sp.name.toLowerCase() === 'shield' && (sp.freeUsesCurrent ?? 0) > 0) {
            spentFree = true;
            return { ...sp, freeUsesCurrent: (sp.freeUsesCurrent || 1) - 1 };
          }
          return sp;
        });
        let spentSlot = spentFree;
        const nextSlots = a.spellSlots.map((p) => {
          if (!spentSlot && p.level >= 1 && p.current > 0) {
            spentSlot = true;
            return { ...p, current: p.current - 1 };
          }
          return p;
        });
        const shieldEff: ActiveEffect = {
          id: 'eff-shield-spell',
          name: 'Shield (+5 AC)',
          source: 'Shield Reaction',
          durationRounds: 1,
          enabled: true,
          modifiers: [{ target: 'ac', value: 5 }],
        };
        const nextActor = {
          ...a,
          spells: nextSpells,
          spellSlots: nextSlots,
          activeEffects: [
            ...a.activeEffects.filter((e) => e.id !== 'eff-shield-spell'),
            shieldEff,
          ],
          updatedAt: Date.now(),
        };
        return { ...nextActor, ac: recalculateActorAc(nextActor) };
      });
      if (rxn.attackLogId) {
        set((st) => ({
          logs: st.logs.map((l) =>
            l.id === rxn.attackLogId && l.attackSummary
              ? {
                  ...l,
                  body: `${l.body} • 🛡️ BLOCKED BY SHIELD (MISS!)`,
                  attackSummary: {
                    ...l.attackSummary,
                    hit: false,
                    applied: true,
                    blockedByShield: true,
                  },
                }
              : l
          ),
        }));
        shareLiveLog(get(), rxn.attackLogId);
      }
      get().pushToast(rxn.tokenId, '🛡️ Shield! +5 AC (MISS)', 'cyan');
      get().addLog({
        id: `log-sh-${Date.now()}`,
        timestamp: Date.now(),
        actorName: actor.name,
        actorTokenId: rxn.tokenId,
        kind: 'system',
        title: `${actor.name} casts Shield (+5 AC)!`,
        body: `+5 AC turns the attack (${rxn.attackTotal ?? '?'} vs AC ${(rxn.targetAc ?? actor.ac) + 5}) into a MISS!`,
      });
    } else if (rxn.kind === 'absorb_elements') {
      const dmgType = rxn.damageType || 'fire';
      get().updateActor(actor.id, (a) => {
        let spent = false;
        const nextSlots = a.spellSlots.map((p) => {
          if (!spent && p.level >= 1 && p.current > 0) {
            spent = true;
            return { ...p, current: p.current - 1 };
          }
          return p;
        });
        const refunded = Math.floor((rxn.incomingDamage || 0) / 2);
        const nextHp = Math.min(a.maxHp, a.hp + refunded);
        const absorbEff: ActiveEffect = {
          id: 'eff-absorb-elements',
          name: `Absorb Elements (+1d6 ${dmgType})`,
          source: 'Absorb Elements',
          durationRounds: 1,
          enabled: true,
          modifiers: [
            { target: 'damage_bonus', value: '+1d6' },
            { target: 'resist_add', value: dmgType },
          ],
        };
        return {
          ...a,
          hp: nextHp,
          conditions: nextHp > 0 ? a.conditions.filter((c) => c.name !== 'Unconscious') : a.conditions,
          spellSlots: nextSlots,
          activeEffects: [
            ...a.activeEffects.filter((e) => e.id !== 'eff-absorb-elements'),
            absorbEff,
          ],
          updatedAt: Date.now(),
        };
      });
      const refunded = Math.floor((rxn.incomingDamage || 0) / 2);
      get().pushToast(rxn.tokenId, `Absorb Elements (+${refunded} HP)`, 'cyan');
      get().addLog({
        id: `log-abs-${Date.now()}`,
        timestamp: Date.now(),
        actorName: actor.name,
        actorTokenId: rxn.tokenId,
        kind: 'heal',
        title: `${actor.name} uses Absorb Elements!`,
        body: `Resists ${dmgType} (restores +${refunded} HP) and adds +1d6 ${dmgType} to the next attack`,
      });
    } else if (rxn.kind === 'counterspell') {
      get().updateActor(actor.id, (a) => {
        let spent = false;
        const nextSlots = a.spellSlots.map((p) => {
          if (!spent && p.level >= 3 && p.current > 0) {
            spent = true;
            return { ...p, current: p.current - 1 };
          }
          return p;
        });
        return { ...a, spellSlots: nextSlots, updatedAt: Date.now() };
      });
      const spLv = rxn.spellLevel ?? 3;
      let success = spLv <= 3;
      let checkNote = 'Auto-Countered (Spell ≤ Lv 3)';
      if (!success) {
        const eff = getEffectiveAbilities(actor);
        const mod = abilityMod(eff[actor.spellcastingAbility || 'int']);
        const dc = 10 + spLv;
        const roll = rollDiceExpression(`1d20${mod >= 0 ? `+${mod}` : mod}`, {
          label: `Counterspell Check (DC ${dc})`,
          actorName: actor.name,
          actorId: actor.id,
          dc,
        });
        success = roll.total >= dc;
        checkNote = `Rolled ${roll.total} vs DC ${dc} → ${success ? 'SUCCESS!' : 'FAIL'}`;
        set({ latestRoll: roll, showDiceOverlay: true });
      }
      stopped = success;
      if (success) {
        if (rxn.spellPromptId) get().requestGmCommand({ op: 'cancel_prompt', promptId: rxn.spellPromptId });
        const casterActor = rxn.casterTokenId ? actorOfToken(s, rxn.casterTokenId) : undefined;
        if (casterActor?.concentratingOn && casterActor.concentratingOn.spellName === rxn.spellName) {
          get().requestGmCommand({ op: 'end_concentration', actorId: casterActor.id, spellName: rxn.spellName });
        }
        // Nobody else needs to answer for a spell that no longer happens.
        const others = get().pendingReactions.filter((x) => x.castId && x.castId === rxn.castId && !x.resolved);
        set((st) => ({
          pendingReactions: st.pendingReactions.map((x) => (others.includes(x) ? { ...x, resolved: true } : x)),
        }));
        if (s.liveObrMode) {
          others.forEach((x) => liveBroadcastEvent({ type: 'reaction_resolve', promptId: x.id, accept: false }));
        }
      }
      get().pushToast(rxn.tokenId, success ? '✨ Counterspelled!' : 'Counterspell Failed', success ? 'purple' : 'amber');
      get().addLog({
        id: `log-cs-${Date.now()}`,
        timestamp: Date.now(),
        actorName: actor.name,
        actorTokenId: rxn.tokenId,
        kind: 'spell',
        title: `${actor.name} casts Counterspell on ${rxn.spellName || 'Spell'}!`,
        body: `${checkNote}${success ? ' • The spell is cancelled and its Prompt/Concentration cleared!' : ''}`,
      });
    } else if (rxn.kind === 'legendary_resistance') {
      if (rxn.resourceId) get().adjustActorResource(actor.id, rxn.resourceId, -1);
      if (rxn.promptId && rxn.promptTargetTokenId) {
        set((st) => ({
          pendingPrompts: st.pendingPrompts.map((p) => {
            if (p.id !== rxn.promptId) return p;
            return {
              ...p,
              targets: p.targets.map((t) => {
                if (t.tokenId !== rxn.promptTargetTokenId) return t;
                const damageOnPass = p.rolledDamage
                  ? p.halfOnSuccess
                    ? Math.floor(p.rolledDamage / 2)
                    : 0
                  : 0;
                return {
                  ...t,
                  passed: true,
                  legendaryResistanceUsed: true,
                  damageToApply: damageOnPass,
                  conditionToApply: undefined,
                };
              }),
            };
          }),
        }));
        shareLivePrompt(get(), rxn.promptId);
      }
      get().pushToast(rxn.tokenId, '👑 Legendary Resistance! PASS', 'purple');
      get().addLog({
        id: `log-lr-${Date.now()}`,
        timestamp: Date.now(),
        actorName: actor.name,
        actorTokenId: rxn.tokenId,
        kind: 'system',
        title: `${actor.name} uses Legendary Resistance!`,
        body: 'Changed the Save from FAIL → PASS (Condition removed and damage reduced by the Save Pass rules)',
      });
    } else if (rxn.kind === 'opportunity_attack') {
      const attack = bestMeleeAttack(actor);
      get().pushToast(rxn.tokenId, '⚔️ Opportunity Attack!', 'amber');
      if (attack && rxn.targetTokenId) {
        get().rollTokenAttack(rxn.tokenId, attack, 'normal', { asReaction: true, opportunity: true, targetIds: [rxn.targetTokenId] });
      }
    }
    finish(stopped);
  },

  grantSpellToActor: (actorId, spell) => {
    if (currentRoleAndPlayer(get()).role !== 'GM') return;
    get().updateActor(actorId, (a) => grantSpellAsDm(a, spell, { alwaysPrepared: true, freeUsesMax: spell.level > 0 ? 1 : undefined }));
    get().addLog({ id: `log-gsp-${Date.now()}`, timestamp: Date.now(), actorName: 'GM Grant', kind: 'system', title: `DM granted the spell ${spell.name} (any class)`, body: `Granted to ${get().actors[actorId]?.name || actorId} and prepared right away` });
  },

  grantFeatToActor: (actorId, feat) => {
    if (currentRoleAndPlayer(get()).role !== 'GM') return;
    get().updateActor(actorId, (a) => applyFeatToActor(a, feat, { grantedByDm: true }));
    get().addLog({ id: `log-gft-${Date.now()}`, timestamp: Date.now(), actorName: 'GM Grant', kind: 'system', title: `DM granted the Feat ${feat.name} (Prerequisite skipped)`, body: `Granted to ${get().actors[actorId]?.name || actorId} with its bonuses applied` });
  },

  grantItemToActor: (actorId, item) => {
    const isGm = currentRoleAndPlayer(get()).role === 'GM';
    get().updateActor(actorId, (a) => ({ ...a, inventory: [...a.inventory, item5eToInventory(item, 1, { grantedByDm: isGm })], updatedAt: Date.now() }));
  },

  pushToast: (tokenId, text, color) => {
    const toast: FloatingToast = { id: `toast-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`, tokenId, text, color, createdAt: Date.now() };
    set((s) => ({ toasts: [...s.toasts.slice(-6), toast] }));
    setTimeout(() => set((s) => ({ toasts: s.toasts.filter((t) => t.id !== toast.id) })), 1850);
  },

  addLog: (entry) => {
    set((s) => ({ logs: [entry, ...s.logs].slice(0, 80) }));
    shareLog(get(), 'log', entry);
  },

  clearLogs: () => {
    if (currentRoleAndPlayer(get()).role === 'GM') set({ logs: [] });
  },
  };
});
