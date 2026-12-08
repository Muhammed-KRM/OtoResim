import type { WorkspaceMode } from './scene.types.js';

export interface ModeDefinition {
  id: WorkspaceMode;
  title: string;
  defaultWidth: number;
  defaultHeight: number;
  description: string;
}

export interface ColorSketchLegendItem {
  colorHex: string;
  colorName: string;
  promptLabel: string;
  targetRole: 'object' | 'light_direction' | 'pose_limb';
}

export interface DesignTheoryRule {
  id: string;
  title: string;
  category: 'color' | 'composition' | 'typography' | 'style';
  summary: string;
  tokens: string[];
}

export const WORKSPACE_MODES: readonly ModeDefinition[] = [
  {
    id: 'free',
    title: 'Serbest',
    defaultWidth: 1920,
    defaultHeight: 1080,
    description: 'Tum Photoshop + Illustrator araclari, renk kodlu eskiz ve akilli katman ayirma',
  },
  {
    id: 'thumbnail',
    title: 'Video Kapak',
    defaultWidth: 1920,
    defaultHeight: 1080,
    description: '8 katmanli kapak sablonlari, kisi dekupe, isik uyumu ve <2MB cikti',
  },
  {
    id: 'character',
    title: 'Karakter',
    defaultWidth: 1536,
    defaultHeight: 1536,
    description: 'Renk kodlu poz eskizi, ayri aksesuar katmani ve el kavrama oturtma',
  },
  {
    id: 'logo',
    title: 'Logo Studyosu',
    defaultWidth: 1024,
    defaultHeight: 1024,
    description: 'Tasarim teorisi rehberli, cok katmanli duzenlenebilir vektor/SVG logo uretimi',
  },
] as const;
