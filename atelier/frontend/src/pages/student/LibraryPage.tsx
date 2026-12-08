import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  ArrowRight,
  Bookmark,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Clock,
  FileText,
  Flame,
  History,
  Lock,
  MapPin,
  Minus,
  Play,
  Plus,
  Search,
  Settings,
  Sparkles,
} from 'lucide-react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { apiFetch } from '../../api/client';
import { useAuth } from '../../context/AuthContext';
import type { StudentLibraryResponse } from '../../types';
import { formatDuration } from '../../utils/format';

const GAP_PRESETS = [
  { label: '8px', px: 8 },
  { label: '12px', px: 12 },
  { label: '16px', px: 16 },
  { label: '24px', px: 24 },
  { label: '32px', px: 32 },
];

const CARD_SIZE_PRESETS = [
  {
    label: 'PP',
    width: 155,
    gridClass: 'grid-cols-2 sm:grid-cols-4 md:grid-cols-5 lg:grid-cols-7 xl:grid-cols-8',
  },
  {
    label: 'P',
    width: 180,
    gridClass: 'grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-6 xl:grid-cols-7',
  },
  {
    label: 'M',
    width: 210,
    gridClass: 'grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 xl:grid-cols-6',
  },
  {
    label: 'G',
    width: 245,
    gridClass: 'grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-4 xl:grid-cols-5',
  },
  {
    label: 'GG',
    width: 285,
    gridClass: 'grid-cols-1 sm:grid-cols-2 md:grid-cols-3 lg:grid-cols-4',
  },
];

interface CourseCarouselRowProps {
  shelfKey: string;
  title: string;
  count: number;
  courses: StudentLibraryResponse['courses'];
  gapPx: number;
  cardWidth: number;
  gridClass: string;
  collapsed: boolean;
  showAll: boolean;
  onToggleCollapse: () => void;
  onToggleShowAll: () => void;
  renderCard: (
    course: StudentLibraryResponse['courses'][number],
    inCarousel: boolean,
  ) => React.ReactNode;
}

function CourseCarouselRow({
  title,
  count,
  courses,
  gapPx,
  cardWidth,
  gridClass,
  collapsed,
  showAll,
  onToggleCollapse,
  onToggleShowAll,
  renderCard,
}: CourseCarouselRowProps) {
  const scrollRef = useRef<HTMLDivElement>(null);
  const [canLeft, setCanLeft] = useState(false);
  const [canRight, setCanRight] = useState(false);

  const updateScrollArrows = useCallback(() => {
    const el = scrollRef.current;
    if (!el || collapsed || showAll) {
      setCanLeft(false);
      setCanRight(false);
      return;
    }
    setCanLeft(el.scrollLeft > 8);
    setCanRight(el.scrollLeft + el.clientWidth < el.scrollWidth - 8);
  }, [collapsed, showAll]);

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
  }, [updateScrollArrows, courses.length, gapPx, cardWidth]);

  const scrollByStep = (direction: -1 | 1) => {
    const el = scrollRef.current;
    if (!el) return;
    const step = Math.max(cardWidth * 2, el.clientWidth * 0.72);
    el.scrollBy({ left: direction * step, behavior: 'smooth' });
  };

  return (
    <div className="border-t border-[var(--line)] pt-5 first:border-t-0 first:pt-0">
      <div className="mb-3.5 flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-3">
          <button
            type="button"
            onClick={onToggleCollapse}
            className="group inline-flex items-center gap-2 text-left text-lg font-bold text-[var(--ink)] transition hover:text-[var(--accent)]"
          >
            {collapsed ? (
              <ChevronRight className="h-4 w-4 shrink-0 text-[var(--muted)] transition group-hover:text-[var(--accent)]" />
            ) : (
              <ChevronDown className="h-4 w-4 shrink-0 text-[var(--muted)] transition group-hover:text-[var(--accent)]" />
            )}
            <span style={{ fontFamily: 'var(--font-serif)' }}>{title}</span>
            <span className="text-xs font-normal text-[var(--muted)]">({count})</span>
          </button>

          {!collapsed && courses.length > 0 && (
            <button
              type="button"
              onClick={onToggleShowAll}
              className="inline-flex items-center gap-1 rounded-lg px-2 py-0.5 text-[11px] font-bold tracking-wider text-[var(--muted)] uppercase transition hover:bg-[var(--accent-soft)] hover:text-[var(--accent)]"
            >
              <ChevronRight
                className={`h-3 w-3 transition-transform ${showAll ? 'rotate-90' : ''}`}
              />
              {showAll ? 'VER CARROSSEL' : 'VER TUDO'}
            </button>
          )}
        </div>
      </div>

      {!collapsed &&
        (showAll ? (
          <div className={`grid ${gridClass}`} style={{ gap: `${gapPx}px` }}>
            {courses.map((c) => renderCard(c, false))}
          </div>
        ) : (
          <div className="group/row relative">
            {canLeft && (
              <button
                type="button"
                onClick={() => scrollByStep(-1)}
                aria-label={`Rolar ${title} para esquerda`}
                className="absolute top-1/2 left-2 z-20 flex h-10 w-10 -translate-y-1/2 items-center justify-center rounded-xl border border-white/20 bg-black/70 text-white shadow-xl backdrop-blur-md transition hover:scale-105 hover:bg-black/90"
              >
                <ChevronLeft className="h-5 w-5" />
              </button>
            )}

            <div
              ref={scrollRef}
              onScroll={updateScrollArrows}
              className="flex items-stretch overflow-x-auto scroll-smooth pb-1 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
              style={{ gap: `${gapPx}px` }}
            >
              {courses.map((c) => renderCard(c, true))}
            </div>

            {canRight && (
              <button
                type="button"
                onClick={() => scrollByStep(1)}
                aria-label={`Rolar ${title} para direita`}
                className="absolute top-1/2 right-2 z-20 flex h-10 w-10 -translate-y-1/2 items-center justify-center rounded-xl border border-white/20 bg-black/70 text-white shadow-xl backdrop-blur-md transition hover:scale-105 hover:bg-black/90"
              >
                <ChevronRight className="h-5 w-5" />
              </button>
            )}
          </div>
        ))}
    </div>
  );
}

