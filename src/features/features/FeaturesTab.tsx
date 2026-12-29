import React, { useState } from 'react';
import { AlertCircle, RefreshCw } from 'lucide-react';
import { useCompendiumCategory } from '../../data/compendiumHooks';
import { compileFeatures, featureActions, optionOf, type OwnedFeature } from '../../engine/compileFeatures';
import type { FeatureStatus, RuleParts } from '../../engine/featureTypes';
import { missingPreparedSpells, needsSync } from '../../engine/syncFeatures';
import { applyClassFeatures, openChoices, refreshFeatures } from '../../rules/classFeatures';
import { useAppStore } from '../../store/useAppStore';
import type { ActorSheet, Class5e, MonsterAction, Spell5e } from '../../types/dnd';
import { FeatureButton } from './FeatureButton';
import { FeatureChoicePicker } from './FeatureChoices';

const STATUS: Record<FeatureStatus, { label: string; title: string; className: string }> = {
  auto: { label: 'Auto', title: 'Happens by itself', className: 'bg-emerald-500/20 text-emerald-200' },
  ask: { label: 'Ask', title: 'Use its button or switch, or answer when the app asks', className: 'bg-sky-500/20 text-sky-200' },
  manual: { label: 'Manual', title: 'Use it from its text', className: 'bg-slate-700 text-slate-300' },
};

/** The feature with the options chosen for it. */
const partsOf = (f: OwnedFeature): RuleParts[] => [f.rule, ...f.picked.map((id) => optionOf(f.rule, id)).filter((o) => o !== undefined)];

const FeatureRow: React.FC<{
  tokenId: string;
  actor: ActorSheet;
  feature: OwnedFeature;
  actions: MonsterAction[];
  disabled: boolean;
  onPick: (featureId: string, picks: string[]) => void;
}> = ({ tokenId, actor, feature, actions, disabled, onPick }) => {
  const toggleCombatOption = useAppStore((s) => s.toggleCombatOption);
  const { rule } = feature;
  const parts = partsOf(feature);
  const poolIds = new Set(parts.flatMap((p) => (p.pools || []).map((x) => x.id)));
  const pools = (actor.resources || []).filter((r) => poolIds.has(r.id));
  const buttonIds = new Set(parts.flatMap((p) => (p.buttons || []).map((b) => `f-${b.id}`)));
  const buttons = actions.filter((a) => buttonIds.has(a.id));
  const switchIds = parts.flatMap((p) => [...(p.hits || []), ...(p.spells || [])]).map((r) => `f:${r.id}`);
  const switches = (actor.combatToggles || []).filter((t) => t.kind === 'feature' && switchIds.some((id) => t.id === id || t.id.startsWith(`${id}-`)));
  const status = STATUS[rule.status];
  return (
    <div className="rounded-xl border border-slate-800 bg-slate-950/75 p-2.5 space-y-1.5">
      <div className="flex items-start justify-between gap-2">
        <div className="font-bold text-slate-100">
          <span className="mr-1.5 font-mono text-[10px] text-slate-500">Lv {rule.level}</span>
          {rule.name}
        </div>
        <div className="flex shrink-0 items-center gap-1">
          {pools.map((p) => (
            <span key={p.id} title={p.name} className="rounded bg-slate-800 px-1.5 py-0.5 font-mono text-[10px] font-bold text-amber-300">
              {p.current}/{p.max}
            </span>
          ))}
          <span title={status.title} className={`rounded px-1.5 py-0.5 text-[10px] font-bold ${status.className}`}>{status.label}</span>
        </div>
      </div>
      <div className="text-[11px] leading-relaxed text-slate-300">{rule.text || 'Press Refresh features to see its text again, or read it in the book.'}</div>
      {rule.reason && <div className="text-[10px] text-amber-300/90">{rule.status === 'manual' ? 'Why manual' : 'By hand'}: {rule.reason}</div>}
      <FeatureChoicePicker actor={actor} feature={feature} disabled={disabled} onPick={onPick} />
      {(buttons.length > 0 || switches.length > 0) && (
        <div className="flex flex-wrap gap-1.5">
          {buttons.map((a) => <FeatureButton key={a.id} tokenId={tokenId} actor={actor} action={a} disabled={disabled} />)}
          {switches.map((t) => (
            <button
              key={t.id}
              type="button"
              aria-pressed={t.enabled}
              disabled={disabled}
              onClick={() => toggleCombatOption(actor.id, t.id)}
              className={`rounded-lg border px-2 py-1 text-[11px] font-bold cursor-pointer disabled:opacity-40 ${
                t.enabled ? 'border-amber-400 bg-amber-500/25 text-amber-200' : 'border-slate-700 bg-slate-900 text-slate-400'
              }`}
            >
              {t.enabled ? '✓' : '○'} {t.label}
            </button>
          ))}
        </div>
      )}
    </div>
  );
};

