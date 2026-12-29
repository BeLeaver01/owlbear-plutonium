import React, { useEffect, useMemo, useState } from 'react';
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
  Filter,
  Link2,
} from 'lucide-react';
import {
  addBlocklistRule,
  BLOCK_2014_PRESET,
  BLOCK_2024_PRESET,
  EMPTY_BLOCKLIST,
  parseBlocklistJson,
  removeBlocklistRule,
  serializeBlocklistJson,
} from '../../data/blocklist';
import { useCompendiumCategory } from '../../data/compendiumHooks';
import { importHomebrewJsonText, loadFromMirrorUrl } from '../../data/mirrorAndHomebrew';
import { SRD_SOURCES } from '../../data/srd';
import { generateSvgTokenDataUrl } from '../../obr/svgTokenGenerator';
import { RichTagText } from '../../components/RichTagText';
import { useAppStore } from '../../store/useAppStore';
import type { AnyEntity5e, EntityCategory, Monster5e, Spell5e, Item5e, Feat5e } from '../../types/dnd';

const PAGE_SIZE = 50;

const CATEGORIES: { id: EntityCategory; label: string }[] = [
  { id: 'monster', label: 'Bestiary (Monsters)' },
  { id: 'spell', label: 'Spells' },
  { id: 'item', label: 'Items / Magic' },
  { id: 'feat', label: 'Feats' },
  { id: 'optionalfeature', label: 'Optional Features' },
  { id: 'class', label: 'Classes' },
  { id: 'race', label: 'Races / Species' },
  { id: 'background', label: 'Backgrounds' },
  { id: 'condition', label: 'Conditions' },
  { id: 'table', label: 'Tables' },
];

function parseCrValue(cr: string): number {
  const s = String(cr || '0').trim();
  if (s.includes('/')) {
    const [a, b] = s.split('/').map(Number);
    return b ? a / b : 0;
  }
  const n = Number(s);
  return Number.isFinite(n) ? n : 0;
}

