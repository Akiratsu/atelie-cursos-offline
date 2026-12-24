import React, { useEffect, useState } from 'react';
import { Sparkles, X } from 'lucide-react';
import { ApiError, uploadWithProgress } from '../../api/client';
import { CoverGeneratorModal } from '../../components/CoverGeneratorModal';
import { DropzoneField } from '../../components/DropzoneField';
import { useAuth } from '../../context/AuthContext';
import type { CourseSummary, Trail, TrailSection } from '../../types';

interface CourseModalProps {
  open: boolean;
  course: CourseSummary | null;
  defaultTrailId: number | null;
  trails: Trail[];
  trailSections: TrailSection[];
  onClose: () => void;
  onSaved: (courseId: number) => void;
}

export function CourseModal({
  open,
  course,
  defaultTrailId,
  trails,
  trailSections,
  onClose,
  onSaved,
}: CourseModalProps) {
  const { notify } = useAuth();
  const activeTrails = trails.filter((t) => !t.archived);

  const [title, setTitle] = useState('');
  const [trailId, setTrailId] = useState<number>(0);
  const [sectionId, setSectionId] = useState<string>('');
  const [description, setDescription] = useState('');
  const [level, setLevel] = useState('');
  const [badge, setBadge] = useState('');
  const [copilot, setCopilot] = useState('');
  const [copilotSubtitle, setCopilotSubtitle] = useState('');
  const [copilotVideoFiles, setCopilotVideoFiles] = useState<File[]>([]);
  const [removeCopilotVideo, setRemoveCopilotVideo] = useState(false);
  const [displayMode, setDisplayMode] = useState<'auto' | 'direct' | 'modules'>('auto');
  const [direct, setDirect] = useState(true);
  const [focus, setFocus] = useState<'center' | 'top' | 'bottom' | 'left' | 'right'>('center');
  const [coverAlt, setCoverAlt] = useState('');
  const [coverFiles, setCoverFiles] = useState<File[]>([]);
  const [horizontalFiles, setHorizontalFiles] = useState<File[]>([]);
  const [removeCover, setRemoveCover] = useState(false);
  const [removeHorizontal, setRemoveHorizontal] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [genTarget, setGenTarget] = useState<'vertical' | 'horizontal' | null>(null);

  useEffect(() => {
    if (!open) return;
    const initialTrail = course?.trail_id || defaultTrailId || activeTrails[0]?.id || 0;
    setTitle(course?.title || '');
    setTrailId(initialTrail);
    setSectionId(course?.trail_section_id ? String(course.trail_section_id) : '');
    setDescription(course?.description || '');
    setLevel(course?.level || '');
    setBadge(course?.badge || '');
    setCopilot(course?.copilot || '');
    setCopilotSubtitle(course?.copilot_subtitle || '');
    setCopilotVideoFiles([]);
    setRemoveCopilotVideo(false);
    setDisplayMode(course?.display_mode || 'auto');
    setDirect(course ? course.direct : true);
    setFocus(course?.cover_focus || 'center');
    setCoverAlt(course?.cover_alt || '');
    setCoverFiles([]);
    setHorizontalFiles([]);
    setRemoveCover(false);
    setRemoveHorizontal(false);
    setError('');
  }, [open, course, defaultTrailId]);

  if (!open) return null;

  const availableSections = trailSections.filter((s) => s.trail_id === trailId);

  const verticalPreview = coverFiles[0]
    ? URL.createObjectURL(coverFiles[0])
    : !removeCover && course?.cover_url
      ? course.cover_url
      : null;

  const horizontalPreview = horizontalFiles[0]
    ? URL.createObjectURL(horizontalFiles[0])
    : !removeHorizontal && course?.horizontal_cover_url
      ? course.horizontal_cover_url
      : null;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    setSaving(true);
    try {
      const form = new FormData();
      form.set('title', title.trim());
      form.set('trail_id', String(trailId));
      form.set('trail_section_id', sectionId);
      form.set('description', description.trim());
      form.set('level', level);
      form.set('badge', badge.trim());
      form.set('copilot', copilot);
      form.set('copilot_subtitle', copilotSubtitle.trim());
      form.set('display_mode', displayMode);
      form.set('direct', displayMode === 'modules' ? '0' : direct ? '1' : '0');
      form.set('focus', focus);
      form.set('cover_alt', coverAlt.trim());
      if (coverFiles[0]) form.set('cover', coverFiles[0]);
      if (horizontalFiles[0]) form.set('horizontal_cover', horizontalFiles[0]);
      if (copilotVideoFiles[0]) form.set('copilot_video', copilotVideoFiles[0]);
      if (removeCover) form.set('remove_cover', '1');
      if (removeHorizontal) form.set('remove_horizontal', '1');
      if (removeCopilotVideo) form.set('remove_copilot_video', '1');

      const res = await uploadWithProgress<{ id: number }>(
        course ? `/api/admin/courses/${course.id}` : '/api/admin/courses',
        course ? 'PATCH' : 'POST',
        form,
      );
      notify(course ? 'Curso atualizado!' : 'Curso criado!', 'success');
      onSaved(res.id);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Erro ao salvar curso.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4 backdrop-blur-xs">
      <div className="max-h-[92vh] w-full max-w-3xl overflow-y-auto rounded-2xl border border-[var(--line)] bg-[var(--surface)] p-6 shadow-2xl">
        <div className="mb-5 flex items-center justify-between">
          <h2 className="text-xl font-bold text-[var(--ink)]">
            {course ? `Editar Curso: ${course.title}` : 'Novo Curso'}
          </h2>
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg p-1.5 text-[var(--muted)] hover:bg-[var(--surface-muted)]"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        {error && (
          <div className="mb-4 rounded-xl border border-red-500/40 bg-red-500/10 px-4 py-2.5 text-sm text-[var(--danger)]">
            {error}
          </div>
        )}

        <form onSubmit={handleSubmit} className="space-y-4">
          <div className="grid gap-4 sm:grid-cols-2">
            <label className="block space-y-1 sm:col-span-2">
              <span className="text-xs font-semibold uppercase tracking-wide text-[var(--muted)]">
                Título do curso *
              </span>
              <input
                type="text"
                required
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                placeholder="Ex: Fundamentos de Agentes IA"
                className="w-full rounded-xl border border-[var(--line)] bg-[var(--bg)] px-3.5 py-2 text-sm text-[var(--ink)] outline-none focus:border-[var(--accent)]"
              />
            </label>

            <label className="block space-y-1">
              <span className="text-xs font-semibold uppercase tracking-wide text-[var(--muted)]">
                Trilha *
              </span>
              <select
                required
                value={trailId}
                onChange={(e) => {
                  setTrailId(Number(e.target.value));
                  setSectionId('');
                }}
                className="w-full rounded-xl border border-[var(--line)] bg-[var(--bg)] px-3.5 py-2 text-sm text-[var(--ink)] outline-none focus:border-[var(--accent)]"
              >
                {activeTrails.map((t) => (
                  <option key={t.id} value={t.id}>
                    {t.kind === 'trilha' ? `🧭 Trilha Guiada: ${t.title}` : `${t.formation_title} / ${t.title}`}
                  </option>
                ))}
              </select>
            </label>

            <label className="block space-y-1">
              <span className="text-xs font-semibold uppercase tracking-wide text-[var(--muted)]">
                Seção da trilha
              </span>
              <select
                value={sectionId}
                onChange={(e) => setSectionId(e.target.value)}
                className="w-full rounded-xl border border-[var(--line)] bg-[var(--bg)] px-3.5 py-2 text-sm text-[var(--ink)] outline-none focus:border-[var(--accent)]"
              >
                <option value="">Direto na trilha</option>
                {availableSections.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.title}
                  </option>
                ))}
              </select>
            </label>
          </div>

          <label className="block space-y-1">
            <span className="text-xs font-semibold uppercase tracking-wide text-[var(--muted)]">
              Descrição do curso
            </span>
            <textarea
              rows={2}
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              className="w-full rounded-xl border border-[var(--line)] bg-[var(--bg)] px-3.5 py-2 text-sm text-[var(--ink)] outline-none focus:border-[var(--accent)]"
            />
          </label>

          <div className="grid gap-4 sm:grid-cols-2">
            <label className="block space-y-1">
              <span className="text-xs font-semibold uppercase tracking-wide text-[var(--muted)]">
                Nível do curso (badge no card)
              </span>
              <select
                value={level}
                onChange={(e) => setLevel(e.target.value)}
                className="w-full rounded-xl border border-[var(--line)] bg-[var(--bg)] px-3.5 py-2 text-sm text-[var(--ink)] outline-none focus:border-[var(--accent)]"
              >
                <option value="">Sem tag de nível</option>
                <option value="Iniciante">Iniciante</option>
                <option value="Intermediário">Intermediário</option>
                <option value="Avançado">Avançado</option>
              </select>
            </label>
            <label className="block space-y-1">
              <span className="text-xs font-semibold uppercase tracking-wide text-[var(--muted)]">
                Tag / Ferramenta (opcional)
              </span>
              <input
                type="text"
                value={badge}
                onChange={(e) => setBadge(e.target.value)}
                placeholder="Ex: LANÇAMENTO, MCP, Claude Code"
                className="w-full rounded-xl border border-[var(--line)] bg-[var(--bg)] px-3.5 py-2 text-sm text-[var(--ink)] outline-none focus:border-[var(--accent)]"
              />
            </label>
          </div>

          <div className="space-y-3 rounded-2xl border border-[var(--line)] bg-[var(--bg)] p-4">
            <p className="text-xs font-bold uppercase tracking-wider text-[var(--accent)]">
              Copiloto IA do Curso (Modal Copiar para a IA)
            </p>
            <label className="block space-y-1">
              <span className="text-xs font-semibold text-[var(--muted)]">
                Subtítulo / Entregável (aparece no topo do modal)
              </span>
              <input
                type="text"
                value={copilotSubtitle}
                onChange={(e) => setCopilotSubtitle(e.target.value)}
                placeholder="Ex: Um servidor MCP conectado ao seu projeto com login e 7 ferramentas..."
                className="w-full rounded-xl border border-[var(--line)] bg-[var(--surface)] px-3.5 py-2 text-sm text-[var(--ink)] outline-none focus:border-[var(--accent)]"
              />
            </label>
            <label className="block space-y-1">
              <span className="text-xs font-semibold text-[var(--muted)]">
                Prompt completo do Copiloto IA
              </span>
              <textarea
                rows={4}
                value={copilot}
                onChange={(e) => setCopilot(e.target.value)}
                placeholder="Cole o prompt estruturado que o aluno copia para a IA..."
                className="w-full rounded-xl border border-[var(--line)] bg-[var(--surface)] px-3.5 py-2 font-mono text-xs text-[var(--ink)] outline-none focus:border-[var(--accent)]"
              />
            </label>
            <DropzoneField
              label="Vídeo explicativo do Copiloto (opcional)"
              hint="MP4 ou WebM exibido ao expandir 'Veja o vídeo explicando como usar o Copiloto'"
              accept="video/*,.mp4,.webm,.mov"
              files={copilotVideoFiles}
              onFilesChange={(f) => {
                setCopilotVideoFiles(f);
                if (f.length) setRemoveCopilotVideo(false);
              }}
            />
            {course?.has_copilot_video && (
              <label className="flex items-center gap-2 text-xs text-[var(--muted)]">
                <input
                  type="checkbox"
                  checked={removeCopilotVideo}
                  onChange={(e) => setRemoveCopilotVideo(e.target.checked)}
                />
                Remover vídeo atual do Copiloto
              </label>
            )}
          </div>

          <div className="grid gap-4 sm:grid-cols-2">
            <div className="space-y-2">
              <div className="flex items-center justify-between">
                <span className="text-xs font-semibold text-[var(--muted)]">Capa Vertical</span>
                <button
                  type="button"
                  onClick={() => setGenTarget('vertical')}
                  className="inline-flex items-center gap-1 rounded-lg bg-[var(--accent-soft)] px-2 py-0.5 text-[11px] font-semibold text-[var(--accent)] hover:bg-[var(--accent)] hover:text-white"
                >
                  <Sparkles className="h-3 w-3" /> Gerar com IA
                </button>
              </div>
              <DropzoneField
                label="Capa Vertical (607 × 1080 px)"
                hint="Cartão do carrossel na biblioteca"
                accept="image/jpeg,image/png,image/webp"
                files={coverFiles}
                onFilesChange={(f) => {
                  setCoverFiles(f);
                  if (f.length) setRemoveCover(false);
                }}
              />
              {verticalPreview && (
                <img
                  src={verticalPreview}
                  alt="Prévia vertical"
                  style={{ objectPosition: focus }}
                  className="mx-auto aspect-[607/1080] w-36 rounded-xl border border-[var(--line)] object-cover"
                />
              )}
              {course?.has_cover && (
                <label className="flex items-center gap-2 text-xs text-[var(--muted)]">
                  <input
                    type="checkbox"
                    checked={removeCover}
                    onChange={(e) => setRemoveCover(e.target.checked)}
                  />
                  Remover capa vertical
                </label>
              )}
            </div>

            <div className="space-y-2">
              <div className="flex items-center justify-between">
                <span className="text-xs font-semibold text-[var(--muted)]">Capa Horizontal</span>
                <button
                  type="button"
                  onClick={() => setGenTarget('horizontal')}
                  className="inline-flex items-center gap-1 rounded-lg bg-[var(--accent-soft)] px-2 py-0.5 text-[11px] font-semibold text-[var(--accent)] hover:bg-[var(--accent)] hover:text-white"
                >
                  <Sparkles className="h-3 w-3" /> Gerar com IA
                </button>
              </div>
              <DropzoneField
                label="Capa Horizontal (1080 × 607 px)"
                hint="Banner na visão do curso"
                accept="image/jpeg,image/png,image/webp"
                files={horizontalFiles}
                onFilesChange={(f) => {
                  setHorizontalFiles(f);
                  if (f.length) setRemoveHorizontal(false);
                }}
              />
              {horizontalPreview && (
                <img
                  src={horizontalPreview}
                  alt="Prévia horizontal"
                  style={{ objectPosition: focus }}
                  className="aspect-video w-full rounded-xl border border-[var(--line)] object-cover"
                />
              )}
              {course?.has_horizontal_cover && (
                <label className="flex items-center gap-2 text-xs text-[var(--muted)]">
                  <input
                    type="checkbox"
                    checked={removeHorizontal}
                    onChange={(e) => setRemoveHorizontal(e.target.checked)}
                  />
                  Remover capa horizontal
                </label>
              )}
            </div>
          </div>

          <div className="grid gap-4 sm:grid-cols-2">
            <label className="block space-y-1">
              <span className="text-xs font-semibold uppercase tracking-wide text-[var(--muted)]">
                Enquadramento do recorte
              </span>
              <select
                value={focus}
                onChange={(e) => setFocus(e.target.value as typeof focus)}
                className="w-full rounded-xl border border-[var(--line)] bg-[var(--bg)] px-3.5 py-2 text-sm text-[var(--ink)] outline-none focus:border-[var(--accent)]"
              >
                <option value="center">Centro</option>
                <option value="top">Topo</option>
                <option value="bottom">Base</option>
                <option value="left">Esquerda</option>
                <option value="right">Direita</option>
              </select>
            </label>

            <label className="block space-y-1">
              <span className="text-xs font-semibold uppercase tracking-wide text-[var(--muted)]">
                Texto alternativo da capa
              </span>
              <input
                type="text"
                value={coverAlt}
                onChange={(e) => setCoverAlt(e.target.value)}
                className="w-full rounded-xl border border-[var(--line)] bg-[var(--bg)] px-3.5 py-2 text-sm text-[var(--ink)] outline-none focus:border-[var(--accent)]"
              />
            </label>
          </div>

          <div className="grid gap-4 sm:grid-cols-2">
            <label className="block space-y-1">
              <span className="text-xs font-semibold uppercase tracking-wide text-[var(--muted)]">
                Fluxo de Abertura do Curso
              </span>
              <select
                value={displayMode}
                onChange={(e) => setDisplayMode(e.target.value as 'auto' | 'direct' | 'modules')}
                className="w-full rounded-xl border border-[var(--line)] bg-[var(--bg)] px-3.5 py-2 text-sm text-[var(--ink)] outline-none focus:border-[var(--accent)]"
              >
                <option value="auto">Automático (1 sessão = direto nas aulas; 2+ sessões = aba de Sessões)</option>
                <option value="direct">Sempre abrir direto nas aulas</option>
                <option value="modules">Sempre abrir aba de Sessões</option>
              </select>
            </label>

            <label className="flex items-center gap-2.5 pt-5 text-sm text-[var(--ink)]">
              <input
                type="checkbox"
                checked={direct}
                onChange={(e) => setDirect(e.target.checked)}
                className="h-4 w-4 accent-[var(--accent)]"
              />
              Retomar última aula automaticamente
            </label>
          </div>

          <div className="flex justify-end gap-2.5 pt-2">
            <button
              type="button"
              onClick={onClose}
              className="rounded-xl border border-[var(--line)] px-4 py-2 text-sm font-medium text-[var(--ink)] hover:bg-[var(--surface-muted)]"
            >
              Cancelar
            </button>
            <button
              type="submit"
              disabled={saving}
              className="rounded-xl bg-[var(--accent)] px-5 py-2 text-sm font-semibold text-white hover:bg-[var(--accent-hover)] disabled:opacity-50"
            >
              {saving ? 'Salvando...' : course ? 'Salvar alterações' : 'Criar curso'}
            </button>
          </div>
        </form>
      </div>

      <CoverGeneratorModal
        open={genTarget !== null}
        title={title || 'Novo Curso'}
        description={description}
        kind="course"
        targetId={course?.id ?? null}
        orientation={genTarget === 'vertical' ? 'portrait' : 'landscape'}
        onClose={() => setGenTarget(null)}
        onApplyFile={(file) => {
          if (genTarget === 'vertical') {
            setCoverFiles([file]);
            setRemoveCover(false);
          } else {
            setHorizontalFiles([file]);
            setRemoveHorizontal(false);
          }
        }}
      />
    </div>
  );
}
