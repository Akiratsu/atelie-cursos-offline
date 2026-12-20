import { useEffect, useMemo, useState } from 'react';
import {
  BookOpen,
  Check,
  Eraser,
  FolderOpen,
  History,
  Layers,
  Search,
  Sparkles,
  X,
} from 'lucide-react';
import type { AdminCatalogResponse, CourseSummary } from '../../types';
import { CourseWorkspace } from './CourseWorkspace';

const LAST_WORKBENCH_KEY = 'atelie_admin_last_workbench_v1';

interface WorkbenchPanelProps {
  catalog: AdminCatalogResponse;
  onOpenCoursePage: (courseId: number) => void;
  onEditCourseModal: (course: CourseSummary) => void;
  onOpenFolderImport: (
    courseId: number,
    opts?: { moduleId?: number; topic?: string; createNewSession?: boolean },
  ) => void;
  onDeleteCourse: (course: CourseSummary) => void;
  onCatalogChanged: () => void;
}

type CascadeSourceValue =
  | ''
  | `formation:${number}`
  | `category:${string}`
  | `trail:${number}`;

export function WorkbenchPanel({
  catalog,
  onOpenCoursePage,
  onEditCourseModal,
  onOpenFolderImport,
  onDeleteCourse,
  onCatalogChanged,
}: WorkbenchPanelProps) {
  const [cascadeSource, setCascadeSource] = useState<CascadeSourceValue>('');
  const [quickSearch, setQuickSearch] = useState('');
  const [checkedIds, setCheckedIds] = useState<number[]>([]);
  const [workbenchIds, setWorkbenchIds] = useState<number[]>([]);
  const [activeWorkbenchId, setActiveWorkbenchId] = useState<number | null>(null);
  const [lastSavedIds, setLastSavedIds] = useState<number[]>(() => {
    try {
      const raw = localStorage.getItem(LAST_WORKBENCH_KEY);
      if (!raw) return [];
      const parsed = JSON.parse(raw);
      return Array.isArray(parsed)
        ? parsed.map(Number).filter((n) => Number.isFinite(n) && n > 0)
        : [];
    } catch {
      return [];
    }
  });

  const activeFormations = useMemo(
    () => catalog.formations.filter((f) => !f.archived),
    [catalog.formations],
  );
  const guidedTrails = useMemo(
    () => catalog.trails.filter((t) => t.kind === 'trilha' && !t.archived),
    [catalog.trails],
  );
  const categories = useMemo(
    () => (catalog.categories || []).filter((c) => c.slug !== 'trilha'),
    [catalog.categories],
  );

  const courseById = useMemo(
    () => new Map(catalog.courses.map((c) => [c.id, c])),
    [catalog.courses],
  );
  const trailById = useMemo(
    () => new Map(catalog.trails.map((t) => [t.id, t])),
    [catalog.trails],
  );
  const formationById = useMemo(
    () => new Map(activeFormations.map((f) => [f.id, f])),
    [activeFormations],
  );

  const courseCountByFormation = useMemo(() => {
    const map = new Map<number, number>();
    for (const c of catalog.courses) {
      const t = trailById.get(c.trail_id);
      if (t) map.set(t.formation, (map.get(t.formation) || 0) + 1);
    }
    return map;
  }, [catalog.courses, trailById]);

  const courseIdsByGuidedTrail = useMemo(() => {
    const map = new Map<number, number[]>();
    for (const link of catalog.trail_courses || []) {
      const arr = map.get(link.trail_id) || [];
      arr.push(link.course_id);
      map.set(link.trail_id, arr);
    }
    for (const c of catalog.courses) {
      const t = trailById.get(c.trail_id);
      if (t?.kind === 'trilha') {
        const arr = map.get(t.id) || [];
        if (!arr.includes(c.id)) arr.push(c.id);
        map.set(t.id, arr);
      }
    }
    return map;
  }, [catalog.courses, catalog.trail_courses, trailById]);

  const validWorkbenchIds = useMemo(
    () => workbenchIds.filter((id) => courseById.has(id)),
    [workbenchIds, courseById],
  );
  const validLastSavedIds = useMemo(
    () => lastSavedIds.filter((id) => courseById.has(id)),
    [lastSavedIds, courseById],
  );

  useEffect(() => {
    if (validWorkbenchIds.length === 0) {
      setActiveWorkbenchId(null);
      return;
    }
    if (!activeWorkbenchId || !validWorkbenchIds.includes(activeWorkbenchId)) {
      setActiveWorkbenchId(validWorkbenchIds[0]);
    }
  }, [validWorkbenchIds, activeWorkbenchId]);

  const persistLastWorkbench = (ids: number[]) => {
    if (ids.length === 0) return;
    setLastSavedIds(ids);
    try {
      localStorage.setItem(LAST_WORKBENCH_KEY, JSON.stringify(ids.slice(0, 20)));
    } catch {
      // Ignore storage errors
    }
  };

  // Filtered list for the selected cascade source (only loaded when user picks a source or types a search)
  const cascadeCourses = useMemo(() => {
    const term = quickSearch.trim().toLowerCase();
    if (!cascadeSource && !term) return [];
    let base: CourseSummary[] = catalog.courses;

    if (cascadeSource.startsWith('formation:')) {
      const fid = Number(cascadeSource.slice('formation:'.length));
      const fTrailIds = new Set(
        catalog.trails
          .filter((t) => t.formation === fid && t.kind !== 'trilha')
          .map((t) => t.id),
      );
      base = catalog.courses.filter((c) => fTrailIds.has(c.trail_id));
    } else if (cascadeSource.startsWith('category:')) {
      const slug = cascadeSource.slice('category:'.length);
      const catFids = new Set(
        activeFormations.filter((f) => f.category === slug).map((f) => f.id),
      );
      const catTrailIds = new Set(
        catalog.trails
          .filter((t) => catFids.has(t.formation) && t.kind !== 'trilha')
          .map((t) => t.id),
      );
      base = catalog.courses.filter((c) => catTrailIds.has(c.trail_id));
    } else if (cascadeSource.startsWith('trail:')) {
      const tid = Number(cascadeSource.slice('trail:'.length));
      const ids = new Set(courseIdsByGuidedTrail.get(tid) || []);
      base = catalog.courses.filter((c) => ids.has(c.id));
    }

    if (!term) return base;
    return base.filter((c) => {
      const tr = trailById.get(c.trail_id);
      const fm = tr ? formationById.get(tr.formation) : null;
      return `${c.title} ${tr?.title || ''} ${fm?.title || ''}`.toLowerCase().includes(term);
    });
  }, [
    cascadeSource,
    quickSearch,
    catalog.courses,
    catalog.trails,
    activeFormations,
    courseIdsByGuidedTrail,
    trailById,
    formationById,
  ]);

  const openSingleInWorkbench = (courseId: number) => {
    setWorkbenchIds([courseId]);
    setActiveWorkbenchId(courseId);
    persistLastWorkbench([courseId]);
  };

  const openCheckedInWorkbench = () => {
    const valid = checkedIds.filter((id) => courseById.has(id));
    if (valid.length === 0) return;
    setWorkbenchIds(valid);
    setActiveWorkbenchId(valid[0]);
    persistLastWorkbench(valid);
  };

  const loadEntireSelectionToWorkbench = () => {
    const ids = cascadeCourses.map((c) => c.id);
    if (ids.length === 0) return;
    setWorkbenchIds(ids);
    setActiveWorkbenchId(ids[0]);
    setCheckedIds(ids);
    persistLastWorkbench(ids);
  };

  const removeFromWorkbench = (courseId: number) => {
    setWorkbenchIds((prev) => prev.filter((id) => id !== courseId));
  };

  const clearWorkbench = () => {
    setWorkbenchIds([]);
    setActiveWorkbenchId(null);
    setCheckedIds([]);
  };

  const toggleChecked = (courseId: number) => {
    setCheckedIds((prev) =>
      prev.includes(courseId) ? prev.filter((id) => id !== courseId) : [...prev, courseId],
    );
  };

  const activeCourse =
    activeWorkbenchId !== null ? courseById.get(activeWorkbenchId) || null : null;

  return (
    <div className="space-y-4 rounded-2xl border border-[var(--accent)]/35 bg-[var(--accent-soft)]/25 p-5">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h3 className="inline-flex items-center gap-2 text-base font-bold text-[var(--ink)]">
            <Layers className="h-4 w-4 text-[var(--accent)]" />
            Bancada de Edição Seletiva
            {validWorkbenchIds.length > 0 && (
              <span className="rounded-full bg-[var(--accent)] px-2 py-0.5 text-[11px] font-bold text-white">
                {validWorkbenchIds.length}{' '}
                {validWorkbenchIds.length === 1 ? 'curso aberto' : 'cursos abertos'}
              </span>
            )}
          </h3>
          <p className="text-xs text-[var(--muted)]">
            Filtre por Formação, Categoria ou Trilha, marque 1 ou vários cursos (inclusive de
            formações diferentes) e edite apenas o necessário sem pesar a tela.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {validWorkbenchIds.length === 0 && validLastSavedIds.length > 0 && (
            <button
              type="button"
              onClick={() => {
                setWorkbenchIds(validLastSavedIds);
                setActiveWorkbenchId(validLastSavedIds[0]);
              }}
              className="inline-flex items-center gap-1.5 rounded-xl border border-[var(--accent)]/40 bg-[var(--surface)] px-3 py-1.5 text-xs font-semibold text-[var(--accent)] hover:bg-[var(--accent)] hover:text-white"
            >
              <History className="h-3.5 w-3.5" />
              Reabrir último(s) curso(s) editado(s) ({validLastSavedIds.length})
            </button>
          )}
          {validWorkbenchIds.length > 0 && (
            <button
              type="button"
              onClick={clearWorkbench}
              className="inline-flex items-center gap-1.5 rounded-xl border border-[var(--line)] bg-[var(--surface)] px-3 py-1.5 text-xs font-semibold text-[var(--ink)] hover:border-red-500/40 hover:text-[var(--danger)]"
            >
              <Eraser className="h-3.5 w-3.5" />
              Limpar Bancada
            </button>
          )}
        </div>
      </div>

      {/* Mode 1: Cascade Filter + Instant Search */}
      <div className="grid gap-3 sm:grid-cols-[1.15fr_1fr_auto]">
        <select
          value={cascadeSource}
          onChange={(e) => setCascadeSource(e.target.value as CascadeSourceValue)}
          aria-label="Selecionar Formação, Categoria ou Trilha"
          className="rounded-xl border border-[var(--line)] bg-[var(--surface)] px-3 py-2 text-xs font-medium text-[var(--ink)] outline-none focus:border-[var(--accent)]"
        >
          <option value="">
            1. Escolha uma Formação, Categoria ou Trilha ({catalog.courses.length} cursos no acervo)...
          </option>
          <optgroup label="Formações & Especializações">
            {activeFormations.map((f) => (
              <option key={`f-${f.id}`} value={`formation:${f.id}`}>
                {f.title} ({courseCountByFormation.get(f.id) || 0} cursos)
              </option>
            ))}
          </optgroup>
          {categories.length > 0 && (
            <optgroup label="Categorias do Menu">
              {categories.map((cat) => {
                const catCount = activeFormations
                  .filter((f) => f.category === cat.slug)
                  .reduce((acc, f) => acc + (courseCountByFormation.get(f.id) || 0), 0);
                return (
                  <option key={`c-${cat.slug}`} value={`category:${cat.slug}`}>
                    Categoria: {cat.label} ({catCount} cursos)
                  </option>
                );
              })}
            </optgroup>
          )}
          {guidedTrails.length > 0 && (
            <optgroup label="Trilhas Guiadas">
              {guidedTrails.map((t) => (
                <option key={`t-${t.id}`} value={`trail:${t.id}`}>
                  Trilha: {t.title} ({(courseIdsByGuidedTrail.get(t.id) || []).length} etapas)
                </option>
              ))}
            </optgroup>
          )}
        </select>

        <div className="relative">
          <Search className="pointer-events-none absolute top-1/2 left-3 h-3.5 w-3.5 -translate-y-1/2 text-[var(--muted)]" />
          <input
            type="search"
            value={quickSearch}
            onChange={(e) => setQuickSearch(e.target.value)}
            placeholder="2. Busca rápida por título do curso..."
            className="w-full rounded-xl border border-[var(--line)] bg-[var(--surface)] py-2 pr-3 pl-8 text-xs text-[var(--ink)] outline-none focus:border-[var(--accent)]"
          />
        </div>

        <div className="flex flex-wrap gap-2">
          {checkedIds.length > 0 && (
            <button
              type="button"
              onClick={openCheckedInWorkbench}
              className="inline-flex items-center gap-1.5 rounded-xl bg-[var(--accent)] px-3.5 py-2 text-xs font-semibold text-white hover:bg-[var(--accent-hover)]"
            >
              <Check className="h-3.5 w-3.5" />
              Abrir Selecionados na Bancada ({checkedIds.length})
            </button>
          )}
          {cascadeSource && cascadeCourses.length > 0 && (
            <button
              type="button"
              onClick={loadEntireSelectionToWorkbench}
              className="inline-flex items-center gap-1.5 rounded-xl border border-[var(--line)] bg-[var(--surface)] px-3 py-2 text-xs font-semibold text-[var(--ink)] hover:border-[var(--accent)]"
              title="Carrega todos os cursos listados abaixo na bancada"
            >
              <FolderOpen className="h-3.5 w-3.5 text-[var(--accent)]" />
              Carregar Formação Completa ({cascadeCourses.length})
            </button>
          )}
        </div>
      </div>

      {/* Mode 2: Lightweight Cascade Result List with Checkboxes + Single Click */}
      {(cascadeSource || quickSearch.trim()) && (
        <div className="rounded-xl border border-[var(--line)] bg-[var(--surface)] p-3">
          {cascadeCourses.length === 0 ? (
            <p className="py-3 text-center text-xs text-[var(--muted)]">
              Nenhum curso encontrado para este filtro.
            </p>
          ) : (
            <div className="max-h-60 space-y-1.5 overflow-y-auto pr-1">
              {cascadeCourses.map((course) => {
                const isChecked = checkedIds.includes(course.id);
                const tr = trailById.get(course.trail_id);
                const fm = tr ? formationById.get(tr.formation) : null;
                return (
                  <div
                    key={course.id}
                    className={`flex flex-wrap items-center justify-between gap-2 rounded-xl border px-3 py-2 text-xs transition ${
                      isChecked
                        ? 'border-[var(--accent)] bg-[var(--accent-soft)]/40'
                        : 'border-[var(--line)] bg-[var(--bg)]/60 hover:border-[var(--accent)]/50'
                    }`}
                  >
                    <label className="flex min-w-0 flex-1 cursor-pointer items-center gap-2.5">
                      <input
                        type="checkbox"
                        checked={isChecked}
                        onChange={() => toggleChecked(course.id)}
                        className="h-4 w-4 shrink-0 accent-[var(--accent)]"
                      />
                      <span className="min-w-0">
                        <span className="block truncate font-semibold text-[var(--ink)]">
                          {course.title}
                        </span>
                        <span className="block truncate text-[10px] text-[var(--muted)]">
                          {fm ? `${fm.title} • ` : ''}
                          {tr?.title || ''} • {course.module_count}{' '}
                          {course.module_count === 1 ? 'sessão' : 'sessões'} •{' '}
                          {course.lesson_count} aulas
                        </span>
                      </span>
                    </label>
                    <div className="flex items-center gap-1.5">
                      <button
                        type="button"
                        onClick={() => openSingleInWorkbench(course.id)}
                        className="rounded-lg bg-[var(--accent-soft)] px-2.5 py-1 text-[11px] font-bold text-[var(--accent)] hover:bg-[var(--accent)] hover:text-white"
                      >
                        Editar na Bancada
                      </button>
                      <button
                        type="button"
                        onClick={() => onOpenCoursePage(course.id)}
                        className="rounded-lg border border-[var(--line)] bg-[var(--surface)] px-2 py-1 text-[11px] font-semibold text-[var(--muted)] hover:text-[var(--ink)]"
                        title="Abrir tela dedicada deste curso"
                      >
                        Tela cheia
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}

      {/* Lazy-Loaded Workbench Tabs & Active CourseWorkspace */}
      {validWorkbenchIds.length === 0 ? (
        <div className="rounded-xl border border-dashed border-[var(--line)] bg-[var(--surface)]/70 px-4 py-6 text-center">
          <Sparkles className="mx-auto mb-1.5 h-5 w-5 text-[var(--accent)]" />
          <p className="text-xs font-semibold text-[var(--ink)]">
            Bancada limpa — nenhum curso renderizado ainda
          </p>
          <p className="mt-0.5 text-[11px] text-[var(--muted)]">
            Escolha uma formação/trilha ou busque acima e abra 1 ou mais cursos sob demanda.
          </p>
        </div>
      ) : (
        <div className="space-y-4">
          {/* Open Courses Chips / Switcher */}
          <div className="flex flex-wrap items-center gap-2">
            {validWorkbenchIds.map((cid) => {
              const cObj = courseById.get(cid);
              if (!cObj) return null;
              const isActive = activeWorkbenchId === cid;
              return (
                <div
                  key={`wb-tab-${cid}`}
                  className={`inline-flex items-center gap-1.5 rounded-xl border px-3 py-1.5 text-xs font-semibold transition ${
                    isActive
                      ? 'border-[var(--accent)] bg-[var(--accent)] text-white shadow-xs'
                      : 'border-[var(--line)] bg-[var(--surface)] text-[var(--ink)] hover:border-[var(--accent)]'
                  }`}
                >
                  <button
                    type="button"
                    onClick={() => setActiveWorkbenchId(cid)}
                    className="inline-flex max-w-[240px] items-center gap-1.5 truncate text-left"
                  >
                    <BookOpen className="h-3.5 w-3.5 shrink-0" />
                    <span className="truncate">{cObj.title}</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => removeFromWorkbench(cid)}
                    title="Remover da bancada"
                    className={`rounded-md p-0.5 transition ${
                      isActive
                        ? 'text-white/80 hover:bg-white/20 hover:text-white'
                        : 'text-[var(--muted)] hover:bg-red-500/10 hover:text-[var(--danger)]'
                    }`}
                  >
                    <X className="h-3.5 w-3.5" />
                  </button>
                </div>
              );
            })}
          </div>

          {/* Active Course Workspace (single active course rendered at a time for instant @dnd-kit) */}
          {activeCourse && (
            <div className="rounded-2xl border border-[var(--line)] bg-[var(--bg)] p-3">
              <CourseWorkspace
                key={`wb-ws-${activeCourse.id}`}
                courseId={activeCourse.id}
                onEditCourse={() => onEditCourseModal(activeCourse)}
                onOpenFolderImport={(opts) => onOpenFolderImport(activeCourse.id, opts)}
                onDeleteCourse={() => onDeleteCourse(activeCourse)}
                onCatalogChanged={onCatalogChanged}
              />
            </div>
          )}
        </div>
      )}
    </div>
  );
}
