import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  ArrowLeft,
  ArrowRight,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Circle,
  Clipboard,
  Copy,
  Download,
  FileText,
  HelpCircle,
  Link2,
  List,
  Menu,
  MessageSquare,
  Paperclip,
  RotateCcw,
  Search,
  Send,
  Settings,
  Sparkles,
  Star,
  ThumbsDown,
  ThumbsUp,
  X,
  Zap,
} from 'lucide-react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { ApiError, apiFetch, getCsrfToken } from '../../api/client';
import { CopilotModal } from '../../components/CopilotModal';
import { VideoPlayer } from '../../components/VideoPlayer';
import { useAuth } from '../../context/AuthContext';
import type { StudentLessonResponse, TaskItem, TranscriptCopyFormat } from '../../types';
import { formatBytes, formatDuration } from '../../utils/format';
import { RichMarkdownText } from '../../utils/richText';
import {
  formatTranscriptForCopy,
  hasTimedSubtitles,
  parseTranscript,
} from '../../utils/vtt';

export function LessonPage() {
  const { user, preferences, updateStats, notify } = useAuth();
  const { lessonId } = useParams();
  const [searchParams] = useSearchParams();
  const navigate = useNavigate();

  const videoRef = useRef<HTMLVideoElement>(null);
  const questionRef = useRef<HTMLTextAreaElement>(null);
  const lastSavedPosRef = useRef<number>(0);

  const [data, setData] = useState<StudentLessonResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [syllabusOpen, setSyllabusOpen] = useState(true);
  const [mobileSyllabusOpen, setMobileSyllabusOpen] = useState(false);

  // Player UI state
  const [playing, setPlaying] = useState(false);
  const [currentTime, setCurrentTime] = useState(0);
  const [playbackRate] = useState(() => {
    const saved = Number(localStorage.getItem('atelie-default-speed') || '1');
    return Number.isFinite(saved) && saved >= 0.5 && saved <= 2 ? saved : 1;
  });

  // Transcript, Tasks Quiz, Copy Popup & Study UI state
  const [transcriptOpen, setTranscriptOpen] = useState(false);
  const [transcriptQuery, setTranscriptQuery] = useState('');
  const [copyFormat, setCopyFormat] = useState<TranscriptCopyFormat>(
    preferences.transcript_copy_format,
  );
  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  const [copyPopup, setCopyPopup] = useState<{
    title: string;
    subtitle?: string;
    text: string;
    kind?: 'transcript' | 'prompt' | 'text';
  } | null>(null);
  const [studyTab, setStudyTab] = useState<'tasks' | 'notes' | 'questions'>('tasks');
  const [noteDraft, setNoteDraft] = useState('');
  const [questionDraft, setQuestionDraft] = useState('');
  const [lightboxImage, setLightboxImage] = useState<{ url: string; title: string } | null>(null);
  const [copilotModalOpen, setCopilotModalOpen] = useState(false);
  const [activeTaskQuiz, setActiveTaskQuiz] = useState<{
    index: number;
    task: TaskItem;
    selectedOption: number | null;
    errorMessage?: string;
    wrongOption?: number | null;
    submitting?: boolean;
  } | null>(null);

  const loadLesson = useCallback(async () => {
    setLoading(true);
    try {
      const res = await apiFetch<StudentLessonResponse>(`/api/student/lessons/${lessonId}`);
      setData(res);
      setNoteDraft(res.study.note);
      const hasTasks = (res.lesson.tasks_items?.length || res.lesson.tasks_list.length) > 0;
      setStudyTab(hasTasks ? 'tasks' : 'notes');
      setActiveTaskQuiz(null);
      setCopyPopup(null);
      setMobileSyllabusOpen(false);
      lastSavedPosRef.current = res.study.position;
    } catch (err) {
      notify(err instanceof ApiError ? err.message : 'Erro ao carregar aula.', 'error');
    } finally {
      setLoading(false);
    }
  }, [lessonId, notify]);

  useEffect(() => {
    setCopyFormat(preferences.transcript_copy_format);
  }, [preferences.transcript_copy_format]);

  useEffect(() => {
    void loadLesson();
  }, [loadLesson]);

  const sendStudyAction = useCallback(
    async (payload: Record<string, unknown>, _refresh = false) => {
      if (!lessonId) return;
      const action = String(payload.action || '');
      const isPosition = action === 'position';

      // Optimistic local state update without ever unmounting VideoPlayer
      if (!isPosition) {
        setData((prev) => {
          if (!prev) return prev;
          const nextStudy = { ...prev.study };
          let nextSyllabus = prev.syllabus;
          if (action === 'favorite') {
            nextStudy.favorite = !prev.study.favorite;
          } else if (action === 'like') {
            nextStudy.reaction = prev.study.reaction === 1 ? 0 : 1;
          } else if (action === 'dislike') {
            nextStudy.reaction = prev.study.reaction === -1 ? 0 : -1;
          } else if (action === 'done' || action === 'next') {
            nextStudy.done = true;
            nextSyllabus = prev.syllabus.map((s) =>
              s.id === prev.lesson.id ? { ...s, done: true } : s,
            );
          } else if (action === 'undone') {
            nextStudy.done = false;
            nextSyllabus = prev.syllabus.map((s) =>
              s.id === prev.lesson.id ? { ...s, done: false } : s,
            );
          } else if (action === 'tasks' && Array.isArray(payload.tasks)) {
            nextStudy.tasks = payload.tasks.map(String);
          } else if (action === 'task_answer') {
            const idxStr = String(payload.task_index ?? '');
            if (idxStr && !nextStudy.tasks.includes(idxStr)) {
              nextStudy.tasks = [...nextStudy.tasks, idxStr];
            }
            if (payload.option_index !== undefined && payload.option_index !== null) {
              nextStudy.task_answers = {
                ...(prev.study.task_answers || {}),
                [idxStr]: Number(payload.option_index),
              };
            }
          } else if (action === 'notes') {
            nextStudy.note = String(payload.note || '');
          }
          return { ...prev, study: nextStudy, syllabus: nextSyllabus };
        });
      }

      try {
        const res = await apiFetch<{
          ok: boolean;
          done?: boolean;
          favorite?: boolean;
          reaction?: number;
          tasks?: string[];
          task_answers?: Record<string, number>;
          note?: string;
          questions?: StudentLessonResponse['questions'];
          stats?: typeof data extends null ? never : any;
        }>(`/api/student/lessons/${lessonId}/study`, {
          method: 'POST',
          body: JSON.stringify(payload),
        });
        if (res.stats) updateStats(res.stats);
        if (!isPosition) {
          setData((prev) => {
            if (!prev) return prev;
            const nextDone = res.done !== undefined ? res.done : prev.study.done;
            return {
              ...prev,
              study: {
                ...prev.study,
                done: nextDone,
                favorite: res.favorite !== undefined ? res.favorite : prev.study.favorite,
                reaction: res.reaction !== undefined ? res.reaction : prev.study.reaction,
                tasks: res.tasks !== undefined ? res.tasks : prev.study.tasks,
                task_answers:
                  res.task_answers !== undefined ? res.task_answers : prev.study.task_answers,
                note: res.note !== undefined ? res.note : prev.study.note,
              },
              questions: res.questions !== undefined ? res.questions : prev.questions,
              syllabus: prev.syllabus.map((s) =>
                s.id === prev.lesson.id ? { ...s, done: nextDone } : s,
              ),
            };
          });
        }
      } catch (err) {
        if (!isPosition) {
          notify(err instanceof ApiError ? err.message : 'Erro ao atualizar estudo.', 'error');
        }
      }
    },
    [lessonId, updateStats, notify],
  );

  const saveVideoPosition = useCallback(
    (useBeacon = false) => {
      const vid = videoRef.current;
      if (!vid || !Number.isFinite(vid.currentTime) || vid.readyState < 1) return;
      if (Math.abs(vid.currentTime - lastSavedPosRef.current) < 0.5) return;
      lastSavedPosRef.current = vid.currentTime;

      if (useBeacon && navigator.sendBeacon) {
        navigator.sendBeacon(
          `/aula/${lessonId}/estudo`,
          new URLSearchParams({
            csrf: getCsrfToken(),
            action: 'position',
            position: String(vid.currentTime),
          }),
        );
      } else {
        void sendStudyAction({ action: 'position', position: vid.currentTime });
      }
    },
    [lessonId, sendStudyAction],
  );

  // Restore video position & default speed on load
  useEffect(() => {
    const vid = videoRef.current;
    if (!vid || !data) return;
    vid.playbackRate = playbackRate;
    const onMetadata = () => {
      const tParam = searchParams.get('t');
      const target = tParam !== null ? Number(tParam) : data.study.position;
      if (Number.isFinite(target) && target > 0 && target < vid.duration) {
        vid.currentTime = target;
      }
    };
    if (vid.readyState >= 1) onMetadata();
    else vid.addEventListener('loadedmetadata', onMetadata, { once: true });

    const interval = window.setInterval(() => {
      if (!vid.paused) saveVideoPosition(false);
    }, 5000);

    const onHide = () => saveVideoPosition(true);
    const onPause = () => saveVideoPosition(false);
    window.addEventListener('pagehide', onHide);
    vid.addEventListener('pause', onPause);

    return () => {
      window.clearInterval(interval);
      window.removeEventListener('pagehide', onHide);
      vid.removeEventListener('pause', onPause);
      saveVideoPosition(true);
    };
  }, [data?.lesson.id, searchParams, saveVideoPosition]);

  // Keyboard shortcuts
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setMobileSyllabusOpen(false);
        setActiveTaskQuiz(null);
        setCopyPopup(null);
        return;
      }
      if (e.ctrlKey || e.metaKey || e.altKey) return;
      const target = e.target as HTMLElement | null;
      const tag = target?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || target?.isContentEditable) {
        return;
      }
      const vid = videoRef.current;
      if (!vid) return;
      const keyLower = e.key.toLowerCase();
      if (e.key === ' ' || keyLower === 'k') {
        if (
          e.key === ' ' &&
          target?.closest(
            'button, a, summary, [role="button"], media-play-button, media-seek-backward-button, media-seek-forward-button, media-mute-button, media-fullscreen-button, media-pip-button, media-playback-rate-button, media-time-range, media-volume-range',
          )
        ) {
          return;
        }
        e.preventDefault();
        if (e.repeat) return;
        if (vid.paused) void vid.play();
        else vid.pause();
      } else if (e.key === 'ArrowLeft' || keyLower === 'j') {
        e.preventDefault();
        vid.currentTime = Math.max(0, vid.currentTime - 10);
      } else if (e.key === 'ArrowRight' || keyLower === 'l') {
        e.preventDefault();
        vid.currentTime = Math.min(vid.duration || 0, vid.currentTime + 10);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  const parsedTranscript = useMemo(
    () => parseTranscript(data?.lesson.transcript || ''),
    [data?.lesson.transcript],
  );

  const visibleCues = useMemo(() => {
    const q = transcriptQuery.trim().toLowerCase();
    if (!q) return parsedTranscript.cues;
    return parsedTranscript.cues.filter((c) => c.text.toLowerCase().includes(q));
  }, [parsedTranscript.cues, transcriptQuery]);

  const copyText = async (
    key: string,
    text: string,
    popupMeta?: { title: string; subtitle?: string; kind?: 'transcript' | 'prompt' | 'text' },
  ) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedKey(key);
      notify('Texto copiado para a área de transferência!', 'success');
      window.setTimeout(() => setCopiedKey(null), 1800);
    } catch {
      if (popupMeta) {
        setCopyPopup({ ...popupMeta, text });
      } else {
        setCopyPopup({ title: 'Copiar Texto', text, kind: 'text' });
      }
    }
  };

  const applyQuestionFormatting = (mode: 'bold' | 'italic' | 'strike' | 'link') => {
    const ta = questionRef.current;
    const s = ta?.selectionStart ?? questionDraft.length;
    const e = ta?.selectionEnd ?? questionDraft.length;
    const sel = questionDraft.slice(s, e);
    let snippet = '';
    if (mode === 'bold') snippet = `**${sel || 'texto'}**`;
    else if (mode === 'italic') snippet = `*${sel || 'texto'}*`;
    else if (mode === 'strike') snippet = `~~${sel || 'texto'}~~`;
    else {
      const url = window.prompt('URL do link (https://...):', 'https://');
      if (!url || !url.trim()) return;
      snippet = `[${sel.trim() || 'clique aqui'}](${url.trim()})`;
    }
    const next = `${questionDraft.slice(0, s)}${snippet}${questionDraft.slice(e)}`;
    setQuestionDraft(next);
  };

  const jumpToTime = (seconds: number) => {
    const vid = videoRef.current;
    if (!vid) return;
    vid.currentTime = seconds;
    void vid.play();
    vid.scrollIntoView({ behavior: 'smooth', block: 'center' });
  };

  const moduleCount = useMemo(() => {
    if (!data) return 0;
    return data.course.module_count || new Set(data.syllabus.map((item) => item.module_id)).size;
  }, [data]);

  const activeModuleId = Number(searchParams.get('modulo')) || (moduleCount > 1 ? data?.lesson.module_id || null : null);

  // In multi-module courses, scope sidebar strictly to the active module (just like ibe.IA!)
  const scopedSyllabus = useMemo(() => {
    if (!data) return [];
    if (!activeModuleId) return data.syllabus;
    const filtered = data.syllabus.filter((item) => item.module_id === activeModuleId);
    return filtered.length ? filtered : data.syllabus;
  }, [data, activeModuleId]);

  // Group lessons inside the active module by lesson.topic (Seções do Módulo: INTRODUÇÃO, ENTENDENDO O MCP, etc.)
  const topicGroups = useMemo(() => {
    const temp = new Map<string, typeof scopedSyllabus>();
    const adminOrder = data?.module_topics || [];
    for (const item of scopedSyllabus) {
      const key = (item.topic || '').trim() || item.module_title || 'Aulas';
      const list = temp.get(key) || [];
      list.push(item);
      temp.set(key, list);
    }
    const ordered = new Map<string, typeof scopedSyllabus>();
    for (const preferred of adminOrder) {
      if (temp.has(preferred)) {
        ordered.set(preferred, temp.get(preferred)!);
        temp.delete(preferred);
      }
    }
    for (const [k, v] of temp.entries()) {
      ordered.set(k, v);
    }
    return ordered;
  }, [scopedSyllabus, data?.module_topics]);

  if (loading || !data) {
    return (
      <div className="mx-auto max-w-[900px] px-4 py-12 text-center text-sm text-[var(--muted)] sm:px-6 lg:px-8">
        Carregando aula...
      </div>
    );
  }

  const completedCount = scopedSyllabus.filter((l) => l.done).length;
  const scopedIndex = scopedSyllabus.findIndex((i) => i.id === data.lesson.id);
  const scopedPrevId =
    activeModuleId && scopedIndex > 0 ? scopedSyllabus[scopedIndex - 1].id : data.previous_id;
  const scopedNextId =
    activeModuleId && scopedIndex !== -1 && scopedIndex + 1 < scopedSyllabus.length
      ? scopedSyllabus[scopedIndex + 1].id
      : activeModuleId
        ? null
        : data.next_id;
  const moduleSuffix = activeModuleId ? `?modulo=${activeModuleId}` : '';

  const progressPct = scopedSyllabus.length
    ? Math.round((completedCount * 100) / scopedSyllabus.length)
    : 0;

  const renderSyllabusPanel = (onClose: () => void, closeLabel: string, closeAfterNavigate: boolean) => (
    <>
      <div className="shrink-0 border-b border-[var(--line)] p-4">
        <div className="flex items-start justify-between gap-2">
          <h2 className="line-clamp-2 text-sm font-semibold tracking-tight text-[var(--ink)]">
            {activeModuleId ? data.lesson.section : data.course.title}
          </h2>
          <button
            type="button"
            onClick={onClose}
            title={closeLabel}
            aria-label={closeLabel}
            className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-md text-[var(--muted)] transition hover:bg-[var(--surface-muted)] hover:text-[var(--accent)]"
          >
            <X className="h-4 w-4" />
          </button>
        </div>
        <p className="mt-3 mb-1 text-[11px] font-medium tracking-wider text-[var(--muted)] uppercase">
          Progresso do módulo
        </p>
        <div className="mb-1 h-4 w-full overflow-hidden rounded-full border-2 border-[var(--line)] bg-[var(--surface-muted)]">
          <div
            className="h-full rounded-full bg-[var(--accent)] transition-all duration-300"
            style={{ width: `${progressPct}%` }}
          />
        </div>
        <p className="mt-1 text-[11px] text-[var(--muted)] tabular-nums">
          {completedCount} de {scopedSyllabus.length} aulas concluídas
        </p>
      </div>

      <div className="flex-1 space-y-3 overflow-y-auto px-3 py-4">
        {data.copilot_modal || data.copilot ? (
          <button
            type="button"
            onClick={() => {
              if (closeAfterNavigate) onClose();
              setCopilotModalOpen(true);
            }}
            className="flex w-full items-center justify-between gap-3 rounded-xl border border-[var(--accent)]/40 bg-[var(--accent-soft)] p-3 text-left transition hover:border-[var(--accent)] hover:brightness-105"
          >
            <div className="flex items-center gap-2.5">
              <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-[var(--accent)]/20 text-[var(--accent)]">
                <Sparkles className="h-4 w-4" />
              </div>
              <div>
                <p className="text-xs font-bold tracking-wide text-[var(--ink)] uppercase">
                  Copilot AI
                </p>
                <p className="text-[11px] text-[var(--muted)]">Copie e cole na sua IA</p>
              </div>
            </div>
            <Copy className="h-4 w-4 shrink-0 text-[var(--accent)]" />
          </button>
        ) : user?.role === 'root' ? (
          <Link
            to={`/admin?curso=${data.course.id}`}
            onClick={() => closeAfterNavigate && onClose()}
            className="flex w-full items-center justify-between gap-2 rounded-xl border border-dashed border-[var(--line)] bg-[var(--bg)]/70 p-3 text-left text-xs text-[var(--muted)] transition hover:border-[var(--accent)] hover:text-[var(--accent)]"
          >
            <span className="flex items-center gap-2 font-semibold">
              <Sparkles className="h-4 w-4 text-[var(--accent)]" />
              Configurar Copilot AI deste módulo
            </span>
            <Settings className="h-3.5 w-3.5" />
          </Link>
        ) : null}

        <div className="space-y-3">
          {Array.from(topicGroups.entries()).map(([groupTitle, items]) => {
            const groupDuration = items.reduce((sum, i) => sum + (i.duration || 0), 0);
            const containsCurrent = items.some((i) => i.id === data.lesson.id);
            return (
              <details
                key={groupTitle}
                open={containsCurrent}
                className="ibe-glass-card group overflow-hidden rounded-xl border border-[var(--line)]/60 bg-[var(--surface)]/55 shadow-sm"
              >
                <summary className="flex cursor-pointer list-none items-center justify-between gap-2 px-4 py-3 text-left transition hover:bg-[var(--surface-muted)]/50">
                  <span className="flex min-w-0 items-center gap-2">
                    <ChevronRight className="h-4 w-4 shrink-0 text-[var(--muted)] transition group-open:hidden" />
                    <ChevronDown className="hidden h-4 w-4 shrink-0 text-[var(--accent)] transition group-open:block" />
                    <span className="text-[11px] font-bold tracking-wider text-[var(--ink)] uppercase">
                      {groupTitle}
                    </span>
                  </span>
                  <span className="shrink-0 text-[11px] text-[var(--muted)]">
                    {items.length} {items.length === 1 ? 'aula' : 'aulas'}
                    {groupDuration > 0 ? ` · ${formatDuration(groupDuration)}` : ''}
                  </span>
                </summary>
                <div className="space-y-1 pb-2">
                  {items.map((item) => {
                    const isCurrent = item.id === data.lesson.id;
                    return (
                      <Link
                        key={item.id}
                        to={`/aula/${item.id}${moduleSuffix}`}
                        onClick={() => closeAfterNavigate && onClose()}
                        className={`mx-2 flex items-start gap-3 rounded-lg px-4 py-2.5 text-sm transition-colors ${
                          isCurrent
                            ? 'bg-[var(--accent)]/12 font-medium text-[var(--ink)]'
                            : 'text-[var(--ink)]/85 hover:bg-[var(--surface-muted)]/50'
                        }`}
                      >
                        {item.done ? (
                          <CheckCircle2 className="mt-0.5 h-[22px] w-[22px] shrink-0 text-[var(--success)]" />
                        ) : isCurrent ? (
                          <span className="mt-0.5 flex h-[22px] w-[22px] shrink-0 items-center justify-center rounded-full border-2 border-[var(--accent)]">
                            <span className="h-2.5 w-2.5 rounded-full bg-[var(--accent)]" />
                          </span>
                        ) : (
                          <Circle className="mt-0.5 h-[22px] w-[22px] shrink-0 text-[var(--muted)]/40" />
                        )}
                        <span className="min-w-0 flex-1">
                          <span className="block leading-snug">{item.title}</span>
                          {item.duration > 0 && (
                            <span className="mt-0.5 block text-[11px] text-[var(--muted)]">
                              {formatDuration(item.duration)}
                            </span>
                          )}
                        </span>
                      </Link>
                    );
                  })}
                </div>
              </details>
            );
          })}
        </div>
      </div>
    </>
  );

  return (
    <div className="relative flex w-full flex-col min-[968px]:min-h-[calc(100vh-4rem)] min-[968px]:flex-row">
      {/* Main Lesson Column */}
      <div className="relative min-w-0 flex-1">
        {/* Desktop Floating Sidebar Toggle (sits cleanly inside lesson area below header, never overlapping TopNav) */}
        {!syllabusOpen && (
          <div className="pointer-events-none sticky top-20 z-30 hidden h-0 justify-end overflow-visible pt-5 pr-5 min-[968px]:flex">
            <button
              type="button"
              onClick={() => setSyllabusOpen(true)}
              title="Abrir lista de aulas"
              aria-label="Abrir lista de aulas"
              className="pointer-events-auto inline-flex h-10 w-10 items-center justify-center rounded-md border border-[var(--line)] bg-[var(--surface)]/90 text-[var(--ink)] shadow-lg backdrop-blur-md transition hover:border-[var(--accent)] hover:bg-[var(--accent-soft)] hover:text-[var(--accent)]"
            >
              <List className="h-5 w-5" />
            </button>
          </div>
        )}

        {/* Top Editorial Header (900px centered, matching ibe.IA) */}
        <div className="mx-auto w-full max-w-[900px] px-4 pt-6 pb-5 sm:px-6 lg:px-8">
          {/* Breadcrumb + Utility Strip + Mobile Hamburger (exact Print 1 match) */}
          <div className="mb-4 flex items-start justify-between gap-3">
            <nav
              aria-label="Breadcrumb"
              className="flex min-w-0 flex-wrap items-center gap-1.5 text-sm text-[var(--muted)]"
            >
              <Link to={`/?formacao=${data.formation.id}`} className="hover:text-[var(--ink)]">
                {data.formation.title}
              </Link>
              <ChevronRight className="h-3.5 w-3.5 shrink-0 opacity-70" />
              <Link
                to={
                  data.trail.kind === 'trilha'
                    ? `/trilha/${data.trail.id}`
                    : `/?formacao=${data.formation.id}`
                }
                className="hover:text-[var(--ink)]"
              >
                {data.trail.title}
              </Link>
              <ChevronRight className="h-3.5 w-3.5 shrink-0 opacity-70" />
              <Link
                to={`/curso/${data.course.id}?indice=1`}
                className="hover:text-[var(--ink)]"
              >
                {data.course.title}
              </Link>
              {(moduleCount > 1 || data.course.display_mode === 'modules') && (
                <>
                  <ChevronRight className="h-3.5 w-3.5 shrink-0 opacity-70" />
                  <span className="font-semibold text-[var(--ink)]">{data.lesson.section}</span>
                </>
              )}
            </nav>

            <div className={`flex shrink-0 items-center gap-2 ${!syllabusOpen ? 'min-[968px]:mr-12' : ''}`}>
              {(moduleCount > 1 || data.course.display_mode === 'modules') && (
                <Link
                  to={`/curso/${data.course.id}?indice=1`}
                  className="hidden h-8 items-center gap-1 rounded-md border border-[var(--line)] bg-[var(--surface)]/80 px-2.5 text-xs font-medium text-[var(--ink)] transition hover:border-[var(--accent)] sm:inline-flex"
                >
                  <ArrowLeft className="h-3.5 w-3.5" /> Sessões
                </Link>
              )}
              {user?.role === 'root' && (
                <Link
                  to={`/admin?curso=${data.course.id}`}
                  className="hidden h-8 items-center gap-1.5 rounded-md border border-[var(--line)] bg-[var(--surface)]/80 px-2.5 text-xs font-medium text-[var(--ink)] transition hover:border-[var(--accent)] sm:inline-flex"
                >
                  <Settings className="h-3.5 w-3.5" />
                  Editar no Admin
                </Link>
              )}
              {/* Mobile/Tablet Hamburger Button (exact Print 1 replica — opens right-side drawer) */}
              <button
                type="button"
                onClick={() => setMobileSyllabusOpen(true)}
                aria-label="Abrir lista de aulas"
                title="Abrir lista de aulas"
                className="inline-flex h-10 w-10 items-center justify-center rounded-md border border-[var(--line)] bg-[var(--surface)]/80 text-[var(--ink)] backdrop-blur-sm transition hover:border-[var(--accent)] hover:bg-[var(--accent-soft)] hover:text-[var(--accent)] min-[968px]:hidden"
              >
                <Menu className="h-5 w-5" />
              </button>
            </div>
          </div>

          <header>
            <div className="mb-2 flex flex-wrap items-center justify-between gap-2 text-[11px] font-medium tracking-wider text-[var(--muted)] uppercase">
              <span>{data.lesson.topic || data.lesson.section}</span>
              <span>
                Aula {scopedIndex >= 0 ? scopedIndex + 1 : data.lesson_number} de{' '}
                {scopedSyllabus.length}
              </span>
            </div>
            <h1 className="text-3xl leading-tight font-semibold tracking-tight text-[var(--ink)] md:text-4xl">
              {data.lesson.title}
            </h1>
            {data.lesson.subtitle && (
              <p className="mt-3 text-base leading-relaxed text-[var(--muted)]">
                {data.lesson.subtitle}
              </p>
            )}

            <div className="mt-4 flex flex-wrap items-center justify-end gap-3">
              {/* Copiar Transcrição always placed immediately to the left of Favorito (exact ibe.IA layout) */}
              {data.lesson.transcript ? (
                <div className="inline-flex h-8 items-center overflow-hidden rounded-md border border-[var(--line)] bg-[var(--surface)]/75">
                  <button
                    type="button"
                    onClick={() =>
                      void copyText(
                        'header-transcript',
                        formatTranscriptForCopy(data.lesson.transcript, copyFormat),
                        {
                          title: 'Copiar Transcrição',
                          subtitle: data.lesson.title,
                          kind: 'transcript',
                        },
                      )
                    }
                    className="inline-flex h-full items-center gap-1.5 px-3 text-sm font-medium text-[var(--muted)] transition hover:bg-[var(--accent-soft)] hover:text-[var(--accent)]"
                  >
                    {copiedKey === 'header-transcript' ? (
                      <Check className="h-4 w-4 text-[var(--success)]" />
                    ) : (
                      <Clipboard className="h-4 w-4" />
                    )}
                    <span className="hidden sm:inline">Copiar Transcrição</span>
                  </button>
                  <button
                    type="button"
                    onClick={() =>
                      setCopyPopup({
                        title: 'Copiar Texto da Transcrição',
                        subtitle: data.lesson.title,
                        text: formatTranscriptForCopy(data.lesson.transcript, copyFormat),
                        kind: 'transcript',
                      })
                    }
                    title="Abrir pop-up para ler e copiar texto"
                    className="inline-flex h-full items-center border-l border-[var(--line)] px-2 text-[11px] font-semibold text-[var(--muted)] hover:bg-[var(--surface-muted)] hover:text-[var(--ink)]"
                  >
                    Ver
                  </button>
                </div>
              ) : (
                <button
                  type="button"
                  disabled
                  title="Nenhuma transcrição cadastrada para esta aula (adicione no Admin > Editar Aula > Transcrição)"
                  className="inline-flex h-8 cursor-not-allowed items-center gap-1.5 rounded-md px-3 text-sm font-medium text-[var(--muted)]/55"
                >
                  <Clipboard className="h-4 w-4" />
                  <span className="hidden sm:inline">Copiar Transcrição</span>
                </button>
              )}

              <button
                type="button"
                onClick={() => void sendStudyAction({ action: 'favorite' }, true)}
                aria-label={data.study.favorite ? 'Remover dos favoritos' : 'Adicionar aos favoritos'}
                title={data.study.favorite ? 'Remover dos favoritos' : 'Adicionar aos favoritos'}
                className={`inline-flex h-8 w-8 items-center justify-center rounded-md border transition ${
                  data.study.favorite
                    ? 'border-[var(--accent)] bg-[var(--accent-soft)] text-[var(--accent)]'
                    : 'border-transparent text-[var(--muted)] hover:bg-[var(--accent-soft)] hover:text-[var(--accent)]'
                }`}
              >
                <Star className={`h-4 w-4 ${data.study.favorite ? 'fill-current' : ''}`} />
              </button>
              <div className="flex items-center gap-1">
                <button
                  type="button"
                  onClick={() => void sendStudyAction({ action: 'like' })}
                  aria-pressed={data.study.reaction === 1}
                  aria-label={data.study.reaction === 1 ? 'Remover curtida' : 'Curtir esta aula'}
                  title={data.study.reaction === 1 ? 'Remover curtida' : 'Curtir esta aula'}
                  className={`inline-flex h-8 w-8 items-center justify-center rounded-md border transition ${
                    data.study.reaction === 1
                      ? 'border-[var(--success)] bg-emerald-500/15 text-[var(--success)]'
                      : 'border-transparent text-[var(--muted)] hover:bg-[var(--accent-soft)] hover:text-[var(--accent)]'
                  }`}
                >
                  <ThumbsUp className={`h-4 w-4 ${data.study.reaction === 1 ? 'fill-current' : ''}`} />
                </button>
                <button
                  type="button"
                  onClick={() => void sendStudyAction({ action: 'dislike' })}
                  aria-pressed={data.study.reaction === -1}
                  aria-label={
                    data.study.reaction === -1
                      ? 'Remover avaliação negativa'
                      : 'Não curtir esta aula'
                  }
                  title={
                    data.study.reaction === -1
                      ? 'Remover avaliação negativa'
                      : 'Não curtir esta aula'
                  }
                  className={`inline-flex h-8 w-8 items-center justify-center rounded-md border transition ${
                    data.study.reaction === -1
                      ? 'border-[var(--danger)] bg-red-500/15 text-[var(--danger)]'
                      : 'border-transparent text-[var(--muted)] hover:bg-red-500/10 hover:text-[var(--danger)]'
                  }`}
                >
                  <ThumbsDown className={`h-4 w-4 ${data.study.reaction === -1 ? 'fill-current' : ''}`} />
                </button>
              </div>
            </div>
          </header>
        </div>

        {/* Hairline Section Divider */}
        <div className="mx-auto w-full max-w-[900px] px-4 sm:px-6 lg:px-8">
          <div className="border-t border-[var(--line)]" />
        </div>

        {/* Main Video + Resources + Rich Description + Study Tabs (900px centered, matching ibe.IA) */}
        <article className="mx-auto w-full max-w-[900px] space-y-6 px-4 py-6 sm:px-6 lg:px-8">
          {/* Video Player (github.com/muxinc/media-chrome) */}
          {data.lesson.video_url ? (
            <div className="mb-2">
              <VideoPlayer
                src={data.lesson.video_url}
                subtitleTracks={data.lesson.subtitle_tracks}
                subtitleVttUrl={
                  data.lesson.subtitle_tracks && data.lesson.subtitle_tracks.length > 0
                    ? data.lesson.subtitle_tracks[0].url
                    : hasTimedSubtitles(data.lesson.transcript)
                      ? `/aula/${data.lesson.id}/legendas.vtt`
                      : null
                }
                autoCaptions={preferences.auto_captions}
                videoRef={videoRef}
                playing={playing}
                playbackRate={playbackRate}
                onPlayStateChange={setPlaying}
                onTimeUpdate={setCurrentTime}
                onDurationChange={() => {}}
                onPauseSave={() => saveVideoPosition(false)}
                onSeekedSave={() => saveVideoPosition(false)}
                onEnded={() => {
                  const autoplay = localStorage.getItem('atelie-autoplay') === '1';
                  if (autoplay && scopedNextId) {
                    void sendStudyAction({ action: 'next' }, false).then(() =>
                      navigate(`/aula/${scopedNextId}${moduleSuffix}`),
                    );
                  }
                }}
              />
            </div>
          ) : (
            <div className="flex aspect-video w-full items-center justify-center rounded-lg border border-[var(--line)] bg-[var(--surface)] p-8 text-center text-sm text-[var(--muted)] shadow-sm">
              Aula sem vídeo cadastrado.
            </div>
          )}

          {/* Resources Block directly below video (ibe.IA glass card grid) */}
          {(data.lesson.resources.length > 0 || data.lesson.resource_links.length > 0) && (
            <section className="my-8">
              <div className="mb-4 flex items-center gap-2">
                <Paperclip className="h-4 w-4 text-[var(--accent)]" />
                <h2 className="text-sm font-semibold tracking-wider text-[var(--ink)] uppercase">
                  Recursos
                </h2>
              </div>
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
                {data.lesson.resource_links.map((link, idx) => (
                  <a
                    key={`lnk-${idx}`}
                    href={link.url}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="ibe-glass-card group flex w-full items-center gap-3 rounded-lg border border-[var(--line)] bg-[var(--surface)] p-3 shadow-sm transition-all duration-200 hover:border-[var(--accent)]/35 hover:bg-[var(--accent-soft)]"
                  >
                    <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-md bg-[var(--surface-muted)] text-[var(--muted)] group-hover:text-[var(--accent)]">
                      <Link2 className="h-4 w-4" />
                    </div>
                    <div className="min-w-0 flex-1">
                      <span className="line-clamp-2 text-sm leading-snug font-medium break-words text-[var(--ink)]">
                        {link.title}
                      </span>
                      {link.description && (
                        <span className="mt-0.5 block truncate text-[11px] text-[var(--muted)]">
                          {link.description}
                        </span>
                      )}
                    </div>
                  </a>
                ))}

                {data.lesson.resources.map((res) => (
                  <a
                    key={`res-${res.id}`}
                    href={res.download_url}
                    download={res.is_image ? undefined : res.title}
                    onClick={(e) => {
                      if (res.is_image && res.preview_url) {
                        e.preventDefault();
                        setLightboxImage({ url: res.preview_url, title: res.title });
                      }
                    }}
                    className="group flex w-full items-center gap-3 rounded-lg border border-[var(--line)] bg-[var(--surface)] p-3 shadow-sm transition-all duration-200 hover:border-[var(--accent)]/40 hover:bg-[var(--accent-soft)]/50"
                  >
                    {res.is_image && res.preview_url ? (
                      <img
                        src={res.preview_url}
                        alt={res.title}
                        className="h-9 w-9 shrink-0 rounded-md border border-[var(--line)] object-cover"
                      />
                    ) : (
                      <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-md bg-[var(--surface-muted)] text-[var(--muted)] group-hover:text-[var(--accent)]">
                        <Download className="h-4 w-4" />
                      </div>
                    )}
                    <div className="min-w-0 flex-1">
                      <span className="line-clamp-2 text-sm leading-snug font-medium break-words text-[var(--ink)]">
                        {res.title}
                      </span>
                      {res.size_bytes ? (
                        <span className="mt-0.5 block text-[11px] text-[var(--muted)]">
                          {formatBytes(res.size_bytes)}
                        </span>
                      ) : null}
                    </div>
                  </a>
                ))}
              </div>
            </section>
          )}

          {/* Rich Lesson Description directly below Video & Recursos (ibe.IA layout, no card box, supports clickable Markdown links) */}
          {data.lesson.description && (
            <section className="pt-1">
              <RichMarkdownText content={data.lesson.description} />
            </section>
          )}

          {/* Prompts para Copiar (Collapsible Accordions + Copy Text Popup Trigger) */}
          {data.lesson.prompts.length > 0 && (
            <section className="space-y-3">
              {data.lesson.prompts.map((prompt, pIdx) => (
                <details
                  key={prompt.id}
                  open={pIdx === 0}
                  className="group overflow-hidden rounded-xl border border-[var(--line)] bg-[var(--surface)] shadow-sm"
                >
                  <summary className="flex cursor-pointer list-none items-center justify-between gap-2 px-4 py-3 text-sm font-semibold text-[var(--ink)] hover:bg-[var(--surface-muted)]/40">
                    <span className="flex items-center gap-2">
                      <ChevronDown className="h-4 w-4 text-[var(--accent)] transition group-open:rotate-180" />
                      <Sparkles className="h-4 w-4 text-[var(--accent)]" />
                      <span>{prompt.title}</span>
                    </span>
                    <div className="flex items-center gap-1.5">
                      <button
                        type="button"
                        onClick={(e) => {
                          e.preventDefault();
                          setCopyPopup({
                            title: prompt.title,
                            subtitle: 'Copie o texto / prompt abaixo',
                            text: prompt.content,
                            kind: 'prompt',
                          });
                        }}
                        className="rounded-lg border border-[var(--line)] bg-[var(--bg)] px-2.5 py-1 text-xs font-medium text-[var(--muted)] hover:border-[var(--accent)] hover:text-[var(--ink)]"
                      >
                        Abrir pop-up
                      </button>
                      <button
                        type="button"
                        onClick={(e) => {
                          e.preventDefault();
                          void copyText(`prompt-${prompt.id}`, prompt.content, {
                            title: prompt.title,
                            kind: 'prompt',
                          });
                        }}
                        className="inline-flex items-center gap-1.5 rounded-lg bg-[var(--accent)] px-3 py-1 text-xs font-semibold text-white hover:bg-[var(--accent-hover)]"
                      >
                        {copiedKey === `prompt-${prompt.id}` ? (
                          <>
                            <Check className="h-3.5 w-3.5" /> Copiado!
                          </>
                        ) : (
                          <>
                            <Copy className="h-3.5 w-3.5" /> Copiar
                          </>
                        )}
                      </button>
                    </div>
                  </summary>
                  <div className="border-t border-[var(--line)] bg-[var(--bg)] p-4">
                    <pre className="max-h-80 overflow-auto font-mono text-xs leading-relaxed whitespace-pre-wrap text-[var(--ink)]">
                      {prompt.content}
                    </pre>
                  </div>
                </details>
              ))}
            </section>
          )}

          {/* Interactive Transcript (optional via Admin -> Sistema) */}
          {preferences.show_student_transcript && data.lesson.transcript && (
            <section className="rounded-xl border border-[var(--line)] bg-[var(--surface)] p-5 shadow-sm">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <button
                  type="button"
                  onClick={() => setTranscriptOpen((v) => !v)}
                  className="flex items-center gap-2 text-base font-semibold text-[var(--ink)]"
                >
                  <FileText className="h-4 w-4 text-[var(--accent)]" />
                  Transcrição ({parsedTranscript.cues.length} trechos)
                </button>
                <div className="flex flex-wrap gap-2">
                  <button
                    type="button"
                    onClick={() =>
                      void copyText(
                        'transcript',
                        formatTranscriptForCopy(data.lesson.transcript, copyFormat),
                        {
                          title: 'Copiar Transcrição',
                          subtitle: data.lesson.title,
                          kind: 'transcript',
                        },
                      )
                    }
                    className="inline-flex items-center gap-1 rounded-lg border border-[var(--line)] px-3 py-1.5 text-xs font-semibold text-[var(--ink)] hover:border-[var(--accent)]"
                  >
                    <Copy className="h-3.5 w-3.5" /> Copiar {copyFormat.toUpperCase()}
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      const content = formatTranscriptForCopy(data.lesson.transcript, copyFormat);
                      const blob = new Blob([content], { type: 'text/plain;charset=utf-8' });
                      const url = URL.createObjectURL(blob);
                      const a = document.createElement('a');
                      a.href = url;
                      a.download = `aula-${data.lesson.id}.${copyFormat}`;
                      a.click();
                      URL.revokeObjectURL(url);
                    }}
                    className="inline-flex items-center gap-1 rounded-lg border border-[var(--line)] px-3 py-1.5 text-xs font-semibold text-[var(--ink)] hover:border-[var(--accent)]"
                  >
                    <Download className="h-3.5 w-3.5" /> Baixar {copyFormat.toUpperCase()}
                  </button>
                </div>
              </div>

              {transcriptOpen && (
                <div className="mt-4 space-y-3">
                  <div className="relative">
                    <Search className="pointer-events-none absolute top-1/2 left-3 h-4 w-4 -translate-y-1/2 text-[var(--muted)]" />
                    <input
                      type="search"
                      value={transcriptQuery}
                      onChange={(e) => setTranscriptQuery(e.target.value)}
                      placeholder="Buscar na transcrição..."
                      className="w-full rounded-xl border border-[var(--line)] bg-[var(--bg)] py-2 pr-3 pl-9 text-xs text-[var(--ink)] outline-none focus:border-[var(--accent)]"
                    />
                  </div>

                  <div className="max-h-80 space-y-1.5 overflow-y-auto pr-1">
                    {visibleCues.map((cue) => {
                      const active =
                        cue.startSeconds !== null &&
                        currentTime >= cue.startSeconds &&
                        (cue.endSeconds === null || currentTime <= cue.endSeconds);
                      return (
                        <div
                          key={cue.index}
                          className={`flex items-start gap-2.5 rounded-xl px-3 py-2 text-xs transition ${
                            active
                              ? 'bg-[var(--accent-soft)] ring-1 ring-[var(--accent)]/40'
                              : 'hover:bg-[var(--surface-muted)]/50'
                          }`}
                        >
                          {cue.startSeconds !== null && (
                            <button
                              type="button"
                              onClick={() => jumpToTime(cue.startSeconds!)}
                              className="shrink-0 rounded-md bg-[var(--accent-soft)] px-2 py-0.5 font-mono text-[11px] font-semibold text-[var(--accent)] hover:bg-[var(--accent)] hover:text-white"
                            >
                              {cue.timeLabel}
                            </button>
                          )}
                          <span className="leading-relaxed text-[var(--ink)]">{cue.text}</span>
                        </div>
                      );
                    })}
                    {visibleCues.length === 0 && (
                      <p className="py-6 text-center text-xs text-[var(--muted)]">
                        Nenhum trecho encontrado.
                      </p>
                    )}
                  </div>
                </div>
              )}
            </section>
          )}

          <div className="border-t border-[var(--line)]" />

          {/* Interactive Study Tabs: Tarefas, Minhas anotações, Dúvidas (exact ibe.IA design) */}
          {(() => {
            const resolvedTasks: TaskItem[] =
              data.lesson.tasks_items && data.lesson.tasks_items.length > 0
                ? data.lesson.tasks_items
                : data.lesson.tasks_list.map((txt, idx) => ({
                    id: String(idx),
                    title: txt,
                    subtitle: '',
                    kind: 'check',
                    options: [],
                    correct_index: null,
                    xp: 20,
                  }));
            const doneTasksCount = resolvedTasks.filter((_, idx) =>
              data.study.tasks.includes(String(idx)),
            ).length;
            const tasksPct = resolvedTasks.length
              ? Math.round((doneTasksCount * 100) / resolvedTasks.length)
              : 0;

            return (
              <section className="space-y-6">
                <div
                  role="tablist"
                  className="inline-flex h-auto flex-wrap items-center justify-center gap-1 rounded-xl bg-[var(--surface-muted)] p-1 text-[var(--ink)]"
                >
                  <button
                    type="button"
                    role="tab"
                    aria-selected={studyTab === 'tasks'}
                    onClick={() => setStudyTab('tasks')}
                    className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-sm font-medium transition ${
                      studyTab === 'tasks'
                        ? 'bg-[var(--bg)] text-[var(--ink)] shadow-sm'
                        : 'text-[var(--muted)] hover:bg-[var(--bg)]/50 hover:text-[var(--ink)]'
                    }`}
                  >
                    <CheckCircle2 className="h-4 w-4" />
                    Tarefas
                  </button>
                  <button
                    type="button"
                    role="tab"
                    aria-selected={studyTab === 'notes'}
                    onClick={() => setStudyTab('notes')}
                    className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-sm font-medium transition ${
                      studyTab === 'notes'
                        ? 'bg-[var(--bg)] text-[var(--ink)] shadow-sm'
                        : 'text-[var(--muted)] hover:bg-[var(--bg)]/50 hover:text-[var(--ink)]'
                    }`}
                  >
                    <FileText className="h-4 w-4" />
                    Minhas anotações
                  </button>
                  <button
                    type="button"
                    role="tab"
                    aria-selected={studyTab === 'questions'}
                    onClick={() => setStudyTab('questions')}
                    className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-sm font-medium transition ${
                      studyTab === 'questions'
                        ? 'bg-[var(--bg)] text-[var(--ink)] shadow-sm'
                        : 'text-[var(--muted)] hover:bg-[var(--bg)]/50 hover:text-[var(--ink)]'
                    }`}
                  >
                    <MessageSquare className="h-4 w-4" />
                    Dúvidas
                  </button>
                </div>

                {studyTab === 'tasks' ? (
                  resolvedTasks.length > 0 ? (
                    <div role="tabpanel" className="space-y-4">
                      <div className="mb-4">
                        <div className="mb-2 flex items-center justify-between">
                          <h2 className="text-lg font-semibold tracking-tight text-[var(--ink)]">
                            Tarefas
                          </h2>
                          <span className="text-sm text-[var(--muted)]">
                            {doneTasksCount}/{resolvedTasks.length} concluídas
                          </span>
                        </div>
                        <div
                          role="progressbar"
                          aria-valuemin={0}
                          aria-valuemax={100}
                          aria-valuenow={tasksPct}
                          className="relative h-4 w-full overflow-hidden rounded-full border-2 border-[var(--line)] bg-sky-400/30"
                        >
                          <div
                            className="h-full rounded-full bg-[var(--accent)] transition-all duration-300"
                            style={{ width: `${tasksPct}%` }}
                          />
                        </div>
                      </div>

                      <div className="space-y-4">
                        {resolvedTasks.map((task, idx) => {
                          const key = String(idx);
                          const checked = data.study.tasks.includes(key);
                          const hasQuiz = task.options && task.options.length >= 2;
                          return (
                            <div
                              key={task.id || idx}
                              role="button"
                              tabIndex={0}
                              onClick={() => {
                                if (hasQuiz) {
                                  const existingAns = data.study.task_answers?.[key];
                                  setActiveTaskQuiz({
                                    index: idx,
                                    task,
                                    selectedOption:
                                      typeof existingAns === 'number' ? existingAns : null,
                                  });
                                } else {
                                  const next = checked
                                    ? data.study.tasks.filter((t) => t !== key)
                                    : [...data.study.tasks, key];
                                  void sendStudyAction({ action: 'tasks', tasks: next });
                                  if (!checked && task.xp > 0) {
                                    notify(`Tarefa concluída! +${task.xp} XP`, 'success');
                                  }
                                }
                              }}
                              onKeyDown={(e) => {
                                if (e.key === 'Enter' || e.key === ' ') {
                                  e.preventDefault();
                                  (e.currentTarget as HTMLDivElement).click();
                                }
                              }}
                                className={`ibe-glass-card flex cursor-pointer items-center justify-between gap-4 rounded-xl border p-4 shadow-sm backdrop-blur-md transition-all duration-300 ${
                                  checked
                                    ? 'border-emerald-500/40 bg-emerald-500/10'
                                    : 'border-[var(--line)]/50 bg-[var(--surface)]/45 hover:border-[var(--accent)]/40 hover:bg-[var(--surface-muted)]/55'
                                }`}
                            >
                              <div className="flex min-w-0 flex-1 items-center gap-3">
                                {checked ? (
                                  <CheckCircle2 className="h-5 w-5 shrink-0 text-[var(--success)]" />
                                ) : (
                                  <Circle className="h-5 w-5 shrink-0 text-[var(--muted)]" />
                                )}
                                <div className="min-w-0 flex-1">
                                  <span
                                    className={`block text-sm font-medium ${
                                      checked
                                        ? 'text-[var(--ink)] line-through opacity-75'
                                        : 'text-[var(--ink)]'
                                    }`}
                                  >
                                    {task.title}
                                  </span>
                                  {(task.subtitle || hasQuiz) && (
                                    <p className="mt-0.5 line-clamp-1 text-xs text-[var(--muted)]">
                                      {task.subtitle || task.title}
                                    </p>
                                  )}
                                </div>
                              </div>

                              <span
                                className={`inline-flex shrink-0 items-center gap-1 rounded-full border px-2.5 py-0.5 text-xs font-medium ${
                                  checked
                                    ? 'border-emerald-500 bg-emerald-500 text-white'
                                    : 'border-yellow-500 bg-yellow-400 text-black'
                                }`}
                              >
                                <Zap className="h-3 w-3 fill-current" />
                                {task.xp} XP
                              </span>
                            </div>
                          );
                        })}
                      </div>
                    </div>
                  ) : (
                    <div
                      role="tabpanel"
                      className="rounded-xl border border-dashed border-[var(--line)] bg-[var(--surface)]/50 px-5 py-8 text-center text-sm text-[var(--muted)]"
                    >
                      Nenhuma tarefa cadastrada para esta aula.
                    </div>
                  )
                ) : studyTab === 'notes' ? (
                  <div role="tabpanel" className="space-y-4">
                    <h3 className="text-lg font-semibold text-[var(--ink)]">Minhas anotações</h3>
                    <textarea
                      rows={10}
                      value={noteDraft}
                      onChange={(e) => setNoteDraft(e.target.value)}
                      placeholder="Comece a escrever suas anotações privadas aqui..."
                      className="min-h-[260px] w-full resize-y rounded-md border border-[var(--line)] bg-[var(--surface)] px-3.5 py-2.5 font-mono text-sm text-[var(--ink)] outline-none focus:border-[var(--accent)]"
                    />
                    <div className="flex flex-wrap gap-2">
                      <button
                        type="button"
                        onClick={async () => {
                          await sendStudyAction({ action: 'notes', note: noteDraft }, true);
                          notify('Anotação salva!', 'success');
                        }}
                        className="rounded-md bg-[var(--accent)] px-4 py-2 text-xs font-semibold text-white hover:bg-[var(--accent-hover)]"
                      >
                        Salvar anotação
                      </button>
                      <button
                        type="button"
                        onClick={() =>
                          void copyText('note', noteDraft, {
                            title: 'Copiar Anotação',
                            subtitle: data.lesson.title,
                            kind: 'text',
                          })
                        }
                        className="rounded-md border border-[var(--line)] bg-[var(--surface)] px-4 py-2 text-xs font-semibold text-[var(--ink)] hover:border-[var(--accent)]"
                      >
                        Copiar anotação
                      </button>
                    </div>
                  </div>
                ) : (
                  <div role="tabpanel" className="space-y-5">
                    <div className="flex items-center gap-2">
                      <MessageSquare className="h-5 w-5 text-[var(--accent)]" />
                      <h2 className="text-xl font-semibold text-[var(--ink)]">Dúvidas</h2>
                      <span className="rounded-full bg-[var(--surface-muted)] px-2.5 py-0.5 text-xs font-semibold text-[var(--muted)]">
                        {data.questions.length}
                      </span>
                    </div>

                    <form
                      onSubmit={async (e) => {
                        e.preventDefault();
                        if (!questionDraft.trim()) return;
                        await sendStudyAction({ action: 'question', body: questionDraft }, true);
                        setQuestionDraft('');
                        notify('Dúvida enviada!', 'success');
                      }}
                      className="flex items-start gap-3"
                    >
                      <div className="hidden h-10 w-10 shrink-0 items-center justify-center rounded-full bg-[var(--surface-muted)] text-xs font-bold text-[var(--ink)] uppercase sm:flex">
                        {(user?.name || 'AL').slice(0, 2)}
                      </div>
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center gap-1 rounded-t-md border border-b-0 border-[var(--line)] bg-[var(--surface-muted)]/60 px-2 py-1">
                          <button
                            type="button"
                            onClick={() => applyQuestionFormatting('bold')}
                            className="rounded px-2 py-1 text-xs font-bold text-[var(--ink)] hover:bg-[var(--surface)]"
                            title="Negrito"
                          >
                            B
                          </button>
                          <button
                            type="button"
                            onClick={() => applyQuestionFormatting('italic')}
                            className="rounded px-2 py-1 text-xs italic text-[var(--ink)] hover:bg-[var(--surface)]"
                            title="Itálico"
                          >
                            I
                          </button>
                          <button
                            type="button"
                            onClick={() => applyQuestionFormatting('strike')}
                            className="rounded px-2 py-1 text-xs line-through text-[var(--ink)] hover:bg-[var(--surface)]"
                            title="Tachado"
                          >
                            S
                          </button>
                          <button
                            type="button"
                            onClick={() => applyQuestionFormatting('link')}
                            className="rounded px-2 py-1 text-[var(--ink)] hover:bg-[var(--surface)]"
                            title="Inserir Link"
                          >
                            <Link2 className="h-3.5 w-3.5" />
                          </button>
                        </div>
                        <div className="relative">
                          <textarea
                            ref={questionRef}
                            rows={4}
                            required
                            value={questionDraft}
                            onChange={(e) => setQuestionDraft(e.target.value)}
                            placeholder="Escreva sua dúvida..."
                            className="min-h-[120px] w-full rounded-b-md border border-[var(--line)] bg-[var(--surface)] p-3 pr-12 pb-12 text-sm text-[var(--ink)] outline-none focus:border-[var(--accent)]"
                          />
                          <button
                            type="submit"
                            title="Enviar dúvida"
                            className="absolute right-3 bottom-3 inline-flex h-8 w-8 items-center justify-center rounded-full bg-[var(--accent)] text-white shadow hover:bg-[var(--accent-hover)]"
                          >
                            <Send className="h-3.5 w-3.5" />
                          </button>
                        </div>
                      </div>
                    </form>

                    {data.questions.length > 0 && (
                      <div className="space-y-2.5">
                        {data.questions.map((q) => (
                          <div
                            key={q.id}
                            className="flex items-start justify-between gap-3 rounded-xl border border-[var(--line)] bg-[var(--surface)] p-3.5 text-sm"
                          >
                            <div className={q.resolved ? 'line-through opacity-60' : ''}>
                              <RichMarkdownText content={q.body} className="text-sm" />
                            </div>
                            <button
                              type="button"
                              onClick={() =>
                                void sendStudyAction({ action: 'resolve', question_id: q.id }, true)
                              }
                              className="shrink-0 rounded-md border border-[var(--line)] px-2.5 py-1 text-xs font-semibold hover:border-[var(--accent)]"
                            >
                              {q.resolved ? 'Reabrir' : 'Resolvida'}
                            </button>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                )}
              </section>
            );
          })()}

          {/* Optional Lower Rich Description (below Tarefas/Anotações/Dúvidas tabs) */}
          {data.lesson.footer_description && (
            <section className="rounded-xl border border-[var(--line)]/50 bg-[var(--surface)]/30 p-5">
              <RichMarkdownText content={data.lesson.footer_description} />
            </section>
          )}

          {/* Bottom Navigation (exact ibe.IA action bar) */}
          <nav className="flex flex-wrap items-center justify-between gap-3 border-t border-[var(--line)] pt-6">
            <div>
              {scopedPrevId && (
                <Link
                  to={`/aula/${scopedPrevId}${moduleSuffix}`}
                  className="inline-flex h-10 items-center gap-2 rounded-md border border-[var(--line)] bg-[var(--surface)] px-4 text-xs font-bold tracking-wider text-[var(--ink)] uppercase transition hover:border-[var(--accent)]"
                >
                  <ArrowLeft className="h-4 w-4" /> Aula anterior
                </Link>
              )}
            </div>

            <div className="ml-auto flex flex-wrap items-center gap-2">
              <button
                type="button"
                aria-pressed={data.study.done}
                onClick={async () => {
                  if (data.study.done) {
                    await sendStudyAction({ action: 'undone' });
                    notify('Conclusão desmarcada — você pode rever e concluir quando terminar.', 'info');
                  } else {
                    await sendStudyAction({ action: 'done' });
                    notify('Aula concluída! +20 XP', 'success');
                  }
                }}
                title={
                  data.study.done
                    ? 'Clique para desmarcar a conclusão e rever esta aula depois'
                    : 'Marcar aula como concluída (+20 XP)'
                }
                className={`inline-flex h-10 items-center gap-2 rounded-md border px-4 text-xs font-bold tracking-wider uppercase transition sm:text-sm ${
                  data.study.done
                    ? 'border-[var(--success)] bg-emerald-500/15 text-[var(--success)] hover:border-amber-500/50 hover:bg-amber-500/10 hover:text-amber-400'
                    : 'border-[var(--line)] bg-[var(--surface)] text-[var(--ink)] hover:border-[var(--accent)] hover:text-[var(--accent)]'
                }`}
              >
                <CheckCircle2 className="h-4 w-4" />
                <span>{data.study.done ? 'Concluída · Desfazer' : 'Concluir'}</span>
                {data.study.done && <RotateCcw className="h-3.5 w-3.5" />}
              </button>

              {scopedNextId && (
                <>
                  <button
                    type="button"
                    onClick={async () => {
                      await sendStudyAction({ action: 'next' }, false);
                      navigate(`/aula/${scopedNextId}${moduleSuffix}`);
                    }}
                    className="inline-flex h-10 items-center gap-2 rounded-md bg-[var(--accent)] px-4 text-xs font-bold tracking-wider text-white uppercase transition hover:bg-[var(--accent-hover)] sm:text-sm"
                  >
                    Concluir e avançar <ArrowRight className="h-4 w-4" />
                  </button>
                  <Link
                    to={`/aula/${scopedNextId}${moduleSuffix}`}
                    title="Próxima Aula (avançar sem concluir)"
                    aria-label="Avançar para próxima aula"
                    className="inline-flex h-10 w-10 items-center justify-center rounded-md border border-transparent text-[var(--ink)] transition hover:border-[var(--line)] hover:bg-[var(--surface-muted)] hover:text-[var(--accent)]"
                  >
                    <ArrowRight className="h-4 w-4" />
                  </Link>
                </>
              )}
            </div>
          </nav>
        </article>
      </div>

      {/* Docked Desktop Right Sidebar Syllabus (320px width, 4px left border, push layout matching ibe.IA) */}
      {syllabusOpen && (
        <aside className="lesson-sidebar hidden w-[320px] shrink-0 flex-col border-l border-[var(--line)] bg-[var(--bg)]/95 backdrop-blur-md min-[968px]:sticky min-[968px]:top-16 min-[968px]:flex min-[968px]:h-[calc(100vh-4rem)]">
          {renderSyllabusPanel(() => setSyllabusOpen(false), 'Ocultar lista de aulas', false)}
        </aside>
      )}

      {/* Mobile / Narrow-Viewport Right-Side Sheet Drawer (< 968px, exact Print 1 behavior) */}
      {mobileSyllabusOpen && (
        <div
          onClick={() => setMobileSyllabusOpen(false)}
          className="animate-fade-in fixed inset-0 z-50 flex justify-end bg-black/75 backdrop-blur-xs min-[968px]:hidden"
        >
          <aside
            onClick={(e) => e.stopPropagation()}
            role="dialog"
            aria-modal="true"
            aria-label="Lista de aulas"
            className="animate-slide-in-right flex h-full w-[320px] max-w-[90vw] flex-col border-l border-[var(--line)] bg-[var(--bg)] shadow-2xl"
          >
            {renderSyllabusPanel(() => setMobileSyllabusOpen(false), 'Fechar lista de aulas', true)}
          </aside>
        </div>
      )}

      {/* Image Lightbox */}
      {lightboxImage && (
        <div
          onClick={() => setLightboxImage(null)}
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 p-4"
        >
          <div className="relative max-h-[90vh] max-w-4xl">
            <button
              type="button"
              onClick={() => setLightboxImage(null)}
              className="absolute -top-10 right-0 rounded-lg bg-white/15 p-1.5 text-white"
            >
              <X className="h-5 w-5" />
            </button>
            <img
              src={lightboxImage.url}
              alt={lightboxImage.title}
              className="max-h-[85vh] rounded-xl object-contain"
            />
          </div>
        </div>
      )}

      {(data.copilot_modal || data.copilot) && (
        <CopilotModal
          open={copilotModalOpen}
          title={data.copilot_modal?.title || data.course.title}
          subtitle={data.copilot_modal?.subtitle}
          prompt={data.copilot_modal?.prompt || data.copilot}
          courseId={data.copilot_modal?.course_id || data.course.id}
          moduleId={data.copilot_modal?.module_id || data.lesson.module_id}
          videoUrl={data.copilot_modal?.video_url}
          onClose={() => setCopilotModalOpen(false)}
        />
      )}

      {/* Interactive Task Quiz Dialog (exact ibe.IA Print 3 replica with correct-answer validation) */}
      {activeTaskQuiz && (
        <div
          onClick={() => setActiveTaskQuiz(null)}
          className="animate-fade-in fixed inset-0 z-50 flex items-center justify-center bg-black/80 p-4 backdrop-blur-xs"
        >
          <form
            onClick={(e) => e.stopPropagation()}
            role="dialog"
            aria-modal="true"
            onSubmit={async (e) => {
              e.preventDefault();
              if (activeTaskQuiz.submitting) return;
              if (activeTaskQuiz.selectedOption === null) {
                setActiveTaskQuiz((prev) =>
                  prev
                    ? { ...prev, errorMessage: 'Selecione uma opção para responder.' }
                    : prev,
                );
                return;
              }
              const picked = activeTaskQuiz.selectedOption;
              const expected = activeTaskQuiz.task.correct_index;
              if (typeof expected === 'number' && picked !== expected) {
                setActiveTaskQuiz((prev) =>
                  prev
                    ? {
                        ...prev,
                        wrongOption: picked,
                        errorMessage: 'Resposta incorreta. Tente novamente!',
                      }
                    : prev,
                );
                return;
              }

              setActiveTaskQuiz((prev) =>
                prev ? { ...prev, submitting: true, errorMessage: undefined, wrongOption: null } : prev,
              );
              try {
                const res = await apiFetch<{
                  ok: boolean;
                  correct?: boolean;
                  error?: string;
                  tasks?: string[];
                  task_answers?: Record<string, number>;
                  stats?: any;
                }>(`/api/student/lessons/${lessonId}/study`, {
                  method: 'POST',
                  body: JSON.stringify({
                    action: 'task_answer',
                    task_index: activeTaskQuiz.index,
                    option_index: picked,
                  }),
                });
                if (res.ok === false || res.correct === false) {
                  setActiveTaskQuiz((prev) =>
                    prev
                      ? {
                          ...prev,
                          submitting: false,
                          wrongOption: picked,
                          errorMessage: res.error || 'Resposta incorreta. Tente novamente!',
                        }
                      : prev,
                  );
                  return;
                }
                if (res.stats) updateStats(res.stats);
                setData((prev) => {
                  if (!prev) return prev;
                  return {
                    ...prev,
                    study: {
                      ...prev.study,
                      tasks: res.tasks !== undefined ? res.tasks : prev.study.tasks,
                      task_answers:
                        res.task_answers !== undefined ? res.task_answers : prev.study.task_answers,
                    },
                  };
                });
                notify(`Resposta correta! +${activeTaskQuiz.task.xp} XP`, 'success');
                setActiveTaskQuiz(null);
              } catch (err) {
                setActiveTaskQuiz((prev) =>
                  prev
                    ? {
                        ...prev,
                        submitting: false,
                        errorMessage:
                          err instanceof ApiError ? err.message : 'Erro ao validar resposta.',
                      }
                    : prev,
                );
              }
            }}
            className="relative flex max-h-[90vh] w-[calc(100%-1rem)] max-w-2xl flex-col overflow-hidden rounded-lg border border-[var(--line)] bg-[var(--bg)] shadow-2xl sm:w-full"
          >
            <button
              type="button"
              onClick={() => setActiveTaskQuiz(null)}
              aria-label="Fechar modal"
              className="absolute top-4 right-4 inline-flex h-9 w-9 items-center justify-center rounded-md text-[var(--muted)] transition hover:bg-[#522b64]/60 hover:text-[var(--ink)] sm:top-7 sm:right-7 sm:h-10 sm:w-10"
            >
              <X className="h-4 w-4" />
            </button>

            <div className="flex flex-col items-center px-4 pt-6 pb-4 text-center sm:px-8 sm:pt-8 sm:pb-6">
              <div className="mb-4 flex h-12 w-12 items-center justify-center rounded-full border-2 border-purple-600 bg-purple-500 text-white shadow sm:h-16 sm:w-16">
                <HelpCircle className="h-6 w-6 sm:h-8 sm:w-8" />
              </div>
              <h3 className="px-2 text-xl font-semibold tracking-tight text-[var(--ink)] sm:text-2xl">
                {activeTaskQuiz.task.title}
              </h3>
            </div>

            <div className="flex-1 space-y-4 overflow-y-auto px-4 py-2 sm:px-8 sm:py-4">
              <p className="text-center text-sm font-medium text-[var(--ink)] sm:text-base">
                Selecione uma opção
              </p>

              {activeTaskQuiz.errorMessage && (
                <div
                  role="alert"
                  className="flex items-center justify-center gap-2 rounded-lg border border-red-500/40 bg-red-500/12 px-4 py-2.5 text-sm font-medium text-red-400"
                >
                  <AlertCircle className="h-4 w-4 shrink-0" />
                  <span>{activeTaskQuiz.errorMessage}</span>
                </div>
              )}

              <div className="grid w-full grid-cols-1 gap-3 sm:gap-4">
                {activeTaskQuiz.task.options.map((opt, oIdx) => {
                  const isSelected = activeTaskQuiz.selectedOption === oIdx;
                  const isWrong = activeTaskQuiz.wrongOption === oIdx;
                  return (
                    <button
                      key={oIdx}
                      type="button"
                      onClick={() =>
                        setActiveTaskQuiz((prev) =>
                          prev
                            ? {
                                ...prev,
                                selectedOption: oIdx,
                                errorMessage: undefined,
                                wrongOption: null,
                              }
                            : prev,
                        )
                      }
                      className={`flex h-auto min-h-[60px] w-full items-center gap-3 rounded-lg border-2 px-4 py-4 text-left text-sm font-medium transition-all sm:min-h-[70px] sm:px-6 sm:text-base ${
                        isWrong
                          ? 'border-[var(--danger)] bg-red-500/15 text-[var(--ink)]'
                          : isSelected
                            ? 'border-[var(--accent)] bg-[var(--accent)] text-white shadow-md hover:bg-[var(--accent-hover)]'
                            : 'border-[var(--line)] bg-[var(--surface)]/45 text-[var(--ink)] hover:border-purple-500/50 hover:bg-[#522b64]/45'
                      }`}
                    >
                      {isSelected && !isWrong ? (
                        <CheckCircle2 className="h-5 w-5 shrink-0 text-white sm:h-6 sm:w-6" />
                      ) : isWrong ? (
                        <AlertCircle className="h-5 w-5 shrink-0 text-[var(--danger)] sm:h-6 sm:w-6" />
                      ) : (
                        <Circle className="h-5 w-5 shrink-0 text-[var(--muted)] sm:h-6 sm:w-6" />
                      )}
                      <span>{opt}</span>
                    </button>
                  );
                })}
              </div>
            </div>

            <div className="flex flex-col-reverse gap-2 border-t border-[var(--line)] px-4 pt-4 pb-4 sm:flex-row sm:justify-end sm:gap-3 sm:px-8 sm:pt-6 sm:pb-8">
              <button
                type="button"
                onClick={() => setActiveTaskQuiz(null)}
                className="h-10 rounded-md px-4 py-2 text-sm font-medium text-[var(--muted)] transition-all hover:scale-105 hover:bg-red-900/15 hover:text-red-400"
              >
                Cancelar
              </button>
              <button
                type="submit"
                disabled={activeTaskQuiz.submitting}
                className="inline-flex h-10 items-center justify-center rounded-md bg-[var(--accent)] px-5 py-2 text-sm font-medium text-white shadow-md transition hover:bg-[var(--accent-hover)] disabled:opacity-60"
              >
                {activeTaskQuiz.submitting
                  ? 'Verificando...'
                  : `Salvar Resposta +${activeTaskQuiz.task.xp} XP`}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Pop-up Copiar Texto */}
      {copyPopup && (
        <div
          onClick={() => setCopyPopup(null)}
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4 backdrop-blur-sm"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            role="dialog"
            aria-modal="true"
            className="flex max-h-[88vh] w-full max-w-2xl flex-col overflow-hidden rounded-xl border border-[var(--line)] bg-[var(--surface)] shadow-2xl"
          >
            <div className="flex items-start justify-between gap-3 border-b border-[var(--line)] px-6 py-4">
              <div>
                <h3 className="text-base font-bold text-[var(--ink)]">{copyPopup.title}</h3>
                {copyPopup.subtitle && (
                  <p className="mt-0.5 text-xs text-[var(--muted)]">{copyPopup.subtitle}</p>
                )}
              </div>
              <button
                type="button"
                onClick={() => setCopyPopup(null)}
                className="rounded-md p-1.5 text-[var(--muted)] hover:bg-[var(--surface-muted)]"
                aria-label="Fechar"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            {copyPopup.kind === 'transcript' && (
              <div className="flex items-center justify-between gap-2 border-b border-[var(--line)] bg-[var(--bg)]/60 px-6 py-2.5 text-xs">
                <span className="font-medium text-[var(--muted)]">Formato do texto:</span>
                <div className="flex items-center gap-1.5">
                  {(['txt', 'srt', 'vtt'] as TranscriptCopyFormat[]).map((fmt) => (
                    <button
                      key={fmt}
                      type="button"
                      onClick={() => {
                        setCopyFormat(fmt);
                        setCopyPopup((prev) =>
                          prev
                            ? {
                                ...prev,
                                text: formatTranscriptForCopy(data.lesson.transcript, fmt),
                              }
                            : prev,
                        );
                      }}
                      className={`rounded-md px-2.5 py-1 text-[11px] font-bold uppercase ${
                        copyFormat === fmt
                          ? 'bg-[var(--accent)] text-white'
                          : 'border border-[var(--line)] bg-[var(--surface)] text-[var(--ink)]'
                      }`}
                    >
                      {fmt}
                    </button>
                  ))}
                </div>
              </div>
            )}

            <div className="flex-1 overflow-y-auto p-6">
              <pre className="rounded-lg border border-[var(--line)] bg-[var(--bg)] p-4 font-mono text-xs leading-relaxed whitespace-pre-wrap text-[var(--ink)] select-all">
                {copyPopup.text}
              </pre>
            </div>

            <div className="flex justify-end gap-2 border-t border-[var(--line)] px-6 py-4">
              <button
                type="button"
                onClick={() => setCopyPopup(null)}
                className="h-9 rounded-md border border-[var(--line)] px-4 text-xs font-semibold text-[var(--ink)] hover:bg-[var(--surface-muted)]"
              >
                Fechar
              </button>
              <button
                type="button"
                onClick={async () => {
                  await copyText('popup-copy', copyPopup.text);
                  setCopyPopup(null);
                }}
                className="inline-flex h-9 items-center gap-1.5 rounded-md bg-[var(--accent)] px-4 text-xs font-semibold text-white hover:bg-[var(--accent-hover)]"
              >
                <Copy className="h-3.5 w-3.5" /> Copiar tudo
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
