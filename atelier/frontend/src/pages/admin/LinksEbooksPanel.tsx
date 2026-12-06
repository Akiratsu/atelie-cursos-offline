import React, { useCallback, useEffect, useState } from 'react';
import {
  ArrowDown,
  ArrowUp,
  BookOpen,
  CheckCircle2,
  Edit3,
  ExternalLink,
  Eye,
  EyeOff,
  Link2,
  Plus,
  Trash2,
} from 'lucide-react';
import { ApiError, apiFetch, uploadWithProgress } from '../../api/client';
import { ConfirmDialog } from '../../components/ConfirmDialog';
import { DropzoneField } from '../../components/DropzoneField';
import { useAuth } from '../../context/AuthContext';
import type { PlatformResource } from '../../types';
import { formatBytes } from '../../utils/format';

const ICON_OPTIONS = [
  { value: 'sparkles', label: '✨ Destaque / Comunidade' },
  { value: 'book', label: '📚 E-books / Leitura' },
  { value: 'gift', label: '🎁 Benefícios / Bônus' },
  { value: 'award', label: '🏆 Certificações' },
  { value: 'help', label: '❓ Suporte / Ajuda' },
  { value: 'message', label: '💬 Grupo / WhatsApp' },
  { value: 'link', label: '🔗 Link Externo / Ferramenta' },
];

