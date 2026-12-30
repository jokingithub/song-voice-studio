import type { LucideIcon } from 'lucide-react';
import {
  Activity,
  AudioWaveform,
  Clock,
  Cpu,
  Disc3,
  Film,
  Layers,
  ListMusic,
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
      { to: '/timeline', label: '多轨与修音', icon: ListMusic, matchPrefix: '/timeline' },
      { to: '/batch', label: '批量处理', icon: Layers },
      { to: '/realtime', label: '实时变声', icon: Mic },
      { to: '/dubbing', label: '文本配音', icon: MessageSquareText },
      { to: '/video', label: '台本与视频', icon: Film, matchPrefix: '/video' },
    ],
  },
  {
    label: '工具与训练',
    items: [
      { to: '/analysis', label: '分析与修复', icon: Activity, matchPrefix: '/analysis' },
      { to: '/training', label: 'RVC 训练', icon: Cpu, matchPrefix: '/training' },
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
  if (pathname.startsWith('/timeline')) return '多轨合唱与修音';
  if (pathname.startsWith('/batch')) return '批量处理中心';
  if (pathname.startsWith('/realtime')) return '实时变声';
  if (pathname.startsWith('/dubbing')) return '文本配音';
  if (pathname.startsWith('/video')) return '台本配音与视频翻译';
  if (pathname.startsWith('/analysis')) return '声音分析与修复实验室';
  if (pathname.startsWith('/training')) return 'RVC 音色训练中心';
  if (pathname.startsWith('/voices')) return '音色库';
  if (pathname.startsWith('/models')) return '模型管理';
  if (pathname.startsWith('/history')) return '任务历史';
  if (pathname.startsWith('/settings')) return '系统设置';
  return '工作台';
}
