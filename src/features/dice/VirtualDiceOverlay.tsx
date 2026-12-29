import React from 'react';
import { X, Sparkles, AlertTriangle } from 'lucide-react';
import { useAppStore } from '../../store/useAppStore';

function DiePolygon({ sides, value, kept, crit, fumble }: { sides: number; value: number; kept: boolean; crit?: boolean; fumble?: boolean }) {
  const color = crit
    ? 'from-amber-400 to-yellow-600 border-yellow-200 text-slate-950 animate-crit-glow'
    : fumble
      ? 'from-rose-600 to-red-900 border-rose-300 text-white animate-fumble-shake'
      : kept
        ? 'from-indigo-500 to-slate-800 border-sky-400/70 text-white'
        : 'from-slate-800 to-slate-900 border-slate-600 text-slate-400 opacity-50 line-through';

  const shapeClass =
    sides === 4
      ? 'clip-path-[polygon(50%_6%,96%_90%,4%_90%)]'
      : sides === 6
        ? 'rounded-lg'
        : sides === 20
          ? 'rounded-xl rotate-3'
          : 'rounded-full';

  return (
    <div
      className={`relative flex h-12 w-12 flex-col items-center justify-center border-2 bg-gradient-to-br shadow-lg animate-dice-tumble ${color} ${shapeClass}`}
      style={sides === 4 ? { borderRadius: '8px' } : undefined}
    >
      <span className="text-[9px] font-bold uppercase opacity-75">d{sides}</span>
      <span className="text-base font-black leading-none">{value}</span>
    </div>
  );
}

export const VirtualDiceOverlay: React.FC = () => {
  const latestRoll = useAppStore((s) => s.latestRoll);
  const showDiceOverlay = useAppStore((s) => s.showDiceOverlay);
  const dismissDiceOverlay = useAppStore((s) => s.dismissDiceOverlay);

  if (!showDiceOverlay || !latestRoll) return null;

  const allDice = latestRoll.groups.flatMap((g) => g.dice).slice(0, 12);

  return (
    <div
      className="fixed bottom-4 left-1/2 z-[70] -translate-x-1/2 w-[92vw] max-w-md rounded-2xl border border-sky-500/40 bg-slate-900/95 p-3.5 shadow-2xl backdrop-blur-md"
      role="status"
      aria-live="polite"
    >
      <div className="flex items-start justify-between gap-2 mb-2">
        <div className="min-w-0">
          <div className="flex items-center gap-1.5 text-xs font-bold text-sky-300 truncate">
            {latestRoll.isCrit && <Sparkles className="h-3.5 w-3.5 text-amber-400 shrink-0" />}
            {latestRoll.isFumble && <AlertTriangle className="h-3.5 w-3.5 text-rose-400 shrink-0" />}
            <span className="truncate">{latestRoll.actorName} — {latestRoll.label}</span>
          </div>
          <div className="text-[11px] text-slate-400 font-mono truncate">{latestRoll.command}</div>
        </div>
        <button
          onClick={dismissDiceOverlay}
          className="rounded-lg p-1 text-slate-400 hover:bg-slate-800 hover:text-white cursor-pointer"
          aria-label="Close dice window"
        >
          <X className="h-4 w-4" />
        </button>
      </div>

      {/* Animated SVG/CSS Polygonal Dice Row */}
      <div className="flex flex-wrap items-center justify-center gap-2 py-2 min-h-[60px]">
        {allDice.length > 0 ? (
          allDice.map((d, i) => (
            <DiePolygon
              key={`${latestRoll.id}-${i}`}
              sides={d.sides}
              value={d.value}
              kept={d.kept}
              crit={d.crit}
              fumble={d.fumble}
            />
          ))
        ) : (
          <div className="text-sm text-slate-400 font-mono">Flat Bonus</div>
        )}
      </div>

      <div className="mt-1.5 flex items-center justify-between border-t border-slate-800 pt-2">
        <div className="text-[11px] text-slate-300 font-mono truncate max-w-[65%]">
          {latestRoll.breakdownText}
        </div>
        <div className="flex items-center gap-2">
          {typeof latestRoll.dc === 'number' && (
            <span
              className={`rounded-md px-2 py-0.5 text-xs font-bold ${
                latestRoll.passed ? 'bg-emerald-500/20 text-emerald-300' : 'bg-rose-500/20 text-rose-300'
              }`}
            >
              {latestRoll.passed ? `PASS (DC ${latestRoll.dc})` : `FAIL (DC ${latestRoll.dc})`}
            </span>
          )}
          <span
            className={`rounded-lg px-2.5 py-0.5 text-lg font-black font-mono ${
              latestRoll.isCrit
                ? 'bg-amber-400/20 text-amber-300'
                : latestRoll.isFumble
                  ? 'bg-rose-500/20 text-rose-300'
                  : 'bg-sky-500/20 text-sky-200'
            }`}
          >
            {latestRoll.total}
          </span>
        </div>
      </div>
    </div>
  );
};
