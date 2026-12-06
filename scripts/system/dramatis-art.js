import { getGrantedSlugs } from "./thrall-manager.js";
import { textureLoads } from "./tendril-zone.js";
import { notify } from "./notify.js";

/**
 * Outrider: Dramatis art (0utrider/dramatis, CC BY 4.0) for summons and spell zones.
 *
 * Each token and zone in the Dramatis manifest carries a measured `scale`: the Foundry texture
 * scale that puts the painted ring (or the zone's visible edge) on the token's footprint. Art that
 * breaks out of the ring overshoots it on purpose. Tokens use it as their texture scale; zone
 * tiles are the zone's diameter times it.
 *
 * Who gets it: the world setting `dramatisDefault` is the GM's soft default. Each necromancer can
 * override it in Default Thrall Look (flag `dramatisArt`: "on" / "off", absent = world default),
 * and a Token Art path set for a summon there always wins.
 */
const MODULE = "necromancer-thrall-helper";
const SNAPSHOT_PATH = `modules/${MODULE}/data/dramatis-extras.json`;
const LIVE_MANIFEST = "https://0utrider.github.io/dramatis/manifest.json";
const THEMES = ["bone", "blood", "flesh", "spirit"];
export const ZONE_TILE_ALPHA = 0.65;

/** Default Look kind (flag prefix) -> Dramatis token subject. Theme-locked spells fix their own theme. */
const TOKEN_SUBJECTS = {
    thrall: t => t && `thrall-${t}-warrior`,
    perfected: t => t && `thrall-${t}-elite`,
    shed: t => t && `thrall-${t}-shed`,
    amalgam: t => t && `thrall-${t}-amalgam`,
    tendril: t => t && `tendril-${t}`,
    lancer: () => "thrall-bone-lancer",
    graveyard: () => "thrall-bone-graveyard",
    conglom: () => "thrall-flesh-conglomerate",
    nightmare: () => "thrall-spirit-nightmare",
    horde: () => "thrall-flesh-warrior"
};
TOKEN_SUBJECTS.defaultThrall = TOKEN_SUBJECTS.thrall;

/** Spell zone -> Dramatis zone subject. */
const ZONE_SUBJECTS = {
    gore: "blossoming-gore",
    storm: "dread-mosquitos",
    horde: "zombie-horde",
    graveyard: "living-graveyard",
    thickSkin: "thick-skin",
    scream: "deathly-scream"
};

/** Zone art drawn fainter than the necromancer's opacity: at the default 0.65, the swarm sits at 0.4 and tendril auras at 0.6. */
const ZONE_ALPHA_FACTOR = { storm: 0.4 / 0.65, tendril: 0.6 / 0.65 };

const warned = new Set();
function warnOnce(key, message) {
    if (warned.has(key)) return;
    warned.add(key);
    notify("warn", message);
}

/* -------------------------------------------- */
/*  Manifest                                    */
/* -------------------------------------------- */

let index = null;
let loading = null;

