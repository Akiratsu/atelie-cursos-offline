import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { apiFetch } from '../../api/client';
import type { PortalCategory } from '../../types';

interface FormationItem {
  id: number;
  title: string;
  category: string;
  description: string;
  cover_alt: string;
  cover_url: string | null;
}

interface GuidedTrailItem {
  id: number;
  title: string;
  description: string;
  icon: string;
  cover_url: string | null;
  steps: number;
  completed_steps: number;
}

const FALLBACK_CATEGORIES: PortalCategory[] = [
  { id: 1, slug: 'formacao', label: 'Formações', position: 1, is_system: true },
  { id: 2, slug: 'especializacao', label: 'Especializações', position: 2, is_system: true },
  { id: 3, slug: 'trilha', label: 'Trilhas', position: 3, is_system: true },
];

export function FormationsPage() {
  const [categories, setCategories] = useState<PortalCategory[]>(FALLBACK_CATEGORIES);
  const [formations, setFormations] = useState<FormationItem[]>([]);
  const [guidedTrails, setGuidedTrails] = useState<GuidedTrailItem[]>([]);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    void apiFetch<{
      categories?: PortalCategory[];
      formations: FormationItem[];
      guided_trails?: GuidedTrailItem[];
    }>('/api/student/formations')
      .then((res) => {
        if (res.categories?.length) setCategories(res.categories);
        setFormations(res.formations);
        setGuidedTrails(res.guided_trails || []);
      })
      .finally(() => setLoading(false));
  }, []);

  if (loading) {
    return (
      <div className="mx-auto max-w-5xl p-10 text-center text-sm text-[var(--muted)]">
        Carregando categorias...
      </div>
    );
  }

  return (
    <div className="mx-auto max-w-6xl space-y-10 px-4 py-8 sm:px-6">
      <div className="text-center">
        <h1
          className="text-3xl font-bold text-[var(--ink)]"
          style={{ fontFamily: 'var(--font-serif)' }}
        >
          Formações, Especializações e Trilhas
        </h1>
        <p className="mt-1 text-sm text-[var(--muted)]">
          Escolha uma formação, trilha guiada ou categoria personalizada para estudar.
        </p>
      </div>

      {formations.length === 0 && guidedTrails.length === 0 && (
        <p className="text-center text-sm text-[var(--muted)]">
          Nenhum catálogo disponível para sua conta.
        </p>
      )}

      {categories.map((group) => {
        const items = formations.filter((f) => (f.category || 'formacao') === group.slug);
        const showGuided = group.slug === 'trilha' ? guidedTrails : [];
        if (!items.length && !showGuided.length) return null;
        return (
          <section key={group.slug} className="space-y-4">
            <h2 className="text-xs font-bold uppercase tracking-widest text-[var(--muted)]">
              {group.label}
            </h2>
            <div className="grid gap-5 sm:grid-cols-2 lg:grid-cols-3">
              {items.map((item) => (
                <article
                  key={`f-${item.id}`}
                  className="flex flex-col overflow-hidden rounded-2xl border border-[var(--line)] bg-[var(--surface)] transition hover:border-[var(--accent)]"
                >
                  {item.cover_url ? (
                    <img
                      src={item.cover_url}
                      alt={item.cover_alt}
                      className="aspect-video w-full object-cover"
                    />
                  ) : (
                    <div className="flex aspect-video w-full items-center justify-center bg-[var(--accent-soft)] text-4xl text-[var(--accent)]">
                      ◩
                    </div>
                  )}
                  <div className="flex flex-1 flex-col p-5">
                    <h3 className="text-lg font-bold text-[var(--ink)]">{item.title}</h3>
                    {item.description && (
                      <p className="mt-1.5 text-sm text-[var(--muted)]">{item.description}</p>
                    )}
                    <Link
                      to={`/?formacao=${item.id}`}
                      className="mt-5 inline-block rounded-xl bg-[var(--accent)] px-4 py-2 text-center text-sm font-semibold text-white hover:bg-[var(--accent-hover)]"
                    >
                      Acessar
                    </Link>
                  </div>
                </article>
              ))}

              {showGuided.map((trail) => (
                <article
                  key={`t-${trail.id}`}
                  className="flex flex-col overflow-hidden rounded-2xl border border-[var(--line)] bg-[var(--surface)] transition hover:border-[var(--accent)]"
                >
                  {trail.cover_url ? (
                    <img
                      src={trail.cover_url}
                      alt={trail.title}
                      className="aspect-video w-full object-cover"
                    />
                  ) : (
                    <div className="flex aspect-video w-full items-center justify-center bg-[var(--accent-soft)] text-4xl text-[var(--accent)]">
                      {trail.icon || '🧭'}
                    </div>
                  )}
                  <div className="flex flex-1 flex-col p-5">
                    <div className="flex items-center justify-between gap-2">
                      <h3 className="text-lg font-bold text-[var(--ink)]">{trail.title}</h3>
                      {trail.steps > 0 && (
                        <span className="shrink-0 rounded-full bg-[var(--accent-soft)] px-2 py-0.5 text-[11px] font-bold text-[var(--accent)]">
                          {trail.completed_steps}/{trail.steps}
                        </span>
                      )}
                    </div>
                    {trail.description && (
                      <p className="mt-1.5 text-sm text-[var(--muted)]">{trail.description}</p>
                    )}
                    <Link
                      to={`/trilha/${trail.id}`}
                      className="mt-5 inline-block rounded-xl bg-[var(--accent)] px-4 py-2 text-center text-sm font-semibold text-white hover:bg-[var(--accent-hover)]"
                    >
                      Abrir trilha
                    </Link>
                  </div>
                </article>
              ))}
            </div>
          </section>
        );
      })}
    </div>
  );
}
