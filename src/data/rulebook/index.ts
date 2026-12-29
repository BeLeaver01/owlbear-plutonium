import type { ClassRules } from '../../engine/featureTypes';
import { barbarian2014, barbarian2024 } from './barbarian';
import { bard2014, bard2024 } from './bard';
import { cleric2014, cleric2024 } from './cleric';
import { druid2014, druid2024 } from './druid';
import { fighter2014, fighter2024 } from './fighter';
import { monk2014, monk2024 } from './monk';
import { paladin2014, paladin2024 } from './paladin';
import { ranger2014, ranger2024 } from './ranger';
import { rogue2014, rogue2024 } from './rogue';
import { sorcerer2014, sorcerer2024 } from './sorcerer';
import { warlock2014, warlock2024 } from './warlock';
import { wizard2014, wizard2024 } from './wizard';

/**
 * Class and subclass features of the System Reference Documents 5.1 and 5.2.1 (Creative Commons Attribution 4.0),
 * written as data for the feature engine and described in our own words.
 */
export const RULEBOOK: ClassRules[] = [
  barbarian2014, barbarian2024,
  bard2014, bard2024,
  cleric2014, cleric2024,
  druid2014, druid2024,
  fighter2014, fighter2024,
  monk2014, monk2024,
  paladin2014, paladin2024,
  ranger2014, ranger2024,
  rogue2014, rogue2024,
  sorcerer2014, sorcerer2024,
  warlock2014, warlock2024,
  wizard2014, wizard2024,
];

const byKey = new Map(RULEBOOK.map((r) => [`${r.className.toLowerCase()}|${r.edition}`, r]));

export const rulesForClass = (className: string, edition: '2014' | '2024'): ClassRules | undefined =>
  byKey.get(`${className.toLowerCase()}|${edition}`);
