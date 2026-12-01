/**
 * PixelForge AI — Sprite Skin / Palette Variant generator.
 *
 * Pure, DOM-free core helper that clones a clip's pixel buffers and remaps
 * every visible cel onto a target skin palette via OKLab lightness-ramp
 * (default) or nearest-color matching — leaving the original clip untouched
 * so artists can generate and batch-export elemental/enemy variants in 1 click.
 */
import type { Clip } from '../types/document';
import { type PaletteRemapMode } from './craft';
export interface SkinVariantPreset {
    id: string;
    name: string;
    suffix: string;
    description: string;
    palette: readonly string[];
}
export declare const SKIN_VARIANT_PRESETS: readonly SkinVariantPreset[];
export declare function listSkinPresets(): readonly SkinVariantPreset[];
export declare function getSkinPreset(id: string): SkinVariantPreset | undefined;
export interface SkinVariantCelBuffer {
    frameIndex: number;
    layerIndex: number;
    buffer: Uint8ClampedArray;
    remappedPixels: number;
}
export interface SkinVariantPlan {
    name: string;
    palette: string[];
    mode: PaletteRemapMode;
    fps: number;
    loop: boolean;
    loopMode: Clip['loopMode'];
    layers: Array<{
        name: string;
        visible: boolean;
        opacity: number;
        linked: boolean;
        locked?: boolean;
        blend?: Clip['layers'][number]['blend'];
    }>;
    frameDurations: number[];
    cels: SkinVariantCelBuffer[];
    totalRemappedPixels: number;
}
/**
 * Compute all remapped cel buffers for a new skin variant clip derived from
 * `sourceClip`. Never mutates `sourceClip`.
 */
export declare function buildSkinVariantPlan(sourceClip: Clip, options: {
    name: string;
    palette: readonly string[];
    mode?: PaletteRemapMode;
}): SkinVariantPlan;
