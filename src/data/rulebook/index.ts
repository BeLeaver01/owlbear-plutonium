import type { ClassRules } from '../../engine/featureTypes';
import { barbarian2014, barbarian2024 } from './barbarian';
import { fighter2014, fighter2024 } from './fighter';
import { monk2014, monk2024 } from './monk';
import { rogue2014, rogue2024 } from './rogue';

/**
 * Class and subclass features of the System Reference Documents 5.1 and 5.2.1 (Creative Commons Attribution 4.0),
 * written as data for the feature engine and described in our own words.
 */
export const RULEBOOK: ClassRules[] = [
  barbarian2014, barbarian2024,
  fighter2014, fighter2024,
  monk2014, monk2024,
  rogue2014, rogue2024,
];

const byKey = new Map(RULEBOOK.map((r) => [`${r.className.toLowerCase()}|${r.edition}`, r]));

export const rulesForClass = (className: string, edition: '2014' | '2024'): ClassRules | undefined =>
  byKey.get(`${className.toLowerCase()}|${edition}`);
