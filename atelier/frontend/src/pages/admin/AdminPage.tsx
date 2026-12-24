import React, { useCallback, useEffect, useState } from 'react';
import {
  DndContext,
  PointerSensor,
  closestCenter,
  useSensor,
  useSensors,
  type DragEndEvent,
} from '@dnd-kit/core';
import {
  SortableContext,
  arrayMove,
  rectSortingStrategy,
  useSortable,
  verticalListSortingStrategy,
} from '@dnd-kit/sortable';
import { CSS } from '@dnd-kit/utilities';
import {
  Archive,
  ArchiveRestore,
  BookOpen,
  Check,
  ChevronRight,
  Cpu,
  DatabaseBackup,
  Edit3,
  FolderPlus,
  FolderUp,
  GripVertical,
  Layers,
  Link2,
  Lock,
  MapPin,
  Plus,
  Sparkles,
  Subtitles,
  Tag,
  Trash2,
  Unlink,
  Users,
  X,
} from 'lucide-react';
import { useSearchParams } from 'react-router-dom';
import { ApiError, apiFetch, uploadWithProgress } from '../../api/client';
import { ConfirmDialog } from '../../components/ConfirmDialog';
import { BatchCoverModal, CoverGeneratorModal } from '../../components/CoverGeneratorModal';
import { DropzoneField } from '../../components/DropzoneField';
import { useAuth } from '../../context/AuthContext';
import type {
  AdminCatalogResponse,
  CourseSummary,
  Formation,
  Trail,
} from '../../types';
import { formatDuration } from '../../utils/format';
import { BackupPanel } from './BackupPanel';
import { CatalogSidebar } from './CatalogSidebar';
import { CourseModal } from './CourseModal';
import { CourseWorkspace } from './CourseWorkspace';
import { FolderImportModal } from './FolderImportModal';
import { FormationModal } from './FormationModal';
import { LinksEbooksPanel } from './LinksEbooksPanel';
import { SubtitlesPanel } from './SubtitlesPanel';
import { SystemPanel } from './SystemPanel';
import { UsersPanel } from './UsersPanel';
import { WorkbenchPanel } from './WorkbenchPanel';

function SortableTrailCard({
  trail,
  courseCount,
  linkedFormationNames,
  onOpen,
  onEdit,
  onDelete,
}: {
  trail: Trail;
  courseCount: number;
  linkedFormationNames?: string[];
  onOpen: () => void;
  onEdit: () => void;
  onDelete: () => void;
}) {
  const { attributes, listeners, setNodeRef, transform, transition } = useSortable({
    id: `trail-${trail.id}`,
  });

  return (
    <div
      ref={setNodeRef}
      style={{ transform: CSS.Transform.toString(transform), transition }}
      className="flex items-center justify-between gap-3 rounded-2xl border border-[var(--line)] bg-[var(--surface)] p-4 transition hover:border-[var(--accent)]/60"
    >
      <div className="flex min-w-0 flex-1 items-center gap-3">
        <button
          type="button"
          {...attributes}
          {...listeners}
          className="cursor-grab rounded p-1 text-[var(--muted)] hover:bg-[var(--surface-muted)]"
          title="Arrastar para reordenar"
        >
          <GripVertical className="h-4 w-4" />
        </button>

        {trail.cover_url ? (
          <img
            src={trail.cover_url}
            alt={trail.title}
            className="h-12 w-20 shrink-0 rounded-lg border border-[var(--line)] object-cover"
          />
        ) : (
          <div className="flex h-12 w-20 shrink-0 items-center justify-center rounded-lg bg-[var(--surface-muted)] text-lg text-[var(--muted)]">
            {trail.icon ? <span>{trail.icon}</span> : <Layers className="h-5 w-5" />}
          </div>
        )}

        <button type="button" onClick={onOpen} className="min-w-0 flex-1 text-left">
          <div className="flex flex-wrap items-center gap-1.5">
            <h3 className="truncate text-sm font-bold text-[var(--ink)] hover:text-[var(--accent)]">
              {trail.title}
            </h3>
            {trail.kind === 'trilha' && (
              <span className="rounded bg-[var(--accent-soft)] px-1.5 py-0.5 text-[10px] font-bold text-[var(--accent)]">
                Trilha Guiada
              </span>
            )}
          </div>
          {trail.description ? (
            <p className="truncate text-xs text-[var(--muted)]">{trail.description}</p>
          ) : null}
          <p className="text-[11px] text-[var(--muted)]">
            {courseCount} {courseCount === 1 ? 'curso' : 'cursos'} • Posição {trail.position}
            {linkedFormationNames && linkedFormationNames.length > 0
              ? ` • Vinculada: ${linkedFormationNames.join(', ')}`
              : ''}
          </p>
        </button>
      </div>

      <div className="flex items-center gap-1.5">
        <button
          type="button"
          onClick={onOpen}
          className="rounded-xl bg-[var(--accent-soft)] px-3 py-1.5 text-xs font-semibold text-[var(--accent)] hover:bg-[var(--accent)] hover:text-white"
        >
          Abrir cursos
        </button>
        <button
          type="button"
          onClick={onEdit}
          className="rounded-xl border border-[var(--line)] p-2 text-[var(--muted)] hover:text-[var(--ink)]"
          title="Editar"
        >
          <Edit3 className="h-4 w-4" />
        </button>
        <button
          type="button"
          onClick={onDelete}
          className="rounded-xl border border-[var(--line)] p-2 text-[var(--muted)] hover:text-[var(--danger)]"
          title="Excluir"
        >
          <Trash2 className="h-4 w-4" />
        </button>
      </div>
    </div>
  );
}

function SortableCourseCard({
  course,
  sharedBadge,
  onOpen,
  onUnlink,
  onDelete,
}: {
  course: CourseSummary;
  sharedBadge?: boolean;
  onOpen: () => void;
  onUnlink?: () => void;
  onDelete?: () => void;
}) {
  const { attributes, listeners, setNodeRef, transform, transition } = useSortable({
    id: `course-${course.id}`,
  });

  return (
    <div
      ref={setNodeRef}
      style={{ transform: CSS.Transform.toString(transform), transition }}
      className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-[var(--line)] bg-[var(--surface)] p-4 transition hover:border-[var(--accent)]/60"
    >
      <div className="flex min-w-0 flex-1 items-center gap-3">
        <button
          type="button"
          {...attributes}
          {...listeners}
          className="cursor-grab rounded p-1 text-[var(--muted)] hover:bg-[var(--surface-muted)]"
          title="Arrastar para reordenar"
        >
          <GripVertical className="h-4 w-4" />
        </button>

        {course.cover_url ? (
          <img
            src={course.cover_url}
            alt={course.cover_alt}
            className="h-16 w-11 shrink-0 rounded-lg border border-[var(--line)] object-cover"
          />
        ) : (
          <div className="flex h-16 w-11 shrink-0 items-center justify-center rounded-lg bg-[var(--accent-soft)] text-[var(--accent)]">
            <BookOpen className="h-5 w-5" />
          </div>
        )}

        <button type="button" onClick={onOpen} className="min-w-0 flex-1 text-left">
          <div className="flex flex-wrap items-center gap-1.5">
            <h4 className="truncate text-sm font-bold text-[var(--ink)] hover:text-[var(--accent)]">
              {course.title}
            </h4>
            {sharedBadge && (
              <span className="rounded bg-[var(--surface-muted)] px-1.5 py-0.5 text-[10px] font-semibold text-[var(--muted)]">
                Vinculado
              </span>
            )}
          </div>
          <p className="mt-0.5 text-xs text-[var(--muted)]">
            {course.module_count} {course.module_count === 1 ? 'sessão' : 'sessões'} • {course.lesson_count} aulas
            {course.total_duration > 0 ? ` • ${formatDuration(course.total_duration)}` : ''}
          </p>
        </button>
      </div>

      <div className="flex items-center gap-1.5">
        <button
          type="button"
          onClick={onOpen}
          className="rounded-xl bg-[var(--accent)] px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-[var(--accent-hover)]"
        >
          Gerenciar Aulas &amp; Vídeos
        </button>
        {onUnlink && (
          <button
            type="button"
            onClick={onUnlink}
            className="rounded-xl border border-[var(--line)] p-2 text-[var(--muted)] hover:border-amber-500/40 hover:text-amber-500"
            title="Desvincular desta trilha (não exclui o curso)"
          >
            <Unlink className="h-4 w-4" />
          </button>
        )}
        {onDelete && (
          <button
            type="button"
            onClick={onDelete}
            className="rounded-xl border border-[var(--line)] p-2 text-[var(--muted)] hover:text-[var(--danger)]"
            title="Excluir curso"
          >
            <Trash2 className="h-4 w-4" />
          </button>
        )}
      </div>
    </div>
  );
}

