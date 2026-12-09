import type { GhostPatch, SceneDocument } from '@otoresim/shared-schema';
import { APP_CONFIG } from '../config/env.js';

export type WsStatus = 'disconnected' | 'connecting' | 'connected';

export interface StudioWsStepProgressMessage {
  type: 'step_progress';
  stage: string;
  percent?: number;
  message?: string;
  modelUsed?: string;
  correlationId?: string;
}

export interface StudioWsGhostPatchMessage {
  type: 'ghost_patch';
  patch: GhostPatch;
  reply?: string;
  modelUsed?: string;
  correlationId?: string;
}

export interface StudioWsRequestSnapshotMessage {
  type: 'request_snapshot';
  requestId?: string;
  reason?: string;
  maxSidePx?: number;
  correlationId?: string;
}

export interface StudioWsSnapshotResponseMessage {
  type: 'snapshot_response';
  requestId?: string;
  snapshotBase64: string;
  width?: number;
  height?: number;
  correlationId?: string;
}

export interface StudioWsVerificationResultMessage {
  type: 'verification_result';
  approved: boolean;
  critique?: string;
  modelUsed?: string;
  patchId?: string;
  correlationId?: string;
}

export interface StudioWsPongMessage {
  type: 'pong';
  timestamp?: string | number;
}

export interface StudioWsErrorMessage {
  type: 'error';
  code?: string;
  message: string;
  correlationId?: string;
}

export type StudioWsMessage =
  | StudioWsStepProgressMessage
  | StudioWsGhostPatchMessage
  | StudioWsRequestSnapshotMessage
  | StudioWsSnapshotResponseMessage
  | StudioWsVerificationResultMessage
  | StudioWsPongMessage
  | StudioWsErrorMessage;

export interface StudioWsChatRequest {
  message: string;
  history?: Array<{ role: string; content: string }>;
  sceneJson?: SceneDocument;
  snapshotBase64?: string;
  deepThink?: boolean;
  modelOverrides?: Record<string, string>;
  correlationId?: string;
}

export interface StudioWsSnapshotResponseOptions {
  requestId?: string;
  width?: number;
  height?: number;
  correlationId?: string;
}

export type WsMessageListener = (message: StudioWsMessage) => void;
export type WsStatusListener = (status: WsStatus) => void;

export interface StudioWsClientOptions {
  wsBaseUrl?: string;
  webSocketFactory?: (url: string) => WebSocket;
}

const KNOWN_WS_MESSAGE_TYPES: ReadonlySet<StudioWsMessage['type']> = new Set([
  'step_progress',
  'ghost_patch',
  'request_snapshot',
  'snapshot_response',
  'verification_result',
  'pong',
  'error',
]);

function normalizeWsBase(raw: string): string {
  const trimmed = raw.trim().replace(/\/+$/, '');
  if (trimmed.startsWith('https://')) {
    return `wss://${trimmed.slice('https://'.length)}`.replace(/\/api$/i, '');
  }
  if (trimmed.startsWith('http://')) {
    return `ws://${trimmed.slice('http://'.length)}`.replace(/\/api$/i, '');
  }
  return trimmed.replace(/\/api$/i, '');
}

/**
 * Derives the WebSocket base URL (ws:// or wss://) from an explicit override,
 * APP_CONFIG.apiBaseUrl, or browser window.location.
 */
export function deriveWsBaseUrl(explicitWsBaseUrl?: string): string {
  if (explicitWsBaseUrl && explicitWsBaseUrl.trim().length > 0) {
    return normalizeWsBase(explicitWsBaseUrl);
  }

  const configuredApi = APP_CONFIG.apiBaseUrl;
  if (configuredApi.startsWith('http://') || configuredApi.startsWith('https://')) {
    return normalizeWsBase(configuredApi);
  }

  if (typeof window !== 'undefined' && window.location && window.location.host) {
    const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
    return `${protocol}//${window.location.host}`;
  }

  return 'ws://127.0.0.1:8000';
}

