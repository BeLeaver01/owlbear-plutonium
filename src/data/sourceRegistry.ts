export interface OfficialSourceInfo {
  code: string;
  title: string;
  edition: '2014' | '2024';
  group: 'core' | 'supplement' | 'setting' | 'mini' | 'reference' | 'adventure';
}

export const OFFICIAL_5E_SOURCES: Record<string, OfficialSourceInfo> = {
  // === Core Rulebooks (2014) ===
  PHB: { code: 'PHB', title: "Player's Handbook (2014)", edition: '2014', group: 'core' },
  MM: { code: 'MM', title: 'Monster Manual (2014)', edition: '2014', group: 'core' },
  DMG: { code: 'DMG', title: "Dungeon Master's Guide (2014)", edition: '2014', group: 'core' },

  // === Core Rulebooks (2024 / 2025) ===
  XPHB: { code: 'XPHB', title: "Player's Handbook (2024)", edition: '2024', group: 'core' },
  XDMG: { code: 'XDMG', title: "Dungeon Master's Guide (2024)", edition: '2024', group: 'core' },
  XMM: { code: 'XMM', title: 'Monster Manual (2025)', edition: '2024', group: 'core' },

  // === Supplements (2014) ===
  VGM: { code: 'VGM', title: "Volo's Guide to Monsters", edition: '2014', group: 'supplement' },
  XGE: { code: 'XGE', title: "Xanathar's Guide to Everything", edition: '2014', group: 'supplement' },
  MTF: { code: 'MTF', title: "Mordenkainen's Tome of Foes", edition: '2014', group: 'supplement' },
  AI: { code: 'AI', title: 'Acquisitions Incorporated', edition: '2014', group: 'supplement' },
  TCE: { code: 'TCE', title: "Tasha's Cauldron of Everything", edition: '2014', group: 'supplement' },
  FTD: { code: 'FTD', title: "Fizban's Treasury of Dragons", edition: '2014', group: 'supplement' },
  MPMM: { code: 'MPMM', title: 'Mordenkainen Presents: Monsters of the Multiverse', edition: '2014', group: 'supplement' },
  BGG: { code: 'BGG', title: 'Bigby Presents: Glory of the Giants', edition: '2014', group: 'supplement' },
  BMT: { code: 'BMT', title: 'The Book of Many Things', edition: '2014', group: 'supplement' },
  DMTCRG: { code: 'DMTCRG', title: 'The Deck of Many Things: Card Reference Guide', edition: '2014', group: 'supplement' },

  // === Supplements (2025–2026 / 2024 Rules) ===
  AU: { code: 'AU', title: 'Arcana Unleashed', edition: '2024', group: 'supplement' },
  ABH: { code: 'ABH', title: "Astarion's Book of Hungers", edition: '2024', group: 'supplement' },
  PL: { code: 'PL', title: 'Project Lamordia', edition: '2024', group: 'supplement' },

  // === Campaign Settings (2014) ===
  SCAG: { code: 'SCAG', title: "Sword Coast Adventurer's Guide", edition: '2014', group: 'setting' },
  GGR: { code: 'GGR', title: "Guildmasters' Guide to Ravnica", edition: '2014', group: 'setting' },
  ERLW: { code: 'ERLW', title: 'Eberron: Rising from the Last War', edition: '2014', group: 'setting' },
  EGW: { code: 'EGW', title: "Explorer's Guide to Wildemount", edition: '2014', group: 'setting' },
  MOT: { code: 'MOT', title: 'Mythic Odysseys of Theros', edition: '2014', group: 'setting' },
  VRGR: { code: 'VRGR', title: "Van Richten's Guide to Ravenloft", edition: '2014', group: 'setting' },
  SCC: { code: 'SCC', title: 'Strixhaven: A Curriculum of Chaos', edition: '2014', group: 'setting' },
  AAG: { code: 'AAG', title: "Astral Adventurer's Guide", edition: '2014', group: 'setting' },
  BAM: { code: 'BAM', title: "Boo's Astral Menagerie", edition: '2014', group: 'setting' },
  SATO: { code: 'SatO', title: 'Sigil and the Outlands', edition: '2014', group: 'setting' },
  MPP: { code: 'MPP', title: "Morte's Planar Parade", edition: '2014', group: 'setting' },
  'PS-Z': { code: 'PS-Z', title: 'Plane Shift: Zendikar', edition: '2014', group: 'setting' },
  'PS-I': { code: 'PS-I', title: 'Plane Shift: Innistrad', edition: '2014', group: 'setting' },
  'PS-K': { code: 'PS-K', title: 'Plane Shift: Kaladesh', edition: '2014', group: 'setting' },
  'PS-A': { code: 'PS-A', title: 'Plane Shift: Amonkhet', edition: '2014', group: 'setting' },
  'PS-X': { code: 'PS-X', title: 'Plane Shift: Ixalan', edition: '2014', group: 'setting' },
  'PS-D': { code: 'PS-D', title: 'Plane Shift: Dominaria', edition: '2014', group: 'setting' },
  PSZ: { code: 'PSZ', title: 'Plane Shift: Zendikar', edition: '2014', group: 'setting' },
  PSI: { code: 'PSI', title: 'Plane Shift: Innistrad', edition: '2014', group: 'setting' },
  PSK: { code: 'PSK', title: 'Plane Shift: Kaladesh', edition: '2014', group: 'setting' },
  PSA: { code: 'PSA', title: 'Plane Shift: Amonkhet', edition: '2014', group: 'setting' },
  PSX: { code: 'PSX', title: 'Plane Shift: Ixalan', edition: '2014', group: 'setting' },
  PSD: { code: 'PSD', title: 'Plane Shift: Dominaria', edition: '2014', group: 'setting' },

  // === Campaign Settings (2025–2026 / 2024 Rules) ===
  FRHOF: { code: 'FRHoF', title: 'Forgotten Realms: Heroes of Faerûn', edition: '2024', group: 'setting' },
  FRAIF: { code: 'FRAiF', title: 'Forgotten Realms: Adventures in Faerûn', edition: '2024', group: 'setting' },
  EFA: { code: 'EFA', title: 'Eberron: Forge of the Artificer', edition: '2024', group: 'setting' },
  RHW: { code: 'RHW', title: 'Ravenloft: The Horrors Within', edition: '2024', group: 'setting' },
  WOW: { code: 'WoW', title: 'D&D: World of Warcraft', edition: '2024', group: 'setting' },
  NF: { code: 'NF', title: "Netheril's Fall", edition: '2024', group: 'setting' },
  LFL: { code: 'LFL', title: 'Lorwyn: First Light', edition: '2024', group: 'setting' },

  // === Mini-Supplements, Compendiums & References ===
  OGA: { code: 'OGA', title: 'One Grung Above', edition: '2014', group: 'mini' },
  TTP: { code: 'TTP', title: 'The Tortle Package', edition: '2014', group: 'mini' },
  DOD: { code: 'DoD', title: 'Domains of Delight', edition: '2014', group: 'mini' },
  MABJOV: { code: 'MaBJoV', title: "Minsc and Boo's Journal of Villainy", edition: '2014', group: 'mini' },
  MCV1SC: { code: 'MCV1SC', title: 'Monstrous Compendium Vol. 1: Spelljammer', edition: '2014', group: 'mini' },
  MCV2DC: { code: 'MCV2DC', title: 'Monstrous Compendium Vol. 2: Dragonlance', edition: '2014', group: 'mini' },
  MCV3MC: { code: 'MCV3MC', title: 'Monstrous Compendium Vol. 3: Minecraft', edition: '2014', group: 'mini' },
  MCV4EC: { code: 'MCV4EC', title: 'Monstrous Compendium Vol. 4: Eldraine', edition: '2014', group: 'mini' },
  'HAT-TG': { code: 'HAT-TG', title: "Thieves' Gallery", edition: '2014', group: 'mini' },
  AATM: { code: 'AATM', title: 'Adventure Atlas: The Mortuary', edition: '2014', group: 'mini' },
  RMR: { code: 'RMR', title: 'D&D vs. Rick and Morty: Basic Rules', edition: '2014', group: 'mini' },
  AL: { code: 'AL', title: 'Adventurers League', edition: '2014', group: 'reference' },
  SAC: { code: 'SAC', title: 'Sage Advice Compendium (2014)', edition: '2014', group: 'reference' },
  XSAC: { code: 'XSAC', title: 'Sage Advice Compendium (2025)', edition: '2024', group: 'reference' },
  SCREEN: { code: 'Screen', title: "Dungeon Master's Screen", edition: '2014', group: 'reference' },
  XSCREEN: { code: 'XScreen', title: "Dungeon Master's Screen (2024)", edition: '2024', group: 'reference' },
  XSCREENRHW: { code: 'XScreenRHW', title: "DM's Screen: Ravenloft", edition: '2024', group: 'reference' },
  XSCREENWOW: { code: 'XScreenWoW', title: "DM's Screen: World of Warcraft", edition: '2024', group: 'reference' },
  XUA: { code: 'XUA', title: 'Unearthed Arcana (2024)', edition: '2024', group: 'reference' },

  // === Official Adventures (2014–2024) ===
  LMOP: { code: 'LMoP', title: 'Lost Mine of Phandelver', edition: '2014', group: 'adventure' },
  HOTDQ: { code: 'HotDQ', title: 'Hoard of the Dragon Queen', edition: '2014', group: 'adventure' },
  ROT: { code: 'RoT', title: 'The Rise of Tiamat', edition: '2014', group: 'adventure' },
  POTA: { code: 'PotA', title: 'Princes of the Apocalypse', edition: '2014', group: 'adventure' },
  OOTA: { code: 'OotA', title: 'Out of the Abyss', edition: '2014', group: 'adventure' },
  COS: { code: 'CoS', title: 'Curse of Strahd', edition: '2014', group: 'adventure' },
  SKT: { code: 'SKT', title: "Storm King's Thunder", edition: '2014', group: 'adventure' },
  TFTYP: { code: 'TftYP', title: 'Tales from the Yawning Portal', edition: '2014', group: 'adventure' },
  TOA: { code: 'ToA', title: 'Tomb of Annihilation', edition: '2014', group: 'adventure' },
  WDH: { code: 'WDH', title: 'Waterdeep: Dragon Heist', edition: '2014', group: 'adventure' },
  WDMM: { code: 'WDMM', title: 'Waterdeep: Dungeon of the Mad Mage', edition: '2014', group: 'adventure' },
  GOS: { code: 'GoS', title: 'Ghosts of Saltmarsh', edition: '2014', group: 'adventure' },
  DIP: { code: 'DIP', title: 'Dragon of Icespire Peak', edition: '2014', group: 'adventure' },
  SLW: { code: 'SLW', title: "Storm Lord's Wrath", edition: '2014', group: 'adventure' },
  SDW: { code: 'SDW', title: "Sleeping Dragon's Wake", edition: '2014', group: 'adventure' },
  DC: { code: 'DC', title: 'Divine Contention', edition: '2014', group: 'adventure' },
  BGDIA: { code: 'BGDIA', title: "Baldur's Gate: Descent Into Avernus", edition: '2014', group: 'adventure' },
  IDROTF: { code: 'IDRotF', title: 'Icewind Dale: Rime of the Frostmaiden', edition: '2014', group: 'adventure' },
  CM: { code: 'CM', title: 'Candlekeep Mysteries', edition: '2014', group: 'adventure' },
  WBTW: { code: 'WBtW', title: 'The Wild Beyond the Witchlight', edition: '2014', group: 'adventure' },
  CRCOTN: { code: 'CRCotN', title: 'Critical Role: Call of the Netherdeep', edition: '2014', group: 'adventure' },
  JTTRC: { code: 'JttRC', title: 'Journeys through the Radiant Citadel', edition: '2014', group: 'adventure' },
  DOSI: { code: 'DoSI', title: 'Dragons of Stormwreck Isle', edition: '2014', group: 'adventure' },
  LOX: { code: 'LoX', title: 'Light of Xaryxis', edition: '2014', group: 'adventure' },
  DSOTDQ: { code: 'DSotDQ', title: 'Dragonlance: Shadow of the Dragon Queen', edition: '2014', group: 'adventure' },
  KFTGV: { code: 'KftGV', title: 'Keys from the Golden Vault', edition: '2014', group: 'adventure' },
  PABTSO: { code: 'PaBTSO', title: 'Phandelver and Below: The Shattered Obelisk', edition: '2014', group: 'adventure' },
  TOFW: { code: 'ToFW', title: "Turn of Fortune's Wheel", edition: '2014', group: 'adventure' },
  VEOR: { code: 'VEoR', title: 'Vecna: Eve of Ruin', edition: '2014', group: 'adventure' },
  QFTIS: { code: 'QftIS', title: 'Quests from the Infinite Staircase', edition: '2014', group: 'adventure' },
  COA: { code: 'CoA', title: 'Chains of Asmodeus', edition: '2014', group: 'adventure' },
  XMTS: { code: 'XMtS', title: 'X Marks the Spot', edition: '2014', group: 'adventure' },

  // === Official Adventures (2025–2026 / 2024 Rules) ===
  DRDE: { code: 'DrDe', title: 'Dragon Delves Anthology', edition: '2024', group: 'adventure' },
  HOTB: { code: 'HotB', title: 'Heroes of the Borderlands', edition: '2024', group: 'adventure' },
  WTTHC: { code: 'WttHC', title: 'Stranger Things: Welcome to the Hellfire Club', edition: '2024', group: 'adventure' },
  'FRAIF-TLLOL': { code: 'FRAiF-TLLoL', title: 'The Lost Library of Lethchauntos', edition: '2024', group: 'adventure' },
  FFOTR: { code: 'FFotR', title: 'Fated Flight of the Recluse', edition: '2024', group: 'adventure' },
  BQGT: { code: 'BQGT', title: 'Borderlands Quest: Goblin Trouble', edition: '2024', group: 'adventure' },
  BQDD: { code: 'BQDD', title: 'Borderlands Quest: Dagger Danger!', edition: '2024', group: 'adventure' },
  SOS: { code: 'SoS', title: 'Shadows of Sithicus', edition: '2024', group: 'adventure' },
  RWG: { code: 'RWG', title: "Red Wizards' Gambit", edition: '2024', group: 'adventure' },
  AUD: { code: 'AUD', title: 'Arcana Unleashed: Deadfall', edition: '2024', group: 'adventure' },
  DDE: { code: 'DDE', title: 'World of Warcraft: Deadmines Dungeon', edition: '2024', group: 'adventure' },
  ICC: { code: 'ICC', title: 'World of Warcraft: Icecrown Citadel', edition: '2024', group: 'adventure' },
  HBTD: { code: 'HBTD', title: 'Hold Back The Dead', edition: '2024', group: 'adventure' },
};

