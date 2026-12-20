import React from 'react';
import { BrowserRouter, Navigate, Route, Routes } from 'react-router-dom';
import { TopNav } from './components/TopNav';
import { XpStrip } from './components/XpStrip';
import { FloatingAssistant } from './components/FloatingAssistant';
import { AuthProvider, useAuth } from './context/AuthContext';
import { LoginPage } from './pages/LoginPage';
import { AdminPage } from './pages/admin/AdminPage';
import { CoursePage } from './pages/student/CoursePage';
import {
  AgendaPage,
  AssistantPage,
  ProfilePage,
  ProgressPage,
  SettingsPage,
} from './pages/student/ExtraPages';
import { FormationsPage } from './pages/student/FormationsPage';
import { EbooksPage } from './pages/student/EbooksPage';
import { LessonPage } from './pages/student/LessonPage';
import { LibraryPage } from './pages/student/LibraryPage';

function RequireAuth({ children }: { children: React.ReactNode }) {
  const { loading, user } = useAuth();
  if (loading) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-[var(--bg)] text-sm text-[var(--muted)]">
        Carregando Ateliê...
      </div>
    );
  }
  if (!user) return <Navigate to="/login" replace />;
  return (
    <div className="min-h-screen bg-[var(--bg)]">
      <TopNav />
      <XpStrip />
      <main>{children}</main>
      <FloatingAssistant />
    </div>
  );
}

function RequireRoot({ children }: { children: React.ReactNode }) {
  const { user } = useAuth();
  if (user && user.role !== 'root') {
    return <Navigate to="/" replace />;
  }
  return <>{children}</>;
}

export function App() {
  return (
    <AuthProvider>
      <BrowserRouter>
        <Routes>
          <Route path="/login" element={<LoginPage />} />
          <Route
            path="/"
            element={
              <RequireAuth>
                <LibraryPage />
              </RequireAuth>
            }
          />
          <Route
            path="/formacoes"
            element={
              <RequireAuth>
                <FormationsPage />
              </RequireAuth>
            }
          />
          <Route
            path="/trilha/:trailId"
            element={
              <RequireAuth>
                <LibraryPage />
              </RequireAuth>
            }
          />
          <Route
            path="/grupo/:groupId"
            element={
              <RequireAuth>
                <LibraryPage />
              </RequireAuth>
            }
          />
          <Route
            path="/curso/:courseId"
            element={
              <RequireAuth>
                <CoursePage />
              </RequireAuth>
            }
          />
          <Route
            path="/aula/:lessonId"
            element={
              <RequireAuth>
                <LessonPage />
              </RequireAuth>
            }
          />
          <Route
            path="/progresso"
            element={
              <RequireAuth>
                <ProgressPage />
              </RequireAuth>
            }
          />
          <Route
            path="/agenda"
            element={
              <RequireAuth>
                <AgendaPage />
              </RequireAuth>
            }
          />
          <Route
            path="/ebooks"
            element={
              <RequireAuth>
                <EbooksPage />
              </RequireAuth>
            }
          />
          <Route
            path="/perfil"
            element={
              <RequireAuth>
                <ProfilePage />
              </RequireAuth>
            }
          />
          <Route
            path="/configuracoes"
            element={
              <RequireAuth>
                <SettingsPage />
              </RequireAuth>
            }
          />
          <Route
            path="/assistente"
            element={
              <RequireAuth>
                <AssistantPage />
              </RequireAuth>
            }
          />
          <Route
            path="/admin/*"
            element={
              <RequireAuth>
                <RequireRoot>
                  <AdminPage />
                </RequireRoot>
              </RequireAuth>
            }
          />
          <Route path="*" element={<Navigate to="/" replace />} />
        </Routes>
      </BrowserRouter>
    </AuthProvider>
  );
}

export default App;
