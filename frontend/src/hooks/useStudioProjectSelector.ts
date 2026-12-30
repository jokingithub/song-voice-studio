import { useCallback, useEffect, useRef, useState } from 'react';
import { studioApi } from '@/api/client';
import type { Artifact, Project, ProjectMode } from '@/types/api';

export function useStudioProjectSelector(
  defaultCreateMode: ProjectMode = 'song_conversion',
  fixedProjectId?: string,
) {
  const [projects, setProjects] = useState<Project[]>([]);
  const [selectedProjectId, setSelectedProjectId] = useState<string>(fixedProjectId ?? '');
  const [fixedProject, setFixedProject] = useState<Project | null>(null);
  const [artifacts, setArtifacts] = useState<Artifact[]>([]);
  const [loadingProjects, setLoadingProjects] = useState(true);
  const [loadingArtifacts, setLoadingArtifacts] = useState(false);

  const reqSeqRef = useRef(0);
  const mountedRef = useRef(true);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  // Sync selectedProjectId immediately when fixedProjectId route param changes
  useEffect(() => {
    if (fixedProjectId !== undefined) {
      setSelectedProjectId(fixedProjectId);
    }
  }, [fixedProjectId]);

  const loadProjects = useCallback(
    async (preferredId?: string) => {
      setLoadingProjects(true);
      try {
        if (fixedProjectId) {
          const single = await studioApi.getProject(fixedProjectId);
          if (!mountedRef.current) return;
          setFixedProject(single);
          setProjects([single]);
          setSelectedProjectId(single.id);
          return;
        }
        const res = await studioApi.listProjects(1, 80);
        if (!mountedRef.current) return;
        const list = res.items ?? [];
        setProjects(list);
        setSelectedProjectId((cur) => {
          if (preferredId && list.some((p) => p.id === preferredId)) return preferredId;
          if (cur && list.some((p) => p.id === cur)) return cur;
          const preferredModeMatch = list.find((p) => p.mode === defaultCreateMode);
          return preferredModeMatch?.id ?? list[0]?.id ?? '';
        });
      } catch {
        if (mountedRef.current) {
          setProjects([]);
          setFixedProject(null);
        }
      } finally {
        if (mountedRef.current) setLoadingProjects(false);
      }
    },
    [defaultCreateMode, fixedProjectId],
  );

  const loadArtifacts = useCallback(async (projectId: string) => {
    const seq = ++reqSeqRef.current;
    if (!projectId) {
      setArtifacts([]);
      return [];
    }
    setLoadingArtifacts(true);
    try {
      const list = await studioApi.listArtifacts(projectId, false);
      if (!mountedRef.current || reqSeqRef.current !== seq) return [];
      setArtifacts(list);
      return list;
    } catch {
      if (mountedRef.current && reqSeqRef.current === seq) {
        setArtifacts([]);
      }
      return [];
    } finally {
      if (mountedRef.current && reqSeqRef.current === seq) {
        setLoadingArtifacts(false);
      }
    }
  }, []);

  useEffect(() => {
    if (fixedProjectId === '') {
      setFixedProject(null);
      setProjects([]);
      setArtifacts([]);
      setLoadingProjects(false);
      return;
    }
    void loadProjects();
  }, [fixedProjectId, loadProjects]);

  useEffect(() => {
    void loadArtifacts(selectedProjectId);
  }, [selectedProjectId, loadArtifacts]);

  const createProject = useCallback(
    async (name: string, mode: ProjectMode = defaultCreateMode) => {
      const created = await studioApi.createProject(name.trim() || '新建创作工程', mode);
      if (!mountedRef.current) return created;
      setProjects((prev) => [created, ...prev.filter((p) => p.id !== created.id)]);
      setSelectedProjectId(created.id);
      return created;
    },
    [defaultCreateMode],
  );

  const uploadAudioToProject = useCallback(
    async (file: File, kind: 'source' | 'reference' = 'reference', fallbackProjectName?: string) => {
      let pid = selectedProjectId;
      if (!pid) {
        const base = fallbackProjectName || file.name.replace(/\.[^.]+$/, '') || '音频工程';
        const created = await createProject(base, defaultCreateMode);
        pid = created.id;
      }
      const art =
        kind === 'source'
          ? await studioApi.uploadSource(pid, file)
          : await studioApi.uploadReference(pid, file);
      await loadArtifacts(pid);
      return { projectId: pid, artifact: art };
    },
    [createProject, defaultCreateMode, loadArtifacts, selectedProjectId],
  );

  const selectedProject =
    (fixedProjectId && fixedProject?.id === fixedProjectId ? fixedProject : null) ??
    projects.find((p) => p.id === selectedProjectId) ??
    null;

  return {
    projects,
    selectedProjectId,
    selectedProject,
    setSelectedProjectId,
    artifacts,
    loadingProjects,
    loadingArtifacts,
    loadProjects,
    loadArtifacts,
    createProject,
    uploadAudioToProject,
  };
}