/** Every feature of the character's class levels, with its status, uses, choices and buttons. */
export const FeaturesTab: React.FC<{ tokenId: string; actor: ActorSheet; disabled: boolean; notify: (msg: string) => void }> = ({ tokenId, actor, disabled, notify }) => {
  const updateActor = useAppStore((s) => s.updateActor);
  const { items: classes } = useCompendiumCategory<Class5e>('class', { ignoreBlocklist: true });
  const { items: spells } = useCompendiumCategory<Spell5e>('spell', { ignoreBlocklist: true });
  const [hideManual, setHideManual] = useState(false);
  const library = { classes, spells };
  const compiled = compileFeatures(actor);
  const actions = featureActions(actor);
  const missing = missingPreparedSpells(actor);
  const open = openChoices(actor);

  const pick = (featureId: string, picks: string[]) => updateActor(actor.id, (a) => applyClassFeatures(a, library, { [featureId]: picks }));
  const refresh = () => {
    updateActor(actor.id, (a) => refreshFeatures(a, library));
    notify('Class features and spells are up to date. Spent uses and things you added yourself were kept.');
  };

  if (actor.classes.length === 0) {
    return <div className="text-[11px] text-slate-400">Creatures without class levels have no class features. Their traits are on the Actions tab.</div>;
  }
  const groups = actor.classes.flatMap((c) =>
    [undefined, c.subclass].filter((sub, i) => i === 0 || sub).map((sub) => ({
      key: `${c.className}-${sub || ''}`,
      title: sub ? `${sub} (${c.className} ${c.level})` : `${c.className} ${c.level}`,
      isMissing: Boolean(sub && compiled.missingSubclasses.some((m) => m.className === c.className && m.subclass === sub)),
      features: compiled.features.filter((f) => f.className === c.className && f.subclass === sub).sort((a, b) => a.rule.level - b.rule.level),
    }))
  );

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <label className="flex items-center gap-1.5 text-[11px] text-slate-300 cursor-pointer">
          <input type="checkbox" checked={hideManual} onChange={(e) => setHideManual(e.target.checked)} />
          Hide Manual features
        </label>
        <button
          type="button"
          disabled={disabled}
          onClick={refresh}
          title="Use this on characters made with an older version, and after you import a book"
          className="inline-flex items-center gap-1 rounded-lg border border-sky-500/40 bg-sky-600/25 px-2.5 py-1 text-[11px] font-bold text-sky-200 hover:bg-sky-600/40 cursor-pointer disabled:opacity-40"
        >
          <RefreshCw className="h-3.5 w-3.5" /> Refresh features
        </button>
      </div>

      {needsSync(actor) && (
        <div className="rounded-lg border border-sky-500/40 bg-sky-500/10 p-2 text-[11px] text-sky-200">
          This character was made with an older version. Press Refresh features to add its uses, switches and spells. Nothing you added is removed.
        </div>
      )}
      {open.length > 0 && (
        <div className="flex items-start gap-1.5 rounded-lg border border-amber-500/40 bg-amber-500/10 p-2 text-[11px] text-amber-200">
          <AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
          <span>Still to choose: {open.map((f) => f.rule.name).join(', ')}</span>
        </div>
      )}
      {missing.length > 0 && (
        <div className="rounded-lg border border-amber-500/40 bg-amber-500/10 p-2 text-[11px] text-amber-200">
          These always-prepared spells are not in your books: {missing.join(', ')}. Import a book that has them. Then press Refresh features.
        </div>
      )}

      {groups.map((g) => {
        const shown = g.features.filter((f) => !hideManual || f.rule.status !== 'manual');
        return (
          <section key={g.key} className="space-y-1.5">
            <h3 className="text-xs font-black text-sky-200">{g.title}</h3>
            {g.isMissing && (
              <div className="rounded-lg border border-slate-700 bg-slate-950 p-2 text-[11px] text-slate-300">
                Import the book to automate this subclass. Its rules are not free to include. Then press Refresh features.
              </div>
            )}
            {shown.map((f) => (
              <FeatureRow key={f.rule.id} tokenId={tokenId} actor={actor} feature={f} actions={actions} disabled={disabled} onPick={pick} />
            ))}
            {!g.isMissing && g.features.length === 0 && (
              <div className="text-[11px] text-slate-500">
                {compiled.features.some((f) => f.className === actor.classes.find((c) => g.key.startsWith(`${c.className}-`))?.className)
                  ? 'No features from this subclass at this level yet.'
                  : 'No rules for this class yet. Import its book, then press Refresh features.'}
              </div>
            )}
          </section>
        );
      })}
      <p className="text-[10px] text-slate-500">
        Class features are based on the System Reference Documents 5.1 and 5.2.1 by Wizards of the Coast LLC, licensed under CC BY 4.0.
      </p>
    </div>
  );
};
