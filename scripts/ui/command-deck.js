import "../system/necro-hooks.js";
import { getFatalMethodName, tokenPortrait } from "../system/thrall-manager.js";
import { PortfolioEditor } from "./portfolio-editor.js";
import { executeDelete } from "../system/socket.js";
import { notify, notifyForce, guardAction } from "../system/notify.js";
import { userOwns } from "../system/necro-resolve.js";
import { findNecroEffect } from "../system/effect-catalog.js";
import { peekDramatisLook } from "../system/dramatis-art.js";
import { openDefaultLookDialog, openNecroSettingsDialog, openSpellcastingCheckDialog, applyDeckUiSizes } from "./deck-dialogs.js";
import { bindHeaderSpellButtons, THRALL_ACTIONS } from "../spells/index.js";
import { clearMarchPreview } from "../spells/march-of-the-dead.js";
import { DMG_COLORS, DMG_ICONS } from "../system/dmg-palette.js";
import {
    actorHasSpiritFascination,
    actorHasMasteryOfLifeAndDeath,
    canThrallDealVitality,
    getFascinations,
    getTokenDistance,
    areTokensOnSameLevel,
    getActorThrallTokens,
    checkNecroSpellcasting,
    dismissAllThrallsForActor,
    dismissAllEffectsForActor
} from "../spells/spell-helpers.js";

export {
    actorHasSpiritFascination,
    actorHasMasteryOfLifeAndDeath,
    canThrallDealVitality,
    getFascinations
};

const { ApplicationV2, HandlebarsApplicationMixin } = foundry.applications.api;

// Thrall tokens with an action in flight. Stops double-clicks from running one action twice.
const BUSY_THRALLS = new Set();

// Thrall actions for the shared panel, in the old dropdown's order. has: the context flag that
// shows it; range: feet from the necromancer (a commanded Strike has none); focus: costs 1 FP.
const DECK_ACTIONS = [
    { id: "strike", label: "Strike", damage: true },
    { id: "charge", label: "Charge", range: 30, damage: true, show: t => !t?.isTendril && !t?.isConglomerate },
    { id: "conglomerate-charge", label: "Conglomerate Charge", damage: true, show: t => !!t?.isConglomerate },
    { id: "explode", label: "Necrotic Bomb", has: "hasNecroticBomb", range: 30, focus: true },
    { id: "bony-barrage", label: "Bony Barrage", has: "hasBonyBarrage", range: 30, focus: true },
    { id: "bone-spear", label: "Bone Spear", has: "hasBoneSpear", range: 30, focus: true },
    { id: "blossoming-gore", label: "Blossoming Gore", has: "hasBlossomingGore", range: 60, focus: true },
    { id: "flesh-tsunami", label: "Flesh Tsunami", has: "hasFleshTsunami", range: 30, focus: true },
    { id: "zombie-horde", label: "Zombie Horde", has: "hasZombieHorde", range: 30, focus: true },
    { id: "calcification", label: "Calcification", has: "hasCalcification", range: 30, focus: true },
    { id: "temporary-possession", label: "Temporary Possession", has: "hasTemporaryPossession", range: 30, focus: true },
    { id: "deathly-scream", label: "Deathly Scream", has: "hasDeathlyScream", range: 30, focus: true },
    { id: "life-tap", label: "Life Tap", has: "hasLifeTap", range: 30, focus: true },
    { id: "blood-infusion", label: "Blood Infusion", has: "hasBloodInfusion", focus: true },
    { id: "dead-weight", label: "Dead Weight", has: "hasDeadWeight", range: 30, focus: true },
    { id: "muscle-barrier", label: "Muscle Barrier", has: "hasMuscleBarrier", range: 30, focus: true },
    { id: "song-of-the-soul", label: "Song of the Soul", has: "hasSongOfTheSoul", range: 30, focus: true },
    { id: "bind-heroic-spirit", label: "Bind Heroic Spirit", has: "hasBindHeroicSpirit", range: 30, focus: true },
    { id: "reanimate-foe", label: "Reanimate Foe", has: "hasReanimateFoe", range: 30, focus: true },
    { id: "sanguine-transference", label: "Sanguine Transference", has: "hasSanguineTransference", range: 60, focus: true },
    { id: "bone-burst", label: "Bone Burst", has: "hasBoneBurst", range: 30 },
    { id: "amalgamate", label: "Amalgamate", has: "hasAmalgamate", range: 30 },
    { id: "consume-thrall", label: "Consume Thrall", has: "hasPuppeteer", range: 30 }
];
// Hover radius & target highlight previews on the canvas.
// mode: "emanation" / "reach" measure edge-to-edge; "range" measures from center.
// highlight: "aoe" (enemies red, allies amber), "enemies", "allies", "thralls", "corpses", or "none".
const ACTION_PREVIEW_RADII = {
    "strike": { mode: "reach", color: 0x94a3b8, highlight: "enemies" },
    "charge": { mode: "reach", color: 0x94a3b8, highlight: "enemies" },
    "conglomerate-charge": { feet: 10, mode: "emanation", color: 0xcc0000, highlight: "enemies" },
    "explode": { feet: 10, mode: "emanation", color: 0xef4444, highlight: "aoe" },
    "deathly-scream": { feet: 5, mode: "emanation", color: 0x06b6d4, highlight: "aoe" },
    "bone-burst": { feet: 5, mode: "emanation", color: 0xd97706, highlight: "enemies" },
    "amalgamate": { feet: 5, mode: "emanation", color: 0xa855f7, highlight: "thralls" },
    "zombie-horde": { feet: 10, mode: "range", color: 0x22c55e, highlight: "aoe" },
    "blossoming-gore": { feet: 10, mode: "range", color: 0xdc2626, highlight: "aoe" },
    "bone-spear": { feet: 15, mode: "range", color: 0xd97706, highlight: "none" },
    "dead-weight": { feet: 15, mode: "range", color: 0x8b5cf6, highlight: "enemies" },
    "blood-infusion": { feet: 15, mode: "range", color: 0xdc2626, highlight: "enemies" },
    "muscle-barrier": { feet: 15, mode: "emanation", color: 0x4ade80, highlight: "allies" },
    "song-of-the-soul": { feet: 15, mode: "emanation", color: 0x38bdf8, highlight: "allies" },
    "temporary-possession": { feet: 15, mode: "range", color: 0x9333ea, highlight: "enemies" },
    "bony-barrage": { feet: 30, mode: "range", color: 0xa855f7, highlight: "none" },
    "life-tap": { feet: 30, mode: "range", color: 0xec4899, highlight: "enemies" },
    "reanimate-foe": { feet: 30, mode: "emanation", color: 0x10b981, highlight: "corpses" },
    "flesh-tsunami": { feet: 60, mode: "range", color: 0xb91c1c, highlight: "none" },
    "calcification": { feet: 60, mode: "range", color: 0xe2e8f0, highlight: "enemies" }
};
const BADGE_ICONS = { fp: "fa-ban", range: "fa-arrows-left-right", used: "fa-check", other: "fa-lock" };
const NO_SELECTION = "Select a summon first: click its tile or its token.";

