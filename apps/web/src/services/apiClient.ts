import type {
  CommandActor,
  CommandId,
  SceneDocument,
  WorkspaceMode,
} from '@otoresim/shared-schema';
import { APP_CONFIG } from '../config/env.js';

export interface HealthResponse {
  status: string;
  database: string;
  dbConnected: boolean;
  proxyReachable: boolean;
}

export interface ModelsResponse {
  proxyReachable: boolean;
  roles: Record<string, string>;
  availableModels: string[];
}

export interface SystemLogEntry {
  id: string;
  correlationId: string;
  level: string;
  source: string;
  eventCode: string;
  message: string;
}

export interface FunctionTraceEntry {
  id: string;
  correlationId: string;
  module: string;
  functionName: string;
  durationMs: number;
  status: string;
}

export interface ErrorLogEntry {
  id: string;
  correlationId: string;
  source: string;
  errorType: string;
  message: string;
  recoveryAction: string;
}

export interface RecentLogsResponse {
  systemLogs: SystemLogEntry[];
  functionTraces: FunctionTraceEntry[];
  errorLogs: ErrorLogEntry[];
}

export interface ClientErrorPayload {
  error_type: string;
  message: string;
  stack_trace?: string;
  context_vars?: Record<string, unknown>;
  recovery_action?: string;
}

export interface ClientErrorResponse {
  id: string;
  correlationId: string;
  status: string;
}

export interface ProjectSummary {
  id: string;
  name: string;
  mode: WorkspaceMode;
  width: number;
  height: number;
  snapshot_count: number;
  created_at: string;
  updated_at: string;
}

export interface ProjectDetail extends ProjectSummary {
  scene_json: SceneDocument;
}

export interface CreateProjectPayload {
  name: string;
  mode?: WorkspaceMode;
  width?: number;
  height?: number;
  scene_json?: SceneDocument;
}

export interface UpdateProjectPayload {
  name?: string;
  mode?: WorkspaceMode;
  width?: number;
  height?: number;
  scene_json?: SceneDocument;
}

export interface SnapshotCreatePayload {
  label?: string;
  scene_json?: SceneDocument;
}

export interface ProjectSnapshot {
  id: string;
  project_id: string;
  version: number;
  label: string;
  scene_json: SceneDocument;
  created_at: string;
}

export interface ProjectAsset {
  id: string;
  project_id: string;
  storage_key: string;
  mime_type: string;
  sha256: string;
  size_bytes: number;
  url: string;
  created_at: string;
}

export interface CommandAuditPayload {
  actor: CommandActor;
  command_id: CommandId | string;
  params: Record<string, unknown>;
  scene_hash_before?: string;
  scene_hash_after?: string;
  duration_ms?: number;
}

export interface CommandAuditResponse {
  status: string;
  projectId: string;
  correlationId: string;
}

export class ApiError extends Error {
  readonly status: number;
  readonly code: string;
  readonly recoveryAction?: string;
  readonly correlationId?: string;

  constructor(
    status: number,
    message: string,
    options?: { code?: string; recoveryAction?: string; correlationId?: string },
  ) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.code = options?.code ?? 'API_ERROR';
    this.recoveryAction = options?.recoveryAction;
    this.correlationId = options?.correlationId;
  }
}

