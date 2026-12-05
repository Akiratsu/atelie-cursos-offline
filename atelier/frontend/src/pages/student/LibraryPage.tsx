import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  ArrowRight,
  Bookmark,
  ChevronDown,
  Clock,
  FileText,
  History,
  MapPin,
  Play,
  Search,
  Settings,
  Sparkles,
} from 'lucide-react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { apiFetch } from '../../api/client';
import { useAuth } from '../../context/AuthContext';
import type { StudentLibraryResponse } from '../../types';
import { formatDuration } from '../../utils/format';

export function LibraryPage() {
  const { user } = useAuth();
  const { trailId } = useParams();
  const [searchParams, setSearchParams] = useSearchParams();
  const navigate = useNavigate();
  const searchInputRef = useRef<HTMLInputElement>(null);

  const mode = searchParams.get('ver') || '';
  const queryTerm = searchParams.get('q') || '';
  const formationParam = searchParams.get('formacao') || '';

  const [searchDraft, setSearchDraft] = useState(queryTerm);
  const [data, setData] = useState<StudentLibraryResponse | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    setSearchDraft(queryTerm);
  }, [queryTerm]);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        searchInputRef.current?.focus();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);

  const loadLibrary = useCallback(async () => {
    setLoading(true);
    try {
      const params = new URLSearchParams();
      if (trailId) params.set('trail_id', trailId);
      if (formationParam) params.set('formation_id', formationParam);
      if (mode) params.set('ver', mode);
      if (queryTerm) params.set('q', queryTerm);
      const res = await apiFetch<StudentLibraryResponse>(
        `/api/student/library?${params.toString()}`,
      );
      setData(res);
    } finally {
      setLoading(false);
    }
  }, [trailId, formationParam, mode, queryTerm]);

  useEffect(() => {
    void loadLibrary();
  }, [loadLibrary]);

  const handleSearch = (e: React.FormEvent) => {
    e.preventDefault();
    const next = new URLSearchParams(searchParams);
    if (searchDraft.trim()) next.set('q', searchDraft.trim());
    else next.delete('q');
    setSearchParams(next);
  };

  if (loading && !data) {
    return (
      <div className="mx-auto max-w-[1500px] p-10 text-center text-sm text-[var(--muted)]">
        Carregando biblioteca...
      </div>
    );
  }

  if (!data) return null;

  // Group courses by trail -> trail_sections
  const trailGroups: Array<{
    trailId: number;
    trailTitle: string;
    sections: Array<{
      sectionKey: string;
      sectionTitle: string | null;
      courses: StudentLibraryResponse['courses'];
    }>;
  }> = [];

  for (const course of data.courses) {
    let tGroup = trailGroups.find((g) => g.trailId === course.trail_id);
    if (!tGroup) {
      tGroup = { trailId: course.trail_id, trailTitle: course.trail_title, sections: [] };
      trailGroups.push(tGroup);
    }
    const secKey = course.trail_section_id ? `sec-${course.trail_section_id}` : 'direct';
    let sGroup = tGroup.sections.find((s) => s.sectionKey === secKey);
    if (!sGroup) {
      sGroup = {
        sectionKey: secKey,
        sectionTitle: course.section_title,
        courses: [],
      };
      tGroup.sections.push(sGroup);
    }
    sGroup.courses.push(course);
  }

  const renderCourseCard = (course: StudentLibraryResponse['courses'][number]) => {
    const pct = course.total > 0 ? Math.round((course.done * 100) / course.total) : 0;
    const courseHref =
      course.should_show_modules === false && course.resume_lesson_id
        ? `/aula/${course.resume_lesson_id}`
        : `/curso/${course.id}`;
    return (
      <Link
        key={course.id}
        to={courseHref}
        className="group relative flex aspect-[607/1080] flex-col justify-end overflow-hidden rounded-2xl border border-[var(--line)] bg-gradient-to-br from-[#2a2457] via-[#1b173c] to-[#0f0d24] text-white shadow-sm transition hover:-translate-y-1 hover:border-[var(--accent)] hover:shadow-xl"
      >
        {course.cover_url ? (
          <img
            src={course.cover_url}
            alt={course.cover_alt}
            loading="lazy"
            className="absolute inset-0 h-full w-full object-cover transition duration-300 group-hover:scale-105"
          />
        ) : (
          <div className="absolute inset-0 flex items-center justify-center text-5xl text-white/25">
            ✎
          </div>
        )}
        <div className="absolute inset-0 bg-gradient-to-t from-black/95 via-black/45 to-transparent" />
        <div className="relative z-10 space-y-2 p-3.5">
          {(course.level || course.badge) && (
            <div className="flex flex-wrap gap-1.5 text-[10px] font-bold">
              {course.level && (
                <span
                  className={`rounded-md px-1.5 py-0.5 ${
                    course.level === 'Iniciante'
                      ? 'bg-emerald-500/85 text-white'
                      : course.level === 'Intermediário'
                        ? 'bg-amber-500/85 text-white'
                        : 'bg-purple-500/85 text-white'
                  }`}
                >
                  {course.level}
                </span>
              )}
              {course.badge && (
                <span className="rounded-md bg-[var(--accent)]/90 px-1.5 py-0.5 text-white">
                  {course.badge}
                </span>
              )}
            </div>
          )}
          <h3 className="line-clamp-2 text-sm font-bold leading-snug">{course.title}</h3>
          {course.description && (
            <p className="line-clamp-2 text-[11px] leading-snug text-white/75">
              {course.description}
            </p>
          )}
          <div className="flex flex-wrap gap-1.5 text-[10px] text-white/85">
            {course.modules > 1 && (
              <span className="rounded-md bg-white/15 px-1.5 py-0.5 backdrop-blur-xs">
                {course.modules} sessões
              </span>
            )}
            <span className="rounded-md bg-white/15 px-1.5 py-0.5 backdrop-blur-xs">
              {course.total} {course.total === 1 ? 'aula' : 'aulas'}
            </span>
            {course.duration > 0 && (
              <span className="inline-flex items-center gap-0.5 rounded-md bg-white/15 px-1.5 py-0.5 backdrop-blur-xs">
                <Clock className="h-2.5 w-2.5" />
                {formatDuration(course.duration)}
              </span>
            )}
          </div>
          {course.done > 0 && (
            <div className="h-1.5 w-full overflow-hidden rounded-full bg-white/20">
              <div className="h-full bg-[var(--accent)]" style={{ width: `${pct}%` }} />
            </div>
          )}
          <div className="pt-0.5">
            <span className="inline-flex items-center gap-1 rounded-lg bg-[var(--accent)] px-2.5 py-1 text-[11px] font-bold text-white shadow-xs transition group-hover:bg-[var(--accent-hover)]">
              <Play className="h-3 w-3 fill-current" />
              Acessar
              <ArrowRight className="h-3 w-3" />
            </span>
          </div>
        </div>
      </Link>
    );
  };

  return (
    <div className="mx-auto max-w-[1500px] space-y-6 px-4 py-6 sm:px-6">
      {/* Top Toolbar: Formation Selector + Active Trail Pill + Filter Pills + Search */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2">
          {data.formations.length > 0 && !trailId && (
            <select
              value={data.current_formation?.id || ''}
              onChange={(e) => {
                const next = new URLSearchParams(searchParams);
                next.set('formacao', e.target.value);
                setSearchParams(next);
              }}
              aria-label="Selecionar formação"
              className="rounded-xl border border-[var(--line)] bg-[var(--surface)] px-3.5 py-2 text-sm font-semibold text-[var(--ink)] outline-none focus:border-[var(--accent)]"
            >
              {data.formations.map((f) => (
                <option key={f.id} value={f.id}>
                  {f.title}
                </option>
              ))}
            </select>
          )}

          {data.trails.length > 0 && !trailId && (
            <div className="inline-flex items-center gap-1.5 rounded-xl border border-[var(--line)] bg-[var(--surface)] px-3 py-1.5 text-xs">
              <MapPin className="h-3.5 w-3.5 text-[var(--accent)]" />
              <span className="text-[var(--muted)]">Trilha:</span>
              <select
                value=""
                onChange={(e) => {
                  if (e.target.value) navigate(`/trilha/${e.target.value}`);
                }}
                aria-label="Ir para trilha"
                className="bg-transparent font-semibold text-[var(--ink)] outline-none"
              >
                <option value="">Todas ({data.trails.length})</option>
                {data.trails.map((t) => (
                  <option key={t.id} value={t.id}>
                    {t.title}
                  </option>
                ))}
              </select>
            </div>
          )}

          {trailId && data.trail_page && (
            <Link
              to={`/?formacao=${data.trail_page.formation}`}
              className="rounded-xl border border-[var(--line)] bg-[var(--surface)] px-3.5 py-2 text-xs font-semibold text-[var(--ink)] hover:border-[var(--accent)]"
            >
              ← Voltar à formação
            </Link>
          )}

          <div className="flex flex-wrap gap-1 rounded-xl border border-[var(--line)] bg-[var(--surface)] p-1">
            {[
              { key: '', label: 'Catálogo', icon: Sparkles },
              { key: 'favoritos', label: 'Favoritos', icon: Bookmark },
              { key: 'historico', label: 'Histórico', icon: History },
              { key: 'anotacoes', label: 'Anotações', icon: FileText },
            ].map((tab) => {
              const Icon = tab.icon;
              const active = mode === tab.key;
              return (
                <button
                  key={tab.key || 'all'}
                  type="button"
                  onClick={() => {
                    const next = new URLSearchParams(searchParams);
                    if (tab.key) next.set('ver', tab.key);
                    else next.delete('ver');
                    setSearchParams(next);
                  }}
                  className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-semibold transition ${
                    active
                      ? 'bg-[var(--accent)] text-white'
                      : 'text-[var(--muted)] hover:text-[var(--ink)]'
                  }`}
                >
                  <Icon className="h-3.5 w-3.5" />
                  {tab.label}
                </button>
              );
            })}
          </div>
        </div>

        <form onSubmit={handleSearch} className="flex w-full max-w-sm items-center gap-2">
          <div className="relative flex-1">
            <Search className="pointer-events-none absolute top-1/2 left-3 h-4 w-4 -translate-y-1/2 text-[var(--muted)]" />
            <input
              ref={searchInputRef}
              type="search"
              value={searchDraft}
              onChange={(e) => setSearchDraft(e.target.value)}
              placeholder="Buscar aulas ou cursos (Ctrl+K)..."
              className="w-full rounded-xl border border-[var(--line)] bg-[var(--surface)] py-2 pr-3 pl-9 text-sm text-[var(--ink)] outline-none focus:border-[var(--accent)]"
            />
          </div>
          <button
            type="submit"
            className="rounded-xl border border-[var(--line)] bg-[var(--surface)] px-3.5 py-2 text-xs font-semibold text-[var(--ink)] hover:border-[var(--accent)]"
          >
            Buscar
          </button>
        </form>
      </div>

      {/* Filtered Results View */}
      {(mode || queryTerm) && (
        <section className="rounded-2xl border border-[var(--line)] bg-[var(--surface)] p-5">
          <h2 className="mb-3 text-lg font-bold text-[var(--ink)]">
            {mode === 'favoritos'
              ? 'Aulas Favoritas'
              : mode === 'historico'
                ? 'Histórico Recente'
                : mode === 'anotacoes'
                  ? 'Minhas Anotações'
                  : `Resultados para "${queryTerm}"`}
          </h2>
          {data.filtered_lessons.length === 0 ? (
            <p className="py-6 text-sm text-[var(--muted)]">Nenhuma aula encontrada.</p>
          ) : (
            <div className="divide-y divide-[var(--line)]">
              {data.filtered_lessons.map((item) => (
                <Link
                  key={item.id}
                  to={`/aula/${item.id}`}
                  className="block py-3 transition hover:bg-[var(--surface-muted)]/40"
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-sm font-semibold text-[var(--accent)]">{item.title}</span>
                    <span className="text-xs text-[var(--muted)]">{item.course}</span>
                  </div>
                  {mode === 'anotacoes' && item.note && (
                    <p className="mt-1 line-clamp-2 text-xs text-[var(--muted)]">{item.note}</p>
                  )}
                </Link>
              ))}
            </div>
          )}
        </section>
      )}

      {/* Main Catalog View */}
      {!mode && !queryTerm && (
        <>
          {data.resume && !trailId && (
            <section className="flex flex-wrap items-center justify-between gap-4 rounded-2xl border border-[var(--accent)]/35 bg-[var(--accent-soft)] p-6">
              <div>
                <span className="text-[11px] font-bold uppercase tracking-widest text-[var(--accent)]">
                  Continue assistindo
                </span>
                <h2
                  className="mt-1 text-2xl font-bold text-[var(--ink)]"
                  style={{ fontFamily: 'var(--font-serif)' }}
                >
                  {data.resume.title}
                </h2>
                <p className="text-sm text-[var(--muted)]">{data.resume.course}</p>
              </div>
              <Link
                to={`/aula/${data.resume.id}`}
                className="inline-flex items-center gap-2 rounded-xl bg-[var(--accent)] px-5 py-2.5 text-sm font-semibold text-white shadow-sm hover:bg-[var(--accent-hover)]"
              >
                <Play className="h-4 w-4 fill-current" />
                Retomar aula
              </Link>
            </section>
          )}

          {data.trails.length > 0 && !trailId && (
            <section className="space-y-3">
              <h2 className="text-sm font-bold uppercase tracking-wider text-[var(--muted)]">
                Trilhas da Formação
              </h2>
              <div className="grid gap-4 sm:grid-cols-2 md:grid-cols-3 lg:grid-cols-4">
                {data.trails.map((trail) => (
                  <Link
                    key={trail.id}
                    to={`/trilha/${trail.id}`}
                    className="group relative flex aspect-video items-end overflow-hidden rounded-2xl border border-[var(--line)] bg-gradient-to-br from-[#2b265d] to-[#131129] p-4 text-white shadow-sm transition hover:border-[var(--accent)]"
                  >
                    {trail.cover_url && (
                      <img
                        src={trail.cover_url}
                        alt={trail.title}
                        className="absolute inset-0 h-full w-full object-cover transition duration-300 group-hover:scale-105"
                      />
                    )}
                    <div className="absolute inset-0 bg-gradient-to-t from-black/85 via-black/30 to-transparent" />
                    <span className="relative z-10 text-base font-bold">{trail.title}</span>
                  </Link>
                ))}
              </div>
            </section>
          )}

          {trailGroups.length === 0 ? (
            <div className="rounded-2xl border border-dashed border-[var(--line)] bg-[var(--surface)] p-12 text-center">
              <h3 className="text-lg font-bold text-[var(--ink)]">Sua biblioteca está vazia</h3>
              <p className="mt-1 text-sm text-[var(--muted)]">
                {user?.role === 'root'
                  ? 'Acesse o Admin Studio para criar formações, trilhas, cursos e enviar vídeos.'
                  : 'Aguarde a liberação dos cursos pelo administrador.'}
              </p>
              {user?.role === 'root' && (
                <Link
                  to="/admin"
                  className="mt-4 inline-flex items-center gap-2 rounded-xl bg-[var(--accent)] px-4 py-2 text-sm font-semibold text-white"
                >
                  <Settings className="h-4 w-4" />
                  Abrir Admin Studio
                </Link>
              )}
            </div>
          ) : (
            <div className="space-y-9">
              {trailGroups.map((group) => (
                <section key={group.trailId} className="space-y-5">
                  <div className="flex items-center justify-between gap-3 border-b border-[var(--line)] pb-2">
                    <h2
                      className="text-xl font-bold text-[var(--ink)]"
                      style={{ fontFamily: 'var(--font-serif)' }}
                    >
                      {group.trailTitle}
                    </h2>
                    {!trailId && (
                      <Link
                        to={`/trilha/${group.trailId}`}
                        className="text-xs font-semibold text-[var(--accent)] hover:underline"
                      >
                        Ver todos →
                      </Link>
                    )}
                  </div>

                  {group.sections.map((section) =>
                    section.sectionTitle ? (
                      <details key={section.sectionKey} open className="group space-y-3">
                        <summary className="flex cursor-pointer list-none items-center gap-2 text-base font-bold text-[var(--ink)]">
                          <ChevronDown className="h-4 w-4 text-[var(--accent)] transition group-open:rotate-0 -rotate-90" />
                          <span>{section.sectionTitle}</span>
                          <span className="text-xs font-normal text-[var(--muted)]">
                            ({section.courses.length})
                          </span>
                        </summary>
                        <div className="grid grid-cols-2 gap-4 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 xl:grid-cols-6">
                          {section.courses.map(renderCourseCard)}
                        </div>
                      </details>
                    ) : (
                      <div
                        key={section.sectionKey}
                        className="grid grid-cols-2 gap-4 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 xl:grid-cols-6"
                      >
                        {section.courses.map(renderCourseCard)}
                      </div>
                    ),
                  )}
                </section>
              ))}
            </div>
          )}
        </>
      )}
    </div>
  );
}