// Default Look flag prefix per summon kind (see openDefaultLookDialog), matched on the base creature name.
const LOOK_PREFIXES = [
    ["bloody tendril", "tendril"], ["skeletal lancer", "lancer"], ["recurring nightmare", "nightmare"],
    ["living graveyard", "graveyard"], ["conglomerate", "conglom"], ["shed corpse", "shed"],
    ["perfected thrall", "perfected"], ["amalgamation", "amalgam"]
];
const VIDEO_EXT = /\.(webm|mp4|m4v|ogv)$/i;

/** The Default Look portrait (else image) for a summon kind: the necromancer's own, else Outrider: Dramatis. */
function defaultLookImage(actor, kindName) {
    const name = kindName.toLowerCase().trim();
    const prefix = name === "thrall" ? "defaultThrall" : LOOK_PREFIXES.find(([match]) => name.includes(match))?.[1];
    if (!prefix || !actor) return null;
    const portrait = actor.getFlag("necromancer-thrall-helper", `${prefix}Portrait`);
    if (portrait) return portrait;
    const img = actor.getFlag("necromancer-thrall-helper", `${prefix}Img`);
    if (img) return VIDEO_EXT.test(img) ? null : img;
    if (actor.getFlag("necromancer-thrall-helper", `${prefix}RingSubject`)) return null;
    return peekDramatisLook(actor, prefix)?.portrait ?? null;
}

export class ThrallCommandDeck extends HandlebarsApplicationMixin(ApplicationV2) {
    static DEFAULT_OPTIONS = {
        id: "thrall-command-deck",
        classes: ["necro-thrall"],
        title: "Command Deck",
        tag: "form",
        position: { width: 350, height: "auto" },
        window: { icon: "fas fa-skull", resizable: true }
    };

    static PARTS = {
        main: { template: "modules/necromancer-thrall-helper/templates/command-deck.hbs" }
    };

    constructor(necroId, options = {}) {
        if (typeof necroId === "object") {
            options = necroId;
            necroId = null;
        }

        // The caller resolves and authorizes the necromancer (see resolveNecromancer).
        if (!necroId || !game.actors.get(necroId)) {
            throw new Error("Command Deck aborted: no necromancer was resolved.");
        }

        const savedPos = localStorage.getItem(`necro-deck-bounds-${game.user?.id}`);
        if (savedPos) {
            try {
                // Height is never restored: the deck sizes itself to its thralls (see _onRender).
                const { left, top, width } = JSON.parse(savedPos);
                options.position = foundry.utils.mergeObject(options.position || {}, { left, top, width });
            } catch (e) {
                console.error("Necromancer Helper | Failed to parse saved window position.");
            }
        }
        super(options);

        this.necroId = necroId;
        this.actionStates = {};
        this.spiritStates = {};
        this.imageCache = {};
        this.selectedId = null;

        this._onCreateToken = Hooks.on("createToken", () => {
            if (this.rendered) setTimeout(() => this.render({ force: false }), 200);
        });
        this._onTokenUpdate = Hooks.on("updateToken", (_doc, changes) => {
            if (this.rendered && ("x" in changes || "y" in changes || "elevation" in changes || "level" in changes)) {
                setTimeout(() => this.render({ force: false }), 150);
            }
        });
        this._onTokenDelete = Hooks.on("deleteToken", () => {
            if (this.rendered) this.render({ force: false });
        });
        this._onActorUpdate = Hooks.on("updateActor", (doc) => {
            if (this.rendered && doc.id === this.necroId) this.render({ force: false });
        });
        // Selecting a summon's token on the canvas selects it in the deck too.
        this._onControlToken = Hooks.on("controlToken", (token, controlled) => {
            if (controlled && this.rendered && this.element.querySelector(`.thrall-row[data-token-id="${token.id}"]`)) {
                this._selectSummon(token.id);
            }
        });
        // Hovering a folded summon's token rolls its group out; leaving rolls it back up after a delay.
        this._onHoverToken = Hooks.on("hoverToken", (token, hovered) => {
            if (!this.rendered) return;
            const tile = this.element.querySelector(`.roster-strip .thrall-row[data-token-id="${token.id}"]`);
            if (!tile) return;
            const kind = tile.dataset.kind;
            if (hovered) {
                this._canvasHoverKind = kind;
                this._openStrip(kind);
            } else {
                if (this._canvasHoverKind === kind) this._canvasHoverKind = null;
                this._closeStripSoon(kind);
            }
        });
        this._onWindowResize = () => this._relayoutSoon();
        window.addEventListener("resize", this._onWindowResize);
    }

    /** @override */
    async close(options) {
        Hooks.off("createToken", this._onCreateToken);
        Hooks.off("updateToken", this._onTokenUpdate);
        Hooks.off("deleteToken", this._onTokenDelete);
        Hooks.off("updateActor", this._onActorUpdate);
        Hooks.off("controlToken", this._onControlToken);
        Hooks.off("hoverToken", this._onHoverToken);
        window.removeEventListener("resize", this._onWindowResize);
        this._rosterObserver?.disconnect();
        this._clearRadiusPreview();
        clearMarchPreview();
        clearTimeout(this._stripTimer);
        cancelAnimationFrame(this._layoutRaf);
        return super.close(options);
    }

