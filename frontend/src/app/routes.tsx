import React from 'react';
import { Navigate, Route, Routes } from 'react-router-dom';
import { AppShell } from '@/app/AppShell';
import { TextDubbingPage } from '@/features/dubbing/pages/TextDubbingPage';
import { HistoryPage } from '@/features/history/pages/HistoryPage';
import { ModelsPage } from '@/features/models/pages/ModelsPage';
import { RealtimePage } from '@/features/realtime/pages/RealtimePage';
import { SettingsPage } from '@/features/settings/pages/SettingsPage';
import { ProjectWorkbenchPage } from '@/features/song/pages/ProjectWorkbenchPage';
import { SongProjectsPage } from '@/features/song/pages/SongProjectsPage';
import { VoicesPage } from '@/features/voices/pages/VoicesPage';

export const AppRoutes: React.FC = () => {
  return (
    <Routes>
      <Route element={<AppShell />}>
        <Route path="/" element={<Navigate to="/projects" replace />} />
        <Route path="/projects" element={<SongProjectsPage />} />
        <Route path="/projects/new" element={<ProjectWorkbenchPage />} />
        <Route path="/projects/:projectId" element={<ProjectWorkbenchPage />} />
        <Route path="/realtime" element={<RealtimePage />} />
        <Route path="/dubbing" element={<TextDubbingPage />} />
        <Route path="/history" element={<HistoryPage />} />
        <Route path="/voices" element={<VoicesPage />} />
        <Route path="/models" element={<ModelsPage />} />
        <Route path="/settings" element={<SettingsPage />} />
      </Route>
    </Routes>
  );
};
