import React, { Suspense, lazy } from 'react';
import { Navigate, Route, Routes } from 'react-router-dom';
import { AppShell } from '@/app/AppShell';

const SongProjectsPage = lazy(() =>
  import('@/features/song/pages/SongProjectsPage').then((m) => ({ default: m.SongProjectsPage })),
);
const ProjectWorkbenchPage = lazy(() =>
  import('@/features/song/pages/ProjectWorkbenchPage').then((m) => ({ default: m.ProjectWorkbenchPage })),
);
const BatchPage = lazy(() =>
  import('@/features/batch/pages/BatchPage').then((m) => ({ default: m.BatchPage })),
);
const AudioLabPage = lazy(() =>
  import('@/features/analysis/pages/AudioLabPage').then((m) => ({ default: m.AudioLabPage })),
);
const TimelinePage = lazy(() =>
  import('@/features/timeline/pages/TimelinePage').then((m) => ({ default: m.TimelinePage })),
);
const RealtimePage = lazy(() =>
  import('@/features/realtime/pages/RealtimePage').then((m) => ({ default: m.RealtimePage })),
);
const TextDubbingPage = lazy(() =>
  import('@/features/dubbing/pages/TextDubbingPage').then((m) => ({ default: m.TextDubbingPage })),
);
const VideoDubbingPage = lazy(() =>
  import('@/features/video/pages/VideoDubbingPage').then((m) => ({ default: m.VideoDubbingPage })),
);
const TrainingPage = lazy(() =>
  import('@/features/training/pages/TrainingPage').then((m) => ({ default: m.TrainingPage })),
);
const HistoryPage = lazy(() =>
  import('@/features/history/pages/HistoryPage').then((m) => ({ default: m.HistoryPage })),
);
const VoicesPage = lazy(() =>
  import('@/features/voices/pages/VoicesPage').then((m) => ({ default: m.VoicesPage })),
);
const ModelsPage = lazy(() =>
  import('@/features/models/pages/ModelsPage').then((m) => ({ default: m.ModelsPage })),
);
const SettingsPage = lazy(() =>
  import('@/features/settings/pages/SettingsPage').then((m) => ({ default: m.SettingsPage })),
);

const RouteLoadingFallback: React.FC = () => (
  <div
    style={{
      flex: 1,
      minHeight: 240,
      display: 'flex',
      alignItems: 'center',
      justifyContent: 'center',
      gap: 10,
      color: 'var(--text-secondary)',
      fontSize: 13,
    }}
  >
    <span className="spin-ring" style={{ width: 16, height: 16, color: 'var(--accent-amber)' }} />
    <span>正在加载功能模块…</span>
  </div>
);

const withSuspense = (node: React.ReactNode) => (
  <Suspense fallback={<RouteLoadingFallback />}>{node}</Suspense>
);

export const AppRoutes: React.FC = () => {
  return (
    <Routes>
      <Route element={<AppShell />}>
        <Route path="/" element={<Navigate to="/projects" replace />} />
        <Route path="/projects" element={withSuspense(<SongProjectsPage />)} />
        <Route path="/projects/new" element={withSuspense(<ProjectWorkbenchPage />)} />
        <Route path="/projects/:projectId" element={withSuspense(<ProjectWorkbenchPage />)} />
        <Route path="/batch" element={withSuspense(<BatchPage />)} />
        <Route path="/analysis" element={withSuspense(<AudioLabPage />)} />
        <Route path="/analysis/:projectId" element={withSuspense(<AudioLabPage />)} />
        <Route path="/timeline" element={withSuspense(<TimelinePage />)} />
        <Route path="/timeline/:projectId" element={withSuspense(<TimelinePage />)} />
        <Route path="/realtime" element={withSuspense(<RealtimePage />)} />
        <Route path="/dubbing" element={withSuspense(<TextDubbingPage />)} />
        <Route path="/video" element={withSuspense(<VideoDubbingPage />)} />
        <Route path="/video/:projectId" element={withSuspense(<VideoDubbingPage />)} />
        <Route path="/training" element={withSuspense(<TrainingPage />)} />
        <Route path="/training/:projectId" element={withSuspense(<TrainingPage />)} />
        <Route path="/history" element={withSuspense(<HistoryPage />)} />
        <Route path="/voices" element={withSuspense(<VoicesPage />)} />
        <Route path="/models" element={withSuspense(<ModelsPage />)} />
        <Route path="/settings" element={withSuspense(<SettingsPage />)} />
      </Route>
    </Routes>
  );
};
