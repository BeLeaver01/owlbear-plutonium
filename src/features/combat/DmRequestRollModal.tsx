import React, { useMemo, useState } from 'react';
import { X, Megaphone, EyeOff, Lock, ChevronDown, ChevronUp } from 'lucide-react';
import { useAppStore } from '../../store/useAppStore';
import { SKILL_TO_ABILITY } from '../../rules/actorMath';
import type { AbilityKey, DamageType, SkillKey } from '../../types/dnd';

interface Props {
  onClose: () => void;
}

const ABILITIES: AbilityKey[] = ['str', 'dex', 'con', 'int', 'wis', 'cha'];
const ALL_SKILLS = Object.keys(SKILL_TO_ABILITY) as SkillKey[];
const DAMAGE_TYPES: DamageType[] = [
  'piercing',
  'slashing',
  'bludgeoning',
  'fire',
  'cold',
  'poison',
  'acid',
  'lightning',
  'thunder',
  'necrotic',
  'radiant',
  'psychic',
  'force',
];
const CONDITIONS = [
  '',
  'Prone',
  'Poisoned',
  'Restrained',
  'Frightened',
  'Paralyzed',
  'Blinded',
  'Stunned',
  'Charmed',
];

const QUICK_PRESETS: {
  label: string;
  checkType: 'save' | 'ability_check';
  ability: AbilityKey;
  skill?: SkillKey;
  title: string;
  dc: number;
}[] = [
  { label: 'Perception', checkType: 'ability_check', ability: 'wis', skill: 'perception', title: 'Perception Check', dc: 14 },
  { label: 'Stealth', checkType: 'ability_check', ability: 'dex', skill: 'stealth', title: 'Stealth Check', dc: 14 },
  { label: 'Insight', checkType: 'ability_check', ability: 'wis', skill: 'insight', title: 'Insight Check', dc: 13 },
  { label: 'Investigation', checkType: 'ability_check', ability: 'int', skill: 'investigation', title: 'Investigation Check', dc: 15 },
  { label: 'Athletics', checkType: 'ability_check', ability: 'str', skill: 'athletics', title: 'Athletics Check', dc: 14 },
  { label: 'DEX Save (Trap)', checkType: 'save', ability: 'dex', title: 'Trap (DEX Save)', dc: 15 },
  { label: 'CON Save (Poison)', checkType: 'save', ability: 'con', title: 'Poison (CON Save)', dc: 13 },
  { label: 'WIS Save (Charm)', checkType: 'save', ability: 'wis', title: 'Resist charm (WIS Save)', dc: 14 },
];

