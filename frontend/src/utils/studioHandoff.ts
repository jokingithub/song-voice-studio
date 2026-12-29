import type { AnalysisSuggestions, ScriptLine } from '@/types/api';

const KEY_DUBBING_PROMPT = 'svs_handoff_dubbing_prompt';
const KEY_ANALYSIS_SUGGESTIONS = 'svs_handoff_analysis_suggestions';
const KEY_SCRIPT_LINES = 'svs_handoff_script_lines';

export interface DubbingPromptHandoff {
  text: string;
  artifactId?: string;
  filename?: string;
}

export interface AnalysisSuggestionsHandoff {
  projectId: string;
  artifactId: string;
  suggestions: AnalysisSuggestions;
}

export interface ScriptLinesHandoff {
  projectId: string;
  lines: ScriptLine[];
}

export function setDubbingPromptHandoff(data: DubbingPromptHandoff): void {
  try {
    sessionStorage.setItem(KEY_DUBBING_PROMPT, JSON.stringify(data));
  } catch {}
}

export function peekDubbingPromptHandoff(): DubbingPromptHandoff | null {
  try {
    const raw = sessionStorage.getItem(KEY_DUBBING_PROMPT);
    return raw ? (JSON.parse(raw) as DubbingPromptHandoff) : null;
  } catch {
    return null;
  }
}

export function clearDubbingPromptHandoff(): void {
  try {
    sessionStorage.removeItem(KEY_DUBBING_PROMPT);
  } catch {}
}

export function setAnalysisSuggestionsHandoff(data: AnalysisSuggestionsHandoff): void {
  try {
    sessionStorage.setItem(KEY_ANALYSIS_SUGGESTIONS, JSON.stringify(data));
  } catch {}
}

export function consumeAnalysisSuggestionsHandoff(projectId?: string): AnalysisSuggestionsHandoff | null {
  try {
    const raw = sessionStorage.getItem(KEY_ANALYSIS_SUGGESTIONS);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as AnalysisSuggestionsHandoff;
    if (projectId && parsed.projectId !== projectId) return null;
    sessionStorage.removeItem(KEY_ANALYSIS_SUGGESTIONS);
    return parsed;
  } catch {
    return null;
  }
}

export function setScriptLinesHandoff(data: ScriptLinesHandoff): void {
  try {
    sessionStorage.setItem(KEY_SCRIPT_LINES, JSON.stringify(data));
  } catch {}
}

export function consumeScriptLinesHandoff(): ScriptLinesHandoff | null {
  try {
    const raw = sessionStorage.getItem(KEY_SCRIPT_LINES);
    if (!raw) return null;
    sessionStorage.removeItem(KEY_SCRIPT_LINES);
    return JSON.parse(raw) as ScriptLinesHandoff;
  } catch {
    return null;
  }
}
