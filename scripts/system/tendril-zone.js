import { notify } from "./notify.js";
import { getFeatureChoices, resolveImagePath, listWildcardMatches, isWildcardPath, canBrowseFiles } from "./thrall-manager.js";
import { dramatisActive, dramatisThemes, dramatisTendrilAuras, zoneTileAlpha } from "./dramatis-art.js";

/**
 * Bloody Tendril zone: the PF2e Aura effect each tendril carries, and how it looks
 * (Outline / Outrider: Dramatis tiles / custom files).
 */
const MODULE = "necromancer-thrall-helper";
const ZONE_RED = "#c0392b";
export const TENDRIL_EFFECT_UUID = `Compendium.${MODULE}.necro-effects.Item.necroTendrilZone`;
export const ZONE_DEFAULTS = { mode: "outline", customPath: "", alpha: 0.3, scale: 1 };

const warned = new Set();
function warnOnce(key, message) {
    if (warned.has(key)) return;
    warned.add(key);
    notify("warn", message);
}

export function getZoneConfig(actor) {
    const saved = actor?.getFlag(MODULE, "tendrilZone") ?? {};
    const alpha = Number(saved.alpha);
    const scale = Number(saved.scale);
    return {
        // No saved choice: Outrider: Dramatis when that art is on for this necromancer.
        mode: ["outline", "dramatis", "custom"].includes(saved.mode) ? saved.mode : (dramatisActive(actor) ? "dramatis" : ZONE_DEFAULTS.mode),
        customPath: typeof saved.customPath === "string" ? saved.customPath : "",
        alpha: Number.isFinite(alpha) ? Math.min(1, Math.max(0.05, alpha)) : ZONE_DEFAULTS.alpha,
        scale: Number.isFinite(scale) ? Math.min(5, Math.max(0.25, scale)) : ZONE_DEFAULTS.scale
    };
}

/** For the settings dialog: "Art style: spirit — from Grim Fascination: Spirit". */
export function describeDramatisStyle(actor) {
    const themes = dramatisThemes(actor);
    if (!themes.length) return "No Grim Fascination found, so tendril zones use the outline.";
    const names = [
        ...getFeatureChoices(actor, "grim-fascination"),
        ...getFeatureChoices(actor, "widespread-fascination")
    ].map(c => c.name);
    return names.length
        ? `Art style: ${themes.join(" + ")} \u2014 from Grim Fascination: ${names.join(", ")}`
        : `Art style: ${themes.join(" + ")}`;
}

export function outlineAppearance(alpha = ZONE_DEFAULTS.alpha) {
    return {
        border: { color: ZONE_RED, alpha },
        highlight: { color: ZONE_RED, alpha: alpha / 3 },
        texture: null
    };
}

export function tileAppearance(src, alpha = ZONE_DEFAULTS.alpha, scale = ZONE_DEFAULTS.scale) {
    return {
        border: null,
        highlight: { color: ZONE_RED, alpha: 0.1 },
        texture: { src, alpha, scale, loop: true }
    };
}

/** A Dramatis reach aura for one new tendril, { src, scale }: not the same one as last time when there's a choice. */
const lastTile = new Map();
async function pickDramatisTile(actor) {
    const pool = await dramatisTendrilAuras(dramatisThemes(actor));
    if (!pool.length) return null;
    const key = actor.id;
    const choices = pool.length > 1 ? pool.filter(a => a.src !== lastTile.get(key)) : pool;
    const pick = choices[Math.floor(Math.random() * choices.length)];
    lastTile.set(key, pick.src);
    return pick;
}

/** Load a texture to prove it works (online, exists, CORS). */
export async function textureLoads(src) {
    try {
        const tex = await (foundry.canvas?.loadTexture ?? globalThis.loadTexture)(src);
        return !!tex;
    } catch (err) {
        console.warn(`Necromancer Thrall Helper | Zone texture failed to load: ${src}`, err);
        return false;
    }
}

/**
 * Appearance for one new tendril. `pending` is set when a player without file-browser access picked
 * a local wildcard: the GM resolves it (see finalizePendingZone). `art` is set in Dramatis mode: the
 * value for the tendril region's `dramatisZone` flag. The GM then keeps a Tile on that region, like
 * the spell zones, because PF2e draws an aura texture clipped to a circle and the art's corners would
 * be lost.
 */
