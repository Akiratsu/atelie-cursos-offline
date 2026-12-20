import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  ArrowLeft,
  ArrowRight,
  Bookmark,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  FileText,
  History,
  Lock,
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

interface CourseCarouselRowProps {
  title: string;
  courses: StudentLibraryResponse['courses'];
  collapsed: boolean;
  viewAllTo: string;
  onToggleCollapse: () => void;
  renderCard: (
    course: StudentLibraryResponse['courses'][number],
    inCarousel: boolean,
  ) => React.ReactNode;
}

function CourseCarouselRow({
  title,
  courses,
  collapsed,
  viewAllTo,
  onToggleCollapse,
  renderCard,
}: CourseCarouselRowProps) {
  const scrollRef = useRef<HTMLDivElement>(null);
  const [canLeft, setCanLeft] = useState(false);
  const [canRight, setCanRight] = useState(false);

  const updateScrollArrows = useCallback(() => {
    const el = scrollRef.current;
    if (!el || collapsed) {
      setCanLeft(false);
      setCanRight(false);
      return;
    }
    setCanLeft(el.scrollLeft > 8);
    setCanRight(el.scrollLeft + el.clientWidth < el.scrollWidth - 8);
  }, [collapsed]);

  useEffect(() => {
    updateScrollArrows();
    const el = scrollRef.current;
    if (!el) return;
    const ro = new ResizeObserver(() => updateScrollArrows());
    ro.observe(el);
    window.addEventListener('resize', updateScrollArrows);
    return () => {
      ro.disconnect();
      window.removeEventListener('resize', updateScrollArrows);
    };
  }, [updateScrollArrows, courses.length]);

  const scrollByStep = (direction: -1 | 1) => {
    const el = scrollRef.current;
    if (!el) return;
    const step = Math.max(480, el.clientWidth * 0.72);
    el.scrollBy({ left: direction * step, behavior: 'smooth' });
  };

  return (
    <div className="group/section border-t border-[var(--line)] pt-6 pb-8 first:border-t-0 first:pt-0">
      <div className="relative z-20 mb-2 flex items-center gap-3">
        <button
          type="button"
          onClick={onToggleCollapse}
          aria-expanded={!collapsed}
          aria-label={collapsed ? `Expandir ${title}` : `Recolher ${title}`}
          className="inline-flex cursor-pointer items-center gap-2 rounded-lg py-1 pr-2 text-left transition hover:text-[var(--accent)]"
        >
          <ChevronDown
            className={`h-5 w-5 shrink-0 text-[var(--muted)] transition-transform duration-200 ease-out ${
              collapsed ? '-rotate-90' : ''
            }`}
          />
          <h2 className="text-xl font-semibold text-[var(--ink)] md:text-2xl">{title}</h2>
        </button>

        {courses.length > 0 && (
          <Link
            to={viewAllTo}
            aria-label={`Ver tudo de ${title}`}
            className={`inline-flex items-center gap-1 rounded-md px-2.5 py-1 text-[11px] font-bold tracking-wider text-[var(--muted)] uppercase transition-all duration-200 hover:bg-[var(--accent-soft)] hover:text-[var(--accent)] ${
              collapsed
                ? 'opacity-100 translate-x-0'
                : 'opacity-100 md:opacity-0 md:-translate-x-1 md:group-hover/section:opacity-100 md:group-hover/section:translate-x-0'
            }`}
          >
            <ChevronRight className="h-3.5 w-3.5" />
            VER TUDO
          </Link>
        )}
      </div>

      {!collapsed && (
        <div className="relative overflow-visible">
          {canLeft && (
            <button
              type="button"
              onClick={() => scrollByStep(-1)}
              aria-label="Scroll left"
              className="absolute top-1/2 left-3 z-[100] flex h-10 w-10 -translate-y-1/2 items-center justify-center rounded-md border-2 border-[var(--line)] bg-[var(--surface)]/95 text-[var(--ink)] shadow-lg backdrop-blur-sm transition hover:bg-[var(--surface)] hover:text-[var(--accent)] md:left-6"
            >
              <ChevronLeft className="h-4 w-4" />
            </button>
          )}

          <div
            ref={scrollRef}
            onScroll={updateScrollArrows}
            className="flex gap-6 overflow-x-auto scroll-smooth pt-5 pr-1 pb-6 pl-1 [scrollbar-width:none] sm:pr-2 sm:pl-2 md:pr-5 md:pl-5 [&::-webkit-scrollbar]:hidden"
            style={
              canRight
                ? {
                    maskImage:
                      'linear-gradient(to right, rgb(0, 0, 0) 0px, rgb(0, 0, 0) calc(100% - 5rem), transparent 100%)',
                    WebkitMaskImage:
                      'linear-gradient(to right, rgb(0, 0, 0) 0px, rgb(0, 0, 0) calc(100% - 5rem), transparent 100%)',
                  }
                : undefined
            }
          >
            {courses.map((c) => renderCard(c, true))}
          </div>

          {canRight && (
            <button
              type="button"
              onClick={() => scrollByStep(1)}
              aria-label="Scroll right"
              className="absolute top-1/2 right-3 z-[100] flex h-10 w-10 -translate-y-1/2 items-center justify-center rounded-md border-2 border-[var(--line)] bg-[var(--surface)]/95 text-[var(--ink)] shadow-lg backdrop-blur-sm transition hover:bg-[var(--surface)] hover:text-[var(--accent)] md:right-6"
            >
              <ChevronRight className="h-4 w-4" />
            </button>
          )}
        </div>
      )}
    </div>
  );
}

