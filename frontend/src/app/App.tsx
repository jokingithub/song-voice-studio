import React from 'react';
import { BrowserRouter, Navigate, Route, Routes } from 'react-router-dom';
import { AppShell } from '@/app/AppShell';
import { SongProjectsPage } from '@/pages/SongProjectsPage';
import { ProjectWorkbenchPage } from '@/pages/ProjectWorkbenchPage';
import { RealtimePage } from '@/pages/RealtimePage';
import { TextDubbingPage } from '@/pages/TextDubbingPage';
import { HistoryPage } from '@/pages/HistoryPage';
import { VoicesPage } from '@/pages/VoicesPage';
import { ModelsPage } from '@/pages/ModelsPage';
import { SettingsPage } from '@/pages/SettingsPage';

export const App: React.FC = () => {
  return (
    <BrowserRouter>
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
    </BrowserRouter>
  );
};