/**
 * Builds the session WebSocket endpoint URL for a given projectId.
 */
export function buildSessionWsUrl(projectId: string, explicitWsBaseUrl?: string): string {
  const base = deriveWsBaseUrl(explicitWsBaseUrl).replace(/\/+$/, '');
  const encodedId = encodeURIComponent(projectId);
  if (base.endsWith('/ws')) {
    return `${base}/session/${encodedId}`;
  }
  return `${base}/ws/session/${encodedId}`;
}

/**
 * Safely parses an incoming WebSocket payload into a typed StudioWsMessage.
 */
export function parseStudioWsMessage(raw: unknown): StudioWsMessage | null {
  let candidate: unknown = raw;

  if (typeof raw === 'string') {
    try {
      candidate = JSON.parse(raw) as unknown;
    } catch {
      return {
        type: 'error',
        code: 'WS_PARSE_ERROR',
        message: 'Sunucudan gelen WebSocket mesajı ayrıştırılamadı.',
      };
    }
  }

  if (!candidate || typeof candidate !== 'object' || Array.isArray(candidate)) {
    return null;
  }

  const obj = candidate as Record<string, unknown>;
  const msgType = obj.type;
  if (
    typeof msgType !== 'string' ||
    !KNOWN_WS_MESSAGE_TYPES.has(msgType as StudioWsMessage['type'])
  ) {
    return null;
  }

  switch (msgType as StudioWsMessage['type']) {
    case 'step_progress': {
      const rawStep =
        typeof obj.stage === 'string' && obj.stage.length > 0
          ? obj.stage
          : typeof obj.step === 'string'
            ? obj.step
            : 'working';
      let stageLabel = rawStep;
      let fallbackPercent: number | undefined;
      if (rawStep === 'intent_check') {
        stageLabel = 'Niyet analiz ediliyor';
        fallbackPercent = 38;
      } else if (rawStep === 'orchestrating') {
        stageLabel = 'Tasarım katmanları üretiliyor';
        fallbackPercent = 68;
      } else if (rawStep === 'verifying') {
        stageLabel = 'Görsel kalite doğrulanıyor';
        fallbackPercent = 90;
      }
      return {
        type: 'step_progress',
        stage: stageLabel,
        ...(typeof obj.percent === 'number' && Number.isFinite(obj.percent)
          ? { percent: Math.max(0, Math.min(100, obj.percent)) }
          : fallbackPercent !== undefined
            ? { percent: fallbackPercent }
            : {}),
        ...(typeof obj.message === 'string' ? { message: obj.message } : {}),
        ...(typeof obj.modelUsed === 'string' ? { modelUsed: obj.modelUsed } : {}),
        ...(typeof obj.correlationId === 'string' ? { correlationId: obj.correlationId } : {}),
      };
    }

    case 'ghost_patch': {
      const rawPatch =
        obj.patch && typeof obj.patch === 'object'
          ? (obj.patch as GhostPatch)
          : obj.ghostPatch && typeof obj.ghostPatch === 'object'
            ? (obj.ghostPatch as GhostPatch)
            : null;
      if (!rawPatch) {
        return {
          type: 'error',
          code: 'WS_INVALID_PATCH',
          message: 'ghost_patch mesajında geçerli patch verisi bulunamadı.',
        };
      }
      return {
        type: 'ghost_patch',
        patch: rawPatch,
        ...(typeof obj.reply === 'string' ? { reply: obj.reply } : {}),
        ...(typeof obj.modelUsed === 'string' ? { modelUsed: obj.modelUsed } : {}),
        ...(typeof obj.correlationId === 'string' ? { correlationId: obj.correlationId } : {}),
      };
    }

    case 'request_snapshot':
      return {
        type: 'request_snapshot',
        ...(typeof obj.requestId === 'string' ? { requestId: obj.requestId } : {}),
        ...(typeof obj.reason === 'string' ? { reason: obj.reason } : {}),
        ...(typeof obj.maxSidePx === 'number' && Number.isFinite(obj.maxSidePx)
          ? { maxSidePx: obj.maxSidePx }
          : {}),
        ...(typeof obj.correlationId === 'string' ? { correlationId: obj.correlationId } : {}),
      };

    case 'snapshot_response':
      return {
        type: 'snapshot_response',
        snapshotBase64: typeof obj.snapshotBase64 === 'string' ? obj.snapshotBase64 : '',
        ...(typeof obj.requestId === 'string' ? { requestId: obj.requestId } : {}),
        ...(typeof obj.width === 'number' ? { width: obj.width } : {}),
        ...(typeof obj.height === 'number' ? { height: obj.height } : {}),
        ...(typeof obj.correlationId === 'string' ? { correlationId: obj.correlationId } : {}),
      };

    case 'verification_result':
      return {
        type: 'verification_result',
        approved: Boolean(obj.approved),
        ...(typeof obj.critique === 'string' ? { critique: obj.critique } : {}),
        ...(typeof obj.modelUsed === 'string' ? { modelUsed: obj.modelUsed } : {}),
        ...(typeof obj.patchId === 'string' ? { patchId: obj.patchId } : {}),
        ...(typeof obj.correlationId === 'string' ? { correlationId: obj.correlationId } : {}),
      };

    case 'pong':
      return {
        type: 'pong',
        ...(typeof obj.timestamp === 'string' || typeof obj.timestamp === 'number'
          ? { timestamp: obj.timestamp }
          : {}),
      };

    case 'error':
      return {
        type: 'error',
        ...(typeof obj.code === 'string' ? { code: obj.code } : {}),
        message:
          typeof obj.message === 'string' && obj.message.length > 0
            ? obj.message
            : 'WebSocket sunucu hatası oluştu.',
        ...(typeof obj.correlationId === 'string' ? { correlationId: obj.correlationId } : {}),
      };
  }
}

