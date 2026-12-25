import React, { useEffect, useState } from 'react';
import {
  Search,
  Download,
  Upload,
  Plus,
  Trash2,
  ShieldAlert,
  Globe,
  FileJson,
  Sparkles,
} from 'lucide-react';
import { db, ensureSeeded } from '../../data/db';
import {
  addBlocklistRule,
  BLOCK_2014_PRESET,
  BLOCK_2024_PRESET,
  EMPTY_BLOCKLIST,
  filterEntitiesByRulesAndBlocklist,
  parseBlocklistJson,
  removeBlocklistRule,
  serializeBlocklistJson,
} from '../../data/blocklist';
import { importHomebrewJsonText, loadFromMirrorUrl } from '../../data/mirrorAndHomebrew';
import { SRD_SOURCES } from '../../data/srd';
import { RichTagText } from '../../components/RichTagText';
import { useAppStore } from '../../store/useAppStore';
import type { AnyEntity5e, EntityCategory, Monster5e, Spell5e, Item5e, Feat5e } from '../../types/dnd';

const CATEGORIES: { id: EntityCategory; label: string }[] = [
  { id: 'monster', label: 'Bestiary (มอนสเตอร์)' },
  { id: 'spell', label: 'Spells (เวทมนตร์)' },
  { id: 'item', label: 'Items / Magic' },
  { id: 'feat', label: 'Feats' },
  { id: 'class', label: 'Classes' },
  { id: 'race', label: 'Races / Species' },
  { id: 'background', label: 'Backgrounds' },
  { id: 'condition', label: 'Conditions' },
  { id: 'table', label: 'Tables' },
];

