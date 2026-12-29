import type { LucideIcon } from 'lucide-react';
import {
  AudioWaveform,
  Clock,
  Disc3,
  MessageSquareText,
  Mic,
  Package,
  SlidersHorizontal,
} from 'lucide-react';

export interface NavItem {
  to: string;
  label: string;
  icon: LucideIcon;
  matchPrefix?: string;
}

export interface NavGroup {
  label: string;
  items: NavItem[];
}

export const NAV_GROUPS: NavGroup[] = [
  {
    label: '创作',
    items: [
      { to: '/projects', label: '歌曲工作台', icon: AudioWaveform, matchPrefix: '/projects' },
      { to: '/realtime', label: '实时变声', icon: Mic },
      { to: '/dubbing', label: '文本配音', icon: MessageSquareText },
    ],
  },
  {
    label: '资产与引擎',
    items: [
      { to: '/voices', label: '音色库', icon: Disc3 },
      { to: '/models', label: '模型管理', icon: Package },
      { to: '/history', label: '任务历史', icon: Clock },
    ],
  },
  {
    label: '环境',
    items: [{ to: '/settings', label: '系统设置', icon: SlidersHorizontal }],
  },
];

export function pageTitleForPath(pathname: string): string {
  if (pathname.startsWith('/projects')) return '歌曲工作台';
  if (pathname.startsWith('/realtime')) return '实时变声';
  if (pathname.startsWith('/dubbing')) return '文本配音';
  if (pathname.startsWith('/voices')) return '音色库';
  if (pathname.startsWith('/models')) return '模型管理';
  if (pathname.startsWith('/history')) return '任务历史';
  if (pathname.startsWith('/settings')) return '系统设置';
  return '工作台';
}
