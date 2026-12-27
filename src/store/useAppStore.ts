import { create } from 'zustand';
import type {
  ActiveAoeTemplate,
  ActiveEffect,
  ActorSheet,
  CombatLogEntry,
  CombatState,
  CombatToggleOption,
  FloatingToast,
  JournalEntry,
  PendingCheckPrompt,
  ReactionPrompt,
  ResourcePool,
  RoomSettings,
  SceneTokenItem,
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
import { canEditActor } from '../rules/permissions';
import {
  SRD_MONSTERS,
  SRD_SPELLS,
  SRD_ITEMS,
  SRD_FEATS,
  SRD_RACES,
  SRD_CLASSES,
  SRD_BACKGROUNDS,
} from '../data/srd';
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
  resetActorResources,
  tickActiveEffectsRound,
} from '../rules/actorMath';
import { item5eToInventory, recalculateActorAc } from '../rules/inventoryEngine';
import { spellToActorEntry, grantSpellAsDm, getSpellSlotsForClassLevels } from '../rules/spellClassRules';
import { applyFeatToActor } from '../rules/featPrereqRules';
import { saveCharacterToVault, deleteCharacterFromVault, ensureSeeded, listVaultCharacters, listJournals, saveJournal } from '../data/db';
import {
  liveApplyPauseLocks,
  liveBroadcastEvent,
  liveClearAoeTemplates,
  livePersistActor,
  livePersistRoomSettings,
  livePersistSceneCombat,
  livePlaceAoeTemplate,
  liveSpawnToken,
  updateActionBadge,
  type LiveBroadcastEvent,
} from '../obr/liveBridge';
import { computeTokenOverlayPlan, countShapesForDescriptor } from '../obr/localOverlayRenderer';

export type ActivePerspective = 'GM' | 'player-aldric' | 'player-lyra';
export type ModalTab = 'bookshelf' | 'compendium' | 'charactermancer' | 'vault' | 'blocklist' | 'dm_tools' | 'settings';
export type SceneId = 'scene-dragon-lair' | 'scene-tavern-ambush' | 'scene-v13-arena' | 'scene-empty';

