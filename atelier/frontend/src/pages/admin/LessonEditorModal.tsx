import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Check,
  CheckSquare,
  Copy,
  Download,
  FileText,
  Film,
  Link2,
  Paperclip,
  Plus,
  ScanText,
  Sparkles,
  Trash2,
  Wand2,
  X,
} from 'lucide-react';
import { ApiError, apiFetch, uploadWithProgress } from '../../api/client';
import { DropzoneField } from '../../components/DropzoneField';
import { useAuth } from '../../context/AuthContext';
import type {
  LessonDetail,
  LessonResource,
  ModuleItem,
  PromptBlock,
  ResourceLink,
  SubtitleTrackFile,
  TaskItem,
} from '../../types';
import { RichMarkdownText } from '../../utils/richText';
import { parseTranscript } from '../../utils/vtt';

interface LessonEditorModalProps {
  open: boolean;
  courseId: number;
  lesson: LessonDetail | null;
  defaultModuleId: number | null;
  defaultTopic?: string;
  modules: ModuleItem[];
  existingTopics?: string[];
  onClose: () => void;
  onSaved: () => void;
}

type EditorTab = 'video' | 'transcript' | 'prompts' | 'resources';

const NUMERIC_PREFIX_RE = /^\s*(?:0\d{1,3}|[1-9]\d{0,2})\s*(?:[-–—]+|\.(?=\s)|\)(?=\s)|_(?=\s))\s*(.+)$/;

function cleanTitleFromFilename(raw: string): string {
  const leaf = raw.trim().split(/[\\/]/).pop() || '';
  const stem = leaf.replace(/\.[^.]+$/, '').trim();
  const match = NUMERIC_PREFIX_RE.exec(stem);
  return (match && match[1].trim() ? match[1].trim() : stem).slice(0, 300);
}

