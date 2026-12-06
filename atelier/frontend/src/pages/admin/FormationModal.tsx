import React, { useEffect, useState } from 'react';
import { Sparkles, X } from 'lucide-react';
import { ApiError, uploadWithProgress } from '../../api/client';
import { CoverGeneratorModal } from '../../components/CoverGeneratorModal';
import { DropzoneField } from '../../components/DropzoneField';
import { useAuth } from '../../context/AuthContext';
import type { Formation } from '../../types';

interface FormationModalProps {
  open: boolean;
  formation: Formation | null;
  onClose: () => void;
  onSaved: (formationId: number) => void;
}

export function FormationModal({ open, formation, onClose, onSaved }: FormationModalProps) {
  const { notify } = useAuth();
  const [title, setTitle] = useState('');
  const [category, setCategory] = useState<'formacao' | 'especializacao' | 'trilha'>('formacao');
  const [description, setDescription] = useState('');
  const [coverAlt, setCoverAlt] = useState('');
  const [coverFiles, setCoverFiles] = useState<File[]>([]);
  const [mobileFiles, setMobileFiles] = useState<File[]>([]);
  const [removeCover, setRemoveCover] = useState(false);
  const [removeMobile, setRemoveMobile] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [genTarget, setGenTarget] = useState<'desktop' | 'mobile' | null>(null);

  useEffect(() => {
    if (!open) return;
    setTitle(formation?.title || '');
    setCategory(formation?.category || 'formacao');
    setDescription(formation?.description || '');
    setCoverAlt(formation?.cover_alt || '');
    setCoverFiles([]);
    setMobileFiles([]);
    setRemoveCover(false);
    setRemoveMobile(false);
    setError('');
  }, [open, formation]);

  if (!open) return null;

  const desktopPreview = coverFiles[0]
    ? URL.createObjectURL(coverFiles[0])
    : !removeCover && formation?.cover_url
      ? formation.cover_url
      : null;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    setSaving(true);
    try {
      const form = new FormData();
      form.set('title', title.trim());
      form.set('category', category);
      form.set('description', description.trim());
      form.set('cover_alt', coverAlt.trim());
      if (coverFiles[0]) form.set('formation_cover', coverFiles[0]);
      if (mobileFiles[0]) form.set('formation_mobile', mobileFiles[0]);
      if (removeCover) form.set('remove_cover', '1');
      if (removeMobile) form.set('remove_mobile', '1');

      const res = await uploadWithProgress<{ id: number }>(
        formation ? `/api/admin/formations/${formation.id}` : '/api/admin/formations',
        formation ? 'PATCH' : 'POST',
        form,
      );
      notify(formation ? 'Categoria atualizada.' : 'Categoria criada!', 'success');
      window.dispatchEvent(new Event('atelie:formations-changed'));
      onSaved(res.id);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Erro ao salvar formação.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4 backdrop-blur-xs">
      <div className="max-h-[92vh] w-full max-w-2xl overflow-y-auto rounded-2xl border border-[var(--line)] bg-[var(--surface)] p-6 shadow-2xl">
        <div className="mb-5 flex items-center justify-between">
          <h2 className="text-xl font-bold text-[var(--ink)]">
            {formation ? 'Editar Formação' : 'Nova Formação'}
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
            <label className="block space-y-1">
              <span className="text-xs font-semibold uppercase tracking-wide text-[var(--muted)]">
                Nome da formação *
              </span>
              <input
                type="text"
                required
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                placeholder="Ex: Formação Vibe Code"
                className="w-full rounded-xl border border-[var(--line)] bg-[var(--bg)] px-3.5 py-2 text-sm text-[var(--ink)] outline-none focus:border-[var(--accent)]"
              />
            </label>

            <label className="block space-y-1">
              <span className="text-xs font-semibold uppercase tracking-wide text-[var(--muted)]">
                Categoria do conteúdo
              </span>
              <select
                value={category}
                onChange={(e) =>
                  setCategory(e.target.value as 'formacao' | 'especializacao' | 'trilha')
                }
                className="w-full rounded-xl border border-[var(--line)] bg-[var(--bg)] px-3.5 py-2 text-sm text-[var(--ink)] outline-none focus:border-[var(--accent)]"
              >
                <option value="formacao">Formação</option>
                <option value="especializacao">Especialização</option>
                <option value="trilha">Trilha</option>
              </select>
            </label>
          </div>

          <label className="block space-y-1">
            <span className="text-xs font-semibold uppercase tracking-wide text-[var(--muted)]">
              Descrição para o catálogo
            </span>
            <textarea
              rows={2}
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              placeholder="Resumo do que o aluno vai aprender..."
              className="w-full rounded-xl border border-[var(--line)] bg-[var(--bg)] px-3.5 py-2 text-sm text-[var(--ink)] outline-none focus:border-[var(--accent)]"
            />
          </label>

          <div className="grid gap-4 sm:grid-cols-2">
            <div className="space-y-2">
              <div className="flex items-center justify-between">
                <span className="text-xs font-semibold text-[var(--muted)]">Capa Desktop</span>
                <button
                  type="button"
                  onClick={() => setGenTarget('desktop')}
                  className="inline-flex items-center gap-1 rounded-lg bg-[var(--accent-soft)] px-2 py-0.5 text-[11px] font-semibold text-[var(--accent)] hover:bg-[var(--accent)] hover:text-white"
                >
                  <Sparkles className="h-3 w-3" /> Gerar com IA
                </button>
              </div>
              <DropzoneField
                label="Capa Desktop (1080 × 607 px)"
                hint="JPEG, PNG ou WebP"
                accept="image/jpeg,image/png,image/webp"
                files={coverFiles}
                onFilesChange={(f) => {
                  setCoverFiles(f);
                  if (f.length) setRemoveCover(false);
                }}
              />
              {desktopPreview && (
                <img
                  src={desktopPreview}
                  alt="Prévia desktop"
                  className="aspect-video w-full rounded-xl border border-[var(--line)] object-cover"
                />
              )}
              {formation?.has_cover && (
                <label className="flex items-center gap-2 text-xs text-[var(--muted)]">
                  <input
                    type="checkbox"
                    checked={removeCover}
                    onChange={(e) => setRemoveCover(e.target.checked)}
                  />
                  Remover capa desktop atual
                </label>
              )}
            </div>

            <div className="space-y-2">
              <div className="flex items-center justify-between">
                <span className="text-xs font-semibold text-[var(--muted)]">Capa Celular</span>
                <button
                  type="button"
                  onClick={() => setGenTarget('mobile')}
                  className="inline-flex items-center gap-1 rounded-lg bg-[var(--accent-soft)] px-2 py-0.5 text-[11px] font-semibold text-[var(--accent)] hover:bg-[var(--accent)] hover:text-white"
                >
                  <Sparkles className="h-3 w-3" /> Gerar com IA
                </button>
              </div>
              <DropzoneField
                label="Capa Celular (607 × 1080 px, opcional)"
                hint="Recorte automático se omitida"
                accept="image/jpeg,image/png,image/webp"
                files={mobileFiles}
                onFilesChange={(f) => {
                  setMobileFiles(f);
                  if (f.length) setRemoveMobile(false);
                }}
              />
              {formation?.has_mobile_cover && (
                <label className="flex items-center gap-2 text-xs text-[var(--muted)]">
                  <input
                    type="checkbox"
                    checked={removeMobile}
                    onChange={(e) => setRemoveMobile(e.target.checked)}
                  />
                  Remover capa celular atual
                </label>
              )}
            </div>
          </div>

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
              {saving ? 'Salvando...' : formation ? 'Salvar alterações' : 'Criar formação'}
            </button>
          </div>
        </form>
      </div>

      <CoverGeneratorModal
        open={genTarget !== null}
        title={title || 'Nova Formação'}
        description={description}
        kind="formation"
        orientation={genTarget === 'mobile' ? 'portrait' : 'landscape'}
        onClose={() => setGenTarget(null)}
        onApplyFile={(file) => {
          if (genTarget === 'mobile') {
            setMobileFiles([file]);
            setRemoveMobile(false);
          } else {
            setCoverFiles([file]);
            setRemoveCover(false);
          }
        }}
      />
    </div>
  );
}