function SortableFormationCard({
  formation,
  catLabel,
  groupCount,
  linkedGuidedCount,
  inEditingArea,
  onToggleEditing,
  onEdit,
  onDelete,
  onIsolate,
  onOpen,
}: {
  formation: Formation;
  catLabel: string;
  groupCount: number;
  linkedGuidedCount: number;
  inEditingArea: boolean;
  onToggleEditing: () => void;
  onEdit: () => void;
  onDelete: () => void;
  onIsolate: () => void;
  onOpen: () => void;
}) {
  const { attributes, listeners, setNodeRef, transform, transition } = useSortable({
    id: `formation-${formation.id}`,
  });

  return (
    <div
      ref={setNodeRef}
      style={{ transform: CSS.Transform.toString(transform), transition }}
      className={`flex flex-col overflow-hidden rounded-2xl border bg-[var(--surface)] transition ${
        inEditingArea
          ? 'border-[var(--accent)] ring-2 ring-[var(--accent)]/25'
          : 'border-[var(--line)] hover:border-[var(--accent)]'
      }`}
    >
      <div className="relative">
        {formation.cover_url ? (
          <img
            src={formation.cover_url}
            alt={formation.cover_alt}
            className="aspect-video w-full object-cover"
          />
        ) : (
          <div className="flex aspect-video w-full items-center justify-center bg-[var(--accent-soft)] text-3xl text-[var(--accent)]">
            ◩
          </div>
        )}
        <button
          type="button"
          {...attributes}
          {...listeners}
          className="absolute top-2.5 left-2.5 inline-flex cursor-grab items-center gap-1 rounded-full bg-black/65 px-2 py-1 text-[11px] font-bold text-white backdrop-blur-xs hover:bg-black/85"
          title="Arrastar para reordenar formação"
        >
          <GripVertical className="h-3.5 w-3.5" />
        </button>
        <button
          type="button"
          onClick={onToggleEditing}
          className={`absolute top-2.5 right-2.5 inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-[11px] font-bold shadow-md transition ${
            inEditingArea
              ? 'bg-[var(--accent)] text-white'
              : 'bg-black/65 text-white backdrop-blur-xs hover:bg-black/85'
          }`}
          title="Marcar / desmarcar para Área de Edição Multi"
        >
          {inEditingArea ? (
            <>
              <Check className="h-3 w-3" /> Na Área (Multi)
            </>
          ) : (
            <>
              <Plus className="h-3 w-3" /> Área de Edição
            </>
          )}
        </button>
      </div>
      <div className="flex flex-1 flex-col p-4">
        <span className="text-[11px] font-bold uppercase tracking-wider text-[var(--accent)]">
          {catLabel}
        </span>
        <h3 className="mt-1 text-base font-bold text-[var(--ink)]">{formation.title}</h3>
        {formation.description && (
          <p className="mt-1 line-clamp-2 text-xs text-[var(--muted)]">
            {formation.description}
          </p>
        )}
        <div className="mt-auto flex flex-wrap items-center justify-between gap-2 pt-4">
          <span className="text-xs text-[var(--muted)]">
            {groupCount} {groupCount === 1 ? 'grupo' : 'grupos'}
            {linkedGuidedCount > 0
              ? ` • ${linkedGuidedCount} ${linkedGuidedCount === 1 ? 'trilha' : 'trilhas'}`
              : ''}
          </span>
          <div className="flex flex-wrap gap-1.5">
            <button
              type="button"
              onClick={onEdit}
              className="rounded-xl border border-[var(--line)] p-1.5 text-[var(--muted)] hover:text-[var(--ink)]"
              title="Editar formação"
            >
              <Edit3 className="h-4 w-4" />
            </button>
            <button
              type="button"
              onClick={onDelete}
              className="rounded-xl border border-red-500/30 p-1.5 text-[var(--danger)] hover:bg-red-500/10"
              title="Excluir formação"
            >
              <Trash2 className="h-4 w-4" />
            </button>
            <button
              type="button"
              onClick={onIsolate}
              className="rounded-xl border border-[var(--accent)]/40 bg-[var(--accent-soft)] px-2.5 py-1.5 text-xs font-semibold text-[var(--accent)] hover:bg-[var(--accent)] hover:text-white"
              title="Isolar só esta formação na barra lateral e abrir"
            >
              Editar Individual
            </button>
            <button
              type="button"
              onClick={onOpen}
              className="rounded-xl bg-[var(--accent)] px-3 py-1.5 text-xs font-semibold text-white hover:bg-[var(--accent-hover)]"
            >
              Abrir
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}

export function AdminPage() {
  const { notify } = useAuth();
  const [searchParams, setSearchParams] = useSearchParams();

  const [catalog, setCatalog] = useState<AdminCatalogResponse | null>(null);
  const [loading, setLoading] = useState(true);

  const sectionTab =
    searchParams.get('secao') === 'contas'
      ? 'contas'
      : searchParams.get('secao') === 'sistema'
        ? 'sistema'
        : searchParams.get('secao') === 'recursos'
          ? 'recursos'
          : searchParams.get('secao') === 'backup'
            ? 'backup'
            : searchParams.get('secao') === 'legendas'
              ? 'legendas'
              : 'catalogo';

  const selectedCourseId = Number(searchParams.get('curso')) || null;
  const selectedTrailId = Number(searchParams.get('trilha')) || null;
  const selectedFormationId = Number(searchParams.get('formacao')) || null;

  // Modals
  const [formationModalOpen, setFormationModalOpen] = useState(false);
  const [editingFormation, setEditingFormation] = useState<Formation | null>(null);

  const [courseModalOpen, setCourseModalOpen] = useState(false);
  const [editingCourse, setEditingCourse] = useState<CourseSummary | null>(null);

  const [folderImportOpen, setFolderImportOpen] = useState(false);
  const [folderImportCourseId, setFolderImportCourseId] = useState<number | null>(null);
  const [folderImportDefaultModuleId, setFolderImportDefaultModuleId] = useState<number | null>(null);
  const [folderImportDefaultTopic, setFolderImportDefaultTopic] = useState<string | null>(null);
  const [folderImportCreateNewSession, setFolderImportCreateNewSession] = useState(false);

  // Categories, Editing Focus Area (Individual / Multi), & Guided Trail creation/editing
  const [editingQueueIds, setEditingQueueIds] = useState<number[]>(() => {
    try {
      const raw = localStorage.getItem('atelie-admin-editing-ids');
      const parsed = raw ? (JSON.parse(raw) as unknown[]) : [];
      return Array.isArray(parsed)
        ? parsed.map(Number).filter((n) => Number.isFinite(n) && n > 0)
        : [];
    } catch {
      return [];
    }
  });
  const [newCategoryLabel, setNewCategoryLabel] = useState('');
  const [creatingCategory, setCreatingCategory] = useState(false);
  const [editingCatId, setEditingCatId] = useState<number | null>(null);
  const [editingCatLabel, setEditingCatLabel] = useState('');
  const [savingCatId, setSavingCatId] = useState<number | null>(null);

  const [guidedModalOpen, setGuidedModalOpen] = useState(false);
  const [gtTitle, setGtTitle] = useState('');
  const [gtDescription, setGtDescription] = useState('');
  const [gtIcon, setGtIcon] = useState('🧭');
  const [gtCover, setGtCover] = useState<File[]>([]);
  const [gtFormationIds, setGtFormationIds] = useState<number[]>([]);
  const [gtLockProgression, setGtLockProgression] = useState(true);
  const [gtSaving, setGtSaving] = useState(false);

  // Trail inline creation / edit
  const [newTrailTitle, setNewTrailTitle] = useState('');
  const [newTrailDescription, setNewTrailDescription] = useState('');
  const [newTrailIcon, setNewTrailIcon] = useState('');
  const [newTrailCover, setNewTrailCover] = useState<File[]>([]);
  const [editingTrail, setEditingTrail] = useState<Trail | null>(null);
  const [editTrailTitle, setEditTrailTitle] = useState('');
  const [editTrailDescription, setEditTrailDescription] = useState('');
  const [editTrailIcon, setEditTrailIcon] = useState('');
  const [editTrailKind, setEditTrailKind] = useState<'catalog' | 'trilha'>('catalog');
  const [editTrailLock, setEditTrailLock] = useState(true);
  const [editTrailFormationIds, setEditTrailFormationIds] = useState<number[]>([]);
  const [editTrailCover, setEditTrailCover] = useState<File[]>([]);
  const [removeTrailCover, setRemoveTrailCover] = useState(false);
  const [trailGenOpen, setTrailGenOpen] = useState(false);
  const [batchCoverScope, setBatchCoverScope] = useState<{
    scope: 'formation' | 'trail';
    id: number;
    title: string;
  } | null>(null);

  // Link existing course into a Guided Trail
  const [linkCourseId, setLinkCourseId] = useState<number | ''>('');
  const [linkSectionId, setLinkSectionId] = useState<string>('');
  const [linkGuidedTrailId, setLinkGuidedTrailId] = useState<number | ''>('');
  const [expandedGuidedInFormation, setExpandedGuidedInFormation] = useState<number | null>(null);
  const [quickTrailCourseId, setQuickTrailCourseId] = useState<number | ''>('');
  const [quickTrailSectionId, setQuickTrailSectionId] = useState<string>('');

  // Trail sections
  const [newSectionTitle, setNewSectionTitle] = useState('');

  // Confirm delete
  const [confirmDelete, setConfirmDelete] = useState<{
    kind:
      | 'formation_archive'
      | 'formation_delete'
      | 'category_delete'
      | 'trail'
      | 'section'
      | 'course';
    id: number;
    title: string;
  } | null>(null);

  const sensors = useSensors(useSensor(PointerSensor, { activationConstraint: { distance: 6 } }));

  const loadCatalog = useCallback(async () => {
    try {
      const data = await apiFetch<AdminCatalogResponse>('/api/admin/catalog');
      setCatalog(data);
    } catch (err) {
      notify(err instanceof ApiError ? err.message : 'Erro ao carregar catálogo.', 'error');
    } finally {
      setLoading(false);
    }
  }, [notify]);

  useEffect(() => {
    void loadCatalog();
  }, [loadCatalog]);

  const activeCourse =
    catalog?.courses.find((c) => c.id === selectedCourseId) || null;

  useEffect(() => {
    if (!selectedCourseId || !activeCourse) return;
    try {
      const raw = localStorage.getItem('atelie_admin_last_workbench_v1');
      const parsed = raw ? JSON.parse(raw) : [];
      const prev = Array.isArray(parsed) ? parsed.map(Number).filter(Boolean) : [];
      const merged = [selectedCourseId, ...prev.filter((id) => id !== selectedCourseId)].slice(0, 10);
      localStorage.setItem('atelie_admin_last_workbench_v1', JSON.stringify(merged));
    } catch {
      // Ignore storage errors
    }
  }, [selectedCourseId, activeCourse]);
  const derivedTrailId = activeCourse?.trail_id || selectedTrailId;
  const activeTrail = catalog?.trails.find((t) => t.id === derivedTrailId) || null;
  const derivedFormationId = activeTrail
    ? activeTrail.kind === 'trilha'
      ? null
      : activeTrail.formation
    : selectedFormationId;
  const activeFormation =
    catalog?.formations.find((f) => f.id === derivedFormationId && !f.archived) || null;

  const activeFormationsList = (catalog?.formations || []).filter((f) => !f.archived);
  const validEditingQueueIds = editingQueueIds.filter((id) =>
    activeFormationsList.some((f) => f.id === id),
  );
  const saveEditingQueue = (nextIds: number[]) => {
    const unique = Array.from(new Set(nextIds));
    setEditingQueueIds(unique);
    localStorage.setItem('atelie-admin-editing-ids', JSON.stringify(unique));
  };
  const toggleEditingFormation = (id: number) => {
    const exists = validEditingQueueIds.includes(id);
    saveEditingQueue(
      exists ? validEditingQueueIds.filter((x) => x !== id) : [...validEditingQueueIds, id],
    );
  };
  const isolateEditingFormation = (id: number, openFormation = true) => {
    saveEditingQueue([id]);
    if (openFormation) setView({ formacao: id });
  };

  const guidedTrailsList = (catalog?.trails || []).filter((t) => t.kind === 'trilha' && !t.archived);
  const categoryLabelMap = new Map(
    (catalog?.categories || []).map((c) => [c.slug, c.label]),
  );

  const openGuidedTrailModal = (preselectedFormationIds: number[] = []) => {
    setGtTitle('');
    setGtDescription('');
    setGtIcon('🧭');
    setGtCover([]);
    setGtFormationIds(preselectedFormationIds);
    setGtLockProgression(true);
    setGuidedModalOpen(true);
  };

  const openEditTrailModal = (trail: Trail) => {
    setEditingTrail(trail);
    setEditTrailTitle(trail.title);
    setEditTrailDescription(trail.description || '');
    setEditTrailIcon(trail.icon || '');
    setEditTrailKind(trail.kind === 'trilha' ? 'trilha' : 'catalog');
    setEditTrailLock(trail.lock_progression !== false);
    setEditTrailFormationIds(
      trail.formation_ids && trail.formation_ids.length > 0
        ? trail.formation_ids
        : trail.formation
          ? [trail.formation]
          : [],
    );
    setEditTrailCover([]);
    setRemoveTrailCover(false);
  };

  const handleCreateCategory = async (e: React.FormEvent) => {
    e.preventDefault();
    const label = newCategoryLabel.trim();
    if (!label) return;
    setCreatingCategory(true);
    try {
      await apiFetch('/api/admin/categories', {
        method: 'POST',
        body: JSON.stringify({ label }),
      });
      setNewCategoryLabel('');
      notify(`Categoria "${label}" criada!`, 'success');
      window.dispatchEvent(new Event('atelie:formations-changed'));
      await loadCatalog();
    } catch (err) {
      notify(err instanceof ApiError ? err.message : 'Erro ao criar categoria.', 'error');
    } finally {
      setCreatingCategory(false);
    }
  };

  const handleCreateGuidedTrail = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!gtTitle.trim()) return;
    setGtSaving(true);
    try {
      const form = new FormData();
      form.set('kind', 'trilha');
      form.set('title', gtTitle.trim());
      form.set('description', gtDescription.trim());
      form.set('icon', gtIcon.trim());
      form.set('lock_progression', gtLockProgression ? '1' : '0');
      form.set('formation_ids', JSON.stringify(gtFormationIds));
      if (gtFormationIds[0]) form.set('formation_id', String(gtFormationIds[0]));
      if (gtCover[0]) form.set('trail_cover', gtCover[0]);
      const res = await uploadWithProgress<{ id: number }>('/api/admin/trails', 'POST', form);
      setGuidedModalOpen(false);
      notify('Trilha guiada criada!', 'success');
      window.dispatchEvent(new Event('atelie:formations-changed'));
      await loadCatalog();
      setView({ trilha: res.id });
    } catch (err) {
      notify(err instanceof ApiError ? err.message : 'Erro ao criar trilha guiada.', 'error');
    } finally {
      setGtSaving(false);
    }
  };

  const handleLinkCourseToTrail = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeTrail || !linkCourseId) return;
    try {
      await apiFetch(`/api/admin/trails/${activeTrail.id}/courses`, {
        method: 'POST',
        body: JSON.stringify({
          action: 'add',
          course_id: Number(linkCourseId),
          section_id: linkSectionId ? Number(linkSectionId) : null,
        }),
      });
      setLinkCourseId('');
      notify('Curso vinculado à trilha!', 'success');
      window.dispatchEvent(new Event('atelie:formations-changed'));
      await loadCatalog();
    } catch (err) {
      notify(err instanceof ApiError ? err.message : 'Erro ao vincular curso.', 'error');
    }
  };

  const handleUnlinkCourseFromTrail = async (courseId: number, trailOverrideId?: number) => {
    const targetId = trailOverrideId || activeTrail?.id;
    if (!targetId) return;
    try {
      await apiFetch(`/api/admin/trails/${targetId}/courses`, {
        method: 'POST',
        body: JSON.stringify({ action: 'remove', course_id: courseId }),
      });
      notify('Curso removido desta trilha.', 'success');
      window.dispatchEvent(new Event('atelie:formations-changed'));
      await loadCatalog();
    } catch (err) {
      notify(err instanceof ApiError ? err.message : 'Erro ao desvincular curso.', 'error');
    }
  };

  const handleToggleTrailFormationLink = async (
    trail: Trail,
    formationId: number,
    attach: boolean,
  ) => {
    const current =
      trail.formation_ids && trail.formation_ids.length > 0
        ? trail.formation_ids
        : trail.kind === 'trilha'
          ? []
          : [trail.formation];
    const nextIds = attach
      ? Array.from(new Set([...current, formationId]))
      : current.filter((id) => id !== formationId);
    try {
      const form = new FormData();
      form.set('formation_ids', JSON.stringify(nextIds));
      await uploadWithProgress(`/api/admin/trails/${trail.id}`, 'PATCH', form);
      notify(
        attach ? 'Trilha vinculada a esta formação!' : 'Trilha desvinculada desta formação.',
        'success',
      );
      window.dispatchEvent(new Event('atelie:formations-changed'));
      setLinkGuidedTrailId('');
      await loadCatalog();
    } catch (err) {
      notify(err instanceof ApiError ? err.message : 'Erro ao atualizar vínculo.', 'error');
    }
  };

  const handleQuickAddCourseToTrail = async (e: React.FormEvent, trailId: number) => {
    e.preventDefault();
    if (!quickTrailCourseId) return;
    try {
      await apiFetch(`/api/admin/trails/${trailId}/courses`, {
        method: 'POST',
        body: JSON.stringify({
          action: 'add',
          course_id: Number(quickTrailCourseId),
          section_id: quickTrailSectionId ? Number(quickTrailSectionId) : null,
        }),
      });
      setQuickTrailCourseId('');
      notify('Curso adicionado à trilha!', 'success');
      window.dispatchEvent(new Event('atelie:formations-changed'));
      await loadCatalog();
    } catch (err) {
      notify(err instanceof ApiError ? err.message : 'Erro ao vincular curso.', 'error');
    }
  };

  const setView = (params: Record<string, string | number | null>) => {
    const next = new URLSearchParams();
    for (const [k, v] of Object.entries(params)) {
      if (v !== null && v !== '') next.set(k, String(v));
    }
    setSearchParams(next);
  };

  const handleCreateTrail = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeFormation || !newTrailTitle.trim()) return;
    try {
      const form = new FormData();
      form.set('kind', 'catalog');
      form.set('formation_id', String(activeFormation.id));
      form.set('title', newTrailTitle.trim());
      form.set('description', newTrailDescription.trim());
      form.set('icon', newTrailIcon.trim());
      if (newTrailCover[0]) form.set('trail_cover', newTrailCover[0]);
      const res = await uploadWithProgress<{ id: number }>('/api/admin/trails', 'POST', form);
      setNewTrailTitle('');
      setNewTrailDescription('');
      setNewTrailIcon('');
      setNewTrailCover([]);
      notify('Grupo de cursos criado!', 'success');
      await loadCatalog();
      setView({ trilha: res.id });
    } catch (err) {
      notify(err instanceof ApiError ? err.message : 'Erro ao criar grupo de cursos.', 'error');
    }
  };

  const handleSaveTrailEdit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingTrail) return;
    try {
      const form = new FormData();
      form.set('title', editTrailTitle.trim());
      form.set('description', editTrailDescription.trim());
      form.set('icon', editTrailIcon.trim());
      form.set('kind', editTrailKind);
      form.set('lock_progression', editTrailLock ? '1' : '0');
      if (editTrailKind === 'trilha') {
        form.set('formation_ids', JSON.stringify(editTrailFormationIds));
      }
      if (editTrailCover[0]) form.set('trail_cover', editTrailCover[0]);
      if (removeTrailCover) form.set('remove_cover', '1');
      await uploadWithProgress(`/api/admin/trails/${editingTrail.id}`, 'PATCH', form);
      setEditingTrail(null);
      notify('Trilha atualizada!', 'success');
      window.dispatchEvent(new Event('atelie:formations-changed'));
      await loadCatalog();
    } catch (err) {
      notify(err instanceof ApiError ? err.message : 'Erro ao atualizar trilha.', 'error');
    }
  };

  const handleCreateSection = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeTrail || !newSectionTitle.trim()) return;
    try {
      await apiFetch('/api/admin/trail-sections', {
        method: 'POST',
        body: JSON.stringify({ trail_id: activeTrail.id, title: newSectionTitle.trim() }),
      });
      setNewSectionTitle('');
      notify('Seção criada!', 'success');
      await loadCatalog();
    } catch (err) {
      notify(err instanceof ApiError ? err.message : 'Erro ao criar seção.', 'error');
    }
  };

  const getOrderedCoursesForTrail = useCallback(
    (trail: Trail): Array<CourseSummary & { effective_section_id: number | null }> => {
      if (!catalog) return [];
      if (trail.kind !== 'trilha') {
        return catalog.courses
          .filter((c) => c.trail_id === trail.id)
          .map((c) => ({ ...c, effective_section_id: c.trail_section_id ?? null }));
      }
      const courseMap = new Map(catalog.courses.map((c) => [c.id, c]));
      const links = (catalog.trail_courses || [])
        .filter((tc) => tc.trail_id === trail.id)
        .sort((a, b) => a.position - b.position);
      const out: Array<CourseSummary & { effective_section_id: number | null }> = [];
      const seen = new Set<number>();
      for (const link of links) {
        const course = courseMap.get(link.course_id);
        if (course && !seen.has(course.id)) {
          seen.add(course.id);
          out.push({ ...course, effective_section_id: link.section_id ?? null });
        }
      }
      for (const course of catalog.courses) {
        if (course.trail_id === trail.id && !seen.has(course.id)) {
          seen.add(course.id);
          out.push({ ...course, effective_section_id: course.trail_section_id ?? null });
        }
      }
      return out;
    },
    [catalog],
  );

  const handleReorderFormations = async (event: DragEndEvent) => {
    if (!catalog) return;
    const { active, over } = event;
    if (!over || active.id === over.id) return;
    const list = catalog.formations.filter((f) => !f.archived);
    const oldIdx = list.findIndex((f) => `formation-${f.id}` === active.id);
    const newIdx = list.findIndex((f) => `formation-${f.id}` === over.id);
    if (oldIdx === -1 || newIdx === -1) return;
    const reordered = arrayMove(list, oldIdx, newIdx);
    try {
      await apiFetch('/api/admin/formations/reorder', {
        method: 'POST',
        body: JSON.stringify({ ordered_ids: reordered.map((f) => f.id) }),
      });
      window.dispatchEvent(new Event('atelie:formations-changed'));
      await loadCatalog();
    } catch (err) {
      notify(err instanceof ApiError ? err.message : 'Erro ao reordenar formações.', 'error');
      await loadCatalog();
    }
  };

  const handleReorderTrails = async (event: DragEndEvent) => {
    if (!catalog || !activeFormation) return;
    const { active, over } = event;
    if (!over || active.id === over.id) return;
    const list = catalog.trails.filter(
      (t) => t.formation === activeFormation.id && t.kind !== 'trilha',
    );
    const oldIdx = list.findIndex((t) => `trail-${t.id}` === active.id);
    const newIdx = list.findIndex((t) => `trail-${t.id}` === over.id);
    if (oldIdx === -1 || newIdx === -1) return;
    const reordered = arrayMove(list, oldIdx, newIdx);
    try {
      await apiFetch('/api/admin/trails/reorder', {
        method: 'POST',
        body: JSON.stringify({ ordered_ids: reordered.map((t) => t.id) }),
      });
      await loadCatalog();
    } catch (err) {
      notify(err instanceof ApiError ? err.message : 'Erro ao reordenar grupos.', 'error');
      await loadCatalog();
    }
  };

  const handleReorderCourses = async (event: DragEndEvent, sectionId: number | null) => {
    if (!catalog || !activeTrail) return;
    const { active, over } = event;
    if (!over || active.id === over.id) return;
    if (activeTrail.kind === 'trilha') {
      const list = getOrderedCoursesForTrail(activeTrail).filter(
        (c) => c.effective_section_id === sectionId,
      );
      const oldIdx = list.findIndex((c) => `course-${c.id}` === active.id);
      const newIdx = list.findIndex((c) => `course-${c.id}` === over.id);
      if (oldIdx === -1 || newIdx === -1) return;
      const reordered = arrayMove(list, oldIdx, newIdx);
      try {
        await apiFetch(`/api/admin/trails/${activeTrail.id}/courses`, {
          method: 'POST',
          body: JSON.stringify({
            action: 'reorder',
            section_id: sectionId,
            ordered_ids: reordered.map((c) => c.id),
          }),
        });
        await loadCatalog();
      } catch (err) {
        notify(err instanceof ApiError ? err.message : 'Erro ao reordenar cursos.', 'error');
        await loadCatalog();
      }
      return;
    }
    const list = catalog.courses.filter(
      (c) => c.trail_id === activeTrail.id && c.trail_section_id === sectionId,
    );
    const oldIdx = list.findIndex((c) => `course-${c.id}` === active.id);
    const newIdx = list.findIndex((c) => `course-${c.id}` === over.id);
    if (oldIdx === -1 || newIdx === -1) return;
    const reordered = arrayMove(list, oldIdx, newIdx);
    try {
      await apiFetch('/api/admin/courses/reorder', {
        method: 'POST',
        body: JSON.stringify({ ordered_ids: reordered.map((c) => c.id) }),
      });
      await loadCatalog();
    } catch (err) {
      notify(err instanceof ApiError ? err.message : 'Erro ao reordenar cursos.', 'error');
      await loadCatalog();
    }
  };

  const handleRestoreFormation = async (id: number) => {
    await apiFetch(`/api/admin/formations/${id}/restore`, { method: 'POST' });
    notify('Formação restaurada!', 'success');
    window.dispatchEvent(new Event('atelie:formations-changed'));
    await loadCatalog();
  };

  const handleConfirmedDelete = async () => {
    if (!confirmDelete) return;
    try {
      if (confirmDelete.kind === 'formation_archive') {
        await apiFetch(`/api/admin/formations/${confirmDelete.id}/archive`, { method: 'POST' });
        notify('Formação arquivada.', 'success');
        window.dispatchEvent(new Event('atelie:formations-changed'));
        setView({});
      } else if (confirmDelete.kind === 'formation_delete') {
        await apiFetch(`/api/admin/formations/${confirmDelete.id}`, { method: 'DELETE' });
        notify('Formação excluída permanentemente.', 'success');
        window.dispatchEvent(new Event('atelie:formations-changed'));
        setView({});
      } else if (confirmDelete.kind === 'category_delete') {
        await apiFetch(`/api/admin/categories/${confirmDelete.id}`, { method: 'DELETE' });
        notify(`Categoria "${confirmDelete.title}" removida.`, 'success');
        window.dispatchEvent(new Event('atelie:formations-changed'));
      } else if (confirmDelete.kind === 'trail') {
        await apiFetch(`/api/admin/trails/${confirmDelete.id}`, { method: 'DELETE' });
        notify('Trilha excluída.', 'success');
        setView({ formacao: activeFormation?.id || '' });
      } else if (confirmDelete.kind === 'section') {
        await apiFetch(`/api/admin/trail-sections/${confirmDelete.id}`, { method: 'DELETE' });
        notify('Seção removida.', 'success');
      } else if (confirmDelete.kind === 'course') {
        await apiFetch(`/api/admin/courses/${confirmDelete.id}`, { method: 'DELETE' });
        notify('Curso excluído.', 'success');
        setView({ trilha: activeTrail?.id || '' });
      }
      setConfirmDelete(null);
      await loadCatalog();
    } catch (err) {
      notify(err instanceof ApiError ? err.message : 'Erro ao executar ação.', 'error');
    }
  };

  if (loading || !catalog) {
    return (
      <div className="mx-auto max-w-[1600px] p-8 text-center text-sm text-[var(--muted)]">
        Carregando Admin Studio...
      </div>
    );
  }

  return (
    <div className="mx-auto max-w-[1600px] space-y-5 px-4 py-6 sm:px-6">
      {/* Top Studio Header */}
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1
            className="text-2xl font-bold tracking-tight text-[var(--ink)] sm:text-3xl"
            style={{ fontFamily: 'var(--font-serif)' }}
          >
            Admin Studio
          </h1>
          <p className="text-xs text-[var(--muted)]">
            Gerencie Formações, Trilhas, Cursos, Módulos, Vídeos, Transcrições, Prompts e Recursos.
          </p>
        </div>

        <div className="flex flex-wrap gap-1.5 rounded-2xl border border-[var(--line)] bg-[var(--surface)] p-1">
          <button
            type="button"
            onClick={() => setView({})}
            className={`inline-flex items-center gap-1.5 rounded-xl px-3.5 py-2 text-xs font-semibold transition ${
              sectionTab === 'catalogo'
                ? 'bg-[var(--accent)] text-white'
                : 'text-[var(--muted)] hover:text-[var(--ink)]'
            }`}
          >
            <Layers className="h-4 w-4" />
            Catálogo &amp; Estúdio
          </button>
          <button
            type="button"
            onClick={() => setView({ secao: 'contas' })}
            className={`inline-flex items-center gap-1.5 rounded-xl px-3.5 py-2 text-xs font-semibold transition ${
              sectionTab === 'contas'
                ? 'bg-[var(--accent)] text-white'
                : 'text-[var(--muted)] hover:text-[var(--ink)]'
            }`}
          >
            <Users className="h-4 w-4" />
            Contas &amp; Matrículas
          </button>
          <button
            type="button"
            onClick={() => setView({ secao: 'sistema' })}
            className={`inline-flex items-center gap-1.5 rounded-xl px-3.5 py-2 text-xs font-semibold transition ${
              sectionTab === 'sistema'
                ? 'bg-[var(--accent)] text-white'
                : 'text-[var(--muted)] hover:text-[var(--ink)]'
            }`}
          >
            <Cpu className="h-4 w-4" />
            Sistema &amp; IA
          </button>
          <button
            type="button"
            onClick={() => setView({ secao: 'recursos' })}
            className={`inline-flex items-center gap-1.5 rounded-xl px-3.5 py-2 text-xs font-semibold transition ${
              sectionTab === 'recursos'
                ? 'bg-[var(--accent)] text-white'
                : 'text-[var(--muted)] hover:text-[var(--ink)]'
            }`}
          >
            <Link2 className="h-4 w-4" />
            Links &amp; E-books
          </button>
          <button
            type="button"
            onClick={() => setView({ secao: 'backup' })}
            className={`inline-flex items-center gap-1.5 rounded-xl px-3.5 py-2 text-xs font-semibold transition ${
              sectionTab === 'backup'
                ? 'bg-[var(--accent)] text-white'
                : 'text-[var(--muted)] hover:text-[var(--ink)]'
            }`}
          >
            <DatabaseBackup className="h-4 w-4" />
            Backup &amp; Restauração
          </button>
          <button
            type="button"
            onClick={() => setView({ secao: 'legendas' })}
            className={`inline-flex items-center gap-1.5 rounded-xl px-3.5 py-2 text-xs font-semibold transition ${
              sectionTab === 'legendas'
                ? 'bg-[var(--accent)] text-white'
                : 'text-[var(--muted)] hover:text-[var(--ink)]'
            }`}
          >
            <Subtitles className="h-4 w-4" />
            Legendas &amp; Tradução
          </button>
        </div>
      </div>

      {sectionTab === 'contas' && (
        <UsersPanel
          courses={catalog.courses}
          formations={catalog.formations}
          trails={catalog.trails}
          categories={catalog.categories || []}
        />
      )}

      {sectionTab === 'recursos' && <LinksEbooksPanel />}

      {sectionTab === 'sistema' && (
        <SystemPanel onJumpCourse={(courseId) => setView({ curso: courseId })} />
      )}

      {sectionTab === 'backup' && (
        <BackupPanel
          formations={catalog.formations}
          onRestored={loadCatalog}
          onJumpCourse={(courseId) => setView({ curso: courseId })}
          onJumpFormation={(formationId) => setView({ formacao: formationId })}
        />
      )}

      {sectionTab === 'legendas' && (
        <SubtitlesPanel catalog={catalog} onCatalogChanged={() => void loadCatalog()} />
      )}

      {sectionTab === 'catalogo' && (
        <div className="grid gap-5 lg:grid-cols-[290px_minmax(0,1fr)]">
          {/* Left Tree */}
          <div className="lg:sticky lg:top-20 lg:h-[calc(100vh-7rem)]">
            <CatalogSidebar
              catalog={catalog}
              selectedFormationId={activeFormation?.id || null}
              selectedTrailId={activeTrail?.id || null}
              selectedCourseId={activeCourse?.id || null}
              editingFormationIds={validEditingQueueIds}
              onClearEditingFocus={() => saveEditingQueue([])}
              onIsolateFormation={(id) => isolateEditingFormation(id, true)}
              onSelectOverview={() => setView({})}
              onSelectFormation={(id) => setView({ formacao: id })}
              onSelectTrail={(id) => setView({ trilha: id })}
              onSelectCourse={(id) => setView({ curso: id })}
              onNewFormation={() => {
                setEditingFormation(null);
                setFormationModalOpen(true);
              }}
              onNewGuidedTrail={() => openGuidedTrailModal()}
            />
          </div>

          {/* Right Workspace */}
          <div className="min-w-0 space-y-5">
            {/* Breadcrumb */}
            <nav className="flex flex-wrap items-center gap-1.5 text-xs font-medium text-[var(--muted)]">
              <button
                type="button"
                onClick={() => setView({})}
                className="hover:text-[var(--accent)] hover:underline"
              >
                Catálogo
              </button>
              {activeFormation && (
                <>
                  <ChevronRight className="h-3.5 w-3.5" />
                  <button
                    type="button"
                    onClick={() => setView({ formacao: activeFormation.id })}
                    className="hover:text-[var(--accent)] hover:underline"
                  >
                    {activeFormation.title}
                  </button>
                </>
              )}
              {activeTrail && (
                <>
                  <ChevronRight className="h-3.5 w-3.5" />
                  <button
                    type="button"
                    onClick={() => setView({ trilha: activeTrail.id })}
                    className="hover:text-[var(--accent)] hover:underline"
                  >
                    {activeTrail.title}
                  </button>
                </>
              )}
              {activeCourse && (
                <>
                  <ChevronRight className="h-3.5 w-3.5" />
                  <span className="font-bold text-[var(--ink)]">{activeCourse.title}</span>
                </>
              )}
            </nav>

            {/* LEVEL 1: Overview of Categories, Portals & Guided Trilhas */}
            {!activeFormation && !activeTrail && (
              <div className="space-y-6">
                <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-[var(--line)] bg-[var(--surface)] p-5">
                  <div>
                    <h2 className="text-lg font-bold text-[var(--ink)]">
                      Formações, Especializações &amp; Categorias Personalizadas
                    </h2>
                    <p className="text-xs text-[var(--muted)]">
                      Crie categorias personalizadas, organize Formações e configure Trilhas Guiadas compartilhadas.
                    </p>
                  </div>
                  <div className="flex flex-wrap gap-2">
                    <button
                      type="button"
                      onClick={() => openGuidedTrailModal()}
                      className="inline-flex items-center gap-1.5 rounded-xl border border-[var(--accent)]/40 bg-[var(--accent-soft)] px-4 py-2 text-xs font-semibold text-[var(--accent)] hover:bg-[var(--accent)] hover:text-white"
                    >
                      <MapPin className="h-4 w-4" />
                      Nova Trilha Guiada
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setEditingFormation(null);
                        setFormationModalOpen(true);
                      }}
                      className="inline-flex items-center gap-1.5 rounded-xl bg-[var(--accent)] px-4 py-2 text-xs font-semibold text-white hover:bg-[var(--accent-hover)]"
                    >
                      <Plus className="h-4 w-4" />
                      Novo Portal / Formação
                    </button>
                  </div>
                </div>

                {/* Custom Categories Bar */}
                <div className="space-y-3 rounded-2xl border border-[var(--line)] bg-[var(--surface)] p-4">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="inline-flex items-center gap-1.5 text-xs font-bold uppercase tracking-wider text-[var(--muted)]">
                      <Tag className="h-3.5 w-3.5 text-[var(--accent)]" />
                      Categorias do Menu do Portal
                    </span>
                    <form onSubmit={handleCreateCategory} className="flex items-center gap-1.5">
                      <input
                        type="text"
                        value={newCategoryLabel}
                        onChange={(e) => setNewCategoryLabel(e.target.value)}
                        placeholder="Nova categoria (ex: Masterclasses, Prompts)..."
                        className="w-56 rounded-xl border border-[var(--line)] bg-[var(--bg)] px-3 py-1.5 text-xs text-[var(--ink)] outline-none focus:border-[var(--accent)]"
                      />
                      <button
                        type="submit"
                        disabled={creatingCategory || !newCategoryLabel.trim()}
                        className="rounded-xl bg-[var(--accent)] px-3 py-1.5 text-xs font-semibold text-white hover:bg-[var(--accent-hover)] disabled:opacity-50"
                      >
                        + Adicionar
                      </button>
                    </form>
                  </div>
                  <div className="flex flex-wrap gap-2">
                    {(catalog.categories || [])
                      .filter((cat) => cat.slug !== 'trilha')
                      .map((cat) => (
                        <span
                          key={cat.id}
                          className="inline-flex items-center gap-1.5 rounded-xl border border-[var(--line)] bg-[var(--bg)] px-3 py-1 text-xs font-semibold text-[var(--ink)]"
                        >
                          {editingCatId === cat.id ? (
                            <>
                              <input
                                type="text"
                                value={editingCatLabel}
                                onChange={(e) => setEditingCatLabel(e.target.value)}
                                className="w-36 rounded-lg border border-[var(--accent)] bg-[var(--surface)] px-2 py-0.5 text-xs text-[var(--ink)] outline-none"
                                aria-label={`Novo nome para ${cat.label}`}
                              />
                              <button
                                type="button"
                                disabled={savingCatId === cat.id || !editingCatLabel.trim()}
                                onClick={async () => {
                                  const nextLabel = editingCatLabel.trim();
                                  if (!nextLabel) return;
                                  setSavingCatId(cat.id);
                                  try {
                                    await apiFetch(`/api/admin/categories/${cat.id}`, {
                                      method: 'PATCH',
                                      body: JSON.stringify({ label: nextLabel }),
                                    });
                                    setEditingCatId(null);
                                    notify(`Categoria renomeada para "${nextLabel}".`, 'success');
                                    window.dispatchEvent(new Event('atelie:formations-changed'));
                                    await loadCatalog();
                                  } catch (err) {
                                    notify(
                                      err instanceof ApiError
                                        ? err.message
                                        : 'Erro ao renomear categoria.',
                                      'error',
                                    );
                                  } finally {
                                    setSavingCatId(null);
                                  }
                                }}
                                className="rounded-lg bg-[var(--accent)] px-2 py-0.5 text-[10px] font-semibold text-white disabled:opacity-50"
                              >
                                Salvar
                              </button>
                              <button
                                type="button"
                                onClick={() => setEditingCatId(null)}
                                className="rounded-lg p-0.5 text-[var(--muted)] hover:text-[var(--ink)]"
                                title="Cancelar"
                              >
                                <X className="h-3 w-3" />
                              </button>
                            </>
                          ) : (
                            <>
                              {cat.label}
                              {cat.is_system ? (
                                <span className="text-[10px] font-normal text-[var(--muted)]">
                                  padrão
                                </span>
                              ) : (
                                <>
                                  <button
                                    type="button"
                                    onClick={() => {
                                      setEditingCatId(cat.id);
                                      setEditingCatLabel(cat.label);
                                    }}
                                    className="ml-1 inline-flex items-center gap-1 rounded-lg border border-[var(--line)] px-1.5 py-0.5 text-[10px] font-semibold text-[var(--muted)] transition hover:border-[var(--accent)] hover:text-[var(--accent)]"
                                    title="Renomear categoria personalizada"
                                  >
                                    <Edit3 className="h-3 w-3" />
                                    Renomear
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() =>
                                      setConfirmDelete({
                                        kind: 'category_delete',
                                        id: cat.id,
                                        title: cat.label,
                                      })
                                    }
                                    className="inline-flex items-center gap-1 rounded-lg border border-red-500/30 px-1.5 py-0.5 text-[10px] font-semibold text-[var(--danger)] transition hover:bg-red-500/10"
                                    title="Excluir categoria personalizada"
                                  >
                                    <Trash2 className="h-3 w-3" />
                                    Excluir
                                  </button>
                                </>
                              )}
                            </>
                          )}
                        </span>
                      ))}
                  </div>
                </div>

                {/* Selective Multi-Course Workbench (Lazy Load + Cascade + Multi-Select) */}
                <WorkbenchPanel
                  catalog={catalog}
                  onOpenCoursePage={(cid) => setView({ curso: cid })}
                  onEditCourseModal={(course) => {
                    setEditingCourse(course);
                    setCourseModalOpen(true);
                  }}
                  onOpenFolderImport={(cid, opts) => {
                    setFolderImportCourseId(cid);
                    setFolderImportDefaultModuleId(opts?.moduleId || null);
                    setFolderImportDefaultTopic(opts?.topic || null);
                    setFolderImportCreateNewSession(Boolean(opts?.createNewSession));
                    setFolderImportOpen(true);
                  }}
                  onDeleteCourse={(course) =>
                    setConfirmDelete({
                      kind: 'course',
                      id: course.id,
                      title: course.title,
                    })
                  }
                  onCatalogChanged={() => void loadCatalog()}
                />

                {/* Active Portals Grid (Sortable via @dnd-kit) */}
                <DndContext
                  sensors={sensors}
                  collisionDetection={closestCenter}
                  onDragEnd={(e) => void handleReorderFormations(e)}
                >
                  <SortableContext
                    items={activeFormationsList.map((f) => `formation-${f.id}`)}
                    strategy={rectSortingStrategy}
                  >
                    <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
                      {activeFormationsList.map((formation) => {
                        const groupCount = catalog.trails.filter(
                          (t) => t.formation === formation.id && t.kind !== 'trilha',
                        ).length;
                        const linkedGuidedCount = guidedTrailsList.filter((t) =>
                          (t.formation_ids || []).includes(formation.id),
                        ).length;
                        const inEditingArea = validEditingQueueIds.includes(formation.id);
                        const catLabel =
                          categoryLabelMap.get(formation.category) ||
                          (formation.category === 'especializacao'
                            ? 'Especialização'
                            : 'Formação');
                        return (
                          <SortableFormationCard
                            key={formation.id}
                            formation={formation}
                            catLabel={catLabel}
                            groupCount={groupCount}
                            linkedGuidedCount={linkedGuidedCount}
                            inEditingArea={inEditingArea}
                            onToggleEditing={() => toggleEditingFormation(formation.id)}
                            onEdit={() => {
                              setEditingFormation(formation);
                              setFormationModalOpen(true);
                            }}
                            onDelete={() =>
                              setConfirmDelete({
                                kind: 'formation_delete',
                                id: formation.id,
                                title: formation.title,
                              })
                            }
                            onIsolate={() => isolateEditingFormation(formation.id, true)}
                            onOpen={() => setView({ formacao: formation.id })}
                          />
                        );
                      })}
                    </div>
                  </SortableContext>
                </DndContext>

                {/* Dedicated Section: Guided Trilhas */}
                <div className="space-y-3 rounded-2xl border border-[var(--line)] bg-[var(--surface)] p-5">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <h3 className="inline-flex items-center gap-2 text-base font-bold text-[var(--ink)]">
                        <MapPin className="h-4 w-4 text-[var(--accent)]" />
                        Trilhas Guiadas (Caminhos Vinculáveis a 1 ou Mais Formações)
                      </h3>
                      <p className="text-xs text-[var(--muted)]">
                        Categoria separada com mapa de etapas e cadeado sequencial, reutilizável em várias formações.
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() => openGuidedTrailModal()}
                      className="inline-flex items-center gap-1 rounded-xl bg-[var(--accent-soft)] px-3 py-1.5 text-xs font-semibold text-[var(--accent)] hover:bg-[var(--accent)] hover:text-white"
                    >
                      <Plus className="h-3.5 w-3.5" />
                      Nova Trilha Guiada
                    </button>
                  </div>

                  {guidedTrailsList.length === 0 ? (
                    <p className="rounded-xl border border-dashed border-[var(--line)] py-6 text-center text-xs text-[var(--muted)]">
                      Nenhuma Trilha Guiada criada ainda. Crie acima para montar mapas passo a passo.
                    </p>
                  ) : (
                    <div className="space-y-2.5">
                      {guidedTrailsList.map((trail) => {
                        const fNames = (trail.formation_ids || [])
                          .map((fid) => activeFormationsList.find((f) => f.id === fid)?.title)
                          .filter(Boolean) as string[];
                        const stepCount = getOrderedCoursesForTrail(trail).length;
                        return (
                          <div
                            key={trail.id}
                            className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-[var(--line)] bg-[var(--bg)]/70 p-3.5"
                          >
                            <div className="flex min-w-0 flex-1 items-center gap-3">
                              <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-[var(--accent-soft)] text-lg">
                                {trail.icon || '🧭'}
                              </span>
                              <div className="min-w-0">
                                <div className="flex flex-wrap items-center gap-1.5">
                                  <span className="truncate text-sm font-bold text-[var(--ink)]">
                                    {trail.title}
                                  </span>
                                  {trail.lock_progression !== false && (
                                    <span className="inline-flex items-center gap-0.5 rounded bg-[var(--surface-muted)] px-1.5 py-0.5 text-[10px] text-[var(--muted)]">
                                      <Lock className="h-2.5 w-2.5" /> Sequencial
                                    </span>
                                  )}
                                </div>
                                <p className="text-[11px] text-[var(--muted)]">
                                  {stepCount} {stepCount === 1 ? 'etapa' : 'etapas'}
                                  {fNames.length > 0
                                    ? ` • Formações: ${fNames.join(', ')}`
                                    : ' • Trilha independente (sem formação vinculada)'}
                                </p>
                              </div>
                            </div>
                            <div className="flex items-center gap-1.5">
                              <button
                                type="button"
                                onClick={() => setView({ trilha: trail.id })}
                                className="rounded-xl bg-[var(--accent)] px-3 py-1.5 text-xs font-semibold text-white hover:bg-[var(--accent-hover)]"
                              >
                                Gerenciar Mapa
                              </button>
                              <button
                                type="button"
                                onClick={() => openEditTrailModal(trail)}
                                className="rounded-xl border border-[var(--line)] p-2 text-[var(--muted)] hover:text-[var(--ink)]"
                                title="Configurar vínculos e detalhes"
                              >
                                <Edit3 className="h-4 w-4" />
                              </button>
                              <button
                                type="button"
                                onClick={() =>
                                  setConfirmDelete({
                                    kind: 'trail',
                                    id: trail.id,
                                    title: trail.title,
                                  })
                                }
                                className="rounded-xl border border-[var(--line)] p-2 text-[var(--muted)] hover:text-[var(--danger)]"
                                title="Excluir trilha"
                              >
                                <Trash2 className="h-4 w-4" />
                              </button>
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  )}
                </div>

                {catalog.formations.some((f) => f.archived) && (
                  <div className="rounded-2xl border border-[var(--line)] bg-[var(--surface)] p-5">
                    <h3 className="mb-3 text-sm font-bold text-[var(--muted)]">
                      Formações Arquivadas
                    </h3>
                    <div className="space-y-2">
                      {catalog.formations
                        .filter((f) => f.archived)
                        .map((f) => (
                          <div
                            key={f.id}
                            className="flex flex-wrap items-center justify-between gap-2 rounded-xl bg-[var(--bg)] px-4 py-2.5"
                          >
                            <span className="text-sm font-medium text-[var(--ink)]">{f.title}</span>
                            <div className="flex gap-2">
                              <button
                                type="button"
                                onClick={() => void handleRestoreFormation(f.id)}
                                className="inline-flex items-center gap-1 rounded-xl border border-[var(--line)] bg-[var(--surface)] px-3 py-1.5 text-xs font-semibold text-[var(--ink)] hover:border-[var(--accent)]"
                              >
                                <ArchiveRestore className="h-3.5 w-3.5" />
                                Restaurar
                              </button>
                              <button
                                type="button"
                                onClick={() =>
                                  setConfirmDelete({
                                    kind: 'formation_delete',
                                    id: f.id,
                                    title: f.title,
                                  })
                                }
                                className="inline-flex items-center gap-1 rounded-xl border border-red-500/30 px-3 py-1.5 text-xs font-semibold text-[var(--danger)] hover:bg-red-500/10"
                              >
                                <Trash2 className="h-3.5 w-3.5" />
                                Excluir de vez
                              </button>
                            </div>
                          </div>
                        ))}
                    </div>
                  </div>
                )}
              </div>
            )}

            {/* LEVEL 2: Inside a Formation -> Manage Trails */}
            {activeFormation && !activeTrail && (
              <div className="space-y-5">
                <div className="flex flex-wrap items-center justify-between gap-4 rounded-2xl border border-[var(--line)] bg-[var(--surface)] p-5">
                  <div className="flex items-center gap-3">
                    <div className="flex h-11 w-11 items-center justify-center rounded-xl bg-[var(--accent-soft)] text-[var(--accent)]">
                      <Sparkles className="h-5 w-5" />
                    </div>
                    <div>
                      <h2 className="text-xl font-bold text-[var(--ink)]">
                        {activeFormation.title}
                      </h2>
                      <p className="text-xs text-[var(--muted)]">
                        {activeFormation.description || 'Arraste para reordenar as trilhas desta formação.'}
                      </p>
                    </div>
                  </div>
                  <div className="flex flex-wrap gap-2">
                    <button
                      type="button"
                      onClick={() =>
                        setBatchCoverScope({
                          scope: 'formation',
                          id: activeFormation.id,
                          title: activeFormation.title,
                        })
                      }
                      className="inline-flex items-center gap-1.5 rounded-xl border border-[var(--accent)]/40 bg-[var(--accent-soft)] px-3.5 py-2 text-xs font-semibold text-[var(--accent)] hover:bg-[var(--accent)] hover:text-white"
                    >
                      <Sparkles className="h-3.5 w-3.5" />
                      Gerar Capas em Cadeia
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setEditingFormation(activeFormation);
                        setFormationModalOpen(true);
                      }}
                      className="inline-flex items-center gap-1.5 rounded-xl border border-[var(--line)] px-3.5 py-2 text-xs font-semibold text-[var(--ink)] hover:border-[var(--accent)]"
                    >
                      <Edit3 className="h-3.5 w-3.5" />
                      Editar Formação
                    </button>
                    <button
                      type="button"
                      onClick={() =>
                        setConfirmDelete({
                          kind: 'formation_archive',
                          id: activeFormation.id,
                          title: activeFormation.title,
                        })
                      }
                      className="inline-flex items-center gap-1.5 rounded-xl border border-amber-500/30 px-3.5 py-2 text-xs font-semibold text-amber-500 hover:bg-amber-500/10"
                    >
                      <Archive className="h-3.5 w-3.5" />
                      Arquivar
                    </button>
                    <button
                      type="button"
                      onClick={() =>
                        setConfirmDelete({
                          kind: 'formation_delete',
                          id: activeFormation.id,
                          title: activeFormation.title,
                        })
                      }
                      className="inline-flex items-center gap-1.5 rounded-xl border border-red-500/30 px-3.5 py-2 text-xs font-semibold text-[var(--danger)] hover:bg-red-500/10"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                      Excluir
                    </button>
                  </div>
                </div>

                {/* New Course Shelf inside Formation */}
                <form
                  onSubmit={handleCreateTrail}
                  className="space-y-3 rounded-2xl border border-[var(--line)] bg-[var(--surface)] p-5"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <h3 className="text-sm font-bold text-[var(--ink)]">
                        Novo Grupo / Prateleira de Cursos da Formação
                      </h3>
                      <p className="text-[11px] text-[var(--muted)]">
                        Organiza os cursos próprios desta formação (não aparece como Trilha Guiada).
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() => openGuidedTrailModal([activeFormation.id])}
                      className="inline-flex items-center gap-1 rounded-xl border border-[var(--accent)]/40 bg-[var(--accent-soft)] px-3 py-1.5 text-xs font-semibold text-[var(--accent)] hover:bg-[var(--accent)] hover:text-white"
                    >
                      <MapPin className="h-3.5 w-3.5" />
                      + Nova Trilha Guiada vinculada
                    </button>
                  </div>
                  <div className="grid gap-3 sm:grid-cols-[90px_1fr_auto]">
                    <input
                      type="text"
                      maxLength={8}
                      value={newTrailIcon}
                      onChange={(e) => setNewTrailIcon(e.target.value)}
                      placeholder="📚"
                      title="Ícone opcional"
                      className="rounded-xl border border-[var(--line)] bg-[var(--bg)] px-3 py-2 text-center text-sm text-[var(--ink)] outline-none focus:border-[var(--accent)]"
                    />
                    <input
                      type="text"
                      required
                      value={newTrailTitle}
                      onChange={(e) => setNewTrailTitle(e.target.value)}
                      placeholder="Nome do grupo (ex: Módulos Base, Ferramentas Essenciais...)"
                      className="rounded-xl border border-[var(--line)] bg-[var(--bg)] px-3.5 py-2 text-sm text-[var(--ink)] outline-none focus:border-[var(--accent)]"
                    />
                    <button
                      type="submit"
                      className="inline-flex items-center justify-center gap-1.5 rounded-xl bg-[var(--accent)] px-5 py-2 text-xs font-semibold text-white hover:bg-[var(--accent-hover)]"
                    >
                      <Plus className="h-4 w-4" />
                      Criar Grupo
                    </button>
                  </div>
                  <input
                    type="text"
                    value={newTrailDescription}
                    onChange={(e) => setNewTrailDescription(e.target.value)}
                    placeholder="Descrição opcional do grupo..."
                    className="w-full rounded-xl border border-[var(--line)] bg-[var(--bg)] px-3.5 py-2 text-xs text-[var(--ink)] outline-none focus:border-[var(--accent)]"
                  />
                  <DropzoneField
                    label="Capa opcional (1080 × 607 px)"
                    accept="image/jpeg,image/png,image/webp"
                    files={newTrailCover}
                    onFilesChange={setNewTrailCover}
                  />
                </form>

                {/* Formation Catalog Groups */}
                <DndContext
                  sensors={sensors}
                  collisionDetection={closestCenter}
                  onDragEnd={(e) => void handleReorderTrails(e)}
                >
                  <SortableContext
                    items={catalog.trails
                      .filter((t) => t.formation === activeFormation.id && t.kind !== 'trilha')
                      .map((t) => `trail-${t.id}`)}
                    strategy={verticalListSortingStrategy}
                  >
                    <div className="space-y-3">
                      {catalog.trails
                        .filter((t) => t.formation === activeFormation.id && t.kind !== 'trilha')
                        .map((trail) => (
                          <SortableTrailCard
                            key={trail.id}
                            trail={trail}
                            courseCount={
                              catalog.courses.filter((c) => c.trail_id === trail.id).length
                            }
                            onOpen={() => setView({ trilha: trail.id })}
                            onEdit={() => openEditTrailModal(trail)}
                            onDelete={() =>
                              setConfirmDelete({
                                kind: 'trail',
                                id: trail.id,
                                title: trail.title,
                              })
                            }
                          />
                        ))}
                    </div>
                  </SortableContext>
                </DndContext>

                {/* Guided Trilhas linked to this Formation */}
                {(() => {
                  const linkedGuided = guidedTrailsList.filter((t) =>
                    (t.formation_ids || []).includes(activeFormation.id),
                  );
                  const unlinkedGuided = guidedTrailsList.filter(
                    (t) => !(t.formation_ids || []).includes(activeFormation.id),
                  );
                  const formationCatalogTrailIds = new Set(
                    catalog.trails
                      .filter((t) => t.formation === activeFormation.id && t.kind !== 'trilha')
                      .map((t) => t.id),
                  );
                  return (
                    <div className="space-y-4 rounded-2xl border border-[var(--line)] bg-[var(--surface)] p-5">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div>
                          <h3 className="inline-flex items-center gap-2 text-sm font-bold text-[var(--ink)]">
                            <MapPin className="h-4 w-4 text-[var(--accent)]" />
                            Trilhas Guiadas vinculadas a esta formação
                          </h3>
                          <p className="text-[11px] text-[var(--muted)]">
                            Vincule trilhas guiadas existentes ou crie novas e gerencie seus cursos e etapas diretamente por aqui.
                          </p>
                        </div>
                        <button
                          type="button"
                          onClick={() => openGuidedTrailModal([activeFormation.id])}
                          className="inline-flex items-center gap-1 rounded-xl bg-[var(--accent-soft)] px-3 py-1.5 text-xs font-semibold text-[var(--accent)] hover:bg-[var(--accent)] hover:text-white"
                        >
                          <Plus className="h-3.5 w-3.5" />
                          + Nova Trilha Guiada
                        </button>
                      </div>

                      {unlinkedGuided.length > 0 && (
                        <div className="flex flex-wrap items-center gap-2 rounded-xl border border-[var(--line)] bg-[var(--bg)]/60 p-3">
                          <select
                            value={linkGuidedTrailId}
                            onChange={(e) =>
                              setLinkGuidedTrailId(e.target.value ? Number(e.target.value) : '')
                            }
                            className="min-w-[220px] flex-1 rounded-xl border border-[var(--line)] bg-[var(--surface)] px-3 py-1.5 text-xs text-[var(--ink)] outline-none focus:border-[var(--accent)]"
                          >
                            <option value="">
                              Vincular uma Trilha Guiada já existente a "{activeFormation.title}"...
                            </option>
                            {unlinkedGuided.map((t) => (
                              <option key={t.id} value={t.id}>
                                {t.icon ? `${t.icon} ` : '🧭 '}
                                {t.title} ({getOrderedCoursesForTrail(t).length} etapas)
                              </option>
                            ))}
                          </select>
                          <button
                            type="button"
                            disabled={!linkGuidedTrailId}
                            onClick={() => {
                              const found = unlinkedGuided.find((t) => t.id === linkGuidedTrailId);
                              if (found) {
                                void handleToggleTrailFormationLink(
                                  found,
                                  activeFormation.id,
                                  true,
                                );
                              }
                            }}
                            className="inline-flex items-center gap-1 rounded-xl bg-[var(--accent)] px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-[var(--accent-hover)] disabled:opacity-50"
                          >
                            <Link2 className="h-3.5 w-3.5" />
                            Vincular à formação
                          </button>
                        </div>
                      )}

                      {linkedGuided.length === 0 ? (
                        <p className="rounded-xl border border-dashed border-[var(--line)] py-5 text-center text-xs text-[var(--muted)]">
                          Nenhuma Trilha Guiada vinculada a esta formação ainda.
                        </p>
                      ) : (
                        <div className="space-y-3">
                          {linkedGuided.map((trail) => {
                            const trailSteps = getOrderedCoursesForTrail(trail);
                            const trailSections = catalog.trail_sections.filter(
                              (s) => s.trail_id === trail.id,
                            );
                            const isExpanded = expandedGuidedInFormation === trail.id;
                            const stepIds = new Set(trailSteps.map((s) => s.id));
                            const availableCourses = [...catalog.courses]
                              .filter((c) => !stepIds.has(c.id))
                              .sort((a, b) => {
                                const aIn = formationCatalogTrailIds.has(a.trail_id) ? 0 : 1;
                                const bIn = formationCatalogTrailIds.has(b.trail_id) ? 0 : 1;
                                return aIn - bIn;
                              });
                            const fNames = (trail.formation_ids || [])
                              .map((fid) => activeFormationsList.find((f) => f.id === fid)?.title)
                              .filter(Boolean) as string[];

                            return (
                              <div
                                key={`linked-${trail.id}`}
                                className="rounded-2xl border border-[var(--line)] bg-[var(--bg)]/60 p-4"
                              >
                                <div className="flex flex-wrap items-center justify-between gap-3">
                                  <div className="flex min-w-0 flex-1 items-center gap-3">
                                    {trail.cover_url ? (
                                      <img
                                        src={trail.cover_url}
                                        alt={trail.title}
                                        className="h-12 w-20 shrink-0 rounded-lg border border-[var(--line)] object-cover"
                                      />
                                    ) : (
                                      <span className="flex h-12 w-14 shrink-0 items-center justify-center rounded-xl bg-[var(--surface-muted)] text-lg">
                                        {trail.icon || '🧭'}
                                      </span>
                                    )}
                                    <div className="min-w-0">
                                      <div className="flex flex-wrap items-center gap-1.5">
                                        <span className="truncate text-sm font-bold text-[var(--ink)]">
                                          {trail.title}
                                        </span>
                                        <span className="rounded bg-[var(--accent-soft)] px-1.5 py-0.5 text-[10px] font-bold text-[var(--accent)]">
                                          Trilha Guiada
                                        </span>
                                      </div>
                                      <p className="text-[11px] text-[var(--muted)]">
                                        {trailSteps.length}{' '}
                                        {trailSteps.length === 1 ? 'curso / etapa' : 'cursos / etapas'}
                                        {fNames.length > 0 ? ` • Vinculada: ${fNames.join(', ')}` : ''}
                                      </p>
                                    </div>
                                  </div>

                                  <div className="flex flex-wrap items-center gap-1.5">
                                    <button
                                      type="button"
                                      onClick={() =>
                                        setExpandedGuidedInFormation((prev) =>
                                          prev === trail.id ? null : trail.id,
                                        )
                                      }
                                      className={`rounded-xl px-3 py-1.5 text-xs font-semibold transition ${
                                        isExpanded
                                          ? 'bg-[var(--ink)] text-[var(--surface)]'
                                          : 'border border-[var(--accent)]/40 bg-[var(--accent-soft)] text-[var(--accent)] hover:bg-[var(--accent)] hover:text-white'
                                      }`}
                                    >
                                      {isExpanded ? 'Fechar Conteúdo' : 'Editar Conteúdo'}
                                    </button>
                                    <button
                                      type="button"
                                      onClick={() => setView({ trilha: trail.id })}
                                      className="rounded-xl bg-[var(--accent)] px-3 py-1.5 text-xs font-semibold text-white hover:bg-[var(--accent-hover)]"
                                    >
                                      Abrir Mapa
                                    </button>
                                    <button
                                      type="button"
                                      onClick={() => openEditTrailModal(trail)}
                                      className="rounded-xl border border-[var(--line)] p-2 text-[var(--muted)] hover:text-[var(--ink)]"
                                      title="Configurar trilha e formações vinculadas"
                                    >
                                      <Edit3 className="h-4 w-4" />
                                    </button>
                                    <button
                                      type="button"
                                      onClick={() =>
                                        void handleToggleTrailFormationLink(
                                          trail,
                                          activeFormation.id,
                                          false,
                                        )
                                      }
                                      className="rounded-xl border border-[var(--line)] p-2 text-[var(--muted)] hover:border-amber-500/40 hover:text-amber-500"
                                      title="Desvincular desta formação (não exclui a trilha)"
                                    >
                                      <Unlink className="h-4 w-4" />
                                    </button>
                                    <button
                                      type="button"
                                      onClick={() =>
                                        setConfirmDelete({
                                          kind: 'trail',
                                          id: trail.id,
                                          title: trail.title,
                                        })
                                      }
                                      className="rounded-xl border border-[var(--line)] p-2 text-[var(--muted)] hover:text-[var(--danger)]"
                                      title="Excluir trilha permanentemente"
                                    >
                                      <Trash2 className="h-4 w-4" />
                                    </button>
                                  </div>
                                </div>

                                {isExpanded && (
                                  <div className="mt-4 space-y-3 border-t border-[var(--line)] pt-3">
                                    {trailSteps.length === 0 ? (
                                      <p className="text-xs text-[var(--muted)]">
                                        Esta trilha ainda não possui cursos. Vincule um curso existente abaixo ou abra o mapa para criar seções e aulas.
                                      </p>
                                    ) : (
                                      <div className="space-y-1.5">
                                        {trailSteps.map((step, sIdx) => {
                                          const secName = trailSections.find(
                                            (s) => s.id === step.effective_section_id,
                                          )?.title;
                                          return (
                                            <div
                                              key={`exp-${trail.id}-${step.id}`}
                                              className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[var(--line)] bg-[var(--surface)] px-3 py-2 text-xs"
                                            >
                                              <div className="flex min-w-0 items-center gap-2">
                                                <span className="flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-[var(--accent-soft)] text-[10px] font-bold text-[var(--accent)]">
                                                  {sIdx + 1}
                                                </span>
                                                <button
                                                  type="button"
                                                  onClick={() => setView({ curso: step.id })}
                                                  className="truncate font-semibold text-[var(--ink)] hover:text-[var(--accent)] hover:underline"
                                                >
                                                  {step.title}
                                                </button>
                                                {secName && (
                                                  <span className="rounded bg-[var(--surface-muted)] px-1.5 py-0.5 text-[10px] text-[var(--muted)]">
                                                    {secName}
                                                  </span>
                                                )}
                                              </div>
                                              <div className="flex items-center gap-1.5">
                                                <button
                                                  type="button"
                                                  onClick={() => setView({ curso: step.id })}
                                                  className="rounded-lg bg-[var(--accent-soft)] px-2.5 py-1 text-[11px] font-semibold text-[var(--accent)] hover:bg-[var(--accent)] hover:text-white"
                                                >
                                                  Editar Aulas
                                                </button>
                                                <button
                                                  type="button"
                                                  onClick={() =>
                                                    void handleUnlinkCourseFromTrail(
                                                      step.id,
                                                      trail.id,
                                                    )
                                                  }
                                                  className="rounded-lg border border-[var(--line)] p-1 text-[var(--muted)] hover:text-amber-500"
                                                  title="Remover etapa da trilha"
                                                >
                                                  <Unlink className="h-3.5 w-3.5" />
                                                </button>
                                              </div>
                                            </div>
                                          );
                                        })}
                                      </div>
                                    )}

                                    <form
                                      onSubmit={(e) => void handleQuickAddCourseToTrail(e, trail.id)}
                                      className="flex flex-wrap items-center gap-2 rounded-xl bg-[var(--surface-muted)]/50 p-2.5"
                                    >
                                      <select
                                        value={quickTrailCourseId}
                                        onChange={(e) =>
                                          setQuickTrailCourseId(
                                            e.target.value ? Number(e.target.value) : '',
                                          )
                                        }
                                        className="min-w-[200px] flex-1 rounded-lg border border-[var(--line)] bg-[var(--surface)] px-2.5 py-1.5 text-xs text-[var(--ink)]"
                                      >
                                        <option value="">
                                          {availableCourses.length > 0
                                            ? 'Vincular curso existente na trilha...'
                                            : 'Todos os cursos já estão nesta trilha'}
                                        </option>
                                        {availableCourses.map((c) => (
                                          <option key={c.id} value={c.id}>
                                            {c.title}
                                            {formationCatalogTrailIds.has(c.trail_id)
                                              ? ' ★ desta formação'
                                              : ''}
                                          </option>
                                        ))}
                                      </select>
                                      {trailSections.length > 0 && (
                                        <select
                                          value={quickTrailSectionId}
                                          onChange={(e) => setQuickTrailSectionId(e.target.value)}
                                          className="rounded-lg border border-[var(--line)] bg-[var(--surface)] px-2.5 py-1.5 text-xs text-[var(--ink)]"
                                        >
                                          <option value="">Sem seção</option>
                                          {trailSections.map((s) => (
                                            <option key={s.id} value={s.id}>
                                              {s.title}
                                            </option>
                                          ))}
                                        </select>
                                      )}
                                      <button
                                        type="submit"
                                        disabled={!quickTrailCourseId}
                                        className="rounded-lg bg-[var(--accent)] px-3 py-1.5 text-xs font-semibold text-white disabled:opacity-50"
                                      >
                                        + Adicionar à trilha
                                      </button>
                                      <button
                                        type="button"
                                        onClick={() => setView({ trilha: trail.id })}
                                        className="rounded-lg border border-[var(--line)] bg-[var(--surface)] px-3 py-1.5 text-xs font-semibold text-[var(--ink)] hover:border-[var(--accent)]"
                                      >
                                        Gerenciar Seções
                                      </button>
                                    </form>
                                  </div>
                                )}
                              </div>
                            );
                          })}
                        </div>
                      )}
                    </div>
                  );
                })()}
              </div>
            )}

            {/* LEVEL 3: Inside a Trail or Course Group -> Manage Sections & Courses */}
            {activeTrail && !activeCourse && (() => {
              const orderedTrailCourses = getOrderedCoursesForTrail(activeTrail);
              const inTrailCourseIds = new Set(orderedTrailCourses.map((c) => c.id));
              const availableToLink = catalog.courses.filter((c) => !inTrailCourseIds.has(c.id));
              const trailSections = catalog.trail_sections.filter(
                (s) => s.trail_id === activeTrail.id,
              );
              const linkedFormationBadges = (activeTrail.formation_ids || [])
                .map((fid) => activeFormationsList.find((f) => f.id === fid))
                .filter(Boolean) as Formation[];
              const directCourses = orderedTrailCourses.filter(
                (c) => c.effective_section_id === null,
              );

              return (
                <div className="space-y-5">
                  <div className="flex flex-wrap items-center justify-between gap-4 rounded-2xl border border-[var(--line)] bg-[var(--surface)] p-5">
                    <div>
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="rounded-full bg-[var(--accent-soft)] px-2.5 py-0.5 text-[10px] font-bold tracking-wider text-[var(--accent)] uppercase">
                          {activeTrail.kind === 'trilha' ? 'Trilha Guiada' : 'Grupo da Formação'}
                        </span>
                        {activeTrail.kind === 'trilha' && activeTrail.lock_progression !== false && (
                          <span className="inline-flex items-center gap-1 rounded-full border border-[var(--line)] px-2.5 py-0.5 text-[10px] font-semibold text-[var(--muted)]">
                            <Lock className="h-3 w-3" /> Bloqueio sequencial ativo
                          </span>
                        )}
                      </div>
                      <h2 className="mt-1 text-xl font-bold text-[var(--ink)]">
                        {activeTrail.icon ? `${activeTrail.icon} ` : ''}
                        {activeTrail.title}
                      </h2>
                      <p className="text-xs text-[var(--muted)]">
                        {activeTrail.kind === 'trilha'
                          ? 'Vincule cursos existentes ou crie novos cursos e organize as seções do mapa passo a passo.'
                          : 'Gerencie os cursos, seções e importe pastas completas para este grupo.'}
                      </p>
                      {activeTrail.kind === 'trilha' && (
                        <div className="mt-2 flex flex-wrap items-center gap-1.5 text-[11px]">
                          <span className="text-[var(--muted)]">Vinculada às formações:</span>
                          {linkedFormationBadges.length > 0 ? (
                            linkedFormationBadges.map((f) => (
                              <button
                                key={f.id}
                                type="button"
                                onClick={() => setView({ formacao: f.id })}
                                className="rounded-full border border-[var(--line)] bg-[var(--bg)] px-2.5 py-0.5 font-semibold text-[var(--ink)] hover:border-[var(--accent)]"
                              >
                                {f.title}
                              </button>
                            ))
                          ) : (
                            <span className="italic text-[var(--muted)]">
                              Nenhuma (trilha avulsa visível em Trilhas)
                            </span>
                          )}
                        </div>
                      )}
                    </div>

                    <div className="flex flex-wrap gap-2">
                      <button
                        type="button"
                        onClick={() => {
                          setEditingCourse(null);
                          setCourseModalOpen(true);
                        }}
                        className="inline-flex items-center gap-1.5 rounded-xl bg-[var(--accent)] px-4 py-2 text-xs font-semibold text-white hover:bg-[var(--accent-hover)]"
                      >
                        <Plus className="h-4 w-4" />
                        Novo Curso
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setFolderImportCourseId(null);
                          setFolderImportDefaultModuleId(null);
                          setFolderImportDefaultTopic(null);
                          setFolderImportCreateNewSession(false);
                          setFolderImportOpen(true);
                        }}
                        className="inline-flex items-center gap-1.5 rounded-xl border border-[var(--line)] bg-[var(--surface)] px-3.5 py-2 text-xs font-semibold text-[var(--ink)] hover:border-[var(--accent)]"
                      >
                        <FolderUp className="h-4 w-4 text-[var(--accent)]" />
                        Importar Pasta do PC
                      </button>
                      <button
                        type="button"
                        onClick={() =>
                          setBatchCoverScope({
                            scope: 'trail',
                            id: activeTrail.id,
                            title: activeTrail.title,
                          })
                        }
                        className="inline-flex items-center gap-1.5 rounded-xl border border-[var(--accent)]/40 bg-[var(--accent-soft)] px-3.5 py-2 text-xs font-semibold text-[var(--accent)] hover:bg-[var(--accent)] hover:text-white"
                      >
                        <Sparkles className="h-3.5 w-3.5" />
                        Capas em Cadeia
                      </button>
                      <button
                        type="button"
                        onClick={() => openEditTrailModal(activeTrail)}
                        className="inline-flex items-center gap-1.5 rounded-xl border border-[var(--line)] px-3 py-2 text-xs font-medium text-[var(--ink)] hover:border-[var(--accent)]"
                      >
                        <Edit3 className="h-3.5 w-3.5" />
                        {activeTrail.kind === 'trilha' ? 'Configurar & Vínculos' : 'Editar Grupo'}
                      </button>
                    </div>
                  </div>

                  {/* Quick Picker: Link an existing Course from any Formation into this Guided Trail */}
                  {activeTrail.kind === 'trilha' && (
                    <form
                      onSubmit={handleLinkCourseToTrail}
                      className="flex flex-wrap items-center gap-2.5 rounded-2xl border border-[var(--accent)]/30 bg-[var(--accent-soft)]/40 p-4"
                    >
                      <span className="inline-flex items-center gap-1.5 text-xs font-bold text-[var(--accent)]">
                        <Link2 className="h-4 w-4" />
                        Vincular curso existente ao mapa:
                      </span>
                      <select
                        value={linkCourseId}
                        onChange={(e) => setLinkCourseId(e.target.value ? Number(e.target.value) : '')}
                        className="min-w-[220px] flex-1 rounded-xl border border-[var(--line)] bg-[var(--surface)] px-3 py-1.5 text-xs text-[var(--ink)] outline-none focus:border-[var(--accent)]"
                      >
                        <option value="">
                          {availableToLink.length > 0
                            ? 'Escolha um curso já existente no catálogo...'
                            : 'Todos os cursos do catálogo já estão nesta trilha'}
                        </option>
                        {availableToLink.map((c) => {
                          const parentTrail = catalog.trails.find((t) => t.id === c.trail_id);
                          return (
                            <option key={c.id} value={c.id}>
                              {c.title}
                              {parentTrail ? ` (${parentTrail.title})` : ''}
                            </option>
                          );
                        })}
                      </select>
                      <select
                        value={linkSectionId}
                        onChange={(e) => setLinkSectionId(e.target.value)}
                        className="rounded-xl border border-[var(--line)] bg-[var(--surface)] px-3 py-1.5 text-xs text-[var(--ink)] outline-none focus:border-[var(--accent)]"
                      >
                        <option value="">Sem seção / Direto</option>
                        {trailSections.map((s) => (
                          <option key={s.id} value={s.id}>
                            Seção: {s.title}
                          </option>
                        ))}
                      </select>
                      <button
                        type="submit"
                        disabled={!linkCourseId}
                        className="inline-flex items-center gap-1 rounded-xl bg-[var(--accent)] px-4 py-1.5 text-xs font-semibold text-white hover:bg-[var(--accent-hover)] disabled:opacity-50"
                      >
                        <Plus className="h-3.5 w-3.5" />
                        Vincular Etapa
                      </button>
                    </form>
                  )}

                  {/* Courses directly in Trail (unsectioned) */}
                  <div className="space-y-3">
                    {directCourses.length > 0 && (
                      <DndContext
                        sensors={sensors}
                        collisionDetection={closestCenter}
                        onDragEnd={(e) => void handleReorderCourses(e, null)}
                      >
                        <SortableContext
                          items={directCourses.map((c) => `course-${c.id}`)}
                          strategy={verticalListSortingStrategy}
                        >
                          <div className="space-y-2.5">
                            {directCourses.map((course) => {
                              const isSharedCourse =
                                activeTrail.kind === 'trilha' && course.trail_id !== activeTrail.id;
                              return (
                                <SortableCourseCard
                                  key={course.id}
                                  course={course}
                                  sharedBadge={isSharedCourse}
                                  onOpen={() => setView({ curso: course.id })}
                                  onUnlink={
                                    activeTrail.kind === 'trilha'
                                      ? () => void handleUnlinkCourseFromTrail(course.id)
                                      : undefined
                                  }
                                  onDelete={
                                    !isSharedCourse
                                      ? () =>
                                          setConfirmDelete({
                                            kind: 'course',
                                            id: course.id,
                                            title: course.title,
                                          })
                                      : undefined
                                  }
                                />
                              );
                            })}
                          </div>
                        </SortableContext>
                      </DndContext>
                    )}
                  </div>

                  {/* Trail Sections */}
                  {trailSections.map((section) => {
                    const secCourses = orderedTrailCourses.filter(
                      (c) => c.effective_section_id === section.id,
                    );
                    return (
                      <div
                        key={section.id}
                        className="space-y-3 rounded-2xl border border-[var(--line)] bg-[var(--surface-muted)]/35 p-4"
                      >
                        <div className="flex items-center justify-between">
                          <h3 className="text-sm font-bold text-[var(--ink)]">{section.title}</h3>
                          <button
                            type="button"
                            onClick={() =>
                              setConfirmDelete({
                                kind: 'section',
                                id: section.id,
                                title: section.title,
                              })
                            }
                            className="text-xs text-[var(--muted)] hover:text-[var(--danger)]"
                          >
                            Remover seção
                          </button>
                        </div>

                        <DndContext
                          sensors={sensors}
                          collisionDetection={closestCenter}
                          onDragEnd={(e) => void handleReorderCourses(e, section.id)}
                        >
                          <SortableContext
                            items={secCourses.map((c) => `course-${c.id}`)}
                            strategy={verticalListSortingStrategy}
                          >
                            <div className="space-y-2.5">
                              {secCourses.map((course) => {
                                const isSharedCourse =
                                  activeTrail.kind === 'trilha' && course.trail_id !== activeTrail.id;
                                return (
                                  <SortableCourseCard
                                    key={course.id}
                                    course={course}
                                    sharedBadge={isSharedCourse}
                                    onOpen={() => setView({ curso: course.id })}
                                    onUnlink={
                                      activeTrail.kind === 'trilha'
                                        ? () => void handleUnlinkCourseFromTrail(course.id)
                                        : undefined
                                    }
                                    onDelete={
                                      !isSharedCourse
                                        ? () =>
                                            setConfirmDelete({
                                              kind: 'course',
                                              id: course.id,
                                              title: course.title,
                                            })
                                        : undefined
                                    }
                                  />
                                );
                              })}
                            </div>
                          </SortableContext>
                        </DndContext>
                      </div>
                    );
                  })}

                  {/* Add Trail Section */}
                  <form
                    onSubmit={handleCreateSection}
                    className="flex flex-wrap items-center gap-2.5 rounded-2xl border border-[var(--line)] bg-[var(--surface)] px-4 py-3"
                  >
                    <FolderPlus className="h-4 w-4 text-[var(--muted)]" />
                    <input
                      type="text"
                      value={newSectionTitle}
                      onChange={(e) => setNewSectionTitle(e.target.value)}
                      placeholder={
                        activeTrail.kind === 'trilha'
                          ? 'Nova seção do mapa (ex: Comece por aqui, Agentes em 5min...)'
                          : 'Nova seção opcional para agrupar cursos...'
                      }
                      className="min-w-[220px] flex-1 rounded-xl border border-[var(--line)] bg-[var(--bg)] px-3 py-1.5 text-sm text-[var(--ink)]"
                    />
                    <button
                      type="submit"
                      className="rounded-xl border border-[var(--line)] px-4 py-1.5 text-xs font-semibold text-[var(--ink)] hover:border-[var(--accent)]"
                    >
                      Criar seção
                    </button>
                  </form>
                </div>
              );
            })()}

            {/* LEVEL 4: Inside a Course -> Course Studio */}
            {activeCourse && (
              <CourseWorkspace
                courseId={activeCourse.id}
                onEditCourse={() => {
                  setEditingCourse(activeCourse);
                  setCourseModalOpen(true);
                }}
                onOpenFolderImport={(opts) => {
                  setFolderImportCourseId(activeCourse.id);
                  setFolderImportDefaultModuleId(opts?.moduleId || null);
                  setFolderImportDefaultTopic(opts?.topic || null);
                  setFolderImportCreateNewSession(Boolean(opts?.createNewSession));
                  setFolderImportOpen(true);
                }}
                onDeleteCourse={() =>
                  setConfirmDelete({
                    kind: 'course',
                    id: activeCourse.id,
                    title: activeCourse.title,
                  })
                }
                onCatalogChanged={() => void loadCatalog()}
              />
            )}
          </div>
        </div>
      )}

      {/* Trail Edit Modal */}
      {editingTrail && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4 backdrop-blur-xs">
          <form
            onSubmit={handleSaveTrailEdit}
            className="max-h-[92vh] w-full max-w-lg space-y-4 overflow-y-auto rounded-2xl border border-[var(--line)] bg-[var(--surface)] p-6 shadow-2xl"
          >
            <h3 className="text-lg font-bold text-[var(--ink)]">
              {editTrailKind === 'trilha' ? 'Configurar Trilha Guiada' : 'Editar Grupo de Cursos'}
            </h3>
            <div className="grid gap-3 sm:grid-cols-[88px_1fr]">
              <label className="block space-y-1">
                <span className="text-xs font-semibold uppercase text-[var(--muted)]">
                  Ícone
                </span>
                <input
                  type="text"
                  maxLength={8}
                  value={editTrailIcon}
                  onChange={(e) => setEditTrailIcon(e.target.value)}
                  placeholder="🧭"
                  className="w-full rounded-xl border border-[var(--line)] bg-[var(--bg)] px-3 py-2 text-center text-sm text-[var(--ink)]"
                />
              </label>
              <label className="block space-y-1">
                <span className="text-xs font-semibold uppercase text-[var(--muted)]">
                  Nome
                </span>
                <input
                  type="text"
                  required
                  value={editTrailTitle}
                  onChange={(e) => setEditTrailTitle(e.target.value)}
                  className="w-full rounded-xl border border-[var(--line)] bg-[var(--bg)] px-3.5 py-2 text-sm text-[var(--ink)]"
                />
              </label>
            </div>
            <label className="block space-y-1">
              <span className="text-xs font-semibold uppercase text-[var(--muted)]">
                Descrição
              </span>
              <input
                type="text"
                value={editTrailDescription}
                onChange={(e) => setEditTrailDescription(e.target.value)}
                placeholder="Ex: Crie seu SaaS web do zero ao deploy usando Inteligência Artificial"
                className="w-full rounded-xl border border-[var(--line)] bg-[var(--bg)] px-3.5 py-2 text-sm text-[var(--ink)]"
              />
            </label>

            {/* Kind & Sequential Lock */}
            <div className="grid gap-3 rounded-xl border border-[var(--line)] bg-[var(--bg)]/60 p-3 sm:grid-cols-2">
              <label className="block space-y-1">
                <span className="text-[11px] font-semibold uppercase text-[var(--muted)]">
                  Comportamento
                </span>
                <select
                  value={editTrailKind}
                  onChange={(e) => setEditTrailKind(e.target.value as 'catalog' | 'trilha')}
                  className="w-full rounded-lg border border-[var(--line)] bg-[var(--surface)] px-2.5 py-1.5 text-xs text-[var(--ink)]"
                >
                  <option value="catalog">Grupo interno da Formação</option>
                  <option value="trilha">Trilha Guiada (Mapa + Vínculos N:N)</option>
                </select>
              </label>

              {editTrailKind === 'trilha' && (
                <label className="flex items-center gap-2 pt-4 text-xs font-medium text-[var(--ink)]">
                  <input
                    type="checkbox"
                    checked={editTrailLock}
                    onChange={(e) => setEditTrailLock(e.target.checked)}
                  />
                  Bloqueio sequencial 🔒
                </label>
              )}
            </div>

            {editTrailKind === 'trilha' && activeFormationsList.length > 0 && (
              <div className="space-y-2 rounded-xl border border-[var(--line)] bg-[var(--bg)]/60 p-3">
                <span className="block text-[11px] font-bold uppercase tracking-wider text-[var(--muted)]">
                  Vincular às Formações (pode marcar várias)
                </span>
                <div className="grid max-h-36 gap-1.5 overflow-y-auto sm:grid-cols-2">
                  {activeFormationsList.map((f) => {
                    const checked = editTrailFormationIds.includes(f.id);
                    return (
                      <label
                        key={f.id}
                        className="flex cursor-pointer items-center gap-2 rounded-lg border border-[var(--line)] bg-[var(--surface)] px-2.5 py-1.5 text-xs text-[var(--ink)] hover:border-[var(--accent)]"
                      >
                        <input
                          type="checkbox"
                          checked={checked}
                          onChange={() =>
                            setEditTrailFormationIds((prev) =>
                              checked ? prev.filter((id) => id !== f.id) : [...prev, f.id],
                            )
                          }
                        />
                        <span className="truncate">{f.title}</span>
                      </label>
                    );
                  })}
                </div>
              </div>
            )}

            <div className="space-y-2">
              <div className="flex items-center justify-between">
                <span className="text-xs font-semibold uppercase text-[var(--muted)]">
                  Capa
                </span>
                <button
                  type="button"
                  onClick={() => setTrailGenOpen(true)}
                  className="inline-flex items-center gap-1 rounded-lg bg-[var(--accent-soft)] px-2 py-0.5 text-[11px] font-semibold text-[var(--accent)] hover:bg-[var(--accent)] hover:text-white"
                >
                  <Sparkles className="h-3 w-3" /> Gerar com IA
                </button>
              </div>
              <DropzoneField
                label="Capa (1080 × 607 px)"
                accept="image/jpeg,image/png,image/webp"
                files={editTrailCover}
                onFilesChange={(f) => {
                  setEditTrailCover(f);
                  if (f.length) setRemoveTrailCover(false);
                }}
              />
              {editingTrail.has_cover && (
                <label className="flex items-center gap-2 text-xs text-[var(--muted)]">
                  <input
                    type="checkbox"
                    checked={removeTrailCover}
                    onChange={(e) => setRemoveTrailCover(e.target.checked)}
                  />
                  Remover capa atual
                </label>
              )}
            </div>
            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setEditingTrail(null)}
                className="rounded-xl border border-[var(--line)] px-4 py-2 text-xs font-medium text-[var(--ink)]"
              >
                Cancelar
              </button>
              <button
                type="submit"
                className="rounded-xl bg-[var(--accent)] px-4 py-2 text-xs font-semibold text-white"
              >
                Salvar alterações
              </button>
            </div>
          </form>
        </div>
      )}

      {/* New Guided Trail Modal */}
      {guidedModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4 backdrop-blur-xs">
          <form
            onSubmit={handleCreateGuidedTrail}
            className="max-h-[92vh] w-full max-w-lg space-y-4 overflow-y-auto rounded-2xl border border-[var(--line)] bg-[var(--surface)] p-6 shadow-2xl"
          >
            <div className="flex items-center justify-between">
              <h3 className="text-lg font-bold text-[var(--ink)]">Nova Trilha Guiada</h3>
              <button
                type="button"
                onClick={() => setGuidedModalOpen(false)}
                className="rounded-lg p-1 text-[var(--muted)] hover:bg-[var(--surface-muted)]"
              >
                <X className="h-5 w-5" />
              </button>
            </div>
            <div className="grid gap-3 sm:grid-cols-[88px_1fr]">
              <label className="block space-y-1">
                <span className="text-xs font-semibold uppercase text-[var(--muted)]">Ícone</span>
                <input
                  type="text"
                  maxLength={8}
                  value={gtIcon}
                  onChange={(e) => setGtIcon(e.target.value)}
                  placeholder="🧭"
                  className="w-full rounded-xl border border-[var(--line)] bg-[var(--bg)] px-3 py-2 text-center text-sm text-[var(--ink)]"
                />
              </label>
              <label className="block space-y-1">
                <span className="text-xs font-semibold uppercase text-[var(--muted)]">
                  Nome da trilha *
                </span>
                <input
                  type="text"
                  required
                  value={gtTitle}
                  onChange={(e) => setGtTitle(e.target.value)}
                  placeholder="Ex: Quero criar meu SaaS / Micro-SaaS"
                  className="w-full rounded-xl border border-[var(--line)] bg-[var(--bg)] px-3.5 py-2 text-sm text-[var(--ink)]"
                />
              </label>
            </div>
            <label className="block space-y-1">
              <span className="text-xs font-semibold uppercase text-[var(--muted)]">
                Descrição
              </span>
              <input
                type="text"
                value={gtDescription}
                onChange={(e) => setGtDescription(e.target.value)}
                placeholder="Subtítulo exibido no mapa de etapas..."
                className="w-full rounded-xl border border-[var(--line)] bg-[var(--bg)] px-3.5 py-2 text-sm text-[var(--ink)]"
              />
            </label>
            <label className="flex items-center gap-2 text-xs font-medium text-[var(--ink)]">
              <input
                type="checkbox"
                checked={gtLockProgression}
                onChange={(e) => setGtLockProgression(e.target.checked)}
              />
              Ativar bloqueio sequencial entre etapas (cadeado 🔒 até concluir a etapa anterior)
            </label>
            {activeFormationsList.length > 0 && (
              <div className="space-y-2 rounded-xl border border-[var(--line)] bg-[var(--bg)]/60 p-3">
                <span className="block text-[11px] font-bold uppercase tracking-wider text-[var(--muted)]">
                  Vincular às Formações (opcional · pode marcar várias)
                </span>
                <div className="grid max-h-36 gap-1.5 overflow-y-auto sm:grid-cols-2">
                  {activeFormationsList.map((f) => {
                    const checked = gtFormationIds.includes(f.id);
                    return (
                      <label
                        key={f.id}
                        className="flex cursor-pointer items-center gap-2 rounded-lg border border-[var(--line)] bg-[var(--surface)] px-2.5 py-1.5 text-xs text-[var(--ink)] hover:border-[var(--accent)]"
                      >
                        <input
                          type="checkbox"
                          checked={checked}
                          onChange={() =>
                            setGtFormationIds((prev) =>
                              checked ? prev.filter((id) => id !== f.id) : [...prev, f.id],
                            )
                          }
                        />
                        <span className="truncate">{f.title}</span>
                      </label>
                    );
                  })}
                </div>
              </div>
            )}
            <DropzoneField
              label="Capa da Trilha (opcional · 1080 × 607 px)"
              accept="image/jpeg,image/png,image/webp"
              files={gtCover}
              onFilesChange={setGtCover}
            />
            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setGuidedModalOpen(false)}
                className="rounded-xl border border-[var(--line)] px-4 py-2 text-xs font-medium text-[var(--ink)]"
              >
                Cancelar
              </button>
              <button
                type="submit"
                disabled={gtSaving}
                className="rounded-xl bg-[var(--accent)] px-4 py-2 text-xs font-semibold text-white disabled:opacity-50"
              >
                {gtSaving ? 'Criando...' : 'Criar Trilha Guiada'}
              </button>
            </div>
          </form>
        </div>
      )}

      <FormationModal
        open={formationModalOpen}
        formation={editingFormation}
        categories={catalog.categories || []}
        onCategoriesChanged={() => void loadCatalog()}
        onClose={() => setFormationModalOpen(false)}
        onSaved={(id) => {
          setFormationModalOpen(false);
          void loadCatalog();
          setView({ formacao: id });
        }}
      />

      <CourseModal
        open={courseModalOpen}
        course={editingCourse}
        defaultTrailId={activeTrail?.id || null}
        trails={catalog.trails}
        trailSections={catalog.trail_sections}
        onClose={() => setCourseModalOpen(false)}
        onSaved={(id) => {
          setCourseModalOpen(false);
          void loadCatalog();
          setView({ curso: id });
        }}
      />

      <FolderImportModal
        open={folderImportOpen}
        existingCourseId={folderImportCourseId}
        defaultModuleId={folderImportDefaultModuleId}
        defaultTopic={folderImportDefaultTopic}
        defaultCreateNewSession={folderImportCreateNewSession}
        defaultTrailId={activeTrail?.id || null}
        trails={catalog.trails}
        onClose={() => setFolderImportOpen(false)}
        onImported={(courseId, formationId) => {
          setFolderImportOpen(false);
          void loadCatalog();
          window.dispatchEvent(new Event('atelie:formations-changed'));
          if (courseId) {
            window.dispatchEvent(
              new CustomEvent('atelie:course-changed', { detail: { courseId } }),
            );
            setView({ curso: courseId });
          } else if (formationId) {
            setView({ formacao: formationId });
          }
        }}
      />

      <ConfirmDialog
        open={confirmDelete !== null}
        title={`Confirmar ação em "${confirmDelete?.title}"?`}
        description={
          confirmDelete?.kind === 'formation_archive'
            ? 'A formação e seus cursos ficarão ocultos da biblioteca. Os arquivos e progresso são preservados para restauração.'
            : confirmDelete?.kind === 'category_delete'
              ? 'As formações desta categoria voltarão para "Formações" sem apagar nenhum curso ou vídeo.'
              : confirmDelete?.kind === 'section'
                ? 'Os cursos desta seção continuarão na trilha sem agrupamento.'
                : 'Esta exclusão remove permanentemente o item e seus conteúdos vinculados.'
        }
        confirmLabel={confirmDelete?.kind === 'formation_archive' ? 'Arquivar' : 'Excluir'}
        onConfirm={() => void handleConfirmedDelete()}
        onCancel={() => setConfirmDelete(null)}
      />

      <CoverGeneratorModal
        open={trailGenOpen && editingTrail !== null}
        title={editTrailTitle || editingTrail?.title || 'Trilha'}
        description={editTrailDescription}
        kind="trail"
        targetId={editingTrail?.id ?? null}
        orientation="landscape"
        onClose={() => setTrailGenOpen(false)}
        onApplyFile={(file) => {
          setEditTrailCover([file]);
          setRemoveTrailCover(false);
        }}
      />

      {batchCoverScope && (
        <BatchCoverModal
          open
          scope={batchCoverScope.scope}
          targetId={batchCoverScope.id}
          targetTitle={batchCoverScope.title}
          onClose={() => setBatchCoverScope(null)}
          onFinished={() => {
            void loadCatalog();
            window.dispatchEvent(new Event('atelie:formations-changed'));
          }}
        />
      )}
    </div>
  );
}