    async _prepareContext(options) {
        await super._prepareContext(options);
        const actor = game.actors.get(this.necroId);
        const necroLevel = actor?.level || 1;
        const dice = Math.max(1, Math.floor((necroLevel - 1) / 4) + 1);
        const damageScale = `${dice}d6`;
        const mapPenalty = this.currentMap !== undefined ? this.currentMap : 0;

        const necroToken = actor?.getActiveTokens()?.[0] || canvas.tokens?.placeables?.find(t => t.actor?.id === this.necroId);
        const thrallDocs = getActorThrallTokens(actor, { includeReanimated: false });

        const tendrilReachFt = game.settings.get("necromancer-thrall-helper", "tendrilReach") ? 10 : 5;
        const activeThralls = thrallDocs.map(t => {
            const tokenObj = t.object;
            // A reskinned summon keeps its base creature name in a flag; kind checks use that. Plain
            // thralls get a random adjective ("Soggy Thrall") and no flag, so they count as the base actor.
            // Other summons spawned from that actor ("Shed Corpse") keep their own name as their kind.
            const baseActorName = game.actors.get(t.actorId)?.name;
            const kindName = t.flags?.["necromancer-thrall-helper"]?.baseName
                ?? (baseActorName && t.name.endsWith(` ${baseActorName}`) ? baseActorName : t.name);
            let nearbyEnemies = 0;
            let nearbyFriendlies = 0;

            if (tokenObj && canvas.tokens?.placeables) {
                for (const other of canvas.tokens.placeables) {
                    if (other.id === tokenObj.id || !other.actor) continue;
                    if (!areTokensOnSameLevel(tokenObj, other)) continue;
                    if ((other.actor.system?.attributes?.hp?.value || 0) <= 0) continue;

                    if (getTokenDistance(tokenObj, other) <= 10) {
                        const alliance = other.actor.system?.details?.alliance;
                        const disp = other.document.disposition;
                        if (alliance === "opposition" || disp === CONST.TOKEN_DISPOSITIONS.HOSTILE) nearbyEnemies++;
                        else if (alliance === "party" || disp === CONST.TOKEN_DISPOSITIONS.FRIENDLY) nearbyFriendlies++;
                    }
                }
            }

            let imgPath = tokenPortrait(t) || "icons/svg/mystery-man.svg";
            if (imgPath && !imgPath.includes("mystery-man") && !imgPath.startsWith("data:") && !imgPath.startsWith("blob:")) {
                this.imageCache[t.id] = imgPath;
            } else if (this.imageCache[t.id]) {
                imgPath = this.imageCache[t.id];
            }

            const distToMaster = (necroToken && tokenObj) ? Math.round(getTokenDistance(tokenObj, necroToken)) : null;
            const hasMasterDist = distToMaster !== null;

            return {
                id: t.id,
                name: t.name,
                tileName: t.name.replace(/\bConglomerate\b/, "Conglom."),
                img: imgPath,
                nearbyEnemies,
                nearbyFriendlies,
                distToMaster,
                hasMasterDist,
                within30ft: !hasMasterDist || distToMaster <= 30,
                within60ft: !hasMasterDist || distToMaster <= 60,
                distClass: !hasMasterDist ? "" : (distToMaster > 60 ? "out-far" : (distToMaster > 30 ? "out-mid" : "in-range")),
                kindName,
                isTendril: !!t.flags?.["necromancer-thrall-helper"]?.tendrilTetherId,
                tendrilReachFt,
                isConglomerate: kindName.toLowerCase().includes("conglomerate"),
                isLivingGraveyard: kindName.includes("Living Graveyard"),
                isOwner: !!t.actor?.isOwner,
                tooltip: `${t.name}${hasMasterDist ? `, ${distToMaster} ft away` : ""}. ${nearbyEnemies} enemies, ${nearbyFriendlies} allies within 10 ft.`
            };
        });

        const hasSpell = (spellName) => {
            const searchStr = spellName.toLowerCase().trim();
            const searchSlug = searchStr.replace(/\s+/g, "-");
            return actor?.items.some(i =>
                ["spell", "feat", "action"].includes(i.type) &&
                (i.name.toLowerCase().trim() === searchStr || i.system?.slug === searchSlug)
            ) || false;
        };
        const hasItemSubstring = (sub) => {
            const slugSub = sub.replace(/\s+/g, "-");
            return actor?.items.some(i =>
                ["spell", "feat", "action"].includes(i.type) &&
                (i.name.toLowerCase().includes(sub) || i.system?.slug?.includes(slugSub))
            ) || false;
        };

        const consumeUsed = actor?.getFlag("necromancer-thrall-helper", "consumeThrallUsed") || false;
        const currentFP = actor?.system?.resources?.focus?.value || 0;
        const maxFocus = Math.min(3, actor?.system?.resources?.focus?.max || 0);
        const focusPips = Array.from({ length: maxFocus }, (_, idx) => ({ index: idx + 1, filled: idx + 1 <= currentFP }));

        const hasBloodyTendrils = hasItemSubstring("bloody tendrils");
        const spellRank = Math.ceil(necroLevel / 2);
        const tendrilCount = hasBloodyTendrils ? (3 + Math.floor(Math.max(0, spellRank - 3) / 3)) : 0;

        const hasRecurringNightmare = hasSpell("Recurring Nightmare");
        const nightmareDestroyed = actor?.getFlag("necromancer-thrall-helper", "nightmareDestroyed") || false;
        const activeNightmare = activeThralls.some(t => t.kindName.includes("Recurring Nightmare"));
        const activeStorms = canvas.scene?.regions?.filter(r => r.getFlag("necromancer-thrall-helper", "stormRegionId")) || [];
        const activeGores = canvas.scene?.regions?.filter(r => r.getFlag("necromancer-thrall-helper", "goreRegionId")) || [];
        const activeHordes = canvas.scene?.tokens?.filter(t =>
            t.getFlag("necromancer-thrall-helper", "masterId") === this.necroId &&
            t.getFlag("necromancer-thrall-helper", "isHordeAnchor")
        ) || [];

        const context = {
            canBrowse: game.user.hasPermission("FILES_BROWSE"),
            actorName: actor?.name || "Necromancer",
            actorLevel: necroLevel,
            fatalMethod: getFatalMethodName(actor),
            maxFocus,
            focusPips,
            thrallDamage: damageScale,
            activeThralls,
            map0Active: mapPenalty === 0 ? "active" : "",
            map5Active: mapPenalty === -5 ? "active" : "",
            map10Active: mapPenalty === -10 ? "active" : "",
            hasSpiritFascination: actorHasSpiritFascination(actor),
            hasThrallVitality: canThrallDealVitality(actor),
            hasPuppeteer: actor?.items.some(i => i.name.toLowerCase().includes("puppeteer") || i.system?.slug?.includes("puppeteer")) || getFatalMethodName(actor)?.toLowerCase().includes("puppeteer") || false,
            hasDeathlyScream: hasSpell("Deathly Scream"),
            hasBindHeroicSpirit: hasSpell("Bind Heroic Spirit"),
            hasRecurringNightmare,
            canSustainNightmare: hasRecurringNightmare && nightmareDestroyed && !activeNightmare,
            canConjureNightmare: hasRecurringNightmare && !activeNightmare && !nightmareDestroyed,
            hasSkeletalLancers: hasSpell("Skeletal Lancers"),
            hasReanimateFoe: hasSpell("Reanimate Foe"),
            hasAmalgamate: hasSpell("Amalgamate"),
            hasFleshTsunami: hasSpell("Flesh Tsunami"),
            hasPerfectedThrall: hasSpell("Perfected Thrall"),
            hasTemporaryPossession: hasSpell("Temporary Possession"),
            hasSongOfTheSoul: hasSpell("Song of the Soul"),
            hasBonyBarrage: hasSpell("Bony Barrage"),
            hasCalcification: hasSpell("Calcification"),
            hasLivingGraveyard: hasSpell("Living Graveyard"),
            isGraveyardActive: activeThralls.some(t => t.isLivingGraveyard),
            hasBodyShield: hasSpell("Body Shield"),
            hasNecroticBomb: hasSpell("Necrotic Bomb"),
            hasLifeTap: hasSpell("Life Tap"),
            hasBloodInfusion: hasSpell("Blood Infusion"),
            hasBoneSpear: hasSpell("Bone Spear"),
            hasDeadWeight: hasSpell("Dead Weight"),
            hasDreadMosquitoStorm: hasSpell("Dread Mosquito Storm") || hasSpell("Dread Mosquito Swarm"),
            activeStormCount: activeStorms.length,
            hasBloodyTendrils,
            tendrilCount,
            hasBoneBurst: hasItemSubstring("bone burst"),
            hasCollateralReinforcement: hasItemSubstring("collateral reinforcement"),
            hasReclaimPower: hasItemSubstring("reclaim power"),
            hasZombieHorde: hasItemSubstring("zombie horde"),
            hasMuscleBarrier: hasSpell("Muscle Barrier"),
            hasConglomerateOfLimbs: hasSpell("Conglomerate of Limbs"),
            hasHallowedEarth: hasItemSubstring("hallowed earth"),
            hasCorruptedGround: hasItemSubstring("corrupted ground"),
            isHallowedActive: !!findNecroEffect(actor, "hallowedEarth"),
            isCorruptedActive: !!findNecroEffect(actor, "corruptedGround"),
            activeHordeCount: activeHordes.length,
            hasBlossomingGore: hasSpell("Blossoming Gore"),
            activeGoreCount: activeGores.length,
            hasInstantArmy: hasSpell("Instant Army"),
            hasSanguineTransference: hasSpell("Sanguine Transference"),
            hasMarchOfTheDead: hasSpell("March of the Dead"),
            marchOfTheDeadUsed: actor?.getFlag("necromancer-thrall-helper", "marchOfTheDeadUsed") || false,
            instantArmyUsed: actor?.getFlag("necromancer-thrall-helper", "instantArmyUsed") || false
        };

        // Roster: summons grouped by base creature, in spawn order. Kinds with 2+ get a group tile
        // that _layoutRoster shows only when the roster is crowded.
        if (!activeThralls.some(t => t.id === this.selectedId)) this.selectedId = null;
        const sel = activeThralls.find(t => t.id === this.selectedId) ?? null;
        const kinds = new Map();
        for (const t of activeThralls) {
            t.selected = t.id === this.selectedId;
            const key = t.kindName.toLowerCase().replace(/[^a-z0-9]+/g, "-");
            if (!kinds.has(key)) kinds.set(key, { key, label: t.kindName, isTendril: t.isTendril, members: [] });
            kinds.get(key).members.push(t);
        }
        let order = 0;
        context.rosterKinds = [...kinds.values()].map(k => {
            const count = k.members.length;
            const kind = {
                ...k, count,
                canGroup: count > 1,
                img: defaultLookImage(actor, k.label) || k.members[0].img,
                hasSelected: k.members.some(m => m.selected),
                tooltip: `${count} ${k.label}. Hover or click to show them.`,
                order: order++
            };
            for (const m of k.members) m.order = order++;
            return kind;
        });

        // Shared actions panel for the selected summon
        const reasonFor = (a) => {
            if (!sel) return { reason: NO_SELECTION };
            if (!sel.isOwner) return { badge: "other", reason: "You don't own this thrall. Ask the GM to give you ownership." };
            if (a.id === "consume-thrall") {
                if (consumeUsed) return { badge: "used", reason: "Consume Thrall was already used today." };
                if (currentFP > 0) return { badge: "other", reason: "Consume Thrall needs you to be at 0 Focus Points." };
            }
            if (a.focus && currentFP <= 0) return { badge: "fp", reason: "No Focus Points left." };
            if (a.range && sel.hasMasterDist && sel.distToMaster > a.range) {
                return { badge: "range", reason: `${sel.name} is ${sel.distToMaster} ft away. ${a.label} needs ${a.range} ft or closer.` };
            }
            return null;
        };
        // With nothing selected, a kind-specific action shows if any summon on the field can use it.
        const visible = DECK_ACTIONS.filter(a => (!a.has || context[a.has]) && (!a.show || (sel ? a.show(sel) : activeThralls.some(a.show))));
        const wanted = sel ? this.actionStates[sel.id] : null;
        const activeId = visible.some(a => a.id === wanted) ? wanted : "strike";
        context.panelActions = visible.map(a => {
            const r = reasonFor(a);
            return {
                id: a.id, label: a.label, usesDamage: !!a.damage, active: a.id === activeId,
                reason: r?.reason ?? "", badge: r?.badge ?? "", badgeIcon: BADGE_ICONS[r?.badge] ?? ""
            };
        });
        const current = context.panelActions.find(a => a.active);
        context.execReason = current?.reason ?? "";
        context.execLabel = current?.label ?? "";
        context.showDamage = !!current?.usesDamage;
        context.noSelectionReason = NO_SELECTION;
        context.selected = sel ? {
            ...sel,
            sub: [sel.name !== sel.kindName ? sel.kindName : "", sel.isTendril ? "Stationary" : ""].filter(Boolean).join(" \u00b7 ")
        } : null;

        const types = ["bludgeoning", "piercing", "slashing"];
        if (context.hasSpiritFascination) types.push("spirit", "void");
        if (context.hasThrallVitality) types.push("vitality");
        const activeType = (sel && this.spiritStates[sel.id]) || "bludgeoning";
        context.damageTypes = types.map(type => ({
            type, active: type === activeType,
            label: game.i18n.localize(CONFIG.PF2E?.damageTypes?.[type] ?? type),
            color: DMG_COLORS[type], icon: DMG_ICONS[type]
        }));

        // Spell and ability buttons by section, only what this necromancer has. The bind* functions in
        // scripts/spells find them by class. Greyed ones (no Focus Points, used today) give the reason.
        const findSpell = (names) => actor?.items.find(i => i.type === "spell" && names.includes(i.name.toLowerCase().trim()));
        const spellBtn = (label, cls, icon, opts = {}) => {
            const item = opts.spell ? findSpell([].concat(opts.spell).map(n => n.toLowerCase())) : null;
            const range = item?.system?.range?.value;
            const tooltip = [opts.tip ?? label, range ? `Range ${range}` : "", opts.focus ? "Costs 1 Focus Point" : ""].filter(Boolean).join(". ") + ".";
            let reason = "", badge = "";
            if (opts.used) { reason = opts.used; badge = "used"; }
            else if (opts.focus && currentFP <= 0) { reason = `${opts.tip ?? label}: no Focus Points left.`; badge = "fp"; }
            return { label, cls, icon, count: opts.count, toggle: !!opts.toggle, active: !!opts.active, tooltip, reason, badge, badgeIcon: BADGE_ICONS[badge] ?? "" };
        };
        const c = context;
        const sections = [
            { title: "Raise", color: "#2dd4bf", buttons: [
                spellBtn("Spawn 1", "spawn-btn", "fa-ghost", { count: 1, tip: "Spawn 1 thrall" }),
                spellBtn("Spawn 2", "spawn-btn", "fa-skull-crossbones", { count: 2, tip: "Spawn 2 thralls" }),
                c.hasSkeletalLancers && spellBtn("Skeletal Lancers", "conjure-lancers-btn", "fa-shield-alt", { spell: "Skeletal Lancers", tip: "Skeletal Lancers (5)", focus: true }),
                c.hasLivingGraveyard && spellBtn("Living Graveyard", "living-graveyard-btn", "fa-monument", { spell: "Living Graveyard", focus: true }),
                c.isGraveyardActive && spellBtn("Shed 5 Corpses", "graveyard-shed-btn", "fa-ghost"),
                c.canConjureNightmare && spellBtn("Recurring Nightmare", "conjure-nightmare-btn", "fa-ghost", { spell: "Recurring Nightmare", focus: true }),
                c.canSustainNightmare && spellBtn("Resummon Nightmare", "sustain-nightmare-btn", "fa-sync-alt", { tip: "Resummon the Recurring Nightmare (once per round)" }),
                c.canSustainNightmare && spellBtn("End Nightmare", "end-nightmare-btn", "fa-ban", { tip: "Let the Nightmare fade" }),
                c.hasInstantArmy && spellBtn("Instant Army", "instant-army-btn", "fa-khanda", { spell: "Instant Army", tip: "Instant Army (once per day)", used: c.instantArmyUsed ? "Instant Army was already used today." : "" })
            ] },
            { title: "Empower", color: "#f0abfc", buttons: [
                c.hasPerfectedThrall && spellBtn("Perfected Thrall", "conjure-perfected-btn", "fa-crown", { spell: "Perfected Thrall", focus: true }),
                c.hasConglomerateOfLimbs && spellBtn("Conglom.", "conjure-conglom-btn", "fa-hand-paper", { spell: "Conglomerate of Limbs", tip: "Conglomerate of Limbs", focus: true }),
                c.hasMarchOfTheDead && spellBtn("March of the Dead", "march-btn", "fa-shoe-prints", { tip: "March of the Dead (once per day)", used: c.marchOfTheDeadUsed ? "March of the Dead was already used today." : "" })
            ] },
            { title: "Zones & hazards", color: "#fb7185", buttons: [
                c.hasBloodyTendrils && spellBtn("Bloody Tendrils", "conjure-tendrils-btn", "fa-biohazard", { spell: "Bloody Tendrils", focus: true }),
                c.hasDreadMosquitoStorm && (c.activeStormCount
                    ? spellBtn("Dismiss Mosquito Swarm", "dismiss-storm-btn", "fa-times-circle")
                    : spellBtn("Dread Mosquitos", "dms-btn", "fa-bug", { spell: ["Dread Mosquito Swarm", "Dread Mosquito Storm"], tip: "Dread Mosquito Storm", focus: true })),
                c.activeGoreCount && spellBtn("Dismiss Gore Field", "dismiss-gore-btn", "fa-ban"),
                c.activeHordeCount && spellBtn("Move Horde", "sustain-horde-btn", "fa-arrows-alt"),
                c.activeHordeCount && spellBtn("Dismiss Horde", "dismiss-horde-btn", "fa-ban"),
                c.hasHallowedEarth && spellBtn("Hallowed Earth", "hallowed-btn", "fa-sun", { toggle: true, active: c.isHallowedActive, tip: c.isHallowedActive ? "Hallowed Earth is active: click to dismiss it" : "Hallowed Earth" }),
                c.hasCorruptedGround && spellBtn("Corrupted Ground", "corrupted-btn", "fa-moon", { toggle: true, active: c.isCorruptedActive, tip: c.isCorruptedActive ? "Corrupted Ground is active: click to dismiss it" : "Corrupted Ground" })
            ] },
            { title: "Other", color: "#fbbf24", buttons: [
                c.hasCollateralReinforcement && spellBtn("Collateral Reinforcement", "collateral-btn", "fa-shield-alt"),
                c.hasReclaimPower && spellBtn("Reclaim Power", "reclaim-btn", "fa-heart-crack"),
                c.hasBodyShield && spellBtn("Body Shield", "body-shield-btn", "fa-shield-virus"),
                c.maxFocus > 0 && spellBtn("Refocus", "refocus-btn", "fa-book-skull", { tip: "Refocus (10 minutes). Destroying a thrall regains 2 Focus Points", used: currentFP >= maxFocus ? "Your focus pool is already full." : "" })
            ] }
        ];
        context.spellSections = sections.map(sec => ({ ...sec, buttons: sec.buttons.filter(Boolean) })).filter(sec => sec.buttons.length);

        return context;
    }
/** Project a temporary PIXI radius preview ring and caught-target highlights around a thrall. */
_showRadiusPreview(tokenId, actionId) {
    this._clearRadiusPreview();
    if (!canvas.ready || !canvas.tokens || !canvas.scene || !tokenId) return;
    const spec = ACTION_PREVIEW_RADII[actionId];
    if (!spec) return;

    const token = canvas.tokens.get(tokenId);
    if (!token || !token.isVisible) return;

    const gridDist = canvas.scene.grid?.distance || 5;
    const gridSize = canvas.grid?.size || 100;
    let feet = spec.feet;

    if (spec.mode === "reach") {
        const flags = token.document.flags?.["necromancer-thrall-helper"] || {};
        const baseName = (flags.baseName || token.document.name || "").toLowerCase();
        if (flags.tendrilTetherId) {
            feet = game.settings.get("necromancer-thrall-helper", "tendrilReach") ? 10 : 5;
        } else if (baseName.includes("conglomerate") || baseName.includes("amalgamation")) {
            feet = 10;
        } else {
            feet = 5;
        }
    }
    if (!feet) return;

    const tokenRadiusFt = (Math.max(token.document.width || 1, token.document.height || 1) * gridDist) / 2;
    const totalFeet = (spec.mode === "emanation" || spec.mode === "reach") ? (feet + tokenRadiusFt) : feet;
    const radiusPx = (totalFeet / gridDist) * gridSize;

    const ring = new PIXI.Graphics();
    ring.eventMode = "none";
    ring.beginFill(spec.color, spec.mode === "range" ? 0.04 : 0.09);
    ring.lineStyle(2.5, spec.color, 0.75);
    ring.drawCircle(token.center.x, token.center.y, radiusPx);
    ring.endFill();

    if (spec.highlight && spec.highlight !== "none") {
        const rangePx = (feet / gridDist) * gridSize;
        for (const other of canvas.tokens.placeables) {
            if (other.id === token.id || !other.actor || !other.isVisible) continue;
            if (!areTokensOnSameLevel(token, other)) continue;

            const inRadius = spec.mode === "range"
                ? Math.hypot(other.center.x - token.center.x, other.center.y - token.center.y) <= rangePx
                : getTokenDistance(token, other) <= feet;
            if (!inRadius) continue;

            const hp = other.actor.system?.attributes?.hp?.value ?? 0;
            const alliance = other.actor.system?.details?.alliance;
            const disp = other.document.disposition;
            const isAlly = alliance === "party" || disp === CONST.TOKEN_DISPOSITIONS.FRIENDLY || other.actor.id === this.necroId;
            const isEnemy = alliance === "opposition" || disp === CONST.TOKEN_DISPOSITIONS.HOSTILE;
            const traits = other.actor.system?.traits?.value || [];

            let hlColor = null;
            if (spec.highlight === "corpses") {
                if (hp <= 0) hlColor = 0x10b981;
            } else if (hp <= 0) {
                continue;
            } else if (spec.highlight === "thralls") {
                if (other.document.getFlag("necromancer-thrall-helper", "masterId") === this.necroId) hlColor = 0xa855f7;
            } else if (spec.highlight === "allies") {
                const isUndead = traits.some(tr => typeof tr === "string" && tr.toLowerCase() === "undead");
                if (isAlly && !(actionId === "song-of-the-soul" && traits.includes("construct") && !isUndead)) {
                    hlColor = spec.color;
                }
            } else if (spec.highlight === "enemies") {
                if (actionId === "calcification" && traits.includes("skeleton")) continue;
                if (isEnemy || !isAlly) hlColor = 0xef4444;
            } else if (spec.highlight === "aoe") {
                hlColor = isAlly ? 0xf59e0b : (isEnemy ? 0xef4444 : 0xeab308);
            }

            if (hlColor === null) continue;
            const pad = 3;
            const bw = (other.w || (other.document.width || 1) * gridSize) + pad * 2;
            const bh = (other.h || (other.document.height || 1) * gridSize) + pad * 2;
            ring.beginFill(hlColor, 0.18);
            ring.lineStyle(3, hlColor, 0.95);
            ring.drawRoundedRect(other.x - pad, other.y - pad, bw, bh, 8);
            ring.endFill();
        }
    }

    ring.zIndex = 997;
    canvas.tokens.addChild(ring);
    this._radiusPreview = ring;
}

_clearRadiusPreview() {
    const ring = this._radiusPreview;
    this._radiusPreview = null;
    if (!ring || ring.destroyed) return;
    ring.parent?.removeChild(ring);
    ring.destroy({ children: true });
}
    /** Make a summon the deck's selection and redraw the actions panel for it. */
    _selectSummon(tokenId) {
        if (this.selectedId === tokenId) return;
        this.selectedId = tokenId;
        this.render({ force: false });
    }

