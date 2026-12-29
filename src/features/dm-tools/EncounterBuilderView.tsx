import React, { useEffect, useMemo, useState } from 'react';
import { Plus, Trash2, Save, Swords, Search, Dice5 } from 'lucide-react';
import type { Monster5e, SavedEncounter } from '../../types/dnd';
import { SRD_MONSTERS } from '../../data/srd';
import { db } from '../../data/db';
import { useAppStore } from '../../store/useAppStore';
import {
  crToXp,
  evaluateEncounterDifficulty2014,
  evaluateEncounterDifficulty2024,
} from '../../rules/encounterMath';

export const EncounterBuilderView: React.FC = () => {
  const savedEncounters = useAppStore((s) => s.savedEncounters);
  const saveEncounterEntry = useAppStore((s) => s.saveEncounterEntry);
  const deleteEncounterEntry = useAppStore((s) => s.deleteEncounterEntry);
  const spawnEncounter = useAppStore((s) => s.spawnEncounter);
  const setActiveModalTab = useAppStore((s) => s.setActiveModalTab);

  const [allMonsters, setAllMonsters] = useState<Monster5e[]>(SRD_MONSTERS);
  const [search, setSearch] = useState('');
  const [encName, setEncName] = useState('New Encounter');
  const [editingId, setEditingId] = useState<string | null>(null);
  const [partySize, setPartySize] = useState(4);
  const [partyLevel, setPartyLevel] = useState(5);
  const [slots, setSlots] = useState<SavedEncounter['entries']>([]);
  const [statusMsg, setStatusMsg] = useState('');

  useEffect(() => {
    let active = true;
    db.entities
      .where('category')
      .equals('monster')
      .toArray()
      .then((rows) => {
        if (active && rows.length > 0) {
          setAllMonsters(rows as Monster5e[]);
        }
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, []);

  const filteredMonsters = useMemo(() => {
    const q = search.trim().toLowerCase();
    return allMonsters
      .filter((m) => !q || m.name.toLowerCase().includes(q) || m.type.toLowerCase().includes(q) || m.cr.includes(q))
      .slice(0, 24);
  }, [allMonsters, search]);

  const partyLevels = useMemo(
    () => Array.from({ length: partySize }, () => partyLevel),
    [partySize, partyLevel]
  );

  const monsterCrs = useMemo(
    () => slots.flatMap((s) => Array.from({ length: s.count }, () => s.cr)),
    [slots]
  );

  const diff2014 = useMemo(
    () => evaluateEncounterDifficulty2014(partyLevels, monsterCrs),
    [partyLevels, monsterCrs]
  );

  const diff2024 = useMemo(
    () => evaluateEncounterDifficulty2024(partyLevels, monsterCrs),
    [partyLevels, monsterCrs]
  );

  const addMonster = (m: Monster5e) => {
    setSlots((prev) => {
      const idx = prev.findIndex((x) => x.monsterId === m.id);
      if (idx >= 0) {
        return prev.map((x, i) => (i === idx ? { ...x, count: Math.min(12, x.count + 1) } : x));
      }
      return [...prev, { monsterId: m.id, name: m.name, cr: m.cr, count: 1, rollHp: false }];
    });
  };

  const handleSave = async () => {
    if (slots.length === 0) return;
    const entry: SavedEncounter = {
      id: editingId || `enc-${Date.now()}`,
      name: encName.trim() || 'Untitled Encounter',
      partySize,
      partyLevel,
      ruleset: '2024',
      entries: slots,
      updatedAt: Date.now(),
    };
    await saveEncounterEntry(entry);
    setEditingId(entry.id);
    setStatusMsg(`Saved "${entry.name}" to Dexie v4!`);
    setTimeout(() => setStatusMsg(''), 2500);
  };

  const handleLoad = (enc: SavedEncounter) => {
    setEditingId(enc.id);
    setEncName(enc.name);
    setPartySize(enc.partySize);
    setPartyLevel(enc.partyLevel);
    setSlots(enc.entries);
  };

  const handleSpawn = async (enc: SavedEncounter, rollInit: boolean) => {
    const res = await spawnEncounter(enc, allMonsters, { rollInit });
    if (res.ok) {
      setStatusMsg(`Placed ${res.count} Tokens on the map!`);
      setTimeout(() => setActiveModalTab(null), 500);
    } else {
      setStatusMsg('No monsters found in the library, or no scene is open');
    }
  };

  const badgeColor2014 =
    diff2014.difficulty === 'Deadly'
      ? 'bg-rose-900/50 text-rose-200 border-rose-500/50'
      : diff2014.difficulty === 'Hard'
        ? 'bg-orange-900/50 text-orange-200 border-orange-500/50'
        : diff2014.difficulty === 'Medium'
          ? 'bg-amber-900/50 text-amber-200 border-amber-500/50'
          : 'bg-emerald-900/50 text-emerald-200 border-emerald-500/50';

  const badgeColor2024 =
    diff2024.difficulty === 'High'
      ? 'bg-rose-900/50 text-rose-200 border-rose-500/50'
      : diff2024.difficulty === 'Moderate'
        ? 'bg-amber-900/50 text-amber-200 border-amber-500/50'
        : 'bg-emerald-900/50 text-emerald-200 border-emerald-500/50';

  return (
    <div className="grid grid-cols-1 lg:grid-cols-12 gap-3 text-slate-100">
      {/* Left: Bestiary picker */}
      <div className="lg:col-span-5 rounded-xl border border-slate-700/80 bg-slate-900/70 p-3 flex flex-col max-h-[520px]">
        <div className="text-xs font-bold text-amber-300 mb-2">
          Monster library ({allMonsters.length} monsters)
        </div>
        <div className="relative mb-2">
          <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-2.5" />
          <input
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search name, type or CR..."
            className="w-full rounded-lg bg-slate-950 border border-slate-700 pl-8 pr-2.5 py-1.5 text-xs"
          />
        </div>
        <div className="flex-1 overflow-y-auto space-y-1 pr-1">
          {filteredMonsters.map((m) => (
            <div
              key={m.id}
              className="flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-lg bg-slate-950/70 border border-slate-800 hover:border-amber-500/40"
            >
              <div className="min-w-0">
                <div className="text-xs font-semibold truncate">{m.name}</div>
                <div className="text-[10px] text-slate-400">
                  CR {m.cr} • {crToXp(m.cr).toLocaleString()} XP • {m.type}
                </div>
              </div>
              <button
                onClick={() => addMonster(m)}
                className="px-2 py-1 rounded bg-amber-500/20 hover:bg-amber-500/40 border border-amber-500/40 text-amber-200 text-[10px] font-bold flex items-center gap-0.5 shrink-0 cursor-pointer"
              >
                <Plus className="w-3 h-3" /> Add
              </button>
            </div>
          ))}
        </div>
      </div>

      {/* Right: Encounter Composer & Saved List */}
      <div className="lg:col-span-7 space-y-3">
        <div className="rounded-xl border border-slate-700/80 bg-slate-900/70 p-3 space-y-3">
          <div className="flex flex-wrap gap-2 items-end">
            <div className="flex-1 min-w-[160px]">
              <label className="text-[10px] text-slate-400 block mb-0.5">Encounter name</label>
              <input
                value={encName}
                onChange={(e) => setEncName(e.target.value)}
                className="w-full rounded-lg bg-slate-950 border border-slate-700 px-2.5 py-1.5 text-xs"
              />
            </div>
            <div>
              <label className="text-[10px] text-slate-400 block mb-0.5">Party Size</label>
              <input
                type="number"
                min={1}
                max={12}
                value={partySize}
                onChange={(e) => setPartySize(Math.max(1, Number(e.target.value) || 1))}
                className="w-16 rounded-lg bg-slate-950 border border-slate-700 px-2 py-1.5 text-xs text-center"
              />
            </div>
            <div>
              <label className="text-[10px] text-slate-400 block mb-0.5">Avg Lv</label>
              <input
                type="number"
                min={1}
                max={20}
                value={partyLevel}
                onChange={(e) => setPartyLevel(Math.max(1, Math.min(20, Number(e.target.value) || 1)))}
                className="w-16 rounded-lg bg-slate-950 border border-slate-700 px-2 py-1.5 text-xs text-center"
              />
            </div>
          </div>

          {/* Difficulty Meters */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 text-[11px]">
            <div className={`rounded-lg border px-2.5 py-1.5 ${badgeColor2014}`}>
              <div className="font-bold">2014 Rules: {diff2014.difficulty}</div>
              <div className="text-[10px] opacity-85">
                Raw {diff2014.rawXp.toLocaleString()} ×{diff2014.multiplier} = Adj {diff2014.adjustedXp.toLocaleString()} XP
              </div>
            </div>
            <div className={`rounded-lg border px-2.5 py-1.5 ${badgeColor2024}`}>
              <div className="font-bold">2024 Rules: {diff2024.difficulty}</div>
              <div className="text-[10px] opacity-85">
                Total {diff2024.totalXp.toLocaleString()} XP (High ≥ {diff2024.budgets.high.toLocaleString()})
              </div>
            </div>
          </div>

          {/* Monster Slots */}
          <div className="space-y-1.5 max-h-[160px] overflow-y-auto">
            {slots.length === 0 ? (
              <div className="text-xs text-slate-500 py-4 text-center border border-dashed border-slate-800 rounded-lg">
                Choose monsters on the left to build an Encounter
              </div>
            ) : (
              slots.map((s) => (
                <div
                  key={s.monsterId}
                  className="flex items-center gap-2 rounded-lg bg-slate-950 border border-slate-800 px-2.5 py-1.5 text-xs"
                >
                  <span className="font-semibold flex-1 truncate">
                    {s.name} <span className="text-[10px] text-slate-400">(CR {s.cr})</span>
                  </span>
                  <input
                    type="number"
                    min={1}
                    max={12}
                    value={s.count}
                    onChange={(e) => {
                      const next = Math.max(1, Math.min(12, Number(e.target.value) || 1));
                      setSlots((p) => p.map((x) => (x.monsterId === s.monsterId ? { ...x, count: next } : x)));
                    }}
                    className="w-12 rounded bg-slate-900 border border-slate-700 px-1 py-0.5 text-center text-xs"
                  />
                  <label className="flex items-center gap-1 text-[10px] text-slate-300 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={Boolean(s.rollHp)}
                      onChange={(e) =>
                        setSlots((p) =>
                          p.map((x) => (x.monsterId === s.monsterId ? { ...x, rollHp: e.target.checked } : x))
                        )
                      }
                    />
                    Roll HP
                  </label>
                  <button
                    onClick={() => setSlots((p) => p.filter((x) => x.monsterId !== s.monsterId))}
                    className="p-1 text-slate-400 hover:text-rose-400 cursor-pointer"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </div>
              ))
            )}
          </div>

          <div className="flex flex-wrap gap-2 items-center">
            <button
              disabled={slots.length === 0}
              onClick={handleSave}
              className="px-3 py-1.5 rounded-lg bg-sky-600 hover:bg-sky-500 disabled:opacity-40 text-white text-xs font-bold flex items-center gap-1 cursor-pointer"
            >
              <Save className="w-3.5 h-3.5" /> Save
            </button>
            <button
              disabled={slots.length === 0}
              onClick={() =>
                handleSpawn(
                  { id: 'tmp', name: encName, partySize, partyLevel, ruleset: '2024', entries: slots, updatedAt: Date.now() },
                  false
                )
              }
              className="px-3 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 disabled:opacity-40 text-white text-xs font-bold flex items-center gap-1 cursor-pointer"
            >
              <Swords className="w-3.5 h-3.5" /> Spawn Encounter
            </button>
            <button
              disabled={slots.length === 0}
              onClick={() =>
                handleSpawn(
                  { id: 'tmp', name: encName, partySize, partyLevel, ruleset: '2024', entries: slots, updatedAt: Date.now() },
                  true
                )
              }
              className="px-3 py-1.5 rounded-lg bg-amber-500 hover:bg-amber-400 disabled:opacity-40 text-slate-950 text-xs font-bold flex items-center gap-1 cursor-pointer"
            >
              <Dice5 className="w-3.5 h-3.5" /> Spawn &amp; Roll Init
            </button>
            {statusMsg && <span className="text-[11px] text-emerald-300 font-semibold">{statusMsg}</span>}
          </div>
        </div>

        {/* Saved Encounters */}
        <div className="rounded-xl border border-slate-700/80 bg-slate-900/70 p-3 space-y-2">
          <div className="text-xs font-bold text-slate-200">
            Saved Encounters ({savedEncounters.length})
          </div>
          {savedEncounters.length === 0 ? (
            <div className="text-[11px] text-slate-500">No saved Encounters yet</div>
          ) : (
            <div className="space-y-1.5 max-h-[160px] overflow-y-auto">
              {savedEncounters.map((enc) => (
                <div
                  key={enc.id}
                  className="flex items-center justify-between gap-2 rounded-lg bg-slate-950 border border-slate-800 px-2.5 py-2 text-xs"
                >
                  <div className="min-w-0 cursor-pointer" onClick={() => handleLoad(enc)}>
                    <div className="font-semibold text-amber-200 truncate">{enc.name}</div>
                    <div className="text-[10px] text-slate-400">
                      {enc.entries.map((m) => `${m.name} ×${m.count}`).join(', ')} • Party {enc.partySize} Lv{enc.partyLevel}
                    </div>
                  </div>
                  <div className="flex gap-1 shrink-0">
                    <button
                      onClick={() => handleSpawn(enc, false)}
                      className="px-2 py-1 rounded bg-emerald-600/30 hover:bg-emerald-600/50 border border-emerald-500/40 text-emerald-200 text-[10px] cursor-pointer"
                    >
                      Spawn
                    </button>
                    <button
                      onClick={() => deleteEncounterEntry(enc.id)}
                      className="p-1 text-slate-400 hover:text-rose-400 cursor-pointer"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
