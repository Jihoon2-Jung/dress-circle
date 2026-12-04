import { useEffect } from 'react';
import { HashRouter, Navigate, Route, Routes } from 'react-router-dom';
import { AppShell } from '@/components/layout/AppShell';
import { ArchivePage } from '@/pages/ArchivePage';
import { ComposePage } from '@/pages/ComposePage';
import { OnboardingView } from '@/pages/OnboardingView';
import { ReviewsPage } from '@/pages/ReviewsPage';
import { SettingsPage } from '@/pages/SettingsPage';
import { useTheaterStore } from '@/store/useTheaterStore';

function AppRoutes() {
  const isHydrated = useTheaterStore((s) => s.isHydrated);
  const db = useTheaterStore((s) => s.db);

  if (!isHydrated) {
    return (
      <div className="flex min-h-dvh flex-col items-center justify-center bg-canvas text-primary">
        <img
          src={`${import.meta.env.BASE_URL}favicon.svg`}
          alt="JH Dress Circle"
          className="h-14 w-14 animate-pulse rounded-2xl"
        />
        <p className="mt-3 font-serif text-sm font-bold text-secondary">JH Dress Circle</p>
      </div>
    );
  }

  if (!db) {
    return <OnboardingView />;
  }

  return (
    <AppShell>
      <Routes>
        <Route path="/" element={<ReviewsPage />} />
        <Route path="/compose" element={<ComposePage />} />
        <Route path="/archive" element={<ArchivePage />} />
        <Route path="/settings" element={<SettingsPage />} />
        <Route path="*" element={<Navigate to="/" replace />} />
      </Routes>
    </AppShell>
  );
}

export function App() {
  const hydrate = useTheaterStore((s) => s.hydrate);

  useEffect(() => {
    void hydrate();
  }, [hydrate]);

  return (
    <HashRouter>
      <AppRoutes />
    </HashRouter>
  );
}

export default App;