    /**
     * Fold same-kind summons into their group tile when one tile each would pass the row budget
     * (about a third of the screen height: 2 to 4 rows). The largest kind folds first; tendrils win
     * ties. Folded tiles move into a strip that rolls out from the group tile.
     */
    _layoutRoster(html) {
        const roster = html.querySelector(".deck-roster");
        const grid = roster?.querySelector(".roster-tiles");
        if (!grid) return;

        // Back to one tile per summon, in template order.
        [...roster.querySelectorAll("[data-order]")]
            .sort((a, b) => a.dataset.order - b.dataset.order)
            .forEach(el => grid.appendChild(el));
        roster.querySelectorAll(".roster-strip").forEach(s => s.remove());
        const groups = [...grid.querySelectorAll(".roster-group")];
        groups.forEach(g => { g.hidden = true; });
        if (!groups.length) return;

        // Strip cells copy the grid's own (fractional) column width and gap, so they line up with it.
        const gridStyle = getComputedStyle(grid);
        const gap = parseFloat(gridStyle.columnGap) || 6;
        const tracks = gridStyle.gridTemplateColumns.split(" ").filter(Boolean);
        const cols = Math.max(1, tracks.length);
        const tile = parseFloat(tracks[0]) || grid.querySelector(".thrall-row")?.offsetWidth || 58;
        const rows = Math.min(4, Math.max(2, Math.floor((window.innerHeight * 0.35) / (tile + gap))));
        const count = g => Number(g.dataset.count);
        let tiles = grid.querySelectorAll(".thrall-row").length;
        const folded = [];
        for (const g of groups.slice().sort((a, b) => count(b) - count(a) || (b.dataset.tendril === "true") - (a.dataset.tendril === "true"))) {
            if (tiles <= cols * rows) break;
            folded.push(g);
            tiles -= count(g) - 1;
        }

        const strips = folded.map(g => {
            g.hidden = false;
            const strip = document.createElement("div");
            strip.className = "roster-strip";
            strip.dataset.kind = g.dataset.kind;
            grid.querySelectorAll(`.thrall-row[data-kind="${g.dataset.kind}"]`).forEach(m => strip.appendChild(m));
            roster.appendChild(strip);
            this._bindStrip(g, strip);
            return [g, strip];
        });
        // Place strips once every fold is done: folding moves the group tiles, and the shorter roster can
        // drop the deck's scrollbar, which widens the columns. Measure them again for the strip cells.
        const finalTracks = getComputedStyle(grid).gridTemplateColumns.split(" ").filter(Boolean);
        const cell = parseFloat(finalTracks[0]) || tile;
        const finalCols = Math.max(1, finalTracks.length);
        for (const [g, strip] of strips) {
            // The open strip covers the group tile, so a copy of it sits in the strip at the same spot as
            // the pin toggle (+1 cell).
            const tile = cell, cols = finalCols;
            const n = strip.children.length + 1, c = Math.min(n, cols), r = Math.ceil(n / c), pad = 7;
            const w = c * tile + (c - 1) * gap + pad * 2, h = r * tile + (r - 1) * gap + pad * 2;
            // The strip's padding may stick out past the roster edge, so its cells line up with the grid.
            const left = Math.min(Math.max(-pad, g.offsetLeft - pad), Math.max(-pad, roster.clientWidth - w + pad));
            const top = g.offsetTop - pad;
            const tx = g.offsetLeft - left, ty = g.offsetTop - top;
            const head = g.cloneNode(true);
            head.removeAttribute("data-order");
            head.removeAttribute("data-bound");
            head.addEventListener("click", (e) => {
                e.preventDefault();
                this._togglePin(g.dataset.kind);
            });
            const k = Math.min(c - 1, Math.max(0, Math.round((tx - pad) / (tile + gap))));
            strip.insertBefore(head, strip.children[k] ?? null);
            strip.style.gridTemplateColumns = `repeat(${c}, ${tile}px)`;
            Object.assign(strip.style, { width: `${w}px`, left: `${left}px`, top: `${top}px` });
            strip.style.setProperty("--strip-closed",
                `inset(${ty}px ${Math.max(0, w - tx - g.offsetWidth)}px ${Math.max(0, h - ty - g.offsetHeight)}px ${tx}px round 6px)`);
        }

        // Keep a strip open across re-renders (token moves, selection) without replaying the roll-out.
        const open = this._openKind && roster.querySelector(`.roster-strip[data-kind="${this._openKind}"]`);
        if (open) {
            this._openStrip(this._openKind, { instant: true });
            this._closeStripSoon(this._openKind);
        } else {
            this._openKind = null;
        }
    }

