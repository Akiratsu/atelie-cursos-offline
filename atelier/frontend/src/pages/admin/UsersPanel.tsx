import React, { useCallback, useEffect, useState } from 'react';
import {
  KeyRound,
  Shield,
  ShieldPlus,
  Trash2,
  UserCheck,
  UserPlus,
  UserX,
} from 'lucide-react';
import { ApiError, apiFetch } from '../../api/client';
import { ConfirmDialog } from '../../components/ConfirmDialog';
import { useAuth } from '../../context/AuthContext';
import type { AdminUser, CourseSummary } from '../../types';

interface UsersPanelProps {
  courses: CourseSummary[];
}

export function UsersPanel({ courses }: UsersPanelProps) {
  const { user: currentUser, refreshSession, notify } = useAuth();
  const [users, setUsers] = useState<AdminUser[]>([]);
  const [name, setName] = useState('');
  const [password, setPassword] = useState('');
  const [creating, setCreating] = useState(false);
  const [resetTarget, setResetTarget] = useState<AdminUser | null>(null);
  const [newPassword, setNewPassword] = useState('');
  const [deleteTarget, setDeleteTarget] = useState<AdminUser | null>(null);

  // Own Admin (Root) account management
  const [adminName, setAdminName] = useState(currentUser?.name || '');
  const [currentPwd, setCurrentPwd] = useState('');
  const [adminNewPwd, setAdminNewPwd] = useState('');
  const [savingAdmin, setSavingAdmin] = useState(false);

  // Create extra Admin
  const [extraAdminName, setExtraAdminName] = useState('');
  const [extraAdminPwd, setExtraAdminPwd] = useState('');

  const loadUsers = useCallback(async () => {
    const res = await apiFetch<{ users: AdminUser[] }>('/api/admin/users');
    setUsers(res.users);
  }, []);

  useEffect(() => {
    void loadUsers();
  }, [loadUsers]);

  useEffect(() => {
    if (currentUser?.name) setAdminName(currentUser.name);
  }, [currentUser?.name]);

  const handleUpdateOwnAdmin = async (e: React.FormEvent) => {
    e.preventDefault();
    setSavingAdmin(true);
    try {
      await apiFetch('/api/admin/account', {
        method: 'PATCH',
        body: JSON.stringify({
          name: adminName.trim(),
          current_password: currentPwd,
          new_password: adminNewPwd,
        }),
      });
      setCurrentPwd('');
      setAdminNewPwd('');
      await refreshSession();
      await loadUsers();
      notify('Dados da sua conta Admin atualizados!', 'success');
    } catch (err) {
      notify(err instanceof ApiError ? err.message : 'Erro ao atualizar conta admin.', 'error');
    } finally {
      setSavingAdmin(false);
    }
  };

  const handleCreateAdmin = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      await apiFetch('/api/admin/admins', {
        method: 'POST',
        body: JSON.stringify({ name: extraAdminName.trim(), password: extraAdminPwd }),
      });
      setExtraAdminName('');
      setExtraAdminPwd('');
      notify('Nova conta Admin criada!', 'success');
      await loadUsers();
    } catch (err) {
      notify(err instanceof ApiError ? err.message : 'Erro ao criar admin.', 'error');
    }
  };

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    setCreating(true);
    try {
      await apiFetch('/api/admin/users', {
        method: 'POST',
        body: JSON.stringify({ name: name.trim(), password }),
      });
      setName('');
      setPassword('');
      notify('Conta de aluno criada!', 'success');
      await loadUsers();
    } catch (err) {
      notify(err instanceof ApiError ? err.message : 'Erro ao criar conta.', 'error');
    } finally {
      setCreating(false);
    }
  };

  const toggleActive = async (user: AdminUser) => {
    try {
      await apiFetch(`/api/admin/users/${user.id}`, {
        method: 'PATCH',
        body: JSON.stringify({ active: !user.active }),
      });
      notify(user.active ? 'Conta desativada.' : 'Conta reativada.', 'success');
      await loadUsers();
    } catch (err) {
      notify(err instanceof ApiError ? err.message : 'Erro ao atualizar conta.', 'error');
    }
  };

  const handleResetPassword = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!resetTarget) return;
    try {
      await apiFetch(`/api/admin/users/${resetTarget.id}`, {
        method: 'PATCH',
        body: JSON.stringify({ password: newPassword }),
      });
      notify(`Senha redefinida para ${resetTarget.name}.`, 'success');
      setResetTarget(null);
      setNewPassword('');
    } catch (err) {
      notify(err instanceof ApiError ? err.message : 'Erro ao redefinir senha.', 'error');
    }
  };

  const toggleEnrollment = async (userId: number, courseId: number, enrolled: boolean) => {
    try {
      await apiFetch('/api/admin/enrollments', {
        method: 'POST',
        body: JSON.stringify({ user_id: userId, course_id: courseId, enrolled }),
      });
      setUsers((prev) =>
        prev.map((u) =>
          u.id === userId
            ? {
                ...u,
                enrolled_courses: enrolled
                  ? [...u.enrolled_courses, courseId]
                  : u.enrolled_courses.filter((id) => id !== courseId),
              }
            : u,
        ),
      );
      notify(enrolled ? 'Matrícula ativada.' : 'Acesso revogado.', 'success');
    } catch (err) {
      notify(err instanceof ApiError ? err.message : 'Erro ao atualizar matrícula.', 'error');
    }
  };

  const handleDeleteUser = async () => {
    if (!deleteTarget) return;
    try {
      await apiFetch(`/api/admin/users/${deleteTarget.id}`, { method: 'DELETE' });
      notify(`Conta "${deleteTarget.name}" excluída.`, 'success');
      setDeleteTarget(null);
      await loadUsers();
    } catch (err) {
      notify(err instanceof ApiError ? err.message : 'Erro ao excluir conta.', 'error');
    }
  };

  const students = users.filter((u) => u.role === 'aluno');
  const roots = users.filter((u) => u.role === 'root');

  return (
    <div className="space-y-6">
      {/* Admin Account Management */}
      <div className="grid gap-5 lg:grid-cols-2">
        <form
          onSubmit={handleUpdateOwnAdmin}
          className="space-y-3 rounded-2xl border border-[var(--accent)]/35 bg-[var(--surface)] p-5"
        >
          <div className="flex items-center justify-between gap-2">
            <h2 className="flex items-center gap-2 text-base font-bold text-[var(--ink)]">
              <Shield className="h-5 w-5 text-[var(--accent)]" />
              Minha Conta Admin ({currentUser?.name})
            </h2>
          </div>
          <p className="text-xs text-[var(--muted)]">
            Altere seu usuário ou senha direto por aqui. Se esquecer a senha offline, use{' '}
            <code className="rounded bg-[var(--bg)] px-1.5 py-0.5">Gerenciar-Admin.bat</code>.
          </p>

          <div className="grid gap-3 sm:grid-cols-2">
            <label className="block space-y-1">
              <span className="text-[11px] font-semibold uppercase text-[var(--muted)]">
                Nome de login
              </span>
              <input
                type="text"
                required
                value={adminName}
                onChange={(e) => setAdminName(e.target.value)}
                className="w-full rounded-xl border border-[var(--line)] bg-[var(--bg)] px-3 py-2 text-sm text-[var(--ink)]"
              />
            </label>
            <label className="block space-y-1">
              <span className="text-[11px] font-semibold uppercase text-[var(--muted)]">
                Senha atual *
              </span>
              <input
                type="password"
                required
                value={currentPwd}
                onChange={(e) => setCurrentPwd(e.target.value)}
                placeholder="Confirme sua senha atual"
                className="w-full rounded-xl border border-[var(--line)] bg-[var(--bg)] px-3 py-2 text-sm text-[var(--ink)]"
              />
            </label>
          </div>

          <label className="block space-y-1">
            <span className="text-[11px] font-semibold uppercase text-[var(--muted)]">
              Nova senha (deixe vazio para manter a atual)
            </span>
            <input
              type="password"
              minLength={8}
              value={adminNewPwd}
              onChange={(e) => setAdminNewPwd(e.target.value)}
              placeholder="Mínimo de 8 caracteres"
              className="w-full rounded-xl border border-[var(--line)] bg-[var(--bg)] px-3 py-2 text-sm text-[var(--ink)]"
            />
          </label>

          <button
            type="submit"
            disabled={savingAdmin}
            className="rounded-xl bg-[var(--accent)] px-4 py-2 text-xs font-semibold text-white hover:bg-[var(--accent-hover)] disabled:opacity-50"
          >
            {savingAdmin ? 'Salvando...' : 'Atualizar minha conta Admin'}
          </button>
        </form>

        <form
          onSubmit={handleCreateAdmin}
          className="flex flex-col justify-between space-y-3 rounded-2xl border border-[var(--line)] bg-[var(--surface)] p-5"
        >
          <div className="space-y-3">
            <h2 className="flex items-center gap-2 text-base font-bold text-[var(--ink)]">
              <ShieldPlus className="h-5 w-5 text-[var(--accent)]" />
              Administradores ({roots.length})
            </h2>
            <div className="flex flex-wrap gap-2">
              {roots.map((r) => (
                <span
                  key={r.id}
                  className="rounded-xl border border-[var(--line)] bg-[var(--bg)] px-3 py-1 text-xs font-semibold text-[var(--ink)]"
                >
                  {r.name}
                </span>
              ))}
            </div>
            <div className="grid gap-3 pt-1 sm:grid-cols-2">
              <input
                type="text"
                required
                value={extraAdminName}
                onChange={(e) => setExtraAdminName(e.target.value)}
                placeholder="Novo usuário Admin"
                className="rounded-xl border border-[var(--line)] bg-[var(--bg)] px-3 py-2 text-sm text-[var(--ink)]"
              />
              <input
                type="password"
                required
                minLength={8}
                value={extraAdminPwd}
                onChange={(e) => setExtraAdminPwd(e.target.value)}
                placeholder="Senha (mín. 8 caracteres)"
                className="rounded-xl border border-[var(--line)] bg-[var(--bg)] px-3 py-2 text-sm text-[var(--ink)]"
              />
            </div>
          </div>
          <button
            type="submit"
            className="self-start rounded-xl border border-[var(--line)] bg-[var(--surface)] px-4 py-2 text-xs font-semibold text-[var(--ink)] hover:border-[var(--accent)]"
          >
            Criar outro administrador
          </button>
        </form>
      </div>

      {/* Student Creation */}
      <form
        onSubmit={handleCreate}
        className="rounded-2xl border border-[var(--line)] bg-[var(--surface)] p-5"
      >
        <h2 className="mb-3 flex items-center gap-2 text-base font-bold text-[var(--ink)]">
          <UserPlus className="h-5 w-5 text-[var(--accent)]" />
          Nova Conta de Aluno
        </h2>
        <div className="grid gap-3 sm:grid-cols-[1fr_1fr_auto]">
          <input
            type="text"
            required
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder="Nome de login do aluno"
            className="rounded-xl border border-[var(--line)] bg-[var(--bg)] px-3.5 py-2 text-sm text-[var(--ink)]"
          />
          <input
            type="password"
            required
            minLength={8}
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            placeholder="Senha inicial (mínimo 8 caracteres)"
            className="rounded-xl border border-[var(--line)] bg-[var(--bg)] px-3.5 py-2 text-sm text-[var(--ink)]"
          />
          <button
            type="submit"
            disabled={creating}
            className="rounded-xl bg-[var(--accent)] px-5 py-2 text-sm font-semibold text-white hover:bg-[var(--accent-hover)] disabled:opacity-50"
          >
            {creating ? 'Criando...' : 'Criar aluno'}
          </button>
        </div>
      </form>

      {/* Students List */}
      <div className="space-y-4">
        {students.map((student) => (
          <div
            key={student.id}
            className="space-y-3 rounded-2xl border border-[var(--line)] bg-[var(--surface)] p-5"
          >
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-center gap-2.5">
                <span className="text-base font-bold text-[var(--ink)]">{student.name}</span>
                <span
                  className={`rounded-full px-2.5 py-0.5 text-xs font-semibold ${
                    student.active
                      ? 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300'
                      : 'bg-red-500/15 text-[var(--danger)]'
                  }`}
                >
                  {student.active ? 'Ativa' : 'Desativada'}
                </span>
              </div>

              <div className="flex flex-wrap gap-2">
                <button
                  type="button"
                  onClick={() => void toggleActive(student)}
                  className="inline-flex items-center gap-1.5 rounded-xl border border-[var(--line)] px-3 py-1.5 text-xs font-medium text-[var(--ink)] hover:border-[var(--accent)]"
                >
                  {student.active ? (
                    <>
                      <UserX className="h-3.5 w-3.5" /> Desativar
                    </>
                  ) : (
                    <>
                      <UserCheck className="h-3.5 w-3.5" /> Reativar
                    </>
                  )}
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setResetTarget(student);
                    setNewPassword('');
                  }}
                  className="inline-flex items-center gap-1.5 rounded-xl border border-[var(--line)] px-3 py-1.5 text-xs font-medium text-[var(--ink)] hover:border-[var(--accent)]"
                >
                  <KeyRound className="h-3.5 w-3.5" /> Redefinir senha
                </button>
                <button
                  type="button"
                  onClick={() => setDeleteTarget(student)}
                  className="inline-flex items-center gap-1.5 rounded-xl border border-red-500/30 px-3 py-1.5 text-xs font-medium text-[var(--danger)] hover:bg-red-500/10"
                >
                  <Trash2 className="h-3.5 w-3.5" /> Excluir
                </button>
              </div>
            </div>

            {resetTarget?.id === student.id && (
              <form
                onSubmit={handleResetPassword}
                className="flex flex-wrap items-center gap-2 rounded-xl bg-[var(--bg)] p-3"
              >
                <input
                  type="password"
                  required
                  minLength={8}
                  value={newPassword}
                  onChange={(e) => setNewPassword(e.target.value)}
                  placeholder="Nova senha (mínimo 8 caracteres)"
                  className="flex-1 rounded-lg border border-[var(--line)] bg-[var(--surface)] px-3 py-1.5 text-xs text-[var(--ink)]"
                />
                <button
                  type="submit"
                  className="rounded-lg bg-[var(--accent)] px-3.5 py-1.5 text-xs font-semibold text-white"
                >
                  Salvar senha
                </button>
                <button
                  type="button"
                  onClick={() => setResetTarget(null)}
                  className="rounded-lg px-2.5 py-1.5 text-xs text-[var(--muted)]"
                >
                  Cancelar
                </button>
              </form>
            )}

            <div>
              <p className="mb-2 text-xs font-semibold uppercase tracking-wide text-[var(--muted)]">
                Cursos matriculados ({student.enrolled_courses.length})
              </p>
              <div className="flex flex-wrap gap-2">
                {courses.map((course) => {
                  const enrolled = student.enrolled_courses.includes(course.id);
                  return (
                    <button
                      key={course.id}
                      type="button"
                      onClick={() => void toggleEnrollment(student.id, course.id, !enrolled)}
                      className={`rounded-xl border px-3 py-1.5 text-xs font-medium transition ${
                        enrolled
                          ? 'border-[var(--accent)] bg-[var(--accent-soft)] text-[var(--accent)]'
                          : 'border-[var(--line)] bg-[var(--bg)] text-[var(--muted)] hover:text-[var(--ink)]'
                      }`}
                    >
                      {enrolled ? '✓ ' : '+ '}
                      {course.title}
                    </button>
                  );
                })}
                {courses.length === 0 && (
                  <span className="text-xs text-[var(--muted)]">Nenhum curso criado ainda.</span>
                )}
              </div>
            </div>
          </div>
        ))}

        {students.length === 0 && (
          <p className="rounded-2xl border border-dashed border-[var(--line)] py-8 text-center text-sm text-[var(--muted)]">
            Nenhuma conta de aluno criada.
          </p>
        )}
      </div>

      <ConfirmDialog
        open={deleteTarget !== null}
        title={`Excluir aluno "${deleteTarget?.name}"?`}
        description="Esta ação apaga permanentemente matrículas, progresso, favoritos, anotações, dúvidas, agenda e conexões MCP desta conta."
        confirmLabel="Excluir conta"
        onConfirm={() => void handleDeleteUser()}
        onCancel={() => setDeleteTarget(null)}
      />
    </div>
  );
}
