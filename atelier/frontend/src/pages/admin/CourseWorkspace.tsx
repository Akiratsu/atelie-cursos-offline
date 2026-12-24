import React, { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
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
  useSortable,
  verticalListSortingStrategy,
} from '@dnd-kit/sortable';
import { CSS } from '@dnd-kit/utilities';
import {
  ArrowDown,
  ArrowUp,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Edit3,
  ExternalLink,
  FileText,
  Film,
  Folder,
  FolderPlus,
  FolderUp,
  GripVertical,
  Layers,
  Loader2,
  Paperclip,
  Pencil,
  Plus,
  Sparkles,
  Trash2,
  UploadCloud,
  Wand2,
  X,
} from 'lucide-react';
import { ApiError, apiFetch, uploadWithProgress } from '../../api/client';
import { ConfirmDialog } from '../../components/ConfirmDialog';
import { CopilotModal } from '../../components/CopilotModal';
import { BatchCoverModal, CoverGeneratorModal } from '../../components/CoverGeneratorModal';
import { DropzoneField } from '../../components/DropzoneField';
import { useAuth } from '../../context/AuthContext';
import type {
  CourseDetailResponse,
  LessonDetail,
  ModuleItem,
} from '../../types';
import { formatDuration } from '../../utils/format';
import { BatchVideoQueue } from './BatchVideoQueue';
import { LessonEditorModal } from './LessonEditorModal';

interface SortableLessonRowProps {
  lesson: LessonDetail;
  moduleTopics: string[];
  allModules: ModuleItem[];
  selectable?: boolean;
  selected?: boolean;
  onToggleSelect?: (lessonId: number) => void;
  onEdit: (lesson: LessonDetail) => void;
  onDelete: (lesson: LessonDetail) => void;
  onWhisper: (lesson: LessonDetail) => void;
  onChangeTopic: (lessonId: number, topic: string, targetModuleId?: number) => void;
}

function SortableLessonRow({
  lesson,
  moduleTopics,
  allModules,
  selectable = false,
  selected = false,
  onToggleSelect,
  onEdit,
  onDelete,
  onWhisper,
  onChangeTopic,
}: SortableLessonRowProps) {
  const { attributes, listeners, setNodeRef, transform, transition, isDragging } = useSortable({
    id: `lesson-${lesson.id}`,
  });

  const style: React.CSSProperties = {
    transform: CSS.Transform.toString(transform),
    transition,
    opacity: isDragging ? 0.55 : 1,
  };

  const activeJob = lesson.media_jobs.find(
    (j) => j.status === 'na fila' || j.status === 'executando',
  );

  const destinationValue = `${lesson.module_id}::${lesson.topic || ''}`;

  return (
    <div
      ref={setNodeRef}
      style={style}
      className={`group flex flex-wrap items-center justify-between gap-3 rounded-xl border px-3.5 py-2.5 transition ${
        selected
          ? 'border-[var(--accent)] bg-[var(--accent-soft)]/30'
          : 'border-[var(--line)] bg-[var(--bg)] hover:border-[var(--accent)]/60'
      }`}
    >
      <div className="flex min-w-0 flex-1 items-center gap-2.5">
        {selectable && (
          <input
            type="checkbox"
            checked={selected}
            onChange={() => onToggleSelect?.(lesson.id)}
            className="h-4 w-4 shrink-0 accent-[var(--accent)]"
            title="Selecionar aula para mover em lote"
          />
        )}
        <button
          type="button"
          {...attributes}
          {...listeners}
          className="cursor-grab rounded p-1 text-[var(--muted)] hover:bg-[var(--surface-muted)] hover:text-[var(--ink)] active:cursor-grabbing"
          title="Arrastar para reordenar"
        >
          <GripVertical className="h-4 w-4" />
        </button>

        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => onEdit(lesson)}
              className="truncate text-left text-sm font-semibold text-[var(--ink)] hover:text-[var(--accent)]"
            >
              {lesson.title}
            </button>
            {lesson.duration > 0 && (
              <span className="shrink-0 text-xs text-[var(--muted)]">
                {formatDuration(lesson.duration)}
              </span>
            )}
          </div>

          <div className="mt-1 flex flex-wrap items-center gap-1.5 text-[11px]">
            <select
              value={destinationValue}
              onChange={(e) => {
                const raw = e.target.value;
                const sep = raw.indexOf('::');
                if (sep === -1) return;
                const modId = Number(raw.slice(0, sep));
                const nextTopic = raw.slice(sep + 2);
                onChangeTopic(lesson.id, nextTopic, modId);
              }}
              title="Mover aula para módulo externo ou interno (atualiza a pasta no Explorer)"
              className="max-w-[230px] truncate rounded-md border border-[var(--line)] bg-[var(--surface)] px-1.5 py-0.5 text-[11px] font-medium text-[var(--ink)] outline-none hover:border-[var(--accent)]"
            >
              <optgroup label="Neste módulo externo">
                <option value={`${lesson.module_id}::`}>Sem módulo interno (raiz do módulo)</option>
                {moduleTopics.map((t, idx) => (
                  <option key={`${lesson.module_id}::${t}`} value={`${lesson.module_id}::${t}`}>
                    {String(idx + 1).padStart(2, '0')} - {t}
                  </option>
                ))}
              </optgroup>
              {allModules.filter((m) => m.id !== lesson.module_id).length > 0 && (
                <optgroup label="Mover para outro módulo externo">
                  {allModules
                    .filter((m) => m.id !== lesson.module_id)
                    .map((m) => (
                      <React.Fragment key={m.id}>
                        <option value={`${m.id}::`}>→ {m.title} (raiz)</option>
                        {(m.topics || []).map((t) => (
                          <option key={`${m.id}::${t}`} value={`${m.id}::${t}`}>
                            → {m.title} / {t}
                          </option>
                        ))}
                      </React.Fragment>
                    ))}
                </optgroup>
              )}
            </select>
            <span
              className={`inline-flex items-center gap-1 rounded-md px-1.5 py-0.5 font-medium ${
                lesson.has_video
                  ? lesson.video_exists
                    ? 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300'
                    : 'bg-red-500/15 text-[var(--danger)]'
                  : 'bg-[var(--surface-muted)] text-[var(--muted)]'
              }`}
            >
              <Film className="h-3 w-3" />
              {lesson.has_video ? (lesson.video_exists ? 'Vídeo OK' : 'Vídeo ausente') : 'Sem vídeo'}
            </span>

            <span
              className={`inline-flex items-center gap-1 rounded-md px-1.5 py-0.5 font-medium ${
                lesson.has_transcript
                  ? 'bg-blue-500/15 text-blue-700 dark:text-blue-300'
                  : 'bg-[var(--surface-muted)] text-[var(--muted)]'
              }`}
            >
              <FileText className="h-3 w-3" />
              {lesson.has_transcript ? 'Transcrição' : 'Sem transcrição'}
            </span>

            {lesson.prompts.length > 0 && (
              <span className="inline-flex items-center gap-1 rounded-md bg-amber-500/15 px-1.5 py-0.5 font-medium text-amber-700 dark:text-amber-300">
                <Sparkles className="h-3 w-3" />
                {lesson.prompts.length} {lesson.prompts.length === 1 ? 'Prompt' : 'Prompts'}
              </span>
            )}

            {(lesson.resources.length > 0 || lesson.resource_links.length > 0) && (
              <span className="inline-flex items-center gap-1 rounded-md bg-purple-500/15 px-1.5 py-0.5 font-medium text-purple-700 dark:text-purple-300">
                <Paperclip className="h-3 w-3" />
                {lesson.resources.length + lesson.resource_links.length} Recurso(s)
              </span>
            )}

            {activeJob && (
              <span className="inline-flex items-center gap-1 rounded-md bg-[var(--accent-soft)] px-1.5 py-0.5 font-medium text-[var(--accent)]">
                <Loader2 className="h-3 w-3 animate-spin" />
                {activeJob.kind === 'transcript' ? 'Whisper' : 'OCR'}: {activeJob.status}
              </span>
            )}
          </div>
        </div>
      </div>

      <div className="flex items-center gap-1">
        {lesson.has_video && !lesson.has_transcript && !activeJob && (
          <button
            type="button"
            onClick={() => onWhisper(lesson)}
            className="inline-flex items-center gap-1 rounded-lg border border-[var(--line)] bg-[var(--surface)] px-2.5 py-1.5 text-xs font-medium text-[var(--ink)] hover:border-[var(--accent)]"
            title="Gerar transcrição com Whisper local"
          >
            <Wand2 className="h-3.5 w-3.5 text-[var(--accent)]" />
            <span className="hidden md:inline">Transcrever</span>
          </button>
        )}

        <button
          type="button"
          onClick={() => onEdit(lesson)}
          className="inline-flex items-center gap-1 rounded-lg bg-[var(--accent-soft)] px-2.5 py-1.5 text-xs font-semibold text-[var(--accent)] hover:bg-[var(--accent)] hover:text-white"
        >
          <Edit3 className="h-3.5 w-3.5" />
          Editar
        </button>

        <Link
          to={`/aula/${lesson.id}`}
          className="rounded-lg border border-[var(--line)] bg-[var(--surface)] p-1.5 text-[var(--muted)] hover:text-[var(--ink)]"
          title="Abrir aula como aluno"
        >
          <ExternalLink className="h-3.5 w-3.5" />
        </Link>

        <button
          type="button"
          onClick={() => onDelete(lesson)}
          className="rounded-lg p-1.5 text-[var(--muted)] hover:text-[var(--danger)]"
          title="Excluir aula"
        >
          <Trash2 className="h-3.5 w-3.5" />
        </button>
      </div>
    </div>
  );
}

