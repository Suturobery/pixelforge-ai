"use strict";
/**
 * PixelForge AI — project style profile.
 *
 * This is deliberately a small, serializable contract that every generation
 * surface can share. It is not an instruction channel: all values are
 * bounded data and become descriptive prompt tags only at the AI boundary.
 */
Object.defineProperty(exports, "__esModule", { value: true });
exports.DEFAULT_STYLE_PROFILE = exports.STYLE_ANCHOR_OUTLINES = exports.STYLE_CAMERA_ANGLES = exports.STYLE_PALETTE_MODES = exports.STYLE_OUTLINES = exports.STYLE_LIGHTING = exports.STYLE_FEEDBACK_CUE_MAX = exports.STYLE_FEEDBACK_MAX_CUES = exports.STYLE_REFERENCE_SIZES = exports.STYLE_REFERENCE_MAX_PNG_BASE64 = exports.STYLE_REFERENCE_MAX_LABEL = exports.STYLE_PROFILE_MAX_REFERENCES = exports.STYLE_PROFILE_MAX_NOTES = exports.STYLE_PROFILE_MAX_DIRECTION = exports.STYLE_PROFILE_MAX_NAME = void 0;
exports.defaultStyleProfile = defaultStyleProfile;
exports.parseStyleProfile = parseStyleProfile;
exports.cloneStyleProfile = cloneStyleProfile;
exports.styleProfilePromptTags = styleProfilePromptTags;
exports.STYLE_PROFILE_MAX_NAME = 48;
exports.STYLE_PROFILE_MAX_DIRECTION = 180;
exports.STYLE_PROFILE_MAX_NOTES = 480;
exports.STYLE_PROFILE_MAX_REFERENCES = 6;
exports.STYLE_REFERENCE_MAX_LABEL = 80;
/** Base64 cap for an embedded reference sprite (≈12 KB decoded PNG). */
exports.STYLE_REFERENCE_MAX_PNG_BASE64 = 16384;
/** Supported reference sprite sizes for the Create-from-Reference workflow. */
exports.STYLE_REFERENCE_SIZES = [16, 32];
exports.STYLE_FEEDBACK_MAX_CUES = 4;
exports.STYLE_FEEDBACK_CUE_MAX = 72;
exports.STYLE_LIGHTING = ['top-left', 'top', 'front', 'flat'];
exports.STYLE_OUTLINES = ['dark-1px', 'light-1px', 'none'];
exports.STYLE_PALETTE_MODES = ['enforce', 'prefer', 'none'];
exports.STYLE_CAMERA_ANGLES = ['side view', 'front', '3/4 view', 'top-down', 'isometric'];
exports.STYLE_ANCHOR_OUTLINES = ['dark-ink', 'sel-out', 'lineless'];
exports.DEFAULT_STYLE_PROFILE = Object.freeze({
    enabled: true,
    name: 'Project style',
    artDirection: 'clean readable pixel-art game assets',
    lighting: 'top-left',
    outline: 'dark-1px',
    paletteMode: 'enforce',
    transparentBackground: true,
    cameraAngle: 'side view',
    notes: '',
    references: [],
    feedback: { prefer: [], avoid: [] },
});
function defaultStyleProfile() {
    return {
        ...exports.DEFAULT_STYLE_PROFILE,
        references: [],
        feedback: { prefer: [], avoid: [] },
    };
}
function isRecord(value) {
    return typeof value === 'object' && value !== null && !Array.isArray(value);
}
function validString(value, max) {
    return typeof value === 'string' && value.trim().length <= max;
}
function isSafeId(value) {
    return typeof value === 'string' && /^[a-z0-9_-]{1,80}$/i.test(value);
}
function parseStyleReferences(value) {
    if (value === undefined)
        return []; // profile v1 compatibility
    if (!Array.isArray(value) || value.length > exports.STYLE_PROFILE_MAX_REFERENCES)
        return null;
    const seen = new Set();
    const refs = [];
    for (const raw of value) {
        if (!isRecord(raw) || !validString(raw.label, exports.STYLE_REFERENCE_MAX_LABEL)) {
            return null;
        }
        const label = raw.label.trim();
        if (!label)
            return null;
        // Embedded imported reference: PNG payload + native size, ids empty.
        if (raw.pngBase64 !== undefined) {
            const w = raw.width;
            const h = raw.height;
            if (typeof raw.pngBase64 !== 'string' ||
                raw.pngBase64.length === 0 ||
                raw.pngBase64.length > exports.STYLE_REFERENCE_MAX_PNG_BASE64 ||
                !/^[A-Za-z0-9+/=]+$/.test(raw.pngBase64) ||
                typeof w !== 'number' ||
                typeof h !== 'number' ||
                w !== h ||
                (w !== 16 && w !== 32) ||
                raw.clipId !== '' ||
                raw.frameId !== '') {
                return null;
            }
            const key = `png\u0000${label.toLowerCase()}`;
            if (seen.has(key))
                return null;
            seen.add(key);
            refs.push({ clipId: '', frameId: '', label, pngBase64: raw.pngBase64, width: w, height: h });
            continue;
        }
        if (!isSafeId(raw.clipId) || !isSafeId(raw.frameId)) {
            return null;
        }
        const key = `${raw.clipId}\u0000${raw.frameId}`;
        if (seen.has(key))
            return null;
        seen.add(key);
        refs.push({ clipId: raw.clipId, frameId: raw.frameId, label });
    }
    return refs;
}
function parseFeedbackCues(value) {
    if (!Array.isArray(value) || value.length > exports.STYLE_FEEDBACK_MAX_CUES)
        return null;
    const seen = new Set();
    const cues = [];
    for (const raw of value) {
        if (typeof raw !== 'string' || raw.length > exports.STYLE_FEEDBACK_CUE_MAX || /[\u0000-\u001f\u007f]/.test(raw))
            return null;
        const cue = raw.trim().replace(/\s+/g, ' ');
        if (!cue || cue.length > exports.STYLE_FEEDBACK_CUE_MAX || seen.has(cue.toLowerCase()))
            return null;
        seen.add(cue.toLowerCase());
        cues.push(cue);
    }
    return cues;
}
function parseStyleFeedback(value) {
    if (value === undefined)
        return { prefer: [], avoid: [] }; // profile v2 compatibility
    if (!isRecord(value))
        return null;
    const prefer = parseFeedbackCues(value.prefer);
    const avoid = parseFeedbackCues(value.avoid);
    if (!prefer || !avoid)
        return null;
    return { prefer, avoid };
}
function parseStyleAnchor(value) {
    if (value === undefined || value === null)
        return undefined;
    if (!isRecord(value))
        return null;
    if (!validString(value.label, 64) ||
        !value.label.trim() ||
        !isSafeId(value.clipId) ||
        typeof value.frameIndex !== 'number' ||
        !Number.isInteger(value.frameIndex) ||
        value.frameIndex < 0 ||
        typeof value.canvasWidth !== 'number' ||
        typeof value.canvasHeight !== 'number' ||
        typeof value.spriteWidth !== 'number' ||
        typeof value.spriteHeight !== 'number' ||
        typeof value.heightRatio !== 'number' ||
        typeof value.bottomMargin !== 'number' ||
        typeof value.craftScore !== 'number' ||
        typeof value.pinnedAt !== 'number' ||
        !exports.STYLE_ANCHOR_OUTLINES.includes(value.outlineStyle) ||
        !Array.isArray(value.paletteUsed) ||
        value.paletteUsed.length > 32) {
        return null;
    }
    const paletteUsed = [];
    for (const hex of value.paletteUsed) {
        if (typeof hex !== 'string' || !/^#[0-9a-f]{6}$/i.test(hex))
            return null;
        paletteUsed.push(hex.toLowerCase());
    }
    return {
        label: value.label.trim(),
        clipId: value.clipId,
        frameIndex: value.frameIndex,
        canvasWidth: Math.max(1, Math.round(value.canvasWidth)),
        canvasHeight: Math.max(1, Math.round(value.canvasHeight)),
        spriteWidth: Math.max(1, Math.round(value.spriteWidth)),
        spriteHeight: Math.max(1, Math.round(value.spriteHeight)),
        heightRatio: Math.max(0, Math.min(1, Number(value.heightRatio))),
        bottomMargin: Math.max(0, Math.round(value.bottomMargin)),
        outlineStyle: value.outlineStyle,
        paletteUsed,
        craftScore: Math.max(0, Math.min(100, Math.round(value.craftScore))),
        pinnedAt: Math.round(value.pinnedAt),
    };
}
/** Strict boundary parser for saved files, UI commands, and future MCP calls. */
function parseStyleProfile(value) {
    if (!isRecord(value))
        return null;
    const references = parseStyleReferences(value.references);
    const feedback = parseStyleFeedback(value.feedback);
    const anchor = parseStyleAnchor(value.anchor);
    const cameraAngle = value.cameraAngle === undefined
        ? undefined
        : exports.STYLE_CAMERA_ANGLES.includes(value.cameraAngle)
            ? value.cameraAngle
            : null;
    if (cameraAngle === null ||
        anchor === null ||
        typeof value.enabled !== 'boolean' ||
        !validString(value.name, exports.STYLE_PROFILE_MAX_NAME) ||
        !validString(value.artDirection, exports.STYLE_PROFILE_MAX_DIRECTION) ||
        !exports.STYLE_LIGHTING.includes(value.lighting) ||
        !exports.STYLE_OUTLINES.includes(value.outline) ||
        !exports.STYLE_PALETTE_MODES.includes(value.paletteMode) ||
        typeof value.transparentBackground !== 'boolean' ||
        !validString(value.notes, exports.STYLE_PROFILE_MAX_NOTES) ||
        !references ||
        !feedback) {
        return null;
    }
    const name = value.name.trim();
    const artDirection = value.artDirection.trim();
    if (!name || !artDirection)
        return null;
    return {
        enabled: value.enabled,
        name,
        artDirection,
        lighting: value.lighting,
        outline: value.outline,
        paletteMode: value.paletteMode,
        transparentBackground: value.transparentBackground,
        ...(cameraAngle !== undefined ? { cameraAngle } : {}),
        notes: value.notes.trim(),
        references,
        feedback,
        ...(anchor !== undefined ? { anchor } : {}),
    };
}
function cloneStyleProfile(profile) {
    return {
        ...profile,
        references: profile.references.map((reference) => ({ ...reference })),
        feedback: { prefer: [...(profile.feedback?.prefer ?? [])], avoid: [...(profile.feedback?.avoid ?? [])] },
        ...(profile.anchor ? { anchor: { ...profile.anchor, paletteUsed: [...profile.anchor.paletteUsed] } } : {}),
    };
}
/** Deterministic, provider-neutral tags. The user's creative prompt stays first. */
function styleProfilePromptTags(profile) {
    if (!profile?.enabled)
        return [];
    // Hot-reloaded renderer state and old in-memory documents can predate
    // feedback. Persistence normalizes them, but generation stays safe too.
    const feedback = profile.feedback ?? { prefer: [], avoid: [] };
    const lighting = {
        'top-left': 'lighting from the top left',
        top: 'lighting from directly above',
        front: 'front-facing even lighting',
        flat: 'flat graphic lighting with minimal shading',
    };
    const outline = {
        'dark-1px': 'consistent dark 1-pixel outline',
        'light-1px': 'consistent light 1-pixel outline',
        none: null,
    };
    const anchorTag = profile.anchor
        ? `match hero style anchor "${profile.anchor.label}": ~${profile.anchor.spriteWidth}×${profile.anchor.spriteHeight}px silhouette on ${profile.anchor.canvasWidth}×${profile.anchor.canvasHeight} canvas, ${profile.anchor.bottomMargin}px ground margin, ${profile.anchor.outlineStyle} outline`
        : null;
    return [
        `project art direction: ${profile.artDirection}`,
        lighting[profile.lighting],
        outline[profile.outline],
        profile.cameraAngle ? `camera angle: ${profile.cameraAngle}` : null,
        anchorTag,
        profile.paletteMode === 'enforce' ? 'use only the supplied project palette' : null,
        profile.paletteMode === 'prefer' ? 'prefer the supplied project palette' : null,
        profile.transparentBackground ? 'isolated subject intended for a transparent background' : null,
        profile.notes ? `project style notes: ${profile.notes}` : null,
        ...feedback.prefer.map((cue) => `repeat this approved visual trait: ${cue}`),
        ...feedback.avoid.map((cue) => `avoid this visual trait: ${cue}`),
    ].filter((tag) => Boolean(tag));
}