    _bindStrip(group, strip) {
        const kind = group.dataset.kind;
        strip.addEventListener("mouseenter", () => this._openStrip(kind));
        strip.addEventListener("mouseleave", () => this._closeStripSoon(kind));
        if (group.dataset.bound) return;
        group.dataset.bound = "1";
        group.addEventListener("mouseenter", () => this._openStrip(kind));
        group.addEventListener("mouseleave", () => this._closeStripSoon(kind));
        group.addEventListener("click", (e) => {
            e.preventDefault();
            this._togglePin(kind);
        });
    }

    /** Click on a group tile: keep its strip open until clicked again. */
    _togglePin(kind) {
        this._pinnedKind = this._pinnedKind === kind ? null : kind;
        if (this._pinnedKind) this._openStrip(kind);
        else this._closeStripSoon(kind, 0);
    }

    _openStrip(kind, { instant = false } = {}) {
        const roster = this.element?.querySelector(".deck-roster");
        if (!roster) return;
        clearTimeout(this._stripTimer);
        for (const strip of roster.querySelectorAll(".roster-strip")) {
            const isKind = strip.dataset.kind === kind;
            if (isKind && instant) {
                strip.classList.add("no-anim");
                requestAnimationFrame(() => strip.classList.remove("no-anim"));
            }
            strip.classList.toggle("open", isKind);
            roster.querySelector(`.roster-group[data-kind="${strip.dataset.kind}"]`)?.setAttribute("aria-expanded", String(isKind));
        }
        this._openKind = kind;
    }