interface SortableModuleCardProps {
  module: ModuleItem;
  allModules: ModuleItem[];
  moduleIndex: number;
  totalModules: number;
  lessons: LessonDetail[];
  onAddLesson: (moduleId: number, defaultTopic?: string) => void;
  onImportFolder: (moduleId: number, topicName?: string) => void;
  onEditLesson: (lesson: LessonDetail) => void;
  onDeleteLesson: (lesson: LessonDetail) => void;
  onWhisperLesson: (lesson: LessonDetail) => void;
  onUpdateModule: (moduleId: number, formData: FormData) => Promise<void>;
  onDeleteModule: (module: ModuleItem) => void;
  onReorderLessons: (moduleId: number, orderedIds: number[]) => Promise<void>;
  onAddInnerTopics: (moduleId: number, titles: string[]) => Promise<void>;
  onRenameInnerTopic: (moduleId: number, oldTopic: string, newTopic: string) => Promise<void>;
  onDeleteInnerTopic: (moduleId: number, title: string) => Promise<void>;
  onReorderInnerTopics: (moduleId: number, topics: string[]) => Promise<void>;
  onChangeLessonTopic: (lessonId: number, topic: string, targetModuleId?: number) => Promise<void>;
}

function SortableModuleCard({
  module,
  allModules,
  moduleIndex,
  totalModules,
  lessons,
  onAddLesson,
  onImportFolder,
  onEditLesson,
  onDeleteLesson,
  onWhisperLesson,
  onUpdateModule,
  onDeleteModule,
  onReorderLessons,
  onAddInnerTopics,
  onRenameInnerTopic,
  onDeleteInnerTopic,
  onReorderInnerTopics,
  onChangeLessonTopic,
}: SortableModuleCardProps) {
  const { attributes, listeners, setNodeRef, transform, transition, isDragging } = useSortable({
    id: `module-${module.id}`,
  });

  const [collapsed, setCollapsed] = useState(false);
  const [editMode, setEditMode] = useState<'geral' | 'copiloto' | null>(null);
  const [previewCopilot, setPreviewCopilot] = useState(false);
  const [modCoverGenOpen, setModCoverGenOpen] = useState(false);
  const [title, setTitle] = useState(module.title);
  const [description, setDescription] = useState(module.description || '');
  const [copilot, setCopilot] = useState(module.copilot);
  const [copilotSubtitle, setCopilotSubtitle] = useState(module.copilot_subtitle || '');
  const [coverFiles, setCoverFiles] = useState<File[]>([]);
  const [copilotVideoFiles, setCopilotVideoFiles] = useState<File[]>([]);
  const [removeCover, setRemoveCover] = useState(false);
  const [removeCopilotVideo, setRemoveCopilotVideo] = useState(false);

  const [newTopicTitle, setNewTopicTitle] = useState('');
  const [batchTopicMode, setBatchTopicMode] = useState(false);
  const [batchTopicsText, setBatchTopicsText] = useState('');
  const [renamingTopic, setRenamingTopic] = useState<string | null>(null);
  const [renameTopicValue, setRenameTopicValue] = useState('');
  const [collapsedTopics, setCollapsedTopics] = useState<Record<string, boolean>>({});
  const [selectedLessonIds, setSelectedLessonIds] = useState<number[]>([]);
  const [bulkMoveDest, setBulkMoveDest] = useState('');

  const moduleTopics = Array.from(
    new Set([
      ...(module.topics || []),
      ...lessons.map((l) => (l.topic || '').trim()).filter(Boolean),
    ]),
  );

  const toggleLessonSelect = (lid: number) => {
    setSelectedLessonIds((prev) =>
      prev.includes(lid) ? prev.filter((id) => id !== lid) : [...prev, lid],
    );
  };

  const applyBulkMove = async () => {
    if (!selectedLessonIds.length) return;
    const raw = bulkMoveDest;
    const sep = raw.indexOf('::');
    const targetModId = sep !== -1 ? Number(raw.slice(0, sep)) : module.id;
    const targetTopic = sep !== -1 ? raw.slice(sep + 2) : raw;
    for (const lid of selectedLessonIds) {
      await onChangeLessonTopic(lid, targetTopic, targetModId);
    }
    setSelectedLessonIds([]);
  };

  const explorerFolderLabel = module.source_folder
    ? module.source_folder.split(/[\\/]/).filter(Boolean).pop() || ''
    : `${String(moduleIndex + 1).padStart(2, '0')} - ${module.title}`;

  const sensors = useSensors(useSensor(PointerSensor, { activationConstraint: { distance: 5 } }));

  const style: React.CSSProperties = {
    transform: CSS.Transform.toString(transform),
    transition,
    opacity: isDragging ? 0.6 : 1,
  };

  const handleLessonDragEnd = async (event: DragEndEvent) => {
    const { active, over } = event;
    if (!over || active.id === over.id) return;
    const oldIndex = lessons.findIndex((l) => `lesson-${l.id}` === active.id);
    const newIndex = lessons.findIndex((l) => `lesson-${l.id}` === over.id);
    if (oldIndex === -1 || newIndex === -1) return;
    const reordered = arrayMove(lessons, oldIndex, newIndex);
    await onReorderLessons(
      module.id,
      reordered.map((l) => l.id),
    );
  };

  const saveEdit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!title.trim()) return;
    const form = new FormData();
    form.set('title', title.trim());
    form.set('description', description.trim());
    form.set('copilot', copilot);
    form.set('copilot_subtitle', copilotSubtitle.trim());
    if (coverFiles[0]) form.set('module_cover', coverFiles[0]);
    if (copilotVideoFiles[0]) form.set('copilot_video', copilotVideoFiles[0]);
    if (removeCover) form.set('remove_cover', '1');
    if (removeCopilotVideo) form.set('remove_copilot_video', '1');
    await onUpdateModule(module.id, form);
    setEditMode(null);
  };

  const syncModuleDrafts = () => {
    setTitle(module.title);
    setDescription(module.description || '');
    setCopilot(module.copilot);
    setCopilotSubtitle(module.copilot_subtitle || '');
    setCoverFiles([]);
    setCopilotVideoFiles([]);
    setRemoveCover(false);
    setRemoveCopilotVideo(false);
  };

  return (
    <div
      ref={setNodeRef}
      style={style}
      className="rounded-2xl border border-[var(--line)] bg-[var(--surface)] shadow-xs"
    >
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--line)] px-4 py-3">
        <div className="flex min-w-0 items-center gap-2">
          <button
            type="button"
            {...attributes}
            {...listeners}
            className="cursor-grab rounded p-1 text-[var(--muted)] hover:bg-[var(--surface-muted)] active:cursor-grabbing"
            title="Arrastar módulo"
          >
            <GripVertical className="h-4 w-4" />
          </button>
          <button
            type="button"
            onClick={() => setCollapsed((c) => !c)}
            className="rounded p-1 text-[var(--muted)] hover:bg-[var(--surface-muted)] hover:text-[var(--ink)]"
            title={collapsed ? 'Expandir módulo' : 'Recolher módulo'}
          >
            {collapsed ? <ChevronRight className="h-4 w-4" /> : <ChevronDown className="h-4 w-4" />}
          </button>
          <h3 className="truncate text-sm font-bold text-[var(--ink)]">
            {totalModules > 1 ? `Módulo ${moduleIndex + 1}: ` : ''}
            {module.title}
          </h3>
          {explorerFolderLabel && (
            <span
              className="hidden items-center gap-1 rounded-md border border-[var(--line)] bg-[var(--bg)] px-2 py-0.5 font-mono text-[10px] text-[var(--muted)] sm:inline-flex"
              title={`Pasta física no Windows Explorer: ${module.source_folder || explorerFolderLabel}`}
            >
              <Folder className="h-3 w-3 text-amber-500" />
              {explorerFolderLabel}
            </span>
          )}
          <span className="rounded-full bg-[var(--surface-muted)] px-2 py-0.5 text-[11px] font-semibold text-[var(--muted)]">
            {lessons.length} {lessons.length === 1 ? 'aula' : 'aulas'}
          </span>
          {moduleTopics.length > 0 && (
            <span className="rounded-full bg-[var(--accent-soft)] px-2 py-0.5 text-[11px] font-semibold text-[var(--accent)]">
              {moduleTopics.length} {moduleTopics.length === 1 ? 'módulo interno' : 'módulos internos'}
            </span>
          )}
          {module.copilot.trim() && (
            <span className="inline-flex items-center gap-1 rounded-full bg-emerald-500/15 px-2 py-0.5 text-[11px] font-semibold text-emerald-700 dark:text-emerald-300">
              <Sparkles className="h-3 w-3" /> Copiloto IA ativo
            </span>
          )}
        </div>

        <div className="flex items-center gap-1.5">
          <button
            type="button"
            onClick={() => {
              syncModuleDrafts();
              setEditMode((prev) => (prev === 'copiloto' ? null : 'copiloto'));
            }}
            className={`inline-flex items-center gap-1 rounded-lg px-2.5 py-1 text-xs font-semibold transition ${
              editMode === 'copiloto'
                ? 'bg-[var(--ink)] text-[var(--surface)]'
                : module.copilot.trim()
                  ? 'border border-emerald-500/40 bg-emerald-500/10 text-emerald-700 hover:bg-emerald-500/20 dark:text-emerald-300'
                  : 'border border-[var(--accent)]/40 bg-[var(--accent-soft)] text-[var(--accent)] hover:bg-[var(--accent)] hover:text-white'
            }`}
            title="Configurar comando / prompt do Copiloto IA deste módulo"
          >
            <Sparkles className="h-3.5 w-3.5" />
            {editMode === 'copiloto'
              ? 'Fechar Copiloto'
              : module.copilot.trim()
                ? 'Copiloto IA'
                : '+ Copiloto IA'}
          </button>
          <button
            type="button"
            onClick={() => onImportFolder(module.id)}
            className="inline-flex items-center gap-1 rounded-lg border border-[var(--accent)]/35 bg-[var(--surface)] px-2.5 py-1 text-xs font-semibold text-[var(--ink)] hover:border-[var(--accent)] hover:text-[var(--accent)]"
            title="Importar pasta inteira do PC direto nesta sessão"
          >
            <FolderUp className="h-3.5 w-3.5 text-[var(--accent)]" />
            Importar Pasta
          </button>
          <button
            type="button"
            onClick={() => onAddLesson(module.id, '')}
            className="inline-flex items-center gap-1 rounded-lg bg-[var(--accent-soft)] px-2.5 py-1 text-xs font-semibold text-[var(--accent)] hover:bg-[var(--accent)] hover:text-white"
          >
            <Plus className="h-3.5 w-3.5" />
            Nova aula
          </button>
          <button
            type="button"
            onClick={() => {
              syncModuleDrafts();
              setEditMode((prev) => (prev === 'geral' ? null : 'geral'));
            }}
            className="rounded-lg border border-[var(--line)] px-2.5 py-1 text-xs font-medium text-[var(--ink)] hover:bg-[var(--surface-muted)]"
          >
            {editMode === 'geral' ? 'Fechar' : 'Editar sessão'}
          </button>
          <button
            type="button"
            onClick={() => onDeleteModule(module)}
            className="rounded-lg p-1.5 text-[var(--muted)] hover:text-[var(--danger)]"
            title="Excluir sessão / módulo"
          >
            <Trash2 className="h-4 w-4" />
          </button>
        </div>
      </div>

      {editMode === 'copiloto' && (
        <form
          onSubmit={saveEdit}
          className="space-y-4 border-b border-[var(--line)] bg-[var(--accent-soft)]/30 p-4"
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h4 className="flex items-center gap-1.5 text-sm font-bold text-[var(--ink)]">
                <Sparkles className="h-4 w-4 text-[var(--accent)]" />
                Copiloto IA desta Sessão / Módulo
              </h4>
              <p className="text-xs text-[var(--muted)]">
                Este prompt aparece no card &ldquo;Copiloto IA&rdquo; do player e fica disponível via MCP local (ferramenta <code>obter_copiloto</code>).
              </p>
            </div>
            {copilot.trim() && (
              <button
                type="button"
                onClick={() => setPreviewCopilot(true)}
                className="inline-flex items-center gap-1 rounded-lg border border-[var(--line)] bg-[var(--surface)] px-3 py-1.5 text-xs font-semibold text-[var(--ink)] hover:border-[var(--accent)]"
              >
                <ExternalLink className="h-3.5 w-3.5" />
                Pré-visualizar como aluno
              </button>
            )}
          </div>

          <label className="block space-y-1">
            <span className="text-xs font-semibold text-[var(--muted)]">
              Subtítulo / Entregável (exibido no cabeçalho do modal Copiloto IA)
            </span>
            <input
              type="text"
              value={copilotSubtitle}
              onChange={(e) => setCopilotSubtitle(e.target.value)}
              placeholder="Ex: Um servidor MCP conectado ao seu projeto com login e 7 ferramentas..."
              className="w-full rounded-xl border border-[var(--line)] bg-[var(--surface)] px-3 py-2 text-sm text-[var(--ink)]"
            />
          </label>

          <label className="block space-y-1">
            <span className="text-xs font-semibold text-[var(--muted)]">
              Comando / Prompt completo em Markdown para a IA
            </span>
            <textarea
              rows={7}
              value={copilot}
              onChange={(e) => setCopilot(e.target.value)}
              placeholder="Cole aqui o prompt estruturado (YAML, contexto, índice das aulas, fases e checklist)..."
              className="w-full rounded-xl border border-[var(--line)] bg-[var(--surface)] p-3 font-mono text-xs text-[var(--ink)]"
            />
          </label>

          <div className="space-y-2">
            <DropzoneField
              label="Vídeo explicando como usar este Copiloto (opcional)"
              hint="Aparece recolhível dentro do modal Copiloto IA do aluno"
              accept="video/*,.mp4,.webm,.mov"
              files={copilotVideoFiles}
              onFilesChange={(f) => {
                setCopilotVideoFiles(f);
                if (f.length) setRemoveCopilotVideo(false);
              }}
            />
            {module.has_copilot_video && (
              <label className="flex items-center gap-2 text-xs text-[var(--muted)]">
                <input
                  type="checkbox"
                  checked={removeCopilotVideo}
                  onChange={(e) => setRemoveCopilotVideo(e.target.checked)}
                />
                Remover vídeo do Copiloto
              </label>
            )}
          </div>

          <div className="flex justify-end gap-2">
            <button
              type="submit"
              className="inline-flex items-center gap-1 rounded-xl bg-[var(--accent)] px-4 py-2 text-xs font-semibold text-white"
            >
              <CheckCircle2 className="h-3.5 w-3.5" />
              Salvar Copiloto IA
            </button>
          </div>
        </form>
      )}

      {editMode === 'geral' && (
        <form
          onSubmit={saveEdit}
          className="space-y-4 border-b border-[var(--line)] bg-[var(--surface-muted)]/40 p-4"
        >
          <div className="grid gap-3 sm:grid-cols-2">
            <label className="block space-y-1">
              <span className="text-xs font-semibold text-[var(--muted)]">
                Nome da Sessão / Módulo
              </span>
              <input
                type="text"
                required
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                className="w-full rounded-xl border border-[var(--line)] bg-[var(--surface)] px-3 py-1.5 text-sm text-[var(--ink)]"
              />
            </label>
            <label className="block space-y-1">
              <span className="text-xs font-semibold text-[var(--muted)]">
                Descrição da Sessão (exibida no card da aba Sessões)
              </span>
              <input
                type="text"
                value={description}
                onChange={(e) => setDescription(e.target.value)}
                placeholder="Resumo do que o aluno aprende nesta sessão..."
                className="w-full rounded-xl border border-[var(--line)] bg-[var(--surface)] px-3 py-1.5 text-sm text-[var(--ink)]"
              />
            </label>
          </div>

          <div className="space-y-2">
            <div className="flex items-center justify-between">
              <span className="text-xs font-semibold text-[var(--muted)]">
                Capa da Sessão / Módulo
              </span>
              <button
                type="button"
                onClick={() => setModCoverGenOpen(true)}
                className="inline-flex items-center gap-1 rounded-lg bg-[var(--accent-soft)] px-2 py-0.5 text-[11px] font-semibold text-[var(--accent)] hover:bg-[var(--accent)] hover:text-white"
              >
                <Sparkles className="h-3 w-3" /> Gerar com IA
              </button>
            </div>
            <DropzoneField
              label="Capa da Sessão / Módulo (16:9, opcional)"
              hint="Exibida na grade da aba Sessões quando o curso tem 2+ sessões"
              accept="image/jpeg,image/png,image/webp"
              files={coverFiles}
              onFilesChange={(f) => {
                setCoverFiles(f);
                if (f.length) setRemoveCover(false);
              }}
            />
            {module.has_cover && (
              <label className="flex items-center gap-2 text-xs text-[var(--muted)]">
                <input
                  type="checkbox"
                  checked={removeCover}
                  onChange={(e) => setRemoveCover(e.target.checked)}
                />
                Remover capa atual
              </label>
            )}
          </div>

          <div className="flex justify-end gap-2">
            <button
              type="submit"
              className="inline-flex items-center gap-1 rounded-xl bg-[var(--accent)] px-4 py-2 text-xs font-semibold text-white"
            >
              <CheckCircle2 className="h-3.5 w-3.5" />
              Salvar alterações
            </button>
          </div>
        </form>
      )}

      <CopilotModal
        open={previewCopilot}
        title={title || module.title}
        subtitle={copilotSubtitle}
        prompt={copilot}
        courseId={module.course}
        moduleId={module.id}
        videoUrl={module.copilot_video_url}
        onClose={() => setPreviewCopilot(false)}
      />

      <CoverGeneratorModal
        open={modCoverGenOpen}
        title={title || module.title}
        description={description}
        kind="module"
        targetId={module.id}
        orientation="landscape"
        onClose={() => setModCoverGenOpen(false)}
        onApplyFile={(file) => {
          setCoverFiles([file]);
          setRemoveCover(false);
        }}
      />

      {/* Inner Module Builder Bar */}
      {!collapsed && (
        <div className="border-b border-[var(--line)] bg-[var(--bg)]/50 px-4 py-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="inline-flex items-center gap-1.5 text-[11px] font-bold tracking-wide text-[var(--muted)] uppercase">
              <Layers className="h-3.5 w-3.5 text-[var(--accent)]" />
              Módulos Internos / Subpastas ({moduleTopics.length})
            </span>
            <button
              type="button"
              onClick={() => setBatchTopicMode((v) => !v)}
              className={`rounded-lg border px-2.5 py-1 text-[11px] font-semibold transition ${
                batchTopicMode
                  ? 'border-[var(--accent)] bg-[var(--accent)] text-white'
                  : 'border-[var(--line)] bg-[var(--surface)] text-[var(--ink)] hover:border-[var(--accent)]'
              }`}
            >
              {batchTopicMode ? 'Modo 1 pasta por vez' : '+ Criar várias pastas de uma vez'}
            </button>
          </div>

          {!batchTopicMode ? (
            <form
              onSubmit={async (e) => {
                e.preventDefault();
                const clean = newTopicTitle.trim();
                if (!clean) return;
                await onAddInnerTopics(module.id, [clean]);
                setNewTopicTitle('');
              }}
              className="mt-2 flex flex-wrap items-center gap-2"
            >
              <input
                type="text"
                value={newTopicTitle}
                onChange={(e) => setNewTopicTitle(e.target.value)}
                placeholder="Nome do módulo interno (ex: Comece por aqui, ou Fase 1 / Subpasta)..."
                className="min-w-[220px] flex-1 rounded-lg border border-[var(--line)] bg-[var(--surface)] px-3 py-1.5 text-xs text-[var(--ink)] outline-none focus:border-[var(--accent)]"
              />
              <button
                type="submit"
                className="inline-flex items-center gap-1 rounded-lg border border-[var(--accent)]/40 bg-[var(--accent-soft)] px-3 py-1.5 text-xs font-semibold text-[var(--accent)] hover:bg-[var(--accent)] hover:text-white"
              >
                <FolderPlus className="h-3.5 w-3.5" />
                Criar Pasta Interna
              </button>
            </form>
          ) : (
            <form
              onSubmit={async (e) => {
                e.preventDefault();
                const list = batchTopicsText
                  .split(/\r?\n/)
                  .map((s) => s.trim())
                  .filter(Boolean);
                if (!list.length) return;
                await onAddInnerTopics(module.id, list);
                setBatchTopicsText('');
                setBatchTopicMode(false);
              }}
              className="mt-2 space-y-2"
            >
              <textarea
                rows={4}
                value={batchTopicsText}
                onChange={(e) => setBatchTopicsText(e.target.value)}
                placeholder={'Um módulo interno por linha (sem limite de pastas). Use "/" para subpasta:\nComece por aqui\nFundamentos\nEstratégia / Tráfego Pago\nProjeto Prático'}
                className="w-full rounded-xl border border-[var(--line)] bg-[var(--surface)] p-2.5 text-xs text-[var(--ink)] outline-none focus:border-[var(--accent)]"
              />
              <div className="flex items-center justify-between gap-2">
                <span className="text-[11px] text-[var(--muted)]">
                  Cada linha cria uma pasta numerada automaticamente no Windows Explorer.
                </span>
                <button
                  type="submit"
                  className="inline-flex items-center gap-1 rounded-lg bg-[var(--accent)] px-3 py-1.5 text-xs font-semibold text-white hover:bg-[var(--accent-hover)]"
                >
                  <FolderPlus className="h-3.5 w-3.5" />
                  Criar Pastas em Lote
                </button>
              </div>
            </form>
          )}

          {selectedLessonIds.length > 0 && (
            <div className="mt-2.5 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[var(--accent)]/40 bg-[var(--accent-soft)] px-3 py-2 text-xs">
              <span className="font-semibold text-[var(--ink)]">
                {selectedLessonIds.length} {selectedLessonIds.length === 1 ? 'aula selecionada' : 'aulas selecionadas'}
              </span>
              <div className="flex flex-wrap items-center gap-1.5">
                <select
                  value={bulkMoveDest}
                  onChange={(e) => setBulkMoveDest(e.target.value)}
                  className="rounded-lg border border-[var(--line)] bg-[var(--surface)] px-2 py-1 text-xs text-[var(--ink)]"
                >
                  <option value="">Escolher destino...</option>
                  <option value={`${module.id}::`}>Raiz de {module.title}</option>
                  {moduleTopics.map((t, idx) => (
                    <option key={t} value={`${module.id}::${t}`}>
                      {String(idx + 1).padStart(2, '0')} - {t}
                    </option>
                  ))}
                  {allModules
                    .filter((m) => m.id !== module.id)
                    .map((m) => (
                      <React.Fragment key={m.id}>
                        <option value={`${m.id}::`}>→ {m.title} (raiz)</option>
                        {(m.topics || []).map((t) => (
                          <option key={`${m.id}::${t}`} value={`${m.id}::${t}`}>
                            → {m.title} / {t}
                          </option>
                        ))}
                      </React.Fragment>
                    ))}
                </select>
                <button
                  type="button"
                  disabled={!bulkMoveDest}
                  onClick={() => void applyBulkMove()}
                  className="rounded-lg bg-[var(--accent)] px-2.5 py-1 text-xs font-semibold text-white disabled:opacity-40"
                >
                  Mover selecionadas
                </button>
                <button
                  type="button"
                  onClick={() => setSelectedLessonIds([])}
                  className="rounded-lg border border-[var(--line)] bg-[var(--surface)] px-2 py-1 text-xs text-[var(--muted)]"
                >
                  Limpar
                </button>
              </div>
            </div>
          )}
        </div>
      )}

      {!collapsed && (
      <div className="space-y-3 p-3">
        {moduleTopics.length > 0 ? (
          <>
            {moduleTopics.map((topicName, tIdx) => {
              const topicLessons = lessons.filter((l) => (l.topic || '').trim() === topicName);
              const isRenaming = renamingTopic === topicName;
              const topicCollapsed = Boolean(collapsedTopics[topicName]);
              const isSub = topicName.includes('/');
              return (
                <div
                  key={topicName}
                  className={`rounded-xl border border-[var(--line)] bg-[var(--surface-muted)]/30 p-2.5 ${
                    isSub ? 'ml-4 border-l-2 border-l-[var(--accent)]/50' : ''
                  }`}
                >
                  <div className="mb-2 flex flex-wrap items-center justify-between gap-2 px-1">
                    {isRenaming ? (
                      <form
                        onSubmit={async (e) => {
                          e.preventDefault();
                          const next = renameTopicValue.trim();
                          if (next && next !== topicName) {
                            await onRenameInnerTopic(module.id, topicName, next);
                          }
                          setRenamingTopic(null);
                        }}
                        className="flex flex-1 items-center gap-1.5"
                      >
                        <input
                          type="text"
                          autoFocus
                          value={renameTopicValue}
                          onChange={(e) => setRenameTopicValue(e.target.value)}
                          className="min-w-[160px] flex-1 rounded-lg border border-[var(--accent)] bg-[var(--surface)] px-2.5 py-1 text-xs font-bold text-[var(--ink)] outline-none"
                        />
                        <button
                          type="submit"
                          className="rounded-lg bg-[var(--accent)] p-1 text-white"
                          title="Salvar nome"
                        >
                          <Check className="h-3.5 w-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() => setRenamingTopic(null)}
                          className="rounded-lg border border-[var(--line)] p-1 text-[var(--muted)]"
                          title="Cancelar"
                        >
                          <X className="h-3.5 w-3.5" />
                        </button>
                      </form>
                    ) : (
                      <div className="flex flex-wrap items-center gap-2">
                        <button
                          type="button"
                          onClick={() =>
                            setCollapsedTopics((prev) => ({ ...prev, [topicName]: !prev[topicName] }))
                          }
                          className="rounded p-0.5 text-[var(--muted)] hover:bg-[var(--surface)] hover:text-[var(--ink)]"
                          title={topicCollapsed ? 'Expandir pasta' : 'Recolher pasta'}
                        >
                          {topicCollapsed ? (
                            <ChevronRight className="h-3.5 w-3.5" />
                          ) : (
                            <ChevronDown className="h-3.5 w-3.5" />
                          )}
                        </button>
                        <Folder className="h-3.5 w-3.5 shrink-0 text-amber-500" />
                        <span className="rounded bg-[var(--bg)] px-1.5 py-0.5 font-mono text-[10px] font-bold text-[var(--muted)]">
                          {String(tIdx + 1).padStart(2, '0')}
                        </span>
                        <span className="text-xs font-bold tracking-wide text-[var(--ink)]">
                          {topicName}
                        </span>
                        <span className="rounded-full bg-[var(--surface)] px-2 py-0.5 text-[10px] font-semibold text-[var(--muted)]">
                          {topicLessons.length} {topicLessons.length === 1 ? 'aula' : 'aulas'}
                        </span>
                      </div>
                    )}

                    <div className="flex flex-wrap items-center gap-1">
                      <button
                        type="button"
                        onClick={() => {
                          setBatchTopicMode(false);
                          setNewTopicTitle(`${topicName} / `);
                        }}
                        className="rounded-lg border border-[var(--line)] bg-[var(--surface)] px-2 py-0.5 text-[10px] font-semibold text-[var(--muted)] hover:border-[var(--accent)] hover:text-[var(--accent)]"
                        title="Criar subpasta dentro deste módulo interno"
                      >
                        + Subpasta
                      </button>
                      <button
                        type="button"
                        disabled={tIdx === 0}
                        onClick={() => {
                          const next = [...moduleTopics];
                          [next[tIdx - 1], next[tIdx]] = [next[tIdx], next[tIdx - 1]];
                          void onReorderInnerTopics(module.id, next);
                        }}
                        className="rounded p-1 text-[var(--muted)] hover:bg-[var(--surface)] hover:text-[var(--ink)] disabled:opacity-30"
                        title="Mover pasta para cima"
                      >
                        <ArrowUp className="h-3.5 w-3.5" />
                      </button>
                      <button
                        type="button"
                        disabled={tIdx === moduleTopics.length - 1}
                        onClick={() => {
                          const next = [...moduleTopics];
                          [next[tIdx], next[tIdx + 1]] = [next[tIdx + 1], next[tIdx]];
                          void onReorderInnerTopics(module.id, next);
                        }}
                        className="rounded p-1 text-[var(--muted)] hover:bg-[var(--surface)] hover:text-[var(--ink)] disabled:opacity-30"
                        title="Mover pasta para baixo"
                      >
                        <ArrowDown className="h-3.5 w-3.5" />
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setRenamingTopic(topicName);
                          setRenameTopicValue(topicName);
                        }}
                        className="rounded p-1 text-[var(--muted)] hover:bg-[var(--surface)] hover:text-[var(--ink)]"
                        title="Renomear módulo interno (renomeia a pasta no Windows)"
                      >
                        <Pencil className="h-3.5 w-3.5" />
                      </button>
                      <button
                        type="button"
                        onClick={() => void onDeleteInnerTopic(module.id, topicName)}
                        className="rounded p-1 text-[var(--muted)] hover:bg-[var(--surface)] hover:text-[var(--danger)]"
                        title="Remover módulo interno (aulas voltam para a raiz do módulo)"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                      <button
                        type="button"
                        onClick={() => onImportFolder(module.id, topicName)}
                        className="ml-1 inline-flex items-center gap-1 rounded-lg border border-[var(--line)] bg-[var(--surface)] px-2 py-1 text-[11px] font-semibold text-[var(--ink)] hover:border-[var(--accent)] hover:text-[var(--accent)]"
                        title="Importar pasta do PC direto para este módulo interno"
                      >
                        <FolderUp className="h-3 w-3 text-[var(--accent)]" /> Pasta
                      </button>
                      <button
                        type="button"
                        onClick={() => onAddLesson(module.id, topicName)}
                        className="inline-flex items-center gap-1 rounded-lg border border-[var(--line)] bg-[var(--surface)] px-2 py-1 text-[11px] font-semibold text-[var(--accent)] hover:border-[var(--accent)]"
                      >
                        <Plus className="h-3 w-3" /> Aula aqui
                      </button>
                    </div>
                  </div>

                  {!topicCollapsed &&
                    (topicLessons.length === 0 ? (
                      <p className="rounded-lg border border-dashed border-[var(--line)] bg-[var(--bg)]/50 px-3 py-2 text-center text-[11px] text-[var(--muted)]">
                        Pasta vazia no Explorer — clique em &ldquo;+ Aula aqui&rdquo; ou mova aulas usando o seletor / checkboxes.
                      </p>
                    ) : (
                      <DndContext
                        sensors={sensors}
                        collisionDetection={closestCenter}
                        onDragEnd={(e) => {
                          const { active, over } = e;
                          if (!over || active.id === over.id) return;
                          const oldIdx = topicLessons.findIndex((l) => `lesson-${l.id}` === active.id);
                          const newIdx = topicLessons.findIndex((l) => `lesson-${l.id}` === over.id);
                          if (oldIdx === -1 || newIdx === -1) return;
                          const reorderedSub = arrayMove(topicLessons, oldIdx, newIdx);
                          const subIter = reorderedSub[Symbol.iterator]();
                          const fullOrdered = lessons.map((l) =>
                            (l.topic || '').trim() === topicName ? subIter.next().value! : l,
                          );
                          void onReorderLessons(
                            module.id,
                            fullOrdered.map((l) => l.id),
                          );
                        }}
                      >
                        <SortableContext
                          items={topicLessons.map((l) => `lesson-${l.id}`)}
                          strategy={verticalListSortingStrategy}
                        >
                          <div className="space-y-1.5">
                            {topicLessons.map((lesson) => (
                              <SortableLessonRow
                                key={lesson.id}
                                lesson={lesson}
                                moduleTopics={moduleTopics}
                                allModules={allModules}
                                selectable
                                selected={selectedLessonIds.includes(lesson.id)}
                                onToggleSelect={toggleLessonSelect}
                                onEdit={onEditLesson}
                                onDelete={onDeleteLesson}
                                onWhisper={onWhisperLesson}
                                onChangeTopic={(lid, t, mId) => void onChangeLessonTopic(lid, t, mId)}
                              />
                            ))}
                          </div>
                        </SortableContext>
                      </DndContext>
                    ))}
                </div>
              );
            })}

            {lessons.some((l) => !(l.topic || '').trim()) && (
              <div className="rounded-xl border border-dashed border-[var(--line)] p-2.5">
                <div className="mb-2 flex items-center justify-between px-1">
                  <span className="text-[11px] font-bold tracking-wide text-[var(--muted)] uppercase">
                    Aulas na raiz do módulo (use os checkboxes ou o seletor para mover para uma pasta interna)
                  </span>
                </div>
                <div className="space-y-1.5">
                  {lessons
                    .filter((l) => !(l.topic || '').trim())
                    .map((lesson) => (
                      <SortableLessonRow
                        key={lesson.id}
                        lesson={lesson}
                        moduleTopics={moduleTopics}
                        allModules={allModules}
                        selectable
                        selected={selectedLessonIds.includes(lesson.id)}
                        onToggleSelect={toggleLessonSelect}
                        onEdit={onEditLesson}
                        onDelete={onDeleteLesson}
                        onWhisper={onWhisperLesson}
                        onChangeTopic={(lid, t, mId) => void onChangeLessonTopic(lid, t, mId)}
                      />
                    ))}
                </div>
              </div>
            )}
          </>
        ) : lessons.length === 0 ? (
          <p className="py-4 text-center text-xs text-[var(--muted)]">
            Módulo vazio. Crie uma ou várias pastas internas acima (ex: Comece por aqui) ou clique em &ldquo;+ Nova aula&rdquo;.
          </p>
        ) : (
          <DndContext
            sensors={sensors}
            collisionDetection={closestCenter}
            onDragEnd={(e) => void handleLessonDragEnd(e)}
          >
            <SortableContext
              items={lessons.map((l) => `lesson-${l.id}`)}
              strategy={verticalListSortingStrategy}
            >
              <div className="space-y-1.5">
                {lessons.map((lesson) => (
                  <SortableLessonRow
                    key={lesson.id}
                    lesson={lesson}
                    moduleTopics={moduleTopics}
                    allModules={allModules}
                    selectable
                    selected={selectedLessonIds.includes(lesson.id)}
                    onToggleSelect={toggleLessonSelect}
                    onEdit={onEditLesson}
                    onDelete={onDeleteLesson}
                    onWhisper={onWhisperLesson}
                    onChangeTopic={(lid, t, mId) => void onChangeLessonTopic(lid, t, mId)}
                  />
                ))}
              </div>
            </SortableContext>
          </DndContext>
        )}
      </div>
      )}
    </div>
  );
}

