import React, { useEffect, useRef, useState } from 'react';
import {
  Check,
  FileText,
  FolderOpen,
  FolderSearch,
  Paperclip,
  X,
  Zap,
} from 'lucide-react';
import { ApiError, apiFetch } from '../../api/client';
import { useAuth } from '../../context/AuthContext';
import type {
  CourseDetailResponse,
  FolderScanTreeResponse,
  ImportScope,
  ModuleItem,
  ScannedFolderItem,
  Trail,
} from '../../types';
import { formatDuration } from '../../utils/format';

const EMPTY_MODULES: ModuleItem[] = [];

function cleanFolderPrefix(name: string): string {
  const raw = name.trim();
  const match = /^\s*(?:0\d{1,3}|[1-9]\d{0,2})\s*(?:[-–—]+|\.(?=\s)|\)(?=\s)|_(?=\s))\s*(.+)$/.exec(raw);
  return match && match[1].trim() ? match[1].trim() : raw;
}

interface FolderImportModalProps {
  open: boolean;
  existingCourseId?: number | null;
  defaultModuleId?: number | null;
  defaultTopic?: string | null;
  defaultCreateNewSession?: boolean;
  modules?: ModuleItem[];
  defaultTrailId?: number | null;
  trails: Trail[];
  onClose: () => void;
  onImported: (courseId?: number | null, formationId?: number | null) => void;
}

interface SelectableScanItem extends ScannedFolderItem {
  selected: boolean;
}

