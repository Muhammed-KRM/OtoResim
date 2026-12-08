import type { CommandId, CommandSpec } from '@otoresim/shared-schema';
import {
  handleCanvasCropInpaint,
  handleColorApply603010,
  handleLayerCreate,
  handleLayerDelete,
  handleLayerReorder,
  handleLayerSetStyle,
  handleLayerUpdate,
  handleRelightLiveApply,
  type CommandHandler,
} from './handlers/layerCommands.js';
import {
  handlePathBendSegment,
  handlePathBooleanOp,
  handlePathCreateBezier,
} from './handlers/vectorCommands.js';
import { handleTextCreate, handleTextWarpEdge } from './handlers/textCommands.js';

export interface CommandRegistration {
  spec: CommandSpec;
  handler: CommandHandler;
}

/**
 * Central registry of deterministic editor CommandSpec definitions and handlers
 * shared by both UI interactions and the AI Director MCP layer.
 */
export class CommandRegistry {
  private readonly entries = new Map<CommandId, CommandRegistration>();

  /**
   * Registers a CommandSpec and its pure SceneDocument handler.
   */
  register(spec: CommandSpec, handler: CommandHandler): void {
    this.entries.set(spec.id, { spec, handler });
  }

  /**
   * Returns the CommandSpec for a registered CommandId.
   */
  getSpec(commandId: CommandId): CommandSpec | undefined {
    return this.entries.get(commandId)?.spec;
  }

  /**
   * Returns the execution handler for a registered CommandId.
   */
  getHandler(commandId: CommandId): CommandHandler | undefined {
    return this.entries.get(commandId)?.handler;
  }

  /**
   * Checks whether a CommandId is registered.
   */
  has(commandId: CommandId): boolean {
    return this.entries.has(commandId);
  }

  /**
   * Lists registered CommandSpecs, optionally filtered by category.
   */
  listSpecs(category?: CommandSpec['category']): CommandSpec[] {
    const specs = Array.from(this.entries.values(), (entry) => entry.spec);
    return category ? specs.filter((spec) => spec.category === category) : specs;
  }
}

const CORE_COMMAND_REGISTRATIONS: readonly CommandRegistration[] = [
  {
    spec: {
      id: 'layer.create',
      label: 'Katman Oluştur',
      category: 'layer',
      description: 'Yeni raster, şekil, eskiz rehberi, maske veya ayar katmanı oluşturur.',
      requiresAi: false,
    },
    handler: handleLayerCreate,
  },
  {
    spec: {
      id: 'layer.update',
      label: 'Katman / Sahne Güncelle',
      category: 'layer',
      description: 'Görünürlük, kilit, opaklık, blend modu, dönüşüm veya çalışma modunu günceller.',
      requiresAi: false,
    },
    handler: handleLayerUpdate,
  },
  {
    spec: {
      id: 'layer.delete',
      label: 'Katman Sil',
      category: 'layer',
      description: 'Belirtilen katmanı sahneden kaldırır.',
      requiresAi: false,
    },
    handler: handleLayerDelete,
  },
  {
    spec: {
      id: 'layer.reorder',
      label: 'Katman Sırala',
      category: 'layer',
      description: 'Katman yığını z-index sıralamasını günceller.',
      requiresAi: false,
    },
    handler: handleLayerReorder,
  },
  {
    spec: {
      id: 'layer.set_style',
      label: 'Katman Stili Uygula',
      category: 'layer',
      description: 'Stroke, Drop Shadow, Outer Glow, Blur ve blend ayarlarını günceller.',
      requiresAi: false,
    },
    handler: handleLayerSetStyle,
  },
  {
    spec: {
      id: 'path.create_bezier',
      label: 'Bezier Yolu Oluştur',
      category: 'vector',
      description: 'Bezier kontrol noktalarından düzenlenebilir vektör katmanı oluşturur.',
      requiresAi: false,
    },
    handler: handlePathCreateBezier,
  },
  {
    spec: {
      id: 'path.bend_segment',
      label: 'Bezier Düğümü Bük',
      category: 'vector',
      description: 'Mevcut vektör katmanındaki Bezier noktalarını veya kollarını düzenler.',
      requiresAi: false,
    },
    handler: handlePathBendSegment,
  },
  {
    spec: {
      id: 'path.boolean_op',
      label: 'Vektör Boolean İşlemi',
      category: 'vector',
      description: 'İki vektör katmanı üzerinde unite/subtract/intersect/exclude işlemi uygular.',
      requiresAi: false,
    },
    handler: handlePathBooleanOp,
  },
  {
    spec: {
      id: 'text.create',
      label: 'Metin Katmanı Oluştur',
      category: 'text',
      description: 'Düzenlenebilir tipografi ve warp destekli metin katmanı ekler.',
      requiresAi: false,
    },
    handler: handleTextCreate,
  },
  {
    spec: {
      id: 'text.warp_edge',
      label: 'Metin & Warp Güncelle',
      category: 'text',
      description: 'Metin içeriğini, font özelliklerini veya warp büküm eğrisini günceller.',
      requiresAi: false,
    },
    handler: handleTextWarpEdge,
  },
  {
    spec: {
      id: 'color.apply_60_30_10',
      label: '60-30-10 Renk Paleti Uygula',
      category: 'color',
      description: 'Tasarım teorisine göre 60-30-10 ana/ikincil/vurgu renk paletini uygular.',
      requiresAi: false,
    },
    handler: handleColorApply603010,
  },
  {
    spec: {
      id: 'relight.live_apply',
      label: 'Canlı Işık Uyumu',
      category: 'relight',
      description: 'Katmana deterministik renk sıcaklığı ve yönlü rim-light parametreleri uygular.',
      requiresAi: false,
    },
    handler: handleRelightLiveApply,
  },
  {
    spec: {
      id: 'canvas.crop_inpaint',
      label: 'Lokal Kırpım & Inpaint',
      category: 'ai_vision',
      description: '1.6x bağlam kutusu ile lokal kırpım/inpaint sonucunu sahneye uygular.',
      requiresAi: true,
    },
    handler: handleCanvasCropInpaint,
  },
];

/**
 * Creates a CommandRegistry pre-populated with all core OtoResim CommandSpec entries.
 */
export function createDefaultCommandRegistry(): CommandRegistry {
  const registry = new CommandRegistry();
  for (const entry of CORE_COMMAND_REGISTRATIONS) {
    registry.register(entry.spec, entry.handler);
  }
  return registry;
}
