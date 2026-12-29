import { execFileSync, spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { importLocal5eToolsFiles } from '../data/multiBookLoader';
import { parseFull5eToolsDataset } from '../data/deepParser5e';

// Every name and rule here is made up for this test.
const BOOK = `# Test Tome

## Subclasses

- Circle of Buttons: A Druid who sews

## Feats

##### Feat List
| Feat        | Category |
|-------------|----------|
| Button Friend | Origin |
| Button Lord | General  |
| Lost Feat   | General  |

## Button Friend

Origin Feat

***Stitch.*** You learn the *Mending* cantrip.

![A button](img/button.webp)

## Button Lord

General Feat (Prerequisite: Level 4+, Button Friend or Martial Weapon Proficiency)

***Toss.*** You deal an extra 1d4 Fire damage.

## Button Mage

Epic Boon Feat (Prerequisite: Level 19+; Spellcasting or Pact Magic Feature)

***Glow.*** You glow.

##### Button Colours
| 1d20 | Colour |
|:----:|--------|
|  —   | Clear  |
| 01–19 | Red   |
|  20  | Blue   |

## Spells

#### Button Burst
*Level 3 Evocation*
___
- **Casting Time:** Reaction, which you take when you lose a button
- **Range:** 1,200 feet
- **Components:** V, S, M (a button worth 50+ GP, which the spell consumes)
- **Duration:** Concentration, up to 1 minute
---
Each creature in a 20-foot-radius Sphere makes a Dexterity saving throw. On a failed save, a creature takes 3d6 Fire damage and has the Prone condition. On a successful save, a creature takes half as much damage only.

- **Shiny.** It shines.
***Using a Higher-Level Spell Slot.*** The damage increases by 1d6 for every spell slot level above 3.

***Casting as a Circle Spell.*** A creature makes a Wisdom saving throw or takes 9d6 Cold damage.

**Classes:** Sorcerer, Wizard

#### Button Dart
*Evocation Cantrip*
- **Casting Time:** Action or Ritual
- **Range:** Touch
- **Components:** S
- **Duration:** Instantaneous

Make a melee spell attack. On a hit, the target takes 1d8 Force damage.

**Classes:** Wizard

#### Button Workshop
*Level 5 Bastion Facility*

A room for buttons.

##### Tools
| Item        | Catalog | Weight | Cost     |
|-------------|---------|:------:|:--------:|
| *Big Needle* | Shop   | 2 lb.  | 1,500 GP |
| *Thread*    | Shop    |   —    | 5 SP     |
`;

const script = path.resolve(__dirname, '../../scripts/markdown-to-5etools.mjs');
let dir: string;
const at = (name: string) => path.join(dir, name);
const run = (input: string, output: string) =>
  execFileSync('node', [script, at(input), at(output), '--source', 'TST', '--name', 'Test Tome'], { encoding: 'utf8' });

describe('Markdown book converter', () => {
  let report = '';
  let entity: (name: string) => any;

  beforeAll(() => {
    dir = mkdtempSync(path.join(tmpdir(), 'md5e-'));
    writeFileSync(at('book.md'), BOOK);
    report = run('book.md', 'out.json');
    const { entities } = parseFull5eToolsDataset(JSON.parse(readFileSync(at('out.json'), 'utf8')));
    entity = (name) => entities.find((e) => e.name === name);
  });
  afterAll(() => rmSync(dir, { recursive: true, force: true }));

  it('reports what it converted and what the text only names', () => {
    expect(report).toContain('Converted 2 spells, 3 feats, 2 items, 1 tables');
    expect(report).toContain('Circle of Buttons');
    expect(report).toContain('Feat "Lost Feat" is listed but has no text');
    expect(report).toContain('left out "Clear"');
  });

  it('gives the importer a spell it can automate, without mixing in Circle casting', () => {
    expect(entity('Button Burst')).toMatchObject({
      level: 3, school: 'Evocation', castingTime: '1 Reaction', range: '1200 ft', concentration: true,
      classes: ['Sorcerer', 'Wizard'], saveAbility: 'dex', halfOnSave: true, damageDice: '3d6', damageType: 'fire',
      upcastDice: '1d6', conditionOnFail: 'Prone', aoe: { shape: 'sphere', sizeFt: 20 },
    });
    expect(entity('Button Burst').description).toContain('Casting as a Circle Spell');
    expect(entity('Button Dart')).toMatchObject({ level: 0, ritual: true, range: 'Touch', attackType: 'melee', damageDice: '1d8' });
    expect(entity('Button Workshop')).toBeUndefined();
  });

  it('keeps an "or" prerequisite as wording and reads the clear ones', () => {
    expect(entity('Button Lord').prerequisite).toEqual({
      minLevel: 4, text: 'Level 4+ • Button Friend or Martial Weapon Proficiency',
    });
    expect(entity('Button Mage').prerequisite).toMatchObject({ minLevel: 19, spellcasting: true });
    expect(entity('Button Friend').prerequisite).toBeUndefined();
    expect(JSON.stringify(entity('Button Friend'))).not.toMatch(/webp|\*/);
  });

  it('converts prices, weights and roll ranges', () => {
    expect(entity('Big Needle')).toMatchObject({ costGp: 1500, weightLb: 2, itemType: 'tool' });
    expect(entity('Thread')).toMatchObject({ costGp: 0.5, weightLb: 0 });
    expect(entity('Button Colours')).toMatchObject({ dice: '1d20', rows: [{ min: 1, max: 19 }, { min: 20, max: 20 }] });
  });

  it('reads Markdown wrapped in JSON the same way, and the Book Shelf accepts the result', async () => {
    writeFileSync(at('wrapped.json'), JSON.stringify({ 'Test Tome': BOOK }));
    run('wrapped.json', 'out2.json');
    expect(readFileSync(at('out2.json'), 'utf8')).toBe(readFileSync(at('out.json'), 'utf8'));
    const result = await importLocal5eToolsFiles([{ name: 'out.json', bytes: new Uint8Array(readFileSync(at('out.json'))) }]);
    expect(result.error).toBeUndefined();
    expect(result.totalCount).toBe(8);
  });

  it('refuses a file with nothing to convert and writes nothing', () => {
    writeFileSync(at('data.json'), JSON.stringify({ spell: [] }));
    writeFileSync(at('empty.md'), '# Only a story');
    for (const input of ['data.json', 'empty.md']) {
      const r = spawnSync('node', [script, at(input), at('none.json'), '--source', 'TST', '--name', 'T'], { encoding: 'utf8' });
      expect(r.status).toBe(1);
      expect(r.stderr).toMatch(/not a text export|No spells/);
    }
    expect(() => readFileSync(at('none.json'))).toThrow();
  });
});