export async function buildZoneAppearance(actor) {
    const cfg = getZoneConfig(actor);
    const outline = { appearance: outlineAppearance(cfg.alpha), pending: null };
    if (cfg.mode === "outline") return outline;

    if (cfg.mode === "dramatis") {
        if (!dramatisThemes(actor).length) {
            warnOnce("dramatis-theme", "No Grim Fascination found, so there's no Outrider: Dramatis tendril art. Using the outline instead.");
            return outline;
        }
        // The art's own scale puts its ring on the 10 ft reach; Art Scale adjusts from there.
        // Opacity follows the Dramatis zone art opacity, a little fainter (0.6 at the default 0.65).
        const art = await pickDramatisTile(actor);
        if (art && await textureLoads(art.src)) {
            const scale = Math.round(art.scale * cfg.scale * 100) / 100;
            return {
                appearance: { border: null, highlight: { color: ZONE_RED, alpha: 0.1 }, texture: null },
                pending: null,
                art: { src: art.src, scale, alpha: zoneTileAlpha(actor, "tendril"), actor: actor.uuid, zone: "tendril" }
            };
        }
        warnOnce("dramatis", "Couldn't load the Outrider: Dramatis tendril art (offline?). Using the outline instead.");
        return outline;
    }

    const path = cfg.customPath.trim();
    if (!path) {
        warnOnce("custom-empty", "Tendril zone is set to Custom file(s) but no path is set. Using the outline instead.");
        return outline;
    }
    const remote = /^https?:\/\//i.test(path);
    if (isWildcardPath(path)) {
        if (remote) {
            warnOnce("custom-remote-wild", "Wildcards only work for files on this server, not remote URLs. Using the outline instead.");
            return outline;
        }
        if (!canBrowseFiles()) return { appearance: outline.appearance, pending: { path, alpha: cfg.alpha, scale: cfg.scale } };
        if (!(await listWildcardMatches(path)).length) {
            warnOnce("custom-nomatch", `No files match "${path}". Using the outline instead.`);
            return outline;
        }
    }
    const src = await resolveImagePath(path);
    if (await textureLoads(src)) return { appearance: tileAppearance(src, cfg.alpha, cfg.scale), pending: null };
    warnOnce("custom-load", `Couldn't load the tendril zone art "${path}". Using the outline instead.`);
    return outline;
}

function inlineEffect(auraFeet) {
    return {
        name: "Effect: Bloody Tendril Zone",
        type: "effect",
        img: "icons/skills/wounds/blood-spurt-spray-red.webp",
        system: {
            slug: "bloody-tendril-zone",
            tokenIcon: { show: false },
            description: { value: "<p>Creatures that end their turn in this aura must attempt the Bloody Tendrils save.</p>" },
            duration: { value: -1, unit: "unlimited" },
            rules: [{ key: "Aura", slug: "bloody-tendril-zone", radius: auraFeet, traits: [], effects: [] }]
        }
    };
}

/**
 * The tendril's zone effect: the module compendium copy when available, else built inline.
 * Returns { effect, pending, art } (art: see buildZoneAppearance).
 */
export async function buildTendrilEffect(actor, auraFeet) {
    let effect = null;
    try {
        const doc = await fromUuid(TENDRIL_EFFECT_UUID);
        if (doc) effect = doc.toObject();
    } catch { /* pack missing: inline copy below */ }
    if (effect) {
        delete effect._id;
        delete effect.folder;
        delete effect.ownership;
        delete effect._stats;
        delete effect._key;
    } else {
        effect = inlineEffect(auraFeet);
    }
    const rule = effect.system.rules.find(r => r.key === "Aura") ?? effect.system.rules[0];
    rule.radius = auraFeet;
    effect.system.tokenIcon = { show: false };
    const { appearance, pending, art = null } = await buildZoneAppearance(actor);
    rule.appearance = appearance;
    return { effect, pending, art };
}

/** GM side: resolve a player's pending custom wildcard into the zone texture. */
export async function finalizePendingZone(payload) {
    const flags = payload.flags?.[MODULE];
    const pending = flags?.pendingZone;
    if (!pending) return payload;
    delete flags.pendingZone;
    const effect = payload.delta?.items?.find(i => i.system?.slug === "bloody-tendril-zone");
    const rule = effect?.system?.rules?.find(r => r.key === "Aura");
    if (!rule) return payload;
    const matches = await listWildcardMatches(pending.path);
    if (!matches.length) return payload; // keeps the outline
    const src = await resolveImagePath(pending.path);
    if (await textureLoads(src)) rule.appearance = tileAppearance(src, pending.alpha, pending.scale);
    return payload;
}

/** Zone auras only draw on scenes with token vision (and in encounters, or when selected/hovered). Dramatis art is a Tile, drawn anyway. */
let visibilityNoticeShown = false;
export function noteZoneVisibility(actor) {
    if (visibilityNoticeShown || !game.user.isGM || canvas.scene?.tokenVision) return;
    if (actor && getZoneConfig(actor).mode === "dramatis") return;
    visibilityNoticeShown = true;
    notify("info", "This scene has Token Vision off, so tendril zones won't be drawn. Saves and damage still work.");
}
