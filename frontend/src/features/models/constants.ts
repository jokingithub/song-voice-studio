import type { EngineKind } from '@/types/api';

export type ModelCategoryKey = 'all' | EngineKind;

export interface ModelCategoryMeta {
  key: EngineKind;
  title: string;
  shortLabel: string;
  engineTag: string;
  accent: string;
  summary: string;
}

export const MODEL_CATEGORIES: ModelCategoryMeta[] = [
  {
    key: 'uvr5',
    title: '人声与伴奏分离',
    shortLabel: '人声分离',
    engineTag: 'UVR5',
    accent: 'var(--accent-amber)',
    summary: '用于「歌曲工作台」第 2 步，将完整歌曲拆分为干净的人声干声与纯伴奏',
  },
  {
    key: 'seedvc',
    title: '零样本音色转换与实时变声',
    shortLabel: 'Seed-VC 变声',
    engineTag: 'SEED-VC',
    accent: 'var(--accent-cyan)',
    summary: '只需一段参考干声即可克隆音色，覆盖歌曲变声与低延迟麦克风实时变声',
  },
  {
    key: 'rvc',
    title: 'RVC 专属模型推理底座',
    shortLabel: 'RVC 底座',
    engineTag: 'RVC',
    accent: 'var(--accent-emerald)',
    summary: '驱动「音色库」中导入的个人 .pth 音色模型所需的运行环境与公共基础权重，所有 RVC 音色共用',
  },
  {
    key: 'cosyvoice',
    title: '文本配音与语音合成',
    shortLabel: '文本配音',
    engineTag: 'COSYVOICE3',
    accent: 'var(--accent-violet)',
    summary: '用于「文本配音」模块，输入台词结合参考声音生成自然中文或跨语种配音',
  },
];

export interface ModelRoleCopy {
  summary: string;
  badge?: string;
  badgeColor?: string;
}

export const MODEL_ROLE_COPY: Record<string, ModelRoleCopy> = {
  'bs-roformer': {
    summary: '旗舰级人声分离模型，干声最纯净、伴奏残留最少，适合作为日常主力分离引擎。',
    badge: '主力推荐',
    badgeColor: 'var(--accent-amber)',
  },
  'uvr-mdx-net-inst-hq-5': {
    summary: '轻量快速伴奏分离模型，显存占用低、处理速度快，适合老显卡或快速出伴奏。',
    badge: '轻量快速',
  },
  'seedvc-realtime': {
    summary: '专为「实时变声」优化的超低延迟流式模型，预热后单块推理稳定在约 80 ms。',
    badge: '专用实时',
    badgeColor: 'var(--accent-emerald)',
  },
  'seedvc-small-wavenet': {
    summary: '轻量均衡型零样本变声模型，生成速度较快，也可作为实时变声的备用回退模型。',
    badge: '均衡快速',
  },
  'seedvc-base-f0': {
    summary: '旗舰级歌曲变声模型（44.1 kHz + F0 音高锁定），唱歌音准与音质表现最佳。',
    badge: '歌曲推荐',
    badgeColor: 'var(--accent-cyan)',
  },
  'rvc-base-assets': {
    summary: 'RVC 变声必备公共权重（HuBERT 提取人声特征 + RMVPE 提取歌唱音高），安装一次全局生效。',
    badge: 'RVC 必装',
    badgeColor: 'var(--accent-emerald)',
  },
  'cosyvoice3-fun-0.5b': {
    summary: '本地零样本语音合成大模型，支持原声复刻、跨语种克隆以及情感/方言指令式配音。',
    badge: '配音引擎',
    badgeColor: 'var(--accent-violet)',
  },
};

export function formatBytesHuman(bytes?: number | null): string {
  if (!bytes || bytes <= 0) return '--';
  const gb = bytes / (1024 * 1024 * 1024);
  if (gb >= 1) return `${gb.toFixed(2)} GB`;
  const mb = bytes / (1024 * 1024);
  return `${mb >= 100 ? mb.toFixed(0) : mb.toFixed(1)} MB`;
}

export function formatDownloadSource(src?: string | null): string {
  if (!src) return '需手动导入';
  const lower = src.toLowerCase();
  if (lower === 'modelscope') return 'ModelScope 魔搭';
  if (lower === 'huggingface') return 'Hugging Face';
  return src;
}
