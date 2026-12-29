import React, { useState } from 'react';
import {
  BookOpen,
  Download,
  Upload,
  Trash2,
  FolderUp,
  Globe,
  CheckCircle2,
  Share2,
  Sparkles,
  RefreshCw,
} from 'lucide-react';
import { OPEN5E_CATALOG, installOpen5eBook } from '../../data/open5eLoader';
import {
  download5eToolsMirrorBooks,
  exportCampaignBookPack,
  importCampaignBookPack,
  importLocal5eToolsFiles,
  scan5eToolsMirror,
  type ScannedMirror,
} from '../../data/multiBookLoader';
import { reparseInstalledBooks, toggleBookEnabled, uninstallBookBySource } from '../../data/db';
import { useInstalledBooks } from '../../data/compendiumHooks';
import { useAppStore } from '../../store/useAppStore';
import { getOfficialBookTitle } from '../../data/sourceRegistry';

export const BookShelfView: React.FC = () => {
  const { books } = useInstalledBooks();
  const settings = useAppStore((s) => s.settings);
  const updateSettings = useAppStore((s) => s.updateSettings);
  const bumpEntitiesVersion = useAppStore((s) => s.bumpEntitiesVersion);
  const perspective = useAppStore((s) => s.perspective);

  const [bookSearch, setBookSearch] = useState('');
  const [busyKey, setBusyKey] = useState<string | null>(null);
  const [progressMsg, setProgressMsg] = useState<string | null>(null);
  const [progressPct, setProgressPct] = useState<number>(0);

  const [mirrorUrl, setMirrorUrl] = useState(settings.mirrorUrl || '');
  const [scanned, setScanned] = useState<ScannedMirror | null>(null);
  const [selectedMirrorSources, setSelectedMirrorSources] = useState<string[]>([]);
  const [dragging, setDragging] = useState(false);

  const isGm = perspective === 'GM';
  const withWarnings = (msg: string, warnings?: string[]) =>
    warnings && warnings.length > 0 ? `${msg}\n${warnings.map((w) => `⚠️ ${w}`).join('\n')}` : msg;

  const handleInstallOpen5e = async (slug: string) => {
    setBusyKey(slug);
    setProgressPct(5);
    setProgressMsg(`Preparing to install ${slug}...`);
    const res = await installOpen5eBook(slug, (msg, pct) => {
      setProgressMsg(msg);
      if (typeof pct === 'number') setProgressPct(pct);
    });
    setBusyKey(null);
    if (res.error) {
      setProgressMsg(`❌ ${res.error}`);
    } else {
      bumpEntitiesVersion();
      setProgressPct(100);
      setProgressMsg(`✅ Installed "${res.book.title}" (${res.book.totalCount} entries)`);
    }
  };

  const handleUninstall = async (sourceCode: string, bookId: string, title: string) => {
    const removed = await uninstallBookBySource(sourceCode, bookId);
    bumpEntitiesVersion();
    setProgressMsg(`🗑️ Removed "${title}" (${removed} entries)`);
  };

  const handleToggleEnabled = async (bookId: string, next: boolean) => {
    await toggleBookEnabled(bookId, next);
    bumpEntitiesVersion();
  };

  const handleScanMirror = async () => {
    if (!mirrorUrl.trim()) return;
    setBusyKey('mirror-scan');
    setProgressMsg('Scanning index.json from the 5e.tools mirror...');
    const res = await scan5eToolsMirror(mirrorUrl);
    setBusyKey(null);
    if (res.sources.length === 0) {
      setProgressMsg('⚠️ index.json not found or blocked by CORS — drag in a .zip / /data folder below instead!');
      return;
    }
    setScanned(res);
    setSelectedMirrorSources(
      res.sources
        .filter((s) =>
          ['PHB', 'XPHB', 'MM', 'XMM', 'XGE', 'TCE', 'DMG', 'XDMG', 'MPMM', 'FTD', 'FRHoF', 'EFA', 'AU'].includes(s)
        )
        .slice(0, 8)
    );
    setProgressMsg(`✅ Found ${res.sources.length} books on the mirror — tick the ones you want, then press install`);
  };

  const handleInstallMirror = async () => {
    if (!scanned || selectedMirrorSources.length === 0) return;
    setBusyKey('mirror-install');
    setProgressPct(5);
    const res = await download5eToolsMirrorBooks(scanned, selectedMirrorSources, (msg, pct) => {
      setProgressMsg(msg);
      if (typeof pct === 'number') setProgressPct(pct);
    });
    setBusyKey(null);
    if (res.error) {
      setProgressMsg(`❌ ${res.error}`);
    } else {
      updateSettings({ mirrorUrl: scanned.baseUrl });
      bumpEntitiesVersion();
      setProgressPct(100);
      setProgressMsg(withWarnings(`✅ Imported ${res.totalCount} entries from the mirror (${res.books.length} books)`, res.warnings));
    }
  };

  const handleLocalFiles = async (fileList: FileList | File[]) => {
    const arr = Array.from(fileList);
    if (arr.length === 0) return;
    setBusyKey('local');
    setProgressPct(10);
    setProgressMsg(`Importing ${arr.length} files...`);
    const res = await importLocal5eToolsFiles(arr, (msg, pct) => {
      setProgressMsg(msg);
      if (typeof pct === 'number') setProgressPct(pct);
    });
    setBusyKey(null);
    if (res.error) {
      setProgressMsg(`❌ ${res.error}`);
    } else {
      bumpEntitiesVersion();
      setProgressPct(100);
      setProgressMsg(withWarnings(`✅ Imported ${res.totalCount} entries from ${res.books.length} local 5e.tools books!`, res.warnings));
    }
  };

  const handleExportPack = async () => {
    setBusyKey('export');
    const json = await exportCampaignBookPack();
    const blob = new Blob([json], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `plutonium-campaign-pack-${new Date().toISOString().slice(0, 10)}.json`;
    a.click();
    URL.revokeObjectURL(url);
    setBusyKey(null);
    setProgressMsg('✅ Campaign Book Pack (.json) exported');
  };

  const handleImportPack = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      setBusyKey('import-pack');
      const res = await importCampaignBookPack(await file.text());
      bumpEntitiesVersion();
      setProgressMsg(`✅ Imported ${res.totalCount} entries from the Campaign Book Pack (${res.books.length} books)`);
    } catch (err) {
      setProgressMsg(`❌ ${err instanceof Error ? err.message : 'Invalid Campaign Pack file'}`);
    } finally {
      setBusyKey(null);
    }
  };

  const handleSyncToRoom = () => {
    const open5eSlugs = books.filter((b) => b.origin === 'open5e' && b.enabled && b.slug).map((b) => b.slug!);
    const bookCodes = books.filter((b) => b.enabled).map((b) => b.sourceCode);
    updateSettings({
      syncedBooks: {
        mirrorUrl: mirrorUrl.trim() || undefined,
        open5eSlugs,
        bookCodes,
      },
    });
    setProgressMsg(`✅ Synced a list of ${bookCodes.length} books to Room Metadata (players see an install notice right away)`);
  };

  const filteredCatalog = OPEN5E_CATALOG.filter(
    (b) =>
      b.title.toLowerCase().includes(bookSearch.toLowerCase()) ||
      b.subtitle.toLowerCase().includes(bookSearch.toLowerCase()) ||
      b.sourceCode.toLowerCase().includes(bookSearch.toLowerCase())
  );

  const installedBySlug = new Map(books.filter((b) => b.slug).map((b) => [b.slug!, b]));
  const totalEntities = books.reduce((s, b) => s + (b.enabled ? b.totalCount : 0), 0);

  return (
    <div className="flex flex-col h-full gap-3 text-xs">
      {/* Status & Progress Bar */}
      {(progressMsg || busyKey) && (
        <div className="rounded-xl border border-sky-500/40 bg-sky-500/10 px-3 py-2 space-y-1.5">
          <div className="flex items-center justify-between gap-2 font-semibold text-sky-100">
            <span className="whitespace-pre-line max-h-40 overflow-y-auto">{progressMsg || 'Working...'}</span>
            {busyKey && <RefreshCw className="h-3.5 w-3.5 animate-spin text-sky-400 shrink-0" />}
          </div>
          {busyKey && (
            <div className="h-1.5 w-full overflow-hidden rounded-full bg-slate-900">
              <div className="h-full bg-sky-400 transition-all duration-300" style={{ width: `${Math.max(8, progressPct)}%` }} />
            </div>
          )}
        </div>
      )}

      {/* Main 2-Column Layout */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-3 flex-1 min-h-0">
        {/* Left: Open Content Book Shelf (17 Books) */}
        <div className="flex flex-col min-h-0 rounded-xl border border-slate-800 bg-slate-950/80 p-3 gap-2">
          <div className="flex items-center justify-between gap-2">
            <div>
              <h3 className="font-bold text-sm text-white flex items-center gap-1.5">
                <BookOpen className="h-4 w-4 text-sky-400" /> Open Content Book Shelf (17 books)
              </h3>
              <p className="text-[10px] text-slate-400">Install in 1 click through the Open5e API (open CORS, cached in IndexedDB)</p>
            </div>
            <span className="rounded-full bg-emerald-500/15 border border-emerald-500/30 px-2 py-0.5 font-mono text-[10px] font-bold text-emerald-300">
              {totalEntities} entries ready
            </span>
          </div>

          <input
            value={bookSearch}
            onChange={(e) => setBookSearch(e.target.value)}
            placeholder="Search books (e.g. SRD, Tome of Beasts, Deep Magic)..."
            className="w-full rounded-lg border border-slate-700 bg-slate-900 px-2.5 py-1.5 text-xs focus:border-sky-500 focus:outline-none"
          />

          <div className="flex-1 overflow-y-auto space-y-1.5 pr-1">
            {filteredCatalog.map((def) => {
              const inst = installedBySlug.get(def.slug);
              const isBusy = busyKey === def.slug;
              return (
                <div
                  key={def.slug}
                  className={`rounded-lg border p-2.5 flex items-center justify-between gap-2 transition ${
                    inst ? 'border-emerald-500/40 bg-emerald-950/20' : 'border-slate-800 bg-slate-900/70'
                  }`}
                >
                  <div className="min-w-0">
                    <div className="font-bold text-slate-100 flex items-center gap-1.5 flex-wrap">
                      <span className="truncate">{def.title}</span>
                      <span className="rounded bg-slate-800 px-1 text-[9px] font-mono text-slate-400">{def.license}</span>
                    </div>
                    <div className="text-[10px] text-slate-400 truncate mt-0.5">{def.subtitle}</div>
                    {inst && (
                      <div className="mt-1 flex flex-wrap gap-1 text-[9px] font-mono text-emerald-300">
                        {Object.entries(inst.counts).map(([cat, cnt]) => (
                          <span key={cat} className="rounded bg-emerald-500/15 px-1.5 py-0.5">
                            {cat}: {cnt}
                          </span>
                        ))}
                      </div>
                    )}
                  </div>

                  <div className="flex items-center gap-1 shrink-0">
                    {inst ? (
                      <>
                        <label className="flex items-center gap-1 text-[10px] text-emerald-300 cursor-pointer mr-1" title="Enable/disable this book">
                          <input
                            type="checkbox"
                            checked={inst.enabled}
                            onChange={(e) => handleToggleEnabled(inst.id, e.target.checked)}
                          />
                          <CheckCircle2 className="h-3.5 w-3.5" />
                        </label>
                        <button
                          onClick={() => handleUninstall(inst.sourceCode, inst.id, inst.title)}
                          className="rounded-lg bg-slate-800 p-1.5 text-rose-400 hover:bg-rose-500/20 cursor-pointer"
                          title="Uninstall (remove from IndexedDB)"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      </>
                    ) : (
                      <button
                        disabled={Boolean(busyKey)}
                        onClick={() => handleInstallOpen5e(def.slug)}
                        className="inline-flex items-center gap-1 rounded-lg bg-sky-600 px-2.5 py-1.5 font-bold text-white hover:bg-sky-500 disabled:opacity-50 cursor-pointer"
                      >
                        <Download className="h-3.5 w-3.5" />
                        {isBusy ? 'Loading...' : 'Install'}
                      </button>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        </div>

        {/* Right: 5e.tools Multi-Book Loader + Installed Books + Campaign Pack */}
        <div className="flex flex-col min-h-0 gap-3 overflow-y-auto pr-1">
          {/* 5e.tools Mirror + Zero-CORS Dropzone */}
          <div className="rounded-xl border border-slate-800 bg-slate-950/80 p-3 space-y-2.5">
            <div className="font-bold text-sm text-purple-300 flex items-center gap-1.5">
              <Globe className="h-4 w-4" /> 5e.tools Full Multi-Book Loader
            </div>
            <div className="flex gap-1.5">
              <input
                value={mirrorUrl}
                onChange={(e) => setMirrorUrl(e.target.value)}
                placeholder="https://your-5etools-mirror.example"
                className="flex-1 rounded-lg border border-slate-700 bg-slate-900 px-2.5 py-1.5 font-mono text-xs"
              />
              <button
                disabled={Boolean(busyKey)}
                onClick={handleScanMirror}
                className="rounded-lg bg-indigo-600 px-3 py-1.5 font-bold text-white hover:bg-indigo-500 cursor-pointer disabled:opacity-50"
              >
                Scan Books
              </button>
            </div>

            {scanned && (
              <div className="rounded-lg border border-indigo-500/30 bg-indigo-950/20 p-2 space-y-2">
                <div className="flex items-center justify-between text-[10px] text-indigo-200">
                  <span>Choose books from the mirror ({selectedMirrorSources.length}/{scanned.sources.length})</span>
                  <button
                    onClick={handleInstallMirror}
                    disabled={Boolean(busyKey) || selectedMirrorSources.length === 0}
                    className="rounded bg-emerald-600 px-2 py-0.5 font-bold text-white cursor-pointer disabled:opacity-50"
                  >
                    Install Selected
                  </button>
                </div>
                <div className="flex flex-wrap gap-1 max-h-24 overflow-y-auto">
                  {scanned.sources.map((src) => {
                    const checked = selectedMirrorSources.includes(src);
                    return (
                      <label
                        key={src}
                        title={getOfficialBookTitle(src)}
                        className={`rounded px-1.5 py-0.5 font-mono text-[10px] cursor-pointer border ${
                          checked ? 'border-indigo-400 bg-indigo-500/30 text-white' : 'border-slate-700 bg-slate-900 text-slate-400'
                        }`}
                      >
                        <input
                          type="checkbox"
                          className="hidden"
                          checked={checked}
                          onChange={() =>
                            setSelectedMirrorSources((prev) =>
                              prev.includes(src) ? prev.filter((x) => x !== src) : [...prev, src]
                            )
                          }
                        />
                        {src}
                      </label>
                    );
                  })}
                </div>
              </div>
            )}

            {/* Zero-CORS Local Dropzone (.zip / .json / /data folder) */}
            <div
              onDragOver={(e) => {
                e.preventDefault();
                setDragging(true);
              }}
              onDragLeave={() => setDragging(false)}
              onDrop={(e) => {
                e.preventDefault();
                setDragging(false);
                if (e.dataTransfer.files?.length) handleLocalFiles(e.dataTransfer.files);
              }}
              className={`rounded-xl border-2 border-dashed p-3.5 text-center transition ${
                dragging
                  ? 'border-purple-400 bg-purple-500/20'
                  : 'border-purple-500/50 bg-purple-950/15'
              }`}
            >
              <FolderUp className="mx-auto h-6 w-6 text-purple-300" />
              <div className="mt-1 font-bold text-purple-200">
                Drag 5e.tools <code className="text-white">.zip</code> / <code className="text-white">.json</code> files here (Zero CORS!)
              </div>
              <div className="mt-0.5 text-[10px] text-slate-400">
                Supports _copy, Multiattack, Save DC, AoE, Recharge, spells/sources.json, Feats &amp; Optional Features
              </div>
              <div className="mt-2.5 flex flex-wrap justify-center gap-2">
                <label className="inline-flex items-center gap-1 rounded-lg bg-purple-600 px-3 py-1.5 font-bold text-white hover:bg-purple-500 cursor-pointer">
                  <Upload className="h-3.5 w-3.5" /> Choose .zip / .json file
                  <input
                    type="file"
                    accept=".zip,.json"
                    multiple
                    onChange={(e) => e.target.files && handleLocalFiles(e.target.files)}
                    className="hidden"
                  />
                </label>
                <label className="inline-flex items-center gap-1 rounded-lg border border-purple-400/50 bg-slate-900 px-3 py-1.5 font-bold text-purple-200 hover:bg-slate-800 cursor-pointer">
                  <FolderUp className="h-3.5 w-3.5" /> Choose /data folder
                  <input
                    type="file"
                    multiple
                    webkitdirectory=""
                    onChange={(e) => e.target.files && handleLocalFiles(e.target.files)}
                    className="hidden"
                  />
                </label>
              </div>
            </div>
          </div>

          {/* Installed Books List (Local / Mirror / Homebrew / Starter) */}
          <div className="rounded-xl border border-slate-800 bg-slate-950/80 p-3 space-y-2">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="font-bold text-slate-200 flex items-center gap-1.5">
                <Sparkles className="h-4 w-4 text-amber-400" /> Books installed on this device ({books.length})
              </div>
              <button
                disabled={Boolean(busyKey)}
                onClick={async () => {
                  setBusyKey('reparse');
                  setProgressPct(40);
                  setProgressMsg('Re-parsing automation for Species / Feats / Magic Items...');
                  const res = await reparseInstalledBooks();
                  bumpEntitiesVersion();
                  setBusyKey(null);
                  setProgressPct(100);
                  setProgressMsg(`✅ Re-Parse complete: checked ${res.scanned} entries, upgraded automation on ${res.upgraded}!`);
                }}
                className="inline-flex items-center gap-1 rounded-lg border border-cyan-500/40 bg-cyan-500/15 px-2.5 py-1 text-[10px] font-bold text-cyan-200 hover:bg-cyan-500/25 cursor-pointer disabled:opacity-50"
              >
                <RefreshCw className="h-3 w-3" /> Re-Parse Installed Books
              </button>
            </div>
            <div className="max-h-36 overflow-y-auto space-y-1">
              {books.map((b) => (
                <div key={b.id} className="flex items-center justify-between gap-2 rounded-lg bg-slate-900 px-2.5 py-1.5">
                  <div className="min-w-0">
                    <div className="font-bold text-slate-100 truncate">
                      {b.title}{' '}
                      <span className="font-mono text-[9px] text-slate-400">({b.sourceCode} • {b.totalCount})</span>
                    </div>
                  </div>
                  <div className="flex items-center gap-1.5 shrink-0">
                    <input
                      type="checkbox"
                      checked={b.enabled}
                      onChange={(e) => handleToggleEnabled(b.id, e.target.checked)}
                      title="Enable/disable this book"
                    />
                    {b.origin !== 'srd' && (
                      <button
                        onClick={() => handleUninstall(b.sourceCode, b.id, b.title)}
                        className="text-rose-400 hover:text-rose-300 cursor-pointer"
                        title="Remove this book"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    )}
                  </div>
                </div>
              ))}
            </div>
          </div>

          {/* Campaign Book Pack & Room Sync */}
          <div className="rounded-xl border border-slate-800 bg-slate-950/80 p-3 space-y-2">
            <div className="font-bold text-slate-200">Share books with players in the room (Campaign Pack &amp; Sync)</div>
            <div className="flex flex-wrap gap-1.5">
              <button
                disabled={Boolean(busyKey)}
                onClick={handleExportPack}
                className="inline-flex items-center gap-1 rounded-lg bg-slate-800 px-2.5 py-1.5 font-semibold hover:bg-slate-700 cursor-pointer"
              >
                <Download className="h-3.5 w-3.5 text-sky-300" /> Export Campaign Pack
              </button>
              <label className="inline-flex items-center gap-1 rounded-lg bg-slate-800 px-2.5 py-1.5 font-semibold hover:bg-slate-700 cursor-pointer">
                <Upload className="h-3.5 w-3.5 text-emerald-300" /> Import Campaign Pack
                <input type="file" accept=".json" onChange={handleImportPack} className="hidden" />
              </label>
              {isGm && (
                <button
                  onClick={handleSyncToRoom}
                  className="inline-flex items-center gap-1 rounded-lg bg-amber-500 px-2.5 py-1.5 font-bold text-slate-950 hover:bg-amber-400 cursor-pointer"
                >
                  <Share2 className="h-3.5 w-3.5" /> Sync book list to players
                </button>
              )}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};