    _closeStripSoon(kind, delay = 700) {
        clearTimeout(this._stripTimer);
        this._stripTimer = setTimeout(() => {
            const roster = this.element?.querySelector(".deck-roster");
            const strip = roster?.querySelector(`.roster-strip[data-kind="${kind}"]`);
            if (!strip) return;
            const group = roster.querySelector(`.roster-group[data-kind="${kind}"]`);
            if (this._pinnedKind === kind || this._canvasHoverKind === kind || strip.matches(":hover") || group?.matches(":hover")) return;
            strip.classList.remove("open");
            group?.setAttribute("aria-expanded", "false");
            if (this._openKind === kind) this._openKind = null;
        }, delay);
    }

    _relayoutSoon() {
        cancelAnimationFrame(this._layoutRaf);
        this._layoutRaf = requestAnimationFrame(() => {
            if (!this.rendered) return;
            this._layoutRoster(this.element);
            this.setPosition({ height: "auto" });
        });
    }

    /** Point the execute button at the active action chip (its reason greys it out). */
    _syncExecute(html, chip) {
        const btn = html.querySelector(".deck-actions-panel .execute-btn");
        if (!btn || !chip) return;
        const reason = chip.dataset.reason;
        btn.classList.toggle("unavailable", !!reason);
        if (reason) btn.setAttribute("aria-disabled", "true");
        else btn.removeAttribute("aria-disabled");
        btn.dataset.tooltip = reason || `Execute ${chip.dataset.label}`;
    }