export function LibraryPage() {
  const { user } = useAuth();
  const { trailId, groupId } = useParams();
  const [searchParams, setSearchParams] = useSearchParams();
  const navigate = useNavigate();
  const searchInputRef = useRef<HTMLInputElement>(null);

  const mode = searchParams.get('ver') || '';
  const queryTerm = searchParams.get('q') || '';
  const formationParam = searchParams.get('formacao') || '';
  const sectionParam = searchParams.get('secao') || '';

  const [searchDraft, setSearchDraft] = useState(queryTerm);
  const [data, setData] = useState<StudentLibraryResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [activeTrailVersion, setActiveTrailVersion] = useState(0);
  const [lockedHint, setLockedHint] = useState<string | null>(null);
  const [collapsedShelves, setCollapsedShelves] = useState<Record<string, boolean>>(() => {
    try {
      const raw = localStorage.getItem('atelie-collapsed-shelves');
      return raw ? (JSON.parse(raw) as Record<string, boolean>) : {};
    } catch {
      return {};
    }
  });
  const toggleCollapsedShelf = (key: string) => {
    setCollapsedShelves((prev) => {
      const next = { ...prev, [key]: !prev[key] };
      localStorage.setItem('atelie-collapsed-shelves', JSON.stringify(next));
      return next;
    });
  };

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
      if (groupId) params.set('group_id', groupId);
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
  }, [trailId, groupId, formationParam, mode, queryTerm]);

  useEffect(() => {
    void loadLibrary();
  }, [loadLibrary]);

  useEffect(() => {
    if (trailId && data?.trail_page && data.trail_page.kind !== 'trilha') {
      const fid = data.trail_page.linked_formations?.[0]?.id || data.trail_page.formation;
      navigate(fid ? `/?formacao=${fid}` : '/', { replace: true });
    }
  }, [trailId, data, navigate]);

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

  const renderCourseCard = (
    course: StudentLibraryResponse['courses'][number],
    inCarousel = false,
  ) => {
    const pct = course.total > 0 ? Math.round((course.done * 100) / course.total) : 0;
    const courseHref =
      course.should_show_modules === false && course.resume_lesson_id
        ? `/aula/${course.resume_lesson_id}`
        : `/curso/${course.id}`;
    return (
      <div
        key={course.id}
        className={
          inCarousel
            ? 'relative min-w-[240px] max-w-[240px] shrink-0 px-2 py-2 md:px-3'
            : 'relative w-full px-2 py-2 md:px-3'
        }
      >
        <Link
          to={courseHref}
          className="group relative block aspect-[9/16] w-full overflow-hidden rounded-xl border-0 bg-gradient-to-br from-[#2a2457] via-[#1b173c] to-[#0f0d24] text-white shadow-xl transition-all duration-200 ease-out hover:z-40 md:hover:scale-110 md:hover:shadow-[0_10px_25px_rgba(76,110,245,0.22),0_0_0_1px_rgba(76,110,245,0.2)]"
        >
          {course.cover_url ? (
            <img
              src={course.cover_url}
              alt={course.cover_alt}
              loading="lazy"
              className="h-full w-full object-cover transition-transform duration-500 ease-out group-hover:scale-110"
            />
          ) : (
            <div className="flex h-full w-full items-center justify-center text-5xl text-white/25">
              ✎
            </div>
          )}

          {/* Resting bottom gradient (expands upward cleanly on hover) */}
          <div className="pointer-events-none absolute inset-x-0 bottom-0 z-[1] h-28 bg-gradient-to-t from-black/90 via-black/50 to-transparent transition-all duration-300 group-hover:h-full group-hover:from-black/95 group-hover:via-black/70" />
          {/* Hover full-card scrim */}
          <div className="pointer-events-none absolute inset-0 z-[2] bg-gradient-to-t from-black/90 via-black/60 to-black/40 opacity-0 transition-opacity duration-300 group-hover:opacity-100" />

          {/* Thin progress bar at very bottom edge */}
          {course.done > 0 && (
            <div className="pointer-events-none absolute inset-x-0 bottom-0 z-20 h-[6px] bg-black/30 backdrop-blur-[2px]">
              <div
                className="h-full rounded-r-full bg-[var(--accent)] transition-all"
                style={{ width: `${Math.min(100, Math.max(4, pct))}%` }}
              />
            </div>
          )}

          <div className="absolute inset-x-0 bottom-0 z-10 p-3 pb-4">
            {(course.level || course.badge) && (
              <div className="mb-1.5 flex flex-wrap items-center gap-1 transition-transform duration-300 group-hover:-translate-y-0.5">
                {course.level && (
                  <span
                    className={`inline-block h-5 rounded-full border border-white/20 px-2 text-[10px] leading-5 font-semibold text-white shadow-xs ${
                      course.level === 'Iniciante'
                        ? 'bg-emerald-500/80'
                        : course.level === 'Intermediário'
                          ? 'bg-amber-500/80'
                          : 'bg-purple-500/80'
                    }`}
                  >
                    {course.level}
                  </span>
                )}
                {course.badge && (
                  <span className="inline-block h-5 rounded-full border border-white/20 bg-orange-500/80 px-2 text-[10px] leading-5 font-semibold text-white shadow-xs">
                    {course.badge}
                  </span>
                )}
              </div>
            )}

            <h3 className="text-base leading-tight font-bold text-white drop-shadow-[0_2px_4px_rgba(0,0,0,0.5)] transition-transform duration-500 group-hover:-translate-y-1">
              {course.title}
            </h3>

            {/* Hover-only details: description + module/lesson/duration pills + Acessar button */}
            <div className="max-h-0 overflow-hidden opacity-0 transition-all duration-500 ease-out group-hover:max-h-52 group-hover:opacity-100">
              <div className="space-y-2.5 pt-2 pb-1">
                {course.description && (
                  <p className="line-clamp-2 translate-y-2 text-xs leading-relaxed text-white/75 transition-all delay-75 duration-500 group-hover:translate-y-0">
                    {course.description}
                  </p>
                )}
                <div className="flex flex-wrap items-center gap-1.5 transition-all delay-100 duration-500">
                  {course.modules > 1 && (
                    <span className="rounded-full border border-white/10 bg-white/15 px-2.5 py-0.5 text-xs font-bold text-white/90 backdrop-blur-[4px]">
                      {course.modules} módulos
                    </span>
                  )}
                  <span className="rounded-full border border-white/10 bg-white/15 px-2.5 py-0.5 text-xs font-bold text-white/90 backdrop-blur-[4px]">
                    {course.total} {course.total === 1 ? 'aula' : 'aulas'}
                  </span>
                  {course.duration > 0 && (
                    <span className="rounded-full border border-white/10 bg-white/15 px-2.5 py-0.5 text-xs font-bold text-white/90 backdrop-blur-[4px]">
                      {formatDuration(course.duration)}
                    </span>
                  )}
                </div>
                <div className="pt-0.5 transition-all delay-150 duration-500">
                  <span className="group/cta inline-flex items-center justify-center gap-1.5 rounded-xl bg-[var(--accent)] px-4 py-2 text-xs font-bold tracking-wide text-white shadow-[inset_0_-3px_0_0_rgba(0,0,0,0.2)] transition duration-200 hover:brightness-110">
                    <Play className="h-3.5 w-3.5" />
                    Acessar
                    <ArrowRight className="h-3.5 w-3.5 transition-transform group-hover/cta:translate-x-[2px]" />
                  </span>
                </div>
              </div>
            </div>
          </div>
        </Link>
      </div>
    );
  };

  const isTrailPageView = Boolean(
    !mode && !queryTerm && trailId && data.trail_page && data.trail_page.kind === 'trilha',
  );

  return (
    <div
      className={
        isTrailPageView
          ? 'mx-auto w-full max-w-[1280px] space-y-6 px-3 py-6 min-[468px]:px-4 md:px-8'
          : 'mx-auto w-full max-w-[1860px] space-y-6 px-4 py-6 sm:px-8'
      }
    >
      {/* Top Toolbar (hidden on /trilha/:id to match clean ibe.IA trail page layout) */}
      {!isTrailPageView && (
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2">
          {data.formations.length > 0 && !trailId && !groupId && (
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

          {groupId && !trailId && (
            <Link
              to={`/?formacao=${data.current_formation?.id || formationParam || ''}`}
              className="rounded-xl border border-[var(--line)] bg-[var(--surface)] px-3.5 py-2 text-xs font-semibold text-[var(--ink)] hover:border-[var(--accent)]"
            >
              ← Voltar à formação
            </Link>
          )}

          {trailId && data.trail_page && (
            <Link
              to={`/?formacao=${data.trail_page.linked_formations?.[0]?.id || data.trail_page.formation}`}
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
      )}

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

      {/* Guided Trail Roadmap View (/trilha/:id — ibe.IA clone) */}
      {!mode && !queryTerm && trailId && data.trail_page && data.trail_page.kind === 'trilha' && (() => {
        const primaryFormationId =
          data.trail_page.linked_formations?.[0]?.id || data.trail_page.formation;
        const storageKey = `atelie-active-trail-${primaryFormationId}`;
        const savedTrailId = Number(localStorage.getItem(storageKey)) || null;
        const isTrailActive = savedTrailId === data.trail_page.id;
        const totalSteps = data.courses.length;
        const doneSteps = data.courses.filter((c) => c.total > 0 && c.done >= c.total).length;
        const pct = totalSteps ? Math.round((doneSteps * 100) / totalSteps) : 0;

        // Build ordered timeline sections using declared sections + any unsectioned courses
        const declaredSections = data.trail_page.sections || [];
        const timelineSections: Array<{
          key: string;
          title: string;
          courses: StudentLibraryResponse['courses'];
        }> = [];
        const directCourses = data.courses.filter((c) => !c.trail_section_id);
        if (directCourses.length > 0) {
          timelineSections.push({
            key: 'direct',
            title: declaredSections.length > 0 ? 'Comece por aqui' : 'Etapas da Trilha',
            courses: directCourses,
          });
        }
        for (const sec of declaredSections) {
          const secCourses = data.courses.filter((c) => c.trail_section_id === sec.id);
          if (secCourses.length > 0) {
            timelineSections.push({
              key: `sec-${sec.id}`,
              title: sec.title,
              courses: secCourses,
            });
          }
        }
        // Fallback if some course references a section not in sections list
        const coveredIds = new Set(timelineSections.flatMap((s) => s.courses.map((c) => c.id)));
        const leftover = data.courses.filter((c) => !coveredIds.has(c.id));
        if (leftover.length > 0) {
          timelineSections.push({
            key: 'extra',
            title: 'Mais etapas',
            courses: leftover,
          });
        }

        const backFormationId =
          data.trail_page.linked_formations?.[0]?.id || data.trail_page.formation;

        return (
          <div className="space-y-6">
            {/* Back Link (exact ibe.IA /t/trilha-saas-web layout) */}
            <div>
              <Link
                to={backFormationId ? `/?formacao=${backFormationId}` : '/'}
                className="inline-flex h-10 max-w-[220px] items-center justify-center gap-2 rounded-md px-4 py-2 text-sm font-medium whitespace-nowrap text-[var(--ink)] transition hover:bg-[var(--accent-soft)] hover:text-[var(--accent)]"
              >
                <ArrowLeft className="h-4 w-4" />
                Voltar
              </Link>
            </div>

            {/* Hero Banner Card (exact ibe.IA proportions: min-h-[140px] md:min-h-[280px], rounded-2xl) */}
            <div className="relative flex min-h-[140px] w-full flex-col justify-end overflow-hidden rounded-2xl border border-white/10 bg-[var(--surface-muted)] shadow-2xl md:min-h-[280px]">
              {data.trail_page.cover_url ? (
                <img
                  src={data.trail_page.cover_url}
                  alt={data.trail_page.title}
                  className="absolute inset-0 h-full w-full object-cover"
                />
              ) : (
                <div className="absolute inset-0 bg-gradient-to-br from-[#2b265d] via-[#1c1942] to-[#0f0d24]" />
              )}
              <div className="absolute inset-0 bg-black/40" />
              <div className="absolute inset-0 bg-gradient-to-t from-black/80 via-black/40 to-transparent" />
              <div className="relative z-10 w-full p-4 md:p-8">
                <div className="flex items-end gap-3 md:gap-5">
                  <div className="hidden h-16 w-16 shrink-0 items-center justify-center rounded-xl border border-white/20 bg-white/10 shadow-[0_0_20px_rgba(255,255,255,0.1)] backdrop-blur-md md:flex">
                    <span className="text-3xl">{data.trail_page.icon || '🚀'}</span>
                  </div>
                  <div className="min-w-0 flex-1 space-y-1.5">
                    <h1 className="text-xl font-bold tracking-tight break-words text-white md:text-3xl lg:text-4xl">
                      {data.trail_page.title}
                    </h1>
                    {data.trail_page.description && (
                      <p className="max-w-2xl text-sm leading-relaxed text-gray-200/90 md:text-base">
                        {data.trail_page.description}
                      </p>
                    )}
                  </div>
                </div>
              </div>
            </div>

            {/* Centered Roadmap Column (max-w-3xl = 768px, exact ibe.IA layout) */}
            <div className="mx-auto w-full max-w-3xl space-y-6">
              {/* Header Row: "Ver caminho" + Active status / "Trocar trilha" */}
              <div className="flex items-center justify-between gap-4">
                <h2 className="text-lg font-semibold text-[var(--ink)]">Ver caminho</h2>
                <div className="flex items-center gap-2 text-sm font-medium text-[var(--accent)]">
                  {isTrailActive ? (
                    <>
                      <CheckCircle2 className="h-4 w-4 shrink-0" />
                      <span>Trilha ativa</span>
                    </>
                  ) : (
                    <button
                      type="button"
                      onClick={() => {
                        localStorage.setItem(storageKey, String(data.trail_page!.id));
                        setActiveTrailVersion((v) => v + 1);
                        window.dispatchEvent(new Event('atelie:active-trail-changed'));
                      }}
                      className="inline-flex items-center gap-1.5 rounded-md px-2 py-0.5 text-sm font-medium text-[var(--accent)] transition hover:bg-[var(--accent-soft)]"
                    >
                      <CheckCircle2 className="h-4 w-4 shrink-0" />
                      Ativar trilha
                    </button>
                  )}
                  <Link
                    to="/formacoes?categoria=trilha"
                    className="inline-flex h-auto max-w-[220px] items-center justify-center rounded-md px-1 py-0 text-xs font-medium whitespace-nowrap text-[var(--muted)] transition hover:bg-[var(--accent-soft)] hover:text-[var(--accent)]"
                  >
                    Trocar trilha
                  </Link>
                </div>
              </div>

              {/* Metallic Glossy Trail Progress Bar with Left Faceted Diamond SVG (exact ibe.IA replica) */}
              <div className="pl-2">
                <div className="relative">
                  <div className="rounded-full bg-gradient-to-b from-slate-100 to-slate-300 p-[3px] shadow-[0_1px_2px_rgba(0,0,0,0.1),inset_0_1px_1px_rgba(255,255,255,0.9)]">
                    <div
                      role="progressbar"
                      aria-valuemin={0}
                      aria-valuemax={totalSteps || 1}
                      aria-valuenow={doneSteps}
                      className="relative h-4 overflow-hidden rounded-full bg-sky-50 shadow-[inset_0_1px_2px_rgba(0,0,0,0.08)]"
                    >
                      <div
                        className="relative h-full rounded-full bg-gradient-to-r from-sky-300 to-blue-600 transition-[width] duration-700 ease-out"
                        style={{ width: `${totalSteps > 0 ? Math.max(doneSteps > 0 ? 6 : 0, pct) : 0}%` }}
                      >
                        <span
                          aria-hidden="true"
                          className="pointer-events-none absolute inset-x-0 top-0 h-1/2 rounded-t-full bg-gradient-to-b from-white/55 to-transparent"
                        />
                      </div>
                      <span className="pointer-events-none absolute inset-0 flex items-center justify-center text-[11px] font-extrabold text-white [text-shadow:0_0_2px_rgba(0,0,0,0.75),0_1px_2px_rgba(0,0,0,0.6)]">
                        {doneSteps} de {totalSteps} {totalSteps === 1 ? 'etapa' : 'etapas'}
                      </span>
                    </div>
                  </div>
                  <svg
                    viewBox="0 0 24 24"
                    aria-hidden="true"
                    className="pointer-events-none absolute top-1/2 left-[-6px] h-[26px] w-[26px] -translate-y-1/2 drop-shadow-[0_2px_3px_rgba(0,0,0,0.4)]"
                  >
                    <polygon points="12,1 22,9 12,23 2,9" fill="#0284c7" />
                    <polygon points="12,1 22,9 12,9" fill="#7dd3fc" />
                    <polygon points="12,1 12,9 2,9" fill="#bae6fd" />
                    <polygon points="2,9 12,9 12,23" fill="#38bdf8" />
                    <polygon points="22,9 12,9 12,23" fill="#0ea5e9" />
                    <polygon points="12,2 16,9 12,9" fill="#e0f2fe" opacity="0.9" />
                  </svg>
                </div>
              </div>

              {lockedHint && (
                <div className="flex items-center justify-between gap-3 rounded-xl border border-amber-500/35 bg-amber-500/10 px-4 py-2.5 text-xs font-medium text-[var(--ink)]">
                  <span className="inline-flex items-center gap-2">
                    <Lock className="h-3.5 w-3.5 text-amber-500" />
                    {lockedHint}
                  </span>
                  <button
                    type="button"
                    onClick={() => setLockedHint(null)}
                    className="text-[11px] font-bold text-[var(--muted)] hover:text-[var(--ink)]"
                  >
                    Fechar
                  </button>
                </div>
              )}

              {/* Vertical Timeline Rail directly on page background (exact ibe.IA /t/trilha-saas-web) */}
              {timelineSections.length === 0 ? (
                <div className="rounded-2xl border border-dashed border-[var(--line)] bg-[var(--surface)]/50 p-10 text-center">
                  <p className="text-sm font-semibold text-[var(--ink)]">
                    Nenhum curso vinculado a esta trilha ainda.
                  </p>
                  <p className="mt-1 text-xs text-[var(--muted)]">
                    No Admin Studio, adicione seções e vincule cursos existentes ou crie novos cursos nesta trilha.
                  </p>
                </div>
              ) : (
                <div className="relative ml-2 w-full space-y-6 border-l-[3px] border-[var(--muted)]/25 pl-6">
                  {timelineSections.map((section) => {
                    const sectionAllDone = section.courses.every(
                      (c) => c.total > 0 && c.done >= c.total,
                    );
                    return (
                      <section key={section.key} className="relative space-y-4">
                        {/* Timeline dot on vertical rail */}
                        <span
                          aria-hidden="true"
                          className={`absolute top-5 -left-[34px] h-4 w-4 rounded-full ring-2 ring-[var(--bg)] ${
                            sectionAllDone
                              ? 'bg-green-500 shadow-[0_0_8px_rgba(34,197,94,0.5)]'
                              : 'bg-[var(--muted)]/40'
                          }`}
                        />

                        {/* Section Header Card */}
                        <div
                          className={`relative my-4 flex items-center gap-3 rounded-lg border px-4 py-3 ${
                            sectionAllDone
                              ? 'border-green-500/50 bg-green-50/40 dark:bg-green-950/20'
                              : 'border-[var(--line)]/60 bg-[var(--surface-muted)]/60'
                          }`}
                        >
                          <p
                            className={`text-base font-bold ${
                              sectionAllDone
                                ? 'text-green-700 dark:text-green-400'
                                : 'text-[var(--ink)]'
                            }`}
                          >
                            {section.title}
                          </p>
                        </div>

                        {/* Horizontal Snap Row of 3D Glossy 80x80 Step Nodes */}
                        <div className="flex snap-x items-start gap-2 overflow-x-auto pt-1 pb-4">
                          {section.courses.map((course, idx) => {
                            const isCompleted = course.total > 0 && course.done >= course.total;
                            const isLocked = Boolean(course.locked);
                            const courseHref =
                              course.should_show_modules === false && course.resume_lesson_id
                                ? `/aula/${course.resume_lesson_id}`
                                : `/curso/${course.id}`;

                            return (
                              <React.Fragment key={course.id}>
                                {idx > 0 && (
                                  <div
                                    aria-hidden="true"
                                    className="mt-[34px] h-3 w-10 shrink-0 rounded-full bg-[var(--muted)]/40 dark:bg-[var(--muted)]/50"
                                  />
                                )}

                                {isLocked ? (
                                  <button
                                    type="button"
                                    onClick={() =>
                                      setLockedHint(
                                        `Conclua a etapa anterior para desbloquear "${course.title}".`,
                                      )
                                    }
                                    className="flex w-24 shrink-0 snap-start flex-col items-center gap-2"
                                    title="Etapa bloqueada — conclua a etapa anterior"
                                  >
                                    <span className="relative flex h-20 w-20 cursor-not-allowed items-center justify-center overflow-hidden rounded-full border border-white/10 bg-[var(--surface-muted)]/70 text-[var(--muted)]/40 shadow-[0_7px_0_0_rgba(148,163,184,0.2)] backdrop-blur-sm">
                                      <span
                                        aria-hidden="true"
                                        className="pointer-events-none absolute inset-x-0 top-0 h-1/2 bg-gradient-to-b from-white/30 to-transparent"
                                      />
                                      <Lock className="relative h-9 w-9" />
                                    </span>
                                    <span className="max-w-[88px] text-center text-xs leading-tight font-bold text-[var(--muted)]/50">
                                      {course.title}
                                    </span>
                                  </button>
                                ) : isCompleted ? (
                                  <Link
                                    to={courseHref}
                                    className="flex w-24 shrink-0 snap-start flex-col items-center gap-2"
                                  >
                                    <span className="relative flex h-20 w-20 items-center justify-center overflow-hidden rounded-full bg-green-500/95 text-white shadow-[0_7px_0_0_#15803d] backdrop-blur-sm transition-all duration-150 ease-out hover:translate-y-[2px] hover:shadow-[0_5px_0_0_#15803d] active:translate-y-[5px] active:shadow-[0_2px_0_0_#15803d]">
                                      <span
                                        aria-hidden="true"
                                        className="pointer-events-none absolute inset-x-0 top-0 h-1/2 bg-gradient-to-b from-white/30 to-transparent"
                                      />
                                      <CheckCircle2 className="relative h-9 w-9" />
                                    </span>
                                    <span className="max-w-[88px] text-center text-xs leading-tight font-bold text-green-600 dark:text-green-400">
                                      {course.title}
                                    </span>
                                  </Link>
                                ) : (
                                  <Link
                                    to={courseHref}
                                    className="flex w-24 shrink-0 snap-start flex-col items-center gap-2"
                                  >
                                    <span className="relative flex h-20 w-20 animate-pulse items-center justify-center overflow-hidden rounded-full bg-[var(--accent)]/95 text-white shadow-[0_7px_0_0_rgba(59,130,246,0.45)] ring-4 ring-[var(--accent)]/25 backdrop-blur-sm transition-all duration-150 ease-out hover:translate-y-[2px] hover:shadow-[0_5px_0_0_rgba(59,130,246,0.45)] active:translate-y-[5px] active:shadow-[0_2px_0_0_rgba(59,130,246,0.45)]">
                                      <span
                                        aria-hidden="true"
                                        className="pointer-events-none absolute inset-x-0 top-0 h-1/2 bg-gradient-to-b from-white/30 to-transparent"
                                      />
                                      <Play className="relative ml-0.5 h-9 w-9" />
                                    </span>
                                    <span className="max-w-[88px] text-center text-xs leading-tight font-bold text-[var(--accent)]">
                                      {course.title}
                                    </span>
                                    <span className="text-[10px] font-bold tracking-wide text-[var(--accent)] uppercase">
                                      {course.done > 0 ? 'Continuar' : 'Começar'}
                                    </span>
                                  </Link>
                                )}
                              </React.Fragment>
                            );
                          })}
                        </div>
                      </section>
                    );
                  })}
                </div>
              )}
            </div>
          </div>
        );
      })()}

      {/* Dedicated Group / Ver Tudo Page (/grupo/:groupId — ibe.IA reference) */}
      {!mode && !queryTerm && !trailId && groupId && (() => {
        const numericGroupId = Number(groupId);
        const targetGroup = trailGroups.find((g) => g.trailId === numericGroupId) || null;
        const allGroupCourses = targetGroup
          ? targetGroup.sections.flatMap((s) => s.courses)
          : [];
        const selectedSec = sectionParam && targetGroup
          ? targetGroup.sections.find(
              (s) => s.sectionKey === `sec-${sectionParam}` || s.sectionKey === sectionParam,
            )
          : null;
        const pageCourses = selectedSec ? selectedSec.courses : allGroupCourses;
        const pageTitle = selectedSec?.sectionTitle || targetGroup?.trailTitle || 'Cursos';
        const groupCourseIds = new Set(pageCourses.map((c) => c.id));
        const resumeInGroup =
          data.resume && groupCourseIds.has(data.resume.course_id) ? data.resume : null;
        const inProgressCourse =
          pageCourses.find((c) => c.done > 0 && c.done < c.total) || pageCourses[0] || null;
        const continueHref = resumeInGroup
          ? `/aula/${resumeInGroup.id}`
          : inProgressCourse
            ? inProgressCourse.should_show_modules === false && inProgressCourse.resume_lesson_id
              ? `/aula/${inProgressCourse.resume_lesson_id}`
              : `/curso/${inProgressCourse.id}`
            : null;
        const continueTitle = resumeInGroup
          ? resumeInGroup.title
          : inProgressCourse?.title || '';
        const continueSub = resumeInGroup
          ? `${targetGroup?.trailTitle || ''} • ${resumeInGroup.course}`
          : `${targetGroup?.trailTitle || ''} • ${inProgressCourse?.total || 0} aulas`;
        const hasProgress = Boolean(resumeInGroup || (inProgressCourse && inProgressCourse.done > 0));

        return (
          <div className="mx-auto max-w-[1280px] space-y-6 py-2">
            <div>
              {selectedSec && targetGroup && (
                <Link
                  to={`/grupo/${targetGroup.trailId}?formacao=${data.current_formation?.id || ''}`}
                  className="mb-1 inline-block text-xs font-semibold text-[var(--accent)] hover:underline"
                >
                  {targetGroup.trailTitle}
                </Link>
              )}
              <h1 className="text-3xl font-bold tracking-tight text-[var(--ink)] md:text-4xl">
                {pageTitle}
              </h1>
            </div>

            {continueHref && (
              <section className="space-y-3">
                <h2 className="text-xl font-semibold text-[var(--ink)] md:text-2xl">
                  Continue assistindo
                </h2>
                <div className="flex flex-wrap items-center justify-between gap-4 rounded-lg border border-[var(--line)] bg-[var(--surface)] p-4 shadow-sm transition hover:shadow-lg md:p-6">
                  <div className="flex min-w-0 items-center gap-4">
                    <span className="flex h-12 w-12 shrink-0 items-center justify-center rounded-full bg-[var(--accent-soft)] text-[var(--accent)]">
                      <Play className="ml-0.5 h-5 w-5 fill-current" />
                    </span>
                    <div className="min-w-0">
                      <h3 className="truncate text-base font-semibold text-[var(--ink)]">
                        {continueTitle}
                      </h3>
                      <p className="truncate text-xs text-[var(--muted)]">{continueSub}</p>
                    </div>
                  </div>
                  <Link
                    to={continueHref}
                    className="inline-flex items-center gap-1.5 rounded-xl bg-[var(--accent)] px-4 py-2 text-xs font-bold text-white shadow-[inset_0_-3px_0_0_rgba(0,0,0,0.2)] transition hover:brightness-110"
                  >
                    <Play className="h-3.5 w-3.5" />
                    {hasProgress ? 'Continuar' : 'Começar'}
                  </Link>
                </div>
              </section>
            )}

            <div className="border-t border-[var(--line)] pt-6">
              {pageCourses.length === 0 ? (
                <div className="rounded-2xl border border-dashed border-[var(--line)] bg-[var(--surface)] p-10 text-center text-sm text-[var(--muted)]">
                  Nenhum curso encontrado neste grupo.
                </div>
              ) : (
                <div
                  className="grid gap-4 overflow-visible md:gap-6"
                  style={{ gridTemplateColumns: 'repeat(auto-fill, minmax(240px, 1fr))' }}
                >
                  {pageCourses.map((c) => renderCourseCard(c, false))}
                </div>
              )}
            </div>
          </div>
        );
      })()}

      {/* Main Catalog View */}
      {!mode && !queryTerm && !trailId && !groupId && (
        <div className="flex flex-col space-y-6">
          {data.resume && (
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

          {data.trails.length > 0 && (() => {
            void activeTrailVersion;
            const storageKey = data.current_formation
              ? `atelie-active-trail-${data.current_formation.id}`
              : '';
            const savedActiveId = storageKey ? Number(localStorage.getItem(storageKey)) || null : null;
            return (
              <section className="space-y-4">
                <div className="flex flex-wrap items-end justify-between gap-2">
                  <div>
                    <h2 className="text-xl font-bold tracking-tight text-[var(--ink)] md:text-2xl">
                      Trilhas guiadas
                    </h2>
                    <p className="text-xs text-[var(--muted)]">
                      Escolha uma trilha para acompanhar passo a passo na barra de XP acima.
                    </p>
                  </div>
                  <Link
                    to="/formacoes?categoria=trilha"
                    className="inline-flex items-center gap-1 rounded-lg border border-[var(--line)] bg-[var(--surface)]/80 px-3 py-1.5 text-xs font-semibold text-[var(--ink)] transition hover:border-[var(--accent)] hover:text-[var(--accent)]"
                  >
                    Ver todas ({data.trails.length}) <ChevronRight className="h-3.5 w-3.5" />
                  </Link>
                </div>

                <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
                  {data.trails.map((trail) => {
                    const isActive = savedActiveId === trail.id;
                    const steps = trail.steps || 0;
                    const done = trail.completed_steps || 0;
                    const pct = steps > 0 ? Math.round((done * 100) / steps) : 0;
                    const isCompleted = steps > 0 && done >= steps;

                    return (
                      <div
                        key={trail.id}
                        className={`ibe-glass-card group relative flex flex-col overflow-hidden rounded-2xl border bg-[var(--surface)]/75 shadow-sm transition hover:-translate-y-0.5 hover:shadow-xl ${
                          isActive
                            ? 'border-[var(--accent)] ring-1 ring-[var(--accent)]/40'
                            : 'border-[var(--line)] hover:border-[var(--accent)]/50'
                        }`}
                      >
                        <Link to={`/trilha/${trail.id}`} className="relative block aspect-[16/8.5] w-full overflow-hidden bg-gradient-to-br from-[#2b265d] via-[#1b173c] to-[#110f24]">
                          {trail.cover_url && (
                            <img
                              src={trail.cover_url}
                              alt={trail.title}
                              className="h-full w-full object-cover transition duration-300 group-hover:scale-105"
                            />
                          )}
                          <div className="absolute inset-0 bg-gradient-to-t from-black/85 via-black/30 to-black/15" />

                          <div className="absolute top-3 left-3 flex h-9 w-9 items-center justify-center rounded-xl border border-white/20 bg-black/50 text-lg backdrop-blur-xs">
                            {trail.icon || '🧭'}
                          </div>

                          {isActive ? (
                            <span className="absolute top-3 right-3 inline-flex items-center gap-1 rounded-full bg-[var(--accent)] px-2.5 py-0.5 text-[10px] font-bold text-white shadow">
                              <CheckCircle2 className="h-3 w-3" /> Trilha ativa
                            </span>
                          ) : isCompleted ? (
                            <span className="absolute top-3 right-3 inline-flex items-center gap-1 rounded-full bg-emerald-500 px-2.5 py-0.5 text-[10px] font-bold text-white shadow">
                              <Check className="h-3 w-3" /> Concluída
                            </span>
                          ) : null}

                          <div className="absolute inset-x-0 bottom-0 p-3.5 text-white">
                            <h3 className="line-clamp-1 text-base font-bold leading-snug">
                              {trail.title}
                            </h3>
                            {trail.description && (
                              <p className="mt-0.5 line-clamp-1 text-xs text-white/75">
                                {trail.description}
                              </p>
                            )}
                          </div>
                        </Link>

                        <div className="flex flex-1 flex-col justify-between gap-3 p-3.5">
                          <div className="space-y-1.5">
                            <div className="flex items-center justify-between text-[11px] font-semibold">
                              <span className="text-[var(--muted)]">
                                {steps > 0
                                  ? `${done} de ${steps} ${steps === 1 ? 'etapa' : 'etapas'}`
                                  : 'Sem etapas ainda'}
                              </span>
                              {steps > 0 && (
                                <span
                                  className={`tabular-nums ${
                                    isCompleted
                                      ? 'text-emerald-400'
                                      : 'text-[var(--accent)]'
                                  }`}
                                >
                                  {pct}%
                                </span>
                              )}
                            </div>
                            <div className="h-2 w-full overflow-hidden rounded-full bg-[var(--surface-muted)]">
                              <div
                                className={`h-full rounded-full transition-all duration-300 ${
                                  isCompleted
                                    ? 'bg-emerald-500'
                                    : 'bg-gradient-to-r from-[var(--accent)] to-sky-400'
                                }`}
                                style={{ width: `${steps > 0 ? Math.max(done > 0 ? 5 : 0, pct) : 0}%` }}
                              />
                            </div>
                          </div>

                          <div className="flex items-center justify-between gap-2 pt-0.5">
                            {storageKey ? (
                              <button
                                type="button"
                                onClick={() => {
                                  localStorage.setItem(storageKey, String(trail.id));
                                  setActiveTrailVersion((v) => v + 1);
                                  window.dispatchEvent(new Event('atelie:active-trail-changed'));
                                }}
                                className={`inline-flex h-8 items-center gap-1 rounded-lg px-2.5 text-[11px] font-semibold transition ${
                                  isActive
                                    ? 'bg-[var(--accent-soft)] text-[var(--accent)]'
                                    : 'border border-[var(--line)] bg-[var(--bg)]/70 text-[var(--muted)] hover:border-[var(--accent)] hover:text-[var(--ink)]'
                                }`}
                              >
                                <CheckCircle2 className="h-3.5 w-3.5" />
                                {isActive ? 'Ativa na barra' : 'Ativar'}
                              </button>
                            ) : (
                              <span />
                            )}

                            <Link
                              to={`/trilha/${trail.id}`}
                              className="inline-flex h-8 items-center gap-1 rounded-lg bg-[var(--accent)] px-3 text-[11px] font-bold text-white transition hover:bg-[var(--accent-hover)]"
                            >
                              {isCompleted ? 'Revisar' : done > 0 ? 'Continuar' : 'Começar'}
                              <ArrowRight className="h-3.5 w-3.5" />
                            </Link>
                          </div>
                        </div>
                      </div>
                    );
                  })}
                </div>
              </section>
            );
          })()}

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
            <div className="flex flex-col">
              {trailGroups.map((group) => {
                const formationSuffix = data.current_formation?.id
                  ? `?formacao=${data.current_formation.id}`
                  : '';
                const hasNamedSections = group.sections.some((s) => Boolean(s.sectionTitle));
                if (!hasNamedSections) {
                  const shelfKey = `trail-${group.trailId}`;
                  const flatCourses = group.sections.flatMap((s) => s.courses);
                  return (
                    <CourseCarouselRow
                      key={shelfKey}
                      title={group.trailTitle}
                      courses={flatCourses}
                      collapsed={Boolean(collapsedShelves[shelfKey])}
                      viewAllTo={`/grupo/${group.trailId}${formationSuffix}`}
                      onToggleCollapse={() => toggleCollapsedShelf(shelfKey)}
                      renderCard={renderCourseCard}
                    />
                  );
                }

                const groupKey = `group-${group.trailId}`;
                const groupCollapsed = Boolean(collapsedShelves[groupKey]);
                return (
                  <section
                    key={group.trailId}
                    className="group/parent space-y-4 border-t border-[var(--line)] pt-6 pb-8 first:border-t-0 first:pt-0"
                  >
                    <div className="relative z-20 flex flex-wrap items-center gap-3">
                      <button
                        type="button"
                        onClick={() => toggleCollapsedShelf(groupKey)}
                        aria-expanded={!groupCollapsed}
                        aria-label={
                          groupCollapsed
                            ? `Expandir ${group.trailTitle}`
                            : `Recolher ${group.trailTitle}`
                        }
                        className="inline-flex cursor-pointer items-center gap-2 rounded-lg py-1 pr-2 text-left text-xl font-semibold text-[var(--ink)] transition hover:text-[var(--accent)] md:text-2xl"
                      >
                        <ChevronDown
                          className={`h-5 w-5 text-[var(--muted)] transition-transform duration-200 ease-out ${
                            groupCollapsed ? '-rotate-90' : ''
                          }`}
                        />
                        <span>{group.trailTitle}</span>
                      </button>

                      <Link
                        to={`/grupo/${group.trailId}${formationSuffix}`}
                        className={`inline-flex items-center gap-1 rounded-md px-2.5 py-1 text-[11px] font-bold tracking-wider text-[var(--muted)] uppercase transition-all duration-200 hover:bg-[var(--accent-soft)] hover:text-[var(--accent)] ${
                          groupCollapsed
                            ? 'opacity-100 translate-x-0'
                            : 'opacity-100 md:opacity-0 md:-translate-x-1 md:group-hover/parent:opacity-100 md:group-hover/parent:translate-x-0'
                        }`}
                      >
                        <ChevronRight className="h-3.5 w-3.5" />
                        VER TUDO
                      </Link>
                    </div>

                    {!groupCollapsed && (
                      <div className="flex flex-col">
                        {group.sections.map((section) => {
                          const shelfKey = `trail-${group.trailId}-${section.sectionKey}`;
                          const secId = section.sectionKey.startsWith('sec-')
                            ? section.sectionKey.slice(4)
                            : '';
                          const secQuery = new URLSearchParams();
                          if (data.current_formation?.id) {
                            secQuery.set('formacao', String(data.current_formation.id));
                          }
                          if (secId) secQuery.set('secao', secId);
                          return (
                            <CourseCarouselRow
                              key={shelfKey}
                              title={section.sectionTitle || 'Geral'}
                              courses={section.courses}
                              collapsed={Boolean(collapsedShelves[shelfKey])}
                              viewAllTo={`/grupo/${group.trailId}?${secQuery.toString()}`}
                              onToggleCollapse={() => toggleCollapsedShelf(shelfKey)}
                              renderCard={renderCourseCard}
                            />
                          );
                        })}
                      </div>
                    )}
                  </section>
                );
              })}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
