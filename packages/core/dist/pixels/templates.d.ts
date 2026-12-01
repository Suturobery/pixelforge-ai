/**
 * PixelForge AI — hand-crafted Starter Sprite Templates & Style Anchor measurement.
 *
 * Pure, DOM-free 16-bit pixel-art starter masters (strictly locked to the active
 * project palette via hue-matched OKLab semantic ramps) that place cleanly at
 * native 1:1 on 32×32, crisp 2× on 64×64, and clean downscale on 16×16, with
 * ready-to-animate Motion PartRects.
 */
import type { StyleAnchor } from '../style-profile';
import type { PartRect } from '../types/document';
export type SpriteTemplateId = 'chibi-humanoid' | 'slime' | 'rpg-sword' | 'potion-flask' | 'treasure-chest' | 'stone-pedestal' | 'topdown-tree' | 'dungeon-tile';
export interface SpriteTemplateInfo {
    id: SpriteTemplateId;
    name: string;
    category: 'character' | 'creature' | 'item' | 'prop' | 'tile';
    description: string;
    hasMotionParts: boolean;
}
export interface SpriteTemplatePart {
    name: string;
    rect: PartRect;
}
export interface RenderedSpriteTemplate {
    id: SpriteTemplateId;
    name: string;
    width: number;
    height: number;
    buffer: Uint8ClampedArray;
    parts: SpriteTemplatePart[];
    bounds: {
        x: number;
        y: number;
        w: number;
        h: number;
    } | null;
    craftScore: number;
}
export declare const SPRITE_TEMPLATES: readonly SpriteTemplateInfo[];
export declare function listSpriteTemplates(): SpriteTemplateInfo[];
export declare function isSpriteTemplateId(value: string): value is SpriteTemplateId;
/**
 * Deterministically render a crisp 16-bit pixel-art starter template fitted to
 * `width × height` strictly within `palette`, with ready-to-animate Motion parts.
 */
export declare function renderSpriteTemplate(id: SpriteTemplateId, width: number, height: number, palette: readonly string[], _opts?: {
    polish?: boolean;
}): RenderedSpriteTemplate;
/**
 * Measure a finished Hero sprite frame into a compact, serializable StyleAnchor
 * so every AI IDE / Asset Brief can match exact proportions, ground line,
 * outline style, and palette colors.
 */
export declare function measureStyleAnchor(buffer: Uint8ClampedArray, width: number, height: number, meta: {
    label: string;
    clipId: string;
    frameIndex: number;
}): StyleAnchor | null;
