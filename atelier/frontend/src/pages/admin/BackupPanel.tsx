import { useEffect, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  DatabaseBackup,
  FileArchive,
  Folder,
  FolderOpen,
  FolderSearch,
  HardDrive,
  Link2,
  RefreshCw,
  RotateCcw,
  Save,
  ShieldCheck,
  Sparkles,
  Trash2,
  Video,
} from 'lucide-react';
import { ApiError, apiFetch } from '../../api/client';
import { ConfirmDialog } from '../../components/ConfirmDialog';
import { useAuth } from '../../context/AuthContext';
import type {
  BackupRestoreResult,
  BackupSyncResult,
  FolderScanTreeResponse,
  Formation,
  ImportScope,
  LiveSyncStatus,
} from '../../types';
import { formatBytes } from '../../utils/format';

interface TrashItem {
  name: string;
  rel_path: string;
  kind: 'folder' | 'file';
  size_bytes: number;
  file_count: number;
  modified_at: string;
}

interface TrashState {
  trash_root: string;
  exists: boolean;
  items: TrashItem[];
  item_count: number;
  total_files: number;
  total_bytes: number;
}

interface BackupPanelProps {
  formations: Formation[];
  onRestored: () => Promise<void> | void;
  onJumpCourse?: (courseId: number) => void;
  onJumpFormation?: (formationId: number) => void;
}

