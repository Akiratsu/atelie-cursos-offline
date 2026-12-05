import React, { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Lock, ShieldCheck, User as UserIcon } from 'lucide-react';
import { ApiError } from '../api/client';
import { useAuth } from '../context/AuthContext';

export function LoginPage() {
  const { firstRun, login, notify } = useAuth();
  const navigate = useNavigate();
  const [name, setName] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [submitting, setSubmitting] = useState(false);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    setSubmitting(true);
    try {
      await login(name.trim(), password);
      notify(firstRun ? 'Conta Root criada com sucesso!' : 'Bem-vindo de volta!', 'success');
      navigate('/');
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Falha ao autenticar.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="flex min-h-screen items-center justify-center bg-[var(--bg)] p-4">
      <div className="w-full max-w-md rounded-3xl border border-[var(--line)] bg-[var(--surface)] p-8 shadow-xl">
        <div className="mb-6 flex items-center gap-3">
          <div className="flex h-11 w-11 items-center justify-center rounded-2xl bg-[var(--accent)] text-xl font-bold text-white shadow-sm">
            ◩
          </div>
          <div>
            <h1 className="text-2xl font-bold text-[var(--ink)]" style={{ fontFamily: 'var(--font-serif)' }}>
              {firstRun ? 'Configurar Ateliê' : 'Entrar no Ateliê'}
            </h1>
            <p className="text-xs text-[var(--muted)]">
              {firstRun ? 'Crie a conta Root administradora local' : 'Sua biblioteca privada de estudos'}
            </p>
          </div>
        </div>

        {firstRun && (
          <div className="mb-5 flex items-start gap-2.5 rounded-xl border border-[var(--accent)]/30 bg-[var(--accent-soft)] p-3.5 text-xs text-[var(--ink)]">
            <ShieldCheck className="mt-0.5 h-4 w-4 shrink-0 text-[var(--accent)]" />
            <span>
              Primeiro acesso detectado. Defina o nome de usuário e uma senha com pelo menos 8
              caracteres para a conta administradora.
            </span>
          </div>
        )}

        {error && (
          <div className="mb-4 rounded-xl border border-red-500/40 bg-red-500/10 px-4 py-3 text-sm text-[var(--danger)]">
            {error}
          </div>
        )}

        <form onSubmit={handleSubmit} className="space-y-4">
          <label className="block space-y-1.5">
            <span className="text-xs font-semibold uppercase tracking-wide text-[var(--muted)]">
              Usuário
            </span>
            <div className="relative">
              <UserIcon className="pointer-events-none absolute top-1/2 left-3.5 h-4 w-4 -translate-y-1/2 text-[var(--muted)]" />
              <input
                type="text"
                required
                autoFocus
                autoComplete="username"
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="Seu nome de login"
                className="w-full rounded-xl border border-[var(--line)] bg-[var(--bg)] py-2.5 pr-4 pl-10 text-sm text-[var(--ink)] outline-none focus:border-[var(--accent)]"
              />
            </div>
          </label>

          <label className="block space-y-1.5">
            <span className="text-xs font-semibold uppercase tracking-wide text-[var(--muted)]">
              Senha
            </span>
            <div className="relative">
              <Lock className="pointer-events-none absolute top-1/2 left-3.5 h-4 w-4 -translate-y-1/2 text-[var(--muted)]" />
              <input
                type="password"
                required
                minLength={firstRun ? 8 : undefined}
                autoComplete={firstRun ? 'new-password' : 'current-password'}
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder={firstRun ? 'Mínimo de 8 caracteres' : 'Sua senha'}
                className="w-full rounded-xl border border-[var(--line)] bg-[var(--bg)] py-2.5 pr-4 pl-10 text-sm text-[var(--ink)] outline-none focus:border-[var(--accent)]"
              />
            </div>
          </label>

          <button
            type="submit"
            disabled={submitting}
            className="w-full rounded-xl bg-[var(--accent)] py-2.5 text-sm font-semibold text-white transition hover:bg-[var(--accent-hover)] disabled:opacity-60"
          >
            {submitting ? 'Autenticando...' : firstRun ? 'Criar conta Root e entrar' : 'Entrar'}
          </button>
        </form>
      </div>
    </div>
  );
}
