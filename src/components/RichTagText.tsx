import React from 'react';
import { formatDistance, parse5eToolsTags } from '../data/tagParser';
import { useAppStore } from '../store/useAppStore';

interface RichTagTextProps {
  text: string;
  className?: string;
}

export const RichTagText: React.FC<RichTagTextProps> = ({ text, className }) => {
  const metricMode = useAppStore((s) => s.settings.metricMode);
  const rollAvrae = useAppStore((s) => s.rollAvrae);
  const setActiveModalTab = useAppStore((s) => s.setActiveModalTab);
  const tokens = parse5eToolsTags(formatDistance(text, metricMode));

  return (
    <span className={className}>
      {tokens.map((tok, idx) => {
        if (tok.type === 'roll') {
          return (
            <button
              key={idx}
              type="button"
              onClick={() => rollAvrae(tok.value)}
              className="mx-0.5 inline-flex items-center rounded bg-sky-500/20 px-1.5 py-0.5 font-mono text-[11px] font-semibold text-sky-300 hover:bg-sky-500/35 border border-sky-400/30 cursor-pointer transition"
              title={`คลิกเพื่อทอย ${tok.value}`}
            >
              🎲 {tok.label}
            </button>
          );
        }
        if (tok.type === 'dc') {
          return (
            <span
              key={idx}
              className="mx-0.5 inline-flex items-center rounded bg-amber-500/20 px-1.5 py-0.5 font-mono text-[11px] font-semibold text-amber-300 border border-amber-400/30"
            >
              {tok.label}
            </span>
          );
        }
        if (tok.type === 'condition') {
          return (
            <span
              key={idx}
              className="mx-0.5 inline-flex items-center rounded bg-rose-500/20 px-1.5 py-0.5 text-[11px] font-semibold text-rose-300 border border-rose-400/30"
            >
              {tok.label}
            </span>
          );
        }
        if (tok.type === 'entity') {
          return (
            <button
              key={idx}
              type="button"
              onClick={() => setActiveModalTab('compendium')}
              className="mx-0.5 inline-flex items-center rounded bg-indigo-500/20 px-1.5 py-0.5 text-[11px] font-semibold text-indigo-300 underline decoration-dotted hover:bg-indigo-500/35 cursor-pointer"
              title={`ดูข้อมูล ${tok.value} ใน 5e.tools`}
            >
              {tok.label}
            </button>
          );
        }
        if (tok.type === 'atk' || tok.type === 'recharge') {
          return (
            <span key={idx} className="font-semibold italic text-slate-200 mr-1">
              {tok.label}
            </span>
          );
        }
        return <React.Fragment key={idx}>{tok.label}</React.Fragment>;
      })}
    </span>
  );
};
