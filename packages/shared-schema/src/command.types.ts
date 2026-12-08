export type CommandActor = 'user' | 'ai_agent';

export type CommandId =
  | 'layer.create'
  | 'layer.update'
  | 'layer.delete'
  | 'layer.reorder'
  | 'layer.set_style'
  | 'path.create_bezier'
  | 'path.bend_segment'
  | 'path.boolean_op'
  | 'text.create'
  | 'text.warp_edge'
  | 'color.apply_60_30_10'
  | 'relight.live_apply'
  | 'canvas.crop_inpaint';

export interface CommandSpec {
  id: CommandId;
  label: string;
  category: 'layer' | 'vector' | 'text' | 'color' | 'relight' | 'ai_vision';
  description: string;
  requiresAi: boolean;
}

export interface CommandPayload<TParams extends Record<string, unknown> = Record<string, unknown>> {
  commandId: CommandId;
  params: TParams;
  actor: CommandActor;
  correlationId?: string;
}

export interface GhostPatch {
  patchId: string;
  summary: string;
  rationale: string;
  commands: CommandPayload[];
  status: 'pending' | 'applied' | 'rejected';
}

export interface ExecutionResult {
  ok: boolean;
  commandId: CommandId;
  sceneVersion: number;
  durationMs: number;
  errorMessage?: string;
}
