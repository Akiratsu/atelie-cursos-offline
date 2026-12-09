import { useState } from 'react';
import {
  BookOpen,
  Check,
  ChevronDown,
  ChevronRight,
  Focus,
  FolderTree,
  Layers,
  MapPin,
  Plus,
  Search,
  Sparkles,
} from 'lucide-react';
import type { AdminCatalogResponse } from '../../types';

interface CatalogSidebarProps {
  catalog: AdminCatalogResponse;
  selectedFormationId: number | null;
  selectedTrailId: number | null;
  selectedCourseId: number | null;
  editingFormationIds?: number[];
  onClearEditingFocus?: () => void;
  onIsolateFormation?: (id: number) => void;
  onSelectOverview: () => void;
  onSelectFormation: (id: number) => void;
  onSelectTrail: (id: number) => void;
  onSelectCourse: (id: number) => void;
  onNewFormation: () => void;
  onNewGuidedTrail?: () => void;
}

export function CatalogSidebar({
  catalog,
  selectedFormationId,
  selectedTrailId,
  selectedCourseId,
  editingFormationIds = [],
  onClearEditingFocus,
  onIsolateFormation,
  onSelectOverview,
  onSelectFormation,
  onSelectTrail,
  onSelectCourse,
  onNewFormation,
  onNewGuidedTrail,
}: CatalogSidebarProps) {
  const [search, setSearch] = useState('');
  const [expanded, setExpanded] = useState<Record<string, boolean>>({});

  const activeFormations = catalog.formations.filter((f) => !f.archived);
  const focusSet = new Set(editingFormationIds);
  const visibleFormations =
    focusSet.size > 0
      ? activeFormations.filter((f) => focusSet.has(f.id))
      : activeFormations;
  const guidedTrails = catalog.trails.filter(
    (t) =>
      t.kind === 'trilha' &&
      !t.archived &&
      (focusSet.size === 0 ||
        (t.formation_ids || []).length === 0 ||
        (t.formation_ids || []).some((fid) => focusSet.has(fid))),
  );
  const trailCoursesMap = new Map<number, number[]>();
  for (const link of catalog.trail_courses || []) {
    const arr = trailCoursesMap.get(link.trail_id) || [];
    arr.push(link.course_id);
    trailCoursesMap.set(link.trail_id, arr);
  }
  const categoryLabelMap = new Map(
    (catalog.categories || []).map((c) => [c.slug, c.label]),
  );
  const term = search.trim().toLowerCase();

  const toggle = (key: string, currentOpen: boolean) => {
    setExpanded((prev) => ({ ...prev, [key]: !currentOpen }));
  };

  return (
    <aside className="flex h-full flex-col rounded-2xl border border-[var(--line)] bg-[var(--surface)]">
      <div className="border-b border-[var(--line)] p-3.5">
        <div className="mb-2.5 flex items-center justify-between">
          <button
            type="button"
            onClick={onSelectOverview}
            className="inline-flex items-center gap-2 text-xs font-bold uppercase tracking-wider text-[var(--muted)] hover:text-[var(--accent)]"
          >
            <FolderTree className="h-4 w-4" />
            Catálogo
          </button>
          <button
            type="button"
            onClick={onNewFormation}
            className="inline-flex items-center gap-1 rounded-lg bg-[var(--accent-soft)] px-2 py-1 text-xs font-semibold text-[var(--accent)] hover:bg-[var(--accent)] hover:text-white"
            title="Criar Formação, Especialização ou Trilha"
          >
            <Plus className="h-3.5 w-3.5" />
            Portal
          </button>
        </div>

        <div className="relative">
          <Search className="pointer-events-none absolute top-1/2 left-2.5 h-3.5 w-3.5 -translate-y-1/2 text-[var(--muted)]" />
          <input
            type="search"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Filtrar árvore..."
            className="w-full rounded-lg border border-[var(--line)] bg-[var(--bg)] py-1.5 pr-2.5 pl-8 text-xs text-[var(--ink)] outline-none focus:border-[var(--accent)]"
          />
        </div>

        {focusSet.size > 0 && (
          <div className="mt-2.5 flex items-center justify-between gap-2 rounded-lg border border-[var(--accent)]/35 bg-[var(--accent-soft)] px-2.5 py-1.5 text-[11px]">
            <span className="inline-flex items-center gap-1 font-semibold text-[var(--accent)]">
              <Check className="h-3 w-3" />
              Área de Edição ({visibleFormations.length})
            </span>
            {onClearEditingFocus && (
              <button
                type="button"
                onClick={onClearEditingFocus}
                className="font-bold text-[var(--ink)] hover:text-[var(--accent)] hover:underline"
              >
                Ver todas
              </button>
            )}
          </div>
        )}
      </div>

      <div className="flex-1 space-y-1 overflow-y-auto p-2.5">
        {visibleFormations.length === 0 && (
          <p className="px-2 py-4 text-center text-xs text-[var(--muted)]">
            Nenhuma formação ativa. Crie a primeira acima.
          </p>
        )}

        {visibleFormations.map((formation) => {
          const catalogGroups = catalog.trails.filter(
            (t) => t.formation === formation.id && t.kind !== 'trilha',
          );
          const fKey = `f-${formation.id}`;
          const fOpen = term
            ? true
            : expanded[fKey] ??
              (selectedFormationId === formation.id || visibleFormations.length === 1);
          const fMatch = !term || formation.title.toLowerCase().includes(term);

          const matchingTrails = catalogGroups.filter((trail) => {
            if (!term || fMatch) return true;
            if (trail.title.toLowerCase().includes(term)) return true;
            return catalog.courses.some(
              (c) => c.trail_id === trail.id && c.title.toLowerCase().includes(term),
            );
          });

          if (term && !fMatch && matchingTrails.length === 0) return null;
          const catShort =
            categoryLabelMap.get(formation.category)?.slice(0, 6) ||
            (formation.category === 'especializacao' ? 'Espec.' : 'Form.');

          return (
            <div key={formation.id} className="space-y-0.5">
              <div
                className={`group/frow flex items-center gap-1 rounded-xl px-2 py-1.5 text-sm transition ${
                  selectedFormationId === formation.id && !selectedTrailId && !selectedCourseId
                    ? 'bg-[var(--accent-soft)] font-semibold text-[var(--accent)]'
                    : 'text-[var(--ink)] hover:bg-[var(--surface-muted)]'
                }`}
              >
                <button
                  type="button"
                  onClick={() => toggle(fKey, fOpen)}
                  className="rounded p-0.5 text-[var(--muted)] hover:text-[var(--ink)]"
                  aria-label="Expandir formação"
                >
                  {fOpen ? <ChevronDown className="h-3.5 w-3.5" /> : <ChevronRight className="h-3.5 w-3.5" />}
                </button>
                <button
                  type="button"
                  onClick={() => onSelectFormation(formation.id)}
                  className="flex min-w-0 flex-1 items-center gap-1.5 text-left"
                >
                  <Sparkles className="h-3.5 w-3.5 shrink-0 text-[var(--accent)]" />
                  <span className="truncate">{formation.title}</span>
                </button>
                {onIsolateFormation && focusSet.size !== 1 && (
                  <button
                    type="button"
                    onClick={() => onIsolateFormation(formation.id)}
                    title="Focar apenas esta formação na Área de Edição"
                    className="hidden rounded p-0.5 text-[var(--muted)] hover:text-[var(--accent)] group-hover/frow:inline-flex"
                  >
                    <Focus className="h-3 w-3" />
                  </button>
                )}
                <span className="shrink-0 rounded bg-[var(--surface-muted)] px-1.5 py-0.5 text-[9px] font-bold text-[var(--muted)] uppercase">
                  {catShort}
                </span>
              </div>

              {fOpen && (
                <div className="ml-3.5 space-y-0.5 border-l border-[var(--line)] pl-2">
                  {matchingTrails.map((trail) => {
                    const courses = catalog.courses.filter((c) => c.trail_id === trail.id);
                    const tKey = `t-${trail.id}`;
                    const tOpen = term ? true : expanded[tKey] ?? selectedTrailId === trail.id;
                    const tMatch = !term || trail.title.toLowerCase().includes(term) || fMatch;
                    const visibleCourses = courses.filter(
                      (c) => !term || tMatch || c.title.toLowerCase().includes(term),
                    );

                    return (
                      <div key={trail.id} className="space-y-0.5">
                        <div
                          className={`flex items-center gap-1 rounded-lg px-2 py-1 text-xs transition ${
                            selectedTrailId === trail.id && !selectedCourseId
                              ? 'bg-[var(--accent-soft)] font-semibold text-[var(--accent)]'
                              : 'text-[var(--ink)] hover:bg-[var(--surface-muted)]'
                          }`}
                        >
                          <button
                            type="button"
                            onClick={() => toggle(tKey, tOpen)}
                            className="rounded p-0.5 text-[var(--muted)]"
                            aria-label="Expandir grupo"
                          >
                            {tOpen ? (
                              <ChevronDown className="h-3 w-3" />
                            ) : (
                              <ChevronRight className="h-3 w-3" />
                            )}
                          </button>
                          <button
                            type="button"
                            onClick={() => onSelectTrail(trail.id)}
                            className="flex min-w-0 flex-1 items-center gap-1.5 text-left"
                          >
                            <Layers className="h-3 w-3 shrink-0 text-[var(--muted)]" />
                            <span className="truncate">{trail.title}</span>
                          </button>
                          <span className="text-[10px] text-[var(--muted)]">{courses.length}</span>
                        </div>

                        {tOpen && visibleCourses.length > 0 && (
                          <div className="ml-3.5 space-y-0.5 border-l border-[var(--line)] pl-2">
                            {visibleCourses.map((course) => (
                              <button
                                key={course.id}
                                type="button"
                                onClick={() => onSelectCourse(course.id)}
                                className={`flex w-full items-center justify-between gap-1.5 rounded-lg px-2 py-1 text-left text-xs transition ${
                                  selectedCourseId === course.id
                                    ? 'bg-[var(--accent)] font-semibold text-white'
                                    : 'text-[var(--muted)] hover:bg-[var(--surface-muted)] hover:text-[var(--ink)]'
                                }`}
                              >
                                <span className="flex min-w-0 items-center gap-1.5">
                                  <BookOpen className="h-3 w-3 shrink-0" />
                                  <span className="truncate">{course.title}</span>
                                </span>
                                <span
                                  className={`shrink-0 text-[10px] ${
                                    selectedCourseId === course.id ? 'text-white/80' : 'text-[var(--muted)]'
                                  }`}
                                >
                                  {course.lesson_count}
                                </span>
                              </button>
                            ))}
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          );
        })}
        {/* Separate Section: Guided Trilhas (N:N across Formações) */}
        <div className="mt-3 border-t border-[var(--line)] pt-3">
          <div className="mb-1.5 flex items-center justify-between px-1">
            <span className="inline-flex items-center gap-1.5 text-[10px] font-bold tracking-wider text-[var(--muted)] uppercase">
              <MapPin className="h-3 w-3 text-[var(--accent)]" />
              Trilhas Guiadas
            </span>
            {onNewGuidedTrail && (
              <button
                type="button"
                onClick={onNewGuidedTrail}
                className="inline-flex items-center gap-0.5 rounded-md bg-[var(--accent-soft)] px-1.5 py-0.5 text-[10px] font-semibold text-[var(--accent)] hover:bg-[var(--accent)] hover:text-white"
              >
                <Plus className="h-2.5 w-2.5" />
                Trilha
              </button>
            )}
          </div>

          {guidedTrails.length === 0 ? (
            <p className="px-2 py-2 text-[11px] text-[var(--muted)]">
              Nenhuma trilha guiada ainda.
            </p>
          ) : (
            <div className="space-y-0.5">
              {guidedTrails
                .filter(
                  (t) =>
                    !term ||
                    t.title.toLowerCase().includes(term) ||
                    (trailCoursesMap.get(t.id) || []).some((cid) =>
                      catalog.courses
                        .find((c) => c.id === cid)
                        ?.title.toLowerCase()
                        .includes(term),
                    ),
                )
                .map((trail) => {
                  const linkIds = trailCoursesMap.get(trail.id) || [];
                  const stepCourses = linkIds.length
                    ? linkIds
                        .map((cid) => catalog.courses.find((c) => c.id === cid))
                        .filter((c): c is NonNullable<typeof c> => Boolean(c))
                    : catalog.courses.filter((c) => c.trail_id === trail.id);
                  const gtKey = `gt-${trail.id}`;
                  const tOpen = term ? true : expanded[gtKey] ?? selectedTrailId === trail.id;
                  return (
                    <div key={`guided-${trail.id}`} className="space-y-0.5">
                      <div
                        className={`flex items-center gap-1 rounded-xl px-1.5 py-1.5 text-xs transition ${
                          selectedTrailId === trail.id && !selectedCourseId
                            ? 'bg-[var(--accent-soft)] font-semibold text-[var(--accent)]'
                            : 'text-[var(--ink)] hover:bg-[var(--surface-muted)]'
                        }`}
                      >
                        <button
                          type="button"
                          onClick={() => toggle(gtKey, tOpen)}
                          className="rounded p-0.5 text-[var(--muted)] hover:text-[var(--ink)]"
                          aria-label="Expandir etapas da trilha"
                        >
                          {tOpen ? (
                            <ChevronDown className="h-3 w-3" />
                          ) : (
                            <ChevronRight className="h-3 w-3" />
                          )}
                        </button>
                        <button
                          type="button"
                          onClick={() => onSelectTrail(trail.id)}
                          className="flex min-w-0 flex-1 items-center gap-1.5 text-left"
                        >
                          <span className="shrink-0 text-sm">{trail.icon || '🧭'}</span>
                          <span className="truncate">{trail.title}</span>
                        </button>
                        <span className="shrink-0 text-[10px] text-[var(--muted)]">
                          {stepCourses.length}
                        </span>
                      </div>

                      {tOpen && stepCourses.length > 0 && (
                        <div className="ml-4 space-y-0.5 border-l border-[var(--line)] pl-2">
                          {stepCourses.map((course) => (
                            <button
                              key={`gt-${trail.id}-c-${course.id}`}
                              type="button"
                              onClick={() => onSelectCourse(course.id)}
                              className={`flex w-full items-center justify-between gap-1.5 rounded-lg px-2 py-1 text-left text-xs transition ${
                                selectedCourseId === course.id
                                  ? 'bg-[var(--accent)] font-semibold text-white'
                                  : 'text-[var(--muted)] hover:bg-[var(--surface-muted)] hover:text-[var(--ink)]'
                              }`}
                            >
                              <span className="flex min-w-0 items-center gap-1.5">
                                <BookOpen className="h-3 w-3 shrink-0" />
                                <span className="truncate">{course.title}</span>
                              </span>
                              <span
                                className={`shrink-0 text-[10px] ${
                                  selectedCourseId === course.id
                                    ? 'text-white/80'
                                    : 'text-[var(--muted)]'
                                }`}
                              >
                                {course.lesson_count}
                              </span>
                            </button>
                          ))}
                        </div>
                      )}
                    </div>
                  );
                })}
            </div>
          )}
        </div>
      </div>
    </aside>
  );
}
