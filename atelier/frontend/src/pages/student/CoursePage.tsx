import { useEffect, useState } from 'react';
import {
  ArrowLeft,
  CheckCircle2,
  ChevronRight,
  Circle,
  Clock,
  Layers,
  ListChecks,
  Play,
  Settings,
  Sparkles,
} from 'lucide-react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { apiFetch } from '../../api/client';
import { CopilotModal } from '../../components/CopilotModal';
import { useAuth } from '../../context/AuthContext';
import { formatDuration } from '../../utils/format';

interface ModuleCardData {
  id: number;
  title: string;
  description: string;
  cover_url: string | null;
  lesson_count: number;
  topic_count?: number;
  completed_count: number;
  duration: number;
  resume_lesson_id: number | null;
  copilot: string;
  copilot_subtitle: string;
  copilot_video_url: string | null;
}

interface StudentCourseData {
  course: {
    id: number;
    title: string;
    description: string;
    direct: boolean;
    display_mode: 'auto' | 'direct' | 'modules';
    should_show_modules: boolean;
    cover_alt: string;
    horizontal_cover_url: string | null;
    copilot: string;
    copilot_subtitle: string;
    copilot_video_url: string | null;
  };
  trail: { id: number; title: string; position: number; kind?: 'catalog' | 'trilha' };
  formation: { id: number; title: string };
  resume_lesson_id: number | null;
  resume_lesson_title: string | null;
  resume_module_id: number | null;
  resume_module_title: string | null;
  completed: number;
  started: boolean;
  modules: ModuleCardData[];
  lessons: Array<{
    id: number;
    title: string;
    module_id: number;
    module_title: string;
    topic?: string;
    duration: number;
    done: boolean;
  }>;
}