export function FolderImportModal({
  open,
  existingCourseId,
  defaultModuleId,
  defaultTopic,
  defaultCreateNewSession = false,
  modules: modulesProp = EMPTY_MODULES,
  defaultTrailId,
  trails,
  onClose,
  onImported,
}: FolderImportModalProps) {
  const { notify } = useAuth();
  const [folder, setFolder] = useState('');
  const [courseTitle, setCourseTitle] = useState('');
  const [trailId, setTrailId] = useState<number>(0);
  const [modules, setModules] = useState<ModuleItem[]>(modulesProp);
  const [sessionMode, setSessionMode] = useState<'auto' | 'existing' | 'new'>('auto');
  const [targetModuleId, setTargetModuleId] = useState<number>(0);
  const [targetTopic, setTargetTopic] = useState('');
  const [newSessionTitle, setNewSessionTitle] = useState('');
  const [nestedMode, setNestedMode] = useState<'internal' | 'split' | 'join'>('internal');
  const [importScope, setImportScope] = useState<ImportScope>('auto');
  const [scanTree, setScanTree] = useState<FolderScanTreeResponse | null>(null);
  const [sessionTitle, setSessionTitle] = useState('Aulas');
  const [copyFiles, setCopyFiles] = useState(false);
  const [items, setItems] = useState<SelectableScanItem[]>([]);
  const [picking, setPicking] = useState(false);
  const [scanning, setScanning] = useState(false);
  const [importing, setImporting] = useState(false);
  const [error, setError] = useState('');

  const wasOpenRef = useRef(false);
  const lastTargetKeyRef = useRef('');

  useEffect(() => {
    if (!open) {
      wasOpenRef.current = false;
      return;
    }
    const targetKey = `${existingCourseId || ''}|${defaultModuleId || ''}|${defaultTopic || ''}|${defaultCreateNewSession ? 1 : 0}`;
    if (wasOpenRef.current && lastTargetKeyRef.current === targetKey) {
      return;
    }
    wasOpenRef.current = true;
    lastTargetKeyRef.current = targetKey;

    setFolder('');
    setCourseTitle('');
    setTrailId(defaultTrailId || trails.find((t) => !t.archived)?.id || 0);
    setModules(modulesProp);
    if (existingCourseId && defaultModuleId) {
      setSessionMode('existing');
      setTargetModuleId(defaultModuleId);
      setTargetTopic((defaultTopic || '').trim());
      setNewSessionTitle('');
      setNestedMode('internal');
      const found = modulesProp.find((m) => m.id === defaultModuleId);
      setSessionTitle(found?.title || 'Aulas');
    } else if (existingCourseId && defaultCreateNewSession) {
      setSessionMode('new');
      setTargetModuleId(modulesProp[0]?.id || 0);
      setTargetTopic('');
      setNewSessionTitle('');
      setNestedMode('internal');
      setSessionTitle('Aulas');
    } else if (existingCourseId) {
      setSessionMode('existing');
      setTargetModuleId(modulesProp[0]?.id || 0);
      setTargetTopic((defaultTopic || '').trim());
      setNewSessionTitle('');
      setNestedMode('internal');
      setSessionTitle(modulesProp[0]?.title || 'Aulas');
    } else {
      setSessionMode('auto');
      setTargetModuleId(0);
      setTargetTopic('');
      setNewSessionTitle('');
      setNestedMode('internal');
      setSessionTitle('Aulas');
    }
    setCopyFiles(false);
    setImportScope('auto');
    setScanTree(null);
    setItems([]);
    setError('');
  }, [open, defaultTrailId, trails, existingCourseId, defaultModuleId, defaultTopic, defaultCreateNewSession, modulesProp]);

  useEffect(() => {
    if (!open || !existingCourseId) return;
    let cancelled = false;
    apiFetch<CourseDetailResponse>(`/api/admin/courses/${existingCourseId}`)
      .then((res) => {
        if (cancelled) return;
        const loaded = res.modules || [];
        setModules(loaded);
        if (!defaultModuleId && loaded.length > 0) {
          setTargetModuleId((prev) => prev || loaded[0].id);
        }
      })
      .catch(() => {
        // Fallback to passed modules prop
      });
    return () => {
      cancelled = true;
    };
  }, [open, existingCourseId, defaultModuleId]);

  if (!open) return null;

  const activeTrails = trails.filter((t) => !t.archived);
  const selectedModule = modules.find((m) => m.id === targetModuleId) || null;
  const availableModuleTopics = selectedModule?.topics || [];

  const runImportPayload = async (
    targetFolder: string,
    targetItems?: SelectableScanItem[],
    fallbackTitle?: string,
  ) => {
    const cleanFallback = cleanFolderPrefix(fallbackTitle || '');
    const resolvedTitle = (courseTitle.trim() || cleanFallback).trim();
    const resolvedScope = existingCourseId ? 'course' : scanTree?.detected_scope || importScope;
    if (!existingCourseId && resolvedScope === 'course' && !trailId) {
      setError('Selecione uma trilha ativa antes de importar.');
      return;
    }
    const resolvedNewSession =
      existingCourseId && sessionMode === 'new'
        ? (newSessionTitle.trim() || cleanFallback || 'Nova Sessão').trim()
        : '';
    const resolvedTargetModId =
      existingCourseId && sessionMode === 'existing' && targetModuleId ? targetModuleId : undefined;
    if (existingCourseId && sessionMode === 'existing' && !resolvedTargetModId) {
      if (modules.length === 0) {
        setError('Este curso ainda não possui sessão existente. Escolha "+ Criar Nova Sessão agora".');
      } else {
        setError('Selecione a sessão de destino.');
      }
      return;
    }
    const resolvedTargetTopic =
      existingCourseId && sessionMode === 'existing' ? targetTopic.trim() : '';
    setError('');
    setImporting(true);
    try {
      const effectiveMode =
        resolvedTargetModId || resolvedNewSession ? 'internal' : nestedMode;
      const effectiveSessionTitle = resolvedTargetModId
        ? modules.find((m) => m.id === resolvedTargetModId)?.title || 'Sessão'
        : resolvedNewSession || sessionTitle.trim() || 'Aulas';
      const res = await apiFetch<{
        scope?: 'course' | 'formation' | 'acervo';
        course_id?: number | null;
        formation_id?: number | null;
        formations_restored?: number;
        courses_restored?: number;
        imported: number;
        module_count?: number;
      }>('/api/admin/courses/import-folder', {
        method: 'POST',
        body: JSON.stringify({
          course_id: existingCourseId || undefined,
          target_module_id: resolvedTargetModId,
          new_session_title: resolvedNewSession || undefined,
          target_topic: resolvedTargetTopic || undefined,
          folder: targetFolder.trim() || undefined,
          scope: resolvedScope,
          title: resolvedTitle || undefined,
          trail_id: trailId || undefined,
          nested_mode: effectiveMode,
          session_title: effectiveSessionTitle,
          copy_files: copyFiles,
          items: resolvedScope === 'course' ? targetItems : undefined,
        }),
      });
      if (res.scope === 'formation' || res.scope === 'acervo') {
        notify(
          `${res.formations_restored || 1} formação(ões), ${res.courses_restored || 0} curso(s) e ${res.imported} aula(s) importado(s)!`,
          'success',
        );
      } else {
        notify(`${res.imported} aula(s) importada(s) em ordem natural!`, 'success');
      }
      onImported(res.course_id, res.formation_id);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Erro ao importar pasta.');
    } finally {
      setImporting(false);
    }
  };

  const scanPath = async (
    targetFolder: string,
    modeOverride?: 'internal' | 'split' | 'join',
    sessionOverride?: string,
    scopeOverride?: ImportScope,
    topicOverride?: string,
  ) => {
    setError('');
    setScanning(true);
    try {
      const folderParts = targetFolder.replace(/["']/g, '').split(/[/\\]/).filter(Boolean);
      const fallbackName = cleanFolderPrefix(folderParts[folderParts.length - 1] || 'Nova Sessão');
      const forcedTarget = Boolean(existingCourseId && sessionMode !== 'auto');
      const effectiveMode = forcedTarget ? 'internal' : modeOverride || nestedMode;
      const effectiveScope = existingCourseId ? 'course' : scopeOverride || importScope;
      const effectiveSession =
        sessionOverride ??
        (existingCourseId && sessionMode === 'existing'
          ? modules.find((m) => m.id === targetModuleId)?.title || 'Sessão'
          : existingCourseId && sessionMode === 'new'
            ? newSessionTitle.trim() || fallbackName
            : sessionTitle);
      const effectiveTopic =
        topicOverride !== undefined
          ? topicOverride
          : existingCourseId && sessionMode === 'existing'
            ? targetTopic.trim()
            : '';
      const res = await apiFetch<FolderScanTreeResponse>(
        '/api/admin/courses/scan-folder',
        {
          method: 'POST',
          body: JSON.stringify({
            folder: targetFolder,
            scope: effectiveScope,
            nested_mode: effectiveMode,
            session_title: effectiveSession.trim() || 'Aulas',
            target_topic: effectiveTopic || undefined,
          }),
        },
      );
      setFolder(res.root);
      setScanTree(res);
      setItems((res.items || []).map((item) => ({ ...item, selected: true })));
      if (!existingCourseId && !courseTitle.trim()) {
        const firstTitle = res.formations?.[0]?.courses?.[0]?.title;
        const parts = res.root.split(/[/\\]/).filter(Boolean);
        setCourseTitle(firstTitle || cleanFolderPrefix(parts[parts.length - 1] || '') || 'Novo Curso');
      }
      if (existingCourseId && sessionMode === 'new' && !newSessionTitle.trim()) {
        const parts = res.root.split(/[/\\]/).filter(Boolean);
        setNewSessionTitle(cleanFolderPrefix(parts[parts.length - 1] || '') || 'Nova Sessão');
      }
    } catch (err) {
      setScanTree(null);
      setError(err instanceof ApiError ? err.message : 'Erro ao escanear pasta.');
    } finally {
      setScanning(false);
    }
  };

  const handleScan = async (e: React.FormEvent) => {
    e.preventDefault();
    await scanPath(folder);
  };

  const handlePickWindowsFolder = async (autoImportNow: boolean) => {
    if (!existingCourseId && autoImportNow && importScope === 'course' && !trailId) {
      setError('Selecione uma trilha ativa primeiro.');
      return;
    }
    setError('');
    setPicking(true);
    try {
      const picked = await apiFetch<{ ok: boolean; path: string; cancelled: boolean }>(
        '/api/admin/courses/pick-folder',
        { method: 'POST', body: JSON.stringify({}) },
      );
      if (picked.cancelled || !picked.path) return;
      setFolder(picked.path);
      const parts = picked.path.split(/[/\\]/).filter(Boolean);
      const inferredName = cleanFolderPrefix(parts[parts.length - 1] || '') || 'Novo Curso';
      if (!existingCourseId && !courseTitle.trim()) {
        setCourseTitle(inferredName);
      }
      if (autoImportNow) {
        await runImportPayload(picked.path, undefined, inferredName);
      } else {
        await scanPath(picked.path);
      }
    } catch (err) {
      setError(
        err instanceof ApiError
          ? err.message
          : 'Não foi possível abrir o seletor de pastas. Cole o caminho abaixo.',
      );
    } finally {
      setPicking(false);
    }
  };

  const handleImport = async () => {
    if (scanTree && scanTree.detected_scope !== 'course') {
      await runImportPayload(folder);
      return;
    }
    const selectedItems = items.filter((i) => i.selected);
    if (!selectedItems.length) {
      setError('Selecione ao menos um vídeo.');
      return;
    }
    await runImportPayload(folder, selectedItems);
  };

  const uniqueModules = new Set(items.filter((i) => i.selected).map((i) => i.module)).size;
  const uniqueTopics = new Set(
    items.filter((i) => i.selected && (i.topic || '').trim()).map((i) => (i.topic || '').trim()),
  ).size;
  const totalSubs = items.filter((i) => i.selected && i.has_transcript_file).length;

  const switchMode = (nextMode: 'internal' | 'split' | 'join') => {
    setNestedMode(nextMode);
    if (folder.trim() && items.length > 0) {
      void scanPath(folder, nextMode);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4 backdrop-blur-xs">
      <div className="flex max-h-[92vh] w-full max-w-4xl flex-col rounded-2xl border border-[var(--line)] bg-[var(--surface)] shadow-2xl">
        <div className="flex items-center justify-between border-b border-[var(--line)] px-6 py-4">
          <div>
            <h2 className="text-lg font-bold text-[var(--ink)]">
              Importar Curso em Massa de uma Pasta do PC
            </h2>
            <p className="text-xs text-[var(--muted)]">
              Ordem natural (1, 2, 10) • Pareia .vtt/.srt/.txt (incl. .pt.srt e pasta subs/) e anexos • Subpastas viram módulos e tópicos.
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

          {existingCourseId && (
            <div className="space-y-3 rounded-xl border border-[var(--line)] bg-[var(--surface-muted)]/40 p-4">
              <span className="block text-xs font-semibold uppercase tracking-wide text-[var(--muted)]">
                Destino das aulas neste curso
              </span>
              <div className="grid gap-2 sm:grid-cols-3">
                <button
                  type="button"
                  onClick={() => {
                    setSessionMode('existing');
                    const nextModId = targetModuleId || modules[0]?.id || 0;
                    if (!targetModuleId && modules[0]) setTargetModuleId(modules[0].id);
                    if (folder.trim() && items.length > 0) {
                      const mod = modules.find((m) => m.id === nextModId);
                      void scanPath(folder, 'internal', mod?.title || 'Sessão', undefined, targetTopic);
                    }
                  }}
                  className={`rounded-xl border p-2.5 text-left text-xs transition ${
                    sessionMode === 'existing'
                      ? 'border-[var(--accent)] bg-[var(--surface)] font-bold text-[var(--ink)] ring-1 ring-[var(--accent)]/40'
                      : 'border-[var(--line)] bg-[var(--surface)]/70 text-[var(--muted)] hover:text-[var(--ink)]'
                  }`}
                >
                  Sessão já existente
                  <span className="mt-0.5 block text-[10px] font-normal text-[var(--muted)]">
                    Importa tudo direto para uma sessão escolhida
                  </span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setSessionMode('new');
                    if (folder.trim() && items.length > 0) {
                      void scanPath(folder, 'internal', newSessionTitle.trim() || 'Nova Sessão', undefined, '');
                    }
                  }}
                  className={`rounded-xl border p-2.5 text-left text-xs transition ${
                    sessionMode === 'new'
                      ? 'border-[var(--accent)] bg-[var(--surface)] font-bold text-[var(--ink)] ring-1 ring-[var(--accent)]/40'
                      : 'border-[var(--line)] bg-[var(--surface)]/70 text-[var(--muted)] hover:text-[var(--ink)]'
                  }`}
                >
                  + Criar Nova Sessão agora
                  <span className="mt-0.5 block text-[10px] font-normal text-[var(--muted)]">
                    Cria uma sessão nova e importa a pasta inteira dentro dela
                  </span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setSessionMode('auto');
                    const nextNested = nestedMode === 'internal' ? 'split' : nestedMode;
                    setNestedMode(nextNested);
                    if (folder.trim() && items.length > 0) {
                      void scanPath(folder, nextNested, undefined, undefined, '');
                    }
                  }}
                  className={`rounded-xl border p-2.5 text-left text-xs transition ${
                    sessionMode === 'auto'
                      ? 'border-[var(--accent)] bg-[var(--surface)] font-bold text-[var(--ink)] ring-1 ring-[var(--accent)]/40'
                      : 'border-[var(--line)] bg-[var(--surface)]/70 text-[var(--muted)] hover:text-[var(--ink)]'
                  }`}
                >
                  Subpastas = Múltiplas Sessões
                  <span className="mt-0.5 block text-[10px] font-normal text-[var(--muted)]">
                    Cria sessões automaticamente pelos nomes das pastas
                  </span>
                </button>
              </div>

              {sessionMode === 'existing' && (
                <div className="grid gap-3 sm:grid-cols-2">
                  <label className="block space-y-1">
                    <span className="text-xs font-semibold text-[var(--ink)]">
                      Sessão / Módulo externo de destino *
                    </span>
                    <select
                      value={targetModuleId}
                      onChange={(e) => {
                        const nextId = Number(e.target.value);
                        setTargetModuleId(nextId);
                        const mod = modules.find((m) => m.id === nextId);
                        if (mod) setSessionTitle(mod.title);
                        const validNextTopic = mod?.topics?.includes(targetTopic) ? targetTopic : '';
                        setTargetTopic(validNextTopic);
                        if (folder.trim() && items.length > 0 && mod) {
                          void scanPath(folder, 'internal', mod.title, undefined, validNextTopic);
                        }
                      }}
                      className="w-full rounded-xl border border-[var(--line)] bg-[var(--surface)] px-3 py-2 text-sm text-[var(--ink)]"
                    >
                      {modules.length === 0 ? (
                        <option value={0}>Nenhuma sessão encontrada — use "+ Criar Nova Sessão agora"</option>
                      ) : (
                        modules.map((m, idx) => (
                          <option key={m.id} value={m.id}>
                            Sessão {idx + 1}: {m.title}
                          </option>
                        ))
                      )}
                    </select>
                  </label>

                  <label className="block space-y-1">
                    <span className="text-xs font-semibold text-[var(--ink)]">
                      Sessão interna / Subpasta de destino (opcional)
                    </span>
                    <div className="flex flex-col gap-1.5">
                      {availableModuleTopics.length > 0 && (
                        <select
                          value={availableModuleTopics.includes(targetTopic) ? targetTopic : '__custom__'}
                          onChange={(e) => {
                            const val = e.target.value === '__custom__' ? '' : e.target.value;
                            setTargetTopic(val);
                            const mod = modules.find((m) => m.id === targetModuleId);
                            if (folder.trim() && items.length > 0 && mod) {
                              void scanPath(folder, 'internal', mod.title, undefined, val);
                            }
                          }}
                          className="w-full rounded-xl border border-[var(--line)] bg-[var(--surface)] px-3 py-1.5 text-xs text-[var(--ink)]"
                        >
                          <option value="__custom__">Automático (usar subpastas da pasta / raiz)</option>
                          {availableModuleTopics.map((t, idx) => (
                            <option key={t} value={t}>
                              {String(idx + 1).padStart(2, '0')} - {t}
                            </option>
                          ))}
                        </select>
                      )}
                      <input
                        type="text"
                        value={targetTopic}
                        onChange={(e) => setTargetTopic(e.target.value)}
                        onBlur={() => {
                          const mod = modules.find((m) => m.id === targetModuleId);
                          if (folder.trim() && items.length > 0 && mod) {
                            void scanPath(folder, 'internal', mod.title, undefined, targetTopic);
                          }
                        }}
                        placeholder="Ex: Comece por aqui (vazio = detecta subpastas)"
                        className="w-full rounded-xl border border-[var(--line)] bg-[var(--surface)] px-3 py-1.5 text-xs text-[var(--ink)]"
                      />
                    </div>
                  </label>
                </div>
              )}

              {sessionMode === 'new' && (
                <label className="block space-y-1">
                  <span className="text-xs font-semibold text-[var(--ink)]">
                    Nome da Nova Sessão (opcional — usa o nome da pasta se vazio)
                  </span>
                  <input
                    type="text"
                    value={newSessionTitle}
                    onChange={(e) => setNewSessionTitle(e.target.value)}
                    placeholder="Ex: Sessão 2: Introdução aos fundamentos de desenho"
                    className="w-full rounded-xl border border-[var(--line)] bg-[var(--surface)] px-3 py-2 text-sm text-[var(--ink)]"
                  />
                </label>
              )}
            </div>
          )}

          {!existingCourseId && (
            <div className="grid gap-3 rounded-xl border border-[var(--line)] bg-[var(--surface-muted)]/40 p-4 sm:grid-cols-3">
              <label className="block space-y-1">
                <span className="text-xs font-semibold uppercase tracking-wide text-[var(--muted)]">
                  Tipo de Importação
                </span>
                <select
                  value={importScope}
                  onChange={(e) => {
                    const next = e.target.value as ImportScope;
                    setImportScope(next);
                    if (folder.trim()) {
                      void scanPath(folder, undefined, undefined, next);
                    }
                  }}
                  className="w-full rounded-xl border border-[var(--line)] bg-[var(--surface)] px-3 py-2 text-sm text-[var(--ink)]"
                >
                  <option value="auto">Detectar automaticamente</option>
                  <option value="course">Curso individual</option>
                  <option value="formation">Formação completa (vários cursos)</option>
                  <option value="acervo">Pasta Raiz de Acervo (várias formações)</option>
                </select>
              </label>
              <label className="block space-y-1">
                <span className="text-xs font-semibold uppercase tracking-wide text-[var(--muted)]">
                  Trilha de destino (p/ curso) *
                </span>
                <select
                  value={trailId}
                  onChange={(e) => setTrailId(Number(e.target.value))}
                  className="w-full rounded-xl border border-[var(--line)] bg-[var(--surface)] px-3 py-2 text-sm text-[var(--ink)]"
                >
                  {activeTrails.map((t) => (
                    <option key={t.id} value={t.id}>
                      {t.kind === 'trilha' ? `🧭 Trilha Guiada: ${t.title}` : `${t.formation_title} / ${t.title}`}
                    </option>
                  ))}
                </select>
              </label>
              <label className="block space-y-1">
                <span className="text-xs font-semibold uppercase tracking-wide text-[var(--muted)]">
                  Nome do curso (auto se vazio)
                </span>
                <input
                  type="text"
                  value={courseTitle}
                  onChange={(e) => setCourseTitle(e.target.value)}
                  placeholder="Ex: usa o nome da pasta selecionada"
                  className="w-full rounded-xl border border-[var(--line)] bg-[var(--surface)] px-3 py-2 text-sm text-[var(--ink)]"
                />
              </label>
            </div>
          )}

          <div className="rounded-2xl border border-[var(--accent)]/35 bg-[var(--accent-soft)]/35 p-4 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <p className="text-sm font-bold text-[var(--ink)]">
                  Seleção rápida pelo Windows Explorer
                </p>
                <p className="text-xs text-[var(--muted)]">
                  Escolha a pasta raiz do curso para escanear ou importar em 1 clique sem copiar gigabytes.
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  disabled={picking || scanning || importing}
                  onClick={() => void handlePickWindowsFolder(false)}
                  className="inline-flex items-center gap-2 rounded-xl border border-[var(--accent)]/50 bg-[var(--surface)] px-3.5 py-2 text-xs font-semibold text-[var(--accent)] hover:bg-[var(--accent-soft)] disabled:opacity-50"
                >
                  <FolderOpen className="h-4 w-4" />
                  {picking ? 'Aguardando pasta...' : 'Selecionar pasta e revisar'}
                </button>
                <button
                  type="button"
                  disabled={picking || scanning || importing}
                  onClick={() => void handlePickWindowsFolder(true)}
                  className="inline-flex items-center gap-2 rounded-xl bg-[var(--accent)] px-4 py-2 text-xs font-semibold text-white hover:bg-[var(--accent-hover)] disabled:opacity-50"
                >
                  <Zap className="h-4 w-4" />
                  {importing ? 'Importando...' : 'Importar curso em 1 clique'}
                </button>
              </div>
            </div>

            <div className="space-y-2.5 border-t border-[var(--accent)]/20 pt-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-xs font-semibold text-[var(--ink)]">
                  Como organizar as subpastas do curso?
                </span>
                <span className="text-[11px] font-medium text-[var(--muted)]">
                  Vinculado diretamente à pasta no Windows (sem duplicar em dados/arquivos)
                </span>
              </div>

              <div className="grid gap-2 sm:grid-cols-2">
                <button
                  type="button"
                  onClick={() => switchMode('internal')}
                  className={`rounded-xl border p-2.5 text-left transition ${
                    nestedMode === 'internal'
                      ? 'border-[var(--accent)] bg-[var(--surface)] ring-1 ring-[var(--accent)]/40'
                      : 'border-[var(--line)] bg-[var(--surface)]/70 hover:border-[var(--accent)]/50'
                  }`}
                >
                  <p className="text-xs font-bold text-[var(--ink)]">
                    Módulos Internos (abre direto no player)
                  </p>
                  <p className="mt-0.5 text-[11px] text-[var(--muted)]">
                    Ex: Section 01, Section 02... vira índice recolhível na barra do player (1 sessão única).
                  </p>
                </button>

                <button
                  type="button"
                  onClick={() => switchMode(nestedMode === 'join' ? 'join' : 'split')}
                  className={`rounded-xl border p-2.5 text-left transition ${
                    nestedMode !== 'internal'
                      ? 'border-[var(--accent)] bg-[var(--surface)] ring-1 ring-[var(--accent)]/40'
                      : 'border-[var(--line)] bg-[var(--surface)]/70 hover:border-[var(--accent)]/50'
                  }`}
                >
                  <p className="text-xs font-bold text-[var(--ink)]">
                    Sessões Externas (cards antes das aulas)
                  </p>
                  <p className="mt-0.5 text-[11px] text-[var(--muted)]">
                    Cada subpasta de 1º nível vira uma Sessão em card (2º nível vira Módulo Interno).
                  </p>
                </button>
              </div>

              <div className="flex flex-wrap items-center gap-4 text-xs text-[var(--muted)]">
                {nestedMode === 'internal' ? (
                  <label className="flex items-center gap-2">
                    <span>Sessão única destino:</span>
                    <input
                      type="text"
                      value={sessionTitle}
                      onChange={(e) => {
                        const val = e.target.value;
                        setSessionTitle(val);
                        if (folder.trim() && items.length > 0) {
                          void scanPath(folder, 'internal', val);
                        }
                      }}
                      placeholder="Aulas"
                      className="w-40 rounded-lg border border-[var(--line)] bg-[var(--surface)] px-2.5 py-1 text-xs text-[var(--ink)]"
                    />
                  </label>
                ) : (
                  <label className="inline-flex cursor-pointer items-center gap-1.5">
                    <input
                      type="checkbox"
                      checked={nestedMode === 'join'}
                      onChange={(e) => switchMode(e.target.checked ? 'join' : 'split')}
                      className="h-3.5 w-3.5 accent-[var(--accent)]"
                    />
                    <span>Juntar subpastas de 2º nível como sessões separadas (sem tópicos internos)</span>
                  </label>
                )}
              </div>
            </div>
          </div>

          <form onSubmit={handleScan} className="flex flex-wrap items-end gap-3">
            <label className="min-w-[260px] flex-1 space-y-1">
              <span className="text-xs font-semibold uppercase tracking-wide text-[var(--muted)]">
                Ou cole o caminho da pasta no PC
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
              disabled={scanning || importing}
              className="inline-flex items-center gap-2 rounded-xl border border-[var(--line)] bg-[var(--surface)] px-4 py-2 text-sm font-semibold text-[var(--ink)] hover:border-[var(--accent)] disabled:opacity-50"
            >
              <FolderSearch className="h-4 w-4 text-[var(--accent)]" />
              {scanning ? 'Escaneando...' : 'Escanear pasta'}
            </button>
          </form>

          {scanTree && scanTree.detected_scope !== 'course' && (
            <div className="space-y-3 rounded-2xl border border-[var(--accent)]/35 bg-[var(--accent-soft)]/20 p-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="rounded-lg bg-[var(--accent)] px-2.5 py-1 text-xs font-bold text-white">
                  {scanTree.detected_scope === 'acervo'
                    ? 'Acervo Raiz Detectado'
                    : 'Formação Completa Detectada'}
                </span>
                <span className="text-xs text-[var(--muted)]">
                  <strong className="text-[var(--ink)]">{scanTree.summary.formations}</strong> formação(ões) •{' '}
                  <strong className="text-[var(--ink)]">{scanTree.summary.courses}</strong> curso(s) •{' '}
                  <strong className="text-[var(--ink)]">{scanTree.summary.lessons}</strong> aulas •{' '}
                  <strong className="text-[var(--ink)]">{scanTree.summary.attachments}</strong> anexos
                </span>
              </div>
              <div className="max-h-56 space-y-2 overflow-y-auto">
                {scanTree.formations.map((f, idx) => (
                  <div
                    key={`${f.dir}-${idx}`}
                    className="rounded-xl border border-[var(--line)] bg-[var(--surface)] p-3"
                  >
                    <p className="text-xs font-bold text-[var(--ink)]">{f.title}</p>
                    <div className="mt-1.5 grid gap-1.5 sm:grid-cols-2">
                      {f.courses.map((c, cIdx) => (
                        <div
                          key={`${c.dir}-${cIdx}`}
                          className="rounded-lg bg-[var(--bg)] px-2.5 py-1.5 text-[11px]"
                        >
                          <p className="truncate font-semibold text-[var(--ink)]">{c.title}</p>
                          <p className="text-[10px] text-[var(--muted)]">
                            {c.stats.lessons} aulas • {c.stats.subtitles} legendas •{' '}
                            {c.stats.attachments} anexos
                          </p>
                        </div>
                      ))}
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}

          {items.length > 0 && (
            <div className="space-y-2">
              <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-[var(--muted)]">
                <span>
                  <strong className="text-[var(--ink)]">
                    {items.filter((i) => i.selected).length}
                  </strong>{' '}
                  de {items.length} vídeos • <strong className="text-[var(--ink)]">{uniqueModules}</strong>{' '}
                  {uniqueModules === 1 ? 'sessão' : 'sessões'} •{' '}
                  <strong className="text-[var(--ink)]">{uniqueTopics}</strong> módulo(s) interno(s) •{' '}
                  <strong className="text-emerald-600 dark:text-emerald-400">{totalSubs}</strong> com legenda/transcrição
                </span>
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
                  <div
                    key={item.video_path}
                    className="grid items-center gap-2.5 p-3 sm:grid-cols-[auto_1.3fr_1fr_0.9fr_auto]"
                  >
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
                      <p className="mt-0.5 truncate text-[11px] text-[var(--muted)]">
                        {item.relative_path}
                      </p>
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
                    <input
                      type="text"
                      value={item.topic || ''}
                      onChange={(e) => {
                        const next = [...items];
                        next[idx] = { ...item, topic: e.target.value };
                        setItems(next);
                      }}
                      placeholder="Tópico interno (opcional)"
                      className="w-full rounded-lg border border-[var(--line)] bg-[var(--bg)] px-2.5 py-1 text-xs text-[var(--ink)]"
                    />
                    <div className="flex items-center gap-1.5 text-[11px] text-[var(--muted)]">
                      {item.duration > 0 && <span>{formatDuration(item.duration)}</span>}
                      {item.has_transcript_file && (
                        <span
                          className="rounded bg-emerald-500/15 px-1.5 py-0.5 text-emerald-700 dark:text-emerald-300"
                          title={item.transcript_name || 'Legenda/Transcrição encontrada'}
                        >
                          <FileText className="inline h-3 w-3" />
                        </span>
                      )}
                      {item.attachments.length > 0 && (
                        <span
                          className="rounded bg-blue-500/15 px-1.5 py-0.5 text-blue-700 dark:text-blue-300"
                          title={item.attachments.join(', ')}
                        >
                          <Paperclip className="inline h-3 w-3" /> {item.attachments.length}
                        </span>
                      )}
                    </div>
                  </div>
                ))}
              </div>
            </div>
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
            disabled={
              importing ||
              (!items.some((i) => i.selected) &&
                !(scanTree && scanTree.detected_scope !== 'course' && scanTree.summary.courses > 0))
            }
            onClick={() => void handleImport()}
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