/** Shipped snapshot shape: { base, tokens: { subject: [{ token, portrait, scale }] }, zones: { subject: [{ src, scale }] } }. */
function indexFromSnapshot(raw) {
    const url = p => (/^https?:\/\//i.test(p) ? p : raw.base + p);
    const out = { tokens: {}, zones: {} };
    for (const [subject, list] of Object.entries(raw.tokens ?? {})) {
        out.tokens[subject] = list.map(e => ({ token: url(e.token), portrait: e.portrait ? url(e.portrait) : null, scale: e.scale ?? 1 }));
    }
    for (const [subject, list] of Object.entries(raw.zones ?? {})) {
        out.zones[subject] = list.map(e => ({ src: url(e.src), scale: e.scale ?? 1 }));
    }
    return out;
}

/** Live manifest: a flat list of assets. Portraits pair with their token through `derived_from`. */
function indexFromManifest(list) {
    const out = { tokens: {}, zones: {} };
    const portraits = new Map();
    for (const a of list) {
        if (a?.type === "portrait" && a.derived_from) portraits.set(a.derived_from, a.url);
    }
    for (const a of list) {
        if (!a?.subject || !a.url) continue;
        if (a.collection === "extras" && a.type === "token") {
            (out.tokens[a.subject] ??= []).push({ token: a.url, portrait: portraits.get(a.file) ?? null, scale: a.scale ?? 1 });
        } else if (a.type === "tile" && a.category === "zone") {
            (out.zones[a.subject] ??= []).push({ src: a.url, scale: a.scale ?? 1 });
        }
    }
    return out;
}

/** The shipped snapshot, refreshed once per session from the live manifest when reachable. */
export function loadDramatisIndex() {
    loading ??= (async () => {
        try {
            const res = await fetch(SNAPSHOT_PATH);
            if (res.ok) index = indexFromSnapshot(await res.json());
        } catch (err) { console.warn("Necromancer Thrall Helper | Could not read the Dramatis snapshot:", err); }
        try {
            const ctl = new AbortController();
            const timer = setTimeout(() => ctl.abort(), 4000);
            const res = await fetch(LIVE_MANIFEST, { signal: ctl.signal, cache: "no-cache" });
            clearTimeout(timer);
            if (res.ok) {
                const live = indexFromManifest(await res.json());
                if (Object.keys(live.tokens).length) index = live;
            }
        } catch { /* offline or blocked: keep the snapshot */ }
        index ??= { tokens: {}, zones: {} };
        return index;
    })();
    return loading;
}

/* -------------------------------------------- */
/*  Who gets it                                 */
/* -------------------------------------------- */

export function dramatisWorldDefault() {
    try { return game.settings.get(MODULE, "dramatisDefault") === true; } catch { return false; }
}

/** The necromancer's own choice: "on", "off", or "default" (follow the world setting). */
export function dramatisMode(actor) {
    const v = actor?.getFlag(MODULE, "dramatisArt");
    return v === "on" || v === "off" ? v : "default";
}

/** Opacity of this necromancer's Dramatis zone tiles (flag `dramatisZoneAlpha`), 0.1 to 1. */
export function dramatisZoneAlpha(actor) {
    const v = Number(actor?.getFlag(MODULE, "dramatisZoneAlpha"));
    return Number.isFinite(v) ? Math.min(1, Math.max(0.1, v)) : ZONE_TILE_ALPHA;
}

/** Tile opacity for one zone kind: the necromancer's opacity times that zone's factor. */
export function zoneTileAlpha(actor, zone) {
    return Math.round(dramatisZoneAlpha(actor) * (ZONE_ALPHA_FACTOR[zone] ?? 1) * 100) / 100;
}

export function dramatisActive(actor) {
    if (!actor) return false;
    const mode = dramatisMode(actor);
    return mode === "default" ? dramatisWorldDefault() : mode === "on";
}

/** Every art theme this necromancer has: Grim Fascination first, then Widespread Fascination. */
export function dramatisThemes(actor) {
    if (!actor) return [];
    const slugs = [...getGrantedSlugs(actor, "grim-fascination"), ...getGrantedSlugs(actor, "widespread-fascination")];
    const found = [...new Set(slugs.filter(s => THEMES.includes(s)))];
    if (found.length) return found;
    // Older or hand-built actors that carry the fascination feature directly.
    const own = THEMES.find(t => actor.items?.some(i => i.slug === t || i.name?.toLowerCase() === t));
    return own ? [own] : [];
}

/** Art theme from Grim Fascination (Widespread Fascination as a fallback), or null. */
export function dramatisTheme(actor) {
    return dramatisThemes(actor)[0] ?? null;
}

function pick(list) {
    return list?.length ? list[Math.floor(Math.random() * list.length)] : null;
}

function tokenSubject(actor, kind) {
    return TOKEN_SUBJECTS[kind]?.(dramatisTheme(actor)) || null;
}

/* -------------------------------------------- */
/*  Tokens                                      */
/* -------------------------------------------- */

/** The Dramatis art there is for this summon kind, on or off (sync; null until the index loads). */
export function peekDramatisArt(actor, kind) {
    return index?.tokens[tokenSubject(actor, kind)]?.[0] ?? null;
}

/** Synchronous look-up for UI: the art this necromancer's summons get now, or null. */
export function peekDramatisLook(actor, kind) {
    return dramatisActive(actor) ? peekDramatisArt(actor, kind) : null;
}

/** A Dramatis look for this summon kind, or null when it is off, has no art, or won't load. */
export async function getDramatisLook(actor, kind) {
    if (!dramatisActive(actor)) return null;
    const subject = tokenSubject(actor, kind);
    if (!subject) return null;
    await loadDramatisIndex();
    const look = pick(index.tokens[subject]);
    if (!look) return null;
    if (!(await textureLoads(look.token))) {
        warnOnce("token", "Couldn't load the Outrider: Dramatis token art (offline?). Using the usual art instead.");
        return null;
    }
    return look;
}

/**
 * Write a Dramatis look into a token payload: art at its measured scale, the portrait flag, and
 * no dynamic ring (the ring is painted into the art). Returns true if it was applied.
 */
export async function applyDramatisLook(payload, actor, kind) {
    const look = await getDramatisLook(actor, kind);
    if (!look) return false;
    payload.texture ??= {};
    payload.texture.src = look.token;
    payload.texture.scaleX = look.scale;
    payload.texture.scaleY = look.scale;
    if (kind === "tendril") {
        // Tendril art is top-down with its root at the centre, so any angle (and a mirror) fits.
        // The tendril prototype locks rotation, and a locked token is drawn at 0 whatever its rotation.
        payload.lockRotation = false;
        payload.rotation = Math.floor(Math.random() * 360);
        if (Math.random() < 0.5) payload.texture.scaleX = -look.scale;
    }
    if (payload.ring) payload.ring.enabled = false;
    if (look.portrait) foundry.utils.setProperty(payload, `flags.${MODULE}.portrait`, look.portrait);
    return true;
}

/* -------------------------------------------- */
/*  Zones                                       */
/* -------------------------------------------- */

/**
 * Tendril reach auras for these themes: [{ src, scale }], where scale fits the art's ring to the
 * 10 ft reach (5x5). Each entry is already a rotated or mirrored variant; don't turn it further.
 */
export async function dramatisTendrilAuras(themes) {
    await loadDramatisIndex();
    return themes.flatMap(t => index.zones[`tendril-${t}`] ?? []);
}

/**
 * The value for a zone region's `flags.necromancer-thrall-helper.dramatisZone`: { src, scale, alpha, actor, zone },
 * or null when Dramatis art is off or won't load. Put it on the Region (or the template, which
 * Foundry v14 stores as a Region): the GM then keeps a Tile on it (see setupDramatisZoneTiles).
 */
export async function dramatisZoneFlag(actor, zone) {
    if (!dramatisActive(actor) || !ZONE_SUBJECTS[zone]) return null;
    await loadDramatisIndex();
    const art = pick(index.zones[ZONE_SUBJECTS[zone]]);
    if (!art) return null;
    if (!(await textureLoads(art.src))) {
        warnOnce("zone", "Couldn't load the Outrider: Dramatis zone art (offline?). Using the usual zone look instead.");
        return null;
    }
    return { src: art.src, scale: art.scale, alpha: zoneTileAlpha(actor, zone), actor: actor.uuid, zone };
}

/**
 * Hazard zones (a Region plus an outline Drawing): give the region its Dramatis art flag and hide
 * the outline, which the art replaces. A no-op when `art` is null.
 */
export function attachZoneArt(regionData, drawingData, art) {
    if (!art) return;
    foundry.utils.setProperty(regionData, `flags.${MODULE}.dramatisZone`, art);
    if (drawingData) Object.assign(drawingData, { fillAlpha: 0, strokeAlpha: 0 });
}

/** Centre and radius of a round region (ellipse from the spells, circle from a converted template). */
function regionCircle(region) {
    const s = region.shapes?.[0];
    if (!s) return null;
    if (s.type === "ellipse") return { x: s.x, y: s.y, r: Math.max(s.radiusX, s.radiusY) };
    if (s.type === "circle" || s.type === "emanation") return { x: s.x, y: s.y, r: s.radius };
    return null;
}

function tileGeometry(region, art) {
    const c = regionCircle(region);
    if (!c || !(c.r > 0)) return null;
    const size = Math.round(c.r * 2 * (Number(art.scale) || 1));
    // A v14 tile's x and y place its texture anchor, which createZoneTile sets to the centre.
    return { x: Math.round(c.x), y: Math.round(c.y), width: size, height: size };
}

const zoneTilesOf = (scene, regionId) => scene.tiles.filter(t => t.getFlag(MODULE, "zoneRegionId") === regionId);
const isLeadGM = () => game.users.activeGM?.isSelf ?? game.user.isGM;

async function createZoneTile(region) {
    const art = region.getFlag(MODULE, "dramatisZone");
    const scene = region.parent;
    if (!art?.src || !scene || zoneTilesOf(scene, region.id).length) return;
    const geometry = tileGeometry(region, art);
    if (!geometry) return;
    // A template becomes an always-visible Region whose grid highlight hides the art. The art shows
    // the zone now, so draw the region only on the Regions layer, like the module's other zones.
    const { ALWAYS, OBSERVER, LAYER_UNLOCKED } = CONST.REGION_VISIBILITY;
    if ([ALWAYS, OBSERVER].includes(region.visibility)) {
        await region.update({ visibility: LAYER_UNLOCKED }).catch(() => {});
    }
    const bottom = region.elevation?.bottom;
    await scene.createEmbeddedDocuments("Tile", [{
        ...geometry,
        texture: { src: art.src, anchorX: 0.5, anchorY: 0.5 },
        alpha: Number.isFinite(art.alpha) ? art.alpha : ZONE_TILE_ALPHA,
        elevation: Number.isFinite(bottom) && bottom > -100 ? bottom : 0,
        levels: [...(region.levels ?? [])],
        locked: true,
        flags: { [MODULE]: { zoneRegionId: region.id } }
    }]).catch(err => console.warn("Necromancer Thrall Helper | Could not place the zone art:", err));
}

/**
 * GM side: keep one Tile under each zone region flagged with Dramatis art, sized to the zone times
 * its scale. It follows the region when it moves or grows (Zombie Horde) and goes when it goes.
 */
export function setupDramatisZoneTiles() {
    Hooks.on("createRegion", (region) => {
        if (isLeadGM()) createZoneTile(region);
    });

    Hooks.on("updateRegion", async (region, changes) => {
        if (!isLeadGM() || !("shapes" in changes)) return;
        const art = region.getFlag(MODULE, "dramatisZone");
        if (!art?.src) return;
        const geometry = tileGeometry(region, art);
        if (!geometry) return;
        for (const tile of zoneTilesOf(region.parent, region.id)) {
            await tile.update(geometry).catch(() => {});
        }
    });

    Hooks.on("deleteRegion", (region) => {
        if (!isLeadGM() || !region.parent) return;
        const ids = zoneTilesOf(region.parent, region.id).map(t => t.id);
        if (ids.length) region.parent.deleteEmbeddedDocuments("Tile", ids).catch(() => {});
    });

    // The necromancer changed their zone art opacity: apply it to their zones already placed.
    Hooks.on("updateActor", async (actor, changes) => {
        if (!isLeadGM() || foundry.utils.getProperty(changes, `flags.${MODULE}.dramatisZoneAlpha`) === undefined) return;
        for (const scene of game.scenes) {
            const alphaByRegion = new Map(scene.regions.filter(r => r.getFlag(MODULE, "dramatisZone")?.actor === actor.uuid)
                .map(r => [r.id, zoneTileAlpha(actor, r.getFlag(MODULE, "dramatisZone").zone)]));
            const updates = scene.tiles.map(t => ({ t, alpha: alphaByRegion.get(t.getFlag(MODULE, "zoneRegionId")) }))
                .filter(({ t, alpha }) => alpha !== undefined && t.alpha !== alpha)
                .map(({ t, alpha }) => ({ _id: t.id, alpha }));
            if (updates.length) await scene.updateEmbeddedDocuments("Tile", updates).catch(() => {});
        }
    });

    // A zone deleted while no GM was connected leaves its tile behind: sweep on scene load.
    Hooks.on("canvasReady", (canvasObj) => {
        const scene = canvasObj?.scene;
        if (!scene || !isLeadGM()) return;
        const ids = scene.tiles.filter(t => {
            const regionId = t.getFlag(MODULE, "zoneRegionId");
            return regionId && !scene.regions.has(regionId);
        }).map(t => t.id);
        if (ids.length) scene.deleteEmbeddedDocuments("Tile", ids).catch(() => {});
    });
}
