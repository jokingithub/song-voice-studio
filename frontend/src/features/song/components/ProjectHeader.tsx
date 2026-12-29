import React from 'react';
import { ArrowLeft, Plus } from 'lucide-react';
import type { Artifact, Project } from '@/types/api';
import { SONG_STATUS_CN } from '../constants';

export interface ProjectHeaderProps {
  project: Project | null;
  projectName: string;
  sourceArtifact?: Artifact;
  onProjectNameChange: (name: string) => void;
  onBackToList: () => void;
  onNewProject: () => void;
}

export const ProjectHeader: React.FC<ProjectHeaderProps> = ({
  project,
  projectName,
  sourceArtifact,
  onProjectNameChange,
  onBackToList,
  onNewProject,
}) => {
  return (
    <div className="sub-toolbar" style={{ height: 38 }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 10, minWidth: 0 }}>
        <button
          type="button"
          className="btn btn-ghost"
          style={{ height: 26, padding: '0 8px', fontSize: 12, color: 'var(--text-primary)' }}
          onClick={onBackToList}
        >
          <ArrowLeft size={13} /> 项目列表
        </button>
        <span style={{ width: 1, height: 14, background: 'var(--border-medium)' }} />
        {project ? (
          <span
            style={{
              fontSize: 13,
              fontWeight: 600,
              overflow: 'hidden',
              textOverflow: 'ellipsis',
              whiteSpace: 'nowrap',
              maxWidth: '42vw',
            }}
            title={projectName}
          >
            {projectName}
          </span>
        ) : (
          <input
            className="field-input"
            style={{ width: 240, height: 26 }}
            value={projectName}
            onChange={(e) => onProjectNameChange(e.target.value)}
            placeholder="输入新建歌曲项目名称"
          />
        )}
        <span className="chip">{project ? SONG_STATUS_CN[project.status] ?? project.status : '新建草稿'}</span>
        <span className="mono" style={{ fontSize: 10.5, color: 'var(--text-muted)', whiteSpace: 'nowrap' }}>
          {sourceArtifact
            ? `${sourceArtifact.sample_rate ? `${(sourceArtifact.sample_rate / 1000).toFixed(1)} kHz` : '--'} · ${
                sourceArtifact.channels === 2 ? '立体声' : '单声道'
              }`
            : '等待导入原唱'}
        </span>
      </div>

      <button
        type="button"
        className="btn"
        style={{ height: 24, padding: '0 9px', fontSize: 11.5 }}
        onClick={onNewProject}
      >
        <Plus size={12} /> 新建项目
      </button>
    </div>
  );
};
