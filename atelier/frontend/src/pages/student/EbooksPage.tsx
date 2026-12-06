import { useEffect, useState } from 'react';
import {
  BookOpen,
  Download,
  ExternalLink,
  Eye,
  FileText,
  Link2,
  Settings,
  X,
} from 'lucide-react';
import { Link } from 'react-router-dom';
import { apiFetch } from '../../api/client';
import { useAuth } from '../../context/AuthContext';
import type { PlatformResource } from '../../types';
import { formatBytes } from '../../utils/format';

export function EbooksPage() {
  const { user } = useAuth();
  const [items, setItems] = useState<PlatformResource[]>([]);
  const [loading, setLoading] = useState(true);
  const [previewItem, setPreviewItem] = useState<PlatformResource | null>(null);

  useEffect(() => {
    void apiFetch<{ items: PlatformResource[] }>('/api/student/platform-resources')
      .then((res) => setItems(res.items))
      .finally(() => setLoading(false));
  }, []);

  if (loading) {
    return (
      <div className="mx-auto max-w-6xl p-10 text-center text-sm text-[var(--muted)]">
        Carregando E-books e recursos...
      </div>
    );
  }

  const ebooks = items.filter((i) => i.kind === 'ebook');
  const links = items.filter((i) => i.kind === 'link');

  return (
    <div className="mx-auto max-w-6xl space-y-8 px-4 py-7 sm:px-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1
            className="text-2xl font-bold text-[var(--ink)] sm:text-3xl"
            style={{ fontFamily: 'var(--font-serif)' }}
          >
            E-books &amp; Recursos da Plataforma
          </h1>
          <p className="mt-1 text-sm text-[var(--muted)]">
            Materiais de apoio, guias em PDF e links úteis cadastrados no seu acervo offline.
          </p>
        </div>

        {user?.role === 'root' && (
          <Link
            to="/admin?secao=recursos"
            className="inline-flex items-center gap-1.5 rounded-xl bg-[var(--accent)] px-4 py-2 text-xs font-semibold text-white hover:bg-[var(--accent-hover)]"
          >
            <Settings className="h-4 w-4" />
            Gerenciar Links &amp; E-books
          </Link>
        )}
      </div>

      {items.length === 0 && (
        <div className="rounded-2xl border border-dashed border-[var(--line)] bg-[var(--surface)] p-12 text-center">
          <BookOpen className="mx-auto h-10 w-10 text-[var(--muted)]" />
          <h2 className="mt-3 text-base font-bold text-[var(--ink)]">
            Nenhum e-book ou link cadastrado ainda
          </h2>
          <p className="mt-1 text-xs text-[var(--muted)]">
            {user?.role === 'root'
              ? 'Acesse Admin Studio → Links & E-books para enviar PDFs ou adicionar atalhos ao menu lateral.'
              : 'Quando o administrador publicar materiais extras ou e-books, eles aparecerão aqui.'}
          </p>
          {user?.role === 'root' && (
            <Link
              to="/admin?secao=recursos"
              className="mt-4 inline-flex items-center gap-1.5 rounded-xl bg-[var(--accent)] px-4 py-2 text-xs font-semibold text-white"
            >
              Configurar agora
            </Link>
          )}
        </div>
      )}

      {ebooks.length > 0 && (
        <section className="space-y-4">
          <h2 className="flex items-center gap-2 text-sm font-bold tracking-wider text-[var(--muted)] uppercase">
            <BookOpen className="h-4 w-4 text-[var(--accent)]" />
            E-books &amp; Guias ({ebooks.length})
          </h2>

          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
            {ebooks.map((item) => (
              <article
                key={item.id}
                className="flex flex-col justify-between rounded-2xl border border-[var(--line)] bg-[var(--surface)] p-5 transition hover:border-[var(--accent)]"
              >
                <div className="space-y-2.5">
                  <div className="flex items-start justify-between gap-2">
                    <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-[var(--accent-soft)] text-[var(--accent)]">
                      <FileText className="h-5 w-5" />
                    </div>
                    {item.file_name && (
                      <span className="rounded-md bg-[var(--surface-muted)] px-2 py-0.5 text-[10px] font-bold text-[var(--muted)] uppercase">
                        {item.file_name.split('.').pop()}
                        {item.size_bytes > 0 ? ` • ${formatBytes(item.size_bytes)}` : ''}
                      </span>
                    )}
                  </div>
                  <h3 className="text-base font-bold text-[var(--ink)]">{item.title}</h3>
                  {item.description && (
                    <p className="text-xs leading-relaxed text-[var(--muted)]">
                      {item.description}
                    </p>
                  )}
                </div>

                <div className="mt-5 flex flex-wrap gap-2">
                  {item.file_url && item.is_pdf && (
                    <button
                      type="button"
                      onClick={() => setPreviewItem(item)}
                      className="inline-flex flex-1 items-center justify-center gap-1.5 rounded-xl bg-[var(--accent)] px-3 py-2 text-xs font-semibold text-white hover:bg-[var(--accent-hover)]"
                    >
                      <Eye className="h-3.5 w-3.5" />
                      Ler agora
                    </button>
                  )}
                  {item.download_url && (
                    <a
                      href={item.download_url}
                      download={item.file_name || item.title}
                      className="inline-flex flex-1 items-center justify-center gap-1.5 rounded-xl border border-[var(--line)] bg-[var(--bg)] px-3 py-2 text-xs font-semibold text-[var(--ink)] hover:border-[var(--accent)]"
                    >
                      <Download className="h-3.5 w-3.5" />
                      Baixar
                    </a>
                  )}
                  {!item.file_url && item.url && (
                    <a
                      href={item.url}
                      target={item.url.startsWith('/') ? undefined : '_blank'}
                      rel="noopener noreferrer"
                      className="inline-flex flex-1 items-center justify-center gap-1.5 rounded-xl bg-[var(--accent)] px-3 py-2 text-xs font-semibold text-white hover:bg-[var(--accent-hover)]"
                    >
                      <ExternalLink className="h-3.5 w-3.5" />
                      Acessar material
                    </a>
                  )}
                </div>
              </article>
            ))}
          </div>
        </section>
      )}

      {links.length > 0 && (
        <section className="space-y-4">
          <h2 className="flex items-center gap-2 text-sm font-bold tracking-wider text-[var(--muted)] uppercase">
            <Link2 className="h-4 w-4 text-[var(--accent)]" />
            Links &amp; Ferramentas da Plataforma ({links.length})
          </h2>

          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
            {links.map((item) => {
              const targetUrl = item.url || item.file_url || '#';
              const isInternal = targetUrl.startsWith('/');
              return isInternal ? (
                <Link
                  key={item.id}
                  to={targetUrl}
                  className="flex items-center justify-between gap-3 rounded-2xl border border-[var(--line)] bg-[var(--surface)] p-4 transition hover:border-[var(--accent)]"
                >
                  <div className="min-w-0">
                    <h3 className="truncate text-sm font-bold text-[var(--ink)]">{item.title}</h3>
                    {item.description && (
                      <p className="mt-0.5 line-clamp-1 text-xs text-[var(--muted)]">
                        {item.description}
                      </p>
                    )}
                  </div>
                  <ExternalLink className="h-4 w-4 shrink-0 text-[var(--accent)]" />
                </Link>
              ) : (
                <a
                  key={item.id}
                  href={targetUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="flex items-center justify-between gap-3 rounded-2xl border border-[var(--line)] bg-[var(--surface)] p-4 transition hover:border-[var(--accent)]"
                >
                  <div className="min-w-0">
                    <h3 className="truncate text-sm font-bold text-[var(--ink)]">{item.title}</h3>
                    {item.description && (
                      <p className="mt-0.5 line-clamp-1 text-xs text-[var(--muted)]">
                        {item.description}
                      </p>
                    )}
                  </div>
                  <ExternalLink className="h-4 w-4 shrink-0 text-[var(--accent)]" />
                </a>
              );
            })}
          </div>
        </section>
      )}

      {/* Inline PDF Reader Modal */}
      {previewItem?.file_url && (
        <div
          onClick={() => setPreviewItem(null)}
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 p-4 backdrop-blur-xs"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="flex h-[90vh] w-full max-w-5xl flex-col overflow-hidden rounded-2xl border border-[var(--line)] bg-[var(--surface)] shadow-2xl"
          >
            <div className="flex items-center justify-between border-b border-[var(--line)] px-5 py-3">
              <div className="min-w-0">
                <h3 className="truncate text-sm font-bold text-[var(--ink)]">
                  {previewItem.title}
                </h3>
                {previewItem.file_name && (
                  <p className="truncate text-xs text-[var(--muted)]">{previewItem.file_name}</p>
                )}
              </div>
              <div className="flex items-center gap-2">
                {previewItem.download_url && (
                  <a
                    href={previewItem.download_url}
                    download={previewItem.file_name || previewItem.title}
                    className="inline-flex items-center gap-1 rounded-xl bg-[var(--accent)] px-3 py-1.5 text-xs font-semibold text-white"
                  >
                    <Download className="h-3.5 w-3.5" /> Baixar
                  </a>
                )}
                <button
                  type="button"
                  onClick={() => setPreviewItem(null)}
                  className="rounded-lg p-1.5 text-[var(--muted)] hover:bg-[var(--surface-muted)]"
                  aria-label="Fechar leitor"
                >
                  <X className="h-5 w-5" />
                </button>
              </div>
            </div>
            <iframe
              src={previewItem.file_url}
              title={previewItem.title}
              className="h-full w-full flex-1 bg-white"
            />
          </div>
        </div>
      )}
    </div>
  );
}