export function LinksEbooksPanel() {
  const { notify } = useAuth();
  const [items, setItems] = useState<PlatformResource[]>([]);
  const [loading, setLoading] = useState(true);

  const [kind, setKind] = useState<'link' | 'ebook'>('link');
  const [editingId, setEditingId] = useState<number | null>(null);
  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  const [url, setUrl] = useState('');
  const [icon, setIcon] = useState('sparkles');
  const [showInMenu, setShowInMenu] = useState(true);
  const [files, setFiles] = useState<File[]>([]);
  const [saving, setSaving] = useState(false);
  const [confirmTarget, setConfirmTarget] = useState<PlatformResource | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const res = await apiFetch<{ items: PlatformResource[] }>('/api/admin/platform-resources');
      setItems(res.items);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const resetForm = (nextKind?: 'link' | 'ebook') => {
    setEditingId(null);
    const resolved = nextKind || kind;
    setKind(resolved);
    setTitle('');
    setDescription('');
    setUrl('');
    setIcon(resolved === 'ebook' ? 'book' : 'sparkles');
    setShowInMenu(true);
    setFiles([]);
  };

  const startEdit = (item: PlatformResource) => {
    setEditingId(item.id);
    setKind(item.kind);
    setTitle(item.title);
    setDescription(item.description);
    setUrl(item.url);
    setIcon(item.icon || (item.kind === 'ebook' ? 'book' : 'sparkles'));
    setShowInMenu(item.show_in_menu);
    setFiles([]);
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!title.trim()) return;
    setSaving(true);
    try {
      const form = new FormData();
      form.set('kind', kind);
      form.set('title', title.trim());
      form.set('description', description.trim());
      form.set('url', url.trim());
      form.set('icon', icon);
      form.set('show_in_menu', showInMenu ? '1' : '0');
      if (files[0]) form.set('file', files[0]);

      await uploadWithProgress(
        editingId ? `/api/admin/platform-resources/${editingId}` : '/api/admin/platform-resources',
        editingId ? 'PATCH' : 'POST',
        form,
      );
      notify(editingId ? 'Recurso atualizado!' : 'Item adicionado ao menu/acervo!', 'success');
      resetForm();
      window.dispatchEvent(new Event('atelie:platform-resources-changed'));
      await load();
    } catch (err) {
      notify(err instanceof ApiError ? err.message : 'Erro ao salvar recurso.', 'error');
    } finally {
      setSaving(false);
    }
  };

  const handleMove = async (index: number, delta: -1 | 1) => {
    const targetIdx = index + delta;
    if (targetIdx < 0 || targetIdx >= items.length) return;
    const reordered = [...items];
    [reordered[index], reordered[targetIdx]] = [reordered[targetIdx], reordered[index]];
    setItems(reordered);
    await apiFetch('/api/admin/platform-resources/reorder', {
      method: 'POST',
      body: JSON.stringify({ ordered_ids: reordered.map((i) => i.id) }),
    });
    window.dispatchEvent(new Event('atelie:platform-resources-changed'));
  };

  const handleToggleMenu = async (item: PlatformResource) => {
    await apiFetch(`/api/admin/platform-resources/${item.id}`, {
      method: 'PATCH',
      body: JSON.stringify({ show_in_menu: !item.show_in_menu }),
    });
    window.dispatchEvent(new Event('atelie:platform-resources-changed'));
    await load();
  };

  const handleDelete = async () => {
    if (!confirmTarget) return;
    await apiFetch(`/api/admin/platform-resources/${confirmTarget.id}`, { method: 'DELETE' });
    setConfirmTarget(null);
    notify('Item removido.', 'info');
    window.dispatchEvent(new Event('atelie:platform-resources-changed'));
    await load();
  };

  return (
    <div className="space-y-6">
      {/* Header Banner */}
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-[var(--line)] bg-[var(--surface)] p-5">
        <div>
          <h2 className="text-lg font-bold text-[var(--ink)]">
            Links do Menu Lateral &amp; Biblioteca de E-books
          </h2>
          <p className="text-xs text-[var(--muted)]">
            Configure atalhos no menu lateral / dropdown <strong>Links</strong> (ex: WhatsApp, Benefícios, Certificações, Suporte) e envie E-books / PDFs para a página <strong>/ebooks</strong>.
          </p>
        </div>
      </div>

      {/* Form */}
      <form
        onSubmit={handleSubmit}
        className="space-y-4 rounded-2xl border border-[var(--line)] bg-[var(--surface)] p-5"
      >
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex gap-1.5 rounded-xl border border-[var(--line)] bg-[var(--bg)] p-1">
            <button
              type="button"
              onClick={() => {
                setKind('link');
                setIcon('sparkles');
              }}
              className={`inline-flex items-center gap-1.5 rounded-lg px-3.5 py-1.5 text-xs font-semibold transition ${
                kind === 'link'
                  ? 'bg-[var(--accent)] text-white'
                  : 'text-[var(--muted)] hover:text-[var(--ink)]'
              }`}
            >
              <Link2 className="h-3.5 w-3.5" />
              Link de Menu / Ferramenta
            </button>
            <button
              type="button"
              onClick={() => {
                setKind('ebook');
                setIcon('book');
              }}
              className={`inline-flex items-center gap-1.5 rounded-lg px-3.5 py-1.5 text-xs font-semibold transition ${
                kind === 'ebook'
                  ? 'bg-[var(--accent)] text-white'
                  : 'text-[var(--muted)] hover:text-[var(--ink)]'
              }`}
            >
              <BookOpen className="h-3.5 w-3.5" />
              E-book / Material PDF
            </button>
          </div>

          {editingId && (
            <button
              type="button"
              onClick={() => resetForm()}
              className="text-xs font-semibold text-[var(--muted)] hover:text-[var(--ink)]"
            >
              Cancelar edição e criar novo
            </button>
          )}
        </div>

        <div className="grid gap-4 sm:grid-cols-2">
          <label className="block space-y-1">
            <span className="text-xs font-semibold uppercase text-[var(--muted)]">
              Título *
            </span>
            <input
              type="text"
              required
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder={
                kind === 'ebook'
                  ? 'Ex: Guia Definitivo de Vibe Coding (PDF)'
                  : 'Ex: Grupo de Avisos no WhatsApp / Suporte'
              }
              className="w-full rounded-xl border border-[var(--line)] bg-[var(--bg)] px-3.5 py-2 text-sm text-[var(--ink)] outline-none focus:border-[var(--accent)]"
            />
          </label>

          <label className="block space-y-1">
            <span className="text-xs font-semibold uppercase text-[var(--muted)]">
              Ícone no menu
            </span>
            <select
              value={icon}
              onChange={(e) => setIcon(e.target.value)}
              className="w-full rounded-xl border border-[var(--line)] bg-[var(--bg)] px-3.5 py-2 text-sm text-[var(--ink)] outline-none focus:border-[var(--accent)]"
            >
              {ICON_OPTIONS.map((opt) => (
                <option key={opt.value} value={opt.value}>
                  {opt.label}
                </option>
              ))}
            </select>
          </label>

          <label className="block space-y-1 sm:col-span-2">
            <span className="text-xs font-semibold uppercase text-[var(--muted)]">
              {kind === 'ebook'
                ? 'URL externa (opcional caso você envie o arquivo abaixo)'
                : 'URL do link (https://... ou rota interna /ebooks, /agenda, /perfil)'}
            </span>
            <input
              type="text"
              value={url}
              onChange={(e) => setUrl(e.target.value)}
              placeholder="https://... ou /ebooks"
              className="w-full rounded-xl border border-[var(--line)] bg-[var(--bg)] px-3.5 py-2 text-sm text-[var(--ink)] outline-none focus:border-[var(--accent)]"
            />
          </label>

          <label className="block space-y-1 sm:col-span-2">
            <span className="text-xs font-semibold uppercase text-[var(--muted)]">
              Descrição curta (exibida na página de E-books / Links)
            </span>
            <input
              type="text"
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              placeholder="Resumo do conteúdo ou finalidade do link..."
              className="w-full rounded-xl border border-[var(--line)] bg-[var(--bg)] px-3.5 py-2 text-sm text-[var(--ink)] outline-none focus:border-[var(--accent)]"
            />
          </label>
        </div>

        {kind === 'ebook' && (
          <DropzoneField
            label="Arquivo do E-book / Material Offline (PDF, EPUB, ZIP, MD, TXT)"
            hint="Fica salvo localmente na plataforma para leitura ou download sem internet"
            accept=".pdf,.epub,.zip,.md,.txt,.docx"
            files={files}
            onFilesChange={setFiles}
          />
        )}

        <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
          <label className="flex items-center gap-2 text-xs font-medium text-[var(--ink)]">
            <input
              type="checkbox"
              checked={showInMenu}
              onChange={(e) => setShowInMenu(e.target.checked)}
              className="h-4 w-4 accent-[var(--accent)]"
            />
            Exibir no menu lateral (☰) e dropdown Links do aluno
          </label>

          <button
            type="submit"
            disabled={saving}
            className="inline-flex items-center gap-1.5 rounded-xl bg-[var(--accent)] px-5 py-2 text-xs font-semibold text-white hover:bg-[var(--accent-hover)] disabled:opacity-50"
          >
            {editingId ? <CheckCircle2 className="h-4 w-4" /> : <Plus className="h-4 w-4" />}
            {saving ? 'Salvando...' : editingId ? 'Salvar alterações' : 'Adicionar'}
          </button>
        </div>
      </form>

      {/* List */}
      <div className="rounded-2xl border border-[var(--line)] bg-[var(--surface)] p-5">
        <h3 className="mb-3 text-sm font-bold text-[var(--ink)]">
          Itens Cadastrados ({items.length})
        </h3>
        {loading ? (
          <p className="text-xs text-[var(--muted)]">Carregando...</p>
        ) : items.length === 0 ? (
          <p className="py-6 text-center text-xs text-[var(--muted)]">
            Nenhum link ou e-book configurado ainda. Adicione acima para aparecer no menu lateral do aluno!
          </p>
        ) : (
          <div className="divide-y divide-[var(--line)]">
            {items.map((item, idx) => (
              <div
                key={item.id}
                className="flex flex-wrap items-center justify-between gap-3 py-3"
              >
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <span
                      className={`rounded-md px-2 py-0.5 text-[10px] font-bold uppercase ${
                        item.kind === 'ebook'
                          ? 'bg-purple-500/15 text-purple-600 dark:text-purple-300'
                          : 'bg-[var(--accent-soft)] text-[var(--accent)]'
                      }`}
                    >
                      {item.kind === 'ebook' ? 'E-book' : 'Link Menu'}
                    </span>
                    <span className="truncate text-sm font-bold text-[var(--ink)]">
                      {item.title}
                    </span>
                    {!item.show_in_menu && (
                      <span className="rounded bg-[var(--surface-muted)] px-1.5 py-0.5 text-[10px] text-[var(--muted)]">
                        Oculto do menu
                      </span>
                    )}
                  </div>
                  <p className="mt-0.5 truncate text-xs text-[var(--muted)]">
                    {item.file_name
                      ? `${item.file_name}${item.size_bytes > 0 ? ` (${formatBytes(item.size_bytes)})` : ''}`
                      : item.url}
                    {item.description ? ` — ${item.description}` : ''}
                  </p>
                </div>

                <div className="flex items-center gap-1">
                  <button
                    type="button"
                    disabled={idx === 0}
                    onClick={() => void handleMove(idx, -1)}
                    className="rounded-lg p-1.5 text-[var(--muted)] hover:bg-[var(--surface-muted)] disabled:opacity-30"
                    title="Mover para cima"
                  >
                    <ArrowUp className="h-4 w-4" />
                  </button>
                  <button
                    type="button"
                    disabled={idx === items.length - 1}
                    onClick={() => void handleMove(idx, 1)}
                    className="rounded-lg p-1.5 text-[var(--muted)] hover:bg-[var(--surface-muted)] disabled:opacity-30"
                    title="Mover para baixo"
                  >
                    <ArrowDown className="h-4 w-4" />
                  </button>
                  <button
                    type="button"
                    onClick={() => void handleToggleMenu(item)}
                    className="rounded-lg p-1.5 text-[var(--muted)] hover:bg-[var(--surface-muted)] hover:text-[var(--ink)]"
                    title={item.show_in_menu ? 'Ocultar do menu' : 'Mostrar no menu'}
                  >
                    {item.show_in_menu ? (
                      <Eye className="h-4 w-4 text-[var(--success)]" />
                    ) : (
                      <EyeOff className="h-4 w-4" />
                    )}
                  </button>
                  {(item.url || item.file_url) && (
                    <a
                      href={item.file_url || item.url}
                      target={item.url.startsWith('/') ? undefined : '_blank'}
                      rel="noopener noreferrer"
                      className="rounded-lg p-1.5 text-[var(--muted)] hover:bg-[var(--surface-muted)] hover:text-[var(--accent)]"
                      title="Abrir"
                    >
                      <ExternalLink className="h-4 w-4" />
                    </a>
                  )}
                  <button
                    type="button"
                    onClick={() => startEdit(item)}
                    className="rounded-lg p-1.5 text-[var(--muted)] hover:bg-[var(--surface-muted)] hover:text-[var(--ink)]"
                    title="Editar"
                  >
                    <Edit3 className="h-4 w-4" />
                  </button>
                  <button
                    type="button"
                    onClick={() => setConfirmTarget(item)}
                    className="rounded-lg p-1.5 text-[var(--muted)] hover:text-[var(--danger)]"
                    title="Excluir"
                  >
                    <Trash2 className="h-4 w-4" />
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>

      <ConfirmDialog
        open={confirmTarget !== null}
        title={`Excluir "${confirmTarget?.title}"?`}
        description="O item e seu arquivo (se houver) serão removidos permanentemente da plataforma."
        confirmLabel="Excluir"
        onConfirm={() => void handleDelete()}
        onCancel={() => setConfirmTarget(null)}
      />
    </div>
  );
}
