import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowLeft,
  ArrowRight,
  Bookmark,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Circle,
  Copy,
  Download,
  ExternalLink,
  FileText,
  Maximize2,
  MessageSquare,
  PanelRightClose,
  PanelRightOpen,
  Paperclip,
  Pause,
  Play,
  RotateCcw,
  RotateCw,
  Search,
  Settings,
  Sparkles,
  ThumbsDown,
  ThumbsUp,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { ApiError, apiFetch, getCsrfToken } from '../../api/client';
import { CopilotModal } from '../../components/CopilotModal';
import { useAuth } from '../../context/AuthContext';
import type { StudentLessonResponse } from '../../types';
import { formatBytes, formatDuration, formatTimecode } from '../../utils/format';
import { parseTranscript } from '../../utils/vtt';

export function LessonPage() {
  const { user, updateStats, notify } = useAuth();
  const { lessonId } = useParams();
  const [searchParams] = useSearchParams();
  const navigate = useNavigate();

  const videoRef = useRef<HTMLVideoElement>(null);
  const playerWrapRef = useRef<HTMLDivElement>(null);
  const lastSavedPosRef = useRef<number>(0);

  const [data, setData] = useState<StudentLessonResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [syllabusOpen, setSyllabusOpen] = useState(true);

  // Player UI state
  const [playing, setPlaying] = useState(false);
  const [currentTime, setCurrentTime] = useState(0);
  const [duration, setDuration] = useState(0);
  const [muted, setMuted] = useState(false);
  const [volume, setVolume] = useState(1);
  const [playbackRate, setPlaybackRate] = useState(() => {
    const saved = Number(localStorage.getItem('atelie-default-speed') || '1');
    return Number.isFinite(saved) && saved >= 0.5 && saved <= 2 ? saved : 1;
  });

  // Transcript & Study UI state
  const [transcriptOpen, setTranscriptOpen] = useState(false);
  const [transcriptQuery, setTranscriptQuery] = useState('');
  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  const [studyTab, setStudyTab] = useState<'tasks' | 'notes' | 'questions'>('tasks');
  const [noteDraft, setNoteDraft] = useState('');
  const [questionDraft, setQuestionDraft] = useState('');
  const [lightboxImage, setLightboxImage] = useState<{ url: string; title: string } | null>(null);
  const [copilotModalOpen, setCopilotModalOpen] = useState(false);

  const loadLesson = useCallback(async () => {
    setLoading(true);
    try {
      const res = await apiFetch<StudentLessonResponse>(`/api/student/lessons/${lessonId}`);
      setData(res);
      setNoteDraft(res.study.note);
      setStudyTab(res.lesson.tasks_list.length > 0 ? 'tasks' : 'notes');
      lastSavedPosRef.current = res.study.position;
    } catch (err) {
      notify(err instanceof ApiError ? err.message : 'Erro ao carregar aula.', 'error');
    } finally {
      setLoading(false);
    }
  }, [lessonId, notify]);

  useEffect(() => {
    void loadLesson();
  }, [loadLesson]);

  const sendStudyAction = useCallback(
    async (payload: Record<string, unknown>, refresh = false) => {
      if (!lessonId) return;
      const res = await apiFetch<{ ok: boolean; stats?: typeof data extends null ? never : any }>(
        `/api/student/lessons/${lessonId}/study`,
        {
          method: 'POST',
          body: JSON.stringify(payload),
        },
      );
      if (res.stats) updateStats(res.stats);
      if (refresh) await loadLesson();
    },
    [lessonId, updateStats, loadLesson],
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
      setDuration(Number.isFinite(vid.duration) ? vid.duration : 0);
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
    window.addEventListener('pagehide', onHide);

    return () => {
      window.clearInterval(interval);
      window.removeEventListener('pagehide', onHide);
      saveVideoPosition(true);
    };
  }, [data?.lesson.id, searchParams, saveVideoPosition]);

  // Keyboard shortcuts
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement)?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;
      const vid = videoRef.current;
      if (!vid) return;
      if (e.key === ' ' || e.key.toLowerCase() === 'k') {
        e.preventDefault();
        if (vid.paused) void vid.play();
        else vid.pause();
      } else if (e.key === 'ArrowLeft' || e.key.toLowerCase() === 'j') {
        e.preventDefault();
        vid.currentTime = Math.max(0, vid.currentTime - 10);
      } else if (e.key === 'ArrowRight' || e.key.toLowerCase() === 'l') {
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

  const copyText = async (key: string, text: string) => {
    await navigator.clipboard.writeText(text);
    setCopiedKey(key);
    notify('Copiado para a área de transferência!', 'success');
    window.setTimeout(() => setCopiedKey(null), 1800);
  };

  const jumpToTime = (seconds: number) => {
    const vid = videoRef.current;
    if (!vid) return;
    vid.currentTime = seconds;
    void vid.play();
    vid.scrollIntoView({ behavior: 'smooth', block: 'center' });
  };

  const togglePlay = () => {
    const vid = videoRef.current;
    if (!vid) return;
    if (vid.paused) void vid.play();
    else vid.pause();
  };

  const toggleFullscreen = async () => {
    const wrap = playerWrapRef.current;
    if (!wrap) return;
    if (document.fullscreenElement === wrap) await document.exitFullscreen();
    else await wrap.requestFullscreen();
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
      <div className="mx-auto max-w-[1550px] p-10 text-center text-sm text-[var(--muted)]">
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

  return (
    <div className="mx-auto max-w-[1550px] px-4 py-5 sm:px-6">
      {/* Breadcrumb */}
      <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
        <nav className="flex flex-wrap items-center gap-1.5 text-xs text-[var(--muted)]">
          <Link to={`/?formacao=${data.formation.id}`} className="hover:text-[var(--accent)]">
            {data.formation.title}
          </Link>
          <ChevronRight className="h-3.5 w-3.5" />
          <Link to={`/trilha/${data.trail.id}`} className="hover:text-[var(--accent)]">
            {data.trail.title}
          </Link>
          <ChevronRight className="h-3.5 w-3.5" />
          <Link to={`/curso/${data.course.id}?indice=1`} className="hover:text-[var(--accent)]">
            {data.course.title}
          </Link>
          {(moduleCount > 1 || data.course.display_mode === 'modules') && (
            <>
              <ChevronRight className="h-3.5 w-3.5" />
              <span className="font-semibold text-[var(--ink)]">{data.lesson.section}</span>
            </>
          )}
        </nav>

        <div className="flex items-center gap-2">
          {(moduleCount > 1 || data.course.display_mode === 'modules') && (
            <Link
              to={`/curso/${data.course.id}?indice=1`}
              className="inline-flex items-center gap-1 rounded-xl border border-[var(--line)] bg-[var(--surface)] px-3 py-1.5 text-xs font-semibold text-[var(--ink)] hover:border-[var(--accent)]"
            >
              <ArrowLeft className="h-3.5 w-3.5" /> Sessões
            </Link>
          )}
          {user?.role === 'root' && (
            <Link
              to={`/admin?curso=${data.course.id}`}
              className="inline-flex items-center gap-1.5 rounded-xl border border-[var(--line)] bg-[var(--surface)] px-3 py-1.5 text-xs font-semibold text-[var(--ink)] hover:border-[var(--accent)]"
            >
              <Settings className="h-3.5 w-3.5" />
              Editar no Admin
            </Link>
          )}
          <button
            type="button"
            onClick={() => setSyllabusOpen((v) => !v)}
            className="inline-flex items-center gap-1.5 rounded-xl border border-[var(--line)] bg-[var(--surface)] px-3 py-1.5 text-xs font-semibold text-[var(--ink)] hover:border-[var(--accent)]"
          >
            {syllabusOpen ? (
              <>
                <PanelRightClose className="h-4 w-4" /> Ocultar sumário
              </>
            ) : (
              <>
                <PanelRightOpen className="h-4 w-4" /> Mostrar sumário
              </>
            )}
          </button>
        </div>
      </div>

      <div
        className={`grid gap-6 ${
          syllabusOpen ? 'lg:grid-cols-[minmax(0,1fr)_340px]' : 'grid-cols-1'
        }`}
      >
        {/* Main Lesson Column */}
        <article className="min-w-0 space-y-5">
          {/* Header Card */}
          <header className="rounded-2xl border border-[var(--line)] bg-[var(--surface)] p-5">
            <div className="flex flex-wrap items-center justify-between gap-2 text-xs font-bold tracking-wider text-[var(--muted)] uppercase">
              <span>{data.lesson.topic || data.lesson.section}</span>
              <span>
                Aula {scopedIndex >= 0 ? scopedIndex + 1 : data.lesson_number} de{' '}
                {scopedSyllabus.length}
              </span>
            </div>
            <h1
              className="mt-1.5 text-2xl font-bold text-[var(--ink)] sm:text-3xl"
              style={{ fontFamily: 'var(--font-serif)' }}
            >
              {data.lesson.title}
            </h1>
            {data.lesson.description && (
              <p className="mt-2 text-sm text-[var(--muted)]">{data.lesson.description}</p>
            )}

            <div className="mt-4 flex flex-wrap gap-2">
              {data.lesson.transcript && (
                <button
                  type="button"
                  onClick={() => void copyText('header-transcript', data.lesson.transcript)}
                  className="inline-flex items-center gap-1.5 rounded-xl border border-[var(--line)] bg-[var(--bg)] px-3 py-1.5 text-xs font-semibold text-[var(--ink)] hover:border-[var(--accent)]"
                >
                  {copiedKey === 'header-transcript' ? (
                    <Check className="h-3.5 w-3.5 text-[var(--success)]" />
                  ) : (
                    <Copy className="h-3.5 w-3.5" />
                  )}
                  Copiar transcrição
                </button>
              )}
              <button
                type="button"
                onClick={() => void sendStudyAction({ action: 'favorite' }, true)}
                className={`inline-flex items-center gap-1.5 rounded-xl border px-3 py-1.5 text-xs font-semibold ${
                  data.study.favorite
                    ? 'border-[var(--accent)] bg-[var(--accent-soft)] text-[var(--accent)]'
                    : 'border-[var(--line)] bg-[var(--bg)] text-[var(--ink)]'
                }`}
              >
                <Bookmark className="h-3.5 w-3.5" />
                {data.study.favorite ? 'Favoritada' : 'Favoritar'}
              </button>
              <button
                type="button"
                onClick={() => void sendStudyAction({ action: 'like' }, true)}
                className={`inline-flex items-center gap-1 rounded-xl border px-3 py-1.5 text-xs font-semibold ${
                  data.study.reaction === 1
                    ? 'border-[var(--success)] bg-emerald-500/15 text-[var(--success)]'
                    : 'border-[var(--line)] bg-[var(--bg)] text-[var(--ink)]'
                }`}
              >
                <ThumbsUp className="h-3.5 w-3.5" />
              </button>
              <button
                type="button"
                onClick={() => void sendStudyAction({ action: 'dislike' }, true)}
                className={`inline-flex items-center gap-1 rounded-xl border px-3 py-1.5 text-xs font-semibold ${
                  data.study.reaction === -1
                    ? 'border-[var(--danger)] bg-red-500/15 text-[var(--danger)]'
                    : 'border-[var(--line)] bg-[var(--bg)] text-[var(--ink)]'
                }`}
              >
                <ThumbsDown className="h-3.5 w-3.5" />
              </button>
            </div>
          </header>

          {/* Video Player */}
          {data.lesson.video_url ? (
            <div
              ref={playerWrapRef}
              className="group relative overflow-hidden rounded-2xl border border-[var(--line)] bg-[#0c0b0a] shadow-lg"
            >
              <video
                ref={videoRef}
                playsInline
                preload="metadata"
                src={data.lesson.video_url}
                onClick={togglePlay}
                onPlay={() => setPlaying(true)}
                onPause={() => {
                  setPlaying(false);
                  saveVideoPosition(false);
                }}
                onTimeUpdate={() => setCurrentTime(videoRef.current?.currentTime || 0)}
                onDurationChange={() => setDuration(videoRef.current?.duration || 0)}
                onSeeked={() => saveVideoPosition(false)}
                onEnded={() => {
                  const autoplay = localStorage.getItem('atelie-autoplay') === '1';
                  if (autoplay && scopedNextId) {
                    void sendStudyAction({ action: 'next' }, false).then(() =>
                      navigate(`/aula/${scopedNextId}${moduleSuffix}`),
                    );
                  }
                }}
                className="aspect-video max-h-[68vh] w-full bg-black object-contain"
              />

              {!playing && (
                <button
                  type="button"
                  onClick={togglePlay}
                  aria-label="Reproduzir vídeo"
                  className="absolute top-1/2 left-1/2 flex h-16 w-16 -translate-x-1/2 -translate-y-1/2 items-center justify-center rounded-full bg-[var(--accent)] text-white shadow-2xl transition hover:scale-105"
                >
                  <Play className="ml-0.5 h-7 w-7 fill-current" />
                </button>
              )}

              <div className="bg-gradient-to-t from-black/95 via-black/75 to-transparent px-4 pt-6 pb-3 text-white">
                <input
                  type="range"
                  min={0}
                  max={duration || 0}
                  step={0.2}
                  value={currentTime}
                  onChange={(e) => {
                    const val = Number(e.target.value);
                    if (videoRef.current) videoRef.current.currentTime = val;
                    setCurrentTime(val);
                  }}
                  className="mb-2 h-1.5 w-full cursor-pointer accent-[var(--accent)]"
                />

                <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={togglePlay}
                      className="rounded-lg bg-white/15 px-2.5 py-1.5 font-semibold hover:bg-white/25"
                    >
                      {playing ? <Pause className="h-4 w-4" /> : <Play className="h-4 w-4" />}
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        if (videoRef.current)
                          videoRef.current.currentTime = Math.max(0, videoRef.current.currentTime - 10);
                      }}
                      className="inline-flex items-center gap-1 rounded-lg bg-white/10 px-2 py-1.5 hover:bg-white/20"
                    >
                      <RotateCcw className="h-3.5 w-3.5" /> 10s
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        if (videoRef.current)
                          videoRef.current.currentTime = Math.min(duration, videoRef.current.currentTime + 10);
                      }}
                      className="inline-flex items-center gap-1 rounded-lg bg-white/10 px-2 py-1.5 hover:bg-white/20"
                    >
                      10s <RotateCw className="h-3.5 w-3.5" />
                    </button>

                    <div className="flex items-center gap-1.5">
                      <button
                        type="button"
                        onClick={() => {
                          const vid = videoRef.current;
                          if (!vid) return;
                          vid.muted = !vid.muted;
                          setMuted(vid.muted);
                        }}
                        className="rounded-lg p-1.5 hover:bg-white/15"
                      >
                        {muted || volume === 0 ? (
                          <VolumeX className="h-4 w-4" />
                        ) : (
                          <Volume2 className="h-4 w-4" />
                        )}
                      </button>
                      <input
                        type="range"
                        min={0}
                        max={1}
                        step={0.05}
                        value={muted ? 0 : volume}
                        onChange={(e) => {
                          const val = Number(e.target.value);
                          setVolume(val);
                          if (videoRef.current) {
                            videoRef.current.volume = val;
                            videoRef.current.muted = val === 0;
                            setMuted(val === 0);
                          }
                        }}
                        className="hidden w-16 accent-[var(--accent)] sm:block"
                      />
                    </div>

                    <span className="font-mono text-[11px] text-white/80">
                      {formatTimecode(currentTime)} / {formatTimecode(duration)}
                    </span>
                  </div>

                  <div className="flex items-center gap-2">
                    <select
                      value={playbackRate}
                      onChange={(e) => {
                        const rate = Number(e.target.value);
                        setPlaybackRate(rate);
                        if (videoRef.current) videoRef.current.playbackRate = rate;
                      }}
                      className="rounded-lg bg-white/15 px-2 py-1 text-xs font-semibold text-white outline-none"
                    >
                      {[0.5, 0.75, 1, 1.25, 1.5, 1.75, 2].map((r) => (
                        <option key={r} value={r} className="bg-neutral-900">
                          {r}×
                        </option>
                      ))}
                    </select>
                    <button
                      type="button"
                      onClick={() => void toggleFullscreen()}
                      className="rounded-lg bg-white/15 p-1.5 hover:bg-white/25"
                      title="Tela cheia"
                    >
                      <Maximize2 className="h-4 w-4" />
                    </button>
                  </div>
                </div>
              </div>
            </div>
          ) : (
            <div className="rounded-2xl border border-[var(--line)] bg-[var(--surface)] p-8 text-center text-sm text-[var(--muted)]">
              Aula sem vídeo cadastrado.
            </div>
          )}

          {/* Prompts para Copiar (Collapsible Accordions) */}
          {data.lesson.prompts.length > 0 && (
            <section className="space-y-3">
              {data.lesson.prompts.map((prompt, pIdx) => (
                <details
                  key={prompt.id}
                  open={pIdx === 0}
                  className="group overflow-hidden rounded-2xl border border-[var(--line)] bg-[var(--surface)]"
                >
                  <summary className="flex cursor-pointer list-none items-center justify-between gap-2 px-5 py-3.5 text-sm font-bold text-[var(--ink)] hover:bg-[var(--surface-muted)]/40">
                    <span className="flex items-center gap-2">
                      <ChevronDown className="h-4 w-4 text-[var(--accent)] transition group-open:rotate-180" />
                      <Sparkles className="h-4 w-4 text-[var(--accent)]" />
                      <span>{prompt.title}</span>
                    </span>
                    <button
                      type="button"
                      onClick={(e) => {
                        e.preventDefault();
                        void copyText(`prompt-${prompt.id}`, prompt.content);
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

          {/* Interactive Transcript */}
          {data.lesson.transcript && (
            <section className="rounded-2xl border border-[var(--line)] bg-[var(--surface)] p-5">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <button
                  type="button"
                  onClick={() => setTranscriptOpen((v) => !v)}
                  className="flex items-center gap-2 text-base font-bold text-[var(--ink)]"
                >
                  <FileText className="h-4 w-4 text-[var(--accent)]" />
                  Transcrição ({parsedTranscript.cues.length} trechos)
                </button>
                <div className="flex flex-wrap gap-2">
                  <button
                    type="button"
                    onClick={() => void copyText('transcript', data.lesson.transcript)}
                    className="inline-flex items-center gap-1 rounded-xl border border-[var(--line)] px-3 py-1.5 text-xs font-semibold text-[var(--ink)] hover:border-[var(--accent)]"
                  >
                    <Copy className="h-3.5 w-3.5" /> Copiar tudo
                  </button>
                  <a
                    href={`/aula/${data.lesson.id}/transcricao.txt`}
                    className="inline-flex items-center gap-1 rounded-xl border border-[var(--line)] px-3 py-1.5 text-xs font-semibold text-[var(--ink)] hover:border-[var(--accent)]"
                  >
                    <Download className="h-3.5 w-3.5" /> Baixar TXT
                  </a>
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

          {/* Resources */}
          {(data.lesson.resources.length > 0 || data.lesson.resource_links.length > 0) && (
            <section className="space-y-3 rounded-2xl border border-[var(--line)] bg-[var(--surface)] p-5">
              <h2 className="flex items-center gap-2 text-base font-bold text-[var(--ink)]">
                <Paperclip className="h-4 w-4 text-[var(--accent)]" />
                Recursos &amp; Materiais
              </h2>
              <div className="grid gap-2.5 sm:grid-cols-2">
                {data.lesson.resources.map((res) => (
                  <div
                    key={res.id}
                    className="flex items-center justify-between gap-2 rounded-xl border border-[var(--line)] bg-[var(--bg)] p-3"
                  >
                    <div className="flex min-w-0 items-center gap-2.5">
                      {res.is_image && res.preview_url ? (
                        <button
                          type="button"
                          onClick={() =>
                            setLightboxImage({ url: res.preview_url!, title: res.title })
                          }
                          className="shrink-0 overflow-hidden rounded-lg border border-[var(--line)]"
                        >
                          <img
                            src={res.preview_url}
                            alt={res.title}
                            className="h-10 w-10 object-cover"
                          />
                        </button>
                      ) : (
                        <Paperclip className="h-4 w-4 shrink-0 text-[var(--muted)]" />
                      )}
                      <div className="min-w-0">
                        <span className="block truncate text-xs font-semibold text-[var(--ink)]">
                          {res.title}
                        </span>
                        {res.size_bytes ? (
                          <span className="text-[10px] text-[var(--muted)]">
                            {formatBytes(res.size_bytes)} • FILE
                          </span>
                        ) : null}
                      </div>
                    </div>
                    <a
                      href={res.download_url}
                      download={res.title}
                      className="inline-flex shrink-0 items-center gap-1 rounded-lg bg-[var(--accent-soft)] px-2.5 py-1 text-xs font-semibold text-[var(--accent)]"
                    >
                      <Download className="h-3.5 w-3.5" /> Baixar
                    </a>
                  </div>
                ))}

                {data.lesson.resource_links.map((link, idx) => (
                  <a
                    key={idx}
                    href={link.url}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="flex items-center justify-between gap-2 rounded-xl border border-[var(--line)] bg-[var(--bg)] p-3 text-xs font-semibold text-[var(--accent)] hover:border-[var(--accent)]"
                  >
                    <span className="truncate">{link.title}</span>
                    <ExternalLink className="h-4 w-4 shrink-0" />
                  </a>
                ))}
              </div>
            </section>
          )}

          {/* Interactive Study Tabs: Tarefas, Anotações, Dúvidas */}
          <section className="rounded-2xl border border-[var(--line)] bg-[var(--surface)] p-5">
            <div className="mb-4 flex flex-wrap gap-2 border-b border-[var(--line)] pb-3">
              {data.lesson.tasks_list.length > 0 && (
                <button
                  type="button"
                  onClick={() => setStudyTab('tasks')}
                  className={`inline-flex items-center gap-1.5 rounded-xl px-3.5 py-1.5 text-xs font-semibold ${
                    studyTab === 'tasks'
                      ? 'bg-[var(--accent)] text-white'
                      : 'text-[var(--muted)] hover:bg-[var(--surface-muted)]'
                  }`}
                >
                  Tarefas ({data.study.tasks.length}/{data.lesson.tasks_list.length})
                  <span className="rounded bg-white/20 px-1.5 py-0.5 text-[10px]">+10 XP</span>
                </button>
              )}
              <button
                type="button"
                onClick={() => setStudyTab('notes')}
                className={`rounded-xl px-3.5 py-1.5 text-xs font-semibold ${
                  studyTab === 'notes'
                    ? 'bg-[var(--accent)] text-white'
                    : 'text-[var(--muted)] hover:bg-[var(--surface-muted)]'
                }`}
              >
                Minhas anotações
              </button>
              <button
                type="button"
                onClick={() => setStudyTab('questions')}
                className={`inline-flex items-center gap-1.5 rounded-xl px-3.5 py-1.5 text-xs font-semibold ${
                  studyTab === 'questions'
                    ? 'bg-[var(--accent)] text-white'
                    : 'text-[var(--muted)] hover:bg-[var(--surface-muted)]'
                }`}
              >
                <MessageSquare className="h-3.5 w-3.5" />
                Dúvidas ({data.questions.length})
              </button>
            </div>

            {studyTab === 'tasks' && data.lesson.tasks_list.length > 0 ? (
              <div className="space-y-2">
                {data.lesson.tasks_list.map((task, idx) => {
                  const key = String(idx);
                  const checked = data.study.tasks.includes(key);
                  return (
                    <label
                      key={idx}
                      className="flex cursor-pointer items-center justify-between gap-2.5 rounded-xl border border-[var(--line)] bg-[var(--bg)] px-3.5 py-2.5 text-sm text-[var(--ink)]"
                    >
                      <span className="flex items-center gap-2.5">
                        <input
                          type="checkbox"
                          checked={checked}
                          onChange={(e) => {
                            const next = e.target.checked
                              ? [...data.study.tasks, key]
                              : data.study.tasks.filter((t) => t !== key);
                            void sendStudyAction({ action: 'tasks', tasks: next }, true);
                          }}
                          className="h-4 w-4 accent-[var(--accent)]"
                        />
                        <span className={checked ? 'line-through opacity-65' : ''}>{task}</span>
                      </span>
                      <span className="text-[11px] font-semibold text-[var(--accent)]">+10 XP</span>
                    </label>
                  );
                })}
              </div>
            ) : studyTab === 'notes' ? (
              <div className="space-y-3">
                <textarea
                  rows={5}
                  value={noteDraft}
                  onChange={(e) => setNoteDraft(e.target.value)}
                  placeholder="Suas anotações privadas sobre esta aula..."
                  className="w-full rounded-xl border border-[var(--line)] bg-[var(--bg)] p-3 text-sm text-[var(--ink)] outline-none focus:border-[var(--accent)]"
                />
                <div className="flex flex-wrap gap-2">
                  <button
                    type="button"
                    onClick={async () => {
                      await sendStudyAction({ action: 'notes', note: noteDraft }, true);
                      notify('Anotação salva!', 'success');
                    }}
                    className="rounded-xl bg-[var(--accent)] px-4 py-2 text-xs font-semibold text-white"
                  >
                    Salvar anotação
                  </button>
                  <button
                    type="button"
                    onClick={() => void copyText('note', noteDraft)}
                    className="rounded-xl border border-[var(--line)] px-4 py-2 text-xs font-semibold text-[var(--ink)]"
                  >
                    Copiar anotação
                  </button>
                </div>
              </div>
            ) : (
              <div className="space-y-4">
                <form
                  onSubmit={async (e) => {
                    e.preventDefault();
                    if (!questionDraft.trim()) return;
                    await sendStudyAction({ action: 'question', body: questionDraft }, true);
                    setQuestionDraft('');
                  }}
                  className="space-y-2"
                >
                  <textarea
                    rows={3}
                    required
                    value={questionDraft}
                    onChange={(e) => setQuestionDraft(e.target.value)}
                    placeholder="Registre uma dúvida sobre esta aula..."
                    className="w-full rounded-xl border border-[var(--line)] bg-[var(--bg)] p-3 text-sm text-[var(--ink)]"
                  />
                  <button
                    type="submit"
                    className="rounded-xl bg-[var(--accent)] px-4 py-2 text-xs font-semibold text-white"
                  >
                    Registrar dúvida
                  </button>
                </form>

                <div className="space-y-2">
                  {data.questions.map((q) => (
                    <div
                      key={q.id}
                      className="flex items-center justify-between gap-3 rounded-xl border border-[var(--line)] bg-[var(--bg)] p-3 text-xs"
                    >
                      <span className={q.resolved ? 'line-through opacity-60' : ''}>{q.body}</span>
                      <button
                        type="button"
                        onClick={() =>
                          void sendStudyAction({ action: 'resolve', question_id: q.id }, true)
                        }
                        className="shrink-0 rounded-lg border border-[var(--line)] px-2.5 py-1 font-semibold"
                      >
                        {q.resolved ? 'Reabrir' : 'Marcar resolvida'}
                      </button>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </section>

          {/* Bottom Navigation */}
          <nav className="flex flex-wrap items-center justify-between gap-3 border-t border-[var(--line)] pt-4">
            <div className="flex gap-2">
              {scopedPrevId && (
                <Link
                  to={`/aula/${scopedPrevId}${moduleSuffix}`}
                  className="inline-flex items-center gap-1.5 rounded-xl border border-[var(--line)] bg-[var(--surface)] px-4 py-2 text-xs font-semibold text-[var(--ink)] hover:border-[var(--accent)]"
                >
                  <ArrowLeft className="h-4 w-4" /> Aula anterior
                </Link>
              )}
              <button
                type="button"
                onClick={async () => {
                  await sendStudyAction({ action: 'done' }, true);
                  notify('Aula concluída! +20 XP', 'success');
                }}
                className={`inline-flex items-center gap-1.5 rounded-xl border px-4 py-2 text-xs font-semibold ${
                  data.study.done
                    ? 'border-[var(--success)] bg-emerald-500/15 text-[var(--success)]'
                    : 'border-[var(--line)] bg-[var(--surface)] text-[var(--ink)]'
                }`}
              >
                <CheckCircle2 className="h-4 w-4" />
                {data.study.done ? 'Concluída' : 'Concluir aula'}
              </button>
            </div>

            {scopedNextId && (
              <div className="flex gap-2">
                <button
                  type="button"
                  onClick={async () => {
                    await sendStudyAction({ action: 'next' }, false);
                    navigate(`/aula/${scopedNextId}${moduleSuffix}`);
                  }}
                  className="inline-flex items-center gap-1.5 rounded-xl bg-[var(--accent)] px-4 py-2 text-xs font-semibold text-white hover:bg-[var(--accent-hover)]"
                >
                  Concluir e avançar <ArrowRight className="h-4 w-4" />
                </button>
              </div>
            )}
          </nav>
        </article>

        {/* Sidebar Syllabus */}
        {syllabusOpen && (
          <aside className="h-fit space-y-4 rounded-2xl border border-[var(--line)] bg-[var(--surface)] p-4 lg:sticky lg:top-20 lg:max-h-[calc(100vh-6rem)] lg:overflow-y-auto">
            <div>
              <h2 className="text-base font-bold text-[var(--ink)]">
                {activeModuleId ? data.lesson.section : data.course.title}
              </h2>
              <p className="mt-1 text-[11px] font-bold tracking-wider text-[var(--muted)] uppercase">
                Progresso do módulo
              </p>
              <p className="mt-0.5 text-xs text-[var(--muted)]">
                {completedCount} de {scopedSyllabus.length} aulas concluídas
              </p>
              <div className="mt-2 h-2 w-full overflow-hidden rounded-full bg-[var(--surface-muted)]">
                <div
                  className="h-full bg-[var(--accent)] transition-all"
                  style={{
                    width: `${
                      scopedSyllabus.length ? (completedCount * 100) / scopedSyllabus.length : 0
                    }%`,
                  }}
                />
              </div>
            </div>

            {(data.copilot_modal || data.copilot) && (
              <button
                type="button"
                onClick={() => setCopilotModalOpen(true)}
                className="flex w-full items-center justify-between gap-3 rounded-xl border border-[var(--accent)]/40 bg-[var(--accent-soft)] p-3 text-left transition hover:border-[var(--accent)] hover:brightness-105"
              >
                <div className="flex items-center gap-2.5">
                  <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-[var(--accent)]/20 text-[var(--accent)]">
                    <Sparkles className="h-4 w-4" />
                  </div>
                  <div>
                    <p className="text-xs font-bold tracking-wide text-[var(--ink)] uppercase">
                      Copiloto IA
                    </p>
                    <p className="text-[11px] text-[var(--muted)]">Copie e cole na sua IA</p>
                  </div>
                </div>
                <Copy className="h-4 w-4 shrink-0 text-[var(--accent)]" />
              </button>
            )}

            <div className="space-y-3">
              {Array.from(topicGroups.entries()).map(([groupTitle, items]) => {
                const groupDuration = items.reduce((sum, i) => sum + (i.duration || 0), 0);
                const containsCurrent = items.some((i) => i.id === data.lesson.id);
                return (
                  <details
                    key={groupTitle}
                    open={containsCurrent}
                    className="rounded-xl border border-[var(--line)] bg-[var(--bg)] p-3"
                  >
                    <summary className="cursor-pointer text-xs font-bold tracking-wide text-[var(--ink)] uppercase">
                      <div className="inline-flex w-[calc(100%-1rem)] items-baseline justify-between gap-2">
                        <span>{groupTitle}</span>
                        <span className="shrink-0 font-normal normal-case text-[var(--muted)]">
                          {items.length} {items.length === 1 ? 'aula' : 'aulas'}
                          {groupDuration > 0 ? ` · ${formatDuration(groupDuration)}` : ''}
                        </span>
                      </div>
                    </summary>
                    <div className="mt-2.5 space-y-1">
                      {items.map((item) => {
                        const isCurrent = item.id === data.lesson.id;
                        return (
                          <Link
                            key={item.id}
                            to={`/aula/${item.id}${moduleSuffix}`}
                            className={`flex items-start justify-between gap-2 rounded-lg px-2 py-1.5 text-xs transition ${
                              isCurrent
                                ? 'bg-[var(--accent-soft)] font-bold text-[var(--accent)]'
                                : 'text-[var(--ink)] hover:bg-[var(--surface)]'
                            }`}
                          >
                            <span className="flex items-start gap-2">
                              {item.done ? (
                                <CheckCircle2 className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[var(--success)]" />
                              ) : (
                                <Circle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[var(--muted)]" />
                              )}
                              <span className="min-w-0 flex-1">{item.title}</span>
                            </span>
                            {item.duration > 0 && (
                              <span className="shrink-0 text-[10px] text-[var(--muted)]">
                                {formatDuration(item.duration)}
                              </span>
                            )}
                          </Link>
                        );
                      })}
                    </div>
                  </details>
                );
              })}
            </div>
          </aside>
        )}
      </div>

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
          videoUrl={data.copilot_modal?.video_url}
          onClose={() => setCopilotModalOpen(false)}
        />
      )}
    </div>
  );
}
