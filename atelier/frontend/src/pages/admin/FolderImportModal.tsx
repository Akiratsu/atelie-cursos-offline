import React, { useEffect, useState } from 'react';
import { Check, FileText, FolderSearch, Paperclip, X } from 'lucide-react';
import { ApiError, apiFetch } from '../../api/client';
import { useAuth } from '../../context/AuthContext';
import type { ScannedFolderItem, Trail } from '../../types';
import { formatDuration } from '../../utils/format';

interface FolderImportModalProps {
  open: boolean;
  existingCourseId?: number | null;
  defaultTrailId?: number | null;
  trails: Trail[];
  onClose: () => void;
  onImported: (courseId: number) => void;
}

interface SelectableScanItem extends ScannedFolderItem {
  selected: boolean;
}

export function FolderImportModal({
  open,
  existingCourseId,
  defaultTrailId,
  trails,
  onClose,
  onImported,
}: FolderImportModalProps) {
  const { notify } = useAuth();
  const [folder, setFolder] = useState('');
  const [courseTitle, setCourseTitle] = useState('');
  const [trailId, setTrailId] = useState<number>(0);
  const [items, setItems] = useState<SelectableScanItem[]>([]);
  const [scanning, setScanning] = useState(false);
  const [importing, setImporting] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    if (!open) return;
    setFolder('');
    setCourseTitle('');
    setTrailId(defaultTrailId || trails.find((t) => !t.archived)?.id || 0);
    setItems([]);
    setError('');
  }, [open, defaultTrailId, trails]);

  if (!open) return null;

  const handleScan = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    setScanning(true);
    try {
      const res = await apiFetch<{ root: string; items: ScannedFolderItem[] }>(
        '/api/admin/courses/scan-folder',
        {
          method: 'POST',
          body: JSON.stringify({ folder }),
        },
      );
      setItems(res.items.map((item) => ({ ...item, selected: true })));
      if (!existingCourseId && !courseTitle.trim()) {
        const parts = res.root.split(/[/\\]/).filter(Boolean);
        setCourseTitle(parts[parts.length - 1] || 'Novo Curso');
      }
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Erro ao escanear pasta.');
    } finally {
      setScanning(false);
    }
  };

  const handleImport = async () => {
    const selectedItems = items.filter((i) => i.selected);
    if (!selectedItems.length) {
      setError('Selecione ao menos um vídeo.');
      return;
    }
    setError('');
    setImporting(true);
    try {
      const res = await apiFetch<{ course_id: number; imported: number }>(
        '/api/admin/courses/import-folder',
        {
          method: 'POST',
          body: JSON.stringify({
            course_id: existingCourseId || undefined,
            title: courseTitle.trim(),
            trail_id: trailId,
            items: selectedItems,
          }),
        },
      );
      notify(`${res.imported} aula(s) importada(s) da pasta!`, 'success');
      onImported(res.course_id);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Erro ao importar pasta.');
    } finally {
      setImporting(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4 backdrop-blur-xs">
      <div className="flex max-h-[92vh] w-full max-w-4xl flex-col rounded-2xl border border-[var(--line)] bg-[var(--surface)] shadow-2xl">
        <div className="flex items-center justify-between border-b border-[var(--line)] px-6 py-4">
          <div>
            <h2 className="text-lg font-bold text-[var(--ink)]">
              Importar Aulas de uma Pasta do PC
            </h2>
            <p className="text-xs text-[var(--muted)]">
              Subpastas viram módulos e arquivos .vtt/.srt/.txt/.pdf/.zip vizinhos são vinculados automaticamente.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg p-1.5 text-[var(--muted)] hover:bg-[var(--surface-muted)]"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        <div className="flex-1 space-y-4 overflow-y-auto p-6">
          {error && (
            <div className="rounded-xl border border-red-500/40 bg-red-500/10 px-4 py-2.5 text-sm text-[var(--danger)]">
              {error}
            </div>
          )}

          <form onSubmit={handleScan} className="flex flex-wrap items-end gap-3">
            <label className="min-w-[260px] flex-1 space-y-1">
              <span className="text-xs font-semibold uppercase tracking-wide text-[var(--muted)]">
                Caminho absoluto da pasta no PC
              </span>
              <input
                type="text"
                required
                value={folder}
                onChange={(e) => setFolder(e.target.value)}
                placeholder="Ex: D:\MeusCursos\AgentesIA"
                className="w-full rounded-xl border border-[var(--line)] bg-[var(--bg)] px-3.5 py-2 text-sm text-[var(--ink)] outline-none focus:border-[var(--accent)]"
              />
            </label>
            <button
              type="submit"
              disabled={scanning}
              className="inline-flex items-center gap-2 rounded-xl bg-[var(--accent)] px-4 py-2 text-sm font-semibold text-white hover:bg-[var(--accent-hover)] disabled:opacity-50"
            >
              <FolderSearch className="h-4 w-4" />
              {scanning ? 'Escaneando...' : 'Escanear pasta'}
            </button>
          </form>

          {items.length > 0 && (
            <>
              {!existingCourseId && (
                <div className="grid gap-3 rounded-xl border border-[var(--line)] bg-[var(--surface-muted)]/40 p-4 sm:grid-cols-2">
                  <label className="block space-y-1">
                    <span className="text-xs font-semibold uppercase tracking-wide text-[var(--muted)]">
                      Nome do novo curso *
                    </span>
                    <input
                      type="text"
                      required
                      value={courseTitle}
                      onChange={(e) => setCourseTitle(e.target.value)}
                      className="w-full rounded-xl border border-[var(--line)] bg-[var(--surface)] px-3 py-2 text-sm text-[var(--ink)]"
                    />
                  </label>
                  <label className="block space-y-1">
                    <span className="text-xs font-semibold uppercase tracking-wide text-[var(--muted)]">
                      Trilha de destino *
                    </span>
                    <select
                      value={trailId}
                      onChange={(e) => setTrailId(Number(e.target.value))}
                      className="w-full rounded-xl border border-[var(--line)] bg-[var(--surface)] px-3 py-2 text-sm text-[var(--ink)]"
                    >
                      {trails
                        .filter((t) => !t.archived)
                        .map((t) => (
                          <option key={t.id} value={t.id}>
                            {t.formation_title} / {t.title}
                          </option>
                        ))}
                    </select>
                  </label>
                </div>
              )}

              <div className="space-y-2">
                <div className="flex items-center justify-between text-xs text-[var(--muted)]">
                  <span>{items.filter((i) => i.selected).length} de {items.length} vídeos selecionados</span>
                  <button
                    type="button"
                    onClick={() => {
                      const allSelected = items.every((i) => i.selected);
                      setItems(items.map((i) => ({ ...i, selected: !allSelected })));
                    }}
                    className="font-semibold text-[var(--accent)] hover:underline"
                  >
                    Alternar todos
                  </button>
                </div>

                <div className="divide-y divide-[var(--line)] rounded-xl border border-[var(--line)]">
                  {items.map((item, idx) => (
                    <div key={item.video_path} className="grid items-center gap-3 p-3 sm:grid-cols-[auto_1fr_1fr_auto]">
                      <input
                        type="checkbox"
                        checked={item.selected}
                        onChange={(e) => {
                          const next = [...items];
                          next[idx] = { ...item, selected: e.target.checked };
                          setItems(next);
                        }}
                        className="h-4 w-4 accent-[var(--accent)]"
                      />
                      <div className="min-w-0">
                        <input
                          type="text"
                          value={item.title}
                          onChange={(e) => {
                            const next = [...items];
                            next[idx] = { ...item, title: e.target.value };
                            setItems(next);
                          }}
                          className="w-full rounded-lg border border-[var(--line)] bg-[var(--bg)] px-2.5 py-1 text-xs font-medium text-[var(--ink)]"
                        />
                        <p className="mt-0.5 truncate text-[11px] text-[var(--muted)]">{item.relative_path}</p>
                      </div>
                      <input
                        type="text"
                        value={item.module}
                        onChange={(e) => {
                          const next = [...items];
                          next[idx] = { ...item, module: e.target.value };
                          setItems(next);
                        }}
                        placeholder="Módulo"
                        className="w-full rounded-lg border border-[var(--line)] bg-[var(--bg)] px-2.5 py-1 text-xs text-[var(--ink)]"
                      />
                      <div className="flex items-center gap-1.5 text-[11px] text-[var(--muted)]">
                        {item.duration > 0 && <span>{formatDuration(item.duration)}</span>}
                        {item.has_transcript_file && (
                          <span className="rounded bg-emerald-500/15 px-1.5 py-0.5 text-emerald-700 dark:text-emerald-300" title="Transcrição encontrada">
                            <FileText className="inline h-3 w-3" />
                          </span>
                        )}
                        {item.attachments.length > 0 && (
                          <span className="rounded bg-blue-500/15 px-1.5 py-0.5 text-blue-700 dark:text-blue-300" title={item.attachments.join(', ')}>
                            <Paperclip className="inline h-3 w-3" /> {item.attachments.length}
                          </span>
                        )}
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            </>
          )}
        </div>

        <div className="flex justify-end gap-2.5 border-t border-[var(--line)] px-6 py-4">
          <button
            type="button"
            onClick={onClose}
            className="rounded-xl border border-[var(--line)] px-4 py-2 text-sm font-medium text-[var(--ink)] hover:bg-[var(--surface-muted)]"
          >
            Cancelar
          </button>
          <button
            type="button"
            disabled={importing || !items.some((i) => i.selected)}
            onClick={handleImport}
            className="inline-flex items-center gap-2 rounded-xl bg-[var(--accent)] px-5 py-2 text-sm font-semibold text-white hover:bg-[var(--accent-hover)] disabled:opacity-50"
          >
            <Check className="h-4 w-4" />
            {importing ? 'Importando...' : 'Confirmar importação'}
          </button>
        </div>
      </div>
    </div>
  );
}