export function LessonEditorModal({
  open,
  courseId,
  lesson,
  defaultModuleId,
  defaultTopic = '',
  modules,
  existingTopics = [],
  onClose,
  onSaved,
}: LessonEditorModalProps) {
  const { notify } = useAuth();
  const videoRef = useRef<HTMLVideoElement>(null);
  const descRef = useRef<HTMLTextAreaElement>(null);

  const [tab, setTab] = useState<EditorTab>('video');
  const [title, setTitle] = useState('');
  const [moduleId, setModuleId] = useState<string>('');
  const [topic, setTopic] = useState('');
  const [newModuleName, setNewModuleName] = useState('Aulas');
  const [subtitle, setSubtitle] = useState('');
  const [description, setDescription] = useState('');
  const [durationMinutes, setDurationMinutes] = useState('');

  // Video
  const [videoFiles, setVideoFiles] = useState<File[]>([]);
  const [videoPath, setVideoPath] = useState('');
  const [removeVideo, setRemoveVideo] = useState(false);

  // Transcript
  const [transcript, setTranscript] = useState('');
  const [subtitleTracks, setSubtitleTracks] = useState<SubtitleTrackFile[]>([]);
  const [subtitleFiles, setSubtitleFiles] = useState<File[]>([]);
  const [subtitlePath, setSubtitlePath] = useState('');
  const [processingKind, setProcessingKind] = useState<'transcript' | 'ocr' | null>(null);

  // Prompts
  const [prompts, setPrompts] = useState<PromptBlock[]>([]);
  const [copiedId, setCopiedId] = useState<string | null>(null);

  // Resources & Tasks
  const [existingResources, setExistingResources] = useState<LessonResource[]>([]);
  const [assetFiles, setAssetFiles] = useState<File[]>([]);
  const [assetsPath, setAssetsPath] = useState('');
  const [links, setLinks] = useState<ResourceLink[]>([]);
  const [tasksList, setTasksList] = useState<TaskItem[]>([]);

  const [saving, setSaving] = useState(false);
  const [uploadPercent, setUploadPercent] = useState<number | null>(null);
  const [error, setError] = useState('');

  useEffect(() => {
    if (!open) return;
    setTab('video');
    setTitle(lesson?.title || '');
    const initialMod = lesson?.module_id || defaultModuleId || modules[0]?.id;
    setModuleId(initialMod ? String(initialMod) : '');
    setTopic(lesson ? (lesson.topic || '') : (defaultTopic || ''));
    setNewModuleName('Aulas');
    setSubtitle(lesson?.subtitle || '');
    setDescription(lesson?.description || '');
    setDurationMinutes(lesson && lesson.duration > 0 ? String(Number((lesson.duration / 60).toFixed(2))) : '');
    setVideoFiles([]);
    setVideoPath('');
    setRemoveVideo(false);
    setTranscript(lesson?.transcript || '');
    setSubtitleTracks(lesson?.subtitle_tracks || []);
    setSubtitleFiles([]);
    setSubtitlePath('');
    setPrompts(
      lesson?.prompts?.length
        ? lesson.prompts
        : [{ id: crypto.randomUUID(), title: 'Prompt principal', content: '' }],
    );
    setExistingResources(lesson?.resources || []);
    setAssetFiles([]);
    setAssetsPath('');
    setLinks(lesson?.resource_links || []);
    if (lesson?.tasks_items?.length) {
      setTasksList(
        lesson.tasks_items.map((t) => ({
          ...t,
          options: t.options ? [...t.options] : [],
        })),
      );
    } else if (lesson?.tasks_list?.length) {
      setTasksList(
        lesson.tasks_list.map((txt, idx) => ({
          id: String(idx),
          title: txt,
          subtitle: '',
          kind: 'check',
          options: [],
          correct_index: null,
          xp: 20,
        })),
      );
    } else {
      setTasksList([]);
    }
    setSaving(false);
    setUploadPercent(null);
    setError('');
  }, [open, lesson, defaultModuleId, defaultTopic, modules]);

  const parsedTranscript = useMemo(() => parseTranscript(transcript), [transcript]);

  if (!open) return null;

  const previewVideoUrl = videoFiles[0]
    ? URL.createObjectURL(videoFiles[0])
    : !removeVideo && lesson?.video_url
      ? lesson.video_url
      : null;

  const handleSubtitleUploadPreview = async (files: File[]) => {
    setSubtitleFiles(files);
    if (files[0]) {
      const text = await files[0].text();
      setTranscript(text);
      notify(`Transcrição "${files[0].name}" carregada para revisão.`, 'info');
    }
  };

  const handleRunJob = async (kind: 'transcript' | 'ocr') => {
    if (!lesson) return;
    setProcessingKind(kind);
    try {
      await apiFetch(`/api/admin/lessons/${lesson.id}/process`, {
        method: 'POST',
        body: JSON.stringify({ kind }),
      });
      notify(
        kind === 'transcript'
          ? 'Transcrição Whisper colocada na fila!'
          : 'Extração OCR de quadros colocada na fila!',
        'success',
      );
      onSaved();
    } catch (err) {
      notify(err instanceof ApiError ? err.message : 'Erro ao iniciar processamento.', 'error');
    } finally {
      setProcessingKind(null);
    }
  };

  const handleDeleteSubtitleTrack = async (track: SubtitleTrackFile) => {
    if (!lesson) return;
    try {
      const res = await apiFetch<{ tracks: SubtitleTrackFile[] }>(
        `/api/admin/subtitles/lesson/${lesson.id}/track`,
        {
          method: 'DELETE',
          body: JSON.stringify({ track_path: track.path, track_name: track.name }),
        },
      );
      setSubtitleTracks(res.tracks || []);
      notify(`Legenda "${track.name}" excluída.`, 'success');
      onSaved();
    } catch (err) {
      notify(err instanceof ApiError ? err.message : 'Erro ao excluir legenda.', 'error');
    }
  };

  const handleDeleteResource = async (resId: number) => {
    try {
      await apiFetch(`/api/admin/resources/${resId}`, { method: 'DELETE' });
      setExistingResources((prev) => prev.filter((r) => r.id !== resId));
      notify('Anexo removido.', 'success');
      onSaved();
    } catch (err) {
      notify(err instanceof ApiError ? err.message : 'Erro ao remover anexo.', 'error');
    }
  };

  const copyPrompt = async (block: PromptBlock) => {
    await navigator.clipboard.writeText(block.content);
    setCopiedId(block.id);
    window.setTimeout(() => setCopiedId(null), 1800);
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    const derivedFromVideo = videoFiles[0]
      ? cleanTitleFromFilename(videoFiles[0].name)
      : videoPath.trim()
        ? cleanTitleFromFilename(videoPath.trim())
        : '';
    const effectiveTitle = title.trim() || derivedFromVideo;
    if (!effectiveTitle) {
      setError('Informe o título da aula ou envie um vídeo.');
      setTab('video');
      return;
    }

    setError('');
    setSaving(true);
    setUploadPercent(videoFiles.length || assetFiles.length ? 0 : null);

    try {
      const form = new FormData();
      form.set('title', effectiveTitle);
      if (moduleId) {
        form.set('module_id', moduleId);
      } else {
        form.set('section', newModuleName.trim() || 'Aulas');
      }
      form.set('subtitle', subtitle.trim());
      form.set('description', description.trim());
      form.set('topic', topic.trim());
      if (durationMinutes.trim()) form.set('duration_minutes', durationMinutes.trim());
      if (removeVideo) form.set('remove_video', '1');
      if (videoFiles[0]) form.set('video', videoFiles[0]);
      if (videoPath.trim()) form.set('video_path', videoPath.trim());

      form.set('transcript', transcript);
      for (const sf of subtitleFiles) {
        form.append('subtitles', sf);
      }
      if (subtitlePath.trim()) form.set('subtitle_path', subtitlePath.trim());

      const cleanedPrompts = prompts.filter((p) => p.content.trim().length > 0);
      form.set('prompts', JSON.stringify(cleanedPrompts));

      const cleanedLinks = links.filter((l) => l.title.trim() || l.url.trim());
      form.set('resource_links', JSON.stringify(cleanedLinks));

      const cleanedTasks = tasksList
        .map((t) => ({
          ...t,
          title: t.title.trim(),
          subtitle: (t.subtitle || '').trim(),
          options: (t.options || []).map((o) => o.trim()).filter(Boolean),
        }))
        .filter((t) => t.title.length > 0);
      form.set('tasks_items', JSON.stringify(cleanedTasks));
      form.set('tasks', cleanedTasks.map((t) => t.title).join('\n'));

      for (const file of assetFiles) {
        form.append('assets', file);
      }
      if (assetsPath.trim()) {
        form.set('assets_path', assetsPath.trim());
      }

      const url = lesson
        ? `/api/admin/lessons/${lesson.id}`
        : `/api/admin/courses/${courseId}/lessons`;

      await uploadWithProgress(url, lesson ? 'PATCH' : 'POST', form, (pct) => {
        setUploadPercent(pct);
      });

      notify(lesson ? 'Aula atualizada!' : 'Aula criada com sucesso!', 'success');
      onSaved();
      onClose();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Erro ao salvar aula.');
    } finally {
      setSaving(false);
      setUploadPercent(null);
    }
  };

  const tabs: Array<{ id: EditorTab; label: string; icon: React.ComponentType<{ className?: string }>; badge?: string }> = [
    { id: 'video', label: 'Vídeo & Geral', icon: Film },
    {
      id: 'transcript',
      label: 'Transcrição',
      icon: FileText,
      badge: transcript.trim() ? 'OK' : undefined,
    },
    {
      id: 'prompts',
      label: 'Prompts para Copiar',
      icon: Sparkles,
      badge: String(prompts.filter((p) => p.content.trim()).length || ''),
    },
    {
      id: 'resources',
      label: 'Recursos & Tarefas',
      icon: Paperclip,
      badge: String(existingResources.length + assetFiles.length + links.length || ''),
    },
  ];

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/65 p-3 backdrop-blur-xs sm:p-5">
      <form
        onSubmit={handleSave}
        className="flex max-h-[94vh] w-full max-w-5xl flex-col overflow-hidden rounded-2xl border border-[var(--line)] bg-[var(--surface)] shadow-2xl"
      >
        {/* Header */}
        <div className="flex items-center justify-between gap-4 border-b border-[var(--line)] px-6 py-4">
          <div className="min-w-0">
            <h2 className="truncate text-lg font-bold text-[var(--ink)]">
              {lesson ? `Editar Aula: ${lesson.title}` : 'Nova Aula'}
            </h2>
            <p className="text-xs text-[var(--muted)]">
              Configure vídeo, transcrição, prompts copiáveis, anexos, links e tarefas em um só lugar.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg p-1.5 text-[var(--muted)] hover:bg-[var(--surface-muted)]"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        {/* Tabs */}
        <div className="flex flex-wrap gap-1 border-b border-[var(--line)] bg-[var(--surface-muted)]/40 px-6 py-2">
          {tabs.map((t) => {
            const Icon = t.icon;
            const active = tab === t.id;
            return (
              <button
                key={t.id}
                type="button"
                onClick={() => setTab(t.id)}
                className={`inline-flex items-center gap-2 rounded-xl px-3.5 py-2 text-xs font-semibold transition ${
                  active
                    ? 'bg-[var(--accent)] text-white shadow-xs'
                    : 'text-[var(--muted)] hover:bg-[var(--surface)] hover:text-[var(--ink)]'
                }`}
              >
                <Icon className="h-3.5 w-3.5" />
                <span>{t.label}</span>
                {t.badge && (
                  <span
                    className={`rounded-full px-1.5 py-0.5 text-[10px] ${
                      active ? 'bg-white/20 text-white' : 'bg-[var(--surface)] text-[var(--ink)]'
                    }`}
                  >
                    {t.badge}
                  </span>
                )}
              </button>
            );
          })}
        </div>

        {error && (
          <div className="mx-6 mt-4 rounded-xl border border-red-500/40 bg-red-500/10 px-4 py-2.5 text-sm text-[var(--danger)]">
            {error}
          </div>
        )}

        {/* Body */}
        <div className="flex-1 space-y-5 overflow-y-auto p-6">
          {tab === 'video' && (
            <div className="space-y-4">
              <div className="grid gap-4 sm:grid-cols-2">
                <label className="block space-y-1 sm:col-span-2">
                  <span className="text-xs font-semibold uppercase tracking-wide text-[var(--muted)]">
                    Título da aula (opcional ao enviar vídeo)
                  </span>
                  <input
                    type="text"
                    value={title}
                    onChange={(e) => setTitle(e.target.value)}
                    placeholder="Deixe vazio para usar automaticamente o nome do vídeo"
                    className="w-full rounded-xl border border-[var(--line)] bg-[var(--bg)] px-3.5 py-2 text-sm text-[var(--ink)] outline-none focus:border-[var(--accent)]"
                  />
                </label>

                <label className="block space-y-1">
                  <span className="text-xs font-semibold uppercase tracking-wide text-[var(--muted)]">
                    Sessão / Módulo
                  </span>
                  <select
                    value={moduleId}
                    onChange={(e) => setModuleId(e.target.value)}
                    className="w-full rounded-xl border border-[var(--line)] bg-[var(--bg)] px-3.5 py-2 text-sm text-[var(--ink)] outline-none focus:border-[var(--accent)]"
                  >
                    {modules.map((m) => (
                      <option key={m.id} value={m.id}>
                        {m.title}
                      </option>
                    ))}
                    <option value="">+ Criar nova sessão / módulo</option>
                  </select>
                </label>

                {!moduleId ? (
                  <label className="block space-y-1">
                    <span className="text-xs font-semibold uppercase tracking-wide text-[var(--muted)]">
                      Nome do novo módulo
                    </span>
                    <input
                      type="text"
                      value={newModuleName}
                      onChange={(e) => setNewModuleName(e.target.value)}
                      className="w-full rounded-xl border border-[var(--line)] bg-[var(--bg)] px-3.5 py-2 text-sm text-[var(--ink)] outline-none focus:border-[var(--accent)]"
                    />
                  </label>
                ) : (
                  <label className="block space-y-1">
                    <span className="text-xs font-semibold uppercase tracking-wide text-[var(--muted)]">
                      Duração (minutos, opcional)
                    </span>
                    <input
                      type="number"
                      min="0"
                      step="any"
                      value={durationMinutes}
                      onChange={(e) => setDurationMinutes(e.target.value)}
                      placeholder="Calculada automaticamente ao enviar vídeo"
                      className="w-full rounded-xl border border-[var(--line)] bg-[var(--bg)] px-3.5 py-2 text-sm text-[var(--ink)] outline-none focus:border-[var(--accent)]"
                    />
                  </label>
                )}

                <div className="space-y-1.5 sm:col-span-2">
                  <label className="block space-y-1">
                    <span className="text-xs font-semibold uppercase tracking-wide text-[var(--muted)]">
                      Módulo Interno / Pasta no Explorer (use &ldquo;/&rdquo; para subpastas)
                    </span>
                    <input
                      type="text"
                      list="lesson-topics-list"
                      value={topic}
                      onChange={(e) => setTopic(e.target.value)}
                      placeholder="Ex: Comece por aqui, Entendendo o MCP, Fase 1 / Subpasta... (opcional)"
                      className="w-full rounded-xl border border-[var(--line)] bg-[var(--bg)] px-3.5 py-2 text-sm text-[var(--ink)] outline-none focus:border-[var(--accent)]"
                    />
                  </label>
                  {(() => {
                    const selectedModTopics =
                      modules.find((m) => String(m.id) === moduleId)?.topics || [];
                    const suggestedTopics = Array.from(
                      new Set([...selectedModTopics, ...existingTopics]),
                    );
                    if (!suggestedTopics.length) return null;
                    return (
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className="text-[11px] text-[var(--muted)]">Usar existente:</span>
                        {suggestedTopics.map((t, idx) => (
                          <button
                            key={t}
                            type="button"
                            onClick={() => setTopic(t)}
                            className={`rounded-lg px-2 py-0.5 text-[11px] font-semibold transition ${
                              topic.trim() === t
                                ? 'bg-[var(--accent)] text-white'
                                : 'border border-[var(--line)] bg-[var(--bg)] text-[var(--ink)] hover:border-[var(--accent)]'
                            }`}
                          >
                            {String(idx + 1).padStart(2, '0')} - {t}
                          </button>
                        ))}
                      </div>
                    );
                  })()}
                  <datalist id="lesson-topics-list">
                    {Array.from(
                      new Set([
                        ...(modules.find((m) => String(m.id) === moduleId)?.topics || []),
                        ...existingTopics,
                      ]),
                    ).map((t) => (
                      <option key={t} value={t} />
                    ))}
                  </datalist>
                </div>
              </div>

              <label className="block space-y-1">
                <span className="text-xs font-semibold uppercase tracking-wide text-[var(--muted)]">
                  Subtítulo curto (cabeçalho acima do vídeo — opcional)
                </span>
                <input
                  type="text"
                  value={subtitle}
                  onChange={(e) => setSubtitle(e.target.value)}
                  placeholder="Ex: Entenda como identificar audiências, criar personas e construir funis eficazes..."
                  className="w-full rounded-xl border border-[var(--line)] bg-[var(--bg)] px-3.5 py-2 text-sm text-[var(--ink)] outline-none focus:border-[var(--accent)]"
                />
              </label>

              <div className="space-y-1.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="text-xs font-semibold uppercase tracking-wide text-[var(--muted)]">
                    Descrição abaixo do vídeo (aceita **negrito** e links `[clique aqui](https://...)`)
                  </span>
                  <div className="flex items-center gap-1">
                    <button
                      type="button"
                      onClick={() => {
                        const ta = descRef.current;
                        if (!ta) return;
                        const s = ta.selectionStart ?? description.length;
                        const e = ta.selectionEnd ?? description.length;
                        const sel = description.slice(s, e) || 'texto';
                        const next = `${description.slice(0, s)}**${sel}**${description.slice(e)}`;
                        setDescription(next);
                      }}
                      className="rounded-md border border-[var(--line)] bg-[var(--bg)] px-2 py-0.5 text-[11px] font-bold text-[var(--ink)] hover:border-[var(--accent)]"
                      title="Inserir negrito (**texto**)"
                    >
                      B
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        const ta = descRef.current;
                        if (!ta) return;
                        const s = ta.selectionStart ?? description.length;
                        const e = ta.selectionEnd ?? description.length;
                        const sel = description.slice(s, e) || 'texto';
                        const next = `${description.slice(0, s)}*${sel}*${description.slice(e)}`;
                        setDescription(next);
                      }}
                      className="rounded-md border border-[var(--line)] bg-[var(--bg)] px-2 py-0.5 text-[11px] italic text-[var(--ink)] hover:border-[var(--accent)]"
                      title="Inserir itálico (*texto*)"
                    >
                      I
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        const url = window.prompt('URL do link (https://...):', 'https://');
                        if (!url || !url.trim()) return;
                        const ta = descRef.current;
                        const s = ta?.selectionStart ?? description.length;
                        const e = ta?.selectionEnd ?? description.length;
                        const label = description.slice(s, e).trim() || 'clique aqui';
                        const snippet = `[${label}](${url.trim()})`;
                        const next = `${description.slice(0, s)}${snippet}${description.slice(e)}`;
                        setDescription(next);
                      }}
                      className="inline-flex items-center gap-1 rounded-md border border-[var(--line)] bg-[var(--bg)] px-2 py-0.5 text-[11px] font-semibold text-[var(--accent)] hover:border-[var(--accent)]"
                      title="Inserir link clicável no texto"
                    >
                      <Link2 className="h-3 w-3" /> Inserir Link
                    </button>
                  </div>
                </div>
                <textarea
                  ref={descRef}
                  rows={4}
                  value={description}
                  onChange={(e) => setDescription(e.target.value)}
                  placeholder={'Escreva a descrição completa que aparece abaixo do vídeo...\nEx: Link Mapa Mental: [clique aqui](https://miro.com/...)'}
                  className="w-full rounded-xl border border-[var(--line)] bg-[var(--bg)] px-3.5 py-2 text-sm text-[var(--ink)] outline-none focus:border-[var(--accent)]"
                />
                {description.trim() && (
                  <div className="rounded-xl border border-[var(--line)] bg-[var(--surface-muted)]/30 p-3">
                    <span className="mb-1.5 block text-[10px] font-bold tracking-wider text-[var(--muted)] uppercase">
                      Pré-visualização na página da aula
                    </span>
                    <RichMarkdownText content={description} className="text-sm" />
                  </div>
                )}
              </div>

              {previewVideoUrl && (
                <div className="space-y-2 rounded-2xl border border-[var(--line)] bg-black/90 p-3">
                  <video
                    ref={videoRef}
                    controls
                    preload="metadata"
                    src={previewVideoUrl}
                    className="aspect-video max-h-72 w-full rounded-xl bg-black"
                  />
                  <div className="flex items-center justify-between text-xs text-neutral-300">
                    <span className="truncate">
                      {videoFiles[0] ? `Novo vídeo: ${videoFiles[0].name}` : lesson?.video_name}
                    </span>
                    {lesson?.has_video && !videoFiles[0] && (
                      <button
                        type="button"
                        onClick={() => setRemoveVideo(true)}
                        className="inline-flex items-center gap-1 rounded-lg bg-red-500/20 px-2.5 py-1 text-red-300 hover:bg-red-500/30"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                        Remover vídeo
                      </button>
                    )}
                  </div>
                </div>
              )}

              <DropzoneField
                label={previewVideoUrl ? 'Substituir vídeo da aula' : 'Enviar vídeo da aula'}
                hint="MP4 (H.264/AAC recomendado), WebM, MOV, MKV • Título é preenchido automaticamente se estiver vazio"
                accept="video/*,.mp4,.webm,.mov,.m4v,.mkv,.ogv"
                files={videoFiles}
                onFilesChange={(f) => {
                  setVideoFiles(f);
                  if (f.length) {
                    setRemoveVideo(false);
                    if (!title.trim()) {
                      const derived = cleanTitleFromFilename(f[0].name);
                      if (derived) setTitle(derived);
                    }
                  }
                }}
                pathValue={videoPath}
                onPathChange={(val) => {
                  setVideoPath(val);
                  if (val.trim() && !title.trim()) {
                    const derived = cleanTitleFromFilename(val);
                    if (derived) setTitle(derived);
                  }
                }}
              />
            </div>
          )}

          {tab === 'transcript' && (
            <div className="space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[var(--line)] bg-[var(--surface-muted)]/40 p-3.5">
                <div className="text-xs text-[var(--muted)]">
                  Suporta <strong>WEBVTT (.vtt)</strong>, <strong>SRT (.srt)</strong> com saltos no tempo ou texto simples.
                </div>
                {lesson?.has_video && (
                  <div className="flex flex-wrap gap-2">
                    <button
                      type="button"
                      disabled={processingKind !== null}
                      onClick={() => void handleRunJob('transcript')}
                      className="inline-flex items-center gap-1.5 rounded-xl bg-[var(--accent)] px-3 py-1.5 text-xs font-semibold text-white hover:bg-[var(--accent-hover)] disabled:opacity-50"
                    >
                      <Wand2 className="h-3.5 w-3.5" />
                      {processingKind === 'transcript' ? 'Enfileirando...' : 'Gerar com Whisper Local'}
                    </button>
                    <button
                      type="button"
                      disabled={processingKind !== null}
                      onClick={() => void handleRunJob('ocr')}
                      className="inline-flex items-center gap-1.5 rounded-xl border border-[var(--line)] bg-[var(--surface)] px-3 py-1.5 text-xs font-semibold text-[var(--ink)] hover:border-[var(--accent)] disabled:opacity-50"
                    >
                      <ScanText className="h-3.5 w-3.5" />
                      Extrair OCR dos Quadros
                    </button>
                  </div>
                )}
              </div>

              <DropzoneField
                label="Importar arquivo(s) de legenda / transcrição (.vtt, .srt, .txt)"
                hint="Você pode selecionar vários arquivos de idiomas diferentes (ex: aula.pt.srt e aula.en.srt) — eles serão salvos na pasta da aula."
                accept=".vtt,.srt,.txt"
                multiple
                files={subtitleFiles}
                onFilesChange={(f) => void handleSubtitleUploadPreview(f)}
                pathValue={subtitlePath}
                onPathChange={setSubtitlePath}
              />

              {lesson && (subtitleTracks.length > 0 || transcript.trim()) && (
                <div className="rounded-xl border border-[var(--line)] bg-[var(--bg)] p-3 space-y-2">
                  <div className="flex items-center justify-between">
                    <span className="text-[11px] font-semibold uppercase tracking-wide text-[var(--muted)]">
                      Legendas na pasta da aula ({subtitleTracks.length})
                    </span>
                    {subtitleTracks.length === 0 && transcript.trim() && (
                      <button
                        type="button"
                        onClick={() => {
                          setTranscript('');
                          void apiFetch(`/api/admin/subtitles/lesson/${lesson.id}/track`, {
                            method: 'DELETE',
                            body: JSON.stringify({ clear_db_transcript: true }),
                          }).then(() => {
                            notify('Legenda removida.', 'success');
                            onSaved();
                          });
                        }}
                        className="inline-flex items-center gap-1 rounded-lg border border-red-500/30 bg-red-500/10 px-2 py-0.5 text-[11px] font-semibold text-[var(--danger)] hover:bg-red-500/20"
                      >
                        <Trash2 className="h-3 w-3" /> Excluir legenda do banco
                      </button>
                    )}
                  </div>
                  {subtitleTracks.length > 0 && (
                    <div className="flex flex-wrap gap-2">
                      {subtitleTracks.map((tr) => (
                        <div
                          key={tr.path}
                          className="inline-flex items-center gap-2 rounded-lg border border-[var(--line)] bg-[var(--surface)] px-2.5 py-1 text-xs"
                        >
                          <span className="font-mono font-semibold text-[var(--ink)]">
                            {tr.lang ? `${tr.lang.toUpperCase()} — ` : ''}
                            {tr.name}
                          </span>
                          <button
                            type="button"
                            onClick={() => void handleDeleteSubtitleTrack(tr)}
                            title={`Excluir ${tr.name}`}
                            className="rounded p-1 text-[var(--muted)] hover:bg-red-500/15 hover:text-[var(--danger)]"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </button>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              )}

              <div className="grid gap-4 lg:grid-cols-2">
                <label className="block space-y-1.5">
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-semibold uppercase tracking-wide text-[var(--muted)]">
                      Editor da Transcrição
                    </span>
                    {transcript.trim() && (
                      <button
                        type="button"
                        onClick={() => setTranscript('')}
                        className="text-xs text-[var(--danger)] hover:underline"
                      >
                        Limpar texto
                      </button>
                    )}
                  </div>
                  <textarea
                    rows={12}
                    value={transcript}
                    onChange={(e) => setTranscript(e.target.value)}
                    placeholder="WEBVTT&#10;&#10;00:00:01.000 --> 00:00:05.000&#10;Olá! Nesta aula vamos..."
                    className="w-full rounded-xl border border-[var(--line)] bg-[var(--bg)] p-3 font-mono text-xs leading-relaxed text-[var(--ink)] outline-none focus:border-[var(--accent)]"
                  />
                </label>

                <div className="space-y-1.5">
                  <span className="text-xs font-semibold uppercase tracking-wide text-[var(--muted)]">
                    Prévia Interativa ({parsedTranscript.cues.length} trechos)
                  </span>
                  <div className="h-[296px] space-y-2 overflow-y-auto rounded-xl border border-[var(--line)] bg-[var(--bg)] p-3">
                    {parsedTranscript.cues.length === 0 ? (
                      <p className="py-12 text-center text-xs text-[var(--muted)]">
                        Nenhuma transcrição inserida ainda.
                      </p>
                    ) : (
                      parsedTranscript.cues.map((cue) => (
                        <div
                          key={cue.index}
                          className="flex items-start gap-2 rounded-lg border border-transparent px-2 py-1 text-xs hover:border-[var(--line)] hover:bg-[var(--surface)]"
                        >
                          {cue.timeLabel && (
                            <button
                              type="button"
                              onClick={() => {
                                if (videoRef.current && cue.startSeconds !== null) {
                                  videoRef.current.currentTime = cue.startSeconds;
                                  setTab('video');
                                }
                              }}
                              className="shrink-0 rounded bg-[var(--accent-soft)] px-1.5 py-0.5 font-mono text-[11px] font-semibold text-[var(--accent)]"
                              title="Ir para este tempo no vídeo"
                            >
                              {cue.timeLabel}
                            </button>
                          )}
                          <span className="leading-relaxed text-[var(--ink)]">{cue.text}</span>
                        </div>
                      ))
                    )}
                  </div>
                </div>
              </div>
            </div>
          )}

          {tab === 'prompts' && (
            <div className="space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div>
                  <h3 className="text-sm font-bold text-[var(--ink)]">
                    Prompts e Blocos de Código para o Aluno Copiar
                  </h3>
                  <p className="text-xs text-[var(--muted)]">
                    Adicione quantos prompts quiser. Cada bloco aparece na aula com botão de cópia em 1 clique.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() =>
                    setPrompts((prev) => [
                      ...prev,
                      {
                        id: crypto.randomUUID(),
                        title: `Prompt ${prev.length + 1}`,
                        content: '',
                      },
                    ])
                  }
                  className="inline-flex items-center gap-1.5 rounded-xl bg-[var(--accent)] px-3.5 py-2 text-xs font-semibold text-white hover:bg-[var(--accent-hover)]"
                >
                  <Plus className="h-3.5 w-3.5" />
                  Adicionar Prompt
                </button>
              </div>

              <div className="space-y-3">
                {prompts.map((block, idx) => (
                  <div
                    key={block.id}
                    className="space-y-2.5 rounded-2xl border border-[var(--line)] bg-[var(--bg)] p-4"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <input
                        type="text"
                        value={block.title}
                        onChange={(e) => {
                          const next = [...prompts];
                          next[idx] = { ...block, title: e.target.value };
                          setPrompts(next);
                        }}
                        placeholder="Título do prompt (ex: Prompt do Sistema, Comando Docker...)"
                        className="flex-1 rounded-lg border border-[var(--line)] bg-[var(--surface)] px-3 py-1.5 text-sm font-semibold text-[var(--ink)] outline-none focus:border-[var(--accent)]"
                      />
                      <button
                        type="button"
                        disabled={!block.content.trim()}
                        onClick={() => void copyPrompt(block)}
                        className="inline-flex items-center gap-1 rounded-lg border border-[var(--line)] bg-[var(--surface)] px-2.5 py-1.5 text-xs font-medium text-[var(--ink)] hover:border-[var(--accent)] disabled:opacity-40"
                      >
                        {copiedId === block.id ? (
                          <>
                            <Check className="h-3.5 w-3.5 text-[var(--success)]" />
                            Copiado
                          </>
                        ) : (
                          <>
                            <Copy className="h-3.5 w-3.5" />
                            Testar cópia
                          </>
                        )}
                      </button>
                      <button
                        type="button"
                        onClick={() =>
                          setPrompts((prev) => prev.filter((item) => item.id !== block.id))
                        }
                        className="rounded-lg p-1.5 text-[var(--muted)] hover:text-[var(--danger)]"
                        title="Remover prompt"
                      >
                        <Trash2 className="h-4 w-4" />
                      </button>
                    </div>
                    <textarea
                      rows={5}
                      value={block.content}
                      onChange={(e) => {
                        const next = [...prompts];
                        next[idx] = { ...block, content: e.target.value };
                        setPrompts(next);
                      }}
                      placeholder="Cole aqui o prompt completo ou código que o aluno vai copiar..."
                      className="w-full rounded-xl border border-[var(--line)] bg-[var(--surface)] p-3 font-mono text-xs leading-relaxed text-[var(--ink)] outline-none focus:border-[var(--accent)]"
                    />
                  </div>
                ))}

                {prompts.length === 0 && (
                  <p className="rounded-xl border border-dashed border-[var(--line)] py-8 text-center text-xs text-[var(--muted)]">
                    Nenhum prompt adicionado. Clique em "Adicionar Prompt" acima.
                  </p>
                )}
              </div>
            </div>
          )}

          {tab === 'resources' && (
            <div className="space-y-6">
              {/* Attachments */}
              <div className="space-y-3">
                <h3 className="flex items-center gap-2 text-sm font-bold text-[var(--ink)]">
                  <Paperclip className="h-4 w-4 text-[var(--accent)]" />
                  Arquivos &amp; Materiais de Apoio
                </h3>

                {existingResources.length > 0 && (
                  <div className="grid gap-2.5 sm:grid-cols-2">
                    {existingResources.map((res) => (
                      <div
                        key={res.id}
                        className="flex items-center justify-between gap-3 rounded-xl border border-[var(--line)] bg-[var(--bg)] p-2.5"
                      >
                        <div className="flex min-w-0 items-center gap-2.5">
                          {res.is_image && res.preview_url ? (
                            <img
                              src={res.preview_url}
                              alt={res.title}
                              className="h-10 w-10 shrink-0 rounded-lg object-cover"
                            />
                          ) : (
                            <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg bg-[var(--surface-muted)] text-[var(--muted)]">
                              <Paperclip className="h-4 w-4" />
                            </div>
                          )}
                          <div className="min-w-0">
                            <p className="truncate text-xs font-semibold text-[var(--ink)]">
                              {res.title}
                            </p>
                            <a
                              href={res.download_url}
                              download={res.title}
                              className="inline-flex items-center gap-1 text-[11px] text-[var(--accent)] hover:underline"
                            >
                              <Download className="h-3 w-3" /> Baixar
                            </a>
                          </div>
                        </div>
                        <button
                          type="button"
                          onClick={() => void handleDeleteResource(res.id)}
                          className="rounded-lg p-1.5 text-[var(--muted)] hover:text-[var(--danger)]"
                          title="Excluir anexo"
                        >
                          <Trash2 className="h-4 w-4" />
                        </button>
                      </div>
                    ))}
                  </div>
                )}

                <DropzoneField
                  label="Anexar novos arquivos (PDF, Imagens, ZIP, Scripts)"
                  multiple
                  files={assetFiles}
                  onFilesChange={setAssetFiles}
                  pathValue={assetsPath}
                  onPathChange={setAssetsPath}
                  pathPlaceholder="C:\Caminho\arquivo1.pdf (um por linha)"
                />
              </div>

              {/* External Links */}
              <div className="space-y-3 border-t border-[var(--line)] pt-5">
                <div className="flex items-center justify-between">
                  <h3 className="flex items-center gap-2 text-sm font-bold text-[var(--ink)]">
                    <Link2 className="h-4 w-4 text-[var(--accent)]" />
                    Links Externos
                  </h3>
                  <button
                    type="button"
                    onClick={() =>
                      setLinks((prev) => [...prev, { title: '', url: 'https://', description: '' }])
                    }
                    className="inline-flex items-center gap-1 rounded-lg bg-[var(--accent-soft)] px-2.5 py-1 text-xs font-semibold text-[var(--accent)] hover:bg-[var(--accent)] hover:text-white"
                  >
                    <Plus className="h-3.5 w-3.5" />
                    Adicionar Link
                  </button>
                </div>

                <div className="space-y-2">
                  {links.map((link, idx) => (
                    <div
                      key={idx}
                      className="grid items-center gap-2 sm:grid-cols-[0.9fr_1.2fr_1fr_auto]"
                    >
                      <input
                        type="text"
                        value={link.title}
                        onChange={(e) => {
                          const next = [...links];
                          next[idx] = { ...link, title: e.target.value };
                          setLinks(next);
                        }}
                        placeholder="Nome do link (ex: Documentação Oficial)"
                        className="rounded-xl border border-[var(--line)] bg-[var(--bg)] px-3 py-1.5 text-xs text-[var(--ink)]"
                      />
                      <input
                        type="url"
                        value={link.url}
                        onChange={(e) => {
                          const next = [...links];
                          next[idx] = { ...link, url: e.target.value };
                          setLinks(next);
                        }}
                        placeholder="https://exemplo.com"
                        className="rounded-xl border border-[var(--line)] bg-[var(--bg)] px-3 py-1.5 text-xs text-[var(--ink)]"
                      />
                      <input
                        type="text"
                        value={link.description || ''}
                        onChange={(e) => {
                          const next = [...links];
                          next[idx] = { ...link, description: e.target.value };
                          setLinks(next);
                        }}
                        placeholder="Descrição opcional"
                        className="rounded-xl border border-[var(--line)] bg-[var(--bg)] px-3 py-1.5 text-xs text-[var(--ink)]"
                      />
                      <button
                        type="button"
                        onClick={() => setLinks((prev) => prev.filter((_, i) => i !== idx))}
                        className="rounded-lg p-1.5 text-[var(--muted)] hover:text-[var(--danger)]"
                      >
                        <Trash2 className="h-4 w-4" />
                      </button>
                    </div>
                  ))}
                  {links.length === 0 && (
                    <p className="text-xs text-[var(--muted)]">Nenhum link cadastrado.</p>
                  )}
                </div>
              </div>

              {/* Tasks */}
              <div className="space-y-3 border-t border-[var(--line)] pt-5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h3 className="flex items-center gap-2 text-sm font-bold text-[var(--ink)]">
                    <CheckSquare className="h-4 w-4 text-[var(--accent)]" />
                    Tarefas da Aula (Checklist ou Pergunta/Quiz)
                  </h3>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() =>
                        setTasksList((prev) => [
                          ...prev,
                          {
                            id: crypto.randomUUID(),
                            title: '',
                            subtitle: '',
                            kind: 'check',
                            options: [],
                            correct_index: null,
                            xp: 20,
                          },
                        ])
                      }
                      className="inline-flex items-center gap-1 rounded-lg bg-[var(--accent-soft)] px-2.5 py-1 text-xs font-semibold text-[var(--accent)] hover:bg-[var(--accent)] hover:text-white"
                    >
                      <Plus className="h-3.5 w-3.5" />
                      Tarefa Simples
                    </button>
                    <button
                      type="button"
                      onClick={() =>
                        setTasksList((prev) => [
                          ...prev,
                          {
                            id: crypto.randomUUID(),
                            title: '',
                            subtitle: '',
                            kind: 'quiz',
                            options: ['', '', '', ''],
                            correct_index: 0,
                            xp: 20,
                          },
                        ])
                      }
                      className="inline-flex items-center gap-1 rounded-lg border border-purple-500/40 bg-purple-500/10 px-2.5 py-1 text-xs font-semibold text-purple-400 hover:bg-purple-500 hover:text-white"
                    >
                      <Plus className="h-3.5 w-3.5" />
                      Tarefa Pergunta (Quiz)
                    </button>
                  </div>
                </div>

                <div className="space-y-3">
                  {tasksList.map((task, idx) => (
                    <div
                      key={task.id || idx}
                      className="space-y-2.5 rounded-xl border border-[var(--line)] bg-[var(--bg)] p-3"
                    >
                      <div className="flex flex-wrap items-center gap-2">
                        <input
                          type="text"
                          value={task.title}
                          onChange={(e) => {
                            const next = [...tasksList];
                            next[idx] = { ...task, title: e.target.value };
                            setTasksList(next);
                          }}
                          placeholder={`Título da tarefa / pergunta ${idx + 1}...`}
                          className="min-w-[200px] flex-1 rounded-lg border border-[var(--line)] bg-[var(--surface)] px-3 py-1.5 text-xs font-semibold text-[var(--ink)]"
                        />
                        <label className="flex items-center gap-1 text-[11px] font-semibold text-amber-400">
                          XP:
                          <input
                            type="number"
                            min={0}
                            max={500}
                            step={5}
                            value={task.xp}
                            onChange={(e) => {
                              const next = [...tasksList];
                              next[idx] = { ...task, xp: Math.max(0, Number(e.target.value) || 0) };
                              setTasksList(next);
                            }}
                            className="w-16 rounded-lg border border-[var(--line)] bg-[var(--surface)] px-2 py-1 text-xs text-[var(--ink)]"
                          />
                        </label>
                        <button
                          type="button"
                          onClick={() => {
                            const next = [...tasksList];
                            if (task.options.length > 0) {
                              next[idx] = { ...task, kind: 'check', options: [], correct_index: null };
                            } else {
                              next[idx] = { ...task, kind: 'quiz', options: ['', '', '', ''], correct_index: 0 };
                            }
                            setTasksList(next);
                          }}
                          className="rounded-lg border border-[var(--line)] bg-[var(--surface)] px-2 py-1 text-[11px] font-medium text-[var(--muted)] hover:border-[var(--accent)] hover:text-[var(--ink)]"
                        >
                          {task.options.length > 0 ? 'Converter em simples' : '+ Opções Quiz'}
                        </button>
                        <button
                          type="button"
                          onClick={() => setTasksList((prev) => prev.filter((_, i) => i !== idx))}
                          className="rounded-lg p-1.5 text-[var(--muted)] hover:text-[var(--danger)]"
                        >
                          <Trash2 className="h-4 w-4" />
                        </button>
                      </div>

                      <input
                        type="text"
                        value={task.subtitle}
                        onChange={(e) => {
                          const next = [...tasksList];
                          next[idx] = { ...task, subtitle: e.target.value };
                          setTasksList(next);
                        }}
                        placeholder="Subtítulo curto exibido no card da tarefa (opcional)"
                        className="w-full rounded-lg border border-[var(--line)] bg-[var(--surface)] px-3 py-1 text-xs text-[var(--ink)]"
                      />

                      {task.options.length > 0 && (
                        <div className="space-y-1.5 rounded-lg border border-[var(--line)] bg-[var(--surface-muted)]/30 p-2.5">
                          <span className="block text-[10px] font-bold tracking-wider text-[var(--muted)] uppercase">
                            Opções de resposta (selecione a bolinha da opção correta)
                          </span>
                          {task.options.map((opt, oIdx) => (
                            <div key={oIdx} className="flex items-center gap-2">
                              <input
                                type="radio"
                                name={`correct-${task.id || idx}`}
                                checked={task.correct_index === oIdx}
                                onChange={() => {
                                  const next = [...tasksList];
                                  next[idx] = { ...task, correct_index: oIdx };
                                  setTasksList(next);
                                }}
                                title="Marcar como resposta recomendada/correta"
                                className="h-3.5 w-3.5 accent-[var(--accent)]"
                              />
                              <input
                                type="text"
                                value={opt}
                                onChange={(e) => {
                                  const nextOpts = [...task.options];
                                  nextOpts[oIdx] = e.target.value;
                                  const next = [...tasksList];
                                  next[idx] = { ...task, options: nextOpts };
                                  setTasksList(next);
                                }}
                                placeholder={`Opção ${oIdx + 1}...`}
                                className="flex-1 rounded-lg border border-[var(--line)] bg-[var(--surface)] px-2.5 py-1 text-xs text-[var(--ink)]"
                              />
                              {task.options.length > 2 && (
                                <button
                                  type="button"
                                  onClick={() => {
                                    const nextOpts = task.options.filter((_, oi) => oi !== oIdx);
                                    const next = [...tasksList];
                                    next[idx] = { ...task, options: nextOpts, correct_index: 0 };
                                    setTasksList(next);
                                  }}
                                  className="text-xs text-[var(--muted)] hover:text-[var(--danger)]"
                                >
                                  ×
                                </button>
                              )}
                            </div>
                          ))}
                          <button
                            type="button"
                            onClick={() => {
                              const next = [...tasksList];
                              next[idx] = { ...task, options: [...task.options, ''] };
                              setTasksList(next);
                            }}
                            className="text-[11px] font-semibold text-[var(--accent)] hover:underline"
                          >
                            + Adicionar opção
                          </button>
                        </div>
                      )}
                    </div>
                  ))}
                  {tasksList.length === 0 && (
                    <p className="text-xs text-[var(--muted)]">Nenhuma tarefa cadastrada.</p>
                  )}
                </div>
              </div>
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="flex flex-wrap items-center justify-between gap-3 border-t border-[var(--line)] px-6 py-4">
          <div className="flex-1">
            {uploadPercent !== null && (
              <div className="flex max-w-xs items-center gap-2.5">
                <div className="h-2 flex-1 overflow-hidden rounded-full bg-[var(--surface-muted)]">
                  <div
                    className="h-full bg-[var(--accent)] transition-all"
                    style={{ width: `${uploadPercent}%` }}
                  />
                </div>
                <span className="text-xs font-semibold text-[var(--accent)]">
                  {uploadPercent >= 100 ? 'Processando...' : `${uploadPercent}%`}
                </span>
              </div>
            )}
          </div>
          <div className="flex gap-2.5">
            <button
              type="button"
              disabled={saving}
              onClick={onClose}
              className="rounded-xl border border-[var(--line)] px-4 py-2 text-sm font-medium text-[var(--ink)] hover:bg-[var(--surface-muted)] disabled:opacity-50"
            >
              Cancelar
            </button>
            <button
              type="submit"
              disabled={saving}
              className="rounded-xl bg-[var(--accent)] px-5 py-2 text-sm font-semibold text-white hover:bg-[var(--accent-hover)] disabled:opacity-50"
            >
              {saving ? 'Salvando...' : lesson ? 'Salvar alterações' : 'Criar aula'}
            </button>
          </div>
        </div>
      </form>
    </div>
  );
}