export function CoursePage() {
  const { user } = useAuth();
  const { courseId } = useParams();
  const [searchParams, setSearchParams] = useSearchParams();
  const navigate = useNavigate();
  const [data, setData] = useState<StudentCourseData | null>(null);
  const [loading, setLoading] = useState(true);
  const [copilotOpen, setCopilotOpen] = useState(false);
  const [activeTab, setActiveTab] = useState<'sessoes' | 'aulas'>('sessoes');

  const selectedModuleId = Number(searchParams.get('modulo')) || null;

  useEffect(() => {
    setLoading(true);
    setActiveTab('sessoes');
    void apiFetch<StudentCourseData>(`/api/student/courses/${courseId}`)
      .then((res) => {
        // Direct flow: if single module (in auto) or direct mode, open straight to the lesson
        if (
          !res.course.should_show_modules &&
          res.resume_lesson_id &&
          searchParams.get('indice') !== '1' &&
          !searchParams.get('modulo')
        ) {
          navigate(`/aula/${res.resume_lesson_id}`, { replace: true });
          return;
        }
        setData(res);
      })
      .finally(() => setLoading(false));
  }, [courseId, searchParams, navigate]);

  if (loading || !data) {
    return (
      <div className="mx-auto max-w-6xl p-10 text-center text-sm text-[var(--muted)]">
        Carregando curso...
      </div>
    );
  }

  const activeModule = selectedModuleId
    ? data.modules.find((m) => m.id === selectedModuleId) || null
    : null;

  const visibleLessons = activeModule
    ? data.lessons.filter((l) => l.module_id === activeModule.id)
    : data.lessons;

  const activeCopilot = activeModule?.copilot
    ? {
        title: activeModule.title,
        subtitle: activeModule.copilot_subtitle || data.course.copilot_subtitle,
        prompt: activeModule.copilot,
        videoUrl: activeModule.copilot_video_url || data.course.copilot_video_url,
      }
    : data.course.copilot
      ? {
          title: data.course.title,
          subtitle: data.course.copilot_subtitle,
          prompt: data.course.copilot,
          videoUrl: data.course.copilot_video_url,
        }
      : null;

  return (
    <div className="mx-auto max-w-6xl space-y-6 px-4 py-6 sm:px-6">
      {/* Top Back + Breadcrumb */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-3">
          {activeModule ? (
            <button
              type="button"
              onClick={() => setSearchParams({})}
              className="inline-flex items-center gap-1.5 text-xs font-semibold text-[var(--muted)] hover:text-[var(--accent)]"
            >
              <ArrowLeft className="h-3.5 w-3.5" /> Voltar para sessões
            </button>
          ) : (
            <Link
              to={
                data.trail.kind === 'trilha'
                  ? `/trilha/${data.trail.id}`
                  : `/?formacao=${data.formation.id}`
              }
              className="inline-flex items-center gap-1.5 text-xs font-semibold text-[var(--muted)] hover:text-[var(--accent)]"
            >
              <ArrowLeft className="h-3.5 w-3.5" /> Voltar
            </Link>
          )}

          <span className="text-[var(--line)]">•</span>

          <nav className="flex flex-wrap items-center gap-1.5 text-xs text-[var(--muted)]">
            <Link to={`/?formacao=${data.formation.id}`} className="hover:text-[var(--accent)]">
              {data.formation.title}
            </Link>
            <ChevronRight className="h-3.5 w-3.5" />
            <Link
              to={
                data.trail.kind === 'trilha'
                  ? `/trilha/${data.trail.id}`
                  : `/?formacao=${data.formation.id}`
              }
              className="hover:text-[var(--accent)]"
            >
              {data.trail.title}
            </Link>
          </nav>
        </div>

        <div className="flex items-center gap-2">
          {activeCopilot && (
            <button
              type="button"
              onClick={() => setCopilotOpen(true)}
              className="inline-flex items-center gap-1.5 rounded-xl bg-[var(--accent-soft)] px-3.5 py-1.5 text-xs font-semibold text-[var(--accent)] hover:bg-[var(--accent)] hover:text-white"
            >
              <Sparkles className="h-3.5 w-3.5" /> Copiloto IA
            </button>
          )}
          {user?.role === 'root' && (
            <Link
              to={`/admin?curso=${data.course.id}`}
              className="inline-flex items-center gap-1.5 rounded-xl border border-[var(--line)] bg-[var(--surface)] px-3 py-1.5 text-xs font-semibold text-[var(--ink)] hover:border-[var(--accent)]"
            >
              <Settings className="h-3.5 w-3.5" /> Editar no Admin
            </Link>
          )}
        </div>
      </div>

      {/* Course / Module Heading */}
      <div>
        <h1
          className="text-2xl font-bold text-[var(--ink)] sm:text-3xl"
          style={{ fontFamily: 'var(--font-serif)' }}
        >
          {activeModule ? activeModule.title : data.course.title}
        </h1>
        {!activeModule && data.course.description && (
          <p className="mt-1.5 max-w-3xl text-sm text-[var(--muted)]">{data.course.description}</p>
        )}
      </div>

      {/* Continue Assistindo Banner */}
      {(activeModule ? activeModule.resume_lesson_id : data.resume_lesson_id) && (
        <section className="space-y-2.5">
          <h2 className="text-sm font-bold text-[var(--ink)]">Continue assistindo</h2>
          <div className="flex flex-wrap items-center justify-between gap-4 rounded-2xl border border-[var(--line)] bg-[var(--surface)] p-5">
            <div className="flex items-center gap-4">
              <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-[var(--accent-soft)] text-[var(--accent)]">
                <Play className="ml-0.5 h-5 w-5 fill-current" />
              </div>
              <div>
                <p className="text-sm font-bold text-[var(--ink)]">
                  {activeModule ? activeModule.title : data.resume_lesson_title || data.course.title}
                </p>
                <p className="text-xs text-[var(--muted)]">
                  {activeModule
                    ? `${activeModule.completed_count} de ${activeModule.lesson_count} aulas concluídas`
                    : `${data.resume_module_title || data.course.title} • ${data.completed} de ${data.lessons.length} aulas concluídas`}
                </p>
              </div>
            </div>
            <Link
              to={`/aula/${
                activeModule ? activeModule.resume_lesson_id : data.resume_lesson_id
              }${
                activeModule
                  ? `?modulo=${activeModule.id}`
                  : data.course.should_show_modules && data.resume_module_id
                    ? `?modulo=${data.resume_module_id}`
                    : ''
              }`}
              className="inline-flex items-center gap-2 rounded-xl bg-[var(--accent)] px-5 py-2.5 text-xs font-bold text-white hover:bg-[var(--accent-hover)]"
            >
              <Play className="h-3.5 w-3.5 fill-current" />
              {data.started ? 'Continuar' : 'Começar'}
            </Link>
          </div>
        </section>
      )}

      {/* Aba de Sessões vs Lista Geral (quando há 2+ sessões ou modo sessões ativo) */}
      {data.course.should_show_modules && !activeModule ? (
        <section className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[var(--line)] pb-3">
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => setActiveTab('sessoes')}
                className={`inline-flex items-center gap-1.5 rounded-xl px-4 py-2 text-xs font-bold transition ${
                  activeTab === 'sessoes'
                    ? 'bg-[var(--accent)] text-white shadow-xs'
                    : 'border border-[var(--line)] bg-[var(--surface)] text-[var(--muted)] hover:text-[var(--ink)]'
                }`}
              >
                <Layers className="h-3.5 w-3.5" />
                Sessões ({data.modules.length})
              </button>
              <button
                type="button"
                onClick={() => setActiveTab('aulas')}
                className={`inline-flex items-center gap-1.5 rounded-xl px-4 py-2 text-xs font-bold transition ${
                  activeTab === 'aulas'
                    ? 'bg-[var(--accent)] text-white shadow-xs'
                    : 'border border-[var(--line)] bg-[var(--surface)] text-[var(--muted)] hover:text-[var(--ink)]'
                }`}
              >
                <ListChecks className="h-3.5 w-3.5" />
                Todas as aulas ({data.lessons.length})
              </button>
            </div>
            <p className="text-xs text-[var(--muted)]">
              Escolha uma sessão abaixo para abrir o player com seus módulos internos
            </p>
          </div>

          {activeTab === 'sessoes' ? (
            <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
              {data.modules.map((mod, idx) => {
                const pct = mod.lesson_count
                  ? Math.round((mod.completed_count * 100) / mod.lesson_count)
                  : 0;
                return (
                  <button
                    key={mod.id}
                    type="button"
                    onClick={() => {
                      if (mod.resume_lesson_id) {
                        navigate(`/aula/${mod.resume_lesson_id}?modulo=${mod.id}`);
                      } else {
                        setSearchParams({ modulo: String(mod.id) });
                      }
                    }}
                    className="group flex flex-col overflow-hidden rounded-2xl border border-[var(--line)] bg-[var(--surface)] text-left shadow-sm transition hover:-translate-y-0.5 hover:border-[var(--accent)] hover:shadow-xl"
                  >
                    <div className="relative aspect-video w-full overflow-hidden bg-gradient-to-br from-[#23204a] via-[#171534] to-[#0f0e22]">
                      {(mod.cover_url || data.course.horizontal_cover_url) && (
                        <img
                          src={mod.cover_url || data.course.horizontal_cover_url!}
                          alt={mod.title}
                          className="h-full w-full object-cover transition duration-300 group-hover:scale-105"
                        />
                      )}
                      <div className="absolute inset-0 bg-gradient-to-t from-black/75 via-transparent to-transparent" />
                      <span className="absolute bottom-2 left-3 text-[11px] font-semibold text-white/85">
                        Sessão {idx + 1}
                      </span>
                    </div>

                    <div className="flex flex-1 flex-col justify-between space-y-3 p-4">
                      <div>
                        <h3 className="line-clamp-2 text-sm font-bold text-[var(--ink)] group-hover:text-[var(--accent)]">
                          {mod.title}
                        </h3>
                        {mod.description && (
                          <p className="mt-1 line-clamp-2 text-xs text-[var(--muted)]">
                            {mod.description}
                          </p>
                        )}
                      </div>

                      <div className="space-y-2">
                        {mod.completed_count > 0 && (
                          <div className="h-1 w-full overflow-hidden rounded-full bg-[var(--surface-muted)]">
                            <div
                              className="h-full bg-[var(--accent)]"
                              style={{ width: `${pct}%` }}
                            />
                          </div>
                        )}
                        <div className="flex flex-wrap items-center justify-between gap-1 text-xs">
                          <span className="font-semibold text-[var(--accent)]">Acessar →</span>
                          <span className="flex flex-wrap items-center gap-2 text-[var(--muted)]">
                            {Boolean(mod.topic_count && mod.topic_count > 0) && (
                              <span>
                                {mod.topic_count}{' '}
                                {mod.topic_count === 1 ? 'módulo interno' : 'módulos internos'}
                              </span>
                            )}
                            <span>
                              {mod.lesson_count} {mod.lesson_count === 1 ? 'aula' : 'aulas'}
                            </span>
                            {mod.duration > 0 && (
                              <span className="inline-flex items-center gap-0.5">
                                <Clock className="h-3 w-3" />
                                {formatDuration(mod.duration)}
                              </span>
                            )}
                          </span>
                        </div>
                      </div>
                    </div>
                  </button>
                );
              })}
            </div>
          ) : (
            <div className="space-y-3 rounded-2xl border border-[var(--line)] bg-[var(--surface)] p-5">
              {data.modules.map((mod, mIdx) => {
                const modLessons = data.lessons.filter((l) => l.module_id === mod.id);
                return (
                  <div key={mod.id} className="space-y-1.5 border-b border-[var(--line)] pb-3 last:border-0 last:pb-0">
                    <div className="flex items-center justify-between">
                      <h3 className="text-xs font-bold tracking-wider text-[var(--accent)] uppercase">
                        Sessão {mIdx + 1}: {mod.title}
                      </h3>
                      <span className="text-xs text-[var(--muted)]">{modLessons.length} aulas</span>
                    </div>
                    <div className="divide-y divide-[var(--line)]/60">
                      {modLessons.map((lesson, idx) => (
                        <Link
                          key={lesson.id}
                          to={`/aula/${lesson.id}?modulo=${mod.id}`}
                          className="flex items-center justify-between gap-3 py-2 text-sm transition hover:text-[var(--accent)]"
                        >
                          <span className="flex min-w-0 items-center gap-2.5">
                            {lesson.done ? (
                              <CheckCircle2 className="h-4 w-4 shrink-0 text-[var(--success)]" />
                            ) : (
                              <Circle className="h-4 w-4 shrink-0 text-[var(--muted)]" />
                            )}
                            <span className="truncate font-medium">
                              <span className="mr-1.5 text-xs text-[var(--muted)]">{idx + 1}.</span>
                              {lesson.title}
                            </span>
                            {lesson.topic && (
                              <span className="shrink-0 rounded bg-[var(--surface-muted)] px-1.5 py-0.5 text-[10px] font-semibold text-[var(--muted)]">
                                {lesson.topic}
                              </span>
                            )}
                          </span>
                          {lesson.duration > 0 && (
                            <span className="shrink-0 text-xs text-[var(--muted)]">
                              {formatDuration(lesson.duration)}
                            </span>
                          )}
                        </Link>
                      ))}
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </section>
      ) : (
        /* Lessons List inside selected Module or single-module view */
        <section className="rounded-2xl border border-[var(--line)] bg-[var(--surface)] p-5">
          <h2 className="mb-3 text-base font-bold text-[var(--ink)]">
            {activeModule ? 'Aulas da Sessão' : 'Aulas do Curso'}
          </h2>
          <div className="divide-y divide-[var(--line)]">
            {visibleLessons.map((lesson, idx) => (
              <Link
                key={lesson.id}
                to={`/aula/${lesson.id}${activeModule ? `?modulo=${activeModule.id}` : ''}`}
                className="flex items-center justify-between gap-3 py-3 text-sm transition hover:text-[var(--accent)]"
              >
                <span className="flex items-center gap-3">
                  {lesson.done ? (
                    <CheckCircle2 className="h-4 w-4 shrink-0 text-[var(--success)]" />
                  ) : (
                    <Circle className="h-4 w-4 shrink-0 text-[var(--muted)]" />
                  )}
                  <span className="font-medium">
                    <span className="mr-2 text-xs text-[var(--muted)]">{idx + 1}.</span>
                    {lesson.title}
                  </span>
                </span>
                {lesson.duration > 0 && (
                  <span className="text-xs text-[var(--muted)]">
                    {formatDuration(lesson.duration)}
                  </span>
                )}
              </Link>
            ))}
            {visibleLessons.length === 0 && (
              <p className="py-6 text-center text-xs text-[var(--muted)]">
                Nenhuma aula cadastrada neste módulo ainda.
              </p>
            )}
          </div>
        </section>
      )}

      {activeCopilot && (
        <CopilotModal
          open={copilotOpen}
          title={activeCopilot.title}
          subtitle={activeCopilot.subtitle}
          prompt={activeCopilot.prompt}
          videoUrl={activeCopilot.videoUrl}
          onClose={() => setCopilotOpen(false)}
        />
      )}
    </div>
  );
}