/**
 * Browser WebSocket client for OtoResim AI Director sessions (/ws/session/{project_id}).
 */
export class StudioWsClient {
  private readonly wsBaseUrl?: string;
  private readonly webSocketFactory?: (url: string) => WebSocket;
  private socket: WebSocket | null = null;
  private status: WsStatus = 'disconnected';
  private projectId: string | null = null;
  private readonly messageListeners = new Set<WsMessageListener>();
  private readonly statusListeners = new Set<WsStatusListener>();

  constructor(options: StudioWsClientOptions = {}) {
    this.wsBaseUrl = options.wsBaseUrl;
    this.webSocketFactory = options.webSocketFactory;
  }

  getStatus(): WsStatus {
    return this.status;
  }

  getProjectId(): string | null {
    return this.projectId;
  }

  isConnected(): boolean {
    const openState = typeof WebSocket !== 'undefined' ? WebSocket.OPEN : 1;
    return this.socket !== null && this.socket.readyState === openState;
  }

  connect(projectId: string): void {
    const trimmedId = projectId.trim();
    if (!trimmedId) {
      this.emitMessage({
        type: 'error',
        code: 'WS_MISSING_PROJECT',
        message: 'WebSocket bağlantısı için geçerli bir projectId gereklidir.',
      });
      return;
    }

    this.disconnect();
    this.projectId = trimmedId;
    this.setStatus('connecting');

    const url = buildSessionWsUrl(trimmedId, this.wsBaseUrl);
    let ws: WebSocket;

    try {
      if (this.webSocketFactory) {
        ws = this.webSocketFactory(url);
      } else if (typeof WebSocket !== 'undefined') {
        ws = new WebSocket(url);
      } else {
        this.setStatus('disconnected');
        this.emitMessage({
          type: 'error',
          code: 'WS_UNAVAILABLE',
          message: 'Bu ortamda WebSocket API desteklenmiyor.',
        });
        return;
      }
    } catch (err) {
      this.setStatus('disconnected');
      this.emitMessage({
        type: 'error',
        code: 'WS_CONNECT_FAILED',
        message: err instanceof Error ? err.message : 'WebSocket bağlantısı kurulamadı.',
      });
      return;
    }

    this.socket = ws;

    ws.onopen = () => {
      if (this.socket !== ws) return;
      this.setStatus('connected');
    };

    ws.onmessage = (event: MessageEvent) => {
      if (this.socket !== ws) return;
      const parsed = parseStudioWsMessage(event.data);
      if (parsed) {
        this.emitMessage(parsed);
      }
    };

    ws.onerror = () => {
      if (this.socket !== ws) return;
      this.emitMessage({
        type: 'error',
        code: 'WS_TRANSPORT_ERROR',
        message: 'WebSocket bağlantı hatası oluştu.',
      });
    };

    ws.onclose = () => {
      if (this.socket !== ws) return;
      this.socket = null;
      this.setStatus('disconnected');
    };
  }