const KNOWN_2024_UPPER = new Set(
  Object.entries(OFFICIAL_5E_SOURCES)
    .filter(([, info]) => info.edition === '2024')
    .map(([k]) => k)
);

const EXCLUDED_X_2014 = new Set(['XGE', 'XMTS']);

export function is2024SourceCode(source: string): boolean {
  const upper = source.trim().toUpperCase();
  if (!upper) return false;
  if (EXCLUDED_X_2014.has(upper)) return false;
  if (KNOWN_2024_UPPER.has(upper)) return true;
  if (upper.startsWith('DRDE-') || upper.startsWith('FRAIF-')) return true;
  if (upper.startsWith('X')) return true;
  return false;
}

export function getOfficialBookTitle(sourceCode: string, fallbackPrefix?: string): string {
  const upper = sourceCode.trim().toUpperCase();
  const direct = OFFICIAL_5E_SOURCES[upper];
  if (direct) return `${direct.title} (${direct.code})`;
  if (upper.startsWith('DRDE-')) return `Dragon Delves: ${sourceCode} (${sourceCode})`;
  if (upper.startsWith('FRAIF-')) return `Adventures in Faerûn: ${sourceCode} (${sourceCode})`;
  if (upper.startsWith('TFTYP-')) return `Tales from the Yawning Portal (${sourceCode})`;
  if (upper.startsWith('SCC-')) return `Strixhaven (${sourceCode})`;
  return fallbackPrefix ? `${fallbackPrefix} (${sourceCode})` : `Book: ${sourceCode}`;
}
