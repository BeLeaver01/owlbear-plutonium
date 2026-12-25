import { create } from 'zustand';
import type {
  ActiveAoeTemplate,
  ActorSheet,
  AnyEntity5e,
  CombatLogEntry,
  CombatState,
  FloatingToast,
  JournalEntry,
  PendingCheckPrompt,
  PlayerVisibilityMode,
  RoomSettings,
  RulesetMode,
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
import { DEFAULT_COMBAT_STATE, DEFAULT_ROOM_SETTINGS } from '../obr/metadata';
import { togglePauseState, canUserAct } from '../obr/pauseManager';
import { generateSvgTokenDataUrl, sizeToGridCells } from '../obr/svgTokenGenerator';
import { monsterToActorSheet, applyPolymorph, restoreTransformation } from '../rules/characterBuilders';
import { SRD_MONSTERS, SRD_SPELLS, SRD_ITEMS, SRD_FEATS } from '../data/srd';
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
import { executeAvraeCommand } from '../features/dice/avraeParser';
import { getInitiativeModifier } from '../rules/actorMath';
import { item5eToInventory, recalculateActorAc } from '../rules/inventoryEngine';
import { spellToActorEntry, grantSpellAsDm, getSpellSlotsForClassLevels } from '../rules/spellClassRules';
import { applyFeatToActor } from '../rules/featPrereqRules';
import { saveCharacterToVault, deleteCharacterFromVault, ensureSeeded, listVaultCharacters, listJournals, saveJournal } from '../data/db';

export type ActivePerspective = 'GM' | 'player-aldric' | 'player-lyra';
export type ModalTab = 'compendium' | 'charactermancer' | 'vault' | 'blocklist' | 'dm_tools' | 'settings';

function createInitialDemoEncounter() {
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
      {
        id: 'act-ald-multi',
        name: 'Extra Attack (2× Longsword)',
        category: 'action',
        multiattackRefs: ['+1 Longsword', '+1 Longsword'],
        description: 'โจมตีด้วย +1 Longsword 2 ครั้ง (Auto-Roll Multiattack)',
      },
      {
        id: 'act-ald-sword',
        name: '+1 Longsword',
        category: 'action',
        attackBonus: 8,
        attackType: 'melee',
        reachOrRange: '5 ft',
        damageDice: '1d8+5',
        damageType: 'slashing',
        description: '+8 to hit, 1d8+5 slashing (+1 Magic)',
      },
      {
        id: 'act-ald-smite',
        name: 'Divine Smite',
        category: 'bonus',
        attackBonus: 8,
        attackType: 'melee',
        damageDice: '2d8',
        damageType: 'radiant',
        description: 'เสริมพลังศักดิ์สิทธิ์ +2d8 Radiant เมื่อโจมตีโดน',
      },
      {
        id: 'act-ald-shove',
        name: 'Shield Bash (Shove)',
        category: 'action',
        attackBonus: 8,
        attackType: 'melee',
        damageDice: '1d4+4',
        damageType: 'bludgeoning',
        autoTriggers: [
          {
            id: 'trig-shield-bash',
            name: 'Topple (Shield Bash)',
            timing: 'on_hit',
            checkType: 'save',
            ability: 'str',
            dc: 15,
            conditionOnFail: 'Prone',
            notes: 'ล้ม Prone หาก STR Save ไม่ผ่าน',
          },
        ],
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

  const lyra: ActorSheet = {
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
  const warCaster = SRD_FEATS.find((f) => f.id === 'feat-war-caster-2014')!;
  const lyraWithFeat = applyFeatToActor(lyra, warCaster);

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

  const goblinDef = SRD_MONSTERS.find((m) => m.name === 'Goblin Boss')!;
  const goblin = monsterToActorSheet(goblinDef, { hpOverride: 14 });
  goblin.id = 'actor-goblin-boss';
  goblin.conditions = [{ name: 'Prone' }];

  const wolfDef = SRD_MONSTERS.find((m) => m.name === 'Dire Wolf')!;
  const wolf = monsterToActorSheet(wolfDef);
  wolf.id = 'actor-dire-wolf';

  const dragonDef = SRD_MONSTERS.find((m) => m.name === 'Young Red Dragon')!;
  const dragon = monsterToActorSheet(dragonDef, { hpOverride: 112 });
  dragon.id = 'actor-dragon';

  const tokens: SceneTokenItem[] = [
    { id: 'tok-aldric', name: 'Aldric', imageUrl: generateSvgTokenDataUrl({ name: 'Aldric', type: 'pc', isPc: true, accentColor: '#38bdf8' }), position: { x: 470, y: 215 }, scale: { x: 1, y: 1 }, width: 58, height: 58, layer: 'CHARACTER', visible: true, locked: false, metadata: { actorId: aldric.id, kind: 'pc', ownerPlayerId: 'player-aldric' } },
    { id: 'tok-lyra', name: 'Lyra', imageUrl: generateSvgTokenDataUrl({ name: 'Lyra', type: 'pc', isPc: true, accentColor: '#a855f7' }), position: { x: 455, y: 365 }, scale: { x: 1, y: 1 }, width: 58, height: 58, layer: 'CHARACTER', visible: true, locked: false, metadata: { actorId: lyraWithFeat.id, kind: 'pc', ownerPlayerId: 'player-lyra' } },
    { id: 'tok-vex', name: 'Vex', imageUrl: generateSvgTokenDataUrl({ name: 'Vex', type: 'pc', isPc: true, accentColor: '#22c55e' }), position: { x: 565, y: 425 }, scale: { x: 1, y: 1 }, width: 58, height: 58, layer: 'CHARACTER', visible: true, locked: false, metadata: { actorId: vex.id, kind: 'pc', ownerPlayerId: 'player-aldric' } },
    { id: 'tok-goblin', name: 'Goblin Boss', imageUrl: generateSvgTokenDataUrl({ name: 'Goblin Boss', type: 'Fey', cr: '1' }), position: { x: 760, y: 195 }, scale: { x: 1, y: 1 }, width: 58, height: 58, layer: 'CHARACTER', visible: true, locked: false, metadata: { actorId: goblin.id, kind: 'npc' } },
    { id: 'tok-wolf', name: 'Dire Wolf', imageUrl: generateSvgTokenDataUrl({ name: 'Dire Wolf', type: 'Beast', cr: '1' }), position: { x: 745, y: 350 }, scale: { x: 2, y: 2 }, width: 82, height: 82, layer: 'CHARACTER', visible: true, locked: false, metadata: { actorId: wolf.id, kind: 'npc' } },
    { id: 'tok-dragon', name: 'Young Red Dragon', imageUrl: generateSvgTokenDataUrl({ name: 'Red Dragon', type: 'Dragon', cr: '10' }), position: { x: 965, y: 255 }, scale: { x: 2, y: 2 }, width: 102, height: 102, layer: 'CHARACTER', visible: true, locked: false, metadata: { actorId: dragon.id, kind: 'npc' } },
  ];

  const actors: Record<string, ActorSheet> = {
    [aldric.id]: aldric,
    [lyraWithFeat.id]: lyraWithFeat,
    [vex.id]: vex,
    [goblin.id]: goblin,
    [wolf.id]: wolf,
    [dragon.id]: dragon,
  };

  const combat: CombatState = {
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
  };

  return { tokens, actors, combat };
}

interface AppState {
  initialized: boolean;
  perspective: ActivePerspective;
  settings: RoomSettings;
  tokens: SceneTokenItem[];
  actors: Record<string, ActorSheet>;
  combat: CombatState;
  logs: CombatLogEntry[];
  pendingPrompts: PendingCheckPrompt[];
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

const initial = createInitialDemoEncounter();

export const useAppStore = create<AppState>((set, get) => ({
  initialized: false,
  perspective: 'GM',
  settings: DEFAULT_ROOM_SETTINGS,
  tokens: initial.tokens,
  actors: initial.actors,
  combat: initial.combat,
  logs: [
    {
      id: 'log-welcome',
      timestamp: Date.now(),
      actorName: 'Plutonium OBR',
      kind: 'system',
      title: 'Pretend Room พร้อมใช้งาน!',
      body: 'ลองคลิกที่ Token บนแมพ หรือเปิด Action Popover เพื่อทดสอบ Attack + Auto Save/Check, AoE Fireball, Virtual Dice (Avrae), Charactermancer และ Pause เกมได้เลย',
    },
  ],
  pendingPrompts: [],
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
    const [vaultEntries, journals] = await Promise.all([
      listVaultCharacters(),
      listJournals(),
    ]);
    // Seed starter PCs into vault if empty so Character Vault showcases immediately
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
      for (const e of seedEntries) {
        await saveCharacterToVault(e);
      }
      set({ vaultEntries: seedEntries, journals, initialized: true });
      return;
    }
    set({ vaultEntries, journals, initialized: true });
  },

  bumpEntitiesVersion: () => set((s) => ({ entitiesVersion: s.entitiesVersion + 1 })),
  setPerspective: (perspective) => set({ perspective }),
  updateSettings: (patch) => set((s) => ({ settings: { ...s.settings, ...patch } })),

  togglePause: () => {
    const { perspective, settings, tokens } = get();
    if (perspective !== 'GM') return;
    const res = togglePauseState(settings, tokens, 'GM');
    set({ settings: res.settings, tokens: res.tokens });
    get().addLog({
      id: `log-pause-${Date.now()}`,
      timestamp: Date.now(),
      actorName: 'GM',
      kind: 'system',
      title: res.settings.paused ? '⏸ เกมถูก Pause (Freeze Players)' : '▶️ ดำเนินเกมต่อ (Unpaused)',
      body: res.settings.paused
        ? 'ล็อก Token ผู้เล่นทั้งหมดและระงับการทอยเต๋า/แก้ไข Sheet ฝั่งผู้เล่นชั่วคราว (GM ยังควบคุมได้เต็มที่)'
        : 'ปลดล็อก Token ผู้เล่นกลับสู่สถานะเดิมเรียบร้อยแล้ว',
    });
  },

  setActiveSheetTokenId: (activeSheetTokenId) => set({ activeSheetTokenId }),
  setActiveModalTab: (activeModalTab) => set({ activeModalTab }),
  setPolymorphTokenId: (polymorphTokenId) => set({ polymorphTokenId }),
  dismissDiceOverlay: () => set({ showDiceOverlay: false }),

  moveToken: (tokenId, pos) => {
    const { settings, perspective, tokens } = get();
    const tok = tokens.find((t) => t.id === tokenId);
    if (!tok) return;
    const role = perspective === 'GM' ? 'GM' : 'PLAYER';
    if (!canUserAct(settings, role)) return;
    if (role === 'PLAYER' && tok.locked) return;
    set((s) => ({
      tokens: s.tokens.map((t) => (t.id === tokenId ? { ...t, position: pos } : t)),
    }));
  },

  toggleTokenTarget: (tokenId) => {
    const { perspective, combat } = get();
    const cur = combat.targetsByPlayer[perspective] || [];
    const next = cur.includes(tokenId) ? cur.filter((id) => id !== tokenId) : [...cur, tokenId];
    set({
      combat: {
        ...combat,
        targetsByPlayer: { ...combat.targetsByPlayer, [perspective]: next },
      },
    });
  },

  getMyTargets: () => {
    const { perspective, combat } = get();
    return combat.targetsByPlayer[perspective] || [];
  },

  updateActor: (actorId, updater) => {
    set((s) => {
      const existing = s.actors[actorId];
      if (!existing) return s;
      const updated = updater(existing);
      return { actors: { ...s.actors, [actorId]: updated } };
    });
  },

  adjustTokenHp: (tokenId, delta, dmgType = 'bludgeoning') => {
    const { tokens, actors } = get();
    const tok = tokens.find((t) => t.id === tokenId);
    const actorId = tok?.metadata?.actorId as string | undefined;
    if (!actorId || !actors[actorId]) return;
    const actor = actors[actorId];

    if (delta < 0) {
      const { actor: updated, calc, concentrationPrompt } = applyDamageToActor(actor, Math.abs(delta), dmgType);
      set((s) => ({
        actors: { ...s.actors, [actorId]: updated },
        pendingPrompts: concentrationPrompt
          ? [{ ...concentrationPrompt, targets: [{ ...concentrationPrompt.targets[0], tokenId }] }, ...s.pendingPrompts]
          : s.pendingPrompts,
      }));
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
      set((s) => ({ actors: { ...s.actors, [actorId]: updated } }));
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
    const count = Math.max(1, Math.min(8, options.count ?? 1));
    const scale = sizeToGridCells(monster.size);
    const newTokens: SceneTokenItem[] = [];
    const newActors: Record<string, ActorSheet> = {};
    const tokenImg = monster.tokenUrl || generateSvgTokenDataUrl({ name: monster.name, type: monster.type, cr: monster.cr });

    for (let i = 0; i < count; i++) {
      let hp = monster.hp;
      if (options.rollHp && monster.hpFormula) {
        hp = Math.max(1, executeAvraeCommand(monster.hpFormula).total);
      }
      const actor = monsterToActorSheet(monster, {
        hpOverride: hp,
        nameOverride: count > 1 ? `${monster.name} ${i + 1}` : monster.name,
      });
      const tokId = `tok-${Date.now()}-${i}-${Math.random().toString(36).slice(2, 5)}`;
      newActors[actor.id] = actor;
      newTokens.push({
        id: tokId,
        name: actor.name,
        imageUrl: generateSvgTokenDataUrl({ name: monster.name, type: monster.type, cr: monster.cr }),
        position: { x: 320 + (i % 4) * 72, y: 120 + Math.floor(i / 4) * 78 },
        scale: { x: scale, y: scale },
        width: Math.max(46, Math.round(56 * Math.min(scale, 2.2))),
        height: Math.max(46, Math.round(56 * Math.min(scale, 2.2))),
        layer: 'CHARACTER',
        visible: true,
        locked: false,
        metadata: { actorId: actor.id, kind: 'npc', mirrorImageUrl: tokenImg },
      });
    }

    set((s) => ({
      tokens: [...s.tokens, ...newTokens],
      actors: { ...s.actors, ...newActors },
    }));
    get().addLog({
      id: `log-spawn-${Date.now()}`,
      timestamp: Date.now(),
      actorName: 'Plutonium Spawner',
      kind: 'system',
      title: `เสก ${monster.name} ×${count} ลงแมพแล้ว`,
      body: `AC ${monster.ac} • Size ${monster.size} • CR ${monster.cr} (${monster.source})`,
    });
  },

  bindMonsterToToken: (tokenId, monster) => {
    const actor = monsterToActorSheet(monster);
    const scale = sizeToGridCells(monster.size);
    set((s) => ({
      actors: { ...s.actors, [actor.id]: actor },
      tokens: s.tokens.map((t) =>
        t.id === tokenId
          ? {
              ...t,
              name: monster.name,
              scale: { x: scale, y: scale },
              metadata: { ...t.metadata, actorId: actor.id, kind: 'npc' },
            }
          : t
      ),
    }));
  },

  spawnVaultCharacter: (entry) => {
    const sheetCopy: ActorSheet = { ...entry.sheet, id: `${entry.sheet.id}-${Date.now()}`, updatedAt: Date.now() };
    const tokId = `tok-pc-${Date.now()}`;
    const tok: SceneTokenItem = {
      id: tokId,
      name: sheetCopy.name,
      imageUrl: generateSvgTokenDataUrl({ name: sheetCopy.name, type: 'pc', isPc: true, accentColor: '#38bdf8' }),
      position: { x: 260, y: 180 },
      scale: { x: 1, y: 1 },
      width: 56,
      height: 56,
      layer: 'CHARACTER',
      visible: true,
      locked: false,
      metadata: { actorId: sheetCopy.id, kind: 'pc', ownerPlayerId: sheetCopy.ownerPlayerId || 'player-aldric' },
    };
    set((s) => ({
      tokens: [...s.tokens, tok],
      actors: { ...s.actors, [sheetCopy.id]: sheetCopy },
    }));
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
    const list = await listVaultCharacters();
    set({ vaultEntries: list });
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
    const tok = get().tokens.find((t) => t.id === tokenId);
    const actorId = tok?.metadata?.actorId as string | undefined;
    if (!actorId || !get().actors[actorId]) return;
    const scale = sizeToGridCells(form.size);
    set((s) => ({
      actors: { ...s.actors, [actorId]: applyPolymorph(s.actors[actorId], form, mode) },
      tokens: s.tokens.map((t) =>
        t.id === tokenId
          ? {
              ...t,
              scale: { x: scale, y: scale },
              imageUrl: generateSvgTokenDataUrl({ name: form.name, type: form.type, cr: form.cr, accentColor: '#f59e0b' }),
            }
          : t
      ),
    }));
    get().pushToast(tokenId, `→ ${form.name}`, 'purple');
  },

  restoreTokenForm: (tokenId) => {
    const tok = get().tokens.find((t) => t.id === tokenId);
    const actorId = tok?.metadata?.actorId as string | undefined;
    if (!actorId || !get().actors[actorId]) return;
    const restored = restoreTransformation(get().actors[actorId]);
    set((s) => ({
      actors: { ...s.actors, [actorId]: restored },
      tokens: s.tokens.map((t) =>
        t.id === tokenId
          ? {
              ...t,
              scale: { x: 1, y: 1 },
              imageUrl: generateSvgTokenDataUrl({ name: restored.name, type: restored.kind === 'pc' ? 'pc' : restored.type, isPc: restored.kind === 'pc' }),
            }
          : t
      ),
    }));
    get().pushToast(tokenId, 'Restored!', 'cyan');
  },

  rollAvrae: (cmd, actorTokenId) => {
    const { settings, perspective, tokens, actors } = get();
    if (!canUserAct(settings, perspective === 'GM' ? 'GM' : 'PLAYER')) {
      get().addLog({
        id: `log-blocked-${Date.now()}`,
        timestamp: Date.now(),
        actorName: 'System',
        kind: 'system',
        title: '⏸ เกมถูก Pause อยู่',
        body: 'ไม่สามารถทอยเต๋าได้จนกว่า GM จะ Unpause เกม',
      });
      return null;
    }
    const tok = actorTokenId ? tokens.find((t) => t.id === actorTokenId) : undefined;
    const actor = tok ? actors[tok.metadata.actorId as string] : undefined;
    const roll = executeAvraeCommand(cmd, actor);
    set({ latestRoll: roll, showDiceOverlay: true });
    get().addLog({
      id: `log-roll-${Date.now()}`,
      timestamp: Date.now(),
      actorName: actor?.name || (perspective === 'GM' ? 'GM' : perspective),
      actorTokenId,
      kind: 'dice',
      title: roll.label,
      body: `${roll.breakdownText} = **${roll.total}**${typeof roll.dc === 'number' ? ` • ${roll.passed ? 'PASS ✅' : 'FAIL ❌'} (DC ${roll.dc})` : ''}`,
      roll,
    });
    return roll;
  },

  rollTokenAttack: (attackerTokenId, action, mode = 'normal') => {
    const { settings, perspective, tokens, actors } = get();
    if (!canUserAct(settings, perspective === 'GM' ? 'GM' : 'PLAYER')) return;
    const atkTok = tokens.find((t) => t.id === attackerTokenId);
    const attacker = atkTok ? actors[atkTok.metadata.actorId as string] : undefined;
    if (!attacker) return;

    // Multiattack Auto-Roller!
    if (action.multiattackRefs && action.multiattackRefs.length > 0) {
      action.multiattackRefs.forEach((refName) => {
        const sub = attacker.actions.find((a) => a.name.toLowerCase() === refName.toLowerCase());
        if (sub) get().rollTokenAttack(attackerTokenId, sub, mode);
      });
      return;
    }

    // Save-only monster action (like Dragon Breath / Frightful Presence)
    if (action.saveAbility && !action.attackBonus) {
      const targetIds = get().getMyTargets();
      const targets = (targetIds.length ? targetIds : tokens.filter((t) => t.id !== attackerTokenId).map((t) => t.id))
        .map((id) => {
          const t = tokens.find((tk) => tk.id === id);
          const a = t ? actors[t.metadata.actorId as string] : undefined;
          return t && a ? { tokenId: t.id, actor: a } : null;
        })
        .filter(Boolean) as { tokenId: string; actor: ActorSheet }[];

      if (action.aoe) {
        get().placeAoeTemplate(action.aoe.shape, action.aoe.sizeFt, action.name, atkTok?.position);
      }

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
      const res = resolveSpellCast(attacker, spellLike, targets, { casterTokenId: attackerTokenId });
      // Override DC to monster's exact saveDc
      if (res.pendingPrompt && action.saveDc) {
        res.pendingPrompt.dc = action.saveDc;
        res.pendingPrompt.title = `${action.name} (DC ${action.saveDc} ${action.saveAbility.toUpperCase()} Save)`;
        res.pendingPrompt.targets = res.pendingPrompt.targets.map((pt) => ({ ...pt, dc: action.saveDc! }));
      }
      if (action.uses && action.uses.current > 0) {
        get().updateActor(attacker.id, (a) => ({
          ...a,
          actions: a.actions.map((act) =>
            act.id === action.id && act.uses ? { ...act, uses: { ...act.uses, current: act.uses.current - 1 } } : act
          ),
        }));
      }
      set((s) => ({
        logs: [...res.logs, ...s.logs].slice(0, 80),
        pendingPrompts: res.pendingPrompt ? [res.pendingPrompt, ...s.pendingPrompts] : s.pendingPrompts,
      }));
      return;
    }

    const myTargets = get().getMyTargets();
    const fallbackTarget = tokens.find((t) => t.id !== attackerTokenId && t.metadata.kind !== atkTok?.metadata.kind);
    const targetIds = myTargets.length > 0 ? myTargets : fallbackTarget ? [fallbackTarget.id] : [];

    for (const targetId of targetIds) {
      const targetTok = tokens.find((t) => t.id === targetId);
      const target = targetTok ? actors[targetTok.metadata.actorId as string] : undefined;
      if (!target) continue;

      const { log, autoPrompts } = resolveAttackAction(attacker, target, targetId, action, {
        attackerTokenId,
        mode,
      });

      set((s) => ({
        latestRoll: log.roll || s.latestRoll,
        showDiceOverlay: Boolean(log.roll),
        logs: [log, ...s.logs].slice(0, 80),
        pendingPrompts: autoPrompts.length ? [...autoPrompts, ...s.pendingPrompts] : s.pendingPrompts,
      }));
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
        l.id === logId && l.attackSummary
          ? { ...l, attackSummary: { ...l.attackSummary, applied: true } }
          : l
      ),
    }));
  },

  castTokenSpell: (casterTokenId, spell, slotLevel) => {
    const { settings, perspective, tokens, actors } = get();
    if (!canUserAct(settings, perspective === 'GM' ? 'GM' : 'PLAYER')) return;
    const cTok = tokens.find((t) => t.id === casterTokenId);
    const caster = cTok ? actors[cTok.metadata.actorId as string] : undefined;
    if (!caster) return;

    // Spend spell slot if leveled & not free DM use
    const useLevel = slotLevel ?? spell.level;
    if (useLevel > 0) {
      if (spell.freeUsesCurrent && spell.freeUsesCurrent > 0) {
        get().updateActor(caster.id, (a) => ({
          ...a,
          spells: a.spells.map((sp) =>
            sp.spellId === spell.spellId ? { ...sp, freeUsesCurrent: (sp.freeUsesCurrent || 1) - 1 } : sp
          ),
        }));
      } else {
        get().updateActor(caster.id, (a) => ({
          ...a,
          spellSlots: a.spellSlots.map((p) =>
            p.level === useLevel && p.current > 0 ? { ...p, current: p.current - 1 } : p
          ),
        }));
      }
    }

    if (spell.concentration) {
      get().updateActor(caster.id, (a) => ({ ...a, concentratingOn: { spellName: spell.name } }));
    }

    let targetIds = get().getMyTargets();
    if (targetIds.length === 0) {
      targetIds = spell.healDice ? [casterTokenId] : tokens.filter((t) => t.metadata.kind === 'npc').map((t) => t.id).slice(0, 2);
    }

    if (spell.aoe && targetIds.length > 0) {
      const firstTok = tokens.find((t) => t.id === targetIds[0]);
      get().placeAoeTemplate(spell.aoe.shape, spell.aoe.sizeFt, spell.name, firstTok?.position);
    }

    const targets = targetIds
      .map((id) => {
        const t = tokens.find((tk) => tk.id === id);
        const a = t ? actors[t.metadata.actorId as string] : undefined;
        return t && a ? { tokenId: t.id, actor: a } : null;
      })
      .filter(Boolean) as { tokenId: string; actor: ActorSheet }[];

    const res = resolveSpellCast(caster, spell, targets, { casterTokenId, slotLevel: useLevel });

    // Apply healing directly
    if (spell.healDice && res.logs[0]?.roll) {
      const amount = res.logs[0].roll.total;
      targets.forEach((t) => get().adjustTokenHp(t.tokenId, amount));
    }

    set((s) => ({
      latestRoll: res.logs[0]?.roll || s.latestRoll,
      showDiceOverlay: Boolean(res.logs[0]?.roll),
      logs: [...res.logs, ...s.logs].slice(0, 80),
      pendingPrompts: res.pendingPrompt ? [res.pendingPrompt, ...s.pendingPrompts] : s.pendingPrompts,
    }));
  },

  rollPromptTarget: (promptId, targetTokenId) => {
    const { pendingPrompts, tokens, actors } = get();
    const prompt = pendingPrompts.find((p) => p.id === promptId);
    if (!prompt) return;
    const tok = tokens.find((t) => t.id === targetTokenId);
    const actor = tok ? actors[tok.metadata.actorId as string] : undefined;
    if (!actor) return;

    const updated = rollTargetInPrompt(prompt, targetTokenId, actor);
    set((s) => ({
      pendingPrompts: s.pendingPrompts.map((p) => (p.id === promptId ? updated : p)),
    }));
    const tRes = updated.targets.find((t) => t.tokenId === targetTokenId);
    if (tRes) {
      get().pushToast(targetTokenId, tRes.passed ? 'PASS!' : 'FAIL!', tRes.passed ? 'green' : 'red');
    }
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
          get().updateActor(actorId, (a) => ({ ...a, concentratingOn: undefined }));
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
        p.id === promptId
          ? { ...p, resolved: true, targets: p.targets.map((t) => ({ ...t, applied: true })) }
          : p
      ),
    }));
  },

  dismissPrompt: (promptId) => {
    set((s) => ({ pendingPrompts: s.pendingPrompts.filter((p) => p.id !== promptId) }));
  },

  placeAoeTemplate: (shape, sizeFt, label, origin) => {
    const { tokens } = get();
    const center = origin || { x: 455, y: 270 };
    const radiusPx = Math.max(55, (sizeFt / 5) * 32);
    const affected = tokens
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
    set((s) => ({ aoeTemplates: [...s.aoeTemplates.slice(-1), tpl] }));
    return affected;
  },

  clearAoeTemplates: () => set({ aoeTemplates: [] }),

  rollInitiativeAll: () => {
    const { tokens, actors } = get();
    const order = tokens
      .map((t) => {
        const a = actors[t.metadata.actorId as string];
        const dexMod = a ? Math.floor((a.abilities.dex - 10) / 2) : 0;
        const initMod = a ? getInitiativeModifier(a) : 0;
        const rolled = Math.floor(Math.random() * 20) + 1 + initMod;
        return { tokenId: t.id, name: t.name, initiative: rolled, dexMod };
      })
      .sort((a, b) => b.initiative - a.initiative || b.dexMod - a.dexMod);

    set((s) => ({ combat: { ...s.combat, active: true, round: 1, turnIndex: 0, order } }));
    get().addLog({
      id: `log-init-${Date.now()}`,
      timestamp: Date.now(),
      actorName: 'Initiative Tracker',
      kind: 'system',
      title: 'ทอย Initiative ทั้งหมดแล้ว!',
      body: order.map((o, i) => `${i + 1}. ${o.name} (${o.initiative})`).join(' • '),
    });
  },

  nextTurn: () => {
    const { combat, tokens, actors } = get();
    if (combat.order.length === 0) return;

    const prevEntry = combat.order[combat.turnIndex];
    const prevTok = tokens.find((t) => t.id === prevEntry?.tokenId);
    const prevActor = prevTok ? actors[prevTok.metadata.actorId as string] : undefined;

    const nextIdx = (combat.turnIndex + 1) % combat.order.length;
    const nextRound = nextIdx === 0 ? combat.round + 1 : combat.round;
    const nextEntry = combat.order[nextIdx];
    const nextTok = tokens.find((t) => t.id === nextEntry?.tokenId);
    const nextActor = nextTok ? actors[nextTok.metadata.actorId as string] : undefined;

    const newPrompts: PendingCheckPrompt[] = [];
    const recharged: string[] = [];

    if (prevActor && prevTok) {
      const endRes = buildTurnTransitionChecks(prevActor, prevTok.id, 'end_of_turn');
      newPrompts.push(...endRes.prompts);
      get().updateActor(prevActor.id, () => endRes.updatedActor);
    }
    if (nextActor && nextTok) {
      const startRes = buildTurnTransitionChecks(nextActor, nextTok.id, 'start_of_turn');
      newPrompts.push(...startRes.prompts);
      recharged.push(...startRes.rechargedActions);
      get().updateActor(nextActor.id, () => startRes.updatedActor);
    }

    set((s) => ({
      combat: { ...s.combat, round: nextRound, turnIndex: nextIdx },
      pendingPrompts: [...newPrompts, ...s.pendingPrompts],
    }));

    get().addLog({
      id: `log-turn-${Date.now()}`,
      timestamp: Date.now(),
      actorName: nextEntry.name,
      kind: 'system',
      title: `Round ${nextRound} — เทิร์นของ ${nextEntry.name}`,
      body: [
        recharged.length ? `Recharge สำเร็จ: ${recharged.join(', ')}` : '',
        newPrompts.length ? `Auto Check/Save: ${newPrompts.map((p) => p.title).join(', ')}` : '',
      ]
        .filter(Boolean)
        .join(' • ') || 'เริ่มเทิร์นใหม่',
    });
  },

  shortRestAll: () => {
    set((s) => {
      const nextActors: Record<string, ActorSheet> = {};
      for (const [id, a] of Object.entries(s.actors)) {
        if (a.kind !== 'pc') {
          nextActors[id] = a;
          continue;
        }
        const heal = Math.floor(a.hitDice.die / 2) + 1 + Math.floor((a.abilities.con - 10) / 2);
        const isWarlock = a.classes.some((c) => c.className === 'Warlock');
        nextActors[id] = {
          ...a,
          hp: Math.min(a.maxHp, a.hp + Math.max(1, heal)),
          spellSlots: isWarlock ? a.spellSlots.map((p) => ({ ...p, current: p.max })) : a.spellSlots,
        };
      }
      return { actors: nextActors };
    });
    get().addLog({ id: `log-sr-${Date.now()}`, timestamp: Date.now(), actorName: 'Party', kind: 'heal', title: 'Short Rest เสร็จสิ้น', body: 'ฟื้นฟู HP เบื้องต้น และรีเซ็ต Pact Magic ของ Warlock' });
  },

  longRestAll: () => {
    set((s) => {
      const nextActors: Record<string, ActorSheet> = {};
      for (const [id, a] of Object.entries(s.actors)) {
        if (a.kind !== 'pc') {
          nextActors[id] = a;
          continue;
        }
        nextActors[id] = {
          ...a,
          hp: a.maxHp,
          tempHp: 0,
          deathSaves: { successes: 0, failures: 0 },
          spellSlots: a.spellSlots.map((p) => ({ ...p, current: p.max })),
          spells: a.spells.map((sp) => ({ ...sp, freeUsesCurrent: sp.freeUsesMax })),
          hitDice: { ...a.hitDice, current: a.hitDice.max },
          inventory: a.inventory.map((it) =>
            it.chargesMax ? { ...it, chargesCurrent: it.chargesMax } : it
          ),
        };
      }
      return { actors: nextActors };
    });
    get().addLog({ id: `log-lr-${Date.now()}`, timestamp: Date.now(), actorName: 'Party', kind: 'heal', title: 'Long Rest เสร็จสิ้น', body: 'ฟื้นฟู HP เต็ม, ล้าง Temp HP, รีเซ็ต Spell Slots & Charges ทั้งหมด' });
  },

  grantSpellToActor: (actorId, spell) => {
    if (get().perspective !== 'GM') return;
    get().updateActor(actorId, (a) => grantSpellAsDm(a, spell, { alwaysPrepared: true, freeUsesMax: spell.level > 0 ? 1 : undefined }));
    get().addLog({
      id: `log-gsp-${Date.now()}`,
      timestamp: Date.now(),
      actorName: 'GM Grant',
      kind: 'system',
      title: `DM มอบคาถา ${spell.name} (ไม่สนคลาส)`,
      body: `มอบให้กับ ${get().actors[actorId]?.name || actorId} พร้อมเตรียมใช้งานทันที`,
    });
  },

  grantFeatToActor: (actorId, feat) => {
    if (get().perspective !== 'GM') return;
    get().updateActor(actorId, (a) => applyFeatToActor(a, feat, { grantedByDm: true }));
    get().addLog({
      id: `log-gft-${Date.now()}`,
      timestamp: Date.now(),
      actorName: 'GM Grant',
      kind: 'system',
      title: `DM มอบ Feat ${feat.name} (ข้าม Prerequisite)`,
      body: `มอบให้กับ ${get().actors[actorId]?.name || actorId} และคำนวณโบนัสเรียบร้อยแล้ว`,
    });
  },

  grantItemToActor: (actorId, item) => {
    get().updateActor(actorId, (a) => ({
      ...a,
      inventory: [...a.inventory, item5eToInventory(item, 1, { grantedByDm: get().perspective === 'GM' })],
      updatedAt: Date.now(),
    }));
  },

  pushToast: (tokenId, text, color) => {
    const toast: FloatingToast = {
      id: `toast-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      tokenId,
      text,
      color,
      createdAt: Date.now(),
    };
    set((s) => ({ toasts: [...s.toasts.slice(-6), toast] }));
    setTimeout(() => {
      set((s) => ({ toasts: s.toasts.filter((t) => t.id !== toast.id) }));
    }, 1850);
  },

  addLog: (entry) => set((s) => ({ logs: [entry, ...s.logs].slice(0, 80) })),
  clearLogs: () => set({ logs: [] }),
}));