    /** Point the open deck at another necromancer and run the setup check for them. */
    setNecromancer(necroId) {
        if (!game.actors.get(necroId)) return;
        this.necroId = necroId;
        this.actionStates = {};
        this.spiritStates = {};
        this.selectedId = null;
        this._openKind = this._pinnedKind = null;
        this._spellcastingChecked = false;
        return this.render({ force: true });
    }

    /** Show the setup reminder if the user owns this Necromancer and hasn't suppressed it. */
    _checkSpellcasting() {
        const actor = game.actors.get(this.necroId);
        if (!actor || actor.getFlag("necromancer-thrall-helper", "suppressSpellcastingCheck")) return;
        // GMs implicitly own everything; only prompt them for characters they own explicitly.
        if (!userOwns(actor, { explicit: true })) return;
        openSpellcastingCheckDialog(actor, checkNecroSpellcasting(actor));
    }

    /** @override */
    _onRender(context, options) {
        super._onRender(context, options);
        this._clearRadiusPreview();
        const html = this.element;

        // 0. Spellcasting / Focus Pool reminder, once per deck instance
        if (!this._spellcastingChecked) {
            this._spellcastingChecked = true;
            this._checkSpellcasting();
        }

        // Apply per-user box sizing before measuring the roster columns.
        applyDeckUiSizes(undefined, html);

        // Fold crowded kinds, then grow with the roster; past the viewport cap (CSS max-height) the window scrolls.
        this._layoutRoster(html);
        const roster = html.querySelector(".deck-roster");
        // The width the layout used: if sizing the window adds a scrollbar, the observer sees the change.
        const laidOutWidth = roster?.clientWidth;
        this.setPosition({ height: "auto" });
        this._rosterObserver?.disconnect();
        if (roster) {
            this._rosterWidth = laidOutWidth;
            this._rosterObserver = new ResizeObserver(([entry]) => {
                const w = Math.round(entry.contentRect.width);
                if (w === Math.round(this._rosterWidth)) return;
                this._rosterWidth = w;
                this._relayoutSoon();
            });
            this._rosterObserver.observe(roster);
        }

        // 1. Persist window position and width once per instance
        if (!this._boundsListenerBound) {
            this._boundsListenerBound = true;
            html.addEventListener("pointerup", () => {
                if (!this.position) return;
                localStorage.setItem(`necro-deck-bounds-${game.user.id}`, JSON.stringify({
                    left: this.position.left,
                    top: this.position.top,
                    width: this.position.width
                }));
            });
        }

        // 2. Top-bar configuration & portfolio dialogs
        html.querySelector(".set-default-img-btn")?.addEventListener("click", (e) => {
            e.preventDefault();
            openDefaultLookDialog(game.actors.get(this.necroId) || game.user.character);
        });
        html.querySelector(".effect-colors-btn")?.addEventListener("click", (e) => {
            e.preventDefault();
            openNecroSettingsDialog(game.actors.get(this.necroId) || game.user.character);
        });
        html.querySelector(".edit-portfolio-btn")?.addEventListener("click", (e) => {
            e.preventDefault();
            const actor = game.actors.get(this.necroId);
            if (!actor) return notify("warn", "No Necromancer found!");
            new PortfolioEditor(actor).render(true);
        });

        // 3. Focus Pips & MAP Pips
        html.querySelectorAll(".focus-pip").forEach(pip => {
            pip.addEventListener("click", async (e) => {
                e.preventDefault();
                const actor = game.actors.get(this.necroId) || game.user.character;
                if (!actor) return;
                const clickedIndex = parseInt(e.currentTarget.dataset.index, 10);
                const currentFP = actor.system?.resources?.focus?.value || 0;
                const newFP = (clickedIndex === currentFP) ? currentFP - 1 : clickedIndex;
                await actor.update({ "system.resources.focus.value": Math.max(0, newFP) });
            });
        });

        html.querySelectorAll(".map-pip").forEach(pip => {
            pip.addEventListener("click", (e) => {
                this.currentMap = parseInt(e.currentTarget.dataset.value, 10);
                this.render();
            });
        });

        // 4. Bind all summon & utility buttons. A greyed-out one (no Focus Points, used today) only
        //    repeats its reason: the capture listener stops the click before the spell's own handler.
        html.querySelector(".spell-grid")?.addEventListener("click", (e) => {
            const btn = e.target.closest(".deck-spell-btn.unavailable");
            if (!btn) return;
            e.preventDefault();
            e.stopImmediatePropagation();
            notify("warn", btn.dataset.tooltip);
        }, true);
        bindHeaderSpellButtons(this, html);

        // 5. Roster tiles: click selects the summon and controls + pans to its token (Shift+Click adds
        //    to the token selection); hovering a tile hovers its token
        html.querySelectorAll(".roster-tile.thrall-row").forEach(tile => {
            tile.addEventListener("click", (e) => {
                e.preventDefault();
                const tokenId = tile.dataset.tokenId;
                const token = canvas.tokens?.get(tokenId);
                if (token) {
                    token.control({ releaseOthers: !e.shiftKey });
                    canvas.animatePan({ x: token.center.x, y: token.center.y, duration: 250 });
                }
                this._selectSummon(tokenId);
            });
            tile.addEventListener("mouseenter", (e) => {
                const tokenId = tile.dataset.tokenId;
                const token = canvas.tokens?.get(tokenId);
                if (token && token.isVisible && !token.controlled) token._onHoverIn(e);
                this._showRadiusPreview(tokenId, this.actionStates[tokenId] || "strike");
            });
            tile.addEventListener("mouseleave", (e) => {
                const token = canvas.tokens?.get(tile.dataset.tokenId);
                if (token && token.isVisible && !token.controlled) token._onHoverOut(e);
                this._clearRadiusPreview();
            });
        });

        // 6. Actions panel: action chips, damage type, Execute, Dismiss
        html.querySelectorAll(".action-chip").forEach(chip => {
            chip.addEventListener("mouseenter", () => {
                if (this.selectedId) this._showRadiusPreview(this.selectedId, chip.dataset.action);
            });
            chip.addEventListener("mouseleave", () => this._clearRadiusPreview());
            chip.addEventListener("click", (e) => {
                e.preventDefault();
                if (!this.selectedId) return;
                this.actionStates[this.selectedId] = chip.dataset.action;
                html.querySelectorAll(".action-chip").forEach(c => {
                    c.classList.toggle("active", c === chip);
                    c.setAttribute("aria-pressed", String(c === chip));
                });
                const dmg = html.querySelector(".dmg-toggles");
                if (dmg) dmg.hidden = chip.dataset.damage !== "true";
                this._syncExecute(html, chip);
            });
        });

        html.querySelectorAll(".spirit-dmg-btn").forEach(btn => {
            btn.addEventListener("click", (e) => {
                e.preventDefault();
                if (!this.selectedId) return;
                this.spiritStates[this.selectedId] = btn.dataset.type;
                html.querySelectorAll(".spirit-dmg-btn").forEach(b => {
                    b.classList.toggle("active", b === btn);
                    b.setAttribute("aria-pressed", String(b === btn));
                });
            });
        });

        html.querySelector(".deck-actions-panel .execute-btn")?.addEventListener("click", async (e) => {
            e.preventDefault();
            const button = e.currentTarget;
            const tokenId = this.selectedId;
            if (button.getAttribute("aria-disabled") === "true" || !tokenId || BUSY_THRALLS.has(tokenId)) return;
            const action = html.querySelector(".action-chip.active")?.dataset.action ?? "strike";
            const actor = game.actors.get(this.necroId) || game.user.character;

            if (!actor || !canvas.scene) return notify("error", "Execution Failed: Necromancer or Canvas not found.");
            const tokenDoc = canvas.scene.tokens.get(tokenId);
            if (!tokenDoc) return notify("error", "Execution Failed: Thrall token not found on the canvas.");
            if (!tokenDoc.actor?.isOwner) return notifyForce("warn", "You don't own this thrall. Ask the GM to give you ownership.");

            const handler = THRALL_ACTIONS[action];
            if (!handler) return;
            this._clearRadiusPreview();
            BUSY_THRALLS.add(tokenId);
            button.disabled = true;
            try {
                await guardAction(() => handler({ deck: this, actor, tokenDoc, tokenId, event: e }));
            } finally {
                BUSY_THRALLS.delete(tokenId);
                if (button.isConnected) button.disabled = false;
            }
        });

        // 7. Dismiss the selected summon
        html.querySelector(".deck-actions-panel .kill-btn")?.addEventListener("click", async (e) => {
            e.preventDefault();
            const tokenDoc = this.selectedId && canvas.scene?.tokens?.get(this.selectedId);
            if (tokenDoc) {
                await executeDelete(tokenDoc.id, undefined, { dismiss: true });
                notify("info", `Dismissed ${tokenDoc.name}.`);
            }
        });

        // 8. Dismiss All Thralls & Dismiss All Effects footer buttons
        const dismissAllBtn = html.querySelector(".dismiss-all-btn");
        if (dismissAllBtn) {
            dismissAllBtn.addEventListener("click", async (e) => {
                e.preventDefault();
                dismissAllBtn.disabled = true;
                const actor = game.actors.get(this.necroId) || game.user.character;
                try {
                    const count = await dismissAllThrallsForActor(actor);
                    notify("info", count > 0 ? `Dismissed ${count} thrall(s).` : "No matching thralls to dismiss.");
                } catch (err) {
                    console.error(err);
                    notify("error", `Dismiss All Thralls failed: ${err?.message ?? err}`);
                } finally {
                    dismissAllBtn.disabled = false;
                    this.render({ force: false });
                }
            });
        }

        const dismissEffectsBtn = html.querySelector(".dismiss-effects-btn");
        if (dismissEffectsBtn) {
            dismissEffectsBtn.addEventListener("click", async (e) => {
                e.preventDefault();
                dismissEffectsBtn.disabled = true;
                const actor = game.actors.get(this.necroId) || game.user.character;
                try {
                    await dismissAllEffectsForActor(actor);
                    notify("info", "All grave effects and hazards dismissed.");
                } catch (err) {
                    console.error(err);
                    notify("error", `Dismiss All Effects failed: ${err?.message ?? err}`);
                } finally {
                    dismissEffectsBtn.disabled = false;
                    setTimeout(() => this.render({ force: false }), 150);
                }
            });
        }
    }
}