export function createCorrelationId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return `ui-${crypto.randomUUID()}`;
  }
  return `ui-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
}

function resolveUrl(path: string): string {
  const base = APP_CONFIG.apiBaseUrl.replace(/\/+$/, '');
  const suffix = path.startsWith('/') ? path : `/${path}`;
  return `${base}${suffix}`;
}

async function requestJson<T>(
  path: string,
  init: RequestInit = {},
  correlationId?: string,
): Promise<T> {
  const cid = correlationId ?? createCorrelationId();
  const headers = new Headers(init.headers);
  headers.set('X-Correlation-ID', cid);

  if (init.body && !(init.body instanceof FormData) && !headers.has('Content-Type')) {
    headers.set('Content-Type', 'application/json');
  }

  const response = await fetch(resolveUrl(path), {
    ...init,
    headers,
  });

  if (!response.ok) {
    let errorCode = 'HTTP_ERROR';
    let message = `Istek basarisiz oldu (${response.status})`;
    let recoveryAction: string | undefined;
    let respCid = response.headers.get('X-Correlation-ID') ?? cid;

    try {
      const payload = (await response.json()) as Record<string, unknown>;
      if (typeof payload.error === 'string') errorCode = payload.error;
      if (typeof payload.message === 'string') message = payload.message;
      else if (typeof payload.detail === 'string') message = payload.detail;
      if (typeof payload.recoveryAction === 'string') recoveryAction = payload.recoveryAction;
      if (typeof payload.correlationId === 'string') respCid = payload.correlationId;
    } catch {
      // JSON gövdesi yoksa varsayılan hata mesajı korunur
    }

    throw new ApiError(response.status, message, {
      code: errorCode,
      recoveryAction,
      correlationId: respCid,
    });
  }

  return (await response.json()) as T;
}

export const apiClient = {
  getHealth(correlationId?: string): Promise<HealthResponse> {
    return requestJson<HealthResponse>('/health', { method: 'GET' }, correlationId);
  },

  getModels(correlationId?: string): Promise<ModelsResponse> {
    return requestJson<ModelsResponse>('/models', { method: 'GET' }, correlationId);
  },

  getRecentLogs(limit = 30, correlationId?: string): Promise<RecentLogsResponse> {
    const safeLimit = Math.max(1, Math.min(100, Math.round(limit)));
    return requestJson<RecentLogsResponse>(
      `/logs/recent?limit=${safeLimit}`,
      { method: 'GET' },
      correlationId,
    );
  },

  reportClientError(
    payload: ClientErrorPayload,
    correlationId?: string,
  ): Promise<ClientErrorResponse> {
    return requestJson<ClientErrorResponse>(
      '/logs/client-error',
      { method: 'POST', body: JSON.stringify(payload) },
      correlationId,
    );
  },

  listProjects(correlationId?: string): Promise<ProjectSummary[]> {
    return requestJson<ProjectSummary[]>('/projects', { method: 'GET' }, correlationId);
  },

  createProject(
    payload: CreateProjectPayload,
    correlationId?: string,
  ): Promise<ProjectDetail> {
    return requestJson<ProjectDetail>(
      '/projects',
      { method: 'POST', body: JSON.stringify(payload) },
      correlationId,
    );
  },

  getProject(projectId: string, correlationId?: string): Promise<ProjectDetail> {
    return requestJson<ProjectDetail>(
      `/projects/${encodeURIComponent(projectId)}`,
      { method: 'GET' },
      correlationId,
    );
  },

  updateProject(
    projectId: string,
    payload: UpdateProjectPayload,
    correlationId?: string,
  ): Promise<ProjectDetail> {
    return requestJson<ProjectDetail>(
      `/projects/${encodeURIComponent(projectId)}`,
      { method: 'PUT', body: JSON.stringify(payload) },
      correlationId,
    );
  },

  deleteProject(
    projectId: string,
    correlationId?: string,
  ): Promise<{ id: string; deleted: boolean }> {
    return requestJson<{ id: string; deleted: boolean }>(
      `/projects/${encodeURIComponent(projectId)}`,
      { method: 'DELETE' },
      correlationId,
    );
  },

  listSnapshots(projectId: string, correlationId?: string): Promise<ProjectSnapshot[]> {
    return requestJson<ProjectSnapshot[]>(
      `/projects/${encodeURIComponent(projectId)}/snapshots`,
      { method: 'GET' },
      correlationId,
    );
  },

  createSnapshot(
    projectId: string,
    payload: SnapshotCreatePayload = {},
    correlationId?: string,
  ): Promise<ProjectSnapshot> {
    return requestJson<ProjectSnapshot>(
      `/projects/${encodeURIComponent(projectId)}/snapshots`,
      { method: 'POST', body: JSON.stringify(payload) },
      correlationId,
    );
  },

  uploadAsset(
    projectId: string,
    file: File | Blob,
    correlationId?: string,
  ): Promise<ProjectAsset> {
    const formData = new FormData();
    formData.append('file', file);
    return requestJson<ProjectAsset>(
      `/projects/${encodeURIComponent(projectId)}/assets`,
      { method: 'POST', body: formData },
      correlationId,
    );
  },

  getAssetUrl(projectId: string, assetId: string): string {
    return resolveUrl(
      `/projects/${encodeURIComponent(projectId)}/assets/${encodeURIComponent(assetId)}`,
    );
  },

  recordCommandAudit(
    projectId: string,
    payload: CommandAuditPayload,
    correlationId?: string,
  ): Promise<CommandAuditResponse> {
    return requestJson<CommandAuditResponse>(
      `/projects/${encodeURIComponent(projectId)}/commands/audit`,
      { method: 'POST', body: JSON.stringify(payload) },
      correlationId,
    );
  },

  agentChat(
    payload: {
      projectId: string;
      message: string;
      history?: Array<{ role: string; content: string }>;
      sceneJson?: SceneDocument;
      snapshotBase64?: string;
      deepThink?: boolean;
      modelOverrides?: Record<string, string>;
    },
    correlationId?: string,
    signal?: AbortSignal,
  ): Promise<{
    reply: string;
    ghostPatch?: {
      patchId: string;
      summary: string;
      rationale: string;
      commands: Array<{ actor: CommandActor; commandId: CommandId; params: Record<string, unknown> }>;
      status?: string;
    } | null;
    clarificationOptions?: Array<{ label: string; promptText: string }>;
    executedVerification: boolean;
    modelUsed: string;
    correlationId: string;
  }> {
    return requestJson(
      '/agent/chat',
      { method: 'POST', body: JSON.stringify(payload), signal },
      correlationId,
    );
  },

  agentVisualQa(
    payload: {
      projectId: string;
      question: string;
      globalPngB64: string;
      cropPngB64: string;
      regionLayersJson?: unknown[];
      deepThink?: boolean;
    },
    correlationId?: string,
  ): Promise<{
    answer: string;
    suggestedPatch?: {
      patchId: string;
      summary: string;
      rationale: string;
      commands: Array<{ actor: CommandActor; commandId: CommandId; params: Record<string, unknown> }>;
      status?: string;
    } | null;
    modelUsed: string;
    correlationId: string;
  }> {
    return requestJson(
      '/agent/qa',
      { method: 'POST', body: JSON.stringify(payload) },
      correlationId,
    );
  },

  visionSketchToLayers(
    payload: {
      projectId: string;
      sketchPngB64: string;
      backgroundPngB64?: string;
      legend?: Array<Record<string, unknown>>;
      useAi?: boolean;
    },
    correlationId?: string,
  ): Promise<{
    layers: Array<Record<string, unknown>>;
    lightAngleDeg?: number | null;
    correlationId: string;
  }> {
    return requestJson(
      '/vision/sketch-to-layers',
      { method: 'POST', body: JSON.stringify(payload) },
      correlationId,
    );
  },

  visionRegionInpaint(
    payload: {
      projectId: string;
      canvasPngB64: string;
      regionBox: [number, number, number, number];
      prompt: string;
      featherPx?: number;
      useAi?: boolean;
    },
    correlationId?: string,
  ): Promise<{
    patchedCropPngB64: string;
    cropBox: number[];
    modelUsed: string;
    correlationId: string;
  }> {
    return requestJson(
      '/vision/region-inpaint',
      { method: 'POST', body: JSON.stringify(payload) },
      correlationId,
    );
  },

  visionRelight(
    payload: {
      projectId: string;
      foregroundPngB64: string;
      backgroundPngB64: string;
      mode?: 'live' | 'ai';
      bbox?: number[];
      lightAngleDeg?: number;
      strength?: number;
      promptHint?: string;
    },
    correlationId?: string,
  ): Promise<{
    relightedPngB64: string;
    rimColorHex: string;
    mode: 'live' | 'ai';
    correlationId: string;
  }> {
    return requestJson(
      '/vision/relight',
      { method: 'POST', body: JSON.stringify(payload) },
      correlationId,
    );
  },

  visionDetectObjects(
    payload: {
      projectId: string;
      imagePngB64: string;
      granularity?: 'standard' | 'detailed';
    },
    correlationId?: string,
  ): Promise<{
    objects: Array<Record<string, unknown>>;
    modelUsed: string;
    sam2Available: boolean;
    correlationId: string;
  }> {
    return requestJson(
      '/vision/detect-objects',
      { method: 'POST', body: JSON.stringify(payload) },
      correlationId,
    );
  },

  visionDecompose(
    payload: {
      projectId: string;
      imagePngB64: string;
      selectedItems?: Array<Record<string, unknown> | string>;
    },
    correlationId?: string,
  ): Promise<{
    layers: Array<Record<string, unknown>>;
    backgroundPngB64: string;
    correlationId: string;
    qualityReport?: {
      rounds?: number;
      repaired_layers?: string[];
      remaining_issues?: Array<Record<string, unknown>>;
      orphan_ratio?: number;
    } | null;
  }> {
    return requestJson(
      '/vision/decompose',
      { method: 'POST', body: JSON.stringify(payload) },
      correlationId,
    );
  },

  designTheoryCatalog(
    topic?: string,
    correlationId?: string,
  ): Promise<{
    rules: Array<Record<string, unknown>>;
    sampleCards: Array<Record<string, unknown>>;
    correlationId: string;
  }> {
    const query = topic ? `?topic=${encodeURIComponent(topic)}` : '';
    return requestJson(`/design-theory/catalog${query}`, { method: 'GET' }, correlationId);
  },

  designTheoryPalette(
    payload: { primaryHex: string; scheme?: string; backgroundHex?: string },
    correlationId?: string,
  ): Promise<Record<string, unknown>> {
    return requestJson(
      '/design-theory/palette',
      { method: 'POST', body: JSON.stringify(payload) },
      correlationId,
    );
  },

  designTheoryGenerateLogo(
    payload: {
      brandName: string;
      style: string;
      primaryHex: string;
      scheme?: string;
      frameStyle?: string;
      lineStyle?: string;
      useAi?: boolean;
    },
    correlationId?: string,
  ): Promise<{
    layers: Array<{
      id: string;
      role: string;
      name: string;
      svgMarkup?: string;
      svg_markup?: string;
      fillHex?: string;
      strokeHex?: string;
    }>;
    svg: string;
  }> {
    return requestJson(
      '/design-theory/generate-logo',
      { method: 'POST', body: JSON.stringify(payload) },
      correlationId,
    );
  },

  visionCharacterPose(
    payload: { projectId: string; sketchPngB64: string },
    correlationId?: string,
  ): Promise<Record<string, unknown>> {
    return requestJson(
      '/vision/character-pose',
      { method: 'POST', body: JSON.stringify(payload) },
      correlationId,
    );
  },

  visionPoseToCharacter(
    payload: {
      projectId: string;
      sketchPngB64: string;
      characterPrompt: string;
      propPrompt?: string | null;
      useAi?: boolean;
    },
    correlationId?: string,
  ): Promise<{
    poseDescription: string;
    characterPngB64: string;
    propPngB64?: string | null;
    rightArmAngleDeg?: number | null;
    leftArmAngleDeg?: number | null;
    propAngleDeg?: number | null;
    modelUsed: string;
    correlationId: string;
  }> {
    return requestJson(
      '/vision/pose-to-character',
      { method: 'POST', body: JSON.stringify(payload) },
      correlationId,
    );
  },

  visionCropStitch(
    payload: {
      projectId: string;
      targetLayerId?: string;
      propLayerId?: string;
      characterPngB64: string;
      propPngB64: string;
      handBbox: [number, number, number, number];
      prompt?: string;
      featherPx?: number;
      useAi?: boolean;
    },
    correlationId?: string,
  ): Promise<{
    stitchedCharacterPngB64: string;
    upperFingerMaskPngB64: string;
    cropBox: number[];
    outsideMaxDiff: number;
    modelUsed: string;
    correlationId: string;
  }> {
    return requestJson(
      '/vision/crop-stitch',
      { method: 'POST', body: JSON.stringify(payload) },
      correlationId,
    );
  },
};