export const CompendiumView: React.FC<{ onSpawned?: () => void }> = ({ onSpawned }) => {
  const settings = useAppStore((s) => s.settings);
  const spawnMonsterToken = useAppStore((s) => s.spawnMonsterToken);
  const isGm = useAppStore((s) => (s.liveObrMode ? s.obrRole : s.perspective) === 'GM');
  const bindMonsterToToken = useAppStore((s) => s.bindMonsterToToken);
  const pendingBindTokenId = useAppStore((s) => s.pendingBindTokenId);
  const setPendingBindTokenId = useAppStore((s) => s.setPendingBindTokenId);
  const activeSheetTokenId = useAppStore((s) => s.activeSheetTokenId);
  const tokens = useAppStore((s) => s.tokens);
  const grantSpellToActor = useAppStore((s) => s.grantSpellToActor);
  const grantFeatToActor = useAppStore((s) => s.grantFeatToActor);
  const grantItemToActor = useAppStore((s) => s.grantItemToActor);
  const perspective = useAppStore((s) => s.perspective);

  const [category, setCategory] = useState<EntityCategory>('monster');
  const [search, setSearch] = useState('');
  const [sourceFilter, setSourceFilter] = useState('all');
  const [editionFilter, setEditionFilter] = useState<'all' | '2014' | '2024' | 'homebrew'>('all');
  const [crRange, setCrRange] = useState('all');
  const [monsterTypeFilter, setMonsterTypeFilter] = useState('all');
  const [spellLevelFilter, setSpellLevelFilter] = useState('all');
  const [spellClassFilter, setSpellClassFilter] = useState('all');
  const [itemRarityFilter, setItemRarityFilter] = useState('all');
  const [attuneOnly, setAttuneOnly] = useState(false);
  const [visibleCount, setVisibleCount] = useState(PAGE_SIZE);

  const [selected, setSelected] = useState<AnyEntity5e | null>(null);
  const [spawnCount, setSpawnCount] = useState(1);
  const [rollHp, setRollHp] = useState(false);
  const [spawning, setSpawning] = useState(false);
  const [statusMsg, setStatusMsg] = useState<string | null>(null);

  const { items: entities, sources, loading } = useCompendiumCategory<AnyEntity5e>(category);

  // Reset category-specific facets when switching tabs
  useEffect(() => {
    setSourceFilter('all');
    setCrRange('all');
    setMonsterTypeFilter('all');
    setSpellLevelFilter('all');
    setSpellClassFilter('all');
    setItemRarityFilter('all');
    setAttuneOnly(false);
    setVisibleCount(PAGE_SIZE);
  }, [category]);

  useEffect(() => {
    setVisibleCount(PAGE_SIZE);
  }, [search, sourceFilter, editionFilter, crRange, monsterTypeFilter, spellLevelFilter, spellClassFilter, itemRarityFilter, attuneOnly]);

  const monsterTypes = useMemo(() => {
    if (category !== 'monster') return [];
    const set = new Set<string>();
    entities.forEach((e) => {
      if (e.category === 'monster' && e.type) {
        set.add(e.type.split('(')[0].trim().toLowerCase());
      }
    });
    return Array.from(set).sort();
  }, [category, entities]);

  const spellClasses = useMemo(() => {
    if (category !== 'spell') return [];
    const set = new Set<string>();
    entities.forEach((e) => {
      if (e.category === 'spell') {
        e.classes.forEach((c) => set.add(c));
      }
    });
    return Array.from(set).sort();
  }, [category, entities]);

  const itemRarities = useMemo(() => {
    if (category !== 'item') return [];
    const set = new Set<string>();
    entities.forEach((e) => {
      if (e.category === 'item' && e.rarity) set.add(e.rarity);
    });
    return Array.from(set).sort();
  }, [category, entities]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return entities.filter((e) => {
      if (q && !e.name.toLowerCase().includes(q) && !e.source.toLowerCase().includes(q)) return false;
      if (sourceFilter !== 'all' && e.source !== sourceFilter) return false;
      if (editionFilter === 'homebrew' && !e.isHomebrew) return false;
      if ((editionFilter === '2014' || editionFilter === '2024') && e.edition !== editionFilter) return false;

      if (e.category === 'monster') {
        if (crRange !== 'all') {
          const cr = parseCrValue(e.cr);
          if (crRange === '0-1' && !(cr >= 0 && cr <= 1)) return false;
          if (crRange === '2-4' && !(cr >= 2 && cr <= 4)) return false;
          if (crRange === '5-10' && !(cr >= 5 && cr <= 10)) return false;
          if (crRange === '11-16' && !(cr >= 11 && cr <= 16)) return false;
          if (crRange === '17+' && !(cr >= 17)) return false;
        }
        if (monsterTypeFilter !== 'all') {
          const t = (e.type || '').split('(')[0].trim().toLowerCase();
          if (t !== monsterTypeFilter) return false;
        }
      }

      if (e.category === 'spell') {
        if (spellLevelFilter !== 'all' && String(e.level) !== spellLevelFilter) return false;
        if (spellClassFilter !== 'all' && !e.classes.some((c) => c.toLowerCase() === spellClassFilter.toLowerCase())) return false;
      }

      if (e.category === 'item') {
        if (itemRarityFilter !== 'all' && e.rarity !== itemRarityFilter) return false;
        if (attuneOnly && !e.reqAttune) return false;
      }

      return true;
    });
  }, [entities, search, sourceFilter, editionFilter, crRange, monsterTypeFilter, spellLevelFilter, spellClassFilter, itemRarityFilter, attuneOnly]);

  useEffect(() => {
    if (!selected || !filtered.some((e) => e.id === selected.id)) {
      setSelected(filtered[0] || null);
    }
  }, [filtered, selected]);

  const pageItems = filtered.slice(0, visibleCount);
  const hasMore = filtered.length > visibleCount;

  const targetActorId = activeSheetTokenId
    ? (tokens.find((t) => t.id === activeSheetTokenId)?.metadata.actorId as string | undefined)
    : (tokens[0]?.metadata.actorId as string | undefined);

  return (
    <div className="flex flex-col h-full gap-2.5 text-xs">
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
            placeholder="Search name / source..."
            className="w-full rounded-lg border border-slate-700 bg-slate-950 pl-8 pr-2.5 py-1.5 text-xs focus:border-sky-500 focus:outline-none"
          />
        </div>
      </div>

      {/* Faceted Filters Bar */}
      <div className="flex flex-wrap items-center gap-1.5 rounded-lg border border-slate-800 bg-slate-950/70 px-2.5 py-1.5 text-[11px]">
        <Filter className="h-3.5 w-3.5 text-sky-400 shrink-0" />
        <select
          value={sourceFilter}
          onChange={(e) => setSourceFilter(e.target.value)}
          aria-label="Filter by book"
          className="rounded border border-slate-700 bg-slate-900 px-2 py-1 text-[11px]"
        >
          <option value="all">All books ({sources.length})</option>
          {sources.map((s) => (
            <option key={s} value={s}>{s}</option>
          ))}
        </select>
        <select
          value={editionFilter}
          onChange={(e) => setEditionFilter(e.target.value as typeof editionFilter)}
          aria-label="Filter by Edition"
          className="rounded border border-slate-700 bg-slate-900 px-2 py-1 text-[11px]"
        >
          <option value="all">All Editions</option>
          <option value="2014">2014 (5e)</option>
          <option value="2024">2024 (5.5e)</option>
          <option value="homebrew">Homebrew</option>
        </select>

        {category === 'monster' && (
          <>
            <select
              value={crRange}
              onChange={(e) => setCrRange(e.target.value)}
              aria-label="Filter by CR"
              className="rounded border border-slate-700 bg-slate-900 px-2 py-1 text-[11px]"
            >
              <option value="all">All CRs</option>
              <option value="0-1">CR 0–1</option>
              <option value="2-4">CR 2–4</option>
              <option value="5-10">CR 5–10</option>
              <option value="11-16">CR 11–16</option>
              <option value="17+">CR 17+</option>
            </select>
            <select
              value={monsterTypeFilter}
              onChange={(e) => setMonsterTypeFilter(e.target.value)}
              aria-label="Filter by monster type"
              className="rounded border border-slate-700 bg-slate-900 px-2 py-1 text-[11px] capitalize"
            >
              <option value="all">All Types</option>
              {monsterTypes.map((t) => (
                <option key={t} value={t}>{t}</option>
              ))}
            </select>
          </>
        )}

        {category === 'spell' && (
          <>
            <select
              value={spellLevelFilter}
              onChange={(e) => setSpellLevelFilter(e.target.value)}
              aria-label="Filter by spell level"
              className="rounded border border-slate-700 bg-slate-900 px-2 py-1 text-[11px]"
            >
              <option value="all">All Spell Levels</option>
              <option value="0">Cantrip (0)</option>
              {[1, 2, 3, 4, 5, 6, 7, 8, 9].map((lv) => (
                <option key={lv} value={String(lv)}>Level {lv}</option>
              ))}
            </select>
            <select
              value={spellClassFilter}
              onChange={(e) => setSpellClassFilter(e.target.value)}
              aria-label="Filter by class"
              className="rounded border border-slate-700 bg-slate-900 px-2 py-1 text-[11px]"
            >
              <option value="all">All Classes</option>
              {spellClasses.map((cl) => (
                <option key={cl} value={cl}>{cl}</option>
              ))}
            </select>
          </>
        )}

        {category === 'item' && (
          <>
            <select
              value={itemRarityFilter}
              onChange={(e) => setItemRarityFilter(e.target.value)}
              aria-label="Filter by rarity"
              className="rounded border border-slate-700 bg-slate-900 px-2 py-1 text-[11px] capitalize"
            >
              <option value="all">All Rarities</option>
              {itemRarities.map((r) => (
                <option key={r} value={r}>{r}</option>
              ))}
            </select>
            <label className="inline-flex items-center gap-1 px-1.5 text-slate-300 cursor-pointer">
              <input type="checkbox" checked={attuneOnly} onChange={(e) => setAttuneOnly(e.target.checked)} />
              Attunement
            </label>
          </>
        )}
      </div>

      {pendingBindTokenId && (
        <div className="flex items-center justify-between gap-2 rounded-lg border border-cyan-500/50 bg-cyan-950/50 px-3 py-2 text-cyan-200">
          <div className="flex items-center gap-1.5 font-semibold">
            <Link2 className="h-3.5 w-3.5 text-cyan-400" />
            Bind-to-Token mode: binding a Statblock to Token{' '}
            <strong>{tokens.find((t) => t.id === pendingBindTokenId)?.name || pendingBindTokenId}</strong>{' '}
            (keeps the current Token image)
          </div>
          <button
            onClick={() => setPendingBindTokenId(null)}
            className="text-[10px] text-slate-300 hover:text-white underline cursor-pointer"
          >
            Cancel
          </button>
        </div>
      )}

      {statusMsg && (
        <div className="rounded-lg border border-emerald-500/40 bg-emerald-500/15 px-3 py-1.5 text-emerald-200 font-semibold whitespace-pre-line">
          {statusMsg}
        </div>
      )}

      <div className="grid grid-cols-1 sm:grid-cols-5 gap-3 flex-1 min-h-0">
        {/* Left List with Pagination */}
        <div className="sm:col-span-2 overflow-y-auto rounded-xl border border-slate-800 bg-slate-950/70 p-2 space-y-1">
          <div className="flex items-center justify-between px-1 pb-1 text-[10px] text-slate-400">
            <span>{loading ? 'Loading...' : `Found ${filtered.length} entries (showing ${pageItems.length})`}</span>
            <span>Ruleset: {settings.ruleset}</span>
          </div>
          {pageItems.map((item) => (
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
              {item.category === 'optionalfeature' && (
                <div className="text-[10px] text-slate-400">{item.featureType.join(', ') || 'Optional Feature'}</div>
              )}
            </button>
          ))}
          {hasMore && (
            <button
              onClick={() => setVisibleCount((c) => c + PAGE_SIZE)}
              className="w-full rounded-lg border border-slate-700 bg-slate-900 py-2 text-[11px] font-bold text-sky-300 hover:bg-slate-800 cursor-pointer"
            >
              Load {Math.min(PAGE_SIZE, filtered.length - visibleCount)} more (remaining: {filtered.length - visibleCount})
            </button>
          )}
        </div>

        {/* Right Preview */}
        <div className="sm:col-span-3 overflow-y-auto rounded-xl border border-slate-800 bg-slate-950/90 p-3.5 space-y-3">
          {!selected ? (
            <div className="text-center text-slate-500 py-10">Choose an entry on the left to see its details</div>
          ) : (
            <>
              <div className="flex flex-wrap items-start justify-between gap-2 border-b border-slate-800 pb-2.5">
                <div className="flex items-center gap-2.5 min-w-0">
                  {selected.category === 'monster' && (() => {
                    const m = selected as Monster5e;
                    const fallbackPreview = generateSvgTokenDataUrl({ name: m.name, type: m.type, cr: m.cr });
                    return (
                      <img
                        src={m.tokenUrl || fallbackPreview}
                        alt={m.name}
                        onError={(e) => {
                          if (e.currentTarget.src !== fallbackPreview) {
                            e.currentTarget.src = fallbackPreview;
                          }
                        }}
                        className="h-12 w-12 rounded-full object-cover border border-slate-700 bg-slate-900 shrink-0"
                      />
                    );
                  })()}
                  <div className="min-w-0">
                    <h3 className="text-base font-black text-white truncate">{selected.name}</h3>
                    <div className="text-[11px] text-slate-400">
                      Source: {selected.source} • Edition: {selected.edition}
                    </div>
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
                    {(pendingBindTokenId || activeSheetTokenId) && perspective === 'GM' && (
                      <button
                        onClick={() => {
                          const targetTokId = pendingBindTokenId || activeSheetTokenId!;
                          bindMonsterToToken(targetTokId, selected as Monster5e);
                          setStatusMsg(`Bound ${selected.name} to the Token (image kept)!`);
                          onSpawned?.();
                        }}
                        className="inline-flex items-center gap-1 rounded-lg bg-cyan-600 px-3 py-1.5 font-bold text-white hover:bg-cyan-500 cursor-pointer"
                      >
                        <Link2 className="h-3.5 w-3.5" /> Bind to Selected
                      </button>
                    )}
                    {isGm && (
                      <button
                        disabled={spawning}
                        onClick={async () => {
                          setSpawning(true);
                          try {
                            const res = await spawnMonsterToken(selected as Monster5e, { count: spawnCount, rollHp });
                            if (res.ok) {
                              setStatusMsg(`Placed ${selected.name} ×${spawnCount} on the map!`);
                              onSpawned?.();
                            } else {
                              setStatusMsg(`⚠️ ${res.error || 'Could not place the Token'}`);
                            }
                          } finally {
                            setSpawning(false);
                          }
                        }}
                        className="inline-flex items-center gap-1 rounded-lg bg-sky-600 px-3 py-1.5 font-bold text-white hover:bg-sky-500 cursor-pointer disabled:opacity-50"
                      >
                        <Plus className="h-3.5 w-3.5" /> {spawning ? 'Placing...' : 'Spawn Token'}
                      </button>
                    )}
                  </div>
                )}

                {selected.category === 'spell' && targetActorId && perspective === 'GM' && (
                  <button
                    onClick={() => {
                      grantSpellToActor(targetActorId, selected as Spell5e);
                      setStatusMsg(`DM granted the spell ${selected.name}!`);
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
                      setStatusMsg(`DM granted the Feat ${selected.name} (Prerequisite skipped)!`);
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
                      setStatusMsg(`Added ${selected.name} to the Inventory!`);
                    }}
                    className="rounded-lg bg-emerald-600 px-3 py-1.5 font-bold text-white hover:bg-emerald-500 cursor-pointer"
                  >
                    + Add to Inventory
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

              {selected.category === 'optionalfeature' && (
                <div className="space-y-2">
                  <div className="text-[11px] text-cyan-300">
                    Type: {selected.featureType.join(', ') || 'General'}
                    {selected.prerequisite ? ` • Prerequisite: ${selected.prerequisite}` : ''}
                  </div>
                  <div className="leading-relaxed text-slate-200">
                    <RichTagText text={selected.description} />
                  </div>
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
    setStatus('Connecting to the 5e.tools mirror...');
    const res = await loadFromMirrorUrl(mirrorUrl, setStatus);
    setLoading(false);
    if (res.error) {
      setStatus(`⚠️ ${res.error}`);
    } else {
      updateSettings({ mirrorUrl });
      bumpEntitiesVersion();
      setStatus([`✅ Imported ${res.importedCount} entries from the mirror (cached in IndexedDB)`, ...(res.warnings || []).map((w) => `⚠️ ${w}`)].join('\n'));
    }
  };

  const handleHomebrewFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const text = await file.text();
      const pack = await importHomebrewJsonText(text);
      bumpEntitiesVersion();
      setStatus([`✅ Imported Homebrew "${pack.name}" (${pack.entities.length} entries)!`, ...pack.warnings.map((w) => `⚠️ ${w}`)].join('\n'));
    } catch (err) {
      setStatus(`❌ ${err instanceof Error ? err.message : 'Could not import the file'}`);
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
      setStatus(`✅ Imported Blocklist (${parsed.blocklist.length} rules)!`);
    } catch (err) {
      setStatus(`❌ ${err instanceof Error ? err.message : 'Invalid Blocklist file'}`);
    }
  };

  return (
    <div className="space-y-4 overflow-y-auto h-full text-xs pr-1">
      {status && (
        <div className="rounded-lg border border-sky-500/40 bg-sky-500/15 px-3 py-2 text-sky-100 font-semibold whitespace-pre-line">
          {status}
        </div>
      )}

      {/* Ruleset Switcher */}
      <div className="rounded-xl border border-slate-800 bg-slate-950 p-3.5 space-y-2">
        <div className="font-bold text-sm text-white">D&amp;D Ruleset</div>
        <div className="grid grid-cols-3 gap-2">
          {[
            { id: 'both', label: 'Both 2014 + 2024' },
            { id: '2014', label: '2014 only (5e)' },
            { id: '2024', label: '2024 only (5.5e)' },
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
            <button onClick={() => updateSettings({ blocklist: BLOCK_2024_PRESET })} className="rounded bg-amber-600 px-2 py-1 font-bold text-white cursor-pointer">Block all 2024</button>
            <button onClick={() => updateSettings({ blocklist: BLOCK_2014_PRESET })} className="rounded bg-slate-700 px-2 py-1 font-bold text-white cursor-pointer">Block all 2014</button>
            <button onClick={() => updateSettings({ blocklist: EMPTY_BLOCKLIST })} className="rounded bg-slate-800 px-2 py-1 text-slate-300 cursor-pointer">Clear all</button>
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
            <div className="text-slate-500">No Blocklist rules yet (all content is shown)</div>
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
          <Globe className="h-4 w-4" /> 5e.tools Mirror URL (cached in IndexedDB)
        </div>
        <div className="flex gap-2">
          <input
            value={mirrorUrl}
            onChange={(e) => setMirrorUrl(e.target.value)}
            placeholder="https://your-5etools-mirror.example"
            className="flex-1 rounded-lg border border-slate-700 bg-slate-900 px-3 py-1.5 font-mono"
          />
          <button disabled={loading} onClick={handleLoadMirror} className="rounded-lg bg-sky-600 px-4 py-1.5 font-bold text-white cursor-pointer disabled:opacity-50">
            {loading ? 'Loading...' : 'Fetch data'}
          </button>
        </div>
      </div>

      {/* Homebrew Importer */}
      <div className="rounded-xl border border-slate-800 bg-slate-950 p-3.5 space-y-2">
        <div className="flex items-center gap-1.5 font-bold text-sm text-purple-300">
          <FileJson className="h-4 w-4" /> Import Homebrew JSON (5e.tools Format)
        </div>
        <label className="inline-flex items-center gap-2 rounded-lg border border-dashed border-purple-500/60 bg-purple-500/10 px-4 py-2 font-bold text-purple-200 hover:bg-purple-500/20 cursor-pointer">
          <Upload className="h-4 w-4" /> Choose .json file (Monster / Spell / Item)
          <input type="file" accept=".json" onChange={handleHomebrewFile} className="hidden" />
        </label>
      </div>
    </div>
  );
};