interface CourseWorkspaceProps {
  courseId: number;
  onEditCourse: () => void;
  onOpenFolderImport: (opts?: { moduleId?: number; topic?: string; createNewSession?: boolean }) => void;
  onDeleteCourse: () => void;
  onCatalogChanged: () => void;
}

export function CourseWorkspace({
  courseId,
  onEditCourse,
  onOpenFolderImport,
  onDeleteCourse,
  onCatalogChanged,
}: CourseWorkspaceProps) {
  const { notify } = useAuth();
  const [detail, setDetail] = useState<CourseDetailResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [showUploadQueue, setShowUploadQueue] = useState(false);
  const [newModuleTitle, setNewModuleTitle] = useState('');
  const [lessonModalOpen, setLessonModalOpen] = useState(false);
  const [editingLesson, setEditingLesson] = useState<LessonDetail | null>(null);
  const [defaultModuleId, setDefaultModuleId] = useState<number | null>(null);
  const [defaultTopic, setDefaultTopic] = useState<string>('');
  const [confirmTarget, setConfirmTarget] = useState<{
    kind: 'module' | 'lesson';
    id: number;
    title: string;
  } | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [batchCoversOpen, setBatchCoversOpen] = useState(false);

  const sensors = useSensors(useSensor(PointerSensor, { activationConstraint: { distance: 6 } }));

  const loadCourse = useCallback(async () => {
    try {
      const data = await apiFetch<CourseDetailResponse>(`/api/admin/courses/${courseId}`);
      setDetail(data);
    } catch (err) {
      notify(err instanceof ApiError ? err.message : 'Erro ao carregar curso.', 'error');
    } finally {
      setLoading(false);
    }
  }, [courseId, notify]);

  useEffect(() => {
    setLoading(true);
    void loadCourse();
  }, [loadCourse]);

  useEffect(() => {
    const onRefresh = (e: Event) => {
      const custom = e as CustomEvent<{ courseId?: number }>;
      if (!custom.detail?.courseId || custom.detail.courseId === courseId) {
        void loadCourse();
      }
    };
    window.addEventListener('atelie:course-changed', onRefresh);
    return () => window.removeEventListener('atelie:course-changed', onRefresh);
  }, [courseId, loadCourse]);

  // Poll live job statuses while any Whisper/OCR job is active
  useEffect(() => {
    if (!detail) return;
    const hasActive = detail.media_jobs.some(
      (j) => j.status === 'na fila' || j.status === 'executando',
    );
    if (!hasActive) return;
    const timer = window.setInterval(() => {
      void loadCourse();
    }, 3500);
    return () => window.clearInterval(timer);
  }, [detail, loadCourse]);

  const handleCreateModule = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newModuleTitle.trim()) return;
    try {
      await apiFetch('/api/admin/modules', {
        method: 'POST',
        body: JSON.stringify({ course_id: courseId, title: newModuleTitle.trim() }),
      });
      setNewModuleTitle('');
      notify('Módulo criado!', 'success');
      await loadCourse();
      onCatalogChanged();
    } catch (err) {
      notify(err instanceof ApiError ? err.message : 'Erro ao criar módulo.', 'error');
    }
  };

  const handleUpdateModule = async (moduleId: number, formData: FormData) => {
    try {
      await uploadWithProgress(`/api/admin/modules/${moduleId}`, 'PATCH', formData);
      notify('Módulo atualizado!', 'success');
      await loadCourse();
    } catch (err) {
      notify(err instanceof ApiError ? err.message : 'Erro ao atualizar módulo.', 'error');
    }
  };

  const handleModuleDragEnd = async (event: DragEndEvent) => {
    if (!detail) return;
    const { active, over } = event;
    if (!over || active.id === over.id) return;
    const oldIdx = detail.modules.findIndex((m) => `module-${m.id}` === active.id);
    const newIdx = detail.modules.findIndex((m) => `module-${m.id}` === over.id);
    if (oldIdx === -1 || newIdx === -1) return;
    const reordered = arrayMove(detail.modules, oldIdx, newIdx);
    setDetail({ ...detail, modules: reordered });
    try {
      await apiFetch('/api/admin/modules/reorder', {
        method: 'POST',
        body: JSON.stringify({ ordered_ids: reordered.map((m) => m.id) }),
      });
      await loadCourse();
    } catch (err) {
      notify(err instanceof ApiError ? err.message : 'Erro ao reordenar sessões.', 'error');
      await loadCourse();
    }
  };

  const handleReorderLessons = async (moduleId: number, orderedIds: number[]) => {
    if (!detail) return;
    const orderMap = new Map(orderedIds.map((id, idx) => [id, idx + 1]));
    const updatedLessons = detail.lessons
      .map((l) => (orderMap.has(l.id) ? { ...l, position: orderMap.get(l.id)! } : l))
      .sort((a, b) => a.position - b.position);
    setDetail({ ...detail, lessons: updatedLessons });
    try {
      await apiFetch('/api/admin/lessons/reorder', {
        method: 'POST',
        body: JSON.stringify({ module_id: moduleId, ordered_ids: orderedIds }),
      });
      await loadCourse();
    } catch (err) {
      notify(err instanceof ApiError ? err.message : 'Erro ao reordenar aulas.', 'error');
      await loadCourse();
    }
  };

  const handleConfirmDelete = async () => {
    if (!confirmTarget) return;
    setDeleting(true);
    try {
      const url =
        confirmTarget.kind === 'module'
          ? `/api/admin/modules/${confirmTarget.id}`
          : `/api/admin/lessons/${confirmTarget.id}`;
      await apiFetch(url, { method: 'DELETE' });
      notify(
        confirmTarget.kind === 'module' ? 'Módulo excluído.' : 'Aula excluída.',
        'success',
      );
      setConfirmTarget(null);
      await loadCourse();
      onCatalogChanged();
    } catch (err) {
      notify(err instanceof ApiError ? err.message : 'Erro ao excluir.', 'error');
    } finally {
      setDeleting(false);
    }
  };

  const handleWhisper = async (lesson: LessonDetail) => {
    try {
      await apiFetch(`/api/admin/lessons/${lesson.id}/process`, {
        method: 'POST',
        body: JSON.stringify({ kind: 'transcript' }),
      });
      notify(`Transcrição Whisper iniciada para "${lesson.title}".`, 'success');
      await loadCourse();
    } catch (err) {
      notify(err instanceof ApiError ? err.message : 'Erro ao iniciar transcrição.', 'error');
    }
  };

  const handleQuickCreateIndexedModule = async () => {
    if (!detail) return;
    const nextTitle = `Módulo ${detail.modules.length + 1}`;
    try {
      await apiFetch('/api/admin/modules', {
        method: 'POST',
        body: JSON.stringify({ course_id: courseId, title: nextTitle }),
      });
      notify(`"${nextTitle}" criado no curso e no Explorer!`, 'success');
      await loadCourse();
      onCatalogChanged();
    } catch (err) {
      notify(err instanceof ApiError ? err.message : 'Erro ao criar módulo.', 'error');
    }
  };

  const handleAddInnerTopics = async (moduleId: number, titles: string[]) => {
    const clean = titles.map((t) => t.trim()).filter(Boolean);
    if (!clean.length) return;
    try {
      await apiFetch(`/api/admin/modules/${moduleId}/topics`, {
        method: 'POST',
        body: JSON.stringify({ action: 'add', titles: clean }),
      });
      notify(
        clean.length === 1
          ? `Módulo interno "${clean[0]}" criado no Explorer!`
          : `${clean.length} módulos internos criados no Explorer!`,
        'success',
      );
      await loadCourse();
    } catch (err) {
      notify(err instanceof ApiError ? err.message : 'Erro ao criar módulo interno.', 'error');
    }
  };

  const handleRenameInnerTopic = async (moduleId: number, oldTopic: string, newTopic: string) => {
    try {
      await apiFetch(`/api/admin/modules/${moduleId}/rename-topic`, {
        method: 'POST',
        body: JSON.stringify({ old_topic: oldTopic, new_topic: newTopic }),
      });
      notify('Módulo interno renomeado!', 'success');
      await loadCourse();
    } catch (err) {
      notify(err instanceof ApiError ? err.message : 'Erro ao renomear seção.', 'error');
    }
  };

  const handleDeleteInnerTopic = async (moduleId: number, topicTitle: string) => {
    try {
      await apiFetch(`/api/admin/modules/${moduleId}/topics`, {
        method: 'POST',
        body: JSON.stringify({ action: 'delete', title: topicTitle }),
      });
      notify(`Seção "${topicTitle}" removida (aulas mantidas no módulo).`, 'info');
      await loadCourse();
    } catch (err) {
      notify(err instanceof ApiError ? err.message : 'Erro ao remover seção.', 'error');
    }
  };

  const handleReorderInnerTopics = async (moduleId: number, topics: string[]) => {
    try {
      await apiFetch(`/api/admin/modules/${moduleId}/topics`, {
        method: 'POST',
        body: JSON.stringify({ action: 'reorder', topics }),
      });
      await loadCourse();
    } catch (err) {
      notify(err instanceof ApiError ? err.message : 'Erro ao reordenar seções.', 'error');
      await loadCourse();
    }
  };

  const handleChangeLessonTopic = async (
    lessonId: number,
    nextTopic: string,
    targetModuleId?: number,
  ) => {
    try {
      await apiFetch(`/api/admin/lessons/${lessonId}/topic`, {
        method: 'PATCH',
        body: JSON.stringify({
          topic: nextTopic,
          ...(targetModuleId ? { module_id: targetModuleId } : {}),
        }),
      });
      notify('Aula movida e sincronizada no Explorer!', 'success');
      await loadCourse();
    } catch (err) {
      notify(err instanceof ApiError ? err.message : 'Erro ao mover aula.', 'error');
    }
  };

  if (loading || !detail) {
    return (
      <div className="flex items-center justify-center rounded-2xl border border-[var(--line)] bg-[var(--surface)] py-20 text-sm text-[var(--muted)]">
        <Loader2 className="mr-2 h-5 w-5 animate-spin text-[var(--accent)]" />
        Carregando estúdio do curso...
      </div>
    );
  }

  const totalDuration = detail.lessons.reduce((sum, l) => sum + (l.duration || 0), 0);

  return (
    <div className="space-y-5">
      {/* Sticky Course Header */}
      <div className="rounded-2xl border border-[var(--line)] bg-[var(--surface)] p-5 shadow-xs">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="flex items-start gap-4">
            {detail.course.cover_url ? (
              <img
                src={detail.course.cover_url}
                alt={detail.course.cover_alt}
                className="h-20 w-14 shrink-0 rounded-xl border border-[var(--line)] object-cover"
              />
            ) : (
              <div className="flex h-20 w-14 shrink-0 items-center justify-center rounded-xl bg-[var(--accent-soft)] text-xl font-bold text-[var(--accent)]">
                ✎
              </div>
            )}
            <div>
              <h2 className="text-xl font-bold text-[var(--ink)]">{detail.course.title}</h2>
              {detail.course.description && (
                <p className="mt-1 max-w-2xl text-sm text-[var(--muted)]">
                  {detail.course.description}
                </p>
              )}
              <div className="mt-2 flex flex-wrap gap-2 text-xs text-[var(--muted)]">
                <span>{detail.modules.length} módulos externos</span>
                <span>•</span>
                <span>{detail.lessons.length} aulas</span>
                {totalDuration > 0 && (
                  <>
                    <span>•</span>
                    <span>{formatDuration(totalDuration)}</span>
                  </>
                )}
              </div>
              {detail.course.source_folder && (
                <div className="mt-2 inline-flex max-w-full items-center gap-1.5 rounded-lg border border-[var(--line)] bg-[var(--bg)] px-2.5 py-1 font-mono text-[11px] text-[var(--muted)]">
                  <Folder className="h-3.5 w-3.5 shrink-0 text-amber-500" />
                  <span className="truncate" title={detail.course.source_folder}>
                    Explorer: {detail.course.source_folder}
                  </span>
                </div>
              )}
            </div>
          </div>

          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              onClick={() => setShowUploadQueue((v) => !v)}
              className={`inline-flex items-center gap-1.5 rounded-xl px-3.5 py-2 text-xs font-semibold transition ${
                showUploadQueue
                  ? 'bg-[var(--ink)] text-[var(--surface)]'
                  : 'bg-[var(--accent)] text-white hover:bg-[var(--accent-hover)]'
              }`}
            >
              <UploadCloud className="h-4 w-4" />
              {showUploadQueue ? 'Ocultar Upload em Lote' : 'Enviar Vídeos em Lote'}
            </button>

            <button
              type="button"
              onClick={() => {
                setEditingLesson(null);
                setDefaultModuleId(detail.modules[0]?.id || null);
                setDefaultTopic('');
                setLessonModalOpen(true);
              }}
              className="inline-flex items-center gap-1.5 rounded-xl border border-[var(--line)] bg-[var(--surface)] px-3.5 py-2 text-xs font-semibold text-[var(--ink)] hover:border-[var(--accent)]"
            >
              <Plus className="h-4 w-4 text-[var(--accent)]" />
              Nova Aula
            </button>

            <button
              type="button"
              onClick={() => onOpenFolderImport()}
              className="inline-flex items-center gap-1.5 rounded-xl border border-[var(--line)] bg-[var(--surface)] px-3 py-2 text-xs font-medium text-[var(--ink)] hover:border-[var(--accent)]"
            >
              <FolderUp className="h-4 w-4" />
              Importar Pasta
            </button>

            <button
              type="button"
              onClick={() => setBatchCoversOpen(true)}
              className="inline-flex items-center gap-1.5 rounded-xl border border-[var(--accent)]/40 bg-[var(--accent-soft)] px-3 py-2 text-xs font-semibold text-[var(--accent)] hover:bg-[var(--accent)] hover:text-white"
            >
              <Sparkles className="h-4 w-4" />
              Capas com IA
            </button>

            <button
              type="button"
              onClick={onEditCourse}
              className="inline-flex items-center gap-1.5 rounded-xl border border-[var(--line)] bg-[var(--surface)] px-3 py-2 text-xs font-medium text-[var(--ink)] hover:border-[var(--accent)]"
            >
              <Edit3 className="h-4 w-4" />
              Configurar Curso
            </button>

            <Link
              to={`/curso/${courseId}`}
              className="inline-flex items-center gap-1.5 rounded-xl border border-[var(--line)] bg-[var(--surface)] px-3 py-2 text-xs font-medium text-[var(--ink)] hover:border-[var(--accent)]"
            >
              <ExternalLink className="h-4 w-4" />
              Ver como Aluno
            </Link>

            <button
              type="button"
              onClick={onDeleteCourse}
              className="rounded-xl border border-red-500/30 px-2.5 py-2 text-xs font-medium text-[var(--danger)] hover:bg-red-500/10"
              title="Excluir curso"
            >
              <Trash2 className="h-4 w-4" />
            </button>
          </div>
        </div>
      </div>

      {/* Batch Upload Queue */}
      {showUploadQueue && (
        <BatchVideoQueue
          courseId={courseId}
          modules={detail.modules}
          onUploaded={() => {
            void loadCourse();
            onCatalogChanged();
          }}
          onEditLesson={(lessonId) => {
            const target = detail.lessons.find((l) => l.id === lessonId) || null;
            if (target) {
              setEditingLesson(target);
              setLessonModalOpen(true);
            }
          }}
        />
      )}

      {/* 2-Layer Module Explanation + New Outer Module / Session Form */}
      <div className="flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-[var(--accent)]/25 bg-[var(--accent-soft)]/50 px-4 py-2.5 text-xs text-[var(--ink)]">
        <div className="flex items-center gap-2">
          <Layers className="h-4 w-4 shrink-0 text-[var(--accent)]" />
          <span>
            <strong>Estrutura dupla:</strong>{' '}
            {detail.modules.length > 1 || detail.course.display_mode === 'modules' ? (
              <>
                Este curso tem <strong>{detail.modules.length} Sessões</strong> — abrir o curso mostra a <strong>aba de Sessões</strong> e cada card abre direto no player com seus <strong>Módulos Internos</strong>.
              </>
            ) : (
              <>
                Curso com <strong>1 Sessão</strong> — o aluno abre <strong>direto nas aulas</strong> com seus <strong>Módulos Internos</strong> (ex: Introdução, Entendendo o MCP) disponíveis na barra lateral. Adicione 2+ sessões abaixo para ativar a aba de Sessões.
              </>
            )}
          </span>
        </div>
      </div>

      <form
        onSubmit={handleCreateModule}
        className="flex flex-wrap items-center gap-2.5 rounded-2xl border border-[var(--line)] bg-[var(--surface)] px-4 py-3"
      >
        <input
          type="text"
          value={newModuleTitle}
          onChange={(e) => setNewModuleTitle(e.target.value)}
          placeholder={`Novo Módulo Externo (ex: Módulo ${detail.modules.length + 1})...`}
          className="min-w-[220px] flex-1 rounded-xl border border-[var(--line)] bg-[var(--bg)] px-3.5 py-2 text-sm text-[var(--ink)] outline-none focus:border-[var(--accent)]"
        />
        <button
          type="submit"
          className="inline-flex items-center gap-1.5 rounded-xl bg-[var(--ink)] px-4 py-2 text-xs font-semibold text-[var(--surface)] hover:opacity-90"
        >
          <Plus className="h-4 w-4" />
          Criar Módulo Externo
        </button>
        <button
          type="button"
          onClick={() => void handleQuickCreateIndexedModule()}
          className="inline-flex items-center gap-1 rounded-xl border border-[var(--line)] bg-[var(--bg)] px-3.5 py-2 text-xs font-semibold text-[var(--ink)] hover:border-[var(--accent)]"
          title="Criar rapidamente uma nova pasta externa numerada no Explorer"
        >
          <Plus className="h-3.5 w-3.5 text-[var(--accent)]" />
          Módulo {detail.modules.length + 1}
        </button>
        <button
          type="button"
          onClick={() => onOpenFolderImport({ createNewSession: true })}
          className="inline-flex items-center gap-1.5 rounded-xl border border-[var(--accent)]/40 bg-[var(--accent-soft)] px-3.5 py-2 text-xs font-semibold text-[var(--accent)] hover:bg-[var(--accent)] hover:text-white"
          title="Criar uma nova sessão e importar uma pasta inteira do PC em 1 clique"
        >
          <FolderUp className="h-4 w-4" />
          + Nova Sessão de Pasta
        </button>
      </form>

      {/* Modules & Lessons */}
      <DndContext
        sensors={sensors}
        collisionDetection={closestCenter}
        onDragEnd={(e) => void handleModuleDragEnd(e)}
      >
        <SortableContext
          items={detail.modules.map((m) => `module-${m.id}`)}
          strategy={verticalListSortingStrategy}
        >
          <div className="space-y-4">
            {detail.modules.map((module, moduleIndex) => (
              <SortableModuleCard
                key={module.id}
                module={module}
                allModules={detail.modules}
                moduleIndex={moduleIndex}
                totalModules={detail.modules.length}
                lessons={detail.lessons.filter((l) => l.module_id === module.id)}
                onAddLesson={(modId, topicName) => {
                  setEditingLesson(null);
                  setDefaultModuleId(modId);
                  setDefaultTopic(topicName || '');
                  setLessonModalOpen(true);
                }}
                onImportFolder={(modId, topicName) =>
                  onOpenFolderImport({ moduleId: modId, topic: topicName })
                }
                onEditLesson={(lesson) => {
                  setEditingLesson(lesson);
                  setDefaultModuleId(lesson.module_id);
                  setDefaultTopic(lesson.topic || '');
                  setLessonModalOpen(true);
                }}
                onDeleteLesson={(lesson) =>
                  setConfirmTarget({ kind: 'lesson', id: lesson.id, title: lesson.title })
                }
                onWhisperLesson={(lesson) => void handleWhisper(lesson)}
                onUpdateModule={handleUpdateModule}
                onDeleteModule={(mod) =>
                  setConfirmTarget({ kind: 'module', id: mod.id, title: mod.title })
                }
                onReorderLessons={handleReorderLessons}
                onAddInnerTopics={handleAddInnerTopics}
                onRenameInnerTopic={handleRenameInnerTopic}
                onDeleteInnerTopic={handleDeleteInnerTopic}
                onReorderInnerTopics={handleReorderInnerTopics}
                onChangeLessonTopic={handleChangeLessonTopic}
              />
            ))}
          </div>
        </SortableContext>
      </DndContext>

      {detail.modules.length === 0 && (
        <div className="rounded-2xl border border-dashed border-[var(--line)] bg-[var(--surface)] p-10 text-center">
          <p className="text-sm font-medium text-[var(--ink)]">
            Este curso ainda não possui módulos ou aulas.
          </p>
          <p className="mt-1 text-xs text-[var(--muted)]">
            Crie um módulo acima ou clique em "Enviar Vídeos em Lote" para começar.
          </p>
        </div>
      )}

      {/* Media Jobs History */}
      {detail.media_jobs.length > 0 && (
        <div className="rounded-2xl border border-[var(--line)] bg-[var(--surface)] p-4">
          <h4 className="mb-2.5 text-xs font-bold uppercase tracking-wider text-[var(--muted)]">
            Fila de Transcrição &amp; OCR
          </h4>
          <div className="space-y-1.5 text-xs">
            {detail.media_jobs.slice(0, 8).map((job) => (
              <div
                key={job.id}
                className="flex flex-wrap items-center justify-between gap-2 rounded-lg bg-[var(--bg)] px-3 py-1.5"
              >
                <span className="font-medium text-[var(--ink)]">
                  {job.lesson_title} •{' '}
                  <span className="text-[var(--muted)]">
                    {job.kind === 'transcript' ? 'Transcrição Whisper' : 'OCR Quadros'}
                  </span>
                </span>
                <span
                  className={`font-semibold ${
                    job.status === 'erro'
                      ? 'text-[var(--danger)]'
                      : job.status === 'concluído'
                        ? 'text-[var(--success)]'
                        : 'text-[var(--accent)]'
                  }`}
                >
                  {job.status} {job.detail ? `— ${job.detail}` : ''}
                </span>
              </div>
            ))}
          </div>
        </div>
      )}

      <LessonEditorModal
        open={lessonModalOpen}
        courseId={courseId}
        lesson={editingLesson}
        defaultModuleId={defaultModuleId}
        defaultTopic={defaultTopic}
        modules={detail.modules}
        existingTopics={Array.from(
          new Set([
            ...detail.modules.flatMap((m) => m.topics || []),
            ...detail.lessons.map((l) => l.topic).filter(Boolean),
          ]),
        )}
        onClose={() => setLessonModalOpen(false)}
        onSaved={() => {
          void loadCourse();
          onCatalogChanged();
        }}
      />

      <ConfirmDialog
        open={confirmTarget !== null}
        title={
          confirmTarget?.kind === 'module'
            ? `Excluir módulo "${confirmTarget.title}"?`
            : `Excluir aula "${confirmTarget?.title}"?`
        }
        description={
          confirmTarget?.kind === 'module'
            ? 'Todas as aulas, vídeos e anexos dentro deste módulo também serão removidos permanentemente.'
            : 'O vídeo, transcrição, prompts, anexos e progresso desta aula serão removidos.'
        }
        confirmLabel="Excluir definitivamente"
        busy={deleting}
        onConfirm={() => void handleConfirmDelete()}
        onCancel={() => setConfirmTarget(null)}
      />

      <BatchCoverModal
        open={batchCoversOpen}
        scope="course"
        targetId={courseId}
        targetTitle={detail.course.title}
        onClose={() => setBatchCoversOpen(false)}
        onFinished={() => {
          void loadCourse();
          onCatalogChanged();
        }}
      />
    </div>
  );
}
