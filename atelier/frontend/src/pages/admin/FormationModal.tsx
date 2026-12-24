import React, { useEffect, useState } from 'react';
import { Edit3, Plus, Sparkles, Trash2, X } from 'lucide-react';
import { ApiError, apiFetch, uploadWithProgress } from '../../api/client';
import { CoverGeneratorModal } from '../../components/CoverGeneratorModal';
import { DropzoneField } from '../../components/DropzoneField';
import { useAuth } from '../../context/AuthContext';
import type { Formation, PortalCategory } from '../../types';

interface FormationModalProps {
  open: boolean;
  formation: Formation | null;
  categories?: PortalCategory[];
  onCategoriesChanged?: () => void;
  onClose: () => void;
  onSaved: (formationId: number) => void;
}

export function FormationModal({
  open,
  formation,
  categories = [],
  onCategoriesChanged,
  onClose,
  onSaved,
}: FormationModalProps) {
  const { notify } = useAuth();
  const [title, setTitle] = useState('');
  const [category, setCategory] = useState<string>('formacao');
  const [newCategoryLabel, setNewCategoryLabel] = useState('');
  const [addingCategory, setAddingCategory] = useState(false);
  const [showNewCat, setShowNewCat] = useState(false);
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
    setShowNewCat(false);
    setNewCategoryLabel('');
    setError('');
  }, [open, formation]);

  const handleQuickCreateCategory = async () => {
    const label = newCategoryLabel.trim();
    if (!label) return;
    setAddingCategory(true);
    try {
      const created = await apiFetch<PortalCategory>('/api/admin/categories', {
        method: 'POST',
        body: JSON.stringify({ label }),
      });
      setCategory(created.slug);
      setNewCategoryLabel('');
      setShowNewCat(false);
      notify(`Categoria "${created.label}" criada!`, 'success');
      window.dispatchEvent(new Event('atelie:formations-changed'));
      onCategoriesChanged?.();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Erro ao criar categoria.');
    } finally {
      setAddingCategory(false);
    }
  };

  const [deletingCategoryId, setDeletingCategoryId] = useState<number | null>(null);
  const [editingCatId, setEditingCatId] = useState<number | null>(null);
  const [editingCatLabel, setEditingCatLabel] = useState('');
  const [savingCatId, setSavingCatId] = useState<number | null>(null);

  const handleRenameCustomCategory = async (cat: PortalCategory) => {
    const nextLabel = editingCatLabel.trim();
    if (!nextLabel) return;
    setSavingCatId(cat.id);
    setError('');
    try {
      await apiFetch(`/api/admin/categories/${cat.id}`, {
        method: 'PATCH',
        body: JSON.stringify({ label: nextLabel }),
      });
      setEditingCatId(null);
      notify(`Categoria renomeada para "${nextLabel}".`, 'success');
      window.dispatchEvent(new Event('atelie:formations-changed'));
      onCategoriesChanged?.();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Erro ao renomear categoria.');
    } finally {
      setSavingCatId(null);
    }
  };

  const handleDeleteCustomCategory = async (cat: PortalCategory) => {
    setDeletingCategoryId(cat.id);
    setError('');
    try {
      await apiFetch(`/api/admin/categories/${cat.id}`, { method: 'DELETE' });
      if (category === cat.slug) setCategory('formacao');
      notify(`Categoria "${cat.label}" removida.`, 'success');
      window.dispatchEvent(new Event('atelie:formations-changed'));
      onCategoriesChanged?.();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Erro ao remover categoria.');
    } finally {
      setDeletingCategoryId(null);
    }
  };

  const categoryOptions: PortalCategory[] =
    categories.length > 0
      ? categories.filter((c) => c.slug !== 'trilha')
      : [
          { id: 1, slug: 'formacao', label: 'Formações', position: 1, is_system: true },
          { id: 2, slug: 'especializacao', label: 'Especializações', position: 2, is_system: true },
        ];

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
      notify(formation ? 'Formação atualizada.' : 'Formação criada!', 'success');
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

            <div className="block space-y-1">
              <div className="flex items-center justify-between">
                <span className="text-xs font-semibold uppercase tracking-wide text-[var(--muted)]">
                  Categoria do conteúdo
                </span>
                <button
                  type="button"
                  onClick={() => setShowNewCat((v) => !v)}
                  className="inline-flex items-center gap-1 text-[11px] font-semibold text-[var(--accent)] hover:underline"
                >
                  <Plus className="h-3 w-3" />
                  Nova categoria
                </button>
              </div>
              <select
                value={category}
                onChange={(e) => setCategory(e.target.value)}
                className="w-full rounded-xl border border-[var(--line)] bg-[var(--bg)] px-3.5 py-2 text-sm text-[var(--ink)] outline-none focus:border-[var(--accent)]"
              >
                {categoryOptions
                  .filter((c) => c.slug !== 'trilha' || category === 'trilha')
                  .map((c) => (
                    <option key={c.slug} value={c.slug}>
                      {c.label}
                    </option>
                  ))}
              </select>
              {showNewCat && (
                <div className="mt-1.5 flex gap-1.5">
                  <input
                    type="text"
                    value={newCategoryLabel}
                    onChange={(e) => setNewCategoryLabel(e.target.value)}
                    placeholder="Ex: Bootcamps, Prompts..."
                    className="min-w-0 flex-1 rounded-lg border border-[var(--line)] bg-[var(--bg)] px-2.5 py-1.5 text-xs text-[var(--ink)] outline-none focus:border-[var(--accent)]"
                  />
                  <button
                    type="button"
                    disabled={addingCategory || !newCategoryLabel.trim()}
                    onClick={() => void handleQuickCreateCategory()}
                    className="rounded-lg bg-[var(--accent)] px-3 py-1.5 text-xs font-semibold text-white disabled:opacity-50"
                  >
                    Criar
                  </button>
                </div>
              )}
              {categoryOptions.some((c) => !c.is_system && c.slug !== 'trilha') && (
                <div className="mt-2 flex flex-wrap items-center gap-1.5">
                  <span className="text-[11px] text-[var(--muted)]">Personalizadas:</span>
                  {categoryOptions
                    .filter((c) => !c.is_system && c.slug !== 'trilha')
                    .map((c) => (
                      <span
                        key={c.id}
                        className="inline-flex items-center gap-1 rounded-lg border border-[var(--line)] bg-[var(--bg)] px-2 py-0.5 text-[11px] font-medium text-[var(--ink)]"
                      >
                        {editingCatId === c.id ? (
                          <>
                            <input
                              type="text"
                              value={editingCatLabel}
                              onChange={(e) => setEditingCatLabel(e.target.value)}
                              className="w-28 rounded border border-[var(--accent)] bg-[var(--surface)] px-1.5 py-0.5 text-[11px] text-[var(--ink)] outline-none"
                            />
                            <button
                              type="button"
                              disabled={savingCatId === c.id || !editingCatLabel.trim()}
                              onClick={() => void handleRenameCustomCategory(c)}
                              className="rounded bg-[var(--accent)] px-1.5 py-0.5 text-[10px] font-semibold text-white disabled:opacity-50"
                            >
                              Salvar
                            </button>
                            <button
                              type="button"
                              onClick={() => setEditingCatId(null)}
                              className="rounded p-0.5 text-[var(--muted)] hover:text-[var(--ink)]"
                              title="Cancelar"
                            >
                              <X className="h-3 w-3" />
                            </button>
                          </>
                        ) : (
                          <>
                            {c.label}
                            <button
                              type="button"
                              onClick={() => {
                                setEditingCatId(c.id);
                                setEditingCatLabel(c.label);
                              }}
                              className="rounded p-0.5 text-[var(--muted)] transition hover:text-[var(--accent)]"
                              title={`Renomear categoria "${c.label}"`}
                              aria-label={`Renomear categoria ${c.label}`}
                            >
                              <Edit3 className="h-3 w-3" />
                            </button>
                            <button
                              type="button"
                              disabled={deletingCategoryId === c.id}
                              onClick={() => void handleDeleteCustomCategory(c)}
                              className="rounded p-0.5 text-[var(--danger)] transition hover:bg-red-500/15 disabled:opacity-50"
                              title={`Excluir categoria "${c.label}"`}
                              aria-label={`Excluir categoria ${c.label}`}
                            >
                              <Trash2 className="h-3 w-3" />
                            </button>
                          </>
                        )}
                      </span>
                    ))}
                </div>
              )}
            </div>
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
        targetId={formation?.id ?? null}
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
