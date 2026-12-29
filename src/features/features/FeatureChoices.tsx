import React from 'react';
import { optionOf, type OwnedFeature } from '../../engine/compileFeatures';
import { getSkillTraining, SKILL_TO_ABILITY } from '../../rules/actorMath';
import type { ActorSheet } from '../../types/dnd';

interface Option {
  id: string;
  name: string;
  text?: string;
  /** Already taken through another feature, or already known. */
  taken?: boolean;
}

const ALL_DAMAGE_TYPES = ['acid', 'bludgeoning', 'cold', 'fire', 'force', 'lightning', 'necrotic', 'piercing', 'poison', 'psychic', 'radiant', 'slashing', 'thunder'];

function optionsOf(actor: ActorSheet, f: OwnedFeature): Option[] {
  const choice = f.rule.choice!;
  if (choice.options) {
    return choice.options.filter((o) => (o.minLevel ?? 0) <= f.classLevel).map((o) => ({ id: o.id, name: o.name, text: [o.text, o.reason].filter(Boolean).join(' ') }));
  }
  if (choice.from === 'my-spells') {
    return actor.spells
      .filter((s) => (choice.spellLevel ? s.level === choice.spellLevel : s.level > 0) && (!s.fromFeature || f.picked.includes(s.name)))
      .map((s) => ({ id: s.name, name: s.name }));
  }
  const training = getSkillTraining(actor);
  const list = choice.list || (choice.from === 'damage-types' ? ALL_DAMAGE_TYPES : Object.keys(SKILL_TO_ABILITY));
  return list
    .filter((id) => choice.from !== 'my-skills' || training.proficient.has(id) || f.picked.includes(id))
    .map((id) => ({
      id,
      name: id,
      taken: !f.picked.includes(id) && (choice.from === 'skills' ? training.proficient.has(id) : choice.from === 'my-skills' ? training.expert.has(id) : false),
    }));
}

/** The picker for one feature that asks the player to choose something. */
export const FeatureChoicePicker: React.FC<{
  actor: ActorSheet;
  feature: OwnedFeature;
  disabled?: boolean;
  onPick: (featureId: string, picks: string[]) => void;
}> = ({ actor, feature, disabled, onPick }) => {
  const { rule, picked, toPick } = feature;
  if (!rule.choice || toPick === 0) return null;
  const options = optionsOf(actor, feature);
  const toggle = (id: string) => {
    if (picked.includes(id)) onPick(rule.id, picked.filter((p) => p !== id));
    // With a single choice, a new pick takes the place of the old one.
    else if (toPick === 1) onPick(rule.id, [id]);
    else if (picked.length < toPick) onPick(rule.id, [...picked, id]);
  };
  const details = picked.map((id) => optionOf(rule, id)).filter((o) => o?.text);
  return (
    <div className="space-y-1">
      <div className="text-[11px] font-semibold text-slate-300">
        {rule.choice.label}: choose {toPick}{' '}
        <span className={picked.length < toPick ? 'text-amber-300' : 'text-emerald-300'}>({picked.length}/{toPick})</span>
      </div>
      {options.length === 0 ? (
        <div className="text-[10px] text-slate-500">
          {rule.choice.from === 'my-spells' ? 'Add the spell to the character first. Then choose it here.' : 'Nothing to choose from yet.'}
        </div>
      ) : (
        <div className="flex flex-wrap gap-1">
          {options.map((o) => {
            const isPicked = picked.includes(o.id);
            return (
              <button
                key={o.id}
                type="button"
                aria-pressed={isPicked}
                disabled={disabled || o.taken || (!isPicked && toPick > 1 && picked.length >= toPick)}
                title={o.taken ? 'Already known' : o.text}
                onClick={() => toggle(o.id)}
                className={`rounded-lg border px-2 py-1 text-[11px] capitalize cursor-pointer disabled:cursor-not-allowed disabled:opacity-40 ${
                  isPicked ? 'border-emerald-400 bg-emerald-500/20 text-emerald-200' : 'border-slate-700 bg-slate-900 text-slate-300'
                }`}
              >
                {o.name}
                {o.taken && ' ✓'}
              </button>
            );
          })}
        </div>
      )}
      {details.map((o) => (
        <div key={o!.id} className="text-[11px] text-slate-400">
          <strong className="text-slate-300">{o!.name}.</strong> {o!.text} {o!.reason && <span className="text-amber-300/90">{o!.reason}</span>}
        </div>
      ))}
    </div>
  );
};

/** Every choice a new character or a new level asks for. */
export const FeatureChoiceList: React.FC<{
  actor: ActorSheet;
  features: OwnedFeature[];
  onPick: (featureId: string, picks: string[]) => void;
}> = ({ actor, features, onPick }) => {
  if (features.length === 0) return null;
  return (
    <div className="rounded-xl border border-emerald-500/40 bg-emerald-950/20 p-3 space-y-3">
      <div className="text-xs font-bold text-emerald-200">Choices for class features</div>
      {features.map((f) => (
        <div key={f.rule.id} className="space-y-0.5">
          <div className="text-[11px] font-bold text-slate-100">
            {f.rule.name} <span className="font-normal text-slate-400">({f.subclass || f.className} {f.rule.level})</span>
          </div>
          <FeatureChoicePicker actor={actor} feature={f} onPick={onPick} />
        </div>
      ))}
    </div>
  );
};
