import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { apiFetch } from '../../api/client';

interface FormationItem {
  id: number;
  title: string;
  category: string;
  description: string;
  cover_alt: string;
  cover_url: string | null;
}

export function FormationsPage() {
  const [formations, setFormations] = useState<FormationItem[]>([]);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    void apiFetch<{ formations: FormationItem[] }>('/api/student/formations')
      .then((res) => setFormations(res.formations))
      .finally(() => setLoading(false));
  }, []);

  if (loading) {
    return (
      <div className="mx-auto max-w-5xl p-10 text-center text-sm text-[var(--muted)]">
        Carregando formações...
      </div>
    );
  }

  const groups = [
    { key: 'formacao', label: 'Formações' },
    { key: 'especializacao', label: 'Especializações' },
    { key: 'trilha', label: 'Trilhas' },
  ];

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
          Escolha uma categoria para explorar os caminhos, cursos e aulas.
        </p>
      </div>

      {formations.length === 0 && (
        <p className="text-center text-sm text-[var(--muted)]">
          Nenhuma formação disponível para sua conta.
        </p>
      )}

      {groups.map((group) => {
        const items = formations.filter((f) => f.category === group.key);
        if (!items.length) return null;
        return (
          <section key={group.key} className="space-y-4">
            <h2 className="text-xs font-bold uppercase tracking-widest text-[var(--muted)]">
              {group.label}
            </h2>
            <div className="grid gap-5 sm:grid-cols-2 lg:grid-cols-3">
              {items.map((item) => (
                <article
                  key={item.id}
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
            </div>
          </section>
        );
      })}
    </div>
  );
}
