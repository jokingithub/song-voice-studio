declare global {
  interface Window {
    __SVS_API_URL__?: string;
    __TAURI_INTERNALS__?: { invoke?: (cmd: string, args?: Record<string, unknown>) => Promise<unknown> };
    __TAURI__?: { core?: { invoke?: (cmd: string, args?: Record<string, unknown>) => Promise<unknown> } };
  }
}

export function detectDefaultDesktopApiUrl(): string {
  if (typeof window === 'undefined') return 'http://127.0.0.1:8000';
  if (window.__SVS_API_URL__) {
    return String(window.__SVS_API_URL__).replace(/\/$/, '');
  }
  const { protocol, hostname, port, origin } = window.location;
  if (
    (hostname === '127.0.0.1' || hostname === 'localhost') &&
    protocol.startsWith('http') &&
    port &&
    port !== '4173' &&
    port !== '5173' &&
    port !== '5174'
  ) {
    return origin;
  }
  return 'http://127.0.0.1:8000';
}

export function isTauriDesktop(): boolean {
  return typeof window !== 'undefined' && Boolean(window.__TAURI_INTERNALS__ || window.__TAURI__);
}

async function invokeTauri<T = unknown>(cmd: string, args: Record<string, unknown> = {}): Promise<T> {
  if (window.__TAURI__?.core?.invoke) {
    return (await window.__TAURI__.core.invoke(cmd, args)) as T;
  }
  if (window.__TAURI_INTERNALS__?.invoke) {
    return (await window.__TAURI_INTERNALS__.invoke(cmd, args)) as T;
  }
  throw new Error('非桌面壳环境');
}

export async function openFolderDesktop(pathStr: string): Promise<'opened' | 'copied' | 'noop'> {
  if (!pathStr) return 'noop';
  if (isTauriDesktop()) {
    try {
      await invokeTauri('open_path_in_explorer', { path: pathStr });
      return 'opened';
    } catch {
      // fall back to clipboard
    }
  }
  try {
    await navigator.clipboard.writeText(pathStr);
    return 'copied';
  } catch {
    return 'noop';
  }
}

export async function pickDirectoryDesktop(title: string): Promise<string | null> {
  if (!isTauriDesktop()) return null;
  try {
    const picked = await invokeTauri<string | null>('pick_directory', { title });
    return picked || null;
  } catch {
    return null;
  }
}
