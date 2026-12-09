import { create } from 'zustand';
import type { CommandPayload, GhostPatch } from '@otoresim/shared-schema';
import type { RegionBox } from '../engine/tools/RegionAskTool.js';
import type { WsStatus } from '../services/wsClient.js';

export type AgentChatRole = 'user' | 'assistant' | 'system';

export interface ClarificationOption {
  label: string;
  promptText: string;
}

export interface AgentChatMessage {
  id: string;
  role: AgentChatRole;
  content: string;
  modelUsed?: string;
  timestamp: string;
  ghostPatchId?: string;
  clarificationOptions?: ClarificationOption[];
}

export type PendingPatchStatus = 'pending' | 'accepted' | 'rejected';

export interface PendingGhostPatchView {
  patchId: string;
  summary: string;
  rationale: string;
  commands: CommandPayload[];
  status: PendingPatchStatus;
  approvedByVlm?: boolean;
  critique?: string;
}

export interface RegionQaResult {
  question: string;
  answer: string;
  modelUsed: string;
  suggestedPatch?: GhostPatch | PendingGhostPatchView | null;
  regionBox: RegionBox;
}

export type NewAgentChatMessage = Omit<AgentChatMessage, 'id' | 'timestamp'> & {
  id?: string;
  timestamp?: string;
};

export interface AgentStoreState {
  messages: AgentChatMessage[];
  pendingPatch: PendingGhostPatchView | null;
  qaResult: RegionQaResult | null;
  deepThink: boolean;
  isLoading: boolean;
  progressStage: string | null;
  progressPercent: number;
  wsStatus: WsStatus;
  lastError: string | null;
  draftPrompt: string;

  addMessage: (message: NewAgentChatMessage) => AgentChatMessage;
  removeMessage: (id: string) => void;
  setDraftPrompt: (text: string) => void;
  setPendingPatch: (patch: PendingGhostPatchView | null) => void;
  clearPendingPatch: () => void;
  setQaResult: (result: RegionQaResult | null) => void;
  setDeepThink: (enabled: boolean) => void;
  setLoading: (loading: boolean) => void;
  setProgress: (stage: string | null, percent?: number) => void;
  setWsStatus: (status: WsStatus) => void;
  setError: (error: string | null) => void;
  startNewChat: () => void;
  reset: () => void;
}

function createMessageId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return `msg-${crypto.randomUUID()}`;
  }
  return `msg-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
}

function clampPercent(value: number): number {
  if (!Number.isFinite(value)) return 0;
  return Math.max(0, Math.min(100, Math.round(value)));
}

const INITIAL_AGENT_STATE = {
  messages: [] as AgentChatMessage[],
  pendingPatch: null as PendingGhostPatchView | null,
  qaResult: null as RegionQaResult | null,
  deepThink: false,
  isLoading: false,
  progressStage: null as string | null,
  progressPercent: 0,
  wsStatus: 'disconnected' as WsStatus,
  lastError: null as string | null,
  draftPrompt: '',
};

const AGENT_STORAGE_KEY = 'otoresim:agent:v1';

interface PersistedAgentState {
  messages: AgentChatMessage[];
  pendingPatch: PendingGhostPatchView | null;
  deepThink: boolean;
  draftPrompt: string;
}

function loadPersistedAgent(): Partial<PersistedAgentState> {
  try {
    if (typeof window === 'undefined' || !window.localStorage) return {};
    const raw = window.localStorage.getItem(AGENT_STORAGE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as Partial<PersistedAgentState>;
    return {
      messages: Array.isArray(parsed.messages) ? parsed.messages : [],
      pendingPatch: parsed.pendingPatch ?? null,
      deepThink: Boolean(parsed.deepThink),
      draftPrompt: typeof parsed.draftPrompt === 'string' ? parsed.draftPrompt : '',
    };
  } catch {
    return {};
  }
}

function savePersistedAgent(state: AgentStoreState): void {
  try {
    if (typeof window === 'undefined' || !window.localStorage) return;
    const payload: PersistedAgentState = {
      messages: state.messages.slice(-60),
      pendingPatch: state.pendingPatch,
      deepThink: state.deepThink,
      draftPrompt: state.draftPrompt,
    };
    window.localStorage.setItem(AGENT_STORAGE_KEY, JSON.stringify(payload));
  } catch {
    // Yoksay
  }
}

function clearPersistedAgent(): void {
  try {
    if (typeof window !== 'undefined' && window.localStorage) {
      window.localStorage.removeItem(AGENT_STORAGE_KEY);
    }
  } catch {
    // Yoksay
  }
}

const persistedAgent = loadPersistedAgent();

export const useAgentStore = create<AgentStoreState>()((set) => ({
  ...INITIAL_AGENT_STATE,
  ...persistedAgent,

  addMessage: (incoming) => {
    const created: AgentChatMessage = {
      id: incoming.id ?? createMessageId(),
      role: incoming.role,
      content: incoming.content,
      timestamp: incoming.timestamp ?? new Date().toISOString(),
      ...(incoming.modelUsed !== undefined ? { modelUsed: incoming.modelUsed } : {}),
      ...(incoming.ghostPatchId !== undefined ? { ghostPatchId: incoming.ghostPatchId } : {}),
      ...(incoming.clarificationOptions !== undefined
        ? { clarificationOptions: incoming.clarificationOptions }
        : {}),
    };
    set((state) => ({
      messages: [...state.messages, created],
    }));
    return created;
  },

  removeMessage: (id) => {
    set((state) => ({
      messages: state.messages.filter((m) => m.id !== id),
    }));
  },

  setDraftPrompt: (text) => {
    set({ draftPrompt: text });
  },

  setPendingPatch: (patch) => {
    set({ pendingPatch: patch });
  },

  clearPendingPatch: () => {
    set({ pendingPatch: null });
  },

  setQaResult: (result) => {
    set({ qaResult: result });
  },

  setDeepThink: (enabled) => {
    set({ deepThink: Boolean(enabled) });
  },

  setLoading: (loading) => {
    const next = Boolean(loading);
    set(
      next
        ? { isLoading: true, lastError: null }
        : { isLoading: false, progressStage: null, progressPercent: 0 },
    );
  },

  setProgress: (stage, percent) => {
    set((state) => ({
      progressStage: stage,
      progressPercent: percent !== undefined ? clampPercent(percent) : state.progressPercent,
    }));
  },

  setWsStatus: (status) => {
    set({ wsStatus: status });
  },

  setError: (error) => {
    set({
      lastError: error,
      ...(error ? { isLoading: false, progressStage: null, progressPercent: 0 } : {}),
    });
  },

  startNewChat: () => {
    set((state) => ({
      ...INITIAL_AGENT_STATE,
      messages: [],
      wsStatus: state.wsStatus,
      deepThink: state.deepThink,
    }));
  },

  reset: () => {
    clearPersistedAgent();
    set({
      ...INITIAL_AGENT_STATE,
      messages: [],
    });
  },
}));

useAgentStore.subscribe((state, prev) => {
  if (
    state.messages !== prev.messages ||
    state.pendingPatch !== prev.pendingPatch ||
    state.deepThink !== prev.deepThink ||
    state.draftPrompt !== prev.draftPrompt
  ) {
    savePersistedAgent(state);
  }
});
