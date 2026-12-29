import React, { useState } from 'react';
import { X, Wand2, RotateCcw } from 'lucide-react';
import { useAppStore } from '../../store/useAppStore';
import { useCompendiumCategory } from '../../data/compendiumHooks';
import { isWildShapeForm } from '../../rules/characterBuilders';
import type { Monster5e } from '../../types/dnd';

export const PolymorphModal: React.FC = () => {
  const tokenId = useAppStore((s) => s.polymorphTokenId);
  const tokens = useAppStore((s) => s.tokens);
  const actors = useAppStore((s) => s.actors);
  const setPolymorphTokenId = useAppStore((s) => s.setPolymorphTokenId);
  const polymorphToken = useAppStore((s) => s.polymorphToken);
  const restoreTokenForm = useAppStore((s) => s.restoreTokenForm);
  const action = useAppStore((s) => s.polymorphAction);
  const useAction = useAppStore((s) => s.useActorResourceAction);
  const { items: monsters } = useCompendiumCategory<Monster5e>('monster');

  const [picked, setMode] = useState<'wild_shape' | 'polymorph' | 'custom'>('wild_shape');
  // Opened by the Wild Shape button: only forms the druid may take, and it spends a use.
  const mode = action ? 'wild_shape' : picked;
  const [search, setSearch] = useState('');

  if (!tokenId) return null;
  const tok = tokens.find((t) => t.id === tokenId);
  const actor = tok ? actors[tok.metadata.actorId as string] : undefined;
  if (!tok || !actor) return null;

  const q = search.trim().toLowerCase();
  const forms = monsters
    .filter((m) => (mode === 'wild_shape' ? m.type.toLowerCase().includes('beast') : true))
    .filter((m) => !action || isWildShapeForm(actor, m))
    .filter((m) => !q || m.name.toLowerCase().includes(q) || m.source.toLowerCase().includes(q))
    .slice(0, 80);

  return (
    <div className="fixed inset-0 z-[65] flex items-center justify-center bg-slate-950/75 p-4 backdrop-blur-sm">
      <div className="w-full max-w-lg rounded-2xl border border-slate-700 bg-slate-900 shadow-2xl overflow-hidden">
        <div className="flex items-center justify-between border-b border-slate-800 px-4 py-3">
          <div className="flex items-center gap-2 font-bold text-sm">
            <Wand2 className="h-4 w-4 text-purple-400" />
            <span>Polymorpher / Wild Shape — {actor.name}</span>
          </div>
          <button
            onClick={() => setPolymorphTokenId(null)}
            className="rounded-lg p-1 text-slate-400 hover:bg-slate-800 hover:text-white cursor-pointer"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="p-4 space-y-3">
          {actor.polymorph && (
            <button
              onClick={() => {
                restoreTokenForm(tokenId);
                setPolymorphTokenId(null);
              }}
              className="flex w-full items-center justify-center gap-2 rounded-xl bg-amber-500 py-2 text-xs font-bold text-slate-950 hover:bg-amber-400 cursor-pointer"
            >
              <RotateCcw className="h-4 w-4" />
              &laquo; Restore Transformation (original form: {actor.polymorph.originalName})
            </button>
          )}

          <div className="flex gap-1.5 text-xs">
            {[
              { id: 'wild_shape', label: 'Wild Shape (keep INT/WIS/CHA)' },
              { id: 'polymorph', label: 'Polymorph (replace everything)' },
              { id: 'custom', label: 'Custom' },
            ].filter((m) => !action || m.id === 'wild_shape').map((m) => (
              <button
                key={m.id}
                onClick={() => setMode(m.id as typeof mode)}
                className={`flex-1 rounded-lg py-1.5 font-semibold border cursor-pointer ${
                  mode === m.id
                    ? 'border-purple-400 bg-purple-500/20 text-purple-200'
                    : 'border-slate-700 bg-slate-950 text-slate-400'
                }`}
              >
                {m.label}
              </button>
            ))}
          </div>

          <input
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search beasts / monsters..."
            className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-xs focus:border-purple-400 focus:outline-none"
          />

          <div className="max-h-64 overflow-y-auto space-y-1.5">
            {forms.length === 0 && <p className="text-xs text-slate-400">No form fits. Import a monster book with more Beasts, or change the search.</p>}
            {forms.map((form) => (
              <div
                key={form.id}
                className="flex items-center justify-between rounded-lg border border-slate-800 bg-slate-950/70 px-3 py-2"
              >
                <div>
                  <div className="text-xs font-bold text-slate-100">
                    {form.name} <span className="text-slate-400 font-normal">(CR {form.cr} • {form.size})</span>
                  </div>
                  <div className="text-[11px] text-slate-400">
                    AC {form.ac} • HP {form.hp} • {form.speed}
                  </div>
                </div>
                <button
                  onClick={() => {
                    setPolymorphTokenId(null);
                    if (action) useAction(tokenId, action, { form });
                    else polymorphToken(tokenId, form, mode);
                  }}
                  className="rounded-lg bg-purple-600 px-3 py-1.5 text-xs font-bold text-white hover:bg-purple-500 cursor-pointer"
                >
                  Transform
                </button>
              </div>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
};
