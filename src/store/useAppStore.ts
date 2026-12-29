import { create } from 'zustand';
import type {
  AbilityKey,
  ActiveAoeTemplate,
  ActiveEffect,
  ActorSheet,
  CombatLogEntry,
  CombatState,
  CombatToggleOption,
  FloatingToast,
  JournalEntry,
  MapAuraOrZone,
  OptionalFeature5e,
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
  DamageType,
  Monster5e,
  MonsterAction,
  ActorSpellEntry,
  Spell5e,
  Feat5e,
  Item5e,
} from '../types/dnd';
import {
  DEFAULT_ROOM_SETTINGS,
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
  getSpellSaveDc,
  resetActorResources,
  tickActiveEffectsRound,
} from '../rules/actorMath';
import { item5eToInventory, recalculateActorAc, toggleWeaponMastered } from '../rules/inventoryEngine';
import { spellToActorEntry, grantSpellAsDm, getSpellSlotsForClassLevels } from '../rules/spellClassRules';
import { applyFeatToActor } from '../rules/featPrereqRules';
import { applyOptionalFeatureToActor, removeOptionalFeatureFromActor } from '../rules/optionalFeatureRules';
import { applyLevelUpToActor, type LevelUpInput } from '../rules/levelUpEngine';
import { playAlertChime, playTurnChime } from '../rules/turnChime';
import {
  DEFAULT_PX_PER_5FT,
  distanceFtBetweenTokens,
  evaluateAurasForTurn,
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
  livePersistActor,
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
import { mergeSessionSnapshot, resolveLiveOwnerId } from '../obr/liveSync';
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
  const { aldric, lyra, vex } = makeBaseParty();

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

function autoRollNpcTargetsInPrompt(
  prompt: PendingCheckPrompt,
  tokens: SceneTokenItem[],
  actors: Record<string, ActorSheet>,
  mapAuras: MapAuraOrZone[],
  sceneGridDpi: number,
  enabled: boolean
): { prompt: PendingCheckPrompt; reactions: ReactionPrompt[] } {
  if (!enabled) return { prompt, reactions: [] };
  let curPrompt = prompt;
  const reactions: ReactionPrompt[] = [];

  for (const t of prompt.targets) {
    if (t.rolled) continue;
    const tok = tokens.find((tk) => tk.id === t.tokenId);
    const actor = tok ? actors[tok.metadata.actorId as string] : undefined;
    if (!actor || actor.kind !== 'npc') continue;

    const auraBonus =
      curPrompt.checkType === 'save'
        ? getAuraSaveBonusForToken(t.tokenId, tokens, actors, mapAuras, sceneGridDpi)
        : { bonus: 0, sources: [] };
    curPrompt = rollTargetInPrompt(curPrompt, t.tokenId, actor, undefined, {
      extraSaveBonus: auraBonus.bonus,
      auraSources: auraBonus.sources,
    });
    const tRes = curPrompt.targets.find((rt) => rt.tokenId === t.tokenId);
    const lrPool = (actor.resources || []).find(
      (r) => r.id.toLowerCase().includes('legendary_resistance') && r.current > 0
    );
    if (curPrompt.checkType === 'save' && tRes && !tRes.passed && lrPool) {
      reactions.push({
        id: `rxn-lr-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        kind: 'legendary_resistance',
        tokenId: t.tokenId,
        actorId: actor.id,
        actorName: actor.name,
        title: `Legendary Resistance (${actor.name})`,
        description: `${actor.name} failed the ${curPrompt.sourceName} Save (${tRes.total} vs DC ${tRes.dc}) — use LR (${lrPool.current}/${lrPool.max}) to turn it into a PASS?`,
        resourceId: lrPool.id,
        promptId: curPrompt.id,
        promptTargetTokenId: t.tokenId,
        createdAt: Date.now(),
      });
    }
  }
  return { prompt: curPrompt, reactions };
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

interface AppState {
  initialized: boolean;
  liveObrMode: boolean;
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
  useActorResourceAction: (tokenId: string, action: MonsterAction) => void;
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
  vaultEntries: CharacterVaultEntry[];
  journals: JournalEntry[];
  entitiesVersion: number;

  bootstrap: () => Promise<void>;
  attachLiveState: (patch: Partial<Pick<AppState, 'liveObrMode' | 'obrRole' | 'obrPlayerId' | 'partyPlayers' | 'sceneGridDpi' | 'sceneReady' | 'perspective' | 'settings' | 'tokens' | 'actors' | 'combat' | 'mapAuras'>>) => void;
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
  getMyTargets: () => string[];
  updateActor: (actorId: string, updater: (a: ActorSheet) => ActorSheet) => void;
  assignActorOwner: (actorId: string, ownerPlayerId: string) => void;
  setActorCover: (actorId: string, cover: 'none' | 'half' | 'three_quarters') => void;
  updateTokenArtwork: (tokenId: string, url: string | undefined) => Promise<void>;
  levelUpActor: (actorId: string, input: LevelUpInput) => { ok: boolean; summary?: string };
  adjustTokenHp: (tokenId: string, delta: number, dmgType?: DamageType, options?: { isAttackDamage?: boolean; skipUndoLog?: boolean }) => void;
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
  rollTokenAttack: (attackerTokenId: string, action: MonsterAction, mode?: 'normal' | 'adv' | 'dis') => void;
  applyAttackDamageFromLog: (logId: string, factor?: 1 | 0.5 | 2) => void;
  castTokenSpell: (casterTokenId: string, spell: ActorSpellEntry, slotLevel?: number, options?: { originOverride?: { x: number; y: number } }) => void;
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

function currentRoleAndPlayer(s: AppState): { role: 'GM' | 'PLAYER'; playerId: string } {
  if (s.liveObrMode) return { role: s.obrRole, playerId: s.obrPlayerId };
  return { role: s.perspective === 'GM' ? 'GM' : 'PLAYER', playerId: s.perspective };
}

/** Sends this window's version of a prompt or log to every other window after changing it. */
function shareLivePrompt(s: AppState, promptId: string): void {
  const prompt = s.pendingPrompts.find((p) => p.id === promptId);
  if (s.liveObrMode && prompt) liveBroadcastEvent({ type: 'prompt_update', prompt });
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

function shareLiveLog(s: AppState, logId: string): void {
  const entry = s.logs.find((l) => l.id === logId);
  if (s.liveObrMode && entry) liveBroadcastEvent({ type: 'log_update', entry });
}

export const useAppStore = create<AppState>((set, get) => ({
  initialized: false,
  liveObrMode: false,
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
      set((s) => ({ logs: [ev.entry, ...s.logs.filter((l) => l.id !== ev.entry.id)].slice(0, 80) }));
    } else if (ev.type === 'log_update') {
      set((s) => ({ logs: s.logs.map((l) => (l.id === ev.entry.id ? ev.entry : l)) }));
    } else if (ev.type === 'roll') {
      set({ latestRoll: ev.roll, showDiceOverlay: true });
    } else if (ev.type === 'prompt_add') {
      set((s) => ({ pendingPrompts: [ev.prompt, ...s.pendingPrompts.filter((p) => p.id !== ev.prompt.id)] }));
    } else if (ev.type === 'prompt_update') {
      set((s) => ({ pendingPrompts: s.pendingPrompts.map((p) => (p.id === ev.prompt.id ? ev.prompt : p)) }));
    } else if (ev.type === 'prompt_dismiss') {
      set((s) => ({ pendingPrompts: s.pendingPrompts.filter((p) => p.id !== ev.promptId) }));
    } else if (ev.type === 'reaction_add') {
      set((s) => ({
        pendingReactions: [
          ev.reaction,
          ...s.pendingReactions.filter((r) => r.id !== ev.reaction.id),
        ],
      }));
    } else if (ev.type === 'reaction_resolve') {
      set((s) => ({
        pendingReactions: s.pendingReactions.map((r) =>
          r.id === ev.promptId ? { ...r, resolved: true } : r
        ),
      }));
    } else if (ev.type === 'target_sync') {
      set((s) => ({
        combat: {
          ...s.combat,
          targetsByPlayer: { ...s.combat.targetsByPlayer, [ev.playerId]: ev.targetIds },
        },
      }));
    } else if (ev.type === 'placement_start') {
      set({ pendingMapPlacement: ev.request });
    } else if (ev.type === 'state_snapshot') {
      set((s) => {
        const merged = mergeSessionSnapshot(
          {
            prompts: s.pendingPrompts,
            reactions: s.pendingReactions,
            logs: s.logs,
            targetsByPlayer: s.combat.targetsByPlayer,
          },
          ev.state
        );
        return {
          pendingPrompts: merged.prompts,
          pendingReactions: merged.reactions,
          logs: merged.logs,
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
  setPolymorphTokenId: (polymorphTokenId) => set({ polymorphTokenId }),
  dismissDiceOverlay: () => set({ showDiceOverlay: false }),

  moveToken: (tokenId, pos) => {
    const { settings, tokens, actors, combat, pendingReactions, sceneGridDpi, liveObrMode } = get();
    const { role, playerId } = currentRoleAndPlayer(get());
    const tok = tokens.find((t) => t.id === tokenId);
    if (!tok) return;
    if (!canUserAct(settings, role)) return;
    if (role === 'PLAYER' && tok.locked) return;
    const actor = actors[tok.metadata?.actorId as string];
    if (role === 'PLAYER' && actor && !canEditActor(actor, role, playerId, settings.paused)) return;

    const newOaPrompts: ReactionPrompt[] = [];
    if (combat.active && actor) {
      const movedTok = { ...tok, position: pos };
      for (const other of tokens) {
        if (other.id === tok.id) continue;
        const otherActor = actors[other.metadata?.actorId as string];
        if (!otherActor || otherActor.hp <= 0 || otherActor.kind === actor.kind) continue;
        const prevDist = distanceFtBetweenTokens(tok, other, sceneGridDpi);
        const nextDist = distanceFtBetweenTokens(movedTok, other, sceneGridDpi);
        if (prevDist <= 7.5 && nextDist > 7.5) {
          const alreadyPending = pendingReactions.some(
            (r) =>
              !r.resolved &&
              r.kind === 'opportunity_attack' &&
              r.tokenId === other.id &&
              r.description.includes(actor.name)
          );
          if (!alreadyPending) {
            newOaPrompts.push({
              id: `rxn-oa-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
              kind: 'opportunity_attack',
              tokenId: other.id,
              actorId: otherActor.id,
              actorName: otherActor.name,
              title: `Opportunity Attack (${otherActor.name})`,
              description: `${actor.name} moved out of melee reach (${Math.round(prevDist)} ft → ${Math.round(nextDist)} ft) — use your Reaction for an OA?`,
              createdAt: Date.now(),
            });
          }
        }
      }
    }

    set((s) => ({
      tokens: s.tokens.map((t) => (t.id === tokenId ? { ...t, position: pos } : t)),
      pendingReactions:
        newOaPrompts.length > 0 ? [...newOaPrompts, ...s.pendingReactions] : s.pendingReactions,
      obrStats: { ...s.obrStats, batchWriteCount: s.obrStats.batchWriteCount + 1 },
    }));
    if (liveObrMode && newOaPrompts.length > 0) {
      newOaPrompts.forEach((reaction) => liveBroadcastEvent({ type: 'reaction_add', reaction }));
    }
  },

  toggleTokenTarget: (tokenId) => {
    const s = get();
    const { playerId } = currentRoleAndPlayer(s);
    const cur = s.combat.targetsByPlayer[playerId] || [];
    const next = cur.includes(tokenId) ? cur.filter((id) => id !== tokenId) : [...cur, tokenId];
    const nextCombat = {
      ...s.combat,
      targetsByPlayer: { ...s.combat.targetsByPlayer, [playerId]: next },
    };
    set({
      combat: nextCombat,
      obrStats: computeStats(s.settings, nextCombat, s.tokens, s.actors, s.perspective, s.obrStats.batchWriteCount, s.settings.lockedBeforePause, true),
    });
    if (s.liveObrMode) {
      liveBroadcastEvent({ type: 'target_sync', playerId, targetIds: next });
    }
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
    const updated = updater(existing);
    const nextActors = { ...s.actors, [actorId]: updated };
    set({
      actors: nextActors,
      obrStats: computeStats(s.settings, s.combat, s.tokens, nextActors, s.perspective, s.obrStats.batchWriteCount, s.settings.lockedBeforePause, true),
    });
    if (s.liveObrMode) {
      const tok = s.tokens.find((t) => t.metadata.actorId === actorId);
      if (tok) livePersistActor(tok.id, updated);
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
    const tok = s.tokens.find((t) => t.id === tokenId);
    const actorId = tok?.metadata?.actorId as string | undefined;
    if (!actorId || !s.actors[actorId]) return;
    const actor = s.actors[actorId];
    if (!canEditActor(actor, role, playerId, s.settings.paused)) return;

    const prevSnapshot = options?.skipUndoLog
      ? undefined
      : {
          actorId,
          tokenId,
          prevHp: actor.hp,
          prevTempHp: actor.tempHp,
          prevConditions: actor.conditions.map((c) => ({ ...c })),
          prevConcentratingOn: actor.concentratingOn ? { ...actor.concentratingOn } : undefined,
        };

    if (delta < 0) {
      const prevConcSpell = actor.concentratingOn?.spellName?.toLowerCase();
      const { actor: updated, calc, concentrationPrompt, reactionPrompts } = applyDamageToActor(
        actor,
        Math.abs(delta),
        dmgType,
        { tokenId, isAttackDamage: options?.isAttackDamage }
      );
      const nextActors = { ...s.actors, [actorId]: updated };
      const nextMapAuras =
        calc.droppedToZero && prevConcSpell
          ? s.mapAuras.filter(
              (a) =>
                !(
                  a.ownerActorId === actorId &&
                  a.linkedConcentration?.toLowerCase() === prevConcSpell
                )
            )
          : s.mapAuras;
      set({
        actors: nextActors,
        mapAuras: nextMapAuras,
        pendingPrompts: concentrationPrompt
          ? [{ ...concentrationPrompt, targets: [{ ...concentrationPrompt.targets[0], tokenId }] }, ...s.pendingPrompts]
          : s.pendingPrompts,
        pendingReactions:
          reactionPrompts.length > 0 ? [...reactionPrompts, ...s.pendingReactions] : s.pendingReactions,
        obrStats: computeStats(s.settings, s.combat, s.tokens, nextActors, s.perspective, s.obrStats.batchWriteCount, s.settings.lockedBeforePause, true),
      });
      if (s.liveObrMode) {
        livePersistActor(tokenId, updated);
        if (nextMapAuras.length !== s.mapAuras.length) {
          livePersistSceneCombat({ combat: s.combat, mapAuras: nextMapAuras, lockedBeforePause: s.settings.lockedBeforePause });
        }
        if (concentrationPrompt) {
          liveBroadcastEvent({ type: 'prompt_add', prompt: { ...concentrationPrompt, targets: [{ ...concentrationPrompt.targets[0], tokenId }] } });
        }
        reactionPrompts.forEach((reaction) => liveBroadcastEvent({ type: 'reaction_add', reaction }));
      }
      if (reactionPrompts.length > 0) {
        const owners = Array.from(
          new Set(
            reactionPrompts
              .map((r) => s.actors[r.actorId]?.ownerPlayerId)
              .filter((id): id is string => Boolean(id))
          )
        );
        get().pushAlertBanner(`⚡ Reaction: ${reactionPrompts[0].title}`, 'reaction', owners);
      }
      get().pushToast(tokenId, `-${calc.final} ${dmgType}${calc.reason ? ` (${calc.reason})` : ''}`, 'red');
      get().addLog({
        id: `log-dmg-${Date.now()}-${Math.random().toString(36).slice(2, 5)}`,
        timestamp: Date.now(),
        actorName: actor.name,
        actorTokenId: tokenId,
        kind: 'damage',
        title: `${actor.name} loses ${calc.final} HP`,
        body: `HP ${actor.hp} → ${updated.hp}/${updated.maxHp}${calc.tempHpAbsorbed ? ` (Temp HP absorbed ${calc.tempHpAbsorbed})` : ''}${calc.droppedToZero ? ' • Unconscious!' : ''}${concentrationPrompt ? ` • ⚠️ Check Concentration DC ${calc.concentrationDc}!` : ''}`,
        undoSnapshot: prevSnapshot,
      });
    } else if (delta > 0) {
      const updated = applyHealToActor(actor, delta);
      const nextActors = { ...s.actors, [actorId]: updated };
      set({
        actors: nextActors,
        obrStats: computeStats(s.settings, s.combat, s.tokens, nextActors, s.perspective, s.obrStats.batchWriteCount, s.settings.lockedBeforePause, true),
      });
      if (s.liveObrMode) livePersistActor(tokenId, updated);
      get().pushToast(tokenId, `+${delta} HP`, 'green');
      if (!options?.skipUndoLog) {
        get().addLog({
          id: `log-heal-${Date.now()}-${Math.random().toString(36).slice(2, 5)}`,
          timestamp: Date.now(),
          actorName: actor.name,
          actorTokenId: tokenId,
          kind: 'heal',
          title: `${actor.name} regains +${delta} HP`,
          body: `HP ${actor.hp} → ${updated.hp}/${updated.maxHp}`,
          undoSnapshot: prevSnapshot,
        });
      }
    }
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

    const restored: ActorSheet = {
      ...actor,
      hp: snap.prevHp,
      tempHp: snap.prevTempHp,
      conditions: snap.prevConditions.map((c) => ({ ...c })),
      concentratingOn: snap.prevConcentratingOn ? { ...snap.prevConcentratingOn } : undefined,
      updatedAt: Date.now(),
    };
    const nextActors = { ...s.actors, [snap.actorId]: restored };
    set({
      actors: nextActors,
      logs: s.logs.map((l) =>
        l.id === logId && l.undoSnapshot
          ? {
              ...l,
              body: `${l.body} • ↩ UNDONE`,
              undoSnapshot: { ...l.undoSnapshot, undone: true },
            }
          : l
      ),
      obrStats: computeStats(s.settings, s.combat, s.tokens, nextActors, s.perspective, s.obrStats.batchWriteCount, s.settings.lockedBeforePause, true),
    });
    if (s.liveObrMode) livePersistActor(snap.tokenId, restored);
    shareLiveLog(get(), logId);
    get().pushToast(snap.tokenId, `↩ Restored to ${snap.prevHp} HP`, 'cyan');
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
        position: { x: 640 + (i % 4) * 72, y: 120 + Math.floor(i / 4) * 78 },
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
      position: { x: 470, y: 145 },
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
        position: { x: ownerTok.position.x + 62, y: ownerTok.position.y + 12 },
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
    const s = get();
    const { role } = currentRoleAndPlayer(s);
    if (role !== 'GM') return;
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
  },

  restoreTokenForm: (tokenId) => {
    const s = get();
    const tok = s.tokens.find((t) => t.id === tokenId);
    const actorId = tok?.metadata?.actorId as string | undefined;
    if (!actorId || !s.actors[actorId]) return;
    const prevOriginalImg = s.actors[actorId].polymorph?.originalImage?.url;
    const restored = restoreTransformation(s.actors[actorId]);
    const fallbackUrl = getHostedTokenUrl(restored.kind === 'pc' ? 'pc' : restored.type, restored.kind === 'pc');
    set({
      actors: { ...s.actors, [actorId]: restored },
      tokens: s.tokens.map((t) =>
        t.id === tokenId
          ? {
              ...t,
              scale: { x: 1, y: 1 },
              imageUrl: s.liveObrMode
                ? prevOriginalImg || restored.tokenUrl || fallbackUrl
                : prevOriginalImg || generateSvgTokenDataUrl({ name: restored.name, type: restored.kind === 'pc' ? 'pc' : restored.type, isPc: restored.kind === 'pc' }),
            }
          : t
      ),
    });
    if (s.liveObrMode) {
      livePersistActor(tokenId, restored);
      liveUpdateTokenImage(tokenId, prevOriginalImg || restored.tokenUrl, fallbackUrl, 1);
    }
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

  rollTokenAttack: (attackerTokenId, action, mode = 'normal') => {
    const s = get();
    const { role, playerId } = currentRoleAndPlayer(s);
    if (!canUserAct(s.settings, role)) return;
    const atkTok = s.tokens.find((t) => t.id === attackerTokenId);
    const attacker = atkTok ? s.actors[atkTok.metadata.actorId as string] : undefined;
    if (!attacker || !canEditActor(attacker, role, playerId, s.settings.paused)) return;

    if (action.multiattackRefs && action.multiattackRefs.length > 0) {
      action.multiattackRefs.forEach((refName) => {
        const sub = attacker.actions.find((a) => a.name.toLowerCase() === refName.toLowerCase());
        if (sub) get().rollTokenAttack(attackerTokenId, sub, mode);
      });
      return;
    }

    if (action.saveAbility && !action.attackBonus) {
      const targetIds = get().getMyTargets();
      const targets = (targetIds.length ? targetIds : s.tokens.filter((t) => t.id !== attackerTokenId).map((t) => t.id))
        .map((id) => {
          const t = s.tokens.find((tk) => tk.id === id);
          const a = t ? s.actors[t.metadata.actorId as string] : undefined;
          return t && a ? { tokenId: t.id, actor: a } : null;
        })
        .filter(Boolean) as { tokenId: string; actor: ActorSheet }[];

      if (action.aoe) get().placeAoeTemplate(action.aoe.shape, action.aoe.sizeFt, action.name, atkTok?.position);
      const spellLike: ActorSpellEntry = {
        spellId: action.id, name: action.name, level: 0, school: 'Evocation', castingTime: '1 Action', range: 'Self',
        concentration: false, ritual: false, prepared: true, saveAbility: action.saveAbility, halfOnSave: action.halfOnSave,
        damageDice: action.damageDice, damageType: action.damageType, aoe: action.aoe,
        conditionOnFail: action.autoTriggers?.[0]?.conditionOnFail, description: action.description,
      };
      const res = resolveSpellCast(attacker, spellLike, targets, { casterTokenId: attackerTokenId });
      if (res.pendingPrompt && action.saveDc) {
        res.pendingPrompt.dc = action.saveDc;
        res.pendingPrompt.title = `${action.name} (DC ${action.saveDc} ${action.saveAbility.toUpperCase()} Save)`;
        res.pendingPrompt.targets = res.pendingPrompt.targets.map((pt) => ({ ...pt, dc: action.saveDc! }));
        if (res.logs[0]) {
          res.logs[0] = {
            ...res.logs[0],
            body: res.logs[0].body.replace(/DC\s+\d+/, `DC ${action.saveDc}`),
          };
        }
      }
      let finalPrompt = res.pendingPrompt;
      let autoNpcReactions: ReactionPrompt[] = [];
      if (finalPrompt) {
        const autoRes = autoRollNpcTargetsInPrompt(
          finalPrompt,
          s.tokens,
          s.actors,
          s.mapAuras,
          s.sceneGridDpi,
          s.settings.autoRollNpcSaves !== false
        );
        finalPrompt = autoRes.prompt;
        autoNpcReactions = autoRes.reactions;
      }
      set((st) => ({
        logs: [...res.logs, ...st.logs].slice(0, 80),
        pendingPrompts: finalPrompt ? [finalPrompt, ...st.pendingPrompts] : st.pendingPrompts,
        pendingReactions: autoNpcReactions.length ? [...autoNpcReactions, ...st.pendingReactions] : st.pendingReactions,
      }));
      if (finalPrompt) {
        if (s.liveObrMode) {
          liveBroadcastEvent({ type: 'prompt_add', prompt: finalPrompt });
          autoNpcReactions.forEach((reaction) => liveBroadcastEvent({ type: 'reaction_add', reaction }));
        }
        const owners = getPromptOwnerIds([finalPrompt], s.tokens, s.actors);
        if (owners.length > 0 || autoNpcReactions.length > 0) {
          get().pushAlertBanner(`🎲 Roll request: ${formatPromptTitleForRole(finalPrompt, owners.length > 0 ? 'PLAYER' : 'GM')}`, autoNpcReactions.length > 0 ? 'reaction' : 'prompt', owners);
        }
      }
      return;
    }

    const myTargets = get().getMyTargets();
    const fallbackTarget = s.tokens.find((t) => t.id !== attackerTokenId && t.metadata.kind !== atkTok?.metadata.kind);
    const targetIds = myTargets.length > 0 ? myTargets : fallbackTarget ? [fallbackTarget.id] : [];

    for (const targetId of targetIds) {
      const targetTok = s.tokens.find((t) => t.id === targetId);
      const target = targetTok ? s.actors[targetTok.metadata.actorId as string] : undefined;
      if (!target) continue;
      const { log, autoPrompts, reactionPrompts, consumedResourceIds, resetToggleIds, masteryEffects } = resolveAttackAction(
        attacker,
        target,
        targetId,
        action,
        { attackerTokenId, mode }
      );
      const shouldConsumeVex = Boolean(masteryEffects?.consumeVexOnAttacker);
      const shouldConsumeSap = Boolean(masteryEffects?.consumeSapOnAttacker);
      const addVex = Boolean(masteryEffects?.vexOnAttacker);
      if (consumedResourceIds.length > 0 || resetToggleIds.length > 0 || shouldConsumeVex || shouldConsumeSap || addVex) {
        get().updateActor(attacker.id, (a) => {
          let nextEffs = a.activeEffects.filter((e) => {
            const lower = e.name.toLowerCase();
            if (shouldConsumeVex && lower.includes('vexed')) return false;
            if (shouldConsumeSap && lower.includes('sapped')) return false;
            return true;
          });
          if (addVex) {
            nextEffs = [
              ...nextEffs.filter((e) => !e.name.toLowerCase().includes('vexed')),
              {
                id: `eff-vex-${Date.now()}`,
                name: 'Vexed (Adv next)',
                source: `${action.name} [Vex]`,
                durationRounds: 1,
                enabled: true,
                modifiers: [{ target: 'advantage_on', value: 'attack_next' }],
              },
            ];
          }
          return {
            ...a,
            activeEffects: nextEffs,
            resources: (a.resources || []).map((r) =>
              consumedResourceIds.includes(r.id) ? { ...r, current: Math.max(0, r.current - 1) } : r
            ),
            combatToggles: (a.combatToggles || []).map((t) =>
              resetToggleIds.includes(t.id) ? { ...t, enabled: false } : t
            ),
          };
        });
      }
      if (masteryEffects?.sapOnTarget || masteryEffects?.slowOnTarget) {
        get().updateActor(target.id, (a) => {
          let nextEffs = [...a.activeEffects];
          if (masteryEffects.sapOnTarget) {
            nextEffs = [
              ...nextEffs.filter((e) => !e.name.toLowerCase().includes('sapped')),
              {
                id: `eff-sap-${Date.now()}`,
                name: 'Sapped (Disadv next)',
                source: `${action.name} [Sap]`,
                durationRounds: 1,
                enabled: true,
                modifiers: [{ target: 'disadvantage_on', value: 'attack_next' }],
              },
            ];
          }
          if (masteryEffects.slowOnTarget) {
            nextEffs = [
              ...nextEffs.filter((e) => !e.name.toLowerCase().includes('slowed')),
              {
                id: `eff-slow-${Date.now()}`,
                name: 'Slowed (-10 ft)',
                source: `${action.name} [Slow]`,
                durationRounds: 1,
                enabled: true,
                modifiers: [{ target: 'speed', value: -10 }],
              },
            ];
          }
          return { ...a, activeEffects: nextEffs };
        });
      }
      if (masteryEffects?.pushTargetFt && atkTok && targetTok) {
        const pushedPos = pushTokenPositionAway(
          atkTok.position,
          targetTok.position,
          masteryEffects.pushTargetFt,
          s.sceneGridDpi
        );
        set((st) => ({
          tokens: st.tokens.map((t) => (t.id === targetId ? { ...t, position: pushedPos } : t)),
        }));
        get().pushToast(targetId, `💨 Push ${masteryEffects.pushTargetFt} ft!`, 'cyan');
      }
      const processedPrompts: PendingCheckPrompt[] = [];
      const autoNpcReactions: ReactionPrompt[] = [];
      for (const ap of autoPrompts) {
        const autoRes = autoRollNpcTargetsInPrompt(
          ap,
          s.tokens,
          s.actors,
          s.mapAuras,
          s.sceneGridDpi,
          s.settings.autoRollNpcSaves !== false
        );
        processedPrompts.push(autoRes.prompt);
        autoNpcReactions.push(...autoRes.reactions);
      }
      const allNewReactions = [...autoNpcReactions, ...reactionPrompts];
      set((st) => ({
        latestRoll: log.roll || st.latestRoll,
        showDiceOverlay: Boolean(log.roll),
        logs: [log, ...st.logs].slice(0, 80),
        pendingPrompts: processedPrompts.length ? [...processedPrompts, ...st.pendingPrompts] : st.pendingPrompts,
        pendingReactions: allNewReactions.length ? [...allNewReactions, ...st.pendingReactions] : st.pendingReactions,
      }));
      if (s.liveObrMode) {
        liveBroadcastEvent({ type: 'log', entry: log });
        if (log.roll) liveBroadcastEvent({ type: 'roll', roll: log.roll });
        processedPrompts.forEach((p) => liveBroadcastEvent({ type: 'prompt_add', prompt: p }));
        allNewReactions.forEach((reaction) => liveBroadcastEvent({ type: 'reaction_add', reaction }));
      }
      if (allNewReactions.length > 0) {
        const rxnOwners = Array.from(
          new Set(
            allNewReactions
              .map((r) => s.actors[r.actorId]?.ownerPlayerId)
              .filter((id): id is string => Boolean(id))
          )
        );
        get().pushAlertBanner(`⚡ Reaction: ${allNewReactions[0].title}`, 'reaction', rxnOwners);
      } else if (processedPrompts.length > 0) {
        const pOwners = getPromptOwnerIds(processedPrompts, s.tokens, s.actors);
        if (pOwners.length > 0) {
          get().pushAlertBanner(`🎲 Roll request: ${formatPromptTitleForRole(processedPrompts[0], 'PLAYER')}`, 'prompt', pOwners);
        }
      }
      get().pushToast(
        targetId,
        log.attackSummary?.isCrit
          ? 'CRIT!'
          : log.attackSummary?.hit
            ? `HIT (${log.attackSummary.damageTotal})`
            : log.attackSummary?.grazeApplied
              ? `GRAZE (${log.attackSummary.damageTotal})`
              : 'MISS',
        log.attackSummary?.hit || log.attackSummary?.grazeApplied ? 'amber' : 'cyan'
      );
    }
  },

  applyAttackDamageFromLog: (logId, factor = 1) => {
    const log = get().logs.find((l) => l.id === logId);
    if (!log?.attackSummary || log.attackSummary.applied || log.attackSummary.blockedByShield) return;
    const dmg = Math.floor(log.attackSummary.damageTotal * factor);
    get().adjustTokenHp(log.attackSummary.targetTokenId, -dmg, log.attackSummary.damageType, {
      isAttackDamage: true,
    });
    set((s) => ({
      logs: s.logs.map((l) =>
        l.id === logId && l.attackSummary ? { ...l, attackSummary: { ...l.attackSummary, applied: true } } : l
      ),
    }));
    shareLiveLog(get(), logId);
  },

  castTokenSpell: (casterTokenId, spell, slotLevel, options) => {
    const s = get();
    const { role, playerId } = currentRoleAndPlayer(s);
    if (!canUserAct(s.settings, role)) return;
    const cTok = s.tokens.find((t) => t.id === casterTokenId);
    const caster = cTok ? s.actors[cTok.metadata.actorId as string] : undefined;
    if (!caster || !canEditActor(caster, role, playerId, s.settings.paused)) return;

    const useLevel = slotLevel ?? spell.level;
    if (useLevel > 0) {
      if (spell.freeUsesCurrent && spell.freeUsesCurrent > 0) {
        get().updateActor(caster.id, (a) => ({
          ...a,
          spells: a.spells.map((sp) => (sp.spellId === spell.spellId ? { ...sp, freeUsesCurrent: (sp.freeUsesCurrent || 1) - 1 } : sp)),
        }));
      } else {
        get().updateActor(caster.id, (a) => {
          let spent = false;
          return {
            ...a,
            spellSlots: a.spellSlots.map((p) => {
              if (!spent && p.level === useLevel && p.current > 0) {
                spent = true;
                return { ...p, current: p.current - 1 };
              }
              return p;
            }),
          };
        });
      }
    }
    if (spell.concentration) {
      const prevSpell = caster.concentratingOn?.spellName;
      if (prevSpell && prevSpell.toLowerCase() !== spell.name.toLowerCase()) {
        get().clearActorConcentration(caster.id);
      }
      get().updateActor(caster.id, (a) => ({ ...a, concentratingOn: { spellName: spell.name } }));
    }

    let targetIds = get().getMyTargets();
    const overrideOrigin = options?.originOverride;
    if (overrideOrigin && spell.aoe) {
      targetIds = get().placeAoeTemplate(spell.aoe.shape, spell.aoe.sizeFt, spell.name, overrideOrigin);
    } else if (targetIds.length === 0) {
      targetIds =
        spell.healDice || spell.grantsEffect
          ? [casterTokenId]
          : s.tokens.filter((t) => t.metadata.kind === 'npc').map((t) => t.id).slice(0, 2);
    }
    if (!overrideOrigin && spell.aoe && targetIds.length > 0) {
      const firstTok = s.tokens.find((t) => t.id === targetIds[0]);
      get().placeAoeTemplate(spell.aoe.shape, spell.aoe.sizeFt, spell.name, firstTok?.position);
    }

    // Spawn Map-Aware Aura or Zone if spell grants one (e.g. Spirit Guardians, Moonbeam, Wall of Fire)
    if (spell.grantsAuraOrZone && cTok) {
      const dc = getSpellSaveDc(caster);
      const firstTargetTok = s.tokens.find((t) => t.id === targetIds[0]);
      const origin =
        spell.grantsAuraOrZone.kind === 'zone'
          ? overrideOrigin || firstTargetTok?.position || cTok.position
          : undefined;
      get().addMapAura({
        ...spell.grantsAuraOrZone,
        ownerTokenId: cTok.id,
        ownerActorId: caster.id,
        ownerFaction: caster.kind,
        origin,
        linkedConcentration: spell.concentration ? spell.name : spell.grantsAuraOrZone.linkedConcentration,
        turnTrigger: spell.grantsAuraOrZone.turnTrigger
          ? { ...spell.grantsAuraOrZone.turnTrigger, saveDc: dc }
          : undefined,
      });
    }

    const targets = targetIds
      .map((id) => {
        const t = s.tokens.find((tk) => tk.id === id);
        const a = t ? s.actors[t.metadata.actorId as string] : undefined;
        return t && a ? { tokenId: t.id, actor: a } : null;
      })
      .filter(Boolean) as { tokenId: string; actor: ActorSheet }[];

    const res = resolveSpellCast(caster, spell, targets, { casterTokenId, slotLevel: useLevel });
    if (spell.healDice && res.logs[0]?.roll) {
      const amount = res.logs[0].roll.total;
      targets.forEach((t) => get().adjustTokenHp(t.tokenId, amount));
    }
    if (res.appliedEffects && res.appliedEffects.length > 0) {
      for (const ae of res.appliedEffects) {
        for (const tid of ae.targetTokenIds) {
          const tok = get().tokens.find((tk) => tk.id === tid);
          const targetActorId = (tok?.metadata.actorId as string | undefined) || (get().actors[tid] ? tid : undefined);
          if (!targetActorId) continue;
          get().updateActor(targetActorId, (a) => {
            const nextEffs = [
              ...a.activeEffects.filter((e) => e.name.toLowerCase() !== ae.effect.name.toLowerCase()),
              ae.effect,
            ];
            const nextActor = { ...a, activeEffects: nextEffs, updatedAt: Date.now() };
            return { ...nextActor, ac: recalculateActorAc(nextActor) };
          });
          if (tok) get().pushToast(tok.id, `✨ ${ae.effect.name}`, 'cyan');
        }
      }
    }

    // Scan opposing tokens within 60 ft for Counterspell reactions
    const counterPrompts: ReactionPrompt[] = [];
    if (cTok && spell.name.toLowerCase() !== 'counterspell' && useLevel >= 1) {
      for (const other of s.tokens) {
        if (other.id === cTok.id) continue;
        const otherActor = s.actors[other.metadata.actorId as string];
        if (!otherActor || otherActor.hp <= 0 || otherActor.kind === caster.kind) continue;
        const dist = distanceFtBetweenTokens(cTok, other, s.sceneGridDpi);
        if (dist > 60) continue;
        const hasCounterspell = otherActor.spells.some(
          (sp) => sp.prepared && sp.name.toLowerCase() === 'counterspell'
        );
        const hasSlot3 = otherActor.spellSlots.some((p) => p.level >= 3 && p.current > 0);
        if (hasCounterspell && hasSlot3) {
          counterPrompts.push({
            id: `rxn-cs-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
            kind: 'counterspell',
            tokenId: other.id,
            actorId: otherActor.id,
            actorName: otherActor.name,
            title: `Counterspell (${otherActor.name})`,
            description: `${caster.name} casts ${spell.name} (Lv ${useLevel}) within ${Math.round(dist)} ft — use your Reaction & a Lv3 Slot to Counterspell?`,
            spellPromptId: res.pendingPrompt?.id,
            spellName: spell.name,
            spellLevel: useLevel,
            casterTokenId: cTok.id,
            requiredSlotLevel: 3,
            createdAt: Date.now(),
          });
        }
      }
    }

    let finalPrompt = res.pendingPrompt;
    let autoNpcReactions: ReactionPrompt[] = [];
    if (finalPrompt) {
      const autoRes = autoRollNpcTargetsInPrompt(
        finalPrompt,
        s.tokens,
        s.actors,
        s.mapAuras,
        s.sceneGridDpi,
        s.settings.autoRollNpcSaves !== false
      );
      finalPrompt = autoRes.prompt;
      autoNpcReactions = autoRes.reactions;
    }
    const allReactions = [...autoNpcReactions, ...counterPrompts];

    set((st) => ({
      latestRoll: res.logs[0]?.roll || st.latestRoll,
      showDiceOverlay: Boolean(res.logs[0]?.roll),
      logs: [...res.logs, ...st.logs].slice(0, 80),
      pendingPrompts: finalPrompt ? [finalPrompt, ...st.pendingPrompts] : st.pendingPrompts,
      pendingReactions:
        allReactions.length > 0 ? [...allReactions, ...st.pendingReactions] : st.pendingReactions,
    }));
    if (s.liveObrMode) {
      res.logs.forEach((entry) => liveBroadcastEvent({ type: 'log', entry }));
      if (res.logs[0]?.roll) liveBroadcastEvent({ type: 'roll', roll: res.logs[0].roll });
      if (finalPrompt) liveBroadcastEvent({ type: 'prompt_add', prompt: finalPrompt });
      allReactions.forEach((reaction) => liveBroadcastEvent({ type: 'reaction_add', reaction }));
    }
    if (allReactions.length > 0) {
      const rxnOwners = Array.from(
        new Set(
          allReactions
            .map((r) => s.actors[r.actorId]?.ownerPlayerId)
            .filter((id): id is string => Boolean(id))
        )
      );
      get().pushAlertBanner(`⚡ Reaction: ${allReactions[0].title}`, 'reaction', rxnOwners);
    } else if (finalPrompt) {
      const pOwners = getPromptOwnerIds([finalPrompt], s.tokens, s.actors);
      if (pOwners.length > 0) {
        get().pushAlertBanner(`🎲 Roll request: ${formatPromptTitleForRole(finalPrompt, 'PLAYER')}`, 'prompt', pOwners);
      }
    }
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

    const { prompt: finalPrompt, reactions: autoNpcReactions } = autoRollNpcTargetsInPrompt(
      rawPrompt,
      s.tokens,
      s.actors,
      s.mapAuras,
      s.sceneGridDpi,
      s.settings.autoRollNpcSaves !== false
    );

    set((st) => ({
      pendingPrompts: [finalPrompt, ...st.pendingPrompts],
      pendingReactions:
        autoNpcReactions.length > 0 ? [...autoNpcReactions, ...st.pendingReactions] : st.pendingReactions,
    }));

    if (s.liveObrMode) {
      liveBroadcastEvent({ type: 'prompt_add', prompt: finalPrompt });
      autoNpcReactions.forEach((reaction) => liveBroadcastEvent({ type: 'reaction_add', reaction }));
    }

    const pOwners = getPromptOwnerIds([finalPrompt], s.tokens, s.actors);
    get().pushAlertBanner(
      `🎲 Roll request: ${formatPromptTitleForRole(finalPrompt, 'PLAYER')}`,
      'prompt',
      pOwners
    );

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
    const { pendingPrompts, tokens, actors, mapAuras, liveObrMode, sceneGridDpi } = s;
    const { role, playerId } = currentRoleAndPlayer(s);
    const prompt = pendingPrompts.find((p) => p.id === promptId);
    if (!prompt) return;
    const tok = tokens.find((t) => t.id === targetTokenId);
    const actor = tok ? actors[tok.metadata.actorId as string] : undefined;
    if (!actor) return;
    if (!canEditActor(actor, role, playerId, s.settings.paused)) return;

    const auraBonus =
      prompt.checkType === 'save'
        ? getAuraSaveBonusForToken(targetTokenId, tokens, actors, mapAuras, sceneGridDpi)
        : { bonus: 0, sources: [] };
    const updated = rollTargetInPrompt(prompt, targetTokenId, actor, undefined, {
      extraSaveBonus: auraBonus.bonus,
      auraSources: auraBonus.sources,
    });
    const tRes = updated.targets.find((t) => t.tokenId === targetTokenId);
    const lrPool = (actor.resources || []).find(
      (r) => r.id.toLowerCase().includes('legendary_resistance') && r.current > 0
    );
    const newReactions: ReactionPrompt[] = [];
    if (prompt.checkType === 'save' && tRes && !tRes.passed && lrPool) {
      newReactions.push({
        id: `rxn-lr-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        kind: 'legendary_resistance',
        tokenId: targetTokenId,
        actorId: actor.id,
        actorName: actor.name,
        title: `Legendary Resistance (${actor.name})`,
        description: `${actor.name} failed the ${prompt.sourceName} Save (${tRes.total} vs DC ${tRes.dc}) — use LR (${lrPool.current}/${lrPool.max}) to turn it into a PASS?`,
        resourceId: lrPool.id,
        promptId,
        promptTargetTokenId: targetTokenId,
        createdAt: Date.now(),
      });
    }
    set((st) => ({
      pendingPrompts: st.pendingPrompts.map((p) => (p.id === promptId ? updated : p)),
      pendingReactions:
        newReactions.length > 0 ? [...newReactions, ...st.pendingReactions] : st.pendingReactions,
    }));
    if (liveObrMode) {
      liveBroadcastEvent({ type: 'prompt_update', prompt: updated });
      newReactions.forEach((reaction) => liveBroadcastEvent({ type: 'reaction_add', reaction }));
    }
    if (tRes) {
      if (prompt.blindRoll) {
        get().addLog({
          id: `log-blind-${Date.now()}-${Math.random().toString(36).slice(2, 5)}`,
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
        const auraTag = auraBonus.bonus > 0 ? ` (+${auraBonus.bonus} Aura)` : '';
        get().pushToast(targetTokenId, `${tRes.passed ? 'PASS!' : 'FAIL!'}${auraTag}`, tRes.passed ? 'green' : 'red');
      }
    }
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
    const prompt = get().pendingPrompts.find((p) => p.id === promptId);
    if (!prompt) return;
    for (const t of prompt.targets) {
      if (!t.rolled || t.applied) continue;
      if (t.isConcentration && !t.passed) {
        const tok = get().tokens.find((tk) => tk.id === t.tokenId);
        const actorId = tok?.metadata?.actorId as string | undefined;
        if (actorId) {
          get().clearActorConcentration(actorId);
          get().pushToast(t.tokenId, 'Conc. Lost!', 'purple');
        }
      } else if (t.isDeathSave) {
        const tok = get().tokens.find((tk) => tk.id === t.tokenId);
        const actorId = tok?.metadata?.actorId as string | undefined;
        if (actorId) {
          get().updateActor(actorId, (a) => ({
            ...a,
            deathSaves: t.passed
              ? { ...a.deathSaves, successes: Math.min(3, a.deathSaves.successes + 1) }
              : { ...a.deathSaves, failures: Math.min(3, a.deathSaves.failures + 1) },
          }));
        }
      } else {
        if (t.damageToApply && t.damageToApply > 0 && t.damageType) {
          get().adjustTokenHp(t.tokenId, -t.damageToApply, t.damageType);
        }
        if (t.conditionToApply && !t.passed) {
          const tok = get().tokens.find((tk) => tk.id === t.tokenId);
          const actorId = tok?.metadata?.actorId as string | undefined;
          if (actorId) {
            get().updateActor(actorId, (a) =>
              applyConditionToActor(a, t.conditionToApply!, {
                durationRounds: t.conditionDuration,
                sourceName: prompt.sourceName,
                repeatSave: { ability: t.ability, dc: t.dc, timing: 'end_of_turn' },
              })
            );
            get().pushToast(t.tokenId, t.conditionToApply, 'amber');
          }
        }
      }
    }
    set((s) => ({
      pendingPrompts: s.pendingPrompts.map((p) =>
        p.id === promptId ? { ...p, resolved: true, targets: p.targets.map((t) => ({ ...t, applied: true })) } : p
      ),
    }));
    shareLivePrompt(get(), promptId);
  },

  dismissPrompt: (promptId) => {
    if (currentRoleAndPlayer(get()).role !== 'GM') return;
    set((s) => ({ pendingPrompts: s.pendingPrompts.filter((p) => p.id !== promptId) }));
    if (get().liveObrMode) liveBroadcastEvent({ type: 'prompt_dismiss', promptId });
  },

  placeAoeTemplate: (shape, sizeFt, label, origin) => {
    const s = get();
    const center = origin || { x: 750, y: 270 };
    const radiusPx = Math.max(40, (sizeFt / 5) * s.sceneGridDpi);
    const affected = s.tokens
      .filter((t) => Math.hypot(t.position.x - center.x, t.position.y - center.y) <= radiusPx + s.sceneGridDpi * 0.45)
      .map((t) => t.id);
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
    const hasLair = s.combat.order.some((o) => o.isLairAction || o.tokenId === 'lair-action');
    const order: CombatState['order'] = s.tokens
      .map((t) => {
        const a = s.actors[t.metadata.actorId as string];
        const dexMod = a ? Math.floor((a.abilities.dex - 10) / 2) : 0;
        const initMod = a ? getInitiativeModifier(a) : 0;
        return { tokenId: t.id, name: t.name, initiative: Math.floor(Math.random() * 20) + 1 + initMod, dexMod };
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
    get().addLog({ id: `log-init-${Date.now()}`, timestamp: Date.now(), actorName: 'Initiative Tracker', kind: 'system', title: 'Initiative rolled for everyone!', body: order.map((o, i) => `${i + 1}. ${o.name} (${o.initiative})`).join(' • ') });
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
    const initiative = typeof value === 'number' ? value : Math.floor(Math.random() * 20) + 1 + initMod;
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
      const auraEnd = evaluateAurasForTurn(prevTok.id, 'end_of_turn', s.tokens, s.actors, s.mapAuras, s.sceneGridDpi);
      newPrompts.push(...auraEnd.prompts);
      get().updateActor(prevActor.id, () => tickActiveEffectsRound(endRes.updatedActor));
    }

    if (nextActor && nextTok) {
      const startRes = buildTurnTransitionChecks(nextActor, nextTok.id, 'start_of_turn');
      newPrompts.push(...startRes.prompts);
      recharged.push(...startRes.rechargedActions);
      const auraStart = evaluateAurasForTurn(nextTok.id, 'start_of_turn', s.tokens, s.actors, s.mapAuras, s.sceneGridDpi);
      newPrompts.push(...auraStart.prompts);
      const bossLaReset = nextActor.legendaryMax && nextActor.legendaryMax > 0;
      const resetActor = resetActorResources(startRes.updatedActor, 'turn');
      if (bossLaReset) {
        resetActor.legendaryCurrent = nextActor.legendaryMax;
      }
      if (auraStart.tempHpGrants.length > 0) {
        const bestTemp = Math.max(...auraStart.tempHpGrants.map((g) => g.amount));
        resetActor.tempHp = Math.max(resetActor.tempHp, bestTemp);
      }
      get().updateActor(nextActor.id, () => resetActor);
    }

    const processedTurnPrompts: PendingCheckPrompt[] = [];
    const autoNpcReactions: ReactionPrompt[] = [];
    for (const np of newPrompts) {
      const autoRes = autoRollNpcTargetsInPrompt(
        np,
        s.tokens,
        s.actors,
        s.mapAuras,
        s.sceneGridDpi,
        s.settings.autoRollNpcSaves !== false
      );
      processedTurnPrompts.push(autoRes.prompt);
      autoNpcReactions.push(...autoRes.reactions);
    }

    const nextCombat = { ...s.combat, round: nextRound, turnIndex: nextIdx };
    set((st) => ({
      combat: nextCombat,
      pendingPrompts: [...processedTurnPrompts, ...st.pendingPrompts],
      pendingReactions:
        autoNpcReactions.length > 0 ? [...autoNpcReactions, ...st.pendingReactions] : st.pendingReactions,
      obrStats: computeStats(st.settings, nextCombat, st.tokens, st.actors, st.perspective, st.obrStats.batchWriteCount, st.settings.lockedBeforePause, true),
    }));
    if (s.settings.turnChimeEnabled) {
      playTurnChime();
    }
    if (s.liveObrMode) {
      livePersistSceneCombat({ combat: nextCombat, mapAuras: s.mapAuras, lockedBeforePause: s.settings.lockedBeforePause });
      processedTurnPrompts.forEach((p) => liveBroadcastEvent({ type: 'prompt_add', prompt: p }));
      autoNpcReactions.forEach((reaction) => liveBroadcastEvent({ type: 'reaction_add', reaction }));
    }
    if (autoNpcReactions.length > 0) {
      get().pushAlertBanner(`⚡ Reaction: ${autoNpcReactions[0].title}`, 'reaction', []);
    } else if (processedTurnPrompts.length > 0) {
      const pOwners = getPromptOwnerIds(processedTurnPrompts, s.tokens, s.actors);
      if (pOwners.length > 0) {
        get().pushAlertBanner(`🎲 Roll request: ${formatPromptTitleForRole(processedTurnPrompts[0], 'PLAYER')}`, 'prompt', pOwners);
      }
    }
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
    const s = get();
    const actor = s.actors[actorId];
    if (!actor) return;
    const prevSpell = actor.concentratingOn?.spellName;
    get().updateActor(actorId, (a) => ({
      ...a,
      concentratingOn: undefined,
      updatedAt: Date.now(),
    }));
    if (prevSpell) {
      const lower = prevSpell.toLowerCase();
      for (const [id, other] of Object.entries(get().actors)) {
        const hasLinked = other.activeEffects.some(
          (e) => e.linkedConcentration?.toLowerCase() === lower
        );
        if (!hasLinked) continue;
        get().updateActor(id, (a) => {
          const nextActor = {
            ...a,
            activeEffects: a.activeEffects.filter(
              (e) => e.linkedConcentration?.toLowerCase() !== lower
            ),
            updatedAt: Date.now(),
          };
          return { ...nextActor, ac: recalculateActorAc(nextActor) };
        });
      }
      const prevAuras = get().mapAuras;
      const nextMapAuras = prevAuras.filter(
        (a) =>
          !(
            a.ownerActorId === actorId &&
            a.linkedConcentration?.toLowerCase() === lower
          )
      );
      if (nextMapAuras.length !== prevAuras.length) {
        set({ mapAuras: nextMapAuras });
        const cur = get();
        if (cur.liveObrMode) {
          livePersistSceneCombat({ combat: cur.combat, mapAuras: nextMapAuras, lockedBeforePause: cur.settings.lockedBeforePause });
        }
      }
    }
  },

  useActorResourceAction: (tokenId, action) => {
    const s = get();
    const { role, playerId } = currentRoleAndPlayer(s);
    if (!canUserAct(s.settings, role)) return;
    const tok = s.tokens.find((t) => t.id === tokenId);
    const actor = tok ? s.actors[tok.metadata.actorId as string] : undefined;
    if (!tok || !actor || !canEditActor(actor, role, playerId, s.settings.paused)) return;

    if (action.resourceId) {
      const pool = (actor.resources || []).find((r) => r.id === action.resourceId);
      if (pool && pool.current <= 0) {
        get().pushToast(tokenId, `${pool.name} is used up!`, 'amber');
        return;
      }
      if (pool) {
        get().adjustActorResource(actor.id, pool.id, -1);
      }
    }

    if (action.saveAbility) {
      const targetIds = get().getMyTargets();
      const targets = (targetIds.length ? targetIds : s.tokens.filter((t) => t.id !== tokenId && t.metadata.kind !== tok.metadata.kind).map((t) => t.id))
        .map((id) => {
          const t = s.tokens.find((tk) => tk.id === id);
          const a = t ? s.actors[t.metadata.actorId as string] : undefined;
          return t && a ? { tokenId: t.id, actor: a } : null;
        })
        .filter(Boolean) as { tokenId: string; actor: ActorSheet }[];

      if (action.aoe) get().placeAoeTemplate(action.aoe.shape, action.aoe.sizeFt, action.name, tok.position);
      const spellLike: ActorSpellEntry = {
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
        description: action.description,
      };
      const res = resolveSpellCast(actor, spellLike, targets, { casterTokenId: tokenId });
      if (res.pendingPrompt && action.saveDc) {
        res.pendingPrompt.dc = action.saveDc;
        res.pendingPrompt.title = `${action.name} (DC ${action.saveDc} ${action.saveAbility.toUpperCase()} Save)`;
        res.pendingPrompt.targets = res.pendingPrompt.targets.map((pt) => ({ ...pt, dc: action.saveDc! }));
        if (res.logs[0]) {
          res.logs[0] = {
            ...res.logs[0],
            body: res.logs[0].body.replace(/DC\s+\d+/, `DC ${action.saveDc}`),
          };
        }
      }
      let finalPrompt = res.pendingPrompt;
      let autoNpcReactions: ReactionPrompt[] = [];
      if (finalPrompt) {
        const autoRes = autoRollNpcTargetsInPrompt(
          finalPrompt,
          s.tokens,
          s.actors,
          s.mapAuras,
          s.sceneGridDpi,
          s.settings.autoRollNpcSaves !== false
        );
        finalPrompt = autoRes.prompt;
        autoNpcReactions = autoRes.reactions;
      }
      set((st) => ({
        logs: [...res.logs, ...st.logs].slice(0, 80),
        pendingPrompts: finalPrompt ? [finalPrompt, ...st.pendingPrompts] : st.pendingPrompts,
        pendingReactions:
          autoNpcReactions.length > 0 ? [...autoNpcReactions, ...st.pendingReactions] : st.pendingReactions,
      }));
      if (finalPrompt) {
        if (s.liveObrMode) {
          liveBroadcastEvent({ type: 'prompt_add', prompt: finalPrompt });
          autoNpcReactions.forEach((reaction) => liveBroadcastEvent({ type: 'reaction_add', reaction }));
        }
        const owners = getPromptOwnerIds([finalPrompt], s.tokens, s.actors);
        if (owners.length > 0 || autoNpcReactions.length > 0) {
          get().pushAlertBanner(`🎲 Roll request: ${formatPromptTitleForRole(finalPrompt, owners.length > 0 ? 'PLAYER' : 'GM')}`, autoNpcReactions.length > 0 ? 'reaction' : 'prompt', owners);
        }
      }
      get().pushToast(tokenId, `${action.name}!`, 'amber');
      return;
    }

    if (action.healDice) {
      const roll = rollDiceExpression(action.healDice, { label: action.name, actorName: actor.name, actorId: actor.id });
      const targetId = get().getMyTargets()[0] || tokenId;
      get().adjustTokenHp(targetId, roll.total);
      set((st) => ({ latestRoll: roll, showDiceOverlay: true, logs: [{ id: `log-hres-${Date.now()}`, timestamp: Date.now(), actorName: actor.name, actorTokenId: tokenId, kind: 'heal' as const, title: `${actor.name} uses ${action.name}`, body: `Restored ${roll.total} HP`, roll }, ...st.logs].slice(0, 80) }));
      return;
    }

    if (action.tempHpDice) {
      const gained = /^\d+$/.test(action.tempHpDice.trim())
        ? Number(action.tempHpDice.trim())
        : rollDiceExpression(action.tempHpDice, { label: action.name, actorName: actor.name, actorId: actor.id }).total;
      get().updateActor(actor.id, (a) => ({ ...a, tempHp: Math.max(a.tempHp, gained), updatedAt: Date.now() }));
      get().pushToast(tokenId, `+${gained} Temp HP`, 'cyan');
      get().addLog({ id: `log-thp-${Date.now()}`, timestamp: Date.now(), actorName: actor.name, actorTokenId: tokenId, kind: 'system', title: `${actor.name} uses ${action.name}`, body: `Gained +${gained} Temporary HP` });
      return;
    }

    if (action.damageDice) {
      const roll = rollDiceExpression(action.damageDice, { label: action.name, actorName: actor.name, actorId: actor.id });
      set((st) => ({ latestRoll: roll, showDiceOverlay: true, logs: [{ id: `log-dres-${Date.now()}`, timestamp: Date.now(), actorName: actor.name, actorTokenId: tokenId, kind: 'damage' as const, title: `${actor.name} uses ${action.name}`, body: `Bonus damage ${roll.total} ${action.damageType || ''}`, roll }, ...st.logs].slice(0, 80) }));
      return;
    }

    get().pushToast(tokenId, `Used ${action.name}`, 'cyan');
    get().addLog({ id: `log-act-${Date.now()}`, timestamp: Date.now(), actorName: actor.name, actorTokenId: tokenId, kind: 'system', title: `${actor.name} uses ${action.name}`, body: action.description });
  },

  resolveReactionPrompt: (promptId, accept) => {
    const s = get();
    const rxn = s.pendingReactions.find((r) => r.id === promptId);
    if (!rxn || rxn.resolved) return;

    set((st) => ({
      pendingReactions: st.pendingReactions.map((r) => (r.id === promptId ? { ...r, resolved: true } : r)),
    }));
    if (s.liveObrMode) {
      liveBroadcastEvent({ type: 'reaction_resolve', promptId, accept });
    }
    if (!accept) return;

    const actor = s.actors[rxn.actorId];
    if (!actor) return;

    if (rxn.kind === 'relentless_endurance') {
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
      if (success) {
        if (rxn.spellPromptId) {
          get().dismissPrompt(rxn.spellPromptId);
        }
        if (rxn.casterTokenId) {
          const casterTok = s.tokens.find((t) => t.id === rxn.casterTokenId);
          const casterActorId = casterTok?.metadata.actorId as string | undefined;
          if (casterActorId) get().clearActorConcentration(casterActorId);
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
    } else if (rxn.kind === 'uncanny_dodge') {
      const refunded = Math.floor((rxn.incomingDamage || 0) / 2);
      get().updateActor(actor.id, (a) => {
        const nextHp = Math.min(a.maxHp, a.hp + refunded);
        return {
          ...a,
          hp: nextHp,
          conditions: nextHp > 0 ? a.conditions.filter((c) => c.name !== 'Unconscious') : a.conditions,
          updatedAt: Date.now(),
        };
      });
      get().pushToast(rxn.tokenId, `Uncanny Dodge (+${refunded} HP)`, 'green');
      get().addLog({
        id: `log-ud-${Date.now()}`,
        timestamp: Date.now(),
        actorName: actor.name,
        actorTokenId: rxn.tokenId,
        kind: 'heal',
        title: `${actor.name} uses Uncanny Dodge!`,
        body: `Damage halved — restored +${refunded} HP`,
      });
    } else if (rxn.kind === 'deflect_attacks') {
      const eff = getEffectiveAbilities(actor);
      const dexMod = abilityMod(eff.dex);
      const monkLv = actor.classes.find((c) => c.className === 'Monk')?.level ?? actor.level;
      const expr = `1d10+${dexMod + monkLv}`;
      const roll = rollDiceExpression(expr, { label: 'Deflect Attacks', actorName: actor.name, actorId: actor.id });
      const prevented = Math.max(0, Math.min(rxn.incomingDamage || roll.total, roll.total));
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
      get().pushToast(rxn.tokenId, `Deflect -${prevented}`, 'green');
      get().addLog({
        id: `log-da-${Date.now()}`,
        timestamp: Date.now(),
        actorName: actor.name,
        actorTokenId: rxn.tokenId,
        kind: 'heal',
        title: `${actor.name} uses Deflect Attacks!`,
        body: `Rolled ${expr} = ${roll.total} (damage reduced by ${prevented} HP)`,
        roll,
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
      get().pushToast(rxn.tokenId, '⚔️ Opportunity Attack!', 'amber');
      get().addLog({
        id: `log-oa-${Date.now()}`,
        timestamp: Date.now(),
        actorName: actor.name,
        actorTokenId: rxn.tokenId,
        kind: 'system',
        title: `${actor.name} uses an Opportunity Attack (Reaction)!`,
        body: `${rxn.description} — make a melee weapon attack now`,
      });
    }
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
    if (get().liveObrMode) liveBroadcastEvent({ type: 'log', entry });
  },

  clearLogs: () => set({ logs: [] }),
}));