export interface SceneSnapshot {
  id: SceneId;
  name: string;
  ready: boolean;
  tokens: SceneTokenItem[];
  actors: Record<string, ActorSheet>;
  combat: CombatState;
  aoeTemplates: ActiveAoeTemplate[];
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
      { id: 'act-ald-multi', name: 'Extra Attack (2× Longsword)', category: 'action', multiattackRefs: ['+1 Longsword', '+1 Longsword'], description: 'โจมตีด้วย +1 Longsword 2 ครั้ง (Auto-Roll Multiattack)' },
      { id: 'act-ald-sword', name: '+1 Longsword', category: 'action', attackBonus: 8, attackType: 'melee', reachOrRange: '5 ft', damageDice: '1d8+5', damageType: 'slashing', description: '+8 to hit, 1d8+5 slashing (+1 Magic)' },
      { id: 'act-ald-smite', name: 'Divine Smite', category: 'bonus', attackBonus: 8, attackType: 'melee', damageDice: '2d8', damageType: 'radiant', description: 'เสริมพลังศักดิ์สิทธิ์ +2d8 Radiant เมื่อโจมตีโดน' },
      {
        id: 'act-ald-shove',
        name: 'Shield Bash (Shove)',
        category: 'action',
        attackBonus: 8,
        attackType: 'melee',
        damageDice: '1d4+4',
        damageType: 'bludgeoning',
        autoTriggers: [{ id: 'trig-shield-bash', name: 'Topple (Shield Bash)', timing: 'on_hit', checkType: 'save', ability: 'str', dc: 15, conditionOnFail: 'Prone', notes: 'ล้ม Prone หาก STR Save ไม่ผ่าน' }],
        description: 'กระแทกด้วยโล่ บังคับ DC 15 STR Save หรือล้ม Prone',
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
      { id: 'act-lyra-staff', name: 'Quarterstaff', category: 'action', attackBonus: 2, attackType: 'melee', damageDice: '1d6-1', damageType: 'bludgeoning', description: 'ไม้พลอง' },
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

  // Scene 3: v1.3.0 Automation Arena (Species, Feats, Magic Items, Resources & Reactions)
  const fighterCls = SRD_CLASSES.find((c) => c.className === 'Fighter')!;
  const sorcererCls = SRD_CLASSES.find((c) => c.className === 'Sorcerer')!;
  const rogueCls = SRD_CLASSES.find((c) => c.className === 'Rogue')!;
  const barbCls = SRD_CLASSES.find((c) => c.className === 'Barbarian')!;
  const soldierBg = SRD_BACKGROUNDS.find((b) => b.name === 'Soldier')!;
  const sageBg = SRD_BACKGROUNDS.find((b) => b.name === 'Sage')!;
  const criminalBg = SRD_BACKGROUNDS.find((b) => b.name === 'Criminal')!;

  const orcRace = SRD_RACES.find((r) => r.id === 'race-orc-2024')!;
  const dragonbornRace = SRD_RACES.find((r) => r.id === 'race-dragonborn-2024')!;
  const halflingRace = SRD_RACES.find((r) => r.id === 'race-halfling-2024')!;
  const goliathRace = SRD_RACES.find((r) => r.id === 'race-goliath-2024')!;

  const gwm2014 = SRD_FEATS.find((f) => f.id === 'feat-gwm-2014')!;
  const lucky2024 = SRD_FEATS.find((f) => f.id === 'feat-lucky-2024')!;
  const ss2014 = SRD_FEATS.find((f) => f.id === 'feat-sharpshooter-2014')!;
  const alert2024 = SRD_FEATS.find((f) => f.id === 'feat-alert-2024')!;

  const greatsword1: Item5e = {
    id: 'arena-greatsword-plus1',
    name: 'Greatsword +1',
    category: 'item',
    source: 'DMG',
    edition: '2014',
    itemType: 'weapon',
    rarity: 'uncommon',
    costGp: 500,
    weightLb: 6,
    description: 'ดาบใหญ่เวทมนตร์ +1 to attack and damage (Heavy, Two-Handed)',
    weapon: {
      kind: 'martial',
      range: 'melee',
      damageDice: '2d6',
      damageType: 'slashing',
      properties: ['Heavy', 'Two-Handed'],
      magicBonus: 1,
    },
  };
  const cloakProt = SRD_ITEMS.find((i) => i.name === 'Cloak of Protection')!;
  const wandFire = SRD_ITEMS.find((i) => i.name === 'Wand of Fireballs')!;
  const shortbowItem = SRD_ITEMS.find((i) => i.name === 'Shortbow') || SRD_ITEMS.find((i) => i.weapon?.range === 'ranged')!;
  const beltHill: Item5e = {
    id: 'arena-belt-hill',
    name: 'Belt of Hill Giant Strength',
    category: 'item',
    source: 'DMG',
    edition: '2014',
    itemType: 'wondrous',
    rarity: 'rare',
    costGp: 4000,
    weightLb: 1,
    reqAttune: true,
    description: 'While wearing this belt, your Strength score changes to 21.',
    modifiers: [{ target: 'str_set', value: 21 }],
  };

  const korak = buildCharacterFromWizard({
    name: 'Korak',
    level: 5,
    classDef: fighterCls,
    subclassName: fighterCls.subclasses[0]?.name,
    raceDef: orcRace,
    bgDef: soldierBg,
    abilities: { str: 16, dex: 12, con: 15, int: 8, wis: 10, cha: 10 },
    selectedSpellDefs: [],
    selectedFeatDefs: [gwm2014, alert2024],
    selectedItemDefs: [greatsword1],
    startingGoldGp: 100,
    ownerPlayerId: 'player-aldric',
    edition: '2024',
  });
  korak.id = 'actor-korak';
  korak.inventory = korak.inventory.map((i) => (i.weapon ? { ...i, equipped: true } : i));

  const pyra = buildCharacterFromWizard({
    name: 'Pyra',
    level: 5,
    classDef: sorcererCls,
    subclassName: sorcererCls.subclasses[0]?.name,
    raceDef: dragonbornRace,
    speciesAncestry: 'red',
    bgDef: sageBg,
    abilities: { str: 10, dex: 14, con: 14, int: 10, wis: 12, cha: 17 },
    selectedSpellDefs: SRD_SPELLS.filter((s) => ['Fire Bolt', 'Fireball', 'Shield'].includes(s.name)),
    selectedFeatDefs: [alert2024],
    selectedItemDefs: [cloakProt, wandFire].filter(Boolean),
    startingGoldGp: 150,
    ownerPlayerId: 'player-lyra',
    edition: '2024',
  });
  pyra.id = 'actor-pyra';
  pyra.inventory = pyra.inventory.map((i) =>
    i.name === 'Cloak of Protection' ? { ...i, equipped: true, attuned: true } : i
  );
  pyra.ac = recalculateActorAc(pyra);

  const pip = buildCharacterFromWizard({
    name: 'Pip',
    level: 5,
    classDef: rogueCls,
    subclassName: rogueCls.subclasses[0]?.name,
    raceDef: halflingRace,
    bgDef: criminalBg,
    abilities: { str: 8, dex: 17, con: 14, int: 12, wis: 12, cha: 10 },
    selectedSpellDefs: [],
    selectedFeatDefs: [lucky2024, ss2014],
    selectedItemDefs: [shortbowItem].filter(Boolean),
    startingGoldGp: 120,
    ownerPlayerId: 'player-aldric',
    edition: '2024',
  });
  pip.id = 'actor-pip';
  pip.inventory = pip.inventory.map((i) => (i.weapon ? { ...i, equipped: true } : i));

  const thrain = buildCharacterFromWizard({
    name: 'Thrain',
    level: 5,
    classDef: barbCls,
    subclassName: barbCls.subclasses[0]?.name,
    raceDef: goliathRace,
    speciesAncestry: 'stone',
    bgDef: soldierBg,
    abilities: { str: 15, dex: 14, con: 16, int: 8, wis: 10, cha: 10 },
    selectedSpellDefs: [],
    selectedFeatDefs: [],
    selectedItemDefs: [beltHill, greatsword1],
    startingGoldGp: 80,
    ownerPlayerId: 'player-lyra',
    edition: '2024',
  });
  thrain.id = 'actor-thrain';
  thrain.inventory = thrain.inventory.map((i) =>
    i.name === 'Belt of Hill Giant Strength'
      ? { ...i, equipped: true, attuned: true }
      : i.weapon
        ? { ...i, equipped: true }
        : i
  );
  thrain.ac = recalculateActorAc(thrain);

  const arenaOgre = monsterToActorSheet(
    SRD_MONSTERS.find((m) => m.name === 'Owlbear') || SRD_MONSTERS[0]
  );
  arenaOgre.id = 'actor-arena-ogre';
  arenaOgre.name = 'Arena Ogre';
  arenaOgre.ac = 11;
  arenaOgre.acBaseOverride = 11;
  arenaOgre.hp = 59;
  arenaOgre.maxHp = 59;

  const scene3Arena: SceneSnapshot = {
    id: 'scene-v13-arena',
    name: 'Scene 3: v1.3.0 Automation Arena',
    ready: true,
    tokens: [
      { id: 'tok-korak', name: 'Korak', imageUrl: generateSvgTokenDataUrl({ name: 'Korak', type: 'pc', isPc: true, accentColor: '#ef4444' }), position: { x: 470, y: 185 }, scale: { x: 1, y: 1 }, width: 58, height: 58, layer: 'CHARACTER', visible: true, locked: false, metadata: { actorId: korak.id, kind: 'pc', ownerPlayerId: 'player-aldric' } },
      { id: 'tok-pyra', name: 'Pyra', imageUrl: generateSvgTokenDataUrl({ name: 'Pyra', type: 'pc', isPc: true, accentColor: '#f97316' }), position: { x: 470, y: 315 }, scale: { x: 1, y: 1 }, width: 58, height: 58, layer: 'CHARACTER', visible: true, locked: false, metadata: { actorId: pyra.id, kind: 'pc', ownerPlayerId: 'player-lyra' } },
      { id: 'tok-pip', name: 'Pip', imageUrl: generateSvgTokenDataUrl({ name: 'Pip', type: 'pc', isPc: true, accentColor: '#22c55e' }), position: { x: 585, y: 400 }, scale: { x: 1, y: 1 }, width: 54, height: 54, layer: 'CHARACTER', visible: true, locked: false, metadata: { actorId: pip.id, kind: 'pc', ownerPlayerId: 'player-aldric' } },
      { id: 'tok-thrain', name: 'Thrain', imageUrl: generateSvgTokenDataUrl({ name: 'Thrain', type: 'pc', isPc: true, accentColor: '#38bdf8' }), position: { x: 590, y: 205 }, scale: { x: 1, y: 1 }, width: 60, height: 60, layer: 'CHARACTER', visible: true, locked: false, metadata: { actorId: thrain.id, kind: 'pc', ownerPlayerId: 'player-lyra' } },
      { id: 'tok-arena-ogre', name: 'Arena Ogre', imageUrl: generateSvgTokenDataUrl({ name: 'Ogre', type: 'Giant', cr: '2' }), position: { x: 830, y: 255 }, scale: { x: 2, y: 2 }, width: 88, height: 88, layer: 'CHARACTER', visible: true, locked: false, metadata: { actorId: arenaOgre.id, kind: 'npc' } },
    ],
    actors: {
      [korak.id]: korak,
      [pyra.id]: pyra,
      [pip.id]: pip,
      [thrain.id]: thrain,
      [arenaOgre.id]: arenaOgre,
    },
    combat: {
      active: true,
      round: 1,
      turnIndex: 0,
      order: [
        { tokenId: 'tok-korak', name: 'Korak', initiative: 18, dexMod: 1 },
        { tokenId: 'tok-pyra', name: 'Pyra', initiative: 16, dexMod: 2 },
        { tokenId: 'tok-pip', name: 'Pip', initiative: 14, dexMod: 3 },
        { tokenId: 'tok-thrain', name: 'Thrain', initiative: 12, dexMod: 2 },
        { tokenId: 'tok-arena-ogre', name: 'Arena Ogre', initiative: 8, dexMod: -1 },
      ],
      targetsByPlayer: {
        GM: ['tok-arena-ogre'],
        'player-aldric': ['tok-arena-ogre'],
        'player-lyra': ['tok-arena-ogre'],
      },
    },
    aoeTemplates: [],
  };

  const sceneEmpty: SceneSnapshot = {
    id: 'scene-empty',
    name: 'No Scene Loaded (Test Empty)',
    ready: false,
    tokens: [],
    actors: {},
    combat: { active: false, round: 1, turnIndex: 0, order: [], targetsByPlayer: {} },
    aoeTemplates: [],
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

interface AppState {
  initialized: boolean;
  liveObrMode: boolean;
  obrRole: 'GM' | 'PLAYER';
  obrPlayerId: string;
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
  attachLiveState: (patch: Partial<Pick<AppState, 'liveObrMode' | 'obrRole' | 'obrPlayerId' | 'sceneReady' | 'perspective' | 'settings' | 'tokens' | 'actors' | 'combat'>>) => void;
  applyLiveBroadcast: (ev: LiveBroadcastEvent) => void;
  setLiveOverlayStats: (shapeCount: number, changed: boolean) => void;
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
  adjustTokenHp: (tokenId: string, delta: number, dmgType?: DamageType) => void;
  toggleTokenCondition: (tokenId: string, condName: string) => void;
  spawnMonsterToken: (monster: Monster5e, options?: { rollHp?: boolean; count?: number }) => void;
  bindMonsterToToken: (tokenId: string, monster: Monster5e) => void;
  spawnVaultCharacter: (entry: CharacterVaultEntry) => void;
  saveActorToVault: (actor: ActorSheet) => Promise<void>;
  deleteVaultEntry: (id: string) => Promise<void>;
  saveJournalEntry: (entry: JournalEntry) => Promise<void>;
  polymorphToken: (tokenId: string, form: Monster5e, mode: 'wild_shape' | 'polymorph' | 'custom') => void;
  restoreTokenForm: (tokenId: string) => void;

  rollAvrae: (cmd: string, actorTokenId?: string) => VirtualDiceRoll | null;
  rollTokenAttack: (attackerTokenId: string, action: MonsterAction, mode?: 'normal' | 'adv' | 'dis') => void;
  applyAttackDamageFromLog: (logId: string, factor?: 1 | 0.5 | 2) => void;
  castTokenSpell: (casterTokenId: string, spell: ActorSpellEntry, slotLevel?: number) => void;
  rollPromptTarget: (promptId: string, targetTokenId: string) => void;
  rollAllPromptTargets: (promptId: string) => void;
  applyPromptResults: (promptId: string) => void;
  dismissPrompt: (promptId: string) => void;
  placeAoeTemplate: (shape: ActiveAoeTemplate['shape'], sizeFt: number, label: string, origin?: { x: number; y: number }) => string[];
  clearAoeTemplates: () => void;

  rollInitiativeAll: () => void;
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

export const useAppStore = create<AppState>((set, get) => ({
  initialized: false,
  liveObrMode: false,
  obrRole: 'GM',
  obrPlayerId: 'GM',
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
      actorName: 'Plutonium OBR v1.1',
      kind: 'system',
      title: 'Pretend Room พร้อมจำลองห้อง Owlbear Rodeo 2.0 จริง!',
      body: 'ลองสลับ Scene ด้านบน (Red Dragon Lair / Tavern Ambush / No Scene), ดูแถบ OBR Inspector ด้านล่าง, และสลับสิทธิ์ GM/Player เพื่อทดสอบ Role Filter & Metadata Quota',
    },
  ],
  pendingPrompts: [],
  pendingReactions: [],
  aoeTemplates: [],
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
    const [vaultEntries, journals] = await Promise.all([listVaultCharacters(), listJournals()]);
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
      set({ vaultEntries: seedEntries, journals, initialized: true });
      return;
    }
    set({ vaultEntries, journals, initialized: true });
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
    } else if (ev.type === 'roll') {
      set({ latestRoll: ev.roll, showDiceOverlay: true });
    } else if (ev.type === 'prompt_add') {
      set((s) => ({ pendingPrompts: [ev.prompt, ...s.pendingPrompts.filter((p) => p.id !== ev.prompt.id)] }));
    } else if (ev.type === 'prompt_update') {
      set((s) => ({ pendingPrompts: s.pendingPrompts.map((p) => (p.id === ev.prompt.id ? ev.prompt : p)) }));
    } else if (ev.type === 'prompt_dismiss') {
      set((s) => ({ pendingPrompts: s.pendingPrompts.filter((p) => p.id !== ev.promptId) }));
    } else if (ev.type === 'target_sync') {
      set((s) => ({
        combat: {
          ...s.combat,
          targetsByPlayer: { ...s.combat.targetsByPlayer, [ev.playerId]: ev.targetIds },
        },
      }));
    }
  },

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
      pendingReactions: [],
      activeSheetTokenId: null,
      obrStats: computeStats(s.settings, target.combat, target.tokens, target.actors, s.perspective, s.obrStats.batchWriteCount, target.lockedBeforePause, true),
    });
    get().addLog({
      id: `log-scn-${Date.now()}`,
      timestamp: Date.now(),
      actorName: 'OBR Scene',
      kind: 'system',
      title: `สลับฉาก → ${target.name}`,
      body: target.ready
        ? `โหลด ${target.tokens.length} Tokens และ Initiative Round ${target.combat.round} แยกอิสระตามฉากเรียบร้อย`
        : 'จำลองสถานะ OBR.scene.isReady() === false (ยังไม่ได้เปิดแมพในห้อง)',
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
        title: '⚠️ ปฏิเสธการบันทึก Room Metadata',
        body: budget.error || 'เกินขนาดโควต้าปลอดภัย 12 KB',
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
      livePersistSceneCombat({ combat: s.combat, lockedBeforePause: res.settings.lockedBeforePause });
      liveApplyPauseLocks(res.settings.paused, s.tokens, s.settings.lockedBeforePause || {});
      updateActionBadge(res.settings.paused ? '⏸' : undefined, '#f59e0b');
    }
    get().addLog({
      id: `log-pause-${Date.now()}`,
      timestamp: Date.now(),
      actorName: 'GM',
      kind: 'system',
      title: res.settings.paused ? '⏸ เกมถูก Pause (Freeze Players)' : '▶️ ดำเนินเกมต่อ (Unpaused)',
      body: res.settings.paused
        ? 'ล็อก Token ผู้เล่นทั้งหมด (เก็บสถานะล็อกเดิมใน Scene Metadata) และระงับการทอยเต๋าฝั่งผู้เล่น'
        : 'ปลดล็อก Token ผู้เล่นกลับสู่สถานะเดิมเรียบร้อยแล้ว',
    });
  },

  setActiveSheetTokenId: (activeSheetTokenId) => set({ activeSheetTokenId }),
  setActiveModalTab: (activeModalTab) => set({ activeModalTab }),
  setPolymorphTokenId: (polymorphTokenId) => set({ polymorphTokenId }),
  dismissDiceOverlay: () => set({ showDiceOverlay: false }),

  moveToken: (tokenId, pos) => {
    const { settings, tokens, actors } = get();
    const { role, playerId } = currentRoleAndPlayer(get());
    const tok = tokens.find((t) => t.id === tokenId);
    if (!tok) return;
    if (!canUserAct(settings, role)) return;
    if (role === 'PLAYER' && tok.locked) return;
    const actor = actors[tok.metadata?.actorId as string];
    if (role === 'PLAYER' && actor && !canEditActor(actor, role, playerId, settings.paused)) return;
    set((s) => ({
      tokens: s.tokens.map((t) => (t.id === tokenId ? { ...t, position: pos } : t)),
      obrStats: { ...s.obrStats, batchWriteCount: s.obrStats.batchWriteCount + 1 },
    }));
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

  adjustTokenHp: (tokenId, delta, dmgType = 'bludgeoning') => {
    const s = get();
    const { role, playerId } = currentRoleAndPlayer(s);
    const tok = s.tokens.find((t) => t.id === tokenId);
    const actorId = tok?.metadata?.actorId as string | undefined;
    if (!actorId || !s.actors[actorId]) return;
    const actor = s.actors[actorId];
    if (!canEditActor(actor, role, playerId, s.settings.paused)) return;

    if (delta < 0) {
      const { actor: updated, calc, concentrationPrompt, reactionPrompts } = applyDamageToActor(
        actor,
        Math.abs(delta),
        dmgType,
        { tokenId }
      );
      const nextActors = { ...s.actors, [actorId]: updated };
      set({
        actors: nextActors,
        pendingPrompts: concentrationPrompt
          ? [{ ...concentrationPrompt, targets: [{ ...concentrationPrompt.targets[0], tokenId }] }, ...s.pendingPrompts]
          : s.pendingPrompts,
        pendingReactions:
          reactionPrompts.length > 0 ? [...reactionPrompts, ...s.pendingReactions] : s.pendingReactions,
        obrStats: computeStats(s.settings, s.combat, s.tokens, nextActors, s.perspective, s.obrStats.batchWriteCount, s.settings.lockedBeforePause, true),
      });
      if (s.liveObrMode) {
        livePersistActor(tokenId, updated);
        if (concentrationPrompt) {
          liveBroadcastEvent({ type: 'prompt_add', prompt: { ...concentrationPrompt, targets: [{ ...concentrationPrompt.targets[0], tokenId }] } });
        }
      }
      get().pushToast(tokenId, `-${calc.final} ${dmgType}${calc.reason ? ` (${calc.reason})` : ''}`, 'red');
      get().addLog({
        id: `log-dmg-${Date.now()}-${Math.random().toString(36).slice(2, 5)}`,
        timestamp: Date.now(),
        actorName: actor.name,
        actorTokenId: tokenId,
        kind: 'damage',
        title: `${actor.name} เสีย ${calc.final} HP`,
        body: `HP ${actor.hp} → ${updated.hp}/${updated.maxHp}${calc.tempHpAbsorbed ? ` (Temp HP รับ ${calc.tempHpAbsorbed})` : ''}${calc.droppedToZero ? ' • หมดสติ!' : ''}${concentrationPrompt ? ` • ⚠️ เช็ค Concentration DC ${calc.concentrationDc}!` : ''}`,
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
    }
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

  spawnMonsterToken: (monster, options = {}) => {
    const s = get();
    if (!s.sceneReady) {
      get().addLog({ id: `log-noscene-${Date.now()}`, timestamp: Date.now(), actorName: 'OBR Scene', kind: 'system', title: '⚠️ ยังไม่ได้เปิด Scene', body: 'กรุณาเปิดแมพ (Scene) ก่อนเสก Token ลงฉาก' });
      return;
    }
    const count = Math.max(1, Math.min(8, options.count ?? 1));
    const scale = sizeToGridCells(monster.size);
    const newTokens: SceneTokenItem[] = [];
    const newActors: Record<string, ActorSheet> = {};
    const hostedUrl = getHostedTokenUrl(monster.type, false);

    for (let i = 0; i < count; i++) {
      let hp = monster.hp;
      if (options.rollHp && monster.hpFormula) {
        hp = Math.max(1, executeAvraeCommand(monster.hpFormula).total);
      }
      const actor = monsterToActorSheet(monster, {
        hpOverride: hp,
        nameOverride: count > 1 ? `${monster.name} ${i + 1}` : monster.name,
      });
      actor.tokenUrl = monster.tokenUrl || hostedUrl;
      if (s.liveObrMode) {
        liveSpawnToken(actor, actor.tokenUrl);
        continue;
      }
      const tokId = `tok-${Date.now()}-${i}-${Math.random().toString(36).slice(2, 5)}`;
      newActors[actor.id] = actor;
      newTokens.push({
        id: tokId,
        name: actor.name,
        imageUrl: generateSvgTokenDataUrl({ name: monster.name, type: monster.type, cr: monster.cr }),
        position: { x: 640 + (i % 4) * 72, y: 120 + Math.floor(i / 4) * 78 },
        scale: { x: scale, y: scale },
        width: Math.max(46, Math.round(56 * Math.min(scale, 2.2))),
        height: Math.max(46, Math.round(56 * Math.min(scale, 2.2))),
        layer: 'CHARACTER',
        visible: true,
        locked: false,
        metadata: { actorId: actor.id, kind: 'npc', hostedTokenUrl: hostedUrl },
      });
    }

    if (!s.liveObrMode) {
      const nextTokens = [...s.tokens, ...newTokens];
      const nextActors = { ...s.actors, ...newActors };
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
      title: `เสก ${monster.name} ×${count} ลงแมพแล้ว`,
      body: `AC ${monster.ac} • Size ${monster.size} • CR ${monster.cr} • Artwork: ${hostedUrl.split('/').pop()}`,
    });
  },

  bindMonsterToToken: (tokenId, monster) => {
    const s = get();
    const { role } = currentRoleAndPlayer(s);
    if (role !== 'GM') return;
    const actor = monsterToActorSheet(monster);
    const scale = sizeToGridCells(monster.size);
    set({
      actors: { ...s.actors, [actor.id]: actor },
      tokens: s.tokens.map((t) =>
        t.id === tokenId
          ? { ...t, name: monster.name, scale: { x: scale, y: scale }, metadata: { ...t.metadata, actorId: actor.id, kind: 'npc' } }
          : t
      ),
    });
    if (s.liveObrMode) livePersistActor(tokenId, actor);
  },

  spawnVaultCharacter: (entry) => {
    const s = get();
    if (!s.sceneReady) return;
    const sheetCopy: ActorSheet = { ...entry.sheet, id: `${entry.sheet.id}-${Date.now()}`, updatedAt: Date.now() };
    const hostedUrl = getHostedTokenUrl('pc', true);
    if (s.liveObrMode) {
      liveSpawnToken(sheetCopy, hostedUrl);
      return;
    }
    const tokId = `tok-pc-${Date.now()}`;
    const tok: SceneTokenItem = {
      id: tokId,
      name: sheetCopy.name,
      imageUrl: generateSvgTokenDataUrl({ name: sheetCopy.name, type: 'pc', isPc: true, accentColor: '#38bdf8' }),
      position: { x: 470, y: 145 },
      scale: { x: 1, y: 1 },
      width: 56,
      height: 56,
      layer: 'CHARACTER',
      visible: true,
      locked: false,
      metadata: { actorId: sheetCopy.id, kind: 'pc', ownerPlayerId: sheetCopy.ownerPlayerId || 'player-aldric', hostedTokenUrl: hostedUrl },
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
      title: `นำตัวละคร ${sheetCopy.name} ลงแมพแล้ว`,
      body: `${entry.subtitle} • HP ${sheetCopy.hp}/${sheetCopy.maxHp} • AC ${sheetCopy.ac}`,
    });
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

  polymorphToken: (tokenId, form, mode) => {
    const s = get();
    const { role } = currentRoleAndPlayer(s);
    if (role !== 'GM') return;
    const tok = s.tokens.find((t) => t.id === tokenId);
    const actorId = tok?.metadata?.actorId as string | undefined;
    if (!actorId || !s.actors[actorId]) return;
    const scale = sizeToGridCells(form.size);
    const transformed = applyPolymorph(s.actors[actorId], form, mode);
    set({
      actors: { ...s.actors, [actorId]: transformed },
      tokens: s.tokens.map((t) =>
        t.id === tokenId
          ? { ...t, scale: { x: scale, y: scale }, imageUrl: generateSvgTokenDataUrl({ name: form.name, type: form.type, cr: form.cr, accentColor: '#f59e0b' }) }
          : t
      ),
    });
    if (s.liveObrMode) livePersistActor(tokenId, transformed);
    get().pushToast(tokenId, `→ ${form.name}`, 'purple');
  },

  restoreTokenForm: (tokenId) => {
    const s = get();
    const tok = s.tokens.find((t) => t.id === tokenId);
    const actorId = tok?.metadata?.actorId as string | undefined;
    if (!actorId || !s.actors[actorId]) return;
    const restored = restoreTransformation(s.actors[actorId]);
    set({
      actors: { ...s.actors, [actorId]: restored },
      tokens: s.tokens.map((t) =>
        t.id === tokenId
          ? { ...t, scale: { x: 1, y: 1 }, imageUrl: generateSvgTokenDataUrl({ name: restored.name, type: restored.kind === 'pc' ? 'pc' : restored.type, isPc: restored.kind === 'pc' }) }
          : t
      ),
    });
    if (s.liveObrMode) livePersistActor(tokenId, restored);
    get().pushToast(tokenId, 'Restored!', 'cyan');
  },

  rollAvrae: (cmd, actorTokenId) => {
    const s = get();
    const { role } = currentRoleAndPlayer(s);
    if (!canUserAct(s.settings, role)) {
      get().addLog({ id: `log-blocked-${Date.now()}`, timestamp: Date.now(), actorName: 'System', kind: 'system', title: '⏸ เกมถูก Pause อยู่', body: 'ไม่สามารถทอยเต๋าได้จนกว่า GM จะ Unpause เกม' });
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
      set((st) => ({
        logs: [...res.logs, ...st.logs].slice(0, 80),
        pendingPrompts: res.pendingPrompt ? [res.pendingPrompt, ...st.pendingPrompts] : st.pendingPrompts,
      }));
      if (s.liveObrMode && res.pendingPrompt) liveBroadcastEvent({ type: 'prompt_add', prompt: res.pendingPrompt });
      return;
    }

    const myTargets = get().getMyTargets();
    const fallbackTarget = s.tokens.find((t) => t.id !== attackerTokenId && t.metadata.kind !== atkTok?.metadata.kind);
    const targetIds = myTargets.length > 0 ? myTargets : fallbackTarget ? [fallbackTarget.id] : [];

    for (const targetId of targetIds) {
      const targetTok = s.tokens.find((t) => t.id === targetId);
      const target = targetTok ? s.actors[targetTok.metadata.actorId as string] : undefined;
      if (!target) continue;
      const { log, autoPrompts, reactionPrompts, consumedResourceIds, resetToggleIds } = resolveAttackAction(
        attacker,
        target,
        targetId,
        action,
        { attackerTokenId, mode }
      );
      if (consumedResourceIds.length > 0 || resetToggleIds.length > 0) {
        get().updateActor(attacker.id, (a) => ({
          ...a,
          resources: (a.resources || []).map((r) =>
            consumedResourceIds.includes(r.id) ? { ...r, current: Math.max(0, r.current - 1) } : r
          ),
          combatToggles: (a.combatToggles || []).map((t) =>
            resetToggleIds.includes(t.id) ? { ...t, enabled: false } : t
          ),
        }));
      }
      set((st) => ({
        latestRoll: log.roll || st.latestRoll,
        showDiceOverlay: Boolean(log.roll),
        logs: [log, ...st.logs].slice(0, 80),
        pendingPrompts: autoPrompts.length ? [...autoPrompts, ...st.pendingPrompts] : st.pendingPrompts,
        pendingReactions: reactionPrompts.length ? [...reactionPrompts, ...st.pendingReactions] : st.pendingReactions,
      }));
      if (s.liveObrMode) {
        liveBroadcastEvent({ type: 'log', entry: log });
        if (log.roll) liveBroadcastEvent({ type: 'roll', roll: log.roll });
        autoPrompts.forEach((p) => liveBroadcastEvent({ type: 'prompt_add', prompt: p }));
      }
      get().pushToast(targetId, log.attackSummary?.isCrit ? 'CRIT!' : log.attackSummary?.hit ? `HIT (${log.attackSummary.damageTotal})` : 'MISS', log.attackSummary?.hit ? 'amber' : 'cyan');
    }
  },

  applyAttackDamageFromLog: (logId, factor = 1) => {
    const log = get().logs.find((l) => l.id === logId);
    if (!log?.attackSummary || log.attackSummary.applied) return;
    const dmg = Math.floor(log.attackSummary.damageTotal * factor);
    get().adjustTokenHp(log.attackSummary.targetTokenId, -dmg, log.attackSummary.damageType);
    set((s) => ({
      logs: s.logs.map((l) =>
        l.id === logId && l.attackSummary ? { ...l, attackSummary: { ...l.attackSummary, applied: true } } : l
      ),
    }));
  },

  castTokenSpell: (casterTokenId, spell, slotLevel) => {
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
        get().updateActor(caster.id, (a) => ({
          ...a,
          spellSlots: a.spellSlots.map((p) => (p.level === useLevel && p.current > 0 ? { ...p, current: p.current - 1 } : p)),
        }));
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
    if (targetIds.length === 0) {
      targetIds =
        spell.healDice || spell.grantsEffect
          ? [casterTokenId]
          : s.tokens.filter((t) => t.metadata.kind === 'npc').map((t) => t.id).slice(0, 2);
    }
    if (spell.aoe && targetIds.length > 0) {
      const firstTok = s.tokens.find((t) => t.id === targetIds[0]);
      get().placeAoeTemplate(spell.aoe.shape, spell.aoe.sizeFt, spell.name, firstTok?.position);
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
    set((st) => ({
      latestRoll: res.logs[0]?.roll || st.latestRoll,
      showDiceOverlay: Boolean(res.logs[0]?.roll),
      logs: [...res.logs, ...st.logs].slice(0, 80),
      pendingPrompts: res.pendingPrompt ? [res.pendingPrompt, ...st.pendingPrompts] : st.pendingPrompts,
    }));
    if (s.liveObrMode && res.pendingPrompt) liveBroadcastEvent({ type: 'prompt_add', prompt: res.pendingPrompt });
  },

  rollPromptTarget: (promptId, targetTokenId) => {
    const { pendingPrompts, tokens, actors, liveObrMode } = get();
    const prompt = pendingPrompts.find((p) => p.id === promptId);
    if (!prompt) return;
    const tok = tokens.find((t) => t.id === targetTokenId);
    const actor = tok ? actors[tok.metadata.actorId as string] : undefined;
    if (!actor) return;
    const updated = rollTargetInPrompt(prompt, targetTokenId, actor);
    set((s) => ({ pendingPrompts: s.pendingPrompts.map((p) => (p.id === promptId ? updated : p)) }));
    if (liveObrMode) liveBroadcastEvent({ type: 'prompt_update', prompt: updated });
    const tRes = updated.targets.find((t) => t.tokenId === targetTokenId);
    if (tRes) get().pushToast(targetTokenId, tRes.passed ? 'PASS!' : 'FAIL!', tRes.passed ? 'green' : 'red');
  },

  rollAllPromptTargets: (promptId) => {
    const prompt = get().pendingPrompts.find((p) => p.id === promptId);
    if (!prompt) return;
    for (const t of prompt.targets) {
      if (!t.rolled) get().rollPromptTarget(promptId, t.tokenId);
    }
  },

  applyPromptResults: (promptId) => {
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
  },

  dismissPrompt: (promptId) => {
    set((s) => ({ pendingPrompts: s.pendingPrompts.filter((p) => p.id !== promptId) }));
    if (get().liveObrMode) liveBroadcastEvent({ type: 'prompt_dismiss', promptId });
  },

  placeAoeTemplate: (shape, sizeFt, label, origin) => {
    const s = get();
    const center = origin || { x: 750, y: 270 };
    const radiusPx = Math.max(55, (sizeFt / 5) * 32);
    const affected = s.tokens
      .filter((t) => Math.hypot(t.position.x - center.x, t.position.y - center.y) <= radiusPx + 24)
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
    if (s.liveObrMode) livePlaceAoeTemplate(tpl);
    return affected;
  },

  clearAoeTemplates: () => {
    set({ aoeTemplates: [] });
    if (get().liveObrMode) liveClearAoeTemplates();
  },

  rollInitiativeAll: () => {
    const s = get();
    const order = s.tokens
      .map((t) => {
        const a = s.actors[t.metadata.actorId as string];
        const dexMod = a ? Math.floor((a.abilities.dex - 10) / 2) : 0;
        const initMod = a ? getInitiativeModifier(a) : 0;
        return { tokenId: t.id, name: t.name, initiative: Math.floor(Math.random() * 20) + 1 + initMod, dexMod };
      })
      .sort((a, b) => b.initiative - a.initiative || b.dexMod - a.dexMod);
    const nextCombat = { ...s.combat, active: true, round: 1, turnIndex: 0, order };
    set({
      combat: nextCombat,
      obrStats: computeStats(s.settings, nextCombat, s.tokens, s.actors, s.perspective, s.obrStats.batchWriteCount, s.settings.lockedBeforePause, true),
    });
    if (s.liveObrMode) livePersistSceneCombat({ combat: nextCombat, lockedBeforePause: s.settings.lockedBeforePause });
    get().addLog({ id: `log-init-${Date.now()}`, timestamp: Date.now(), actorName: 'Initiative Tracker', kind: 'system', title: 'ทอย Initiative ทั้งหมดแล้ว!', body: order.map((o, i) => `${i + 1}. ${o.name} (${o.initiative})`).join(' • ') });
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
      get().updateActor(prevActor.id, () => tickActiveEffectsRound(endRes.updatedActor));
    }
    if (nextActor && nextTok) {
      const startRes = buildTurnTransitionChecks(nextActor, nextTok.id, 'start_of_turn');
      newPrompts.push(...startRes.prompts);
      recharged.push(...startRes.rechargedActions);
      get().updateActor(nextActor.id, () => resetActorResources(startRes.updatedActor, 'turn'));
    }

    const nextCombat = { ...s.combat, round: nextRound, turnIndex: nextIdx };
    set((st) => ({
      combat: nextCombat,
      pendingPrompts: [...newPrompts, ...st.pendingPrompts],
      obrStats: computeStats(st.settings, nextCombat, st.tokens, st.actors, st.perspective, st.obrStats.batchWriteCount, st.settings.lockedBeforePause, true),
    }));
    if (s.liveObrMode) {
      livePersistSceneCombat({ combat: nextCombat, lockedBeforePause: s.settings.lockedBeforePause });
      newPrompts.forEach((p) => liveBroadcastEvent({ type: 'prompt_add', prompt: p }));
    }
    get().addLog({
      id: `log-turn-${Date.now()}`,
      timestamp: Date.now(),
      actorName: nextEntry.name,
      kind: 'system',
      title: `Round ${nextRound} — เทิร์นของ ${nextEntry.name}`,
      body: [recharged.length ? `Recharge สำเร็จ: ${recharged.join(', ')}` : '', newPrompts.length ? `Auto Check/Save: ${newPrompts.map((p) => p.title).join(', ')}` : ''].filter(Boolean).join(' • ') || 'เริ่มเทิร์นใหม่',
    });
  },

  shortRestAll: () => {
    set((s) => {
      const nextActors: Record<string, ActorSheet> = {};
      for (const [id, a] of Object.entries(s.actors)) {
        if (a.kind !== 'pc') { nextActors[id] = a; continue; }
        const heal = Math.floor(a.hitDice.die / 2) + 1 + Math.floor((a.abilities.con - 10) / 2);
        const isWarlock = a.classes.some((c) => c.className === 'Warlock');
        const restored = resetActorResources(a, 'short_rest');
        nextActors[id] = {
          ...restored,
          hp: Math.min(a.maxHp, a.hp + Math.max(1, heal)),
          spellSlots: isWarlock ? a.spellSlots.map((p) => ({ ...p, current: p.max })) : a.spellSlots,
        };
      }
      return { actors: nextActors };
    });
    get().addLog({ id: `log-sr-${Date.now()}`, timestamp: Date.now(), actorName: 'Party', kind: 'heal', title: 'Short Rest เสร็จสิ้น', body: 'ฟื้นฟู HP เบื้องต้น, รีเซ็ต Resource แบบ Short Rest และ Pact Magic ของ Warlock' });
  },

  longRestAll: () => {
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
    get().addLog({ id: `log-lr-${Date.now()}`, timestamp: Date.now(), actorName: 'Party', kind: 'heal', title: 'Long Rest เสร็จสิ้น', body: 'ฟื้นฟู HP เต็ม, ล้าง Temp HP, รีเซ็ต Spell Slots, Resources & Charges ทั้งหมด' });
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
        get().pushToast(tokenId, `${pool.name} หมดแล้ว!`, 'amber');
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
      set((st) => ({
        logs: [...res.logs, ...st.logs].slice(0, 80),
        pendingPrompts: res.pendingPrompt ? [res.pendingPrompt, ...st.pendingPrompts] : st.pendingPrompts,
      }));
      if (s.liveObrMode && res.pendingPrompt) liveBroadcastEvent({ type: 'prompt_add', prompt: res.pendingPrompt });
      get().pushToast(tokenId, `${action.name}!`, 'amber');
      return;
    }

    if (action.healDice) {
      const roll = rollDiceExpression(action.healDice, { label: action.name, actorName: actor.name, actorId: actor.id });
      const targetId = get().getMyTargets()[0] || tokenId;
      get().adjustTokenHp(targetId, roll.total);
      set((st) => ({ latestRoll: roll, showDiceOverlay: true, logs: [{ id: `log-hres-${Date.now()}`, timestamp: Date.now(), actorName: actor.name, actorTokenId: tokenId, kind: 'heal' as const, title: `${actor.name} ใช้ ${action.name}`, body: `ฟื้นฟู ${roll.total} HP`, roll }, ...st.logs].slice(0, 80) }));
      return;
    }

    if (action.tempHpDice) {
      const gained = /^\d+$/.test(action.tempHpDice.trim())
        ? Number(action.tempHpDice.trim())
        : rollDiceExpression(action.tempHpDice, { label: action.name, actorName: actor.name, actorId: actor.id }).total;
      get().updateActor(actor.id, (a) => ({ ...a, tempHp: Math.max(a.tempHp, gained), updatedAt: Date.now() }));
      get().pushToast(tokenId, `+${gained} Temp HP`, 'cyan');
      get().addLog({ id: `log-thp-${Date.now()}`, timestamp: Date.now(), actorName: actor.name, actorTokenId: tokenId, kind: 'system', title: `${actor.name} ใช้ ${action.name}`, body: `ได้รับ Temporary HP +${gained}` });
      return;
    }

    if (action.damageDice) {
      const roll = rollDiceExpression(action.damageDice, { label: action.name, actorName: actor.name, actorId: actor.id });
      set((st) => ({ latestRoll: roll, showDiceOverlay: true, logs: [{ id: `log-dres-${Date.now()}`, timestamp: Date.now(), actorName: actor.name, actorTokenId: tokenId, kind: 'damage' as const, title: `${actor.name} ใช้ ${action.name}`, body: `โบนัสความเสียหาย ${roll.total} ${action.damageType || ''}`, roll }, ...st.logs].slice(0, 80) }));
      return;
    }

    get().pushToast(tokenId, `ใช้ ${action.name}`, 'cyan');
    get().addLog({ id: `log-act-${Date.now()}`, timestamp: Date.now(), actorName: actor.name, actorTokenId: tokenId, kind: 'system', title: `${actor.name} ใช้ ${action.name}`, body: action.description });
  },

  resolveReactionPrompt: (promptId, accept) => {
    const s = get();
    const rxn = s.pendingReactions.find((r) => r.id === promptId);
    if (!rxn || rxn.resolved) return;

    set((st) => ({
      pendingReactions: st.pendingReactions.map((r) => (r.id === promptId ? { ...r, resolved: true } : r)),
    }));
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
        title: `${actor.name} ใช้ Relentless Endurance!`,
        body: 'ต้านทานความตาย — HP คงอยู่ที่ 1 HP และล้างสถานะ Unconscious',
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
      get().pushToast(rxn.tokenId, `ลดดาเมจ ${prevented}!`, 'green');
      get().addLog({
        id: `log-stn-${Date.now()}`,
        timestamp: Date.now(),
        actorName: actor.name,
        actorTokenId: rxn.tokenId,
        kind: 'heal',
        title: `${actor.name} ใช้ Stone's Endurance!`,
        body: `ทอยลดความเสียหาย ${expr} = ${roll.total} (ฟื้นคืน ${prevented} HP)`,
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
        title: `${actor.name} ใช้ Halfling Lucky (Reroll)!`,
        body: `ผลเก่า ${rxn.rollContext.originalRollTotal} → ผลใหม่ ${roll.total} (${rxn.rollContext.expr})`,
        roll,
      });
    }
  },

  grantSpellToActor: (actorId, spell) => {
    if (currentRoleAndPlayer(get()).role !== 'GM') return;
    get().updateActor(actorId, (a) => grantSpellAsDm(a, spell, { alwaysPrepared: true, freeUsesMax: spell.level > 0 ? 1 : undefined }));
    get().addLog({ id: `log-gsp-${Date.now()}`, timestamp: Date.now(), actorName: 'GM Grant', kind: 'system', title: `DM มอบคาถา ${spell.name} (ไม่สนคลาส)`, body: `มอบให้กับ ${get().actors[actorId]?.name || actorId} พร้อมเตรียมใช้งานทันที` });
  },

  grantFeatToActor: (actorId, feat) => {
    if (currentRoleAndPlayer(get()).role !== 'GM') return;
    get().updateActor(actorId, (a) => applyFeatToActor(a, feat, { grantedByDm: true }));
    get().addLog({ id: `log-gft-${Date.now()}`, timestamp: Date.now(), actorName: 'GM Grant', kind: 'system', title: `DM มอบ Feat ${feat.name} (ข้าม Prerequisite)`, body: `มอบให้กับ ${get().actors[actorId]?.name || actorId} และคำนวณโบนัสเรียบร้อยแล้ว` });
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