export function BackupPanel({
  formations,
  onRestored,
  onJumpCourse,
  onJumpFormation,
}: BackupPanelProps) {
  const { notify } = useAuth();

  // Action 0: Acervo Root Configuration + Real-time Sync
  const [acervoRoot, setAcervoRoot] = useState('');
  const [acervoIsCustom, setAcervoIsCustom] = useState(false);
  const [looseCounts, setLooseCounts] = useState({ videos: 0, courses: 0, ebooks: 0, orphans: 0 });
  const [savingAcervo, setSavingAcervo] = useState(false);
  const [liveSyncEnabled, setLiveSyncEnabled] = useState(true);
  const [liveStatus, setLiveStatus] = useState<LiveSyncStatus | null>(null);
  const [runningLiveSync, setRunningLiveSync] = useState(false);

  // Action 1: Force manifest sync
  const [syncing, setSyncing] = useState(false);
  const [syncResult, setSyncResult] = useState<BackupSyncResult | null>(null);

  // Action 3: Trash (_Lixeira) permanent deletion (Shift+Del)
  const [trash, setTrash] = useState<TrashState | null>(null);
  const [loadingTrash, setLoadingTrash] = useState(false);
  const [emptyingTrash, setEmptyingTrash] = useState(false);
  const [confirmEmptyTrash, setConfirmEmptyTrash] = useState(false);

  const loadTrash = async () => {
    setLoadingTrash(true);
    try {
      const res = await apiFetch<TrashState>('/api/admin/backup/trash');
      setTrash(res);
    } catch {
      /* optional initial load */
    } finally {
      setLoadingTrash(false);
    }
  };

  const handleEmptyTrash = async () => {
    setEmptyingTrash(true);
    try {
      const res = await apiFetch<{
        deleted_items: number;
        freed_bytes: number;
        errors: string[];
        trash: TrashState;
      }>('/api/admin/backup/trash/empty', {
        method: 'POST',
        body: JSON.stringify({}),
      });
      setTrash(res.trash);
      setConfirmEmptyTrash(false);
      if (res.errors?.length) {
        notify(
          `Excluídos ${res.deleted_items} item(ns), mas alguns arquivos estão em uso no Windows: ${res.errors[0]}`,
          'error',
        );
      } else {
        notify(
          `Lixeira esvaziada (${res.deleted_items} item(ns) removidos, ${formatBytes(res.freed_bytes)} liberados)!`,
          'success',
        );
      }
    } catch (err) {
      notify(err instanceof ApiError ? err.message : 'Erro ao esvaziar lixeira.', 'error');
    } finally {
      setEmptyingTrash(false);
    }
  };

  const handleDeleteTrashItem = async (relPath: string) => {
    try {
      const res = await apiFetch<{
        deleted_items: number;
        freed_bytes: number;
        trash: TrashState;
      }>('/api/admin/backup/trash/item', {
        method: 'DELETE',
        body: JSON.stringify({ rel_path: relPath }),
      });
      setTrash(res.trash);
      notify(`Item removido definitivamente (${formatBytes(res.freed_bytes)} liberados).`, 'success');
    } catch (err) {
      notify(err instanceof ApiError ? err.message : 'Erro ao excluir item da lixeira.', 'error');
    }
  };

  const loadBackupSettings = async () => {
    try {
      const res = await apiFetch<{
        acervo_root: string;
        is_custom: boolean;
        loose_videos: number;
        loose_courses: number;
        loose_ebooks: number;
        orphans_count?: number;
        live_sync_enabled?: boolean;
        live_sync?: LiveSyncStatus;
      }>('/api/admin/backup/settings');
      setAcervoRoot(res.acervo_root);
      setAcervoIsCustom(res.is_custom);
      setLooseCounts({
        videos: res.loose_videos,
        courses: res.loose_courses,
        ebooks: res.loose_ebooks,
        orphans: res.orphans_count || 0,
      });
      if (typeof res.live_sync_enabled === 'boolean') setLiveSyncEnabled(res.live_sync_enabled);
      if (res.live_sync) setLiveStatus(res.live_sync);
    } catch {
      // ignore initial settings load failure
    }
  };

  useEffect(() => {
    void loadBackupSettings();
    void loadTrash();
    const timer = window.setInterval(() => {
      void loadBackupSettings();
    }, 6000);
    return () => window.clearInterval(timer);
  }, []);

  const handleSaveAcervoRoot = async (nextFolder?: string) => {
    setSavingAcervo(true);
    setError('');
    try {
      const res = await apiFetch<{
        acervo_root: string;
        is_custom: boolean;
        loose_videos: number;
        loose_courses: number;
        loose_ebooks: number;
        orphans_count?: number;
        live_sync_enabled?: boolean;
        live_sync?: LiveSyncStatus;
      }>('/api/admin/backup/settings', {
        method: 'PATCH',
        body: JSON.stringify({ acervo_root: (nextFolder ?? acervoRoot).trim() }),
      });
      setAcervoRoot(res.acervo_root);
      setAcervoIsCustom(res.is_custom);
      setLooseCounts({
        videos: res.loose_videos,
        courses: res.loose_courses,
        ebooks: res.loose_ebooks,
        orphans: res.orphans_count || 0,
      });
      if (typeof res.live_sync_enabled === 'boolean') setLiveSyncEnabled(res.live_sync_enabled);
      if (res.live_sync) setLiveStatus(res.live_sync);
      notify('Pasta Raiz do Acervo atualizada! Tudo será salvo e sincronizado nela.', 'success');
    } catch (err) {
      const msg = err instanceof ApiError ? err.message : 'Erro ao configurar pasta do Acervo.';
      setError(msg);
      notify(msg, 'error');
    } finally {
      setSavingAcervo(false);
    }
  };

  const handleToggleLiveSync = async (enabled: boolean) => {
    setLiveSyncEnabled(enabled);
    try {
      const res = await apiFetch<{
        live_sync_enabled?: boolean;
        live_sync?: LiveSyncStatus;
      }>('/api/admin/backup/settings', {
        method: 'PATCH',
        body: JSON.stringify({ live_sync_enabled: enabled }),
      });
      if (typeof res.live_sync_enabled === 'boolean') setLiveSyncEnabled(res.live_sync_enabled);
      if (res.live_sync) setLiveStatus(res.live_sync);
      notify(
        enabled
          ? 'Sincronização em tempo real com o Acervo ativada!'
          : 'Sincronização em tempo real pausada.',
        'info',
      );
    } catch (err) {
      setLiveSyncEnabled(!enabled);
      notify(err instanceof ApiError ? err.message : 'Erro ao atualizar sincronização.', 'error');
    }
  };

  const handleLiveSyncNow = async () => {
    setRunningLiveSync(true);
    setError('');
    try {
      const res = await apiFetch<{
        summary: string;
        live_sync?: LiveSyncStatus;
      }>('/api/admin/backup/live-sync-now', {
        method: 'POST',
        body: JSON.stringify({}),
      });
      if (res.live_sync) setLiveStatus(res.live_sync);
      notify(res.summary || 'Acervo sincronizado em tempo real!', 'success');
      window.dispatchEvent(new Event('atelie:formations-changed'));
      await loadBackupSettings();
      await onRestored();
    } catch (err) {
      const msg = err instanceof ApiError ? err.message : 'Erro ao sincronizar Acervo.';
      setError(msg);
      notify(msg, 'error');
    } finally {
      setRunningLiveSync(false);
    }
  };

  const handlePickAcervoRoot = async () => {
    setError('');
    try {
      const picked = await apiFetch<{ path: string; cancelled?: boolean }>('/api/admin/pick-folder', {
        method: 'POST',
        body: JSON.stringify({ initial_dir: acervoRoot }),
      });
      if (!picked.cancelled && picked.path) {
        setAcervoRoot(picked.path);
        await handleSaveAcervoRoot(picked.path);
      }
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Seletor nativo indisponível.');
    }
  };

  // Action 2: Restore from Windows folder
  const [folder, setFolder] = useState('');
  const [scope, setScope] = useState<ImportScope>('auto');
  const [nestedMode, setNestedMode] = useState<'split' | 'internal' | 'join'>('split');
  const [targetFormationId, setTargetFormationId] = useState<string>('');
  const [picking, setPicking] = useState(false);
  const [scanning, setScanning] = useState(false);
  const [restoring, setRestoring] = useState(false);
  const [scanPreview, setScanPreview] = useState<FolderScanTreeResponse | null>(null);
  const [restoreResult, setRestoreResult] = useState<BackupRestoreResult | null>(null);
  const [error, setError] = useState('');

  const handleForceSync = async () => {
    setSyncing(true);
    setError('');
    try {
      const res = await apiFetch<BackupSyncResult>('/api/admin/backup/sync-manifests', {
        method: 'POST',
        body: JSON.stringify({}),
      });
      setSyncResult(res);
      notify(
        `Manifestos sincronizados: ${res.formations_synced} formação(ões), ${res.courses_synced} curso(s) e ${res.files_consolidated || 0} arquivo(s) organizados!`,
        'success',
      );
      await loadBackupSettings();
      await onRestored();
    } catch (err) {
      const msg = err instanceof ApiError ? err.message : 'Erro ao sincronizar manifestos.';
      setError(msg);
      notify(msg, 'error');
    } finally {
      setSyncing(false);
    }
  };

  const runScan = async (targetFolder: string, nextScope: ImportScope = scope) => {
    if (!targetFolder.trim()) {
      setError('Informe ou selecione o caminho da pasta no Windows.');
      return;
    }
    setError('');
    setRestoreResult(null);
    setScanning(true);
    try {
      const res = await apiFetch<FolderScanTreeResponse>('/api/admin/backup/scan-restore', {
        method: 'POST',
        body: JSON.stringify({
          folder: targetFolder,
          scope: nextScope,
          nested_mode: nestedMode,
        }),
      });
      setFolder(res.root);
      setScanPreview(res);
    } catch (err) {
      setScanPreview(null);
      setError(err instanceof ApiError ? err.message : 'Erro ao escanear pasta de backup.');
    } finally {
      setScanning(false);
    }
  };

  const handlePickFolder = async () => {
    setError('');
    setPicking(true);
    try {
      const picked = await apiFetch<{ ok: boolean; path: string; cancelled: boolean }>(
        '/api/admin/courses/pick-folder',
        { method: 'POST', body: JSON.stringify({}) },
      );
      if (picked.cancelled || !picked.path) return;
      setFolder(picked.path);
      await runScan(picked.path, scope);
    } catch (err) {
      setError(
        err instanceof ApiError
          ? err.message
          : 'Não foi possível abrir o seletor de pastas. Cole o caminho manualmente.',
      );
    } finally {
      setPicking(false);
    }
  };

  const handleConfirmRestore = async () => {
    if (!folder.trim()) return;
    setError('');
    setRestoring(true);
    try {
      const res = await apiFetch<BackupRestoreResult>('/api/admin/backup/restore', {
        method: 'POST',
        body: JSON.stringify({
          folder,
          scope: scanPreview?.detected_scope || scope,
          nested_mode: nestedMode,
          target_formation_id: targetFormationId ? Number(targetFormationId) : undefined,
        }),
      });
      setRestoreResult(res);
      notify(
        `Restauração concluída: ${res.courses_restored} curso(s), ${res.lessons_restored} aula(s) e ${res.attachments_restored} anexo(s)!`,
        'success',
      );
      window.dispatchEvent(new Event('atelie:formations-changed'));
      await onRestored();
    } catch (err) {
      const msg = err instanceof ApiError ? err.message : 'Erro ao restaurar acervo.';
      setError(msg);
      notify(msg, 'error');
    } finally {
      setRestoring(false);
    }
  };

  const activeFormations = formations.filter((f) => !f.archived);

  const scopeLabel = (s: 'course' | 'formation' | 'acervo') =>
    s === 'acervo'
      ? 'Acervo Raiz (Múltiplas Formações)'
      : s === 'formation'
        ? 'Formação Completa (Múltiplos Cursos)'
        : 'Curso Individual';

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="rounded-2xl border border-[var(--line)] bg-[var(--surface)] p-5">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div>
            <h2 className="flex items-center gap-2 text-lg font-bold text-[var(--ink)]">
              <DatabaseBackup className="h-5 w-5 text-[var(--accent)]" />
              Backup Vivo Auto-Contido &amp; Restauração do Zero
            </h2>
            <p className="mt-1 text-xs leading-relaxed text-[var(--muted)]">
              O sistema de arquivos do Windows é a Fonte Única da Verdade (sem duplicar vídeos).
              Cada Formação armazena <code>_formacao_meta.json</code> e cada Curso armazena{' '}
              <code>_curso_meta.json</code> com títulos limpos, ordem exata, anexos (.rar, .zip,
              .pdf), links externos, Copiloto IA, prompts e progresso do aluno.
            </p>
          </div>
          <span className="inline-flex items-center gap-1.5 rounded-full border border-emerald-500/30 bg-emerald-500/10 px-3 py-1 text-[11px] font-bold text-emerald-600 dark:text-emerald-300">
            <ShieldCheck className="h-3.5 w-3.5" />
            Restauração Idempotente
          </span>
        </div>
      </div>

      {error && (
        <div className="flex items-start gap-2.5 rounded-2xl border border-red-500/40 bg-red-500/10 px-4 py-3 text-sm text-[var(--danger)]">
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
          <span>{error}</span>
        </div>
      )}

      {/* Action 0: Acervo Root Folder Configuration */}
      <div className="space-y-3 rounded-2xl border border-[var(--line)] bg-[var(--surface)] p-5">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h3 className="flex items-center gap-2 text-sm font-bold text-[var(--ink)]">
              <FolderOpen className="h-4 w-4 text-[var(--accent)]" />
              0. Pasta Raiz do Acervo Auto-Contido (Windows Explorer)
            </h3>
            <p className="mt-0.5 text-xs text-[var(--muted)]">
              Qualquer Formação, Curso, Vídeo, Legenda, Anexo ou E-book enviado manualmente pelo
              Admin será organizado automaticamente nesta pasta em estrutura real do Windows (
              <code>01 - Formação\01 - Curso\01 - Aula.mp4</code>), sem duplicar arquivos.
            </p>
          </div>
          {acervoIsCustom && (
            <span className="rounded-full bg-[var(--accent-soft)] px-2.5 py-0.5 text-[10px] font-bold text-[var(--accent)] uppercase">
              Pasta personalizada
            </span>
          )}
        </div>

        <div className="flex flex-wrap gap-2">
          <input
            type="text"
            value={acervoRoot}
            onChange={(e) => setAcervoRoot(e.target.value)}
            placeholder="C:\MeusCursos\Acervo"
            className="min-w-0 flex-1 rounded-xl border border-[var(--line)] bg-[var(--bg)] px-3.5 py-2 font-mono text-xs text-[var(--ink)] outline-none focus:border-[var(--accent)]"
          />
          <button
            type="button"
            onClick={() => void handlePickAcervoRoot()}
            className="inline-flex items-center gap-1.5 rounded-xl border border-[var(--line)] bg-[var(--bg)] px-3.5 py-2 text-xs font-semibold text-[var(--ink)] hover:border-[var(--accent)]"
          >
            <FolderOpen className="h-3.5 w-3.5" />
            Escolher Pasta
          </button>
          <button
            type="button"
            disabled={savingAcervo}
            onClick={() => void handleSaveAcervoRoot()}
            className="inline-flex items-center gap-1.5 rounded-xl bg-[var(--accent)] px-4 py-2 text-xs font-semibold text-white hover:bg-[var(--accent-hover)] disabled:opacity-50"
          >
            <Save className="h-3.5 w-3.5" />
            {savingAcervo ? 'Salvando...' : 'Salvar Caminho'}
          </button>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-[var(--line)] bg-[var(--bg)]/70 px-3.5 py-2.5 text-xs">
          <div className="flex flex-wrap items-center gap-2.5">
            <span
              className={`h-2.5 w-2.5 rounded-full ${
                liveSyncEnabled && liveStatus?.running
                  ? 'animate-pulse bg-emerald-500'
                  : liveSyncEnabled
                    ? 'bg-emerald-500'
                    : 'bg-slate-400'
              }`}
            />
            <span className="font-bold text-[var(--ink)]">
              Sincronização em Tempo Real (Acervo ↔ Plataforma):{' '}
              {liveSyncEnabled ? 'Ativa' : 'Pausada'}
            </span>
            {liveStatus?.last_summary && (
              <span className="text-[11px] text-[var(--muted)]">• {liveStatus.last_summary}</span>
            )}
          </div>
          <div className="flex items-center gap-2">
            <label className="inline-flex cursor-pointer items-center gap-1.5 text-[11px] font-semibold text-[var(--ink)]">
              <input
                type="checkbox"
                checked={liveSyncEnabled}
                onChange={(e) => void handleToggleLiveSync(e.target.checked)}
                className="h-3.5 w-3.5 accent-[var(--accent)]"
              />
              Monitorar pasta
            </label>
            <button
              type="button"
              disabled={runningLiveSync}
              onClick={() => void handleLiveSyncNow()}
              className="inline-flex items-center gap-1 rounded-lg border border-[var(--line)] bg-[var(--surface)] px-2.5 py-1 text-[11px] font-semibold text-[var(--ink)] hover:border-[var(--accent)] disabled:opacity-50"
            >
              <RefreshCw className={`h-3 w-3 ${runningLiveSync ? 'animate-spin' : ''}`} />
              {runningLiveSync ? 'Sincronizando...' : 'Sincronizar Agora'}
            </button>
          </div>
        </div>

        {(looseCounts.videos > 0 ||
          looseCounts.courses > 0 ||
          looseCounts.ebooks > 0 ||
          looseCounts.orphans > 0) && (
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-amber-500/35 bg-amber-500/10 px-3.5 py-2.5 text-xs text-amber-300">
            <span>
              Detectados arquivos do sistema anterior fora do Acervo ({looseCounts.courses} curso(s)
              sem pasta, {looseCounts.videos} vídeo(s), {looseCounts.ebooks} e-book(s) e{' '}
              {looseCounts.orphans} arquivo(s) legado em cache). Clique em{' '}
              <strong>Consolidar Pastas &amp; Sincronizar</strong> para migrar e limpar tudo!
            </span>
          </div>
        )}
      </div>

      {/* Action 1: Force Sync Manifests & Consolidate */}
      <div className="rounded-2xl border border-[var(--line)] bg-[var(--surface)] p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h3 className="flex items-center gap-2 text-sm font-bold text-[var(--ink)]">
              <HardDrive className="h-4 w-4 text-[var(--accent)]" />
              1. Consolidar Pastas &amp; Sincronizar Manifestos (Gerar Backup Auto-Contido)
            </h3>
            <p className="mt-0.5 text-xs text-[var(--muted)]">
              Move uploads manuais avulsos para pastas organizadas do Windows Explorer, pareia
              anexos (.rar, .zip, .7z, .pdf, legendas) e grava{' '}
              <code>_acervo_meta.json</code>, <code>_formacao_meta.json</code> e{' '}
              <code>_curso_meta.json</code>.
            </p>
          </div>
          <button
            type="button"
            disabled={syncing}
            onClick={() => void handleForceSync()}
            className="inline-flex items-center gap-2 rounded-xl bg-[var(--accent)] px-4 py-2.5 text-xs font-semibold text-white hover:bg-[var(--accent-hover)] disabled:opacity-50"
          >
            <RefreshCw className={`h-4 w-4 ${syncing ? 'animate-spin' : ''}`} />
            {syncing ? 'Consolidando...' : 'Consolidar & Sincronizar Tudo'}
          </button>
        </div>

        {syncResult && (
          <div className="space-y-3 rounded-xl border border-emerald-500/30 bg-emerald-500/5 p-4">
            <div className="flex flex-wrap items-center gap-4 text-xs">
              <span className="inline-flex items-center gap-1.5 font-bold text-emerald-700 dark:text-emerald-300">
                <CheckCircle2 className="h-4 w-4" />
                Backup vivo atualizado no Windows!
              </span>
              <span className="text-[var(--ink)]">
                <strong>{syncResult.formations_synced}</strong> formação(ões)
              </span>
              <span className="text-[var(--ink)]">
                <strong>{syncResult.courses_synced}</strong> curso(s)
              </span>
              <span className="text-[var(--ink)]">
                <strong>{syncResult.lessons_synced}</strong> aula(s) verificada(s)
              </span>
              <span className="text-[var(--ink)]">
                <strong>{syncResult.attachments_paired}</strong> novo(s) anexo(s) pareado(s)
              </span>
              {typeof syncResult.files_consolidated === 'number' &&
                syncResult.files_consolidated > 0 && (
                  <span className="text-[var(--ink)]">
                    <strong>{syncResult.files_consolidated}</strong> arquivo(s) organizado(s) em
                    pastas
                  </span>
                )}
              {typeof syncResult.duplicates_merged === 'number' &&
                syncResult.duplicates_merged > 0 && (
                  <span className="text-[var(--ink)]">
                    <strong>{syncResult.duplicates_merged}</strong> duplicidade(s) unificada(s)
                  </span>
                )}
              {typeof syncResult.orphans_purged === 'number' &&
                syncResult.orphans_purged > 0 && (
                  <span className="text-[var(--ink)]">
                    <strong>{syncResult.orphans_purged}</strong> arquivo(s) órfão(s) limpo(s)
                  </span>
                )}
            </div>
            {syncResult.warnings.length > 0 && (
              <div className="space-y-1 border-t border-amber-500/20 pt-2 text-[11px] text-amber-600 dark:text-amber-300">
                {syncResult.warnings.map((w, idx) => (
                  <p key={idx}>• {w}</p>
                ))}
              </div>
            )}
          </div>
        )}
      </div>

      {/* Action 2: Restore Folder from Scratch */}
      <div className="rounded-2xl border border-[var(--line)] bg-[var(--surface)] p-5 space-y-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h3 className="flex items-center gap-2 text-sm font-bold text-[var(--ink)]">
              <RotateCcw className="h-4 w-4 text-[var(--accent)]" />
              2. Restaurar Pasta do Zero (Recuperação de Acervo)
            </h3>
            <p className="mt-0.5 text-xs text-[var(--muted)]">
              Aponte para uma pasta de <strong>Curso</strong>, <strong>Formação</strong> ou{' '}
              <strong>Acervo completo</strong>. Os manifestos serão validados antes de reconstruir o
              SQLite sem duplicar registros.
            </p>
          </div>
          <button
            type="button"
            disabled={picking || scanning || restoring}
            onClick={() => void handlePickFolder()}
            className="inline-flex items-center gap-2 rounded-xl border border-[var(--accent)]/50 bg-[var(--accent-soft)] px-4 py-2 text-xs font-semibold text-[var(--accent)] hover:bg-[var(--accent)] hover:text-white disabled:opacity-50"
          >
            <FolderOpen className="h-4 w-4" />
            {picking ? 'Aguardando seleção...' : 'Selecionar Pasta no Windows'}
          </button>
        </div>

        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-[1fr_220px_200px_auto]">
          <label className="block space-y-1">
            <span className="text-[11px] font-semibold uppercase text-[var(--muted)]">
              Caminho da Pasta (Curso, Formação ou Acervo)
            </span>
            <input
              type="text"
              value={folder}
              onChange={(e) => setFolder(e.target.value)}
              placeholder="Ex: D:\Cursos\AcervoCompleto"
              className="w-full rounded-xl border border-[var(--line)] bg-[var(--bg)] px-3.5 py-2 text-xs text-[var(--ink)] outline-none focus:border-[var(--accent)]"
            />
          </label>

          <label className="block space-y-1">
            <span className="text-[11px] font-semibold uppercase text-[var(--muted)]">
              Tipo de Pasta
            </span>
            <select
              value={scope}
              onChange={(e) => {
                const next = e.target.value as ImportScope;
                setScope(next);
                if (folder.trim()) void runScan(folder, next);
              }}
              className="w-full rounded-xl border border-[var(--line)] bg-[var(--bg)] px-3 py-2 text-xs text-[var(--ink)]"
            >
              <option value="auto">Detectar automaticamente</option>
              <option value="acervo">Acervo Raiz (Várias Formações)</option>
              <option value="formation">Formação Completa (Vários Cursos)</option>
              <option value="course">Curso Individual</option>
            </select>
          </label>

          <label className="block space-y-1">
            <span className="text-[11px] font-semibold uppercase text-[var(--muted)]">
              Subpastas (sem manifesto)
            </span>
            <select
              value={nestedMode}
              onChange={(e) => setNestedMode(e.target.value as 'split' | 'internal' | 'join')}
              className="w-full rounded-xl border border-[var(--line)] bg-[var(--bg)] px-3 py-2 text-xs text-[var(--ink)]"
            >
              <option value="split">Sessões + Módulos Internos</option>
              <option value="internal">1 Sessão (Módulos Internos)</option>
              <option value="join">Juntar subpastas como Sessões</option>
            </select>
          </label>

          <div className="flex items-end">
            <button
              type="button"
              disabled={scanning || restoring || !folder.trim()}
              onClick={() => void runScan(folder)}
              className="inline-flex w-full items-center justify-center gap-1.5 rounded-xl border border-[var(--line)] bg-[var(--bg)] px-4 py-2 text-xs font-semibold text-[var(--ink)] hover:border-[var(--accent)] disabled:opacity-50"
            >
              <FolderSearch className="h-4 w-4 text-[var(--accent)]" />
              {scanning ? 'Validando...' : 'Validar & Pré-visualizar'}
            </button>
          </div>
        </div>

        {/* Preview Summary */}
        {scanPreview && (
          <div className="space-y-4 rounded-2xl border border-[var(--accent)]/35 bg-[var(--accent-soft)]/20 p-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap items-center gap-2">
                <span className="rounded-lg bg-[var(--accent)] px-2.5 py-1 text-[11px] font-bold text-white">
                  {scopeLabel(scanPreview.detected_scope)}
                </span>
                <span className="truncate text-xs font-medium text-[var(--muted)]">
                  {scanPreview.root}
                </span>
              </div>
              {scanPreview.detected_scope === 'course' && activeFormations.length > 0 && (
                <select
                  value={targetFormationId}
                  onChange={(e) => setTargetFormationId(e.target.value)}
                  className="rounded-xl border border-[var(--line)] bg-[var(--surface)] px-3 py-1.5 text-xs text-[var(--ink)]"
                >
                  <option value="">Formação padrão (automática)</option>
                  {activeFormations.map((f) => (
                    <option key={f.id} value={f.id}>
                      Restaurar em: {f.title}
                    </option>
                  ))}
                </select>
              )}
            </div>

            <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-4 lg:grid-cols-6">
              {[
                { label: 'Formações', value: scanPreview.summary.formations, icon: Sparkles },
                { label: 'Cursos', value: scanPreview.summary.courses, icon: HardDrive },
                { label: 'Vídeos / Aulas', value: scanPreview.summary.videos, icon: Video },
                {
                  label: 'Anexos (.rar/.zip/.pdf)',
                  value: scanPreview.summary.attachments,
                  icon: FileArchive,
                },
                { label: 'Links Externos', value: scanPreview.summary.links, icon: Link2 },
                {
                  label: 'Prompts & Copilotos',
                  value: scanPreview.summary.prompts + scanPreview.summary.copilots,
                  icon: Sparkles,
                },
              ].map((stat) => {
                const Icon = stat.icon;
                return (
                  <div
                    key={stat.label}
                    className="rounded-xl border border-[var(--line)] bg-[var(--surface)] p-3"
                  >
                    <div className="flex items-center gap-1.5 text-[11px] text-[var(--muted)]">
                      <Icon className="h-3.5 w-3.5 text-[var(--accent)]" />
                      <span>{stat.label}</span>
                    </div>
                    <p className="mt-1 text-lg font-bold text-[var(--ink)]">{stat.value}</p>
                  </div>
                );
              })}
            </div>

            <div className="flex flex-wrap gap-3 text-[11px] text-[var(--muted)]">
              <span>
                Legendas encontradas: <strong className="text-[var(--ink)]">{scanPreview.summary.subtitles}</strong>
              </span>
              <span>•</span>
              <span>
                Trilhas Guiadas nos manifestos:{' '}
                <strong className="text-[var(--ink)]">{scanPreview.summary.guided_trails}</strong>
              </span>
              <span>•</span>
              <span>
                Perfis com progresso salvo:{' '}
                <strong className="text-[var(--ink)]">{scanPreview.summary.progress_users}</strong>
              </span>
            </div>

            {/* Detailed formations/courses tree */}
            <div className="max-h-64 space-y-2 overflow-y-auto pr-1">
              {scanPreview.formations.map((f, fIdx) => (
                <div
                  key={`${f.dir}-${fIdx}`}
                  className="rounded-xl border border-[var(--line)] bg-[var(--surface)] p-3 space-y-2"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="text-xs font-bold text-[var(--ink)]">
                      {f.title} ({f.courses.length} {f.courses.length === 1 ? 'curso' : 'cursos'})
                    </span>
                    {scanPreview.detected_scope !== 'course' && (
                      <span
                        className={`rounded px-2 py-0.5 text-[10px] font-bold ${
                          f.has_manifest
                            ? 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300'
                            : 'bg-amber-500/15 text-amber-700 dark:text-amber-300'
                        }`}
                      >
                        {f.has_manifest ? '_formacao_meta.json OK' : 'Sem manifesto (Natural Sort)'}
                      </span>
                    )}
                  </div>
                  <div className="grid gap-1.5 sm:grid-cols-2">
                    {f.courses.map((c, cIdx) => (
                      <div
                        key={`${c.dir}-${cIdx}`}
                        className="flex items-center justify-between gap-2 rounded-lg bg-[var(--bg)] px-2.5 py-1.5 text-[11px]"
                      >
                        <div className="min-w-0">
                          <p className="truncate font-semibold text-[var(--ink)]">{c.title}</p>
                          <p className="text-[10px] text-[var(--muted)]">
                            {c.stats.lessons} aulas • {c.stats.attachments} anexos • {c.stats.links}{' '}
                            links
                          </p>
                        </div>
                        <span
                          className={`shrink-0 rounded px-1.5 py-0.5 text-[9px] font-bold ${
                            c.has_manifest
                              ? 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300'
                              : 'bg-slate-500/15 text-[var(--muted)]'
                          }`}
                        >
                          {c.has_manifest ? '_curso_meta.json' : 'Pasta bruta'}
                        </span>
                      </div>
                    ))}
                  </div>
                </div>
              ))}
            </div>

            {scanPreview.warnings.length > 0 && (
              <div className="rounded-xl border border-amber-500/30 bg-amber-500/10 p-3 text-xs text-amber-700 dark:text-amber-300">
                <p className="font-bold">Avisos de validação:</p>
                {scanPreview.warnings.slice(0, 8).map((w, i) => (
                  <p key={i}>• {w}</p>
                ))}
              </div>
            )}

            <div className="flex justify-end gap-2 pt-1">
              <button
                type="button"
                disabled={restoring}
                onClick={() => void handleConfirmRestore()}
                className="inline-flex items-center gap-2 rounded-xl bg-[var(--accent)] px-5 py-2.5 text-xs font-semibold text-white hover:bg-[var(--accent-hover)] disabled:opacity-50"
              >
                <RotateCcw className={`h-4 w-4 ${restoring ? 'animate-spin' : ''}`} />
                {restoring ? 'Restaurando no SQLite...' : 'Confirmar Restauração do Zero'}
              </button>
            </div>
          </div>
        )}

        {restoreResult && (
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-emerald-500/30 bg-emerald-500/10 px-4 py-3 text-xs">
            <div className="flex flex-wrap items-center gap-3 text-emerald-700 dark:text-emerald-300">
              <CheckCircle2 className="h-4 w-4 shrink-0" />
              <span>
                Restaurado: <strong>{restoreResult.formations_restored}</strong> formação(ões),{' '}
                <strong>{restoreResult.courses_restored}</strong> curso(s),{' '}
                <strong>{restoreResult.lessons_restored}</strong> aula(s),{' '}
                <strong>{restoreResult.attachments_restored}</strong> anexo(s).
              </span>
            </div>
            <div className="flex gap-2">
              {restoreResult.formation_ids[0] && onJumpFormation && (
                <button
                  type="button"
                  onClick={() => onJumpFormation(restoreResult.formation_ids[0])}
                  className="rounded-lg bg-[var(--surface)] px-3 py-1 font-semibold text-[var(--accent)] border border-[var(--line)]"
                >
                  Abrir Formação
                </button>
              )}
              {restoreResult.course_ids[0] && onJumpCourse && (
                <button
                  type="button"
                  onClick={() => onJumpCourse(restoreResult.course_ids[0])}
                  className="rounded-lg bg-[var(--surface)] px-3 py-1 font-semibold text-[var(--accent)] border border-[var(--line)]"
                >
                  Abrir Curso
                </button>
              )}
            </div>
          </div>
        )}
      </div>

      {/* Action 3: Permanent Trash (_Lixeira) Workflow (Shift+Del) */}
      <div className="space-y-4 rounded-2xl border border-[var(--line)] bg-[var(--surface)] p-5">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h3 className="flex items-center gap-2 text-sm font-bold text-[var(--ink)]">
              <Trash2 className="h-4 w-4 text-[var(--danger)]" />
              3. Lixeira do Acervo (_Lixeira · Exclusão Permanente)
            </h3>
            <p className="mt-0.5 text-xs text-[var(--muted)]">
              Cursos, módulos e aulas removidos pelo Admin ficam isolados em <code>_Lixeira</code>{' '}
              para evitar re-importação acidental. Use esta área para liberar espaço em disco definitivamente (estilo <strong>Shift+Del</strong>).
            </p>
            {trash?.trash_root && (
              <p className="mt-1 font-mono text-[11px] text-[var(--muted)]">
                Pasta: {trash.trash_root}
              </p>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              disabled={loadingTrash}
              onClick={() => void loadTrash()}
              className="inline-flex items-center gap-1.5 rounded-xl border border-[var(--line)] bg-[var(--bg)] px-3 py-2 text-xs font-semibold text-[var(--ink)] hover:border-[var(--accent)] disabled:opacity-50"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${loadingTrash ? 'animate-spin' : ''}`} />
              Atualizar
            </button>
            <button
              type="button"
              disabled={!trash || trash.item_count === 0 || emptyingTrash}
              onClick={() => setConfirmEmptyTrash(true)}
              className="inline-flex items-center gap-1.5 rounded-xl bg-[var(--danger)] px-4 py-2 text-xs font-semibold text-white hover:opacity-90 disabled:opacity-40"
            >
              <Trash2 className="h-3.5 w-3.5" />
              Esvaziar Lixeira ({trash ? `${trash.item_count} · ${formatBytes(trash.total_bytes)}` : '0'})
            </button>
          </div>
        </div>

        {trash && trash.items.length > 0 ? (
          <div className="max-h-56 divide-y divide-[var(--line)] overflow-y-auto rounded-xl border border-[var(--line)] bg-[var(--bg)]">
            {trash.items.map((item) => (
              <div
                key={item.rel_path}
                className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 text-xs"
              >
                <div className="flex min-w-0 items-center gap-2">
                  {item.kind === 'folder' ? (
                    <Folder className="h-3.5 w-3.5 shrink-0 text-amber-500" />
                  ) : (
                    <FileArchive className="h-3.5 w-3.5 shrink-0 text-[var(--muted)]" />
                  )}
                  <span className="truncate font-medium text-[var(--ink)]" title={item.rel_path}>
                    {item.name}
                  </span>
                  <span className="shrink-0 rounded bg-[var(--surface-muted)] px-1.5 py-0.5 text-[10px] text-[var(--muted)]">
                    {item.file_count} {item.file_count === 1 ? 'arquivo' : 'arquivos'} •{' '}
                    {formatBytes(item.size_bytes)}
                  </span>
                </div>
                <button
                  type="button"
                  onClick={() => void handleDeleteTrashItem(item.rel_path)}
                  className="inline-flex items-center gap-1 rounded-lg border border-red-500/30 px-2 py-1 text-[11px] font-semibold text-[var(--danger)] hover:bg-red-500/10"
                  title="Excluir este item permanentemente do disco"
                >
                  <Trash2 className="h-3 w-3" />
                  Excluir
                </button>
              </div>
            ))}
          </div>
        ) : (
          <div className="rounded-xl border border-dashed border-[var(--line)] bg-[var(--bg)]/50 px-4 py-3 text-center text-xs text-[var(--muted)]">
            A lixeira do Acervo está vazia (0 bytes ocupados).
          </div>
        )}
      </div>

      <ConfirmDialog
        open={confirmEmptyTrash}
        title="Esvaziar lixeira definitivamente (Shift+Del)?"
        description={`Todos os ${trash?.item_count || 0} item(ns) (${trash?.total_files || 0} arquivo(s), ${formatBytes(trash?.total_bytes || 0)}) em _Lixeira serão apagados permanentemente do Windows para liberar espaço em disco. Esta ação não pode ser desfeita.`}
        confirmLabel="Excluir tudo permanentemente"
        busy={emptyingTrash}
        onConfirm={() => void handleEmptyTrash()}
        onCancel={() => setConfirmEmptyTrash(false)}
      />
    </div>
  );
}
