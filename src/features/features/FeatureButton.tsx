import React, { useState } from 'react';
import { useAppStore } from '../../store/useAppStore';
import type { ActorSheet, DamageType, MonsterAction } from '../../types/dnd';

const COST_LABEL: Partial<Record<MonsterAction['category'], string>> = { action: 'Action', bonus: 'Bonus Action', reaction: 'Reaction' };

/** A button that uses a class feature or an option of an active spell. */
export const FeatureButton: React.FC<{ tokenId: string; actor: ActorSheet; action: MonsterAction; disabled?: boolean }> = ({ tokenId, actor, action, disabled }) => {
  const use = useAppStore((s) => s.useActorResourceAction);
  const [amount, setAmount] = useState('');
  const [damageType, setDamageType] = useState<DamageType | undefined>(action.damageTypes?.[0]);
  const pool = action.resourceId ? (actor.resources || []).find((r) => r.id === action.resourceId) : undefined;
  const cost = action.rule?.poolCost ?? 1;
  const isEmpty = Boolean(pool && pool.current < cost);
  const costText = COST_LABEL[action.category];
  return (
    <div className="flex flex-wrap items-center gap-1.5">
      <button
        type="button"
        disabled={disabled || isEmpty || Boolean(action.rule?.blocked)}
        title={isEmpty ? `Not enough ${pool!.name}` : action.description || undefined}
        onClick={() => {
          use(tokenId, action, {
            ...(action.rule?.askAmount ? { amount: Math.max(1, Number(amount) || pool?.current || 1) } : {}),
            ...(action.damageTypes ? { damageType } : {}),
          });
          setAmount('');
        }}
        className="rounded-lg bg-amber-500 px-2.5 py-1 text-[11px] font-bold text-slate-950 hover:bg-amber-400 cursor-pointer disabled:cursor-not-allowed disabled:opacity-40"
      >
        {action.name}
        {costText ? ` • ${costText}` : ''}
        {pool ? ` [${pool.current}/${pool.max}]` : ''}
      </button>
      {action.rule?.blocked && <span className="text-[11px] text-amber-300">{action.rule.blocked}</span>}
      {action.rule?.askAmount && (
        <input
          type="number"
          min={1}
          max={pool?.current}
          value={amount}
          onChange={(e) => setAmount(e.target.value)}
          placeholder={String(pool?.current ?? 1)}
          aria-label={`How much for ${action.name}`}
          className="w-16 rounded border border-slate-700 bg-slate-950 px-1.5 py-1 text-[11px] text-slate-100"
        />
      )}
      {action.damageTypes && action.damageTypes.length > 1 && (
        <select
          value={damageType}
          onChange={(e) => setDamageType(e.target.value as DamageType)}
          aria-label={`Damage type for ${action.name}`}
          className="rounded border border-slate-700 bg-slate-950 px-1.5 py-1 text-[11px] text-slate-100"
        >
          {action.damageTypes.map((t) => <option key={t} value={t}>{t}</option>)}
        </select>
      )}
    </div>
  );
};