export const DmRequestRollModal: React.FC<Props> = ({ onClose }) => {
  const tokens = useAppStore((s) => s.tokens);
  const actors = useAppStore((s) => s.actors);
  const getMyTargets = useAppStore((s) => s.getMyTargets);
  const createDmRollPrompt = useAppStore((s) => s.createDmRollPrompt);

  const pcTokenIds = useMemo(
    () =>
      tokens
        .filter((t) => actors[t.metadata.actorId as string]?.kind === 'pc')
        .map((t) => t.id),
    [actors, tokens]
  );

  const [mode, setMode] = useState<'skill' | 'ability' | 'save'>('skill');
  const [skill, setSkill] = useState<SkillKey>('perception');
  const [ability, setAbility] = useState<AbilityKey>('wis');
  const [title, setTitle] = useState('Perception Check');
  const [dc, setDc] = useState(14);
  const [hideDc, setHideDc] = useState(false);
  const [blindRoll, setBlindRoll] = useState(false);
  const [selectedIds, setSelectedIds] = useState<string[]>(pcTokenIds);
  const [showHazard, setShowHazard] = useState(false);
  const [damageDice, setDamageDice] = useState('');
  const [damageType, setDamageType] = useState<DamageType>('piercing');
  const [halfOnSuccess, setHalfOnSuccess] = useState(true);
  const [conditionOnFail, setConditionOnFail] = useState('');

  const toggleId = (id: string) => {
    setSelectedIds((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]));
  };

  const applyPreset = (p: (typeof QUICK_PRESETS)[number]) => {
    if (p.checkType === 'save') {
      setMode('save');
      setAbility(p.ability);
    } else if (p.skill) {
      setMode('skill');
      setSkill(p.skill);
      setAbility(p.ability);
    }
    setTitle(p.title);
    setDc(p.dc);
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (selectedIds.length === 0) return;
    const effectiveAbility = mode === 'skill' ? SKILL_TO_ABILITY[skill] : ability;
    createDmRollPrompt({
      title: title.trim() || undefined,
      checkType: mode === 'save' ? 'save' : 'ability_check',
      ability: effectiveAbility,
      skill: mode === 'skill' ? skill : undefined,
      dc: Math.max(1, Number(dc) || 10),
      hideDc: hideDc || blindRoll,
      blindRoll,
      targetTokenIds: selectedIds,
      damageDice: damageDice.trim() || undefined,
      damageType: damageDice.trim() ? damageType : undefined,
      halfOnSuccess: damageDice.trim() ? halfOnSuccess : undefined,
      conditionOnFail: conditionOnFail || undefined,
    });
    onClose();
  };

  return (
    <div
      className="fixed inset-0 z-[140] flex items-center justify-center bg-black/75 p-3 backdrop-blur-sm"
      onClick={onClose}
    >
      <form
        onSubmit={handleSubmit}
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-md rounded-2xl border border-amber-500/50 bg-slate-900 shadow-2xl overflow-hidden text-xs text-slate-100"
      >
        <div className="flex items-center justify-between px-4 py-3 bg-gradient-to-r from-amber-900/40 to-sky-900/30 border-b border-slate-700/80">
          <div className="flex items-center gap-2">
            <Megaphone className="w-4 h-4 text-amber-400" />
            <div>
              <h3 className="font-bold text-sm text-amber-200">DM Request Roll (free-form)</h3>
              <p className="text-[10px] text-slate-300">
                Ask players for a Skill / Ability / Save roll without needing a monster
              </p>
            </div>
          </div>
          <button type="button" onClick={onClose} className="p-1 rounded-lg hover:bg-slate-800 text-slate-400 cursor-pointer">
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-4 space-y-3 max-h-[72vh] overflow-y-auto">
          {/* Quick Presets */}
          <div>
            <div className="text-[10px] font-semibold text-slate-400 mb-1">1-click quick presets:</div>
            <div className="flex flex-wrap gap-1">
              {QUICK_PRESETS.map((p) => (
                <button
                  key={p.label}
                  type="button"
                  onClick={() => applyPreset(p)}
                  className="rounded-md border border-slate-700 bg-slate-950 px-2 py-1 text-[10px] font-semibold text-sky-200 hover:border-amber-400 hover:bg-slate-800 cursor-pointer"
                >
                  {p.label}
                </button>
              ))}
            </div>
          </div>

          {/* Check Type */}
          <div className="grid grid-cols-3 gap-1 rounded-lg bg-slate-950 p-1 border border-slate-800">
            {(
              [
                { id: 'skill', label: 'Skill Check' },
                { id: 'ability', label: 'Ability Check' },
                { id: 'save', label: 'Saving Throw' },
              ] as const
            ).map((opt) => (
              <button
                key={opt.id}
                type="button"
                onClick={() => setMode(opt.id)}
                className={`rounded-md py-1.5 font-bold cursor-pointer ${
                  mode === opt.id ? 'bg-amber-500 text-slate-950' : 'text-slate-400 hover:text-white'
                }`}
              >
                {opt.label}
              </button>
            ))}
          </div>

          {/* Skill / Ability + DC */}
          <div className="grid grid-cols-3 gap-2">
            <div className="col-span-2">
              <label className="text-[10px] text-slate-400 block mb-0.5">
                {mode === 'skill' ? 'Choose Skill' : 'Choose Ability'}
              </label>
              {mode === 'skill' ? (
                <select
                  value={skill}
                  onChange={(e) => {
                    const sk = e.target.value as SkillKey;
                    setSkill(sk);
                    setAbility(SKILL_TO_ABILITY[sk]);
                    setTitle(`${sk.charAt(0).toUpperCase() + sk.slice(1)} Check`);
                  }}
                  className="w-full rounded-lg bg-slate-950 border border-slate-700 px-2.5 py-1.5 text-xs capitalize"
                >
                  {ALL_SKILLS.map((sk) => (
                    <option key={sk} value={sk}>
                      {sk} ({SKILL_TO_ABILITY[sk].toUpperCase()})
                    </option>
                  ))}
                </select>
              ) : (
                <select
                  value={ability}
                  onChange={(e) => setAbility(e.target.value as AbilityKey)}
                  className="w-full rounded-lg bg-slate-950 border border-slate-700 px-2.5 py-1.5 text-xs uppercase"
                >
                  {ABILITIES.map((ab) => (
                    <option key={ab} value={ab}>
                      {ab.toUpperCase()}
                    </option>
                  ))}
                </select>
              )}
            </div>
            <div>
              <label className="text-[10px] text-slate-400 block mb-0.5">DC</label>
              <input
                type="number"
                min={1}
                max={40}
                value={dc}
                onChange={(e) => setDc(Number(e.target.value) || 10)}
                className="w-full rounded-lg bg-slate-950 border border-slate-700 px-2.5 py-1.5 text-center font-mono font-bold text-amber-300"
              />
            </div>
          </div>

          {/* Custom Title */}
          <div>
            <label className="text-[10px] text-slate-400 block mb-0.5">Event name / description</label>
            <input
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder="e.g. Dart trap, spot tracks on the ground..."
              className="w-full rounded-lg bg-slate-950 border border-slate-700 px-2.5 py-1.5 text-xs"
            />
          </div>

          {/* Privacy Toggles */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
            <label className="flex items-center gap-2 rounded-lg border border-slate-700 bg-slate-950/70 px-2.5 py-2 cursor-pointer">
              <input
                type="checkbox"
                checked={hideDc || blindRoll}
                disabled={blindRoll}
                onChange={(e) => setHideDc(e.target.checked)}
              />
              <EyeOff className="w-3.5 h-3.5 text-sky-400 shrink-0" />
              <span className="text-[11px] font-semibold">Hide DC (do not reveal pass/fail)</span>
            </label>
            <label className="flex items-center gap-2 rounded-lg border border-purple-500/40 bg-purple-950/25 px-2.5 py-2 cursor-pointer">
              <input
                type="checkbox"
                checked={blindRoll}
                onChange={(e) => {
                  setBlindRoll(e.target.checked);
                  if (e.target.checked) setHideDc(true);
                }}
              />
              <Lock className="w-3.5 h-3.5 text-purple-400 shrink-0" />
              <span className="text-[11px] font-semibold text-purple-200">Blind Roll (only the GM sees it)</span>
            </label>
          </div>

          {/* Targets */}
          <div className="space-y-1.5">
            <div className="flex items-center justify-between gap-1">
              <span className="text-[10px] font-semibold text-slate-300">
                Choose targets ({selectedIds.length} selected) — players only see their own
              </span>
              <div className="flex gap-1 text-[10px]">
                <button
                  type="button"
                  onClick={() => setSelectedIds(pcTokenIds)}
                  className="rounded bg-slate-800 px-1.5 py-0.5 hover:bg-slate-700 cursor-pointer"
                >
                  All PCs
                </button>
                <button
                  type="button"
                  onClick={() => setSelectedIds(getMyTargets())}
                  className="rounded bg-slate-800 px-1.5 py-0.5 hover:bg-slate-700 cursor-pointer"
                >
                  Targeted
                </button>
                <button
                  type="button"
                  onClick={() => setSelectedIds([])}
                  className="rounded bg-slate-800 px-1.5 py-0.5 text-slate-400 hover:bg-slate-700 cursor-pointer"
                >
                  Clear
                </button>
              </div>
            </div>
            <div className="grid grid-cols-2 gap-1 max-h-28 overflow-y-auto rounded-lg border border-slate-800 bg-slate-950/60 p-2">
              {tokens.map((tok) => {
                const actor = actors[tok.metadata.actorId as string];
                if (!actor) return null;
                const checked = selectedIds.includes(tok.id);
                return (
                  <label
                    key={tok.id}
                    className={`flex items-center gap-1.5 rounded px-2 py-1 text-[11px] cursor-pointer ${
                      checked ? 'bg-sky-600/25 border border-sky-500/40' : 'hover:bg-slate-800 border border-transparent'
                    }`}
                  >
                    <input
                      type="checkbox"
                      checked={checked}
                      onChange={() => toggleId(tok.id)}
                    />
                    <span className="truncate font-semibold">{actor.name}</span>
                    <span className="ml-auto text-[9px] uppercase text-slate-400">
                      {actor.kind === 'pc' ? 'PC' : 'NPC'}
                    </span>
                  </label>
                );
              })}
            </div>
          </div>

          {/* Collapsible Trap / Hazard Outcome */}
          <div className="rounded-lg border border-slate-800 bg-slate-950/60">
            <button
              type="button"
              onClick={() => setShowHazard((v) => !v)}
              className="flex w-full items-center justify-between px-3 py-2 text-[11px] font-semibold text-amber-200 cursor-pointer"
            >
              <span>On a failed roll (trap / damage / Condition)</span>
              {showHazard ? <ChevronUp className="w-3.5 h-3.5" /> : <ChevronDown className="w-3.5 h-3.5" />}
            </button>
            {showHazard && (
              <div className="px-3 pb-3 space-y-2 border-t border-slate-800 pt-2">
                <div className="grid grid-cols-2 gap-2">
                  <div>
                    <label className="text-[10px] text-slate-400 block mb-0.5">Damage Dice (e.g. 2d6)</label>
                    <input
                      value={damageDice}
                      onChange={(e) => setDamageDice(e.target.value)}
                      placeholder="Optional"
                      className="w-full rounded bg-slate-900 border border-slate-700 px-2 py-1 font-mono text-xs"
                    />
                  </div>
                  <div>
                    <label className="text-[10px] text-slate-400 block mb-0.5">Damage Type</label>
                    <select
                      value={damageType}
                      onChange={(e) => setDamageType(e.target.value as DamageType)}
                      className="w-full rounded bg-slate-900 border border-slate-700 px-2 py-1 text-xs capitalize"
                    >
                      {DAMAGE_TYPES.map((dt) => (
                        <option key={dt} value={dt}>
                          {dt}
                        </option>
                      ))}
                    </select>
                  </div>
                </div>
                <div className="grid grid-cols-2 gap-2 items-center">
                  <div>
                    <label className="text-[10px] text-slate-400 block mb-0.5">Condition on Fail</label>
                    <select
                      value={conditionOnFail}
                      onChange={(e) => setConditionOnFail(e.target.value)}
                      className="w-full rounded bg-slate-900 border border-slate-700 px-2 py-1 text-xs"
                    >
                      {CONDITIONS.map((c) => (
                        <option key={c || 'none'} value={c}>
                          {c || 'None'}
                        </option>
                      ))}
                    </select>
                  </div>
                  <label className="flex items-center gap-1.5 pt-3 text-[11px] cursor-pointer">
                    <input
                      type="checkbox"
                      checked={halfOnSuccess}
                      onChange={(e) => setHalfOnSuccess(e.target.checked)}
                    />
                    Half on a success
                  </label>
                </div>
              </div>
            )}
          </div>
        </div>

        <div className="flex justify-end gap-2 px-4 py-3 border-t border-slate-800 bg-slate-950/70">
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg bg-slate-800 px-3 py-1.5 text-xs text-slate-300 hover:bg-slate-700 cursor-pointer"
          >
            Cancel
          </button>
          <button
            type="submit"
            disabled={selectedIds.length === 0}
            className="inline-flex items-center gap-1.5 rounded-lg bg-amber-500 px-4 py-1.5 text-xs font-black text-slate-950 hover:bg-amber-400 disabled:opacity-40 cursor-pointer"
          >
            <Megaphone className="w-3.5 h-3.5" /> Send roll request ({selectedIds.length})
          </button>
        </div>
      </form>
    </div>
  );
};
