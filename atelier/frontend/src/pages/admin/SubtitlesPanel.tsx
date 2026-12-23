import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  CheckCircle2,
  CheckSquare,
  Download,
  ExternalLink,
  Languages,
  Loader2,
  Pause,
  Play,
  RefreshCw,
  Save,
  Search,
  Sparkles,
  Square,
  Subtitles,
  Trash2,
  Wand2,
  X,
} from 'lucide-react';
import { Link } from 'react-router-dom';
import { ApiError, apiFetch, getCsrfToken } from '../../api/client';
import { useAuth } from '../../context/AuthContext';
import type {
  AdminCatalogResponse,
  ArgosPackageInfo,
  SubtitleLessonStatus,
  SubtitleQueueStatus,
  SubtitleStudioSettings,
  SubtitleTranslateProvider,
} from '../../types';

interface SubtitlesPanelProps {
  catalog: AdminCatalogResponse;
  onCatalogChanged: () => void;
}

const POPULAR_ARGOS_PAIRS: Array<{ from: string; to: string; label: string }> = [
  { from: 'en', to: 'pt', label: 'Inglês → Português (en → pt)' },
  { from: 'pt', to: 'en', label: 'Português → Inglês (pt → en)' },
  { from: 'es', to: 'pt', label: 'Espanhol → Português (es → pt)' },
  { from: 'pt', to: 'es', label: 'Português → Espanhol (pt → es)' },
  { from: 'fr', to: 'pt', label: 'Francês → Português (fr → pt)' },
  { from: 'ja', to: 'en', label: 'Japonês → Inglês (ja → en)' },
  { from: 'ko', to: 'en', label: 'Coreano → Inglês (ko → en)' },
];

const SUBTITLES_UI_STATE_KEY = 'atelier_subtitles_ui_state_v1';

interface SubtitlesUiState {
  selectedFormationId?: number;
  selectedCourseId?: number;
  sourceLang?: string;
  targetLang?: string;
  targetLangs?: string[];
  provider?: SubtitleTranslateProvider;
  model?: string;
  skipExisting?: boolean;
  deleteLangFilter?: string;
  retagFromLang?: string;
  retagToLang?: string;
  retagOverwrite?: boolean;
  lessonFilter?: 'all' | 'none' | 'original' | 'translated';
  lessonSearch?: string;
}