export function LibraryPage() {
  const { user, stats } = useAuth();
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
  const [activeTrailVersion, setActiveTrailVersion] = useState(0);
  const [lockedHint, setLockedHint] = useState<string | null>(null);
  const [gapIndex, setGapIndex] = useState<number>(() => {
    const saved = Number(localStorage.getItem('atelie-card-gap-idx'));
    return Number.isFinite(saved) && saved >= 0 && saved < GAP_PRESETS.length ? saved : 2;
  });
  const [sizeIndex, setSizeIndex] = useState<number>(() => {
    const saved = Number(localStorage.getItem('atelie-card-size-idx'));
    return Number.isFinite(saved) && saved >= 0 && saved < CARD_SIZE_PRESETS.length ? saved : 2;
  });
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
  const [showAllShelves, setShowAllShelves] = useState<Record<string, boolean>>({});

  const updateGapIndex = (delta: -1 | 1) => {
    setGapIndex((prev) => {
      const next = Math.max(0, Math.min(GAP_PRESETS.length - 1, prev + delta));
      localStorage.setItem('atelie-card-gap-idx', String(next));
      return next;
    });
  };

  const updateSizeIndex = (delta: -1 | 1) => {
    setSizeIndex((prev) => {
      const next = Math.max(0, Math.min(CARD_SIZE_PRESETS.length - 1, prev + delta));
      localStorage.setItem('atelie-card-size-idx', String(next));
      return next;
    });
  };

  const gapPx = GAP_PRESETS[gapIndex]?.px ?? 16;
  const sizePreset = CARD_SIZE_PRESETS[sizeIndex] ?? CARD_SIZE_PRESETS[2];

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
      <Link
        key={course.id}
        to={courseHref}
        style={inCarousel ? { width: `${sizePreset.width}px` } : undefined}
        className={`group relative flex aspect-[607/1080] flex-col justify-end overflow-hidden rounded-2xl border border-[var(--line)] bg-gradient-to-br from-[#2a2457] via-[#1b173c] to-[#0f0d24] text-white shadow-sm transition hover:-translate-y-1 hover:border-[var(--accent)] hover:shadow-xl ${
          inCarousel ? 'shrink-0' : 'w-full'
        }`}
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

          {!mode && !queryTerm && !trailId && trailGroups.length > 0 && (
            <div className="flex flex-wrap items-center gap-1.5 rounded-xl border border-[var(--line)] bg-[var(--surface)] px-2 py-1 text-xs">
              <span className="text-[11px] font-medium text-[var(--muted)]">Espaço:</span>
              <button
                type="button"
                onClick={() => updateGapIndex(-1)}
                disabled={gapIndex === 0}
                title="Diminuir espaçamento entre cards"
                className="rounded-md p-1 text-[var(--ink)] hover:bg-[var(--surface-muted)] disabled:opacity-35"
              >
                <Minus className="h-3 w-3" />
              </button>
              <span className="min-w-[28px] text-center text-[11px] font-bold text-[var(--ink)]">
                {gapPx}px
              </span>
              <button
                type="button"
                onClick={() => updateGapIndex(1)}
                disabled={gapIndex === GAP_PRESETS.length - 1}
                title="Aumentar espaçamento entre cards"
                className="rounded-md p-1 text-[var(--ink)] hover:bg-[var(--surface-muted)] disabled:opacity-35"
              >
                <Plus className="h-3 w-3" />
              </button>

              <span className="mx-0.5 h-3.5 w-px bg-[var(--line)]" />

              <span className="text-[11px] font-medium text-[var(--muted)]">Card:</span>
              <button
                type="button"
                onClick={() => updateSizeIndex(-1)}
                disabled={sizeIndex === 0}
                title="Diminuir tamanho dos cards"
                className="rounded-md p-1 text-[var(--ink)] hover:bg-[var(--surface-muted)] disabled:opacity-35"
              >
                <Minus className="h-3 w-3" />
              </button>
              <span className="min-w-[20px] text-center text-[11px] font-bold text-[var(--ink)]">
                {sizePreset.label}
              </span>
              <button
                type="button"
                onClick={() => updateSizeIndex(1)}
                disabled={sizeIndex === CARD_SIZE_PRESETS.length - 1}
                title="Aumentar tamanho dos cards"
                className="rounded-md p-1 text-[var(--ink)] hover:bg-[var(--surface-muted)] disabled:opacity-35"
              >
                <Plus className="h-3 w-3" />
              </button>
            </div>
          )}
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

      {/* XP / Nível / Streak / Trilha Ativa Progress Strip (ibe.IA layout) */}
      {!mode && !queryTerm && data.current_formation && (
        (() => {
          void activeTrailVersion;
          const storageKey = `atelie-active-trail-${data.current_formation.id}`;
          const savedTrailId = Number(localStorage.getItem(storageKey)) || null;
          const activeTrailObj =
            data.trails.find((t) => t.id === savedTrailId) || data.trails[0] || null;
          return (
            <div className="flex flex-wrap items-center justify-between gap-4 rounded-2xl border border-[var(--line)] bg-[var(--surface)] px-4 py-3 shadow-xs">
              <div className="flex min-w-[200px] flex-1 items-center gap-3">
                <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-[var(--accent)] text-xs font-bold text-white">
                  {user?.name?.slice(0, 1).toUpperCase() || 'A'}
                </div>
                <div className="min-w-0 flex-1 space-y-1">
                  <div className="flex items-center justify-between text-xs font-semibold">
                    <span className="text-[var(--accent)]">
                      {stats.xp} XP{' '}
                      <span className="text-[var(--ink)]">→ Nível {stats.level}</span>
                    </span>
                    <span className="text-[var(--muted)]">{stats.level_progress}%</span>
                  </div>
                  <div className="h-2 w-full overflow-hidden rounded-full bg-[var(--surface-muted)]">
                    <div
                      className="h-full rounded-full bg-gradient-to-r from-[var(--accent)] to-[#7c5cff] transition-all"
                      style={{ width: `${Math.max(4, stats.level_progress)}%` }}
                    />
                  </div>
                </div>
              </div>

              <div className="flex items-center gap-2.5">
                <span className="inline-flex items-center gap-1 rounded-xl border border-[var(--line)] bg-[var(--bg)] px-3 py-1.5 text-xs font-bold text-[var(--ink)]">
                  <Flame className="h-3.5 w-3.5 text-amber-500" />
                  {stats.streak}
                </span>
                {activeTrailObj && (
                  <Link
                    to={`/trilha/${activeTrailObj.id}`}
                    className="inline-flex items-center gap-2 rounded-xl border border-[var(--line)] bg-[var(--bg)] px-3 py-1.5 text-xs transition hover:border-[var(--accent)]"
                  >
                    <MapPin className="h-3.5 w-3.5 text-[var(--accent)]" />
                    <span className="max-w-[180px] truncate font-semibold text-[var(--ink)]">
                      {activeTrailObj.title}
                    </span>
                  </Link>
                )}
              </div>
            </div>
          );
        })()
      )}

      {/* Guided Trail Roadmap View (/trilha/:id — ibe.IA clone) */}
      {!mode && !queryTerm && trailId && data.trail_page && (() => {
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

        return (
          <div className="space-y-6">
            {/* Hero Cover Card */}
            <div className="relative flex min-h-[190px] items-end overflow-hidden rounded-3xl border border-[var(--line)] bg-gradient-to-br from-[#2b265d] via-[#1c1942] to-[#0f0d24] p-6 text-white shadow-lg sm:p-8">
              {data.trail_page.cover_url && (
                <img
                  src={data.trail_page.cover_url}
                  alt={data.trail_page.title}
                  className="absolute inset-0 h-full w-full object-cover"
                />
              )}
              <div className="absolute inset-0 bg-gradient-to-t from-black/90 via-black/45 to-black/15" />
              <div className="relative z-10 flex w-full flex-wrap items-end justify-between gap-4">
                <div className="flex items-center gap-4">
                  <div className="flex h-14 w-14 shrink-0 items-center justify-center rounded-2xl border border-white/20 bg-black/50 text-2xl backdrop-blur-md">
                    {data.trail_page.icon || '🧭'}
                  </div>
                  <div>
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="rounded-full bg-[var(--accent)] px-2.5 py-0.5 text-[10px] font-bold tracking-wider text-white uppercase">
                        Trilha Guiada
                      </span>
                      {(data.trail_page.linked_formations || []).map((lf) => (
                        <Link
                          key={lf.id}
                          to={`/?formacao=${lf.id}`}
                          className="rounded-full border border-white/25 bg-black/40 px-2.5 py-0.5 text-[10px] font-semibold text-white/90 backdrop-blur-xs hover:bg-white/20"
                        >
                          {lf.title}
                        </Link>
                      ))}
                    </div>
                    <h1
                      className="mt-1 text-2xl font-bold sm:text-3xl"
                      style={{ fontFamily: 'var(--font-serif)' }}
                    >
                      {data.trail_page.title}
                    </h1>
                    {data.trail_page.description && (
                      <p className="mt-1 max-w-2xl text-sm text-white/85">
                        {data.trail_page.description}
                      </p>
                    )}
                  </div>
                </div>
              </div>
            </div>

            {/* "Ver caminho" Progress Bar & Trilha Ativa toggle */}
            <div className="space-y-3 rounded-2xl border border-[var(--line)] bg-[var(--surface)] p-5">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <h2 className="text-base font-bold text-[var(--ink)]">Ver caminho</h2>
                <div className="flex flex-wrap items-center gap-3 text-xs">
                  <button
                    type="button"
                    onClick={() => {
                      localStorage.setItem(storageKey, String(data.trail_page!.id));
                      setActiveTrailVersion((v) => v + 1);
                    }}
                    className={`inline-flex items-center gap-1.5 rounded-xl px-3 py-1.5 font-semibold transition ${
                      isTrailActive
                        ? 'bg-[var(--accent-soft)] text-[var(--accent)]'
                        : 'border border-[var(--line)] bg-[var(--bg)] text-[var(--ink)] hover:border-[var(--accent)]'
                    }`}
                  >
                    <CheckCircle2 className="h-3.5 w-3.5" />
                    {isTrailActive ? 'Trilha ativa' : 'Ativar trilha'}
                  </button>
                  <Link
                    to="/formacoes?categoria=trilha"
                    className="font-semibold text-[var(--muted)] hover:text-[var(--accent)]"
                  >
                    Todas as trilhas
                  </Link>
                </div>
              </div>

              <div className="relative flex items-center gap-3">
                <div className="relative h-5 flex-1 overflow-hidden rounded-full bg-[var(--surface-muted)]">
                  <div
                    className="h-full rounded-full bg-gradient-to-r from-[#5a86ff] to-[#4c6ef5] transition-all"
                    style={{ width: `${Math.max(totalSteps > 0 ? 8 : 0, pct)}%` }}
                  />
                  <span className="absolute inset-0 flex items-center justify-center text-[11px] font-bold text-white drop-shadow">
                    {doneSteps} de {totalSteps} {totalSteps === 1 ? 'etapa' : 'etapas'}
                  </span>
                </div>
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

            {/* Interactive Map Timeline Canvas (ibe.IA reference clone) */}
            {timelineSections.length === 0 ? (
              <div className="rounded-3xl border border-dashed border-[var(--line)] bg-[var(--surface)] p-10 text-center">
                <p className="text-sm font-semibold text-[var(--ink)]">
                  Nenhum curso vinculado a esta trilha ainda.
                </p>
                <p className="mt-1 text-xs text-[var(--muted)]">
                  No Admin Studio, adicione seções e vincule cursos existentes ou crie novos cursos nesta trilha.
                </p>
              </div>
            ) : (
              <div className="rounded-3xl border border-[var(--line)] bg-gradient-to-br from-[#5a86ff]/[0.07] via-[var(--surface)] to-[#9370db]/[0.08] px-4 py-7 shadow-sm sm:px-8 sm:py-9">
                <div className="relative space-y-10 pl-7 before:absolute before:top-3 before:bottom-6 before:left-2 before:w-0.5 before:bg-[var(--line)] sm:pl-9 sm:before:left-2.5">
                  {timelineSections.map((section) => {
                    const sectionAllDone = section.courses.every(
                      (c) => c.total > 0 && c.done >= c.total,
                    );
                    const sectionStarted = section.courses.some((c) => !c.locked);
                    return (
                      <section key={section.key} className="relative">
                        {/* Timeline dot on vertical rail */}
                        <span
                          className={`absolute top-2.5 -left-[25px] flex h-3.5 w-3.5 items-center justify-center rounded-full border-2 border-[var(--surface)] shadow-xs sm:-left-[33px] sm:h-4 sm:w-4 ${
                            sectionAllDone
                              ? 'bg-emerald-500'
                              : sectionStarted
                                ? 'bg-[#5a86ff]'
                                : 'bg-[var(--muted)]/40'
                          }`}
                        />

                        {/* Section Header Pill */}
                        <div className="rounded-xl border border-[var(--line)] bg-[var(--surface)]/85 px-4 py-2.5 text-sm font-bold text-[var(--ink)] shadow-xs backdrop-blur-xs sm:text-base">
                          {section.title}
                        </div>

                        {/* Horizontal Chained Step Nodes */}
                        <div className="mt-6 flex flex-wrap items-start gap-y-7">
                          {section.courses.map((course, idx) => {
                            const isCompleted = course.total > 0 && course.done >= course.total;
                            const isLocked = Boolean(course.locked);
                            const isStarted = course.done > 0 && !isCompleted;
                            const courseHref =
                              course.should_show_modules === false && course.resume_lesson_id
                                ? `/aula/${course.resume_lesson_id}`
                                : `/curso/${course.id}`;

                            return (
                              <React.Fragment key={course.id}>
                                {idx > 0 && (
                                  <div
                                    className={`mx-1.5 mt-7 h-2 w-7 shrink-0 rounded-full sm:mx-3 sm:w-12 ${
                                      isLocked
                                        ? 'bg-[var(--muted)]/30'
                                        : 'bg-gradient-to-r from-[#6ea1ff] to-[#4c6ef5]'
                                    }`}
                                    aria-hidden="true"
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
                                    className="group flex w-[124px] flex-col items-center text-center sm:w-[146px]"
                                    title="Etapa bloqueada — conclua a etapa anterior"
                                  >
                                    <span className="flex h-16 w-16 items-center justify-center rounded-full border border-[var(--line)] bg-[var(--surface-muted)] text-[var(--muted)] shadow-inner ring-4 ring-[var(--surface)] transition group-hover:scale-105">
                                      <Lock className="h-6 w-6" strokeWidth={1.8} />
                                    </span>
                                    <span className="mt-2.5 line-clamp-3 text-xs leading-snug font-medium text-[var(--muted)]">
                                      {course.title}
                                    </span>
                                  </button>
                                ) : (
                                  <Link
                                    to={courseHref}
                                    className="group flex w-[124px] flex-col items-center text-center sm:w-[146px]"
                                  >
                                    {isCompleted ? (
                                      <span className="flex h-16 w-16 items-center justify-center rounded-full bg-gradient-to-b from-emerald-400 to-emerald-600 text-white shadow-[0_8px_22px_rgba(16,185,129,0.35)] ring-4 ring-emerald-500/20 transition group-hover:scale-105">
                                        <Check className="h-7 w-7" strokeWidth={2.5} />
                                      </span>
                                    ) : (
                                      <span className="flex h-16 w-16 items-center justify-center rounded-full bg-gradient-to-b from-[#6ea1ff] to-[#4c6ef5] text-white shadow-[0_8px_22px_rgba(76,110,245,0.42)] ring-4 ring-[#6ea1ff]/25 transition group-hover:scale-105">
                                        <Play className="ml-0.5 h-6 w-6" strokeWidth={2} />
                                      </span>
                                    )}
                                    <span
                                      className={`mt-2.5 line-clamp-3 text-xs leading-snug font-bold ${
                                        isCompleted
                                          ? 'text-emerald-600 dark:text-emerald-400'
                                          : 'text-[#4c6ef5] dark:text-[#84abff]'
                                      }`}
                                    >
                                      {course.title}
                                    </span>
                                    <span
                                      className={`mt-1 text-[10px] font-bold tracking-wider uppercase ${
                                        isCompleted
                                          ? 'text-emerald-600 dark:text-emerald-400'
                                          : 'text-[#4c6ef5] dark:text-[#84abff]'
                                      }`}
                                    >
                                      {isCompleted
                                        ? 'CONCLUÍDO'
                                        : isStarted
                                          ? 'CONTINUAR'
                                          : 'COMEÇAR'}
                                    </span>
                                    {course.total > 0 && (
                                      <span className="mt-0.5 text-[10px] text-[var(--muted)]">
                                        {course.done}/{course.total}{' '}
                                        {course.total === 1 ? 'aula' : 'aulas'}
                                      </span>
                                    )}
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
              </div>
            )}
          </div>
        );
      })()}

      {/* Main Catalog View */}
      {!mode && !queryTerm && !trailId && (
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
              <div className="flex items-center justify-between">
                <h2 className="text-lg font-bold text-[var(--ink)]">Trilhas</h2>
                <span className="text-xs text-[var(--muted)]">
                  Caminhos guiados passo a passo
                </span>
              </div>
              <div className="grid sm:grid-cols-2 lg:grid-cols-3" style={{ gap: `${gapPx}px` }}>
                {data.trails.map((trail) => {
                  const storageKey = data.current_formation
                    ? `atelie-active-trail-${data.current_formation.id}`
                    : '';
                  const isActive =
                    storageKey && Number(localStorage.getItem(storageKey)) === trail.id;
                  return (
                    <Link
                      key={trail.id}
                      to={`/trilha/${trail.id}`}
                      className="group relative flex aspect-[16/9] flex-col justify-between overflow-hidden rounded-2xl border border-[var(--line)] bg-gradient-to-br from-[#2b265d] to-[#131129] p-4 text-white shadow-sm transition hover:-translate-y-0.5 hover:border-[var(--accent)] hover:shadow-xl"
                    >
                      {trail.cover_url && (
                        <img
                          src={trail.cover_url}
                          alt={trail.title}
                          className="absolute inset-0 h-full w-full object-cover transition duration-300 group-hover:scale-105"
                        />
                      )}
                      <div className="absolute inset-0 bg-gradient-to-t from-black/90 via-black/35 to-black/15" />

                      <div className="relative z-10 flex items-center justify-between gap-2">
                        <span className="flex h-8 w-8 items-center justify-center rounded-xl bg-black/50 text-base backdrop-blur-xs">
                          {trail.icon || '🧭'}
                        </span>
                        {isActive && (
                          <span className="rounded-full bg-[var(--accent)] px-2.5 py-0.5 text-[10px] font-bold text-white shadow">
                            Trilha ativa
                          </span>
                        )}
                      </div>

                      <div className="relative z-10 space-y-1">
                        <span className="text-base font-bold leading-snug">{trail.title}</span>
                        {trail.description && (
                          <p className="line-clamp-1 text-xs text-white/80">
                            {trail.description}
                          </p>
                        )}
                        {typeof trail.steps === 'number' && trail.steps > 0 && (
                          <p className="text-[11px] text-white/70">
                            {trail.completed_steps || 0} de {trail.steps}{' '}
                            {trail.steps === 1 ? 'etapa' : 'etapas'}
                          </p>
                        )}
                      </div>
                    </Link>
                  );
                })}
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
            <div className="space-y-6">
              {trailGroups.map((group) => {
                const hasNamedSections = group.sections.some((s) => Boolean(s.sectionTitle));
                if (!hasNamedSections) {
                  const shelfKey = `trail-${group.trailId}`;
                  const flatCourses = group.sections.flatMap((s) => s.courses);
                  return (
                    <CourseCarouselRow
                      key={shelfKey}
                      shelfKey={shelfKey}
                      title={group.trailTitle}
                      count={flatCourses.length}
                      courses={flatCourses}
                      gapPx={gapPx}
                      cardWidth={sizePreset.width}
                      gridClass={sizePreset.gridClass}
                      collapsed={Boolean(collapsedShelves[shelfKey])}
                      showAll={Boolean(showAllShelves[shelfKey])}
                      onToggleCollapse={() => toggleCollapsedShelf(shelfKey)}
                      onToggleShowAll={() =>
                        setShowAllShelves((prev) => ({
                          ...prev,
                          [shelfKey]: !prev[shelfKey],
                        }))
                      }
                      renderCard={renderCourseCard}
                    />
                  );
                }

                const groupKey = `group-${group.trailId}`;
                const groupCollapsed = Boolean(collapsedShelves[groupKey]);
                return (
                  <section
                    key={group.trailId}
                    className="space-y-4 border-t border-[var(--line)] pt-5 first:border-t-0 first:pt-0"
                  >
                    <button
                      type="button"
                      onClick={() => toggleCollapsedShelf(groupKey)}
                      className="group inline-flex items-center gap-2 text-left text-xl font-bold text-[var(--ink)] transition hover:text-[var(--accent)]"
                      style={{ fontFamily: 'var(--font-serif)' }}
                    >
                      {groupCollapsed ? (
                        <ChevronRight className="h-4 w-4 text-[var(--muted)] group-hover:text-[var(--accent)]" />
                      ) : (
                        <ChevronDown className="h-4 w-4 text-[var(--muted)] group-hover:text-[var(--accent)]" />
                      )}
                      <span>{group.trailTitle}</span>
                    </button>

                    {!groupCollapsed && (
                      <div className="space-y-5">
                        {group.sections.map((section) => {
                          const shelfKey = `trail-${group.trailId}-${section.sectionKey}`;
                          return (
                            <CourseCarouselRow
                              key={shelfKey}
                              shelfKey={shelfKey}
                              title={section.sectionTitle || 'Geral'}
                              count={section.courses.length}
                              courses={section.courses}
                              gapPx={gapPx}
                              cardWidth={sizePreset.width}
                              gridClass={sizePreset.gridClass}
                              collapsed={Boolean(collapsedShelves[shelfKey])}
                              showAll={Boolean(showAllShelves[shelfKey])}
                              onToggleCollapse={() =>
                                setCollapsedShelves((prev) => ({
                                  ...prev,
                                  [shelfKey]: !prev[shelfKey],
                                }))
                              }
                              onToggleShowAll={() =>
                                setShowAllShelves((prev) => ({
                                  ...prev,
                                  [shelfKey]: !prev[shelfKey],
                                }))
                              }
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
        </>
      )}
    </div>
  );
}
