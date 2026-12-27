import type { AnyEntity5e } from '../../types/dnd';
import { SRD_BACKGROUNDS, SRD_CLASSES, SRD_RACES } from './classesRacesBackgrounds';
import { SRD_CONDITIONS, SRD_TABLES } from './conditionsAndTables';
import { SRD_FEATS } from './feats';
import { SRD_ITEMS } from './items';
import { SRD_MONSTERS } from './monsters';
import { SRD_OPTIONAL_FEATURES } from './optionalFeatures';
import { SRD_SPELLS } from './spells';
import { enrichClassAutomation, enrichMagicItemAutomation, enrichSpellAutomation } from '../automationParsers';

export {
  SRD_MONSTERS,
  SRD_SPELLS,
  SRD_ITEMS,
  SRD_CLASSES,
  SRD_RACES,
  SRD_BACKGROUNDS,
  SRD_FEATS,
  SRD_OPTIONAL_FEATURES,
  SRD_CONDITIONS,
  SRD_TABLES,
};

export const ALL_SRD_ENTITIES: AnyEntity5e[] = [
  ...SRD_MONSTERS,
  ...SRD_SPELLS.map(enrichSpellAutomation),
  ...SRD_ITEMS.map(enrichMagicItemAutomation),
  ...SRD_CLASSES.map(enrichClassAutomation),
  ...SRD_RACES,
  ...SRD_BACKGROUNDS,
  ...SRD_FEATS,
  ...SRD_OPTIONAL_FEATURES,
  ...SRD_CONDITIONS,
  ...SRD_TABLES,
];

export const SRD_SOURCES = [
  { code: 'PHB', label: "Player's Handbook (2014)", edition: '2014' as const },
  { code: 'MM', label: 'Monster Manual (2014)', edition: '2014' as const },
  { code: 'DMG', label: "Dungeon Master's Guide (2014)", edition: '2014' as const },
  { code: 'XPHB', label: "Player's Handbook (2024)", edition: '2024' as const },
  { code: 'XMM', label: 'Monster Manual (2024)', edition: '2024' as const },
  { code: 'XDMG', label: "Dungeon Master's Guide (2024)", edition: '2024' as const },
];
