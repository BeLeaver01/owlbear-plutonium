import React, { useMemo, useState } from 'react';
import { X, ArrowUpCircle, Sparkles, Dices } from 'lucide-react';
import type { ActorSheet, AbilityKey, Class5e, Feat5e, Spell5e } from '../../types/dnd';
import { SRD_CLASSES, SRD_FEATS } from '../../data/srd';
import { useCompendiumCategory } from '../../data/compendiumHooks';
import { missingMulticlassRequirements } from '../../rules/multiclassRules';
import { evaluateFeatPrerequisites } from '../../rules/featPrereqRules';
import {
  applyLevelUpToActor,
  isAsiLevel,
  needsSubclassChoice,
  type LevelUpInput,
} from '../../rules/levelUpEngine';
import { abilityMod } from '../../rules/actorMath';
import { compileFeatures } from '../../engine/compileFeatures';
import { openChoices } from '../../rules/classFeatures';
import { FeatureChoiceList } from '../features/FeatureChoices';

interface Props {
  actor: ActorSheet;
  onClose: () => void;
  onConfirm: (input: LevelUpInput) => void;
}

const ABILITIES: AbilityKey[] = ['str', 'dex', 'con', 'int', 'wis', 'cha'];

export const LevelUpModal: React.FC<Props> = ({ actor, onClose, onConfirm }) => {
  const defaultClass = actor.classes[0]?.className || 'Fighter';
  const [selectedClassName, setSelectedClassName] = useState<string>(defaultClass);
  const [subclassName, setSubclassName] = useState<string>('');
  const [hpMode, setHpMode] = useState<'average' | 'roll'>('average');
  const [rolledHitDie, setRolledHitDie] = useState<number>(6);
  const [asiMode, setAsiMode] = useState<'asi' | 'feat'>('asi');
  const [asiA, setAsiA] = useState<AbilityKey>('str');
  const [asiB, setAsiB] = useState<AbilityKey>('con');
  const [asiSplit, setAsiSplit] = useState<'plus2' | 'plus1x2'>('plus2');
  const [selectedFeatId, setSelectedFeatId] = useState<string>(SRD_FEATS[0]?.id || '');

  const [featureChoices, setFeatureChoices] = useState<Record<string, string[]>>({});

  const { items: allClasses } = useCompendiumCategory<Class5e>('class');
  const { items: spells } = useCompendiumCategory<Spell5e>('spell', { ignoreBlocklist: true });
  // One entry per class, from the character's own edition where there is one.
  const classes = useMemo(() => {
    const byName = new Map<string, Class5e>();
    const ranked = [...allClasses, ...SRD_CLASSES].sort(
      (a, b) => Number(b.edition === actor.edition) - Number(a.edition === actor.edition)
    );
    for (const c of ranked) if (!byName.has(c.className)) byName.set(c.className, c);
    return [...byName.values()].sort((a, b) => a.className.localeCompare(b.className));
  }, [actor.edition, allClasses]);
  const classDef = classes.find((c) => c.className === selectedClassName) || classes[0];
  const missing = missingMulticlassRequirements(actor, classDef, classes);
  const isAllowed = actor.allowedMulticlass?.includes(classDef.className);

  const existingClassEntry = actor.classes.find((c) => c.className === classDef.className);
  const newClassLevel = existingClassEntry ? existingClassEntry.level + 1 : 1;
  const isMulticlass = !existingClassEntry;
  const showSubclass = needsSubclassChoice(
    classDef.className,
    newClassLevel,
    existingClassEntry?.subclass,
    actor.edition === '2014' ? '2014' : '2024'
  );
  const showAsi = isAsiLevel(classDef.className, newClassLevel);

  const eligibleFeats = useMemo(
    () =>
      SRD_FEATS.filter((f) => evaluateFeatPrerequisites(actor, f).eligible),
    [actor]
  );

  const effectiveSubclass =
    subclassName || existingClassEntry?.subclass || classDef.subclasses[0]?.name;

  const preview = useMemo(() => {
    const asiChoice = showAsi
      ? asiMode === 'asi'
        ? {
            type: 'asi' as const,
            increases:
              asiSplit === 'plus2'
                ? { [asiA]: 2 }
                : asiA === asiB
                  ? { [asiA]: 2 }
                  : { [asiA]: 1, [asiB]: 1 },
          }
        : (() => {
            const feat = eligibleFeats.find((f) => f.id === selectedFeatId) || SRD_FEATS[0];
            return feat ? { type: 'feat' as const, feat } : undefined;
          })()
      : undefined;

    return applyLevelUpToActor(actor, {
      classDef,
      subclassName: showSubclass ? effectiveSubclass : existingClassEntry?.subclass,
      hpMode,
      rolledHitDie,
      asiChoice,
      featureChoices,
      library: { classes: allClasses, spells },
    });
  }, [featureChoices, allClasses, spells, actor, classDef, showSubclass, effectiveSubclass, existingClassEntry?.subclass, hpMode, rolledHitDie, showAsi, asiMode, asiSplit, asiA, asiB, eligibleFeats, selectedFeatId]);

  const before = new Set(compileFeatures(actor).features.map((f) => `${f.className}|${f.rule.id}`));
  const gained = compileFeatures(preview.actor).features.filter((f) => !before.has(`${f.className}|${f.rule.id}`));
  // What this level asks for: a feature with more choices than are made, or one chosen here just now.
  const open = openChoices(preview.actor);
  const toChoose = compileFeatures(preview.actor).features.filter(
    (f) => !f.rule.choiceOf && f.toPick > 0 && (open.includes(f) || featureChoices[f.rule.id] !== undefined)
  );
  const choicesLeft = open.length;

  const handleRollHp = () => {
    const r = Math.floor(Math.random() * classDef.hitDie) + 1;
    setHpMode('roll');
    setRolledHitDie(r);
  };

  const handleSubmit = () => {
    const asiChoice = showAsi
      ? asiMode === 'asi'
        ? {
            type: 'asi' as const,
            increases:
              asiSplit === 'plus2'
                ? { [asiA]: 2 }
                : asiA === asiB
                  ? { [asiA]: 2 }
                  : { [asiA]: 1, [asiB]: 1 },
          }
        : (() => {
            const feat = eligibleFeats.find((f) => f.id === selectedFeatId) || SRD_FEATS[0];
            return feat ? { type: 'feat' as const, feat } : undefined;
          })()
      : undefined;

    onConfirm({
      classDef,
      subclassName: showSubclass ? effectiveSubclass : existingClassEntry?.subclass,
      hpMode,
      rolledHitDie,
      asiChoice,
      featureChoices,
      library: { classes: allClasses, spells },
    });
    onClose();
  };

  const avgDie = Math.floor(classDef.hitDie / 2) + 1;
  const conMod = abilityMod(actor.abilities.con);

  return (
    <div className="fixed inset-0 z-[130] flex items-center justify-center bg-black/75 p-3">
      <div className="w-full max-w-lg rounded-2xl border border-amber-500/40 bg-slate-900 shadow-2xl overflow-hidden text-slate-100">
        <div className="flex items-center justify-between px-4 py-3 bg-gradient-to-r from-amber-900/40 to-purple-900/30 border-b border-slate-700/80">
          <div className="flex items-center gap-2">
            <ArrowUpCircle className="w-5 h-5 text-amber-400" />
            <div>
              <h3 className="text-sm font-bold text-amber-200">Level Up Wizard — {actor.name}</h3>
              <p className="text-[11px] text-slate-300">
                Current Lv {actor.level} ({actor.classes.map((c) => `${c.className} ${c.level}`).join(' / ') || 'None'}) → Lv {actor.level + 1}
              </p>
            </div>
          </div>
          <button onClick={onClose} className="p-1 rounded-lg hover:bg-slate-800 text-slate-400">
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-4 space-y-3 max-h-[75vh] overflow-y-auto">
          {/* Class / Multiclass */}
          <div>
            <label className="text-xs font-semibold text-slate-300 block mb-1">
              Choose a class (level up an existing one or Multiclass)
            </label>
            <select
              value={selectedClassName}
              onChange={(e) => {
                setSelectedClassName(e.target.value);
                setSubclassName('');
                setFeatureChoices({});
              }}
              className="w-full rounded-lg bg-slate-950 border border-slate-700 px-3 py-2 text-xs text-slate-100"
            >
              {classes.map((c) => {
                const ex = actor.classes.find((ac) => ac.className === c.className);
                return (
                  <option key={c.className} value={c.className}>
                    {c.className} (d{c.hitDie}) — {ex ? `Lv ${ex.level} → ${ex.level + 1}` : '✨ New Multiclass (Lv 1)'}
                  </option>
                );
              })}
            </select>
            {missing.length > 0 && (
              <p className={`text-[11px] mt-1 ${isAllowed ? 'text-emerald-300' : 'text-rose-300'}`}>
                {isAllowed ? '✅ The GM allowed this class' : `⛔ ${missing.join(' • ')}. Players need the GM to allow it.`}
              </p>
            )}
            {isMulticlass && (
              <p className="text-[10px] text-purple-300 mt-1">
                {classDef.className === 'Warlock'
                  ? '✦ Warlock Multiclass: creates a separate purple Pact Magic Slot (resets on a Short Rest!)'
                  : '✦ Multiclass: Standard Spell Slots are combined automatically by the 5e rules'}
              </p>
            )}
          </div>

          {/* Subclass Choice */}
          {showSubclass && classDef.subclasses.length > 0 && (
            <div>
              <label className="text-xs font-semibold text-cyan-300 block mb-1">
                Choose Subclass ({classDef.className} Lv {newClassLevel})
              </label>
              <select
                value={effectiveSubclass || ''}
                onChange={(e) => {
                  setSubclassName(e.target.value);
                  setFeatureChoices({});
                }}
                className="w-full rounded-lg bg-slate-950 border border-cyan-600/50 px-3 py-2 text-xs text-slate-100"
              >
                {classDef.subclasses.map((sc) => (
                  <option key={sc.name} value={sc.name}>
                    {sc.name}
                  </option>
                ))}
              </select>
            </div>
          )}

          {/* HP Mode */}
          <div className="rounded-xl border border-slate-700/70 bg-slate-950/60 p-3">
            <div className="text-xs font-semibold text-slate-200 mb-2">
              Increase Max HP (Hit Die d{classDef.hitDie} • CON {conMod >= 0 ? `+${conMod}` : conMod})
            </div>
            <div className="flex flex-wrap gap-2 items-center">
              <button
                onClick={() => setHpMode('average')}
                className={`px-3 py-1.5 rounded-lg text-xs border ${
                  hpMode === 'average'
                    ? 'bg-emerald-600/30 border-emerald-400 text-emerald-200'
                    : 'bg-slate-800 border-slate-700 text-slate-300'
                }`}
              >
                Average ({avgDie} + CON)
              </button>
              <button
                onClick={handleRollHp}
                className={`px-3 py-1.5 rounded-lg text-xs border flex items-center gap-1 ${
                  hpMode === 'roll'
                    ? 'bg-amber-600/30 border-amber-400 text-amber-200'
                    : 'bg-slate-800 border-slate-700 text-slate-300'
                }`}
              >
                <Dices className="w-3.5 h-3.5" /> Roll d{classDef.hitDie}
              </button>
              {hpMode === 'roll' && (
                <input
                  type="number"
                  min={1}
                  max={classDef.hitDie}
                  value={rolledHitDie}
                  onChange={(e) => setRolledHitDie(Number(e.target.value) || 1)}
                  className="w-16 rounded-lg bg-slate-900 border border-amber-500/50 px-2 py-1 text-xs text-center"
                />
              )}
              <span className="ml-auto text-xs font-bold text-emerald-300">
                +{preview.hpGained} HP
              </span>
            </div>
          </div>

          {/* ASI or Feat */}
          {showAsi && (
            <div className="rounded-xl border border-amber-500/40 bg-amber-950/20 p-3 space-y-2">
              <div className="flex items-center justify-between">
                <span className="text-xs font-bold text-amber-300 flex items-center gap-1">
                  <Sparkles className="w-3.5 h-3.5" /> ASI / Feat ({classDef.className} Lv {newClassLevel})
                </span>
                <div className="flex gap-1">
                  <button
                    onClick={() => setAsiMode('asi')}
                    className={`px-2 py-0.5 rounded text-[11px] ${asiMode === 'asi' ? 'bg-amber-500 text-slate-950 font-bold' : 'bg-slate-800 text-slate-300'}`}
                  >
                    ASI +2
                  </button>
                  <button
                    onClick={() => setAsiMode('feat')}
                    className={`px-2 py-0.5 rounded text-[11px] ${asiMode === 'feat' ? 'bg-amber-500 text-slate-950 font-bold' : 'bg-slate-800 text-slate-300'}`}
                  >
                    Feat
                  </button>
                </div>
              </div>

              {asiMode === 'asi' ? (
                <div className="space-y-2">
                  <div className="flex gap-2 text-[11px]">
                    <label className="flex items-center gap-1">
                      <input type="radio" checked={asiSplit === 'plus2'} onChange={() => setAsiSplit('plus2')} />
                      +2 to one
                    </label>
                    <label className="flex items-center gap-1">
                      <input type="radio" checked={asiSplit === 'plus1x2'} onChange={() => setAsiSplit('plus1x2')} />
                      +1 to two
                    </label>
                  </div>
                  <div className="flex gap-2">
                    <select
                      value={asiA}
                      onChange={(e) => setAsiA(e.target.value as AbilityKey)}
                      className="flex-1 rounded bg-slate-950 border border-slate-700 px-2 py-1 text-xs"
                    >
                      {ABILITIES.map((k) => (
                        <option key={k} value={k}>
                          {k.toUpperCase()} ({actor.abilities[k]})
                        </option>
                      ))}
                    </select>
                    {asiSplit === 'plus1x2' && (
                      <select
                        value={asiB}
                        onChange={(e) => setAsiB(e.target.value as AbilityKey)}
                        className="flex-1 rounded bg-slate-950 border border-slate-700 px-2 py-1 text-xs"
                      >
                        {ABILITIES.map((k) => (
                          <option key={k} value={k}>
                            {k.toUpperCase()} ({actor.abilities[k]})
                          </option>
                        ))}
                      </select>
                    )}
                  </div>
                </div>
              ) : (
                <select
                  value={selectedFeatId}
                  onChange={(e) => setSelectedFeatId(e.target.value)}
                  className="w-full rounded bg-slate-950 border border-slate-700 px-2 py-1.5 text-xs"
                >
                  {eligibleFeats.map((f) => (
                    <option key={f.id} value={f.id}>
                      {f.name} ({f.edition})
                    </option>
                  ))}
                </select>
              )}
            </div>
          )}

          <FeatureChoiceList
            actor={preview.actor}
            features={toChoose}
            onPick={(id, picks) => setFeatureChoices((c) => ({ ...c, [id]: picks }))}
          />

          {/* Live Preview */}
          <div className="rounded-xl border border-slate-700 bg-slate-950/80 p-3 space-y-1.5 text-[11px]">
            <div className="font-semibold text-cyan-300">After Level Up:</div>
            <div className="text-slate-200">{preview.summary}</div>
            {gained.length > 0 && <div className="text-emerald-200">New features: {gained.map((f) => f.rule.name).join(', ')}</div>}
            {choicesLeft > 0 && (
              <div className="text-amber-300">⚠️ {choicesLeft} feature {choicesLeft === 1 ? 'choice' : 'choices'} left. You can also choose later on the Features tab.</div>
            )}
            <div className="flex flex-wrap gap-1.5 pt-1">
              {preview.actor.spellSlots.map((p) => (
                <span
                  key={`${p.isPact ? 'pact' : 'std'}-${p.level}`}
                  className={`px-2 py-0.5 rounded-full border text-[10px] font-semibold ${
                    p.isPact
                      ? 'bg-purple-900/40 border-purple-400/60 text-purple-200'
                      : 'bg-sky-900/40 border-sky-500/40 text-sky-200'
                  }`}
                >
                  {p.isPact ? `Pact Lv${p.level} (SR): ${p.max}` : `Lv${p.level}: ${p.max}`}
                </span>
              ))}
            </div>
          </div>
        </div>

        <div className="flex justify-end gap-2 px-4 py-3 border-t border-slate-800 bg-slate-950/70">
          <button
            onClick={onClose}
            className="px-3 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-xs text-slate-300"
          >
            Cancel
          </button>
          <button
            onClick={handleSubmit}
            className="px-4 py-1.5 rounded-lg bg-amber-500 hover:bg-amber-400 text-slate-950 text-xs font-bold flex items-center gap-1"
          >
            <ArrowUpCircle className="w-3.5 h-3.5" /> Confirm Level Up
          </button>
        </div>
      </div>
    </div>
  );
};