export const CompendiumView: React.FC<{ onSpawned?: () => void }> = ({ onSpawned }) => {
  const settings = useAppStore((s) => s.settings);
  const updateSettings = useAppStore((s) => s.updateSettings);
  const entitiesVersion = useAppStore((s) => s.entitiesVersion);
  const bumpEntitiesVersion = useAppStore((s) => s.bumpEntitiesVersion);
  const spawnMonsterToken = useAppStore((s) => s.spawnMonsterToken);
  const activeSheetTokenId = useAppStore((s) => s.activeSheetTokenId);
  const tokens = useAppStore((s) => s.tokens);
  const grantSpellToActor = useAppStore((s) => s.grantSpellToActor);
  const grantFeatToActor = useAppStore((s) => s.grantFeatToActor);
  const grantItemToActor = useAppStore((s) => s.grantItemToActor);
  const perspective = useAppStore((s) => s.perspective);

  const [category, setCategory] = useState<EntityCategory>('monster');
  const [search, setSearch] = useState('');
  const [entities, setEntities] = useState<AnyEntity5e[]>([]);
  const [selected, setSelected] = useState<AnyEntity5e | null>(null);
  const [spawnCount, setSpawnCount] = useState(1);
  const [rollHp, setRollHp] = useState(false);
  const [statusMsg, setStatusMsg] = useState<string | null>(null);

  useEffect(() => {
    let alive = true;
    ensureSeeded().then(() =>
      db.entities
        .where('category')
        .equals(category)
        .toArray()
        .then((rows) => {
          if (!alive) return;
          const typed = rows as unknown as AnyEntity5e[];
          setEntities(typed);
          setSelected(typed[0] || null);
        })
    );
    return () => {
      alive = false;
    };
  }, [category, entitiesVersion]);

  const filtered = filterEntitiesByRulesAndBlocklist(
    entities,
    settings.blocklist,
    settings.ruleset
  ).filter((e) => e.name.toLowerCase().includes(search.toLowerCase()) || e.source.toLowerCase().includes(search.toLowerCase()));

  const targetActorId = activeSheetTokenId
    ? (tokens.find((t) => t.id === activeSheetTokenId)?.metadata.actorId as string | undefined)
    : (tokens[0]?.metadata.actorId as string | undefined);

  return (
    <div className="flex flex-col h-full gap-3 text-xs">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-800 pb-2">
        <div className="flex gap-1 overflow-x-auto whitespace-nowrap">
          {CATEGORIES.map((c) => (
            <button
              key={c.id}
              onClick={() => setCategory(c.id)}
              className={`rounded-lg px-2.5 py-1.5 font-semibold cursor-pointer ${
                category === c.id ? 'bg-sky-600 text-white' : 'bg-slate-800 text-slate-300 hover:text-white'
              }`}
            >
              {c.label}
            </button>
          ))}
        </div>
        <div className="relative w-full sm:w-56">
          <Search className="absolute left-2.5 top-2 h-3.5 w-3.5 text-slate-400" />
          <input
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="ค้นหาชื่อ / Source..."
            className="w-full rounded-lg border border-slate-700 bg-slate-950 pl-8 pr-2.5 py-1.5 text-xs focus:border-sky-500 focus:outline-none"
          />
        </div>
      </div>

      {statusMsg && (
        <div className="rounded-lg border border-emerald-500/40 bg-emerald-500/15 px-3 py-1.5 text-emerald-200 font-semibold">
          {statusMsg}
        </div>
      )}

      <div className="grid grid-cols-1 sm:grid-cols-5 gap-3 flex-1 min-h-0">
        {/* Left List */}
        <div className="sm:col-span-2 overflow-y-auto rounded-xl border border-slate-800 bg-slate-950/70 p-2 space-y-1">
          <div className="px-1 pb-1 text-[10px] text-slate-400">
            พบ {filtered.length} รายการ (Ruleset: {settings.ruleset})
          </div>
          {filtered.map((item) => (
            <button
              key={item.id}
              onClick={() => setSelected(item)}
              className={`w-full rounded-lg px-2.5 py-2 text-left transition cursor-pointer ${
                selected?.id === item.id
                  ? 'bg-sky-600/25 border border-sky-400/60'
                  : 'hover:bg-slate-800/70 border border-transparent'
              }`}
            >
              <div className="flex items-center justify-between gap-1">
                <span className="font-bold truncate text-slate-100">{item.name}</span>
                <span className={`rounded px-1 text-[9px] font-mono ${item.edition === '2024' ? 'bg-indigo-500/30 text-indigo-200' : item.isHomebrew ? 'bg-purple-500/30 text-purple-200' : 'bg-slate-800 text-slate-400'}`}>
                  {item.source}
                </span>
              </div>
              {item.category === 'monster' && (
                <div className="text-[10px] text-slate-400">CR {item.cr} • AC {item.ac} • HP {item.hp} • {item.size} {item.type}</div>
              )}
              {item.category === 'spell' && (
                <div className="text-[10px] text-slate-400">Lv{item.level} {item.school} • {item.classes.slice(0, 3).join(', ')}</div>
              )}
              {item.category === 'item' && (
                <div className="text-[10px] text-slate-400">{item.rarity !== 'none' ? item.rarity : item.itemType} • {item.costGp} gp</div>
              )}
              {item.category === 'feat' && (
                <div className="text-[10px] text-slate-400">{item.featCategory}</div>
              )}
            </button>
          ))}
        </div>

        {/* Right Preview */}
        <div className="sm:col-span-3 overflow-y-auto rounded-xl border border-slate-800 bg-slate-950/90 p-3.5 space-y-3">
          {!selected ? (
            <div className="text-center text-slate-500 py-10">เลือกรายการทางซ้ายเพื่อดูรายละเอียด</div>
          ) : (
            <>
              <div className="flex flex-wrap items-start justify-between gap-2 border-b border-slate-800 pb-2.5">
                <div>
                  <h3 className="text-base font-black text-white">{selected.name}</h3>
                  <div className="text-[11px] text-slate-400">
                    Source: {selected.source} • Edition: {selected.edition}
                  </div>
                </div>

                {selected.category === 'monster' && (
                  <div className="flex flex-wrap items-center gap-1.5">
                    <input
                      type="number"
                      min={1}
                      max={8}
                      value={spawnCount}
                      onChange={(e) => setSpawnCount(Math.max(1, Math.min(8, Number(e.target.value) || 1)))}
                      className="w-12 rounded border border-slate-700 bg-slate-900 px-1.5 py-1 text-center font-mono"
                    />
                    <label className="flex items-center gap-1 text-[10px] text-slate-300 cursor-pointer">
                      <input type="checkbox" checked={rollHp} onChange={(e) => setRollHp(e.target.checked)} />
                      Roll HP
                    </label>
                    <button
                      onClick={() => {
                        spawnMonsterToken(selected as Monster5e, { count: spawnCount, rollHp });
                        setStatusMsg(`เสก ${selected.name} ×${spawnCount} ลงแมพแล้ว!`);
                        onSpawned?.();
                      }}
                      className="inline-flex items-center gap-1 rounded-lg bg-sky-600 px-3 py-1.5 font-bold text-white hover:bg-sky-500 cursor-pointer"
                    >
                      <Plus className="h-3.5 w-3.5" /> Spawn Token
                    </button>
                  </div>
                )}

                {selected.category === 'spell' && targetActorId && perspective === 'GM' && (
                  <button
                    onClick={() => {
                      grantSpellToActor(targetActorId, selected as Spell5e);
                      setStatusMsg(`DM มอบคาถา ${selected.name} แล้ว!`);
                    }}
                    className="rounded-lg bg-amber-500 px-3 py-1.5 font-bold text-slate-950 hover:bg-amber-400 cursor-pointer"
                  >
                    <Sparkles className="inline h-3.5 w-3.5 mr-1" /> DM Grant Spell
                  </button>
                )}

                {selected.category === 'feat' && targetActorId && perspective === 'GM' && (
                  <button
                    onClick={() => {
                      grantFeatToActor(targetActorId, selected as Feat5e);
                      setStatusMsg(`DM มอบ Feat ${selected.name} (ข้าม Prerequisite) แล้ว!`);
                    }}
                    className="rounded-lg bg-amber-500 px-3 py-1.5 font-bold text-slate-950 hover:bg-amber-400 cursor-pointer"
                  >
                    DM Grant Feat
                  </button>
                )}

                {selected.category === 'item' && targetActorId && (
                  <button
                    onClick={() => {
                      grantItemToActor(targetActorId, selected as Item5e);
                      setStatusMsg(`เพิ่ม ${selected.name} เข้า Inventory แล้ว!`);
                    }}
                    className="rounded-lg bg-emerald-600 px-3 py-1.5 font-bold text-white hover:bg-emerald-500 cursor-pointer"
                  >
                    + ใส่ Inventory
                  </button>
                )}
              </div>

              {selected.category === 'monster' && (
                <div className="space-y-2.5">
                  <div className="grid grid-cols-3 gap-2 rounded-lg bg-slate-900 p-2 text-center">
                    <div><div className="text-[10px] text-slate-400">AC</div><div className="font-mono font-bold text-sky-300">{selected.ac}</div></div>
                    <div><div className="text-[10px] text-slate-400">HP</div><div className="font-mono font-bold text-emerald-300">{selected.hp} ({selected.hpFormula})</div></div>
                    <div><div className="text-[10px] text-slate-400">Speed</div><div className="font-mono font-bold">{selected.speed}</div></div>
                  </div>
                  <div className="grid grid-cols-6 gap-1 text-center font-mono text-[11px]">
                    {Object.entries(selected.abilities).map(([k, v]) => (
                      <div key={k} className="rounded bg-slate-900 p-1">
                        <div className="text-[9px] uppercase text-slate-400">{k}</div>
                        <div className="font-bold">{v}</div>
                      </div>
                    ))}
                  </div>
                  <div className="space-y-1.5">
                    {[...selected.traits, ...selected.actions].map((a) => (
                      <div key={a.id} className="rounded-lg border border-slate-800 bg-slate-900/70 p-2">
                        <span className="font-bold text-amber-200">{a.name}: </span>
                        <RichTagText text={a.description} className="text-slate-300" />
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {selected.category === 'spell' && (
                <div className="space-y-2">
                  <div className="flex flex-wrap gap-1.5 text-[10px]">
                    <span className="rounded bg-indigo-500/20 px-2 py-0.5 text-indigo-200">Level {selected.level} • {selected.school}</span>
                    <span className="rounded bg-slate-800 px-2 py-0.5">Range: {selected.range}</span>
                    <span className="rounded bg-slate-800 px-2 py-0.5">Cast: {selected.castingTime}</span>
                    {selected.concentration && <span className="rounded bg-amber-500/20 px-2 py-0.5 text-amber-300">Concentration</span>}
                    {selected.aoe && <span className="rounded bg-rose-500/20 px-2 py-0.5 text-rose-300">{selected.aoe.shape} {selected.aoe.sizeFt} ft</span>}
                  </div>
                  <div className="text-[11px] font-semibold text-sky-300">Classes: {selected.classes.join(', ')}</div>
                  <div className="leading-relaxed text-slate-200"><RichTagText text={selected.description} /></div>
                </div>
              )}

              {selected.category === 'item' && (
                <div className="space-y-2">
                  <div className="text-[11px] text-purple-300">Rarity: {selected.rarity} • {selected.costGp} gp • {selected.weightLb} lb {selected.reqAttune ? '• Requires Attunement' : ''}</div>
                  <div className="leading-relaxed text-slate-200"><RichTagText text={selected.description} /></div>
                </div>
              )}

              {selected.category === 'feat' && (
                <div className="space-y-2">
                  <div className="text-[11px] text-amber-300">Category: {selected.featCategory} • Prerequisite: {selected.prerequisite?.text || 'None'}</div>
                  <div className="leading-relaxed text-slate-200">{selected.description}</div>
                </div>
              )}

              {selected.category === 'table' && (
                <div className="space-y-1">
                  {selected.rows.map((r, i) => (
                    <div key={i} className="flex gap-2 rounded bg-slate-900 px-2 py-1">
                      <span className="font-mono text-amber-300 shrink-0">{r.min}–{r.max}</span>
                      <RichTagText text={r.result} />
                    </div>
                  ))}
                </div>
              )}

              {(selected.category === 'class' || selected.category === 'race' || selected.category === 'background' || selected.category === 'condition') && (
                <div className="text-slate-200 leading-relaxed">
                  {'description' in selected ? selected.description : ''}
                  {'effects' in selected && (
                    <ul className="mt-2 list-disc pl-5 space-y-1">
                      {selected.effects.map((ef, i) => <li key={i}>{ef}</li>)}
                    </ul>
                  )}
                </div>
              )}
            </>
          )}
        </div>
      </div>
    </div>
  );
};

export const BlocklistAndMirrorView: React.FC = () => {
  const settings = useAppStore((s) => s.settings);
  const updateSettings = useAppStore((s) => s.updateSettings);
  const bumpEntitiesVersion = useAppStore((s) => s.bumpEntitiesVersion);

  const [mirrorUrl, setMirrorUrl] = useState(settings.mirrorUrl);
  const [sourceToBlock, setSourceToBlock] = useState('XPHB');
  const [status, setStatus] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  const handleLoadMirror = async () => {
    setLoading(true);
    setStatus('กำลังเชื่อมต่อ 5e.tools Mirror...');
    const res = await loadFromMirrorUrl(mirrorUrl, setStatus);
    setLoading(false);
    if (res.error) {
      setStatus(`⚠️ ${res.error}`);
    } else {
      updateSettings({ mirrorUrl });
      bumpEntitiesVersion();
      setStatus(`✅ นำเข้าข้อมูลจาก Mirror สำเร็จ ${res.importedCount} รายการ (แคชใน IndexedDB แล้ว)`);
    }
  };

  const handleHomebrewFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const text = await file.text();
      const pack = await importHomebrewJsonText(text);
      bumpEntitiesVersion();
      setStatus(`✅ นำเข้า Homebrew "${pack.name}" (${pack.entities.length} รายการ) สำเร็จ!`);
    } catch (err) {
      setStatus(`❌ ${err instanceof Error ? err.message : 'นำเข้าไฟล์ไม่สำเร็จ'}`);
    }
  };

  const handleExportBlocklist = () => {
    const blob = new Blob([serializeBlocklistJson(settings.blocklist)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'content-blocklist.json';
    a.click();
    URL.revokeObjectURL(url);
  };

  const handleImportBlocklist = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const parsed = parseBlocklistJson(await file.text());
      updateSettings({ blocklist: parsed });
      setStatus(`✅ นำเข้า Blocklist (${parsed.blocklist.length} กฎ) สำเร็จ!`);
    } catch (err) {
      setStatus(`❌ ${err instanceof Error ? err.message : 'ไฟล์ Blocklist ไม่ถูกต้อง'}`);
    }
  };

  return (
    <div className="space-y-4 overflow-y-auto h-full text-xs pr-1">
      {status && (
        <div className="rounded-lg border border-sky-500/40 bg-sky-500/15 px-3 py-2 text-sky-100 font-semibold">
          {status}
        </div>
      )}

      {/* Ruleset Switcher */}
      <div className="rounded-xl border border-slate-800 bg-slate-950 p-3.5 space-y-2">
        <div className="font-bold text-sm text-white">โหมดกฎ D&amp;D (Ruleset)</div>
        <div className="grid grid-cols-3 gap-2">
          {[
            { id: 'both', label: 'ทั้ง 2014 + 2024' },
            { id: '2014', label: 'เฉพาะ 2014 (5e)' },
            { id: '2024', label: 'เฉพาะ 2024 (5.5e)' },
          ].map((m) => (
            <button
              key={m.id}
              onClick={() => updateSettings({ ruleset: m.id as typeof settings.ruleset })}
              className={`rounded-lg py-2 font-bold border cursor-pointer ${
                settings.ruleset === m.id ? 'border-sky-400 bg-sky-500/20 text-sky-200' : 'border-slate-800 bg-slate-900 text-slate-400'
              }`}
            >
              {m.label}
            </button>
          ))}
        </div>
      </div>

      {/* Plutonium World Content Blocklist */}
      <div className="rounded-xl border border-slate-800 bg-slate-950 p-3.5 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-1.5 font-bold text-sm text-amber-300">
            <ShieldAlert className="h-4 w-4" /> World Content Blocklist (Plutonium JSON)
          </div>
          <div className="flex gap-1.5">
            <button onClick={() => updateSettings({ blocklist: BLOCK_2024_PRESET })} className="rounded bg-amber-600 px-2 py-1 font-bold text-white cursor-pointer">บล็อก 2024 ทั้งหมด</button>
            <button onClick={() => updateSettings({ blocklist: BLOCK_2014_PRESET })} className="rounded bg-slate-700 px-2 py-1 font-bold text-white cursor-pointer">บล็อก 2014 ทั้งหมด</button>
            <button onClick={() => updateSettings({ blocklist: EMPTY_BLOCKLIST })} className="rounded bg-slate-800 px-2 py-1 text-slate-300 cursor-pointer">ล้างทั้งหมด</button>
          </div>
        </div>

        <div className="flex flex-wrap gap-2">
          <select value={sourceToBlock} onChange={(e) => setSourceToBlock(e.target.value)} className="rounded-lg border border-slate-700 bg-slate-900 px-2.5 py-1.5">
            {SRD_SOURCES.map((s) => (
              <option key={s.code} value={s.code}>{s.code} — {s.label}</option>
            ))}
          </select>
          <button
            onClick={() =>
              updateSettings({
                blocklist: addBlocklistRule(settings.blocklist, {
                  displayName: '*',
                  hash: '*',
                  category: '*',
                  source: sourceToBlock,
                }),
              })
            }
            className="rounded-lg bg-rose-600 px-3 py-1.5 font-bold text-white cursor-pointer"
          >
            + Add to Blocklist
          </button>
          <button onClick={handleExportBlocklist} className="inline-flex items-center gap-1 rounded-lg border border-slate-700 bg-slate-900 px-2.5 py-1.5 cursor-pointer">
            <Download className="h-3.5 w-3.5" /> Export JSON
          </button>
          <label className="inline-flex items-center gap-1 rounded-lg border border-slate-700 bg-slate-900 px-2.5 py-1.5 cursor-pointer">
            <Upload className="h-3.5 w-3.5" /> Import JSON
            <input type="file" accept=".json" onChange={handleImportBlocklist} className="hidden" />
          </label>
        </div>

        <div className="space-y-1">
          {settings.blocklist.blocklist.length === 0 ? (
            <div className="text-slate-500">ยังไม่มีกฎ Blocklist (แสดงเนื้อหาทั้งหมด)</div>
          ) : (
            settings.blocklist.blocklist.map((rule, idx) => (
              <div key={idx} className="flex items-center justify-between rounded bg-slate-900 px-2.5 py-1.5 font-mono">
                <span>Source: <strong className="text-amber-300">{rule.source}</strong> • Cat: {rule.category} • Name: {rule.displayName}</span>
                <button
                  onClick={() => updateSettings({ blocklist: removeBlocklistRule(settings.blocklist, idx) })}
                  className="text-rose-400 hover:text-rose-300 cursor-pointer"
                >
                  <Trash2 className="h-3.5 w-3.5" />
                </button>
              </div>
            ))
          )}
        </div>
      </div>

      {/* 5e.tools Mirror Loader */}
      <div className="rounded-xl border border-slate-800 bg-slate-950 p-3.5 space-y-2">
        <div className="flex items-center gap-1.5 font-bold text-sm text-sky-300">
          <Globe className="h-4 w-4" /> 5e.tools Mirror URL (แคชลง IndexedDB)
        </div>
        <div className="flex gap-2">
          <input
            value={mirrorUrl}
            onChange={(e) => setMirrorUrl(e.target.value)}
            placeholder="https://your-5etools-mirror.example"
            className="flex-1 rounded-lg border border-slate-700 bg-slate-900 px-3 py-1.5 font-mono"
          />
          <button disabled={loading} onClick={handleLoadMirror} className="rounded-lg bg-sky-600 px-4 py-1.5 font-bold text-white cursor-pointer disabled:opacity-50">
            {loading ? 'กำลังโหลด...' : 'ดึงข้อมูล'}
          </button>
        </div>
      </div>

      {/* Homebrew Importer */}
      <div className="rounded-xl border border-slate-800 bg-slate-950 p-3.5 space-y-2">
        <div className="flex items-center gap-1.5 font-bold text-sm text-purple-300">
          <FileJson className="h-4 w-4" /> นำเข้า Homebrew JSON (5e.tools Format)
        </div>
        <label className="inline-flex items-center gap-2 rounded-lg border border-dashed border-purple-500/60 bg-purple-500/10 px-4 py-2 font-bold text-purple-200 hover:bg-purple-500/20 cursor-pointer">
          <Upload className="h-4 w-4" /> เลือกไฟล์ .json (Monster / Spell / Item)
          <input type="file" accept=".json" onChange={handleHomebrewFile} className="hidden" />
        </label>
      </div>
    </div>
  );
};
