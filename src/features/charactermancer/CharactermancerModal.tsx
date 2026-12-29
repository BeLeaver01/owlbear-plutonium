import React, { useMemo, useState } from 'react';
import { Check, ChevronLeft, ChevronRight, Save, Sparkles, AlertCircle, UserPlus } from 'lucide-react';
import {
  SRD_BACKGROUNDS,
  SRD_CLASSES,
  SRD_FEATS,
  SRD_ITEMS,
  SRD_OPTIONAL_FEATURES,
  SRD_RACES,
  SRD_SPELLS,
} from '../../data/srd';
import { useCompendiumCategory } from '../../data/compendiumHooks';
import {
  buildCharacterFromWizard,
  calculatePointBuySpent,
  STANDARD_ARRAY,
} from '../../rules/characterBuilders';
import { abilityMod, formatSigned, ABILITY_LABELS } from '../../rules/actorMath';
import { evaluateSpellsForActor } from '../../rules/spellClassRules';
import { evaluateFeatPrerequisites } from '../../rules/featPrereqRules';
import { applyOptionalFeatureToActor } from '../../rules/optionalFeatureRules';
import { compileFeatures } from '../../engine/compileFeatures';
import { openChoices } from '../../rules/classFeatures';
import { needsSubclassChoice } from '../../rules/levelUpEngine';
import { FeatureChoiceList } from '../features/FeatureChoices';
import { useAppStore } from '../../store/useAppStore';
import type {
  AbilityKey,
  AbilityScores,
  Background5e,
  Class5e,
  Feat5e,
  Item5e,
  OptionalFeature5e,
  Race5e,
  SkillKey,
  Spell5e,
} from '../../types/dnd';
import { resolveLiveOwnerId } from '../../obr/liveSync';

const STEPS = [
  '1. Class',
  '2. Race',
  '3. Abilities',
  '4. Background',
  '5. Gear / Shop',
  '6. Spells',
  '7. Feats & Save',
];

type SkillChoice = Class5e['skillChoices'] | undefined;

/** Picks that still fit after the class, background or species changed. */
const validPicks = (picks: SkillKey[], choice: SkillChoice, taken: SkillKey[]): SkillKey[] =>
  choice ? picks.filter((s) => choice.from.includes(s) && !taken.includes(s)).slice(0, choice.count) : [];

const openPicks = (choice: SkillChoice, picked: SkillKey[], taken: SkillKey[]): number =>
  choice ? Math.min(choice.count, choice.from.filter((s) => !taken.includes(s)).length) - picked.length : 0;

const SkillPicker: React.FC<{
  title: string;
  choice: SkillChoice;
  picked: SkillKey[];
  /** Skills the character already has from elsewhere */
  taken: SkillKey[];
  onChange: (skills: SkillKey[]) => void;
}> = ({ title, choice, picked, taken, onChange }) => {
  if (!choice || choice.count === 0) return null;
  return (
    <div className="rounded-xl border border-slate-800 bg-slate-950 p-3 space-y-2">
      <div className="font-semibold text-slate-300">
        {title}: choose {choice.count}{' '}
        <span className={picked.length < choice.count ? 'text-amber-300' : 'text-emerald-300'}>
          ({picked.length}/{choice.count})
        </span>
      </div>
      <div className="flex flex-wrap gap-1.5">
        {choice.from.map((skill) => {
          const isPicked = picked.includes(skill);
          const isTaken = !isPicked && taken.includes(skill);
          return (
            <button
              key={skill}
              type="button"
              aria-pressed={isPicked}
              disabled={isTaken || (!isPicked && picked.length >= choice.count)}
              title={isTaken ? 'Already proficient' : undefined}
              onClick={() => onChange(isPicked ? picked.filter((s) => s !== skill) : [...picked, skill])}
              className={`rounded-lg border px-2 py-1 capitalize cursor-pointer disabled:cursor-not-allowed disabled:opacity-40 ${
                isPicked ? 'border-emerald-400 bg-emerald-500/20 text-emerald-200' : 'border-slate-700 bg-slate-900 text-slate-300'
              }`}
            >
              {skill}
              {isTaken && ' ✓'}
            </button>
          );
        })}
      </div>
    </div>
  );
};

