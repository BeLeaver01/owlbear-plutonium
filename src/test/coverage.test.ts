import { describe, expect, it } from 'vitest';
import { RULEBOOK, rulesForClass } from '../data/rulebook';
import type { FeatureRule } from '../engine/featureTypes';
import { SRD_FEATURES } from './srdFeatures';

/** "Mystic Arcanum (level 6)" is one part of "Mystic Arcanum". */
const plain = (name: string) => name.replace(/\(.*\)/, '').toLowerCase().replace(/[’']/g, '').replace(/[^a-z0-9]+/g, ' ').trim();

describe('every feature of the free rules has a status', () => {
  it.each(SRD_FEATURES.map((s) => [`${s.subclass || s.className} ${s.edition}`, s] as const))('%s', (_, s) => {
    const book = rulesForClass(s.className, s.edition)!;
    const rules: FeatureRule[] = s.subclass ? book.subclasses.find((x) => x.names.some((n) => plain(n) === plain(s.subclass!)))!.features : book.features;
    const missing = s.features.split('; ').filter((entry) => {
      const [, level, name] = entry.match(/^(\d+) (.+)$/)!;
      return !rules.some((r) => r.level === Number(level) && plain(r.name) === plain(name));
    });
    expect(missing).toEqual([]);
  });

  it('says why when something is manual', () => {
    const all = RULEBOOK.flatMap((c) => [...c.features, ...c.subclasses.flatMap((x) => x.features)]);
    for (const f of all) {
      expect(f.text, f.name).toBeTruthy();
      if (f.status === 'manual') expect(f.reason, f.name).toBeTruthy();
      for (const o of f.choice?.options || []) if (o.status === 'manual') expect(o.reason, o.name).toBeTruthy();
    }
  });
});