function loadSubtitlesUiState(): SubtitlesUiState {
  try {
    const raw = window.localStorage.getItem(SUBTITLES_UI_STATE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' ? (parsed as SubtitlesUiState) : {};
  } catch {
    return {};
  }
}

function saveSubtitlesUiState(state: SubtitlesUiState): void {
  try {
    window.localStorage.setItem(SUBTITLES_UI_STATE_KEY, JSON.stringify(state));
  } catch {
    // Ignore storage quota / privacy mode errors
  }
}

const VALID_PROVIDERS: ReadonlySet<string> = new Set([
  'argos_offline',
  'google_free',
  'google_official',
  'openai_gpt',
  'deepseek',
]);

const VALID_LESSON_FILTERS: ReadonlySet<string> = new Set(['all', 'none', 'original', 'translated']);

export function SubtitlesPanel({ catalog, onCatalogChanged }: SubtitlesPanelProps) {
  const { notify } = useAuth();
  const initialUiRef = useRef<SubtitlesUiState | null>(null);
  if (initialUiRef.current === null) {
    initialUiRef.current = loadSubtitlesUiState();
  }
  const initialUi = initialUiRef.current;

  // Engine settings state
  const [settings, setSettings] = useState<SubtitleStudioSettings>({
    autosubs_exe_path: '',
    autosubs_detected_path: '',
    autosubs_available: false,
    autosubs_model: 'small',
    autosubs_lang: 'auto',
    autosubs_gpu_mode: 'auto',
    autosubs_engine: 'auto',
    subtitle_translate_provider: 'google_free',
    google_translate_api_key_set: false,
    google_translate_api_key_hint: '',
    openai_api_key_set: false,
    openai_api_key_hint: '',
    openai_model: 'gpt-4o-mini',
    deepseek_api_key_set: false,
    deepseek_api_key_hint: '',
    deepseek_model: 'deepseek-chat',
  });
  const [models, setModels] = useState<Array<{ id: string; label: string }>>([]);
  const [openaiModels, setOpenaiModels] = useState<Array<{ id: string; label: string }>>([
    { id: 'gpt-4o-mini', label: 'GPT-4o mini (Padrão · Rápido e barato)' },
    { id: 'gpt-4o', label: 'GPT-4o (Máxima precisão)' },
    { id: 'gpt-4.1-mini', label: 'GPT-4.1 mini' },
    { id: 'gpt-4.1', label: 'GPT-4.1' },
    { id: 'gpt-4-turbo', label: 'GPT-4 Turbo' },
  ]);
  const [deepseekModels, setDeepseekModels] = useState<Array<{ id: string; label: string }>>([
    { id: 'deepseek-chat', label: 'DeepSeek Chat (Padrão · Rápido e barato)' },
    { id: 'deepseek-reasoner', label: 'DeepSeek Reasoner (Mais preciso)' },
  ]);
  const [languages, setLanguages] = useState<Array<{ code: string; label: string }>>([]);
  const [releasesUrl, setReleasesUrl] = useState('https://github.com/tmoroney/auto-subs/releases');
  const [argosRepoUrl, setArgosRepoUrl] = useState('https://github.com/argosopentech/argos-translate');
  const [apiKeyDraft, setApiKeyDraft] = useState('');
  const [openaiKeyDraft, setOpenaiKeyDraft] = useState('');
  const [deepseekKeyDraft, setDeepseekKeyDraft] = useState('');
  const [savingSettings, setSavingSettings] = useState(false);
  const [testingAutoSubs, setTestingAutoSubs] = useState(false);
  const [autoSubsTestMsg, setAutoSubsTestMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [testingTranslator, setTestingTranslator] = useState(false);
  const [translatorTestMsg, setTranslatorTestMsg] = useState<{ ok: boolean; text: string } | null>(null);

  // Argos offline packages
  const [argosInstalled, setArgosInstalled] = useState<ArgosPackageInfo[]>([]);
  const [argosAvailable, setArgosAvailable] = useState<ArgosPackageInfo[]>([]);
  const [loadingArgosIndex, setLoadingArgosIndex] = useState(false);
  const [installingPair, setInstallingPair] = useState<string | null>(null);
  const [showAllArgos, setShowAllArgos] = useState(false);

  // Course / Formation selection & tree
  const activeFormations = useMemo(
    () => catalog.formations.filter((f) => !f.archived),
    [catalog.formations],
  );
  const [selectedFormationId, setSelectedFormationId] = useState<number>(() =>
    typeof initialUi.selectedFormationId === 'number' && initialUi.selectedFormationId >= 0
      ? initialUi.selectedFormationId
      : 0,
  );
  const [selectedCourseId, setSelectedCourseId] = useState<number>(() =>
    typeof initialUi.selectedCourseId === 'number' && initialUi.selectedCourseId > 0
      ? initialUi.selectedCourseId
      : 0,
  );
  const [courseModules, setCourseModules] = useState<
    Array<{ id: number; title: string; position: number }>
  >([]);
  const [courseLessons, setCourseLessons] = useState<SubtitleLessonStatus[]>([]);
  const [loadingTree, setLoadingTree] = useState(false);

  // Batch / Selection / Individual Translation controls (persisted across reload)
  const [sourceLang, setSourceLang] = useState<string>(() =>
    typeof initialUi.sourceLang === 'string' && initialUi.sourceLang ? initialUi.sourceLang : 'auto',
  );
  const [targetLang, setTargetLang] = useState<string>(() =>
    typeof initialUi.targetLang === 'string' && initialUi.targetLang ? initialUi.targetLang : 'pt',
  );
  const [targetLangs, setTargetLangs] = useState<string[]>(() =>
    Array.isArray(initialUi.targetLangs) && initialUi.targetLangs.length > 0
      ? initialUi.targetLangs.filter((x): x is string => typeof x === 'string' && Boolean(x))
      : ['pt'],
  );
  const [provider, setProvider] = useState<SubtitleTranslateProvider>(() =>
    initialUi.provider && VALID_PROVIDERS.has(initialUi.provider)
      ? initialUi.provider
      : 'google_free',
  );
  const [model, setModel] = useState<string>(() =>
    typeof initialUi.model === 'string' && initialUi.model ? initialUi.model : 'small',
  );
  const [skipExisting, setSkipExisting] = useState<boolean>(() =>
    typeof initialUi.skipExisting === 'boolean' ? initialUi.skipExisting : true,
  );
  const [enqueuing, setEnqueuing] = useState(false);
  const [deletingBulk, setDeletingBulk] = useState(false);
  const [deleteLangFilter, setDeleteLangFilter] = useState<string>(() =>
    typeof initialUi.deleteLangFilter === 'string' && initialUi.deleteLangFilter
      ? initialUi.deleteLangFilter
      : 'all',
  );
  const [retagging, setRetagging] = useState(false);
  const [retagFromLang, setRetagFromLang] = useState<string>(() =>
    typeof initialUi.retagFromLang === 'string' && initialUi.retagFromLang
      ? initialUi.retagFromLang
      : 'all',
  );
  const [retagToLang, setRetagToLang] = useState<string>(() =>
    typeof initialUi.retagToLang === 'string' && initialUi.retagToLang
      ? initialUi.retagToLang
      : 'pt',
  );
  const [retagOverwrite, setRetagOverwrite] = useState<boolean>(() =>
    typeof initialUi.retagOverwrite === 'boolean' ? initialUi.retagOverwrite : false,
  );
  const [editingTrackKey, setEditingTrackKey] = useState<string | null>(null);
  const [pendingDeleteConfirm, setPendingDeleteConfirm] = useState<{
    scope: 'selected' | 'course';
    lang: string;
    label: string;
  } | null>(null);
  const [selectedLessonIds, setSelectedLessonIds] = useState<Set<number>>(new Set());
  const [lessonFilter, setLessonFilter] = useState<'all' | 'none' | 'original' | 'translated'>(() =>
    initialUi.lessonFilter && VALID_LESSON_FILTERS.has(initialUi.lessonFilter)
      ? initialUi.lessonFilter
      : 'all',
  );
  const [lessonSearch, setLessonSearch] = useState<string>(() =>
    typeof initialUi.lessonSearch === 'string' ? initialUi.lessonSearch : '',
  );
  const prevPendingRef = useRef<number>(0);

  // Persist current selection & filters on change so F5 keeps the exact page state
  useEffect(() => {
    saveSubtitlesUiState({
      selectedFormationId,
      selectedCourseId,
      sourceLang,
      targetLang,
      targetLangs,
      provider,
      model,
      skipExisting,
      deleteLangFilter,
      retagFromLang,
      retagToLang,
      retagOverwrite,
      lessonFilter,
      lessonSearch,
    });
  }, [
    selectedFormationId,
    selectedCourseId,
    sourceLang,
    targetLang,
    targetLangs,
    provider,
    model,
    skipExisting,
    deleteLangFilter,
    retagFromLang,
    retagToLang,
    retagOverwrite,
    lessonFilter,
    lessonSearch,
  ]);

  // Queue monitor
  const [queue, setQueue] = useState<SubtitleQueueStatus | null>(null);
  const [elapsedTick, setElapsedTick] = useState<number>(0);
  const lastDoneRef = useRef<number>(0);
  const lastErrRef = useRef<number>(0);

  const visibleCourses = useMemo(() => {
    if (!selectedFormationId) return catalog.courses;
    const fTrails = new Set(
      catalog.trails.filter((t) => t.formation === selectedFormationId).map((t) => t.id),
    );
    return catalog.courses.filter((c) => fTrails.has(c.trail_id));
  }, [catalog.courses, catalog.trails, selectedFormationId]);

  useEffect(() => {
    if (activeFormations.length === 0) return;
    const hasSavedSelection = typeof initialUiRef.current?.selectedFormationId === 'number';
    if (selectedFormationId === 0) {
      if (!hasSavedSelection) {
        setSelectedFormationId(activeFormations[0].id);
      }
      return;
    }
    if (!activeFormations.some((f) => f.id === selectedFormationId)) {
      // Only auto-fallback if the persisted formation is missing/archived
      setSelectedFormationId(activeFormations[0].id);
    }
  }, [activeFormations, selectedFormationId]);

  useEffect(() => {
    if (catalog.courses.length === 0) return;
    if (visibleCourses.length > 0 && !visibleCourses.some((c) => c.id === selectedCourseId)) {
      setSelectedCourseId(visibleCourses[0].id);
    } else if (visibleCourses.length === 0) {
      setSelectedCourseId(0);
    }
  }, [catalog.courses.length, visibleCourses, selectedCourseId]);

  const loadSettings = useCallback(async () => {
    try {
      const res = await apiFetch<{
        settings: SubtitleStudioSettings;
        autosubs_models: Array<{ id: string; label: string }>;
        openai_models?: Array<{ id: string; label: string }>;
        deepseek_models?: Array<{ id: string; label: string }>;
        languages: Array<{ code: string; label: string }>;
        autosubs_releases_url: string;
        argos_repo_url: string;
        argos_installed: ArgosPackageInfo[];
      }>('/api/admin/subtitles/settings');
      setSettings(res.settings);
      if (!initialUiRef.current?.provider || !VALID_PROVIDERS.has(initialUiRef.current.provider)) {
        setProvider(res.settings.subtitle_translate_provider);
      }
      if (!initialUiRef.current?.model) {
        setModel(res.settings.autosubs_model || 'small');
      }
      setModels(res.autosubs_models || []);
      if (res.openai_models?.length) setOpenaiModels(res.openai_models);
      if (res.deepseek_models?.length) setDeepseekModels(res.deepseek_models);
      setLanguages(res.languages || []);
      if (res.autosubs_releases_url) setReleasesUrl(res.autosubs_releases_url);
      if (res.argos_repo_url) setArgosRepoUrl(res.argos_repo_url);
      setArgosInstalled(res.argos_installed || []);
    } catch (err) {
      notify(err instanceof ApiError ? err.message : 'Erro ao carregar configurações.', 'error');
    }
  }, [notify]);

  const loadCourseTree = useCallback(async (cid: number) => {
    if (!cid) {
      setCourseModules([]);
      setCourseLessons([]);
      return;
    }
    setLoadingTree(true);
    try {
      const res = await apiFetch<{
        modules: Array<{ id: number; title: string; position: number }>;
        lessons: SubtitleLessonStatus[];
      }>(`/api/admin/subtitles/course/${cid}`);
      setCourseModules(res.modules || []);
      setCourseLessons(res.lessons || []);
    } catch (err) {
      notify(err instanceof ApiError ? err.message : 'Erro ao carregar aulas do curso.', 'error');
    } finally {
      setLoadingTree(false);
    }
  }, [notify]);

  const loadQueue = useCallback(async () => {
    try {
      const res = await apiFetch<SubtitleQueueStatus>('/api/admin/subtitles/queue');
      setQueue(res);
      return res;
    } catch {
      return null;
    }
  }, []);

  useEffect(() => {
    void loadSettings();
    void loadQueue();
  }, [loadSettings, loadQueue]);

  useEffect(() => {
    setSelectedLessonIds(new Set());
    void loadCourseTree(selectedCourseId);
  }, [selectedCourseId, loadCourseTree]);

  // Poll queue every 1s while jobs are pending/running; refresh tree on every completion AND when queue hits 0
  useEffect(() => {
    const curPending = queue?.total_pending || 0;
    if (prevPendingRef.current > 0 && curPending === 0) {
      if (selectedCourseId) void loadCourseTree(selectedCourseId);
      onCatalogChanged();
    }
    prevPendingRef.current = curPending;
    lastDoneRef.current = queue?.done_count || 0;
    lastErrRef.current = queue?.error_count || 0;

    const active = Boolean(queue && curPending > 0 && !queue.paused);
    if (!active) return;
    const timer = window.setInterval(() => {
      void loadQueue().then((next) => {
        if (
          next &&
          (next.done_count > lastDoneRef.current ||
            next.error_count > lastErrRef.current ||
            next.total_pending === 0)
        ) {
          if (selectedCourseId) void loadCourseTree(selectedCourseId);
          onCatalogChanged();
        }
      });
    }, 1000);
    return () => window.clearInterval(timer);
  }, [queue?.total_pending, queue?.paused, queue?.done_count, queue?.error_count, loadQueue, loadCourseTree, selectedCourseId, onCatalogChanged]);

  // Smooth 1s ticking elapsed timer so the UI always visibly confirms the active job is alive
  useEffect(() => {
    const activeId = queue?.active_job?.id;
    if (!activeId || queue?.paused) {
      setElapsedTick(0);
      return;
    }
    setElapsedTick(Math.max(0, Math.round(queue.active_job?.elapsed_seconds || 0)));
    const tick = window.setInterval(() => {
      setElapsedTick((prev) => prev + 1);
    }, 1000);
    return () => window.clearInterval(tick);
  }, [queue?.active_job?.id, queue?.paused]);

  useEffect(() => {
    if (typeof queue?.active_job?.elapsed_seconds === 'number' && queue.active_job.elapsed_seconds > 0) {
      setElapsedTick((prev) => Math.max(prev, Math.round(queue.active_job!.elapsed_seconds!)));
    }
  }, [queue?.active_job?.elapsed_seconds]);

  const handleTestTranslator = async () => {
    setTestingTranslator(true);
    setTranslatorTestMsg(null);
    try {
      const target = targetLang || 'pt';
      const src = sourceLang === 'auto' ? (target !== 'en' ? 'en' : 'pt') : sourceLang;
      const res = await apiFetch<{
        ok: boolean;
        provider: string;
        sample_in: string;
        sample_out: string;
        error: string;
      }>('/api/admin/subtitles/test-translator', {
        method: 'POST',
        body: JSON.stringify({
          provider: settings.subtitle_translate_provider,
          source_lang: src,
          target_lang: target,
          google_translate_api_key: apiKeyDraft.trim() || undefined,
          openai_api_key: openaiKeyDraft.trim() || undefined,
          openai_model: settings.openai_model || 'gpt-4o-mini',
          deepseek_api_key: deepseekKeyDraft.trim() || undefined,
          deepseek_model: settings.deepseek_model || 'deepseek-chat',
        }),
      });
      if (res.ok) {
        setTranslatorTestMsg({
          ok: true,
          text: `OK (${res.provider}): "${res.sample_in}" → "${res.sample_out}"`,
        });
      } else {
        setTranslatorTestMsg({ ok: false, text: res.error || 'Falha ao testar tradutor.' });
      }
    } catch (err) {
      setTranslatorTestMsg({
        ok: false,
        text: err instanceof ApiError ? err.message : 'Erro ao testar motor de tradução.',
      });
    } finally {
      setTestingTranslator(false);
    }
  };

  const handleBulkDelete = async () => {
    if (!pendingDeleteConfirm) return;
    setDeletingBulk(true);
    try {
      const body: Record<string, unknown> = {
        lang: pendingDeleteConfirm.lang,
        clear_db: true,
      };
      if (pendingDeleteConfirm.scope === 'selected') {
        body.lesson_ids = Array.from(selectedLessonIds);
      } else {
        body.course_id = selectedCourseId;
      }
      const res = await apiFetch<{
        ok: boolean;
        deleted_count: number;
        hidden_external_count?: number;
        affected_lessons: number;
      }>('/api/admin/subtitles/delete-bulk', {
        method: 'POST',
        body: JSON.stringify(body),
      });
      const hiddenCount = res.hidden_external_count || 0;
      if (res.deleted_count === 0 && hiddenCount === 0 && res.affected_lessons === 0) {
        notify('Nenhuma legenda correspondente encontrada para excluir.', 'info');
      } else {
        const parts: string[] = [];
        if (res.deleted_count > 0) parts.push(`${res.deleted_count} arquivo(s) removido(s) do Acervo`);
        if (hiddenCount > 0) parts.push(`${hiddenCount} legenda(s) externa(s) ocultada(s) no banco (pasta original intacta)`);
        notify(
          `${parts.length > 0 ? parts.join(' e ') : 'Legendas atualizadas'} em ${res.affected_lessons} aula(s).`,
          'success',
        );
      }
      setPendingDeleteConfirm(null);
      if (pendingDeleteConfirm.scope === 'selected') {
        setSelectedLessonIds(new Set());
      }
      if (selectedCourseId) await loadCourseTree(selectedCourseId);
      onCatalogChanged();
    } catch (err) {
      notify(err instanceof ApiError ? err.message : 'Erro ao excluir legendas em massa.', 'error');
    } finally {
      setDeletingBulk(false);
    }
  };

  const handleRetagTrack = async (
    lessonId: number,
    trackPath: string,
    trackName: string,
    newLang: string,
  ) => {
    setRetagging(true);
    try {
      const res = await apiFetch<{
        ok: boolean;
        renamed: boolean;
        old_name: string;
        new_name: string;
        new_lang: string;
      }>(`/api/admin/subtitles/lesson/${lessonId}/retag`, {
        method: 'POST',
        body: JSON.stringify({
          track_path: trackPath,
          track_name: trackName,
          new_lang: newLang,
          overwrite: retagOverwrite,
        }),
      });
      setEditingTrackKey(null);
      if (res.renamed) {
        notify(`Sigla alterada: ${res.old_name} → ${res.new_name}`, 'success');
      } else {
        notify(`Legenda já está marcada como ${res.new_lang.toUpperCase()}.`, 'info');
      }
      if (selectedCourseId) await loadCourseTree(selectedCourseId);
      onCatalogChanged();
    } catch (err) {
      notify(err instanceof ApiError ? err.message : 'Erro ao alterar sigla da legenda.', 'error');
    } finally {
      setRetagging(false);
    }
  };

  const handleRetagBulk = async (scope: 'selected' | 'course') => {
    setRetagging(true);
    try {
      const body: Record<string, unknown> = {
        from_lang: retagFromLang,
        to_lang: retagToLang,
        overwrite: retagOverwrite,
      };
      if (scope === 'selected') body.lesson_ids = Array.from(selectedLessonIds);
      else body.course_id = selectedCourseId;
      const res = await apiFetch<{
        ok: boolean;
        renamed_count: number;
        skipped_count: number;
        conflicts: string[];
        affected_lessons: number;
      }>('/api/admin/subtitles/retag-bulk', {
        method: 'POST',
        body: JSON.stringify(body),
      });
      if (res.renamed_count > 0) {
        const conflictMsg = res.conflicts?.length
          ? ` (${res.conflicts.length} conflito(s) ignorado(s))`
          : '';
        notify(
          `${res.renamed_count} legenda(s) renomeada(s) em ${res.affected_lessons} aula(s)${conflictMsg}.`,
          'success',
        );
      } else if (res.conflicts?.length) {
        notify(
          `Nenhuma alterada — ${res.conflicts.length} conflito(s) já existem (${res.conflicts[0]}).`,
          'info',
        );
      } else {
        notify('Nenhuma legenda elegível para alterar sigla.', 'info');
      }
      if (selectedCourseId) await loadCourseTree(selectedCourseId);
      onCatalogChanged();
    } catch (err) {
      notify(err instanceof ApiError ? err.message : 'Erro ao alterar siglas em massa.', 'error');
    } finally {
      setRetagging(false);
    }
  };

  const handleSaveSettings = async (
    clearKey: boolean | 'google' | 'openai' | 'deepseek' = false,
  ) => {
    setSavingSettings(true);
    try {
      const payload: Record<string, unknown> = {
        autosubs_exe_path: settings.autosubs_exe_path,
        autosubs_model: settings.autosubs_model,
        autosubs_lang: settings.autosubs_lang,
        autosubs_gpu_mode: settings.autosubs_gpu_mode || 'auto',
        autosubs_engine: settings.autosubs_engine || 'auto',
        subtitle_translate_provider: settings.subtitle_translate_provider,
        openai_model: settings.openai_model || 'gpt-4o-mini',
        deepseek_model: settings.deepseek_model || 'deepseek-chat',
      };
      if (clearKey === true || clearKey === 'google') payload.clear_google_translate_api_key = true;
      else if (apiKeyDraft.trim()) payload.google_translate_api_key = apiKeyDraft.trim();

      if (clearKey === 'openai') payload.clear_openai_api_key = true;
      else if (openaiKeyDraft.trim()) payload.openai_api_key = openaiKeyDraft.trim();

      if (clearKey === 'deepseek') payload.clear_deepseek_api_key = true;
      else if (deepseekKeyDraft.trim()) payload.deepseek_api_key = deepseekKeyDraft.trim();

      const res = await apiFetch<{ settings: SubtitleStudioSettings }>('/api/admin/subtitles/settings', {
        method: 'PATCH',
        body: JSON.stringify(payload),
      });
      setSettings(res.settings);
      setProvider(res.settings.subtitle_translate_provider);
      setModel(res.settings.autosubs_model);
      setApiKeyDraft('');
      setOpenaiKeyDraft('');
      setDeepseekKeyDraft('');
      notify('Configurações de legendas & tradução salvas!', 'success');
    } catch (err) {
      notify(err instanceof ApiError ? err.message : 'Erro ao salvar configurações.', 'error');
    } finally {
      setSavingSettings(false);
    }
  };

  const handleTestAutoSubs = async () => {
    setTestingAutoSubs(true);
    setAutoSubsTestMsg(null);
    try {
      const res = await apiFetch<{ ok: boolean; exe_path: string; version: string; error: string }>(
        '/api/admin/subtitles/test-autosubs',
        {
          method: 'POST',
          body: JSON.stringify({ exe_path: settings.autosubs_exe_path }),
        },
      );
      if (res.ok) {
        setSettings((prev) => ({
          ...prev,
          autosubs_exe_path: prev.autosubs_exe_path || res.exe_path,
          autosubs_detected_path: res.exe_path,
          autosubs_available: true,
        }));
        setAutoSubsTestMsg({
          ok: true,
          text: `AutoSubs detectado (${res.version}): ${res.exe_path}`,
        });
      } else {
        setAutoSubsTestMsg({
          ok: false,
          text: `${res.error} (Fallback automático via faster-whisper ativo)`,
        });
      }
    } catch (err) {
      setAutoSubsTestMsg({
        ok: false,
        text: err instanceof ApiError ? err.message : 'Falha ao testar AutoSubs.',
      });
    } finally {
      setTestingAutoSubs(false);
    }
  };

  const handleLoadArgosPackages = async (refresh = false) => {
    setLoadingArgosIndex(true);
    try {
      const res = await apiFetch<{
        installed: ArgosPackageInfo[];
        available: ArgosPackageInfo[];
      }>(`/api/admin/subtitles/argos/packages${refresh ? '?refresh=1' : ''}`);
      setArgosInstalled(res.installed || []);
      setArgosAvailable(res.available || []);
      setShowAllArgos(true);
    } catch (err) {
      notify(
        err instanceof ApiError ? err.message : 'Erro ao consultar pacotes do Argos Translate.',
        'error',
      );
    } finally {
      setLoadingArgosIndex(false);
    }
  };

  const handleInstallArgosPair = async (fromCode: string, toCode: string) => {
    const key = `${fromCode}->${toCode}`;
    setInstallingPair(key);
    try {
      const res = await apiFetch<{ installed: ArgosPackageInfo[] }>(
        '/api/admin/subtitles/argos/install',
        {
          method: 'POST',
          body: JSON.stringify({ from_code: fromCode, to_code: toCode }),
        },
      );
      setArgosInstalled(res.installed || []);
      setArgosAvailable((prev) =>
        prev.map((p) =>
          p.from_code === fromCode && p.to_code === toCode ? { ...p, installed: true } : p,
        ),
      );
      notify(`Pacote offline Argos (${fromCode} → ${toCode}) instalado!`, 'success');
    } catch (err) {
      notify(
        err instanceof ApiError ? err.message : 'Falha ao baixar/instalar pacote Argos.',
        'error',
      );
    } finally {
      setInstallingPair(null);
    }
  };

  const enqueue = async (payload: Record<string, unknown>, label: string) => {
    setEnqueuing(true);
    try {
      // Strictly isolate scope: if lesson_id or lesson_ids is specified, never send course_id / formation_id.
      const cleanPayload: Record<string, unknown> = { ...payload };
      if (cleanPayload.lesson_id || (Array.isArray(cleanPayload.lesson_ids) && cleanPayload.lesson_ids.length > 0)) {
        delete cleanPayload.course_id;
        delete cleanPayload.course_ids;
        delete cleanPayload.formation_id;
      }
      if (Array.isArray(cleanPayload.lesson_ids)) {
        cleanPayload.lesson_ids = Array.from(new Set(cleanPayload.lesson_ids));
      }
      const res = await apiFetch<{ enqueued: number; skipped: number; message?: string; scope?: string }>(
        '/api/admin/subtitles/enqueue',
        {
          method: 'POST',
          body: JSON.stringify(cleanPayload),
        },
      );
      if (res.enqueued === 0) {
        notify(res.message || 'Nenhuma aula elegível para enfileirar.', 'info');
      } else {
        notify(
          `${res.enqueued} tarefa(s) enfileirada(s) para ${label}${res.skipped ? ` (${res.skipped} ignorada(s))` : ''}.`,
          'success',
        );
      }
      await loadQueue();
    } catch (err) {
      notify(err instanceof ApiError ? err.message : 'Erro ao enfileirar tarefas.', 'error');
    } finally {
      setEnqueuing(false);
    }
  };

  const handleDeleteTrack = async (lessonId: number, trackPath: string, trackName: string, isExternal?: boolean) => {
    try {
      const res = await apiFetch<{
        ok: boolean;
        hidden_in_db?: boolean;
      }>(`/api/admin/subtitles/lesson/${lessonId}/track`, {
        method: 'DELETE',
        body: JSON.stringify({ track_path: trackPath, track_name: trackName }),
      });
      if (res.hidden_in_db || isExternal) {
        notify(
          `Legenda externa "${trackName}" ocultada no banco (arquivo original fora do Acervo NÃO foi modificado).`,
          'success',
        );
      } else {
        notify(`Legenda "${trackName}" excluída do Acervo.`, 'success');
      }
      if (selectedCourseId) await loadCourseTree(selectedCourseId);
      onCatalogChanged();
    } catch (err) {
      notify(err instanceof ApiError ? err.message : 'Erro ao excluir legenda.', 'error');
    }
  };

  const handleRestoreExternalSubtitles = async (payload: { lesson_id?: number; lesson_ids?: number[]; course_id?: number }, label: string) => {
    try {
      const res = await apiFetch<{
        ok: boolean;
        restored_count: number;
        affected_lessons: number;
      }>('/api/admin/subtitles/restore-external', {
        method: 'POST',
        body: JSON.stringify(payload),
      });
      if (res.restored_count > 0) {
        notify(
          `${res.restored_count} legenda(s) externa(s) recuperada(s) em ${res.affected_lessons} aula(s) (${label}).`,
          'success',
        );
      } else {
        notify('Nenhuma legenda externa oculta para recuperar.', 'info');
      }
      if (selectedCourseId) await loadCourseTree(selectedCourseId);
      onCatalogChanged();
    } catch (err) {
      notify(err instanceof ApiError ? err.message : 'Erro ao recuperar legendas externas.', 'error');
    }
  };

  const handleClearDbTranscript = async (lessonId: number) => {
    try {
      await apiFetch(`/api/admin/subtitles/lesson/${lessonId}/track`, {
        method: 'DELETE',
        body: JSON.stringify({ clear_db_transcript: true }),
      });
      notify('Legenda do banco removida.', 'success');
      if (selectedCourseId) await loadCourseTree(selectedCourseId);
      onCatalogChanged();
    } catch (err) {
      notify(err instanceof ApiError ? err.message : 'Erro ao limpar legenda.', 'error');
    }
  };

  const handleUploadSubtitleFile = async (lessonId: number, file: File) => {
    try {
      const form = new FormData();
      form.append('file', file);
      if (sourceLang && sourceLang !== 'auto') form.set('lang', sourceLang);
      const res = await fetch(`/api/admin/subtitles/lesson/${lessonId}/upload`, {
        method: 'POST',
        headers: { 'X-CSRF-Token': getCsrfToken() },
        body: form,
      });
      const json = (await res.json()) as { error?: string };
      if (!res.ok) throw new Error(json.error || 'Falha ao enviar legenda.');
      notify(`Legenda "${file.name}" adicionada!`, 'success');
      if (selectedCourseId) await loadCourseTree(selectedCourseId);
      onCatalogChanged();
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Erro ao enviar legenda.', 'error');
    }
  };

  const installedArgosSet = useMemo(
    () => new Set(argosInstalled.map((p) => `${p.from_code}->${p.to_code}`)),
    [argosInstalled],
  );

  const courseStats = useMemo(() => {
    const total = courseLessons.length;
    const none = courseLessons.filter((l) => l.status_badge === 'none').length;
    const original = courseLessons.filter((l) => l.status_badge === 'original').length;
    const translated = courseLessons.filter((l) => l.status_badge === 'translated').length;
    const hiddenExternal = courseLessons.reduce((acc, l) => acc + (l.hidden_external_count || 0), 0);
    return { total, none, original, translated, hiddenExternal };
  }, [courseLessons]);

  const presentCourseLangs = useMemo(() => {
    const set = new Set<string>();
    for (const l of courseLessons) {
      for (const lg of l.languages || []) {
        if (lg) set.add(lg.toLowerCase());
      }
      for (const tr of l.tracks || []) {
        if (tr.lang) set.add(tr.lang.toLowerCase());
      }
    }
    return Array.from(set).sort();
  }, [courseLessons]);

  const filteredCourseLessons = useMemo(() => {
    const q = lessonSearch.trim().toLowerCase();
    return courseLessons.filter((l) => {
      if (lessonFilter !== 'all' && l.status_badge !== lessonFilter) return false;
      if (q && !l.title.toLowerCase().includes(q) && !l.topic.toLowerCase().includes(q)) {
        return false;
      }
      return true;
    });
  }, [courseLessons, lessonFilter, lessonSearch]);

  const toggleTargetLangChip = (code: string) => {
    setTargetLang(code);
    setTargetLangs((prev) => {
      if (prev.includes(code)) {
        return prev.length > 1 ? prev.filter((c) => c !== code) : prev;
      }
      return [...prev, code];
    });
  };

  const toggleLessonSelect = (id: number) => {
    setSelectedLessonIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const toggleModuleSelect = (modLessons: SubtitleLessonStatus[]) => {
    setSelectedLessonIds((prev) => {
      const next = new Set(prev);
      const allSelected = modLessons.length > 0 && modLessons.every((l) => next.has(l.id));
      for (const l of modLessons) {
        if (allSelected) next.delete(l.id);
        else next.add(l.id);
      }
      return next;
    });
  };

  const selectByFilter = (mode: 'all' | 'visible' | 'none' | 'with_sub' | 'clear') => {
    if (mode === 'clear') {
      setSelectedLessonIds(new Set());
      return;
    }
    if (mode === 'all') {
      setSelectedLessonIds(new Set(courseLessons.map((l) => l.id)));
      return;
    }
    if (mode === 'visible') {
      setSelectedLessonIds(new Set(filteredCourseLessons.map((l) => l.id)));
      return;
    }
    if (mode === 'none') {
      setSelectedLessonIds(
        new Set(courseLessons.filter((l) => l.status_badge === 'none' && l.video_exists).map((l) => l.id)),
      );
      return;
    }
    setSelectedLessonIds(
      new Set(courseLessons.filter((l) => l.has_timed_transcript).map((l) => l.id)),
    );
  };

  const activeTargetLangs = targetLangs.length > 0 ? targetLangs : [targetLang];
  const activeTargetLabel = activeTargetLangs.map((c) => c.toUpperCase()).join(', ');
  const selectedIdsArray = Array.from(selectedLessonIds);

  const queueTotalBatch = queue
    ? queue.total_pending + queue.done_count + queue.error_count
    : 0;
  const activeJobPct = queue?.active_job
    ? Math.max(0, Math.min(100, Math.round(Number(queue.active_job.progress || 0))))
    : 0;
  const queuePct =
    queue && typeof queue.overall_progress === 'number'
      ? Math.max(0, Math.min(100, Math.round(queue.overall_progress)))
      : queueTotalBatch > 0
        ? Math.min(
            100,
            Math.round(
              ((queue!.done_count + queue!.error_count + activeJobPct / 100) / queueTotalBatch) *
                100,
            ),
          )
        : 0;
  const formatElapsed = (secs: number) => {
    const s = Math.max(0, Math.floor(secs));
    const m = Math.floor(s / 60);
    const rem = s % 60;
    const h = Math.floor(m / 60);
    if (h > 0) return `${String(h).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}:${String(rem).padStart(2, '0')}`;
    return `${String(m).padStart(2, '0')}:${String(rem).padStart(2, '0')}`;
  };

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="rounded-2xl border border-[var(--line)] bg-[var(--surface)] p-5">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div>
            <h2 className="flex items-center gap-2 text-lg font-bold text-[var(--ink)]">
              <Subtitles className="h-5 w-5 text-[var(--accent)]" />
              Estúdio de Legendas &amp; Tradução (AutoSubs + Argos + Google)
            </h2>
            <p className="mt-1 text-xs leading-relaxed text-[var(--muted)]">
              Gere arquivos <code>.srt</code> localmente via <strong>AutoSubs CLI</strong> (com
              motor integrado <code>faster-whisper</code>) e traduza em lote preservando 100% os
              timestamps via <strong>Google (LonaRPG batch)</strong> ou{' '}
              <strong>Argos Offline (MiniSBD + PyTorch 2.6+)</strong>. Reconhece{' '}
              <code>.srt</code>, <code>.vtt</code>, <code>.txt</code> e <code>.idx</code> (VobSub).
              Para pastas externas fora do Acervo, todas as alterações ficam salvas dentro do{' '}
              <code>Acervo/_Externos</code> sem modificar a pasta original.
            </p>
          </div>
          <div className="flex flex-wrap gap-2">
            <a
              href={releasesUrl}
              target="_blank"
              rel="noreferrer"
              className="inline-flex items-center gap-1.5 rounded-xl border border-[var(--line)] bg-[var(--bg)] px-3 py-1.5 text-xs font-semibold text-[var(--ink)] hover:border-[var(--accent)]"
            >
              Baixar AutoSubs <ExternalLink className="h-3 w-3" />
            </a>
            <a
              href={argosRepoUrl}
              target="_blank"
              rel="noreferrer"
              className="inline-flex items-center gap-1.5 rounded-xl border border-[var(--line)] bg-[var(--bg)] px-3 py-1.5 text-xs font-semibold text-[var(--ink)] hover:border-[var(--accent)]"
            >
              Argos Translate <ExternalLink className="h-3 w-3" />
            </a>
          </div>
        </div>
      </div>

      {/* Real-time Queue Monitor */}
      {queue && (queue.total_pending > 0 || queue.jobs.length > 0) && (
        <div className="sticky top-16 z-20 space-y-3 rounded-2xl border border-[var(--accent)]/40 bg-[var(--surface)] p-4 shadow-lg">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex min-w-0 flex-1 items-center gap-2.5">
              {queue.active_job && !queue.paused ? (
                <Loader2 className="h-4 w-4 shrink-0 animate-spin text-[var(--accent)]" />
              ) : (
                <Sparkles className="h-4 w-4 shrink-0 text-[var(--accent)]" />
              )}
              <div className="min-w-0 text-xs">
                <div className="flex flex-wrap items-center gap-2">
                  <p className="truncate font-bold text-[var(--ink)]">
                    {queue.active_job
                      ? `Processando: ${queue.active_job.lesson_title} (${
                          queue.active_job.kind === 'generate'
                            ? 'Gerar SRT'
                            : `Traduzir ${(queue.active_job.source_lang || 'auto').toUpperCase()} → ${queue.active_job.target_lang.toUpperCase()}`
                        })`
                      : queue.paused
                        ? 'Fila pausada'
                        : 'Fila de Legendas & Tradução'}
                  </p>
                  {queue.active_job && (
                    <span className="inline-flex shrink-0 items-center gap-1 rounded-full bg-[var(--accent-soft)] px-2 py-0.5 text-[10px] font-bold text-[var(--accent)] tabular-nums">
                      {activeJobPct}% • {formatElapsed(elapsedTick)}
                    </span>
                  )}
                  {queue.gpu?.has_gpu && queue.active_job?.kind === 'generate' && (
                    <span
                      title="No Gerenciador de Tarefas do Windows, o uso Vulkan da GPU AMD aparece em 'Compute 0' (não em '3D')."
                      className="inline-flex shrink-0 items-center gap-1 rounded-full border border-emerald-500/30 bg-emerald-500/10 px-2 py-0.5 text-[10px] font-semibold text-emerald-600 dark:text-emerald-300"
                    >
                      GPU: {queue.gpu.gpu_name} ({queue.gpu.backend.toUpperCase()})
                    </span>
                  )}
                </div>
                <p className="text-[11px] text-[var(--muted)]">
                  {queue.active_job?.detail && (
                    <>
                      <strong className="text-[var(--ink)]">{queue.active_job.detail}</strong>
                      {' • '}
                    </>
                  )}
                  Restantes: <strong>{queue.total_pending}</strong> • Concluídas:{' '}
                  <strong className="text-emerald-600 dark:text-emerald-400">{queue.done_count}</strong>{' '}
                  • Erros: <strong className="text-[var(--danger)]">{queue.error_count}</strong>
                  {queue.eta_seconds > 0 && ` • Estimativa: ~${queue.eta_seconds}s`}
                </p>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              {queue.total_pending > 0 && (
                <>
                  <button
                    type="button"
                    onClick={() =>
                      void apiFetch(
                        `/api/admin/subtitles/queue/${queue.paused ? 'resume' : 'pause'}`,
                        { method: 'POST', body: JSON.stringify({}) },
                      ).then(() => loadQueue())
                    }
                    className="inline-flex items-center gap-1 rounded-xl border border-[var(--line)] bg-[var(--bg)] px-3 py-1.5 text-xs font-semibold text-[var(--ink)] hover:border-[var(--accent)]"
                  >
                    {queue.paused ? (
                      <>
                        <Play className="h-3.5 w-3.5 text-emerald-500" /> Retomar
                      </>
                    ) : (
                      <>
                        <Pause className="h-3.5 w-3.5 text-amber-500" /> Pausar
                      </>
                    )}
                  </button>
                  <button
                    type="button"
                    onClick={() =>
                      void apiFetch('/api/admin/subtitles/queue/cancel', {
                        method: 'POST',
                        body: JSON.stringify({}),
                      }).then(() => loadQueue())
                    }
                    className="inline-flex items-center gap-1 rounded-xl border border-red-500/30 bg-red-500/5 px-3 py-1.5 text-xs font-semibold text-[var(--danger)] hover:bg-red-500/15"
                  >
                    <Square className="h-3.5 w-3.5" /> Cancelar Fila
                  </button>
                </>
              )}
              {(queue.done_count > 0 || queue.error_count > 0 || queue.cancelled_count > 0) && (
                <button
                  type="button"
                  onClick={() =>
                    void apiFetch('/api/admin/subtitles/queue/clear', {
                      method: 'POST',
                      body: JSON.stringify({}),
                    }).then(() => loadQueue())
                  }
                  className="inline-flex items-center gap-1 rounded-xl border border-[var(--line)] px-2.5 py-1.5 text-xs text-[var(--muted)] hover:text-[var(--ink)]"
                >
                  <Trash2 className="h-3.5 w-3.5" /> Limpar histórico
                </button>
              )}
            </div>
          </div>

          {queue.total_pending > 0 && (
            <div className="space-y-1.5">
              {queue.active_job && (
                <div className="space-y-1">
                  <div className="flex items-center justify-between text-[10px] font-semibold text-[var(--muted)]">
                    <span>Aula atual: {queue.active_job.detail || 'Processando...'}</span>
                    <span className="tabular-nums text-[var(--accent)]">{activeJobPct}%</span>
                  </div>
                  <div className="h-2.5 w-full overflow-hidden rounded-full bg-[var(--surface-muted)]">
                    <div
                      className={`h-full rounded-full bg-[var(--accent)] transition-all duration-500 ${
                        !queue.paused ? 'animate-pulse' : ''
                      }`}
                      style={{ width: `${Math.max(4, activeJobPct)}%` }}
                    />
                  </div>
                </div>
              )}
              {queueTotalBatch > 1 && (
                <div className="space-y-1">
                  <div className="flex items-center justify-between text-[10px] text-[var(--muted)]">
                    <span>Progresso geral da fila</span>
                    <span className="tabular-nums">
                      {queue.done_count + queue.error_count}/{queueTotalBatch} concluídas ({queuePct}%)
                    </span>
                  </div>
                  <div className="h-1.5 w-full overflow-hidden rounded-full bg-[var(--surface-muted)]">
                    <div
                      className="h-full rounded-full bg-emerald-500/80 transition-all duration-500"
                      style={{ width: `${Math.max(queue.active_job ? 2 : 0, queuePct)}%` }}
                    />
                  </div>
                </div>
              )}
            </div>
          )}

          {queue.jobs.length > 0 && (
            <details open={queue.error_count > 0} className="text-xs">
              <summary className="cursor-pointer font-semibold text-[var(--muted)] hover:text-[var(--ink)]">
                Logs da fila ({queue.jobs.length} recentes)
              </summary>
              <div className="mt-2 max-h-44 space-y-1 overflow-y-auto pr-1">
                {queue.jobs.slice(0, 20).map((job) => (
                  <div
                    key={job.id}
                    className="flex flex-wrap items-center justify-between gap-2 rounded-lg bg-[var(--bg)] px-3 py-1.5 text-[11px]"
                  >
                    <span className="min-w-0 truncate font-medium text-[var(--ink)]">
                      [
                      {job.kind === 'generate'
                        ? 'Gerar'
                        : `Traduzir ${(job.source_lang || 'auto').toUpperCase()} → ${job.target_lang.toUpperCase()}`}
                      ] {job.lesson_title}
                    </span>
                    <div className="flex items-center gap-2">
                      {job.status === 'running' && (
                        <div className="flex items-center gap-1.5">
                          <div className="h-1.5 w-16 overflow-hidden rounded-full bg-[var(--surface-muted)]">
                            <div
                              className="h-full rounded-full bg-[var(--accent)] transition-all duration-500"
                              style={{ width: `${Math.max(4, Math.round(job.progress || 0))}%` }}
                            />
                          </div>
                          <span className="text-[10px] font-bold text-[var(--accent)] tabular-nums">
                            {Math.round(job.progress || 0)}%
                          </span>
                        </div>
                      )}
                      <span
                        className={
                          job.status === 'done'
                            ? 'text-emerald-600 dark:text-emerald-400'
                            : job.status === 'error'
                              ? 'text-[var(--danger)]'
                              : 'text-[var(--accent)]'
                        }
                      >
                        {job.status} {job.detail ? `— ${job.detail}` : ''}
                      </span>
                      {job.status === 'done' && (
                        <Link
                          to={`/aula/${job.lesson_id}`}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="inline-flex shrink-0 items-center gap-0.5 font-semibold text-[var(--accent)] hover:underline"
                          title="Abrir aula para conferir a legenda"
                        >
                          Ver <ExternalLink className="h-2.5 w-2.5" />
                        </Link>
                      )}
                    </div>
                  </div>
                ))}
              </div>
            </details>
          )}
        </div>
      )}

      {/* 1. Engine Settings */}
      <div className="grid gap-5 lg:grid-cols-2">
        {/* AutoSubs Settings */}
        <div className="space-y-4 rounded-2xl border border-[var(--line)] bg-[var(--surface)] p-5">
          <div className="flex items-center justify-between gap-2">
            <h3 className="flex items-center gap-2 text-sm font-bold text-[var(--ink)]">
              <Wand2 className="h-4 w-4 text-[var(--accent)]" />
              Motor AutoSubs CLI (Geração Local)
            </h3>
            <span
              className={`rounded-full px-2.5 py-0.5 text-[10px] font-bold ${
                settings.autosubs_available
                  ? 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300'
                  : 'bg-amber-500/15 text-amber-700 dark:text-amber-300'
              }`}
            >
              {settings.autosubs_available ? 'AutoSubs Detectado' : 'Fallback: faster-whisper'}
            </span>
          </div>

          <label className="block space-y-1">
            <span className="text-[11px] font-semibold uppercase text-[var(--muted)]">
              Caminho do AutoSubs.exe no Windows
            </span>
            <div className="flex gap-2">
              <input
                type="text"
                value={settings.autosubs_exe_path}
                onChange={(e) =>
                  setSettings((s) => ({ ...s, autosubs_exe_path: e.target.value }))
                }
                placeholder={
                  settings.autosubs_detected_path ||
                  'Ex: C:\\Users\\...\\AppData\\Local\\AutoSubs\\AutoSubs.exe'
                }
                className="min-w-0 flex-1 rounded-xl border border-[var(--line)] bg-[var(--bg)] px-3 py-2 text-xs text-[var(--ink)]"
              />
              <button
                type="button"
                disabled={testingAutoSubs}
                onClick={() => void handleTestAutoSubs()}
                className="rounded-xl border border-[var(--line)] bg-[var(--bg)] px-3 py-2 text-xs font-semibold text-[var(--ink)] hover:border-[var(--accent)] disabled:opacity-50"
              >
                {testingAutoSubs ? 'Testando...' : 'Testar / Detectar'}
              </button>
            </div>
          </label>

          {autoSubsTestMsg && (
            <p
              className={`flex items-center gap-1.5 rounded-xl px-3 py-2 text-xs ${
                autoSubsTestMsg.ok
                  ? 'bg-emerald-500/10 text-emerald-700 dark:text-emerald-300'
                  : 'bg-amber-500/10 text-amber-700 dark:text-amber-300'
              }`}
            >
              {autoSubsTestMsg.ok ? (
                <CheckCircle2 className="h-4 w-4 shrink-0" />
              ) : (
                <AlertCircle className="h-4 w-4 shrink-0" />
              )}
              <span className="break-all">{autoSubsTestMsg.text}</span>
            </p>
          )}

          <div className="grid gap-3 sm:grid-cols-2">
            <label className="block space-y-1">
              <span className="text-[11px] font-semibold uppercase text-[var(--muted)]">
                Modelo Padrão
              </span>
              <select
                value={settings.autosubs_model}
                onChange={(e) =>
                  setSettings((s) => ({ ...s, autosubs_model: e.target.value }))
                }
                className="w-full rounded-xl border border-[var(--line)] bg-[var(--bg)] px-3 py-2 text-xs text-[var(--ink)]"
              >
                {models.map((m) => (
                  <option key={m.id} value={m.id}>
                    {m.label}
                  </option>
                ))}
              </select>
            </label>

            <label className="block space-y-1">
              <span className="text-[11px] font-semibold uppercase text-[var(--muted)]">
                Idioma de Áudio Padrão
              </span>
              <select
                value={settings.autosubs_lang}
                onChange={(e) =>
                  setSettings((s) => ({ ...s, autosubs_lang: e.target.value }))
                }
                className="w-full rounded-xl border border-[var(--line)] bg-[var(--bg)] px-3 py-2 text-xs text-[var(--ink)]"
              >
                <option value="auto">Detectar automaticamente</option>
                {languages.map((lg) => (
                  <option key={lg.code} value={lg.code}>
                    {lg.label}
                  </option>
                ))}
              </select>
            </label>

            <label className="block space-y-1">
              <span className="text-[11px] font-semibold uppercase text-[var(--muted)]">
                Motor de Transcrição
              </span>
              <select
                value={settings.autosubs_engine || 'auto'}
                onChange={(e) =>
                  setSettings((s) => ({
                    ...s,
                    autosubs_engine: e.target.value as SubtitleStudioSettings['autosubs_engine'],
                  }))
                }
                className="w-full rounded-xl border border-[var(--line)] bg-[var(--bg)] px-3 py-2 text-xs text-[var(--ink)]"
              >
                <option value="auto">Automático (whisper.cpp GPU · % em tempo real)</option>
                <option value="whisper_cpp">whisper.cpp GPU (Vulkan/CUDA · % real)</option>
                <option value="autosubs">AutoSubs CLI (etapas em tempo real)</option>
                <option value="faster_whisper">faster-whisper (Python)</option>
              </select>
            </label>

            <label className="block space-y-1">
              <span className="text-[11px] font-semibold uppercase text-[var(--muted)]">
                Aceleração de Hardware
              </span>
              <select
                value={settings.autosubs_gpu_mode || 'auto'}
                onChange={(e) =>
                  setSettings((s) => ({
                    ...s,
                    autosubs_gpu_mode: e.target.value as SubtitleStudioSettings['autosubs_gpu_mode'],
                  }))
                }
                className="w-full rounded-xl border border-[var(--line)] bg-[var(--bg)] px-3 py-2 text-xs text-[var(--ink)]"
              >
                <option value="auto">Auto (AMD Vulkan / NVIDIA CUDA)</option>
                <option value="gpu">Forçar GPU</option>
                <option value="cpu">Apenas CPU</option>
              </select>
            </label>
          </div>
        </div>

        {/* Translation Provider & Argos Packages */}
        <div className="space-y-4 rounded-2xl border border-[var(--line)] bg-[var(--surface)] p-5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h3 className="flex items-center gap-2 text-sm font-bold text-[var(--ink)]">
              <Languages className="h-4 w-4 text-[var(--accent)]" />
              Motor de Tradução &amp; Pacotes Offline (Argos)
            </h3>
            <div className="flex items-center gap-2">
              <button
                type="button"
                disabled={testingTranslator}
                onClick={() => void handleTestTranslator()}
                className="inline-flex items-center gap-1.5 rounded-xl border border-[var(--line)] bg-[var(--bg)] px-3 py-1.5 text-xs font-semibold text-[var(--ink)] hover:border-[var(--accent)] disabled:opacity-50"
              >
                {testingTranslator ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                ) : (
                  <Sparkles className="h-3.5 w-3.5 text-[var(--accent)]" />
                )}
                {testingTranslator ? 'Testando...' : 'Testar Tradutor'}
              </button>
              <button
                type="button"
                disabled={savingSettings}
                onClick={() => void handleSaveSettings(false)}
                className="inline-flex items-center gap-1.5 rounded-xl bg-[var(--accent)] px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-[var(--accent-hover)] disabled:opacity-50"
              >
                <Save className="h-3.5 w-3.5" />
                {savingSettings ? 'Salvando...' : 'Salvar Config'}
              </button>
            </div>
          </div>

          {translatorTestMsg && (
            <p
              className={`flex items-center gap-1.5 rounded-xl px-3 py-2 text-xs ${
                translatorTestMsg.ok
                  ? 'bg-emerald-500/10 text-emerald-700 dark:text-emerald-300'
                  : 'bg-red-500/10 text-[var(--danger)]'
              }`}
            >
              {translatorTestMsg.ok ? (
                <CheckCircle2 className="h-4 w-4 shrink-0" />
              ) : (
                <AlertCircle className="h-4 w-4 shrink-0" />
              )}
              <span className="break-words">{translatorTestMsg.text}</span>
            </p>
          )}

          <div className="grid gap-2 sm:grid-cols-3 lg:grid-cols-5">
            {[
              {
                id: 'google_free' as const,
                title: 'Google Tradutor',
                sub: 'Lote LonaRPG (sem chave)',
              },
              {
                id: 'argos_offline' as const,
                title: 'Argos Translate',
                sub: '100% Offline (MiniSBD)',
              },
              {
                id: 'openai_gpt' as const,
                title: 'OpenAI GPT',
                sub: 'Qualquer par X → Y',
              },
              {
                id: 'deepseek' as const,
                title: 'DeepSeek',
                sub: 'Rápido, barato e preciso',
              },
              {
                id: 'google_official' as const,
                title: 'Google Cloud API',
                sub: 'Oficial v2 via API Key',
              },
            ].map((opt) => (
              <button
                key={opt.id}
                type="button"
                onClick={() =>
                  setSettings((s) => ({ ...s, subtitle_translate_provider: opt.id }))
                }
                className={`rounded-xl border p-2.5 text-left transition ${
                  settings.subtitle_translate_provider === opt.id
                    ? 'border-[var(--accent)] bg-[var(--accent-soft)]'
                    : 'border-[var(--line)] bg-[var(--bg)] hover:border-[var(--accent)]/60'
                }`}
              >
                <p className="text-xs font-bold text-[var(--ink)]">{opt.title}</p>
                <p className="text-[10px] text-[var(--muted)]">{opt.sub}</p>
              </button>
            ))}
          </div>

          <div className="grid gap-3 md:grid-cols-2">
            <label className="block space-y-1">
              <span className="text-[11px] font-semibold uppercase text-[var(--muted)]">
                OPENAI_API_KEY (GPT){' '}
                {settings.openai_api_key_set && `(${settings.openai_api_key_hint})`}
              </span>
              <div className="flex gap-2">
                <input
                  type="password"
                  value={openaiKeyDraft}
                  onChange={(e) => setOpenaiKeyDraft(e.target.value)}
                  placeholder={
                    settings.openai_api_key_set
                      ? 'Chave salva — digite apenas para trocar'
                      : 'sk-... (para OpenAI GPT)'
                  }
                  className="min-w-0 flex-1 rounded-xl border border-[var(--line)] bg-[var(--bg)] px-3 py-2 text-xs text-[var(--ink)]"
                />
                {settings.openai_api_key_set && (
                  <button
                    type="button"
                    onClick={() => void handleSaveSettings('openai')}
                    className="rounded-xl border border-red-500/30 px-2.5 text-xs font-semibold text-[var(--danger)]"
                  >
                    Limpar
                  </button>
                )}
              </div>
            </label>

            <label className="block space-y-1">
              <span className="text-[11px] font-semibold uppercase text-[var(--muted)]">
                Modelo OpenAI GPT
              </span>
              <select
                value={settings.openai_model || 'gpt-4o-mini'}
                onChange={(e) => setSettings((s) => ({ ...s, openai_model: e.target.value }))}
                className="w-full rounded-xl border border-[var(--line)] bg-[var(--bg)] px-3 py-2 text-xs text-[var(--ink)]"
              >
                {openaiModels.map((m) => (
                  <option key={m.id} value={m.id}>
                    {m.label}
                  </option>
                ))}
              </select>
            </label>

            <label className="block space-y-1">
              <span className="text-[11px] font-semibold uppercase text-[var(--muted)]">
                DEEPSEEK_API_KEY{' '}
                {settings.deepseek_api_key_set && `(${settings.deepseek_api_key_hint})`}
              </span>
              <div className="flex gap-2">
                <input
                  type="password"
                  value={deepseekKeyDraft}
                  onChange={(e) => setDeepseekKeyDraft(e.target.value)}
                  placeholder={
                    settings.deepseek_api_key_set
                      ? 'Chave salva — digite apenas para trocar'
                      : 'sk-... (para DeepSeek)'
                  }
                  className="min-w-0 flex-1 rounded-xl border border-[var(--line)] bg-[var(--bg)] px-3 py-2 text-xs text-[var(--ink)]"
                />
                {settings.deepseek_api_key_set && (
                  <button
                    type="button"
                    onClick={() => void handleSaveSettings('deepseek')}
                    className="rounded-xl border border-red-500/30 px-2.5 text-xs font-semibold text-[var(--danger)]"
                  >
                    Limpar
                  </button>
                )}
              </div>
            </label>

            <label className="block space-y-1">
              <span className="text-[11px] font-semibold uppercase text-[var(--muted)]">
                Modelo DeepSeek
              </span>
              <select
                value={settings.deepseek_model || 'deepseek-chat'}
                onChange={(e) => setSettings((s) => ({ ...s, deepseek_model: e.target.value }))}
                className="w-full rounded-xl border border-[var(--line)] bg-[var(--bg)] px-3 py-2 text-xs text-[var(--ink)]"
              >
                {deepseekModels.map((m) => (
                  <option key={m.id} value={m.id}>
                    {m.label}
                  </option>
                ))}
              </select>
            </label>
          </div>

          <label className="block space-y-1">
            <span className="text-[11px] font-semibold uppercase text-[var(--muted)]">
              GOOGLE_TRANSLATE_API_KEY{' '}
              {settings.google_translate_api_key_set &&
                `(${settings.google_translate_api_key_hint})`}
            </span>
            <div className="flex gap-2">
              <input
                type="password"
                value={apiKeyDraft}
                onChange={(e) => setApiKeyDraft(e.target.value)}
                placeholder={
                  settings.google_translate_api_key_set
                    ? 'Chave salva — digite apenas para trocar'
                    : 'Opcional — necessária apenas para Google Cloud API Oficial'
                }
                className="min-w-0 flex-1 rounded-xl border border-[var(--line)] bg-[var(--bg)] px-3 py-2 text-xs text-[var(--ink)]"
              />
              {settings.google_translate_api_key_set && (
                <button
                  type="button"
                  onClick={() => void handleSaveSettings('google')}
                  className="rounded-xl border border-red-500/30 px-2.5 text-xs font-semibold text-[var(--danger)]"
                >
                  Limpar
                </button>
              )}
            </div>
          </label>

          {/* Argos Package Manager */}
          <div className="space-y-2 rounded-xl border border-[var(--line)] bg-[var(--bg)]/60 p-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="text-xs font-bold text-[var(--ink)]">
                Pacotes Offline Argos Instalados ({argosInstalled.length})
              </span>
              <button
                type="button"
                disabled={loadingArgosIndex}
                onClick={() => void handleLoadArgosPackages(true)}
                className="inline-flex items-center gap-1 rounded-lg border border-[var(--line)] bg-[var(--surface)] px-2.5 py-1 text-[11px] font-semibold text-[var(--ink)] hover:border-[var(--accent)]"
              >
                <RefreshCw className={`h-3 w-3 ${loadingArgosIndex ? 'animate-spin' : ''}`} />
                {loadingArgosIndex ? 'Buscando índice...' : 'Listar todos disponíveis'}
              </button>
            </div>

            {argosInstalled.length > 0 && (
              <div className="flex flex-wrap gap-1.5">
                {argosInstalled.map((p) => (
                  <span
                    key={`${p.from_code}-${p.to_code}`}
                    className="rounded-lg bg-emerald-500/15 px-2 py-0.5 text-[10px] font-bold text-emerald-700 dark:text-emerald-300"
                  >
                    ✓ {p.from_code} → {p.to_code}
                  </span>
                ))}
              </div>
            )}

            <div className="flex flex-wrap gap-1.5 pt-1">
              {POPULAR_ARGOS_PAIRS.map((pair) => {
                const k = `${pair.from}->${pair.to}`;
                const isInstalled = installedArgosSet.has(k);
                const isInstalling = installingPair === k;
                return (
                  <button
                    key={k}
                    type="button"
                    disabled={isInstalled || isInstalling}
                    onClick={() => void handleInstallArgosPair(pair.from, pair.to)}
                    className={`inline-flex items-center gap-1 rounded-lg border px-2 py-1 text-[10px] font-semibold transition ${
                      isInstalled
                        ? 'border-emerald-500/30 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300'
                        : 'border-[var(--line)] bg-[var(--surface)] text-[var(--ink)] hover:border-[var(--accent)]'
                    }`}
                  >
                    {isInstalling ? (
                      <Loader2 className="h-3 w-3 animate-spin" />
                    ) : (
                      <Download className="h-3 w-3" />
                    )}
                    {isInstalling ? 'Baixando...' : pair.label}
                  </button>
                );
              })}
            </div>

            {showAllArgos && argosAvailable.length > 0 && (
              <div className="max-h-36 space-y-1 overflow-y-auto border-t border-[var(--line)] pt-2">
                {argosAvailable.map((pkg) => {
                  const k = `${pkg.from_code}->${pkg.to_code}`;
                  return (
                    <div
                      key={k}
                      className="flex items-center justify-between gap-2 rounded bg-[var(--surface)] px-2.5 py-1 text-[11px]"
                    >
                      <span>
                        {pkg.from_name} ({pkg.from_code}) → {pkg.to_name} ({pkg.to_code})
                      </span>
                      {pkg.installed ? (
                        <span className="font-bold text-emerald-600 dark:text-emerald-400">
                          Instalado
                        </span>
                      ) : (
                        <button
                          type="button"
                          disabled={installingPair === k}
                          onClick={() =>
                            void handleInstallArgosPair(pkg.from_code, pkg.to_code)
                          }
                          className="rounded bg-[var(--accent-soft)] px-2 py-0.5 font-semibold text-[var(--accent)]"
                        >
                          {installingPair === k ? 'Baixando...' : 'Instalar'}
                        </button>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </div>
      </div>

      {/* 2. Course / Formation Manager + Batch Actions */}
      <div className="space-y-4 rounded-2xl border border-[var(--line)] bg-[var(--surface)] p-5">
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-5">
          <label className="block space-y-1">
            <span className="text-[11px] font-semibold uppercase text-[var(--muted)]">
              Formação
            </span>
            <select
              value={selectedFormationId}
              onChange={(e) => setSelectedFormationId(Number(e.target.value))}
              className="w-full rounded-xl border border-[var(--line)] bg-[var(--bg)] px-3 py-2 text-xs text-[var(--ink)]"
            >
              <option value={0}>Todas as formações</option>
              {activeFormations.map((f) => (
                <option key={f.id} value={f.id}>
                  {f.title}
                </option>
              ))}
            </select>
          </label>

          <label className="block space-y-1 lg:col-span-2">
            <span className="text-[11px] font-semibold uppercase text-[var(--muted)]">
              Curso selecionado ({visibleCourses.length})
            </span>
            <div className="flex gap-2">
              <select
                value={selectedCourseId}
                onChange={(e) => setSelectedCourseId(Number(e.target.value))}
                className="min-w-0 flex-1 rounded-xl border border-[var(--line)] bg-[var(--bg)] px-3 py-2 text-xs text-[var(--ink)]"
              >
                {visibleCourses.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.title} ({c.lesson_count} aulas)
                  </option>
                ))}
              </select>
              {selectedCourseId > 0 && (
                <Link
                  to={`/curso/${selectedCourseId}`}
                  target="_blank"
                  rel="noopener noreferrer"
                  title="Abrir curso em nova aba para conferir as legendas"
                  className="inline-flex shrink-0 items-center gap-1.5 rounded-xl border border-[var(--accent)]/40 bg-[var(--accent-soft)] px-3 py-2 text-xs font-semibold text-[var(--accent)] transition hover:bg-[var(--accent)] hover:text-white"
                >
                  <ExternalLink className="h-3.5 w-3.5" />
                  Abrir Curso
                </Link>
              )}
            </div>
          </label>

          <label className="block space-y-1">
            <span className="text-[11px] font-semibold uppercase text-[var(--muted)]">
              Origem → Destino (Tradução)
            </span>
            <div className="flex gap-1.5">
              <select
                value={sourceLang}
                onChange={(e) => setSourceLang(e.target.value)}
                className="w-1/2 rounded-xl border border-[var(--line)] bg-[var(--bg)] px-2 py-2 text-xs text-[var(--ink)]"
              >
                <option value="auto">Auto</option>
                {languages.map((lg) => (
                  <option key={lg.code} value={lg.code}>
                    {lg.code.toUpperCase()}
                  </option>
                ))}
              </select>
              <select
                value={targetLang}
                onChange={(e) => {
                  const val = e.target.value;
                  setTargetLang(val);
                  setTargetLangs([val]);
                }}
                className="w-1/2 rounded-xl border border-[var(--line)] bg-[var(--bg)] px-2 py-2 text-xs text-[var(--ink)]"
              >
                {languages.map((lg) => (
                  <option key={lg.code} value={lg.code}>
                    {lg.code.toUpperCase()}
                  </option>
                ))}
              </select>
            </div>
          </label>

          <label className="block space-y-1">
            <span className="text-[11px] font-semibold uppercase text-[var(--muted)]">
              Motor p/ esta ação
            </span>
            <select
              value={provider}
              onChange={(e) => setProvider(e.target.value as SubtitleTranslateProvider)}
              className="w-full rounded-xl border border-[var(--line)] bg-[var(--bg)] px-3 py-2 text-xs text-[var(--ink)]"
            >
              <option value="argos_offline">Argos (Offline)</option>
              <option value="google_free">Google (Gratuito)</option>
              <option value="openai_gpt">OpenAI GPT</option>
              <option value="deepseek">DeepSeek</option>
              <option value="google_official">Google Cloud API</option>
            </select>
          </label>
        </div>

        {/* Multi-Language Target Chips (BULK translation to 1 or several languages at once) */}
        {languages.length > 0 && (
          <div className="flex flex-wrap items-center gap-2 rounded-xl border border-[var(--line)] bg-[var(--bg)]/50 px-3.5 py-2.5">
            <span className="text-[11px] font-bold tracking-wider text-[var(--muted)] uppercase">
              Idiomas destino (BULK):
            </span>
            <div className="flex flex-wrap gap-1.5">
              {languages.map((lg) => {
                const active = activeTargetLangs.includes(lg.code);
                return (
                  <button
                    key={lg.code}
                    type="button"
                    onClick={() => toggleTargetLangChip(lg.code)}
                    title={lg.label}
                    className={`rounded-lg border px-2.5 py-1 text-[11px] font-bold uppercase transition ${
                      active
                        ? 'border-[var(--accent)] bg-[var(--accent)] text-white shadow-xs'
                        : 'border-[var(--line)] bg-[var(--surface)] text-[var(--muted)] hover:border-[var(--accent)]/60 hover:text-[var(--ink)]'
                    }`}
                  >
                    {lg.code.toUpperCase()}
                  </button>
                );
              })}
            </div>
            <span className="ml-auto text-[10px] text-[var(--muted)]">
              Clique em 1 ou mais idiomas para traduzir em massa
            </span>
          </div>
        )}

        {/* Batch Buttons */}
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-[var(--line)] bg-[var(--bg)]/60 p-3.5">
          <div className="flex flex-wrap items-center gap-3 text-xs">
            <button
              type="button"
              onClick={() => setLessonFilter('all')}
              className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 font-semibold transition ${
                lessonFilter === 'all'
                  ? 'border-[var(--accent)] bg-[var(--accent-soft)] text-[var(--accent)]'
                  : 'border-transparent text-[var(--ink)] hover:bg-[var(--surface-muted)]'
              }`}
            >
              Todas ({courseStats.total})
            </button>
            <button
              type="button"
              onClick={() => setLessonFilter('none')}
              className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 font-semibold transition ${
                lessonFilter === 'none'
                  ? 'border-red-500/50 bg-red-500/15 text-red-400'
                  : 'border-transparent text-[var(--ink)] hover:bg-[var(--surface-muted)]'
              }`}
            >
              <span className="h-2.5 w-2.5 rounded-full bg-red-500" /> {courseStats.none} sem legenda
            </button>
            <button
              type="button"
              onClick={() => setLessonFilter('original')}
              className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 font-semibold transition ${
                lessonFilter === 'original'
                  ? 'border-amber-500/50 bg-amber-500/15 text-amber-400'
                  : 'border-transparent text-[var(--ink)] hover:bg-[var(--surface-muted)]'
              }`}
            >
              <span className="h-2.5 w-2.5 rounded-full bg-amber-400" /> {courseStats.original}{' '}
              original
            </button>
            <button
              type="button"
              onClick={() => setLessonFilter('translated')}
              className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 font-semibold transition ${
                lessonFilter === 'translated'
                  ? 'border-emerald-500/50 bg-emerald-500/15 text-emerald-400'
                  : 'border-transparent text-[var(--ink)] hover:bg-[var(--surface-muted)]'
              }`}
            >
              <span className="h-2.5 w-2.5 rounded-full bg-emerald-500" />{' '}
              {courseStats.translated} traduzida(s)
            </button>
            <label className="ml-1 inline-flex cursor-pointer items-center gap-1.5 text-[11px] text-[var(--muted)]">
              <input
                type="checkbox"
                checked={skipExisting}
                onChange={(e) => setSkipExisting(e.target.checked)}
                className="h-3.5 w-3.5 accent-[var(--accent)]"
              />
              Pular já existentes
            </label>
          </div>

          <div className="flex flex-wrap gap-2">
            {selectedIdsArray.length > 0 ? (
              <>
                <button
                  type="button"
                  disabled={enqueuing}
                  onClick={() =>
                    void enqueue(
                      {
                        kind: 'generate',
                        lesson_ids: selectedIdsArray,
                        model,
                        source_lang: settings.autosubs_lang || 'auto',
                        skip_existing: skipExisting,
                      },
                      `${selectedIdsArray.length} ${selectedIdsArray.length === 1 ? 'aula selecionada' : 'aulas selecionadas'}`,
                    )
                  }
                  className="inline-flex items-center gap-1.5 rounded-xl border border-[var(--accent)]/40 bg-[var(--accent-soft)] px-3.5 py-2 text-xs font-semibold text-[var(--accent)] hover:bg-[var(--accent)] hover:text-white disabled:opacity-50"
                >
                  <Wand2 className="h-3.5 w-3.5" />
                  Gerar Selecionadas ({selectedIdsArray.length})
                </button>
                <button
                  type="button"
                  disabled={enqueuing}
                  onClick={() =>
                    void enqueue(
                      {
                        kind: 'translate',
                        lesson_ids: selectedIdsArray,
                        provider,
                        source_lang: sourceLang,
                        target_lang: targetLang,
                        target_langs: activeTargetLangs,
                        skip_existing: skipExisting,
                      },
                      `${selectedIdsArray.length} ${selectedIdsArray.length === 1 ? 'aula selecionada' : 'aulas selecionadas'} → ${activeTargetLabel}`,
                    )
                  }
                  className="inline-flex items-center gap-1.5 rounded-xl bg-[var(--accent)] px-3.5 py-2 text-xs font-bold text-white hover:bg-[var(--accent-hover)] disabled:opacity-50"
                >
                  <Languages className="h-3.5 w-3.5" />
                  Traduzir Selecionadas ({selectedIdsArray.length} → {activeTargetLabel})
                </button>
              </>
            ) : (
              <>
                <button
                  type="button"
                  disabled={enqueuing || !selectedCourseId}
                  onClick={() =>
                    void enqueue(
                      {
                        kind: 'generate',
                        course_id: selectedCourseId,
                        model,
                        source_lang: settings.autosubs_lang || 'auto',
                        skip_existing: skipExisting,
                      },
                      'todo o curso selecionado',
                    )
                  }
                  className="inline-flex items-center gap-1.5 rounded-xl border border-[var(--accent)]/40 bg-[var(--accent-soft)] px-3.5 py-2 text-xs font-semibold text-[var(--accent)] hover:bg-[var(--accent)] hover:text-white disabled:opacity-50"
                >
                  <Wand2 className="h-3.5 w-3.5" />
                  Gerar Sem Legenda (Curso inteiro)
                </button>
                <button
                  type="button"
                  disabled={enqueuing || !selectedCourseId}
                  onClick={() =>
                    void enqueue(
                      {
                        kind: 'translate',
                        course_id: selectedCourseId,
                        provider,
                        source_lang: sourceLang,
                        target_lang: targetLang,
                        target_langs: activeTargetLangs,
                        skip_existing: skipExisting,
                      },
                      `traduzir curso inteiro para ${activeTargetLabel}`,
                    )
                  }
                  className="inline-flex items-center gap-1.5 rounded-xl bg-[var(--accent)] px-3.5 py-2 text-xs font-semibold text-white hover:bg-[var(--accent-hover)] disabled:opacity-50"
                >
                  <Languages className="h-3.5 w-3.5" />
                  Traduzir Curso Inteiro (→ {activeTargetLabel})
                </button>
                {selectedFormationId > 0 && (
                  <button
                    type="button"
                    disabled={enqueuing}
                    onClick={() =>
                      void enqueue(
                        {
                          kind: 'translate',
                          formation_id: selectedFormationId,
                          provider,
                          source_lang: sourceLang,
                          target_lang: targetLang,
                          target_langs: activeTargetLangs,
                          skip_existing: skipExisting,
                        },
                        `traduzir formação inteira para ${activeTargetLabel}`,
                      )
                    }
                    className="inline-flex items-center gap-1.5 rounded-xl border border-[var(--line)] bg-[var(--surface)] px-3 py-2 text-xs font-semibold text-[var(--ink)] hover:border-[var(--accent)] disabled:opacity-50"
                  >
                    Traduzir Formação Inteira
                  </button>
                )}
              </>
            )}
          </div>
        </div>

        {/* Bulk / Selective Subtitle Language Retag Bar (fix EN -> PT etc. directly in Acervo or source folder) */}
        {selectedCourseId > 0 && (presentCourseLangs.length > 0 || courseStats.original > 0 || courseStats.translated > 0) && (
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-amber-500/30 bg-amber-500/5 px-3.5 py-2.5 text-xs">
            <div className="flex flex-wrap items-center gap-2">
              <Languages className="h-3.5 w-3.5 text-amber-400" />
              <span className="font-semibold text-[var(--ink)]">Corrigir sigla:</span>
              <select
                value={retagFromLang}
                onChange={(e) => setRetagFromLang(e.target.value)}
                aria-label="Idioma atual da sigla"
                className="rounded-lg border border-[var(--line)] bg-[var(--bg)] px-2 py-1 text-[11px] font-semibold text-[var(--ink)]"
              >
                <option value="all">Qualquer sigla</option>
                {presentCourseLangs.map((lg) => (
                  <option key={lg} value={lg}>
                    De {lg.toUpperCase()}
                  </option>
                ))}
              </select>
              <span className="text-[var(--muted)]">→</span>
              <select
                value={retagToLang}
                onChange={(e) => setRetagToLang(e.target.value)}
                aria-label="Nova sigla do idioma"
                className="rounded-lg border border-[var(--line)] bg-[var(--bg)] px-2 py-1 text-[11px] font-semibold text-[var(--ink)]"
              >
                <option value="auto">Auto-detectar conteúdo</option>
                {languages.map((lg) => (
                  <option key={lg.code} value={lg.code}>
                    Para {lg.code.toUpperCase()} ({lg.label.split(' ')[0]})
                  </option>
                ))}
              </select>
              <label className="ml-1 inline-flex cursor-pointer items-center gap-1 text-[10px] text-[var(--muted)]">
                <input
                  type="checkbox"
                  checked={retagOverwrite}
                  onChange={(e) => setRetagOverwrite(e.target.checked)}
                  className="h-3 w-3 accent-amber-500"
                />
                Sobrescrever conflitos
              </label>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              {selectedIdsArray.length > 0 && (
                <button
                  type="button"
                  disabled={retagging}
                  onClick={() => void handleRetagBulk('selected')}
                  className="inline-flex items-center gap-1 rounded-lg border border-amber-500/45 bg-amber-500/15 px-2.5 py-1 text-[11px] font-semibold text-amber-300 hover:bg-amber-500/25 disabled:opacity-50"
                >
                  <Languages className="h-3 w-3" />
                  Corrigir selecionadas ({selectedIdsArray.length})
                </button>
              )}
              <button
                type="button"
                disabled={retagging}
                onClick={() => void handleRetagBulk('course')}
                className="inline-flex items-center gap-1 rounded-lg border border-amber-500/35 bg-[var(--surface)] px-2.5 py-1 text-[11px] font-semibold text-amber-400 hover:bg-amber-500/15 disabled:opacity-50"
                title="Renomeia os arquivos .srt/.vtt diretamente na pasta onde o vídeo está (Acervo ou pasta origem externa)"
              >
                <Languages className="h-3 w-3" />
                {retagging ? 'Renomeando...' : 'Corrigir no curso'}
              </button>
            </div>
          </div>
        )}

        {/* Bulk / Selective Subtitle Deletion Bar */}
        {selectedCourseId > 0 && (presentCourseLangs.length > 0 || courseStats.original > 0 || courseStats.translated > 0 || courseStats.hiddenExternal > 0) && (
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-red-500/25 bg-red-500/5 px-3.5 py-2.5 text-xs">
            <div className="flex flex-wrap items-center gap-2">
              <Trash2 className="h-3.5 w-3.5 text-[var(--danger)]" />
              <span className="font-semibold text-[var(--ink)]">Excluir legendas:</span>
              <select
                value={deleteLangFilter}
                onChange={(e) => setDeleteLangFilter(e.target.value)}
                aria-label="Filtrar idioma para excluir legendas"
                className="rounded-lg border border-[var(--line)] bg-[var(--bg)] px-2.5 py-1 text-[11px] font-semibold text-[var(--ink)]"
              >
                <option value="all">Todos os idiomas</option>
                {presentCourseLangs.map((lg) => (
                  <option key={lg} value={lg}>
                    Apenas {lg.toUpperCase()}
                  </option>
                ))}
              </select>
              {courseStats.hiddenExternal > 0 && (
                <button
                  type="button"
                  onClick={() =>
                    void handleRestoreExternalSubtitles(
                      { course_id: selectedCourseId },
                      'curso inteiro',
                    )
                  }
                  className="inline-flex items-center gap-1 rounded-lg border border-emerald-500/40 bg-emerald-500/10 px-2.5 py-1 text-[11px] font-semibold text-emerald-500 hover:bg-emerald-500/20"
                  title="Reexibe e auto-detecta todas as legendas .srt/.vtt/.idx originais ocultadas fora do Acervo (arquivos nunca foram alterados)"
                >
                  <RefreshCw className="h-3 w-3" />
                  Auto-detectar / Recuperar externas ({courseStats.hiddenExternal})
                </button>
              )}
            </div>
            <div className="flex flex-wrap items-center gap-2">
              {selectedIdsArray.length > 0 && (
                <button
                  type="button"
                  disabled={deletingBulk}
                  onClick={() =>
                    setPendingDeleteConfirm({
                      scope: 'selected',
                      lang: deleteLangFilter,
                      label:
                        deleteLangFilter === 'all'
                          ? `TODAS as legendas das ${selectedIdsArray.length} aula(s) selecionada(s)`
                          : `legendas em ${deleteLangFilter.toUpperCase()} das ${selectedIdsArray.length} aula(s) selecionada(s)`,
                    })
                  }
                  className="inline-flex items-center gap-1 rounded-lg border border-red-500/40 bg-red-500/10 px-2.5 py-1 text-[11px] font-semibold text-[var(--danger)] hover:bg-red-500/20 disabled:opacity-50"
                >
                  <Trash2 className="h-3 w-3" />
                  Excluir das selecionadas ({selectedIdsArray.length})
                </button>
              )}
              <button
                type="button"
                disabled={deletingBulk}
                onClick={() =>
                  setPendingDeleteConfirm({
                    scope: 'course',
                    lang: deleteLangFilter,
                    label:
                      deleteLangFilter === 'all'
                        ? 'TODAS as legendas deste curso inteiro'
                        : `todas as legendas em ${deleteLangFilter.toUpperCase()} deste curso`,
                  })
                }
                className="inline-flex items-center gap-1 rounded-lg border border-red-500/35 bg-[var(--surface)] px-2.5 py-1 text-[11px] font-semibold text-[var(--danger)] hover:bg-red-500/15 disabled:opacity-50"
              >
                <Trash2 className="h-3 w-3" />
                {deleteLangFilter === 'all'
                  ? 'Excluir todas do curso'
                  : `Excluir ${deleteLangFilter.toUpperCase()} do curso`}
              </button>
            </div>
          </div>
        )}

        {/* Inline Bulk Delete Confirmation */}
        {pendingDeleteConfirm && (
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-red-500/50 bg-red-500/12 px-4 py-3 text-xs">
            <span className="inline-flex items-center gap-2 font-semibold text-[var(--ink)]">
              <AlertCircle className="h-4 w-4 shrink-0 text-[var(--danger)]" />
              Confirmar exclusão de {pendingDeleteConfirm.label}?{' '}
              <span className="font-normal text-[var(--muted)]">
                (Arquivos no Acervo são removidos; legendas externas/torrent são apenas ocultadas no banco e podem ser recuperadas.)
              </span>
            </span>
            <div className="flex items-center gap-2">
              <button
                type="button"
                disabled={deletingBulk}
                onClick={() => setPendingDeleteConfirm(null)}
                className="rounded-lg border border-[var(--line)] bg-[var(--surface)] px-3 py-1.5 text-[11px] font-semibold text-[var(--ink)] hover:bg-[var(--surface-muted)]"
              >
                Cancelar
              </button>
              <button
                type="button"
                disabled={deletingBulk}
                onClick={() => void handleBulkDelete()}
                className="inline-flex items-center gap-1 rounded-lg bg-red-600 px-3 py-1.5 text-[11px] font-bold text-white hover:bg-red-700 disabled:opacity-50"
              >
                {deletingBulk ? <Loader2 className="h-3 w-3 animate-spin" /> : <Trash2 className="h-3 w-3" />}
                {deletingBulk ? 'Excluindo...' : 'Sim, excluir agora'}
              </button>
            </div>
          </div>
        )}

        {/* Selection Toolbar + Search Filter */}
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
            <span className="mr-1 font-semibold text-[var(--muted)]">Seleção rápida:</span>
            <button
              type="button"
              onClick={() => selectByFilter('all')}
              className="rounded-lg border border-[var(--line)] bg-[var(--bg)] px-2.5 py-1 font-semibold text-[var(--ink)] hover:border-[var(--accent)]"
            >
              Todas
            </button>
            <button
              type="button"
              onClick={() => selectByFilter('none')}
              className="rounded-lg border border-[var(--line)] bg-[var(--bg)] px-2.5 py-1 font-semibold text-[var(--ink)] hover:border-[var(--accent)]"
            >
              Só sem legenda
            </button>
            <button
              type="button"
              onClick={() => selectByFilter('with_sub')}
              className="rounded-lg border border-[var(--line)] bg-[var(--bg)] px-2.5 py-1 font-semibold text-[var(--ink)] hover:border-[var(--accent)]"
            >
              Com legenda (p/ traduzir)
            </button>
            {selectedIdsArray.length > 0 && (
              <button
                type="button"
                onClick={() => selectByFilter('clear')}
                className="inline-flex items-center gap-1 rounded-lg border border-red-500/30 bg-red-500/10 px-2.5 py-1 font-semibold text-[var(--danger)] hover:bg-red-500/20"
              >
                <X className="h-3 w-3" /> Limpar ({selectedIdsArray.length})
              </button>
            )}
          </div>

          <div className="relative w-full max-w-xs">
            <Search className="pointer-events-none absolute top-1/2 left-2.5 h-3.5 w-3.5 -translate-y-1/2 text-[var(--muted)]" />
            <input
              type="search"
              value={lessonSearch}
              onChange={(e) => setLessonSearch(e.target.value)}
              placeholder="Filtrar aulas por nome..."
              className="w-full rounded-xl border border-[var(--line)] bg-[var(--bg)] py-1.5 pr-3 pl-8 text-xs text-[var(--ink)] outline-none focus:border-[var(--accent)]"
            />
          </div>
        </div>

        {/* BULK Action Bar (visible whenever 1+ lessons are checked; avoids overlapping sticky Queue Monitor) */}
        {selectedIdsArray.length > 0 && (
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border-2 border-[var(--accent)] bg-[var(--accent-soft)]/95 px-4 py-3 shadow-md">
            <div className="flex items-center gap-2 text-xs font-bold text-[var(--ink)]">
              <CheckSquare className="h-4 w-4 text-[var(--accent)]" />
              <span>
                {selectedIdsArray.length}{' '}
                {selectedIdsArray.length === 1 ? 'aula selecionada' : 'aulas selecionadas'}
              </span>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                disabled={enqueuing}
                onClick={() =>
                  void enqueue(
                    {
                      kind: 'generate',
                      lesson_ids: selectedIdsArray,
                      model,
                      source_lang: settings.autosubs_lang || 'auto',
                      skip_existing: skipExisting,
                    },
                    `${selectedIdsArray.length} aula(s) selecionada(s)`,
                  )
                }
                className="inline-flex items-center gap-1.5 rounded-xl border border-[var(--accent)]/40 bg-[var(--surface)] px-3 py-1.5 text-xs font-semibold text-[var(--accent)] hover:bg-[var(--accent)] hover:text-white disabled:opacity-50"
              >
                <Wand2 className="h-3.5 w-3.5" />
                Gerar Legendas ({selectedIdsArray.length})
              </button>
              <button
                type="button"
                disabled={enqueuing}
                onClick={() =>
                  void enqueue(
                    {
                      kind: 'translate',
                      lesson_ids: selectedIdsArray,
                      provider,
                      source_lang: sourceLang,
                      target_lang: targetLang,
                      target_langs: activeTargetLangs,
                      skip_existing: skipExisting,
                    },
                    `traduzir ${selectedIdsArray.length} aula(s) → ${activeTargetLabel}`,
                  )
                }
                className="inline-flex items-center gap-1.5 rounded-xl bg-[var(--accent)] px-3.5 py-1.5 text-xs font-bold text-white shadow hover:bg-[var(--accent-hover)] disabled:opacity-50"
              >
                <Languages className="h-3.5 w-3.5" />
                Traduzir Selecionadas (→ {activeTargetLabel})
              </button>
              <button
                type="button"
                disabled={deletingBulk}
                onClick={() =>
                  setPendingDeleteConfirm({
                    scope: 'selected',
                    lang: deleteLangFilter,
                    label:
                      deleteLangFilter === 'all'
                        ? `TODAS as legendas das ${selectedIdsArray.length} aula(s) selecionada(s)`
                        : `legendas em ${deleteLangFilter.toUpperCase()} das ${selectedIdsArray.length} aula(s) selecionada(s)`,
                  })
                }
                className="inline-flex items-center gap-1 rounded-xl border border-red-500/40 bg-[var(--surface)] px-3 py-1.5 text-xs font-semibold text-[var(--danger)] hover:bg-red-500/15 disabled:opacity-50"
              >
                <Trash2 className="h-3.5 w-3.5" />
                Excluir ({deleteLangFilter === 'all' ? 'Todas' : deleteLangFilter.toUpperCase()})
              </button>
            </div>
          </div>
        )}

        {/* Course Module / Lesson Tree */}
        {loadingTree ? (
          <div className="py-8 text-center text-xs text-[var(--muted)]">
            Carregando estrutura de aulas...
          </div>
        ) : filteredCourseLessons.length === 0 ? (
          <div className="rounded-xl border border-dashed border-[var(--line)] py-8 text-center text-xs text-[var(--muted)]">
            {courseLessons.length === 0
              ? 'Nenhuma aula cadastrada neste curso.'
              : 'Nenhuma aula corresponde ao filtro atual.'}
          </div>
        ) : (
          <div className="space-y-4">
            {courseModules.map((mod) => {
              const modLessons = filteredCourseLessons.filter((l) => l.module_id === mod.id);
              if (modLessons.length === 0) return null;
              const allModSelected = modLessons.every((l) => selectedLessonIds.has(l.id));
              return (
                <div
                  key={mod.id}
                  className="space-y-2 rounded-xl border border-[var(--line)] bg-[var(--bg)]/40 p-3"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2 px-1">
                    <label className="inline-flex cursor-pointer items-center gap-2 text-xs font-bold text-[var(--ink)]">
                      <input
                        type="checkbox"
                        checked={allModSelected}
                        onChange={() => toggleModuleSelect(modLessons)}
                        className="h-3.5 w-3.5 accent-[var(--accent)]"
                      />
                      <span>{mod.title}</span>
                    </label>
                    <span className="text-[11px] text-[var(--muted)]">
                      {modLessons.length} {modLessons.length === 1 ? 'aula' : 'aulas'}
                    </span>
                  </div>

                  <div className="divide-y divide-[var(--line)] rounded-xl border border-[var(--line)] bg-[var(--surface)]">
                    {modLessons.map((lesson) => {
                      const isChecked = selectedLessonIds.has(lesson.id);
                      return (
                      <div
                        key={lesson.id}
                        className={`flex flex-wrap items-center justify-between gap-2 px-3.5 py-2.5 text-xs transition ${
                          isChecked ? 'bg-[var(--accent-soft)]/50' : ''
                        }`}
                      >
                        <div className="flex min-w-0 flex-1 items-center gap-2.5">
                          <input
                            type="checkbox"
                            checked={isChecked}
                            onChange={() => toggleLessonSelect(lesson.id)}
                            aria-label={`Selecionar aula ${lesson.title}`}
                            className="h-3.5 w-3.5 shrink-0 accent-[var(--accent)]"
                          />
                          <span
                            className={`h-2.5 w-2.5 shrink-0 rounded-full ${
                              lesson.status_badge === 'translated'
                                ? 'bg-emerald-500'
                                : lesson.status_badge === 'original'
                                  ? 'bg-amber-400'
                                  : 'bg-red-500'
                            }`}
                            title={
                              lesson.status_badge === 'translated'
                                ? 'Traduzido'
                                : lesson.status_badge === 'original'
                                  ? 'Legenda original disponível'
                                  : 'Sem legenda'
                            }
                          />
                          <div className="min-w-0">
                            <p className="truncate font-semibold text-[var(--ink)]">
                              {lesson.title}
                            </p>
                            <div className="mt-0.5 flex flex-wrap items-center gap-1.5 text-[10px] text-[var(--muted)]">
                              <span>
                                {lesson.status_badge === 'none'
                                  ? 'Sem legenda'
                                  : lesson.status_badge === 'original'
                                    ? 'Legenda original'
                                    : 'Traduzido'}
                              </span>
                              {lesson.tracks.map((tr) => {
                                const isEditingThis = editingTrackKey === tr.path;
                                return (
                                  <span
                                    key={tr.path}
                                    className="inline-flex items-center gap-1 rounded bg-[var(--bg)] pl-1.5 pr-1 py-0.5 font-mono text-[10px] text-[var(--ink)]"
                                  >
                                    {isEditingThis ? (
                                      <select
                                        autoFocus
                                        disabled={retagging}
                                        defaultValue={tr.lang || 'pt'}
                                        onBlur={() => setEditingTrackKey(null)}
                                        onChange={(e) => {
                                          void handleRetagTrack(
                                            lesson.id,
                                            tr.path,
                                            tr.name,
                                            e.target.value,
                                          );
                                        }}
                                        aria-label={`Alterar idioma de ${tr.name}`}
                                        className="rounded border border-[var(--accent)] bg-[var(--surface)] px-1 py-0 text-[10px] font-bold text-[var(--ink)] outline-none"
                                      >
                                        <option value="auto">AUTO</option>
                                        {languages.map((lg) => (
                                          <option key={lg.code} value={lg.code}>
                                            {lg.code.toUpperCase()}
                                          </option>
                                        ))}
                                      </select>
                                    ) : (
                                      <button
                                        type="button"
                                        title={`${tr.external ? 'Pasta externa protegida (clique para copiar para o Acervo com nova sigla): ' : 'Clique para alterar a sigla do idioma: '}${tr.name}${tr.is_bitmap ? ` • VobSub (${tr.cue_count || 0} marcas${tr.has_paired_sub ? ', .sub encontrado' : ', sem .sub'})` : ''}`}
                                        onClick={() => setEditingTrackKey(tr.path)}
                                        className="rounded px-0.5 font-mono font-semibold text-[var(--ink)] transition hover:bg-[var(--accent-soft)] hover:text-[var(--accent)]"
                                      >
                                        {tr.lang ? `${tr.lang.toUpperCase()} (${tr.ext})` : tr.name}
                                        {tr.is_bitmap ? ' · VobSub' : ''}
                                        {tr.external ? ' · EXT' : ''}
                                      </button>
                                    )}
                                    <button
                                      type="button"
                                      title={
                                        tr.external
                                          ? `Ocultar "${tr.name}" no Ateliê (somente no banco — arquivo original fora do Acervo/torrent NÃO será alterado)`
                                          : `Excluir arquivo "${tr.name}" do Acervo`
                                      }
                                      aria-label={
                                        tr.external ? `Ocultar legenda externa ${tr.name}` : `Excluir legenda ${tr.name}`
                                      }
                                      onClick={() => void handleDeleteTrack(lesson.id, tr.path, tr.name, tr.external)}
                                      className="rounded p-0.5 text-[var(--muted)] hover:bg-red-500/20 hover:text-[var(--danger)]"
                                    >
                                      <Trash2 className="h-2.5 w-2.5" />
                                    </button>
                                  </span>
                                );
                              })}
                              {lesson.tracks.length === 0 && lesson.has_timed_transcript && (
                                <span className="inline-flex items-center gap-1 rounded bg-[var(--bg)] pl-1.5 pr-1 py-0.5 text-[10px] text-[var(--ink)]">
                                  <span>Legenda salva no banco</span>
                                  <button
                                    type="button"
                                    title="Excluir legenda salva no banco"
                                    aria-label="Excluir legenda salva no banco"
                                    onClick={() => void handleClearDbTranscript(lesson.id)}
                                    className="rounded p-0.5 text-[var(--muted)] hover:bg-red-500/20 hover:text-[var(--danger)]"
                                  >
                                    <Trash2 className="h-2.5 w-2.5" />
                                  </button>
                                </span>
                              )}
                              {(lesson.hidden_external_count || 0) > 0 && (
                                <button
                                  type="button"
                                  onClick={() =>
                                    void handleRestoreExternalSubtitles(
                                      { lesson_id: lesson.id },
                                      lesson.title,
                                    )
                                  }
                                  title="Auto-detectar e recuperar legendas externas ocultadas desta aula (arquivos originais intactos)"
                                  className="inline-flex items-center gap-1 rounded border border-emerald-500/40 bg-emerald-500/10 px-1.5 py-0.5 text-[10px] font-semibold text-emerald-500 hover:bg-emerald-500/20"
                                >
                                  <RefreshCw className="h-2.5 w-2.5" />
                                  Recuperar externas ({lesson.hidden_external_count})
                                </button>
                              )}
                            </div>
                          </div>
                        </div>

                        <div className="flex flex-wrap items-center gap-1.5">
                          <Link
                            to={`/aula/${lesson.id}`}
                            target="_blank"
                            rel="noopener noreferrer"
                            title="Abrir aula em nova aba para ver como ficou a legenda"
                            className="inline-flex items-center gap-1 rounded-lg border border-[var(--line)] bg-[var(--bg)] px-2.5 py-1 text-[11px] font-semibold text-[var(--ink)] hover:border-[var(--accent)] hover:text-[var(--accent)]"
                          >
                            <ExternalLink className="h-3 w-3" />
                            Ver aula
                          </Link>
                          <label className="inline-flex cursor-pointer items-center gap-1 rounded-lg border border-[var(--line)] bg-[var(--bg)] px-2.5 py-1 text-[11px] font-semibold text-[var(--ink)] hover:border-[var(--accent)]">
                            <Download className="h-3 w-3 rotate-180 text-[var(--accent)]" />
                            <span>+ .SRT/.VTT/.IDX</span>
                            <input
                              type="file"
                              accept=".srt,.vtt,.idx"
                              className="hidden"
                              onChange={(e) => {
                                const f = e.target.files?.[0];
                                e.target.value = '';
                                if (f) void handleUploadSubtitleFile(lesson.id, f);
                              }}
                            />
                          </label>
                          <button
                            type="button"
                            disabled={enqueuing || !lesson.video_exists}
                            onClick={() =>
                              void enqueue(
                                {
                                  kind: 'generate',
                                  lesson_id: lesson.id,
                                  model,
                                  source_lang: settings.autosubs_lang || 'auto',
                                  skip_existing: false,
                                },
                                lesson.title,
                              )
                            }
                            className="inline-flex items-center gap-1 rounded-lg border border-[var(--line)] bg-[var(--bg)] px-2.5 py-1 text-[11px] font-semibold text-[var(--ink)] hover:border-[var(--accent)] disabled:opacity-40"
                          >
                            <Wand2 className="h-3 w-3 text-[var(--accent)]" />
                            Gerar Legenda (AutoSubs)
                          </button>
                          <button
                            type="button"
                            disabled={enqueuing || !lesson.has_timed_transcript}
                            onClick={() =>
                              void enqueue(
                                {
                                  kind: 'translate',
                                  lesson_id: lesson.id,
                                  provider,
                                  source_lang: sourceLang,
                                  target_lang: targetLang,
                                  target_langs: activeTargetLangs,
                                  skip_existing: false,
                                },
                                `${lesson.title} → ${activeTargetLabel}`,
                              )
                            }
                            className="inline-flex items-center gap-1 rounded-lg bg-[var(--accent-soft)] px-2.5 py-1 text-[11px] font-semibold text-[var(--accent)] hover:bg-[var(--accent)] hover:text-white disabled:opacity-40"
                          >
                            <Languages className="h-3 w-3" />
                            Traduzir (→ {activeTargetLabel})
                          </button>
                        </div>
                      </div>
                      );
                    })}
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
}