export const CharactermancerModal: React.FC<{ onDone?: () => void }> = ({ onDone }) => {
  const settings = useAppStore((s) => s.settings);
  const saveActorToVault = useAppStore((s) => s.saveActorToVault);
  const spawnVaultCharacter = useAppStore((s) => s.spawnVaultCharacter);
  const perspective = useAppStore((s) => s.perspective);
  const liveObrMode = useAppStore((s) => s.liveObrMode);
  const obrRole = useAppStore((s) => s.obrRole);
  const obrPlayerId = useAppStore((s) => s.obrPlayerId);

  const { items: rawClasses } = useCompendiumCategory<Class5e>('class');
  const { items: rawRaces } = useCompendiumCategory<Race5e>('race');
  const { items: rawBgs } = useCompendiumCategory<Background5e>('background');
  const { items: rawItems } = useCompendiumCategory<Item5e>('item');
  const { items: rawSpells } = useCompendiumCategory<Spell5e>('spell');
  const { items: rawFeats } = useCompendiumCategory<Feat5e>('feat');
  const { items: rawOpts } = useCompendiumCategory<OptionalFeature5e>('optionalfeature');

  const classesList = rawClasses.length > 0 ? rawClasses : SRD_CLASSES;
  const racesList = rawRaces.length > 0 ? rawRaces : SRD_RACES;
  const bgsList = rawBgs.length > 0 ? rawBgs : SRD_BACKGROUNDS;
  const itemsList = rawItems.length > 0 ? rawItems : SRD_ITEMS;
  const spellsList = rawSpells.length > 0 ? rawSpells : SRD_SPELLS;
  const featsList = rawFeats.length > 0 ? rawFeats : SRD_FEATS;
  const optsList = rawOpts.length > 0 ? rawOpts : SRD_OPTIONAL_FEATURES;

  const [step, setStep] = useState(0);
  const [name, setName] = useState('Theren');
  const [level, setLevel] = useState(3);
  const [classId, setClassId] = useState(SRD_CLASSES[11].id); // Wizard default
  const [subclassName, setSubclassName] = useState(SRD_CLASSES[11].subclasses[0].name);
  const [featureChoices, setFeatureChoices] = useState<Record<string, string[]>>({});
  const [raceId, setRaceId] = useState(SRD_RACES[1].id); // Elf
  const [speciesAncestry, setSpeciesAncestry] = useState<string | undefined>(
    SRD_RACES[1].ancestryChoices?.[0]?.id
  );
  const [bgId, setBgId] = useState(SRD_BACKGROUNDS[3].id); // Sage
  const [pickedClassSkills, setPickedClassSkills] = useState<SkillKey[]>([]);
  const [pickedBgSkills, setPickedBgSkills] = useState<SkillKey[]>([]);
  const [abilityMode, setAbilityMode] = useState<'point_buy' | 'standard' | 'roll'>('point_buy');
  const [abilities, setAbilities] = useState<AbilityScores>({ str: 8, dex: 14, con: 14, int: 15, wis: 12, cha: 10 });
  const [selectedItemIds, setSelectedItemIds] = useState<string[]>(['item-quarterstaff', 'item-potion-healing']);
  const [selectedSpellIds, setSelectedSpellIds] = useState<string[]>(['sp-fire-bolt', 'sp-shield', 'sp-magic-missile']);
  const [selectedFeatIds, setSelectedFeatIds] = useState<string[]>(['feat-tough-2024']);
  const [selectedOptIds, setSelectedOptIds] = useState<string[]>([]);
  const [itemSearch, setItemSearch] = useState('');
  const [spellSearch, setSpellSearch] = useState('');
  const [spawnImmediately, setSpawnImmediately] = useState(true);
  const [savedMsg, setSavedMsg] = useState<string | null>(null);

  const classDef = classesList.find((c) => c.id === classId) || classesList[0];
  const raceDef = racesList.find((r) => r.id === raceId) || racesList[0];
  const bgDef = bgsList.find((b) => b.id === bgId) || bgsList[0];
  const edition = settings.ruleset === '2014' ? '2014' : '2024';
  const hasSubclass = needsSubclassChoice(classDef.className, level, undefined, edition);
  const library = { classes: rawClasses, spells: rawSpells };
  const givenSkills = [...bgDef.skills, ...(raceDef.skills || [])];
  const classSkills = validPicks(pickedClassSkills, classDef.skillChoices, givenSkills);
  const bgSkills = validPicks(pickedBgSkills, bgDef.skillChoices, [...givenSkills, ...classSkills]);
  const chosenSkills = [...classSkills, ...bgSkills];
  const skillsLeft =
    openPicks(classDef.skillChoices, classSkills, givenSkills) +
    openPicks(bgDef.skillChoices, bgSkills, [...givenSkills, ...classSkills]);
  const pointBuySpent = calculatePointBuySpent(abilities);

  const previewActor = useMemo(
    () =>
      buildCharacterFromWizard({
        name,
        level,
        classDef,
        subclassName: hasSubclass ? subclassName : undefined,
        raceDef,
        speciesAncestry,
        bgDef,
        abilities,
        selectedSpellDefs: spellsList.filter((s) => selectedSpellIds.includes(s.id)),
        selectedFeatDefs: [],
        selectedItemDefs: itemsList.filter((i) => selectedItemIds.includes(i.id)),
        startingGoldGp: bgDef.startingGoldGp,
        chosenSkills: [...pickedClassSkills, ...pickedBgSkills],
        edition,
        featureChoices,
        library: { classes: rawClasses, spells: rawSpells },
      }),
    [hasSubclass, edition, featureChoices, rawClasses, rawSpells, pickedClassSkills, pickedBgSkills, spellsList, selectedSpellIds, name, level, classDef, subclassName, raceDef, speciesAncestry, bgDef, abilities, itemsList, selectedItemIds]
  );
  const choosable = compileFeatures(previewActor).features.filter((f) => !f.rule.choiceOf && f.toPick > 0);
  const choicesLeft = openChoices(previewActor).length;

  const spellResults = useMemo(
    () =>
      evaluateSpellsForActor(previewActor, spellsList, {
        ruleset: settings.ruleset,
        blocklist: settings.blocklist,
        enforceLevel: true,
      }),
    [previewActor, spellsList, settings.ruleset, settings.blocklist]
  );

  const roll4d6kh3 = () => {
    const rollOne = () => {
      const dice = Array.from({ length: 4 }, () => Math.floor(Math.random() * 6) + 1).sort((a, b) => b - a);
      return dice[0] + dice[1] + dice[2];
    };
    setAbilities({ str: rollOne(), dex: rollOne(), con: rollOne(), int: rollOne(), wis: rollOne(), cha: rollOne() });
  };

  const handleFinalize = async () => {
    let finalActor = buildCharacterFromWizard({
      name,
      level,
      classDef,
      subclassName: hasSubclass ? subclassName : undefined,
      raceDef,
      speciesAncestry,
      bgDef,
      abilities,
      selectedSpellDefs: spellsList.filter((s) => selectedSpellIds.includes(s.id)),
      selectedFeatDefs: featsList.filter((f) => selectedFeatIds.includes(f.id)),
      selectedItemDefs: itemsList.filter((i) => selectedItemIds.includes(i.id)),
      startingGoldGp: bgDef.startingGoldGp + 50,
      chosenSkills,
      ownerPlayerId: liveObrMode
        ? resolveLiveOwnerId(undefined, obrRole, obrPlayerId)
        : perspective === 'GM' ? 'player-aldric' : perspective,
      edition,
      featureChoices,
      library,
    });
    for (const opt of optsList.filter((o) => selectedOptIds.includes(o.id))) {
      finalActor = applyOptionalFeatureToActor(finalActor, opt);
    }

    await saveActorToVault(finalActor);
    if (spawnImmediately) {
      const res = await spawnVaultCharacter({
        id: `vault-${finalActor.id}`,
        name: finalActor.name,
        subtitle: `${raceDef.name} ${classDef.className} ${level}`,
        level,
        classSummary: `${classDef.className} ${level}`,
        race: raceDef.name,
        ownerPlayerId: finalActor.ownerPlayerId,
        edition: finalActor.edition,
        sheet: finalActor,
        updatedAt: Date.now(),
      });
      if (!res.ok) {
        setSavedMsg(`Saved ${finalActor.name} to the Vault, but could not place it on the map: ${res.error || ''}`);
        return;
      }
    }
    setSavedMsg(`Created ${finalActor.name}, saved it to the Character Vault${spawnImmediately ? ' and placed it on the map' : ''}!`);
    setTimeout(() => onDone?.(), 1000);
  };

  return (
    <div className="flex flex-col h-full gap-3 text-xs">
      {/* Step bar */}
      <div className="flex gap-1 overflow-x-auto whitespace-nowrap pb-2 border-b border-slate-800">
        {STEPS.map((label, idx) => (
          <button
            key={label}
            onClick={() => setStep(idx)}
            className={`rounded-lg px-2.5 py-1.5 font-semibold cursor-pointer ${
              step === idx ? 'bg-sky-600 text-white' : 'bg-slate-800/80 text-slate-400 hover:text-white'
            }`}
          >
            {label}
          </button>
        ))}
      </div>

      {savedMsg && (
        <div className="rounded-lg border border-emerald-500/40 bg-emerald-500/15 p-3 font-bold text-emerald-200">
          ✅ {savedMsg}
        </div>
      )}

      <div className="flex-1 overflow-y-auto space-y-3 pr-1">
        {step === 0 && (
          <div className="space-y-3">
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
              <label className="space-y-1 sm:col-span-2">
                <span className="text-slate-400 font-semibold">Character name</span>
                <input value={name} onChange={(e) => setName(e.target.value)} className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm font-bold" />
              </label>
              <label className="space-y-1">
                <span className="text-slate-400 font-semibold">Level (1–20)</span>
                <input type="number" min={1} max={20} value={level} onChange={(e) => setLevel(Math.max(1, Math.min(20, Number(e.target.value) || 1)))} className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm font-bold font-mono" />
              </label>
            </div>
            <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
              {classesList.map((c) => (
                <button
                  key={c.id}
                  onClick={() => {
                    setClassId(c.id);
                    setSubclassName(c.subclasses[0]?.name || '');
                    setFeatureChoices({});
                  }}
                  className={`rounded-xl border p-2.5 text-left transition cursor-pointer ${
                    classId === c.id ? 'border-sky-400 bg-sky-500/15' : 'border-slate-800 bg-slate-950 hover:border-slate-700'
                  }`}
                >
                  <div className="font-bold text-slate-100">{c.className}</div>
                  <div className="text-[10px] text-slate-400">Hit Die d{c.hitDie} • {c.spellcastingType} • {c.source}</div>
                </button>
              ))}
            </div>
            <label className="block space-y-1">
              <span className="text-slate-400 font-semibold">Subclass{!hasSubclass && ' (chosen at a later level)'}</span>
              <select
                value={subclassName}
                disabled={!hasSubclass}
                onChange={(e) => {
                  setSubclassName(e.target.value);
                  setFeatureChoices({});
                }}
                className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2"
              >
                {classDef.subclasses.map((sc) => (
                  <option key={sc.name} value={sc.name}>{sc.name} — {sc.description}</option>
                ))}
              </select>
            </label>
            <SkillPicker
              title={`${classDef.className} skills`}
              choice={classDef.skillChoices}
              picked={classSkills}
              taken={[...givenSkills, ...bgSkills]}
              onChange={setPickedClassSkills}
            />
            <FeatureChoiceList
              actor={previewActor}
              features={choosable}
              onPick={(id, picks) => setFeatureChoices((c) => ({ ...c, [id]: picks }))}
            />
          </div>
        )}

        {step === 1 && (
          <div className="space-y-3">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
              {racesList.map((r) => (
                <button
                  key={r.id}
                  onClick={() => {
                    setRaceId(r.id);
                    setSpeciesAncestry(r.ancestryChoices?.[0]?.id);
                  }}
                  className={`rounded-xl border p-3 text-left cursor-pointer ${
                    raceId === r.id ? 'border-sky-400 bg-sky-500/15' : 'border-slate-800 bg-slate-950'
                  }`}
                >
                  <div className="font-bold text-slate-100">
                    {r.name}{' '}
                    <span className="text-[10px] font-normal text-slate-400">
                      ({r.source} • {r.edition} • Speed {r.speed}ft)
                    </span>
                  </div>
                  <div className="mt-1 text-[11px] text-slate-400">{r.traits.join(' • ')}</div>
                </button>
              ))}
            </div>

            {raceDef.ancestryChoices && raceDef.ancestryChoices.length > 0 && (
              <div className="rounded-xl border border-cyan-500/40 bg-cyan-500/10 p-3 space-y-2">
                <label className="block space-y-1">
                  <span className="font-bold text-cyan-200">Choose Ancestry / Lineage for {raceDef.name}</span>
                  <select
                    value={speciesAncestry || raceDef.ancestryChoices[0].id}
                    onChange={(e) => setSpeciesAncestry(e.target.value)}
                    className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-xs"
                  >
                    {raceDef.ancestryChoices.map((ch) => (
                      <option key={ch.id} value={ch.id}>{ch.label}</option>
                    ))}
                  </select>
                </label>
                <div className="text-[11px] text-slate-200 flex flex-wrap gap-2">
                  {previewActor.resist.length > 0 && (
                    <span className="rounded bg-slate-900 px-2 py-0.5 text-emerald-300">
                      Resist: {previewActor.resist.join(', ')}
                    </span>
                  )}
                  {(previewActor.resources || []).map((r) => (
                    <span key={r.id} className="rounded bg-slate-900 px-2 py-0.5 text-amber-300">
                      {r.name}: {r.max}/{r.reset === 'short_rest' ? 'SR' : 'LR'}
                    </span>
                  ))}
                  {previewActor.actions.filter((a) => a.id.startsWith('sp-')).map((a) => (
                    <span key={a.id} className="rounded bg-slate-900 px-2 py-0.5 text-cyan-300">
                      Action: {a.name}
                    </span>
                  ))}
                </div>
              </div>
            )}
          </div>
        )}

        {step === 2 && (
          <div className="space-y-3">
            <div className="flex flex-wrap items-center gap-2">
              {[
                { id: 'point_buy', label: 'Point Buy (27)' },
                { id: 'standard', label: 'Standard Array' },
                { id: 'roll', label: 'Roll 4d6kh3' },
              ].map((m) => (
                <button
                  key={m.id}
                  onClick={() => {
                    setAbilityMode(m.id as typeof abilityMode);
                    if (m.id === 'standard') {
                      setAbilities({ str: STANDARD_ARRAY[5], dex: STANDARD_ARRAY[1], con: STANDARD_ARRAY[2], int: STANDARD_ARRAY[0], wis: STANDARD_ARRAY[3], cha: STANDARD_ARRAY[4] });
                    } else if (m.id === 'roll') {
                      roll4d6kh3();
                    }
                  }}
                  className={`rounded-lg px-3 py-1.5 font-bold cursor-pointer ${abilityMode === m.id ? 'bg-sky-600 text-white' : 'bg-slate-800 text-slate-300'}`}
                >
                  {m.label}
                </button>
              ))}
              {abilityMode === 'point_buy' && (
                <span className={`font-mono font-bold ${pointBuySpent > 27 ? 'text-rose-400' : 'text-emerald-300'}`}>
                  Points spent {pointBuySpent} / 27
                </span>
              )}
            </div>
            <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
              {(['str', 'dex', 'con', 'int', 'wis', 'cha'] as AbilityKey[]).map((ab) => (
                <div key={ab} className="rounded-xl border border-slate-800 bg-slate-950 p-3 flex items-center justify-between">
                  <div>
                    <div className="font-bold text-slate-300">{ABILITY_LABELS[ab]}</div>
                    <div className="text-[11px] text-sky-300 font-mono">Mod {formatSigned(abilityMod(abilities[ab]))}</div>
                  </div>
                  <div className="flex items-center gap-1.5">
                    <button onClick={() => setAbilities({ ...abilities, [ab]: Math.max(3, abilities[ab] - 1) })} className="h-7 w-7 rounded bg-slate-800 font-bold cursor-pointer">-</button>
                    <span className="w-7 text-center font-mono text-sm font-black">{abilities[ab]}</span>
                    <button onClick={() => setAbilities({ ...abilities, [ab]: Math.min(20, abilities[ab] + 1) })} className="h-7 w-7 rounded bg-slate-800 font-bold cursor-pointer">+</button>
                  </div>
                </div>
              ))}
            </div>
          </div>
        )}

        {step === 3 && bgDef.skillChoices && (
          <SkillPicker
            title={`${bgDef.name} skills`}
            choice={bgDef.skillChoices}
            picked={bgSkills}
            taken={[...givenSkills, ...classSkills]}
            onChange={setPickedBgSkills}
          />
        )}
        {step === 3 && (
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
            {bgsList.map((b) => (
              <button
                key={b.id}
                onClick={() => setBgId(b.id)}
                className={`rounded-xl border p-3 text-left cursor-pointer ${
                  bgId === b.id ? 'border-sky-400 bg-sky-500/15' : 'border-slate-800 bg-slate-950'
                }`}
              >
                <div className="font-bold text-slate-100">{b.name} <span className="text-[10px] text-amber-300">{b.startingGoldGp} gp</span> <span className="text-[10px] text-slate-400 font-normal">({b.source})</span></div>
                <div className="text-[11px] text-slate-400 mt-1">Skills: {b.skills.join(', ')}</div>
                {b.originFeat && <div className="text-[10px] text-emerald-300 mt-0.5">Origin Feat: {b.originFeat}</div>}
              </button>
            ))}
          </div>
        )}

        {step === 4 && (
          <div className="space-y-2">
            <input
              value={itemSearch}
              onChange={(e) => setItemSearch(e.target.value)}
              placeholder={`Search items (${itemsList.length} available)...`}
              className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-1.5 text-xs focus:border-sky-500 focus:outline-none"
            />
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
              {itemsList
                .filter((it) => !itemSearch.trim() || it.name.toLowerCase().includes(itemSearch.toLowerCase()))
                .slice(0, 60)
                .map((item) => {
                  const checked = selectedItemIds.includes(item.id);
                  return (
                    <label key={item.id} className={`flex items-center justify-between gap-2 rounded-lg border p-2 cursor-pointer ${checked ? 'border-emerald-500 bg-emerald-500/10' : 'border-slate-800 bg-slate-950'}`}>
                      <div className="flex items-center gap-2 min-w-0">
                        <input
                          type="checkbox"
                          checked={checked}
                          onChange={() =>
                            setSelectedItemIds((ids) =>
                              ids.includes(item.id) ? ids.filter((x) => x !== item.id) : [...ids, item.id]
                            )
                          }
                        />
                        <span className="truncate font-semibold">{item.name}</span>
                      </div>
                      <span className="font-mono text-[10px] text-amber-300 shrink-0">{item.costGp} gp</span>
                    </label>
                  );
                })}
            </div>
          </div>
        )}

        {step === 5 && (
          <div className="space-y-2">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="text-slate-300 flex items-center gap-1.5">
                <Sparkles className="h-4 w-4 text-indigo-400" />
                <span>Spells filtered by class <strong>{classDef.className}</strong> (Lv {level}) automatically ({spellResults.length} spells)</span>
              </div>
              <input
                value={spellSearch}
                onChange={(e) => setSpellSearch(e.target.value)}
                placeholder="Search spells..."
                className="w-48 rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-1 text-xs focus:border-sky-500 focus:outline-none"
              />
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
              {spellResults
                .filter(({ spell }) => !spellSearch.trim() || spell.name.toLowerCase().includes(spellSearch.toLowerCase()))
                .slice(0, 80)
                .map(({ spell, eligible, reason }) => {
                  const checked = selectedSpellIds.includes(spell.id);
                  return (
                    <label
                      key={spell.id}
                      className={`flex items-start justify-between gap-2 rounded-lg border p-2 ${
                        !eligible ? 'opacity-50 border-slate-800 bg-slate-950/50 cursor-not-allowed' : checked ? 'border-indigo-400 bg-indigo-500/15 cursor-pointer' : 'border-slate-800 bg-slate-950 cursor-pointer'
                      }`}
                    >
                      <div className="flex items-start gap-2 min-w-0">
                        <input
                          type="checkbox"
                          disabled={!eligible}
                          checked={checked}
                          onChange={() =>
                            setSelectedSpellIds((ids) =>
                              ids.includes(spell.id) ? ids.filter((x) => x !== spell.id) : [...ids, spell.id]
                            )
                          }
                        />
                        <div className="min-w-0">
                          <div className="font-bold truncate">{spell.name} (Lv{spell.level})</div>
                          <div className="text-[10px] text-slate-400 truncate">
                            {eligible ? `✓ Available (${spell.classes.join(', ')})` : reason}
                          </div>
                        </div>
                      </div>
                    </label>
                  );
                })}
            </div>
          </div>
        )}

        {step === 6 && (
          <div className="space-y-3">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
              {featsList.map((feat) => {
                const res = evaluateFeatPrerequisites(previewActor, feat);
                const checked = selectedFeatIds.includes(feat.id);
                return (
                  <label
                    key={feat.id}
                    className={`flex items-start gap-2 rounded-lg border p-2 ${
                      !res.eligible ? 'opacity-55 border-slate-800 bg-slate-950/50 cursor-not-allowed' : checked ? 'border-amber-400 bg-amber-500/15 cursor-pointer' : 'border-slate-800 bg-slate-950 cursor-pointer'
                    }`}
                  >
                    <input
                      type="checkbox"
                      disabled={!res.eligible}
                      checked={checked}
                      onChange={() =>
                        setSelectedFeatIds((ids) =>
                          ids.includes(feat.id) ? ids.filter((x) => x !== feat.id) : [...ids, feat.id]
                        )
                      }
                    />
                    <div className="min-w-0">
                      <div className="font-bold">{feat.name} <span className="text-[10px] font-normal text-slate-400">{feat.featCategory}</span></div>
                      {!res.eligible ? (
                        <div className="text-[10px] text-rose-300 flex items-center gap-1">
                          <AlertCircle className="h-3 w-3 shrink-0" /> {res.unmetReasons.join(', ')}
                        </div>
                      ) : (
                        <div className="text-[10px] text-emerald-300">✓ Meets Prerequisite</div>
                      )}
                    </div>
                  </label>
                );
              })}
            </div>

            {/* Optional Features (Invocations / Metamagic / Fighting Styles / Maneuvers) */}
            <div className="space-y-2 rounded-xl border border-purple-500/35 bg-purple-950/20 p-3">
              <div className="text-[11px] font-bold text-purple-200">
                Optional Features (Invocations / Metamagic / Fighting Styles / Maneuvers) — selected ({selectedOptIds.length})
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5 max-h-40 overflow-y-auto pr-1">
                {optsList.slice(0, 40).map((opt) => {
                  const checked = selectedOptIds.includes(opt.id);
                  return (
                    <label
                      key={opt.id}
                      className={`flex items-start gap-2 rounded-lg border p-2 cursor-pointer ${
                        checked ? 'border-purple-400 bg-purple-500/20' : 'border-slate-800 bg-slate-950'
                      }`}
                    >
                      <input
                        type="checkbox"
                        checked={checked}
                        onChange={() =>
                          setSelectedOptIds((ids) =>
                            ids.includes(opt.id) ? ids.filter((x) => x !== opt.id) : [...ids, opt.id]
                          )
                        }
                      />
                      <div className="min-w-0">
                        <div className="font-bold text-[11px] truncate">
                          {opt.name}{' '}
                          <span className="rounded bg-slate-800 px-1 py-0.5 text-[9px] text-purple-300 font-normal">
                            {opt.featureType.join('/')}
                          </span>
                        </div>
                        <div className="text-[10px] text-slate-400 truncate">{opt.description}</div>
                      </div>
                    </label>
                  );
                })}
              </div>
            </div>

            <div className="rounded-xl border border-sky-500/40 bg-sky-500/10 p-3 flex items-center justify-between">
              <div>
                <div className="font-black text-sm text-white">{name} — {raceDef.name} {classDef.className} Lv {level}</div>
                <div className="text-[11px] text-slate-300">Max HP ~{previewActor.maxHp} • AC {previewActor.ac} • Spells {selectedSpellIds.length} • Feats {selectedFeatIds.length} • Opts {selectedOptIds.length}</div>
              </div>
              {skillsLeft > 0 && (
                <span className="text-[11px] font-bold text-amber-300">
                  ⚠️ {skillsLeft} skill {skillsLeft === 1 ? 'choice' : 'choices'} left (steps 1 and 4)
                </span>
              )}
              {choicesLeft > 0 && (
                <span className="text-[11px] font-bold text-amber-300">
                  ⚠️ {choicesLeft} feature {choicesLeft === 1 ? 'choice' : 'choices'} left (step 1)
                </span>
              )}
              <label className="flex items-center gap-1.5 text-xs font-semibold cursor-pointer">
                <input type="checkbox" checked={spawnImmediately} onChange={(e) => setSpawnImmediately(e.target.checked)} />
                Place on map now
              </label>
            </div>
          </div>
        )}
      </div>

      {/* Footer Nav */}
      <div className="flex items-center justify-between border-t border-slate-800 pt-2.5">
        <button
          disabled={step === 0}
          onClick={() => setStep((s) => Math.max(0, s - 1))}
          className="inline-flex items-center gap-1 rounded-lg bg-slate-800 px-3 py-1.5 font-semibold disabled:opacity-40 cursor-pointer"
        >
          <ChevronLeft className="h-4 w-4" /> Back
        </button>
        {step < STEPS.length - 1 ? (
          <button
            onClick={() => setStep((s) => Math.min(STEPS.length - 1, s + 1))}
            className="inline-flex items-center gap-1 rounded-lg bg-sky-600 px-4 py-1.5 font-bold text-white hover:bg-sky-500 cursor-pointer"
          >
            Next <ChevronRight className="h-4 w-4" />
          </button>
        ) : (
          <button
            onClick={handleFinalize}
            className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-600 px-4 py-1.5 font-bold text-white hover:bg-emerald-500 cursor-pointer"
          >
            <Save className="h-4 w-4" /> Finalize &amp; Save Character
          </button>
        )}
      </div>
    </div>
  );
};