  disconnect(code = 1000, reason = 'client_disconnect'): void {
    const current = this.socket;
    this.socket = null;

    if (current) {
      current.onopen = null;
      current.onmessage = null;
      current.onerror = null;
      current.onclose = null;
      try {
        const closingState = typeof WebSocket !== 'undefined' ? WebSocket.CLOSING : 2;
        const closedState = typeof WebSocket !== 'undefined' ? WebSocket.CLOSED : 3;
        if (current.readyState !== closingState && current.readyState !== closedState) {
          current.close(code, reason);
        }
      } catch {
        // Bağlantı zaten kapalıysa sessizce yoksay
      }
    }

    this.setStatus('disconnected');
  }

  sendChat(request: StudioWsChatRequest): boolean {
    const payload: Record<string, unknown> = {
      type: 'chat',
      message: request.message,
      deepThink: Boolean(request.deepThink),
    };
    if (request.history !== undefined) {
      payload.history = request.history;
    }
    if (request.sceneJson !== undefined) {
      payload.sceneJson = request.sceneJson;
    }
    if (request.snapshotBase64 !== undefined) {
      payload.snapshotBase64 = request.snapshotBase64;
    }
    if (request.modelOverrides !== undefined) {
      payload.modelOverrides = request.modelOverrides;
    }
    if (request.correlationId !== undefined) {
      payload.correlationId = request.correlationId;
    }
    return this.sendJson(payload);
  }

  sendSnapshotResponse(
    snapshotBase64: string,
    options: StudioWsSnapshotResponseOptions = {},
  ): boolean {
    const payload: Record<string, unknown> = {
      type: 'snapshot_response',
      snapshotBase64,
    };
    if (options.requestId !== undefined) {
      payload.requestId = options.requestId;
    }
    if (options.width !== undefined) {
      payload.width = options.width;
    }
    if (options.height !== undefined) {
      payload.height = options.height;
    }
    if (options.correlationId !== undefined) {
      payload.correlationId = options.correlationId;
    }
    return this.sendJson(payload);
  }

  ping(): boolean {
    return this.sendJson({
      type: 'ping',
      timestamp: Date.now(),
    });
  }

  onMessage(listener: WsMessageListener): () => void {
    this.messageListeners.add(listener);
    return () => {
      this.messageListeners.delete(listener);
    };
  }

  onStatusChange(listener: WsStatusListener): () => void {
    this.statusListeners.add(listener);
    return () => {
      this.statusListeners.delete(listener);
    };
  }

  private sendJson(payload: Record<string, unknown>): boolean {
    if (!this.isConnected() || !this.socket) {
      return false;
    }
    try {
      this.socket.send(JSON.stringify(payload));
      return true;
    } catch {
      return false;
    }
  }

  private setStatus(nextStatus: WsStatus): void {
    if (this.status === nextStatus) {
      return;
    }
    this.status = nextStatus;
    for (const listener of this.statusListeners) {
      listener(nextStatus);
    }
  }

  private emitMessage(message: StudioWsMessage): void {
    for (const listener of this.messageListeners) {
      listener(message);
    }
  }
}
