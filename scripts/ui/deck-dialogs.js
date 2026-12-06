import { artKind, BUNDLED_THRALL, usePaizoArt, isPackArt } from "../system/thrall-manager.js";
import { notify } from "../system/notify.js";
import { getZoneConfig, describeDramatisStyle } from "../system/tendril-zone.js";
import { loadDramatisIndex, dramatisActive, dramatisTheme, dramatisZoneAlpha, peekDramatisArt } from "../system/dramatis-art.js";
import { ownerColor, syncAllParticleColors, EFFECT_COLOR_KEYS } from "../system/effect-colors.js";
import { DISMISS_ALL_CATEGORIES, getDismissAllFilter } from "../spells/spell-helpers.js";
import { NecroDialog } from "./necro-dialog.js";

const SPELLCASTING_PROBLEMS = {
    noFocusEntry: "There is no <b>Focus</b> spellcasting entry on this character.",
    noFocusSpells: "The Focus spellcasting entry has no spells assigned to it.",
    noFocusPool: "The Focus Pool maximum is 0."
};

/**
 * Non-blocking reminder shown when the deck opens for a Necromancer whose sheet is missing the
 * Focus spellcasting setup. The "don't show again" checkbox is stored as an actor flag.
 */
export function openSpellcastingCheckDialog(actor, problems) {
    if (!actor || !problems?.length) return;
    const list = problems.map(p => `<li>${SPELLCASTING_PROBLEMS[p] ?? p}</li>`).join("");
    new NecroDialog({
        title: "Command Deck: Spellcasting Check",
        content: `
            <p><b>${foundry.utils.escapeHTML(actor.name)}</b> isn't set up for the grave spells yet, so the deck can't show Focus Points or spell buttons:</p>
            <ul>${list}</ul>
            <p>To fix it, open the Spellcasting tab, add a <b>Focus</b> spellcasting entry (your necromancer's tradition),
            drag the focus and grave spells into it, and set the Focus Pool maximum.</p>
            <div class="form-group">
                <label><input type="checkbox" name="suppress"> Don't show again for this character</label>
            </div>`,
        buttons: { ok: { icon: '<i class="fas fa-check"></i>', label: "Understood" } },
        default: "ok",
        close: (dialogHtml) => {
            if (dialogHtml.find('input[name="suppress"]').prop("checked")) {
                actor.setFlag("necromancer-thrall-helper", "suppressSpellcastingCheck", true).catch(err => console.error(err));
            }
        }
    }).render(true);
}

/**
 * Open the "Default Thrall Look" configuration dialog for all summon types.
 */
export async function openDefaultLookDialog(actor) {
    if (!actor) return;
    await loadDramatisIndex();

    const configKeys = {
        thrall: { label: "Base Thrall", img: "defaultThrallImg", ring: "defaultRingEnabled", scale: "defaultThrallScale" },
        perfected: { label: "Perfected Thrall", img: "perfectedImg", ring: "perfectedRing", scale: "perfectedScale" },
        amalgam: { label: "Amalgamation", img: "amalgamImg", ring: "amalgamRing", scale: "amalgamScale" },
        shed: { label: "Shed Corpse", img: "shedImg", ring: "shedRing", scale: "shedScale" },
        lancer: { label: "Skeletal Lancer", img: "lancerImg", ring: "lancerRing", scale: "lancerScale" },
        nightmare: { label: "Recurring Nightmare", img: "nightmareImg", ring: "nightmareRing", scale: "nightmareScale" },
        graveyard: { label: "Living Graveyard", img: "graveyardImg", ring: "graveyardRing", scale: "graveyardScale" },
        tendril: { label: "Bloody Tendril", img: "tendrilImg", ring: "tendrilRing", scale: "tendrilScale" },
        conglom: { label: "Conglomerate of Limbs", img: "conglomImg", ring: "conglomRing", scale: "conglomScale" }
    };

    for (const map of Object.values(configKeys)) {
        map.portrait = map.img.replace(/Img$/, "Portrait");
        map.ringScale = map.scale.replace(/Scale$/, "RingScale");
        map.ringSubject = map.img.replace(/Img$/, "RingSubject");
        map.name = map.img.replace(/Img$/, "Name");
    }

    // Summon types whose source actor has art from an active Paizo token pack. Shed corpses and
    // amalgamations start from the plain Thrall.
    const packSources = { thrall: "Thrall", shed: "Thrall", amalgam: "Thrall", perfected: "Perfected Thrall", lancer: "Skeletal Lancer",
        nightmare: "Recurring Nightmare", graveyard: "Living Graveyard", tendril: "Bloody Tendril", conglom: "Conglomerate of Limbs" };
    const thrallPack = game.packs.get("necromancer-thrall-helper.necro-thralls");
    const packIndex = thrallPack ? await thrallPack.getIndex({ fields: ["prototypeToken.texture.src"] }) : [];
    const sourceArt = (name) => {
        const world = name === "Thrall"
            ? game.actors.find(a => a.name === name && a.getFlag("necromancer-thrall-helper", "isBaseThrall"))
            : game.actors.find(a => a.name === name);
        if (world) return world.prototypeToken?.texture?.src;
        return foundry.utils.getProperty(packIndex.find(e => e.name === name) ?? {}, "prototypeToken.texture.src");
    };
    const packKinds = new Set(Object.entries(packSources).filter(([, name]) => isPackArt(sourceArt(name))).map(([key]) => key));

    const BUNDLED_PATHS = new Set(Object.values(BUNDLED_THRALL).filter(v => typeof v === "string"));
    const ownPath = (flag) => {
        const v = actor.getFlag("necromancer-thrall-helper", flag) || "";
        return BUNDLED_PATHS.has(v) ? "" : v;
    };
    const getCfg = (type) => ({
        name: actor.getFlag("necromancer-thrall-helper", configKeys[type].name) || "",
        img: ownPath(configKeys[type].img),
        portrait: ownPath(configKeys[type].portrait),
        ringSubject: ownPath(configKeys[type].ringSubject),
        ringScale: actor.getFlag("necromancer-thrall-helper", configKeys[type].ringScale),
        ring: actor.getFlag("necromancer-thrall-helper", configKeys[type].ring) ?? true,
        scale: actor.getFlag("necromancer-thrall-helper", configKeys[type].scale) ?? 1.0
    });

    const artSaved = dramatisActive(actor) ? "dramatis" : "bundled";
    const artChoices = { bundled: "Bundled Art", dramatis: "Outrider: Dramatis" };
    const artTip = "The look summons get when no art is set for them below. Outrider: Dramatis: themed tokens and portraits from 0utrider/dramatis (CC BY 4.0), matched to your Grim Fascination, with matching spell zone art.";
    const paizoSaved = usePaizoArt(actor);
    const defaultArtControls = `
        <div class="form-group">
            <label title="${artTip}">Default Art</label>
            <select id="default-art" title="${artTip}">${Object.entries(artChoices).map(([v, l]) => `<option value="${v}" ${v === artSaved ? "selected" : ""}>${l}</option>`).join("")}</select>
        </div>
        <small id="default-art-hint"></small>
        <div class="form-group dramatis-zone-alpha" title="How solid the Dramatis art under your spell zones is. Lower keeps tokens and the map readable. The large Dread Mosquito Storm art is drawn at about 60% of this, Bloody Tendril zones at about 90%. Changing it updates zones already on the scene, tendril zones included.">
            <label>Zone art opacity</label>
            <div class="scale-wrap">
                <input type="range" class="scale-slider" id="dramatis-zone-alpha" data-val-target="dramatis-zone-alpha-val" min="0.1" max="1" step="0.05" value="${dramatisZoneAlpha(actor)}">
                <input type="number" min="0.1" max="1" step="0.05" value="${dramatisZoneAlpha(actor)}" id="dramatis-zone-alpha-val" class="scale-num" data-slider="dramatis-zone-alpha" title="Type an exact value">
            </div>
        </div>
        <div class="form-group">
            <label for="use-paizo-art">Use Paizo Token Packs</label>
            <input type="checkbox" id="use-paizo-art" ${paizoSaved ? "checked" : ""}>
        </div>
        <small>Use their art when the packs are available and enabled on this table. Overrides the selection above.</small>
        <hr>
    `;

    const zoneCfg = getZoneConfig(actor);
    const zoneModeSaved = ["outline", "dramatis", "custom"].includes(actor.getFlag("necromancer-thrall-helper", "tendrilZone")?.mode);
    const zoneModes = { outline: "Outline", dramatis: "Outrider: Dramatis", custom: "Custom file(s)" };
    const zoneControls = `
        <hr>
        <h4>Zone Appearance</h4>
        <div class="form-group">
            <label>Zone style</label>
            <select id="tendril-zone-mode">${Object.entries(zoneModes).map(([v, l]) => `<option value="${v}" ${v === zoneCfg.mode ? "selected" : ""}>${l}</option>`).join("")}</select>
        </div>
        <small class="tz-dramatis">${foundry.utils.escapeHTML(describeDramatisStyle(actor))}</small>
        <div class="form-group tz-custom">
            <label>File(s)</label>
            <input type="text" id="tendril-zone-path" value="${foundry.utils.escapeHTML(zoneCfg.customPath)}" placeholder="path/zone.webp or wildcard: path/zone-*.webp">
            <button type="button" class="img-picker-btn" data-target="tendril-zone-path" data-type="imagevideo"><i class="fas fa-file-import"></i></button>
        </div>
        <small class="tz-custom">Wildcards (*) work for files on this server, not remote URLs.</small>
        <div class="form-group tz-alpha">
            <label>Opacity</label>
            <div class="scale-wrap">
                <input type="range" class="scale-slider" id="tendril-zone-alpha" data-val-target="tendril-zone-alpha-val" min="0.05" max="1" step="0.05" value="${zoneCfg.alpha}">
                <input type="number" min="0.05" max="1" step="0.05" value="${zoneCfg.alpha}" id="tendril-zone-alpha-val" class="scale-num" data-slider="tendril-zone-alpha" title="Type an exact value">
            </div>
        </div>
        <div class="form-group tz-tile">
            <label>Art Scale</label>
            <div class="scale-wrap">
                <input type="range" class="scale-slider" id="tendril-zone-scale" data-val-target="tendril-zone-scale-val" min="0.25" max="5" step="0.05" value="${zoneCfg.scale}">
                <input type="number" min="0.25" max="5" step="0.05" value="${zoneCfg.scale}" id="tendril-zone-scale-val" class="scale-num" data-slider="tendril-zone-scale" title="Type an exact value">
            </div>
        </div>
        <small id="tendril-zone-hint"></small>
    `;

    let optionsHtml = "";
    let groupsHtml = "";

    for (const [key, map] of Object.entries(configKeys)) {
        optionsHtml += `<option value="${key}">${map.label}</option>`;
        const c = getCfg(key);

        groupsHtml += `
            <div class="summon-cfg-group" data-target="${key}" style="display: ${key === "thrall" ? "block" : "none"};">
                <div class="form-group">
                    <label title="Shown on the token and in chat. The sheet keeps the original name.">Display Name</label>
                    <input type="text" id="${key}-display-name" value="${foundry.utils.escapeHTML(c.name)}" placeholder="${foundry.utils.escapeHTML(map.label)}" title="Shown on the token and in chat. The sheet keeps the original name.">
                </div>
                <small class="look-override-note" data-kind="${key}">Art set here overrides the Default Art selected above.</small>
                <div class="form-group">
                    <label>Token Art</label>
                    <input type="text" id="${key}-img-path" value="${c.img}" placeholder="path/art.webp, .webm, or wildcard: path/thrall-*.webm">
                    <button type="button" class="img-picker-btn" data-target="${key}-img-path" data-type="imagevideo"><i class="fas fa-file-import"></i></button>
                </div>
                <div class="form-group">
                    <label>Portrait</label>
                    <input type="text" id="${key}-portrait-path" value="${c.portrait}" placeholder="Optional still image or wildcard (blank = token art)">
                    <button type="button" class="img-picker-btn" data-target="${key}-portrait-path" data-type="image"><i class="fas fa-file-import"></i></button>
                </div>
                <div class="form-group">
                    <label>Ring Subject</label>
                    <input type="text" id="${key}-subject-path" value="${c.ringSubject}" placeholder="Optional transparent cutout for the ring (blank = token art)">
                    <button type="button" class="img-picker-btn" data-target="${key}-subject-path" data-type="image"><i class="fas fa-file-import"></i></button>
                </div>
                <div class="own-art-settings" data-kind="${key}">
                <div class="form-group ring-setting">
                    <label>Enable Token Ring</label>
                    <input type="checkbox" id="${key}-ring-enabled" ${c.ring ? "checked" : ""}>
                </div>
                <small id="${key}-ring-hint" class="ring-setting"></small>
                <div class="form-group">
                    <label>Image Scale</label>
                    <div class="scale-wrap">
                        <input type="range" class="scale-slider" id="${key}-img-scale" data-val-target="${key}-scale-val" min="0.25" max="5" step="0.05" value="${c.scale}">
                        <input type="number" min="0.25" max="5" step="0.05" value="${c.scale}" id="${key}-scale-val" class="scale-num" data-slider="${key}-img-scale" title="Type an exact value">
                    </div>
                </div>
                <div class="form-group ring-setting">
                    <label>Ring Subject Scale</label>
                    <div class="scale-wrap">
                        <input type="range" class="scale-slider" id="${key}-ring-scale" data-val-target="${key}-ring-scale-val" min="0.5" max="5" step="0.05" value="${c.ringScale ?? c.scale}" ${c.ringScale === undefined ? "disabled" : ""}>
                        <input type="number" min="0.5" max="5" step="0.05" value="${c.ringScale ?? c.scale}" id="${key}-ring-scale-val" class="scale-num" data-slider="${key}-ring-scale" title="Type an exact value" ${c.ringScale === undefined ? "disabled" : ""}>
                    </div>
                </div>
                <div class="form-group ring-setting">
                    <label>Ring scale matches art scale</label>
                    <input type="checkbox" id="${key}-ring-link" ${c.ringScale === undefined ? "checked" : ""}>
                </div>
                </div>
                ${key === "tendril" ? zoneControls : ""}
            </div>
        `;
    }

    const formHtml = `
        <form autocomplete="off">
            <p>Default appearance for each summon type.</p>
            ${defaultArtControls}
            <div class="form-group">
                <label>Summon</label>
                <select id="summon-type-selector">${optionsHtml}</select>
            </div>
            ${groupsHtml}
        </form>
    `;

    new NecroDialog({
        title: "Default Thrall Look",
        content: formHtml,
        render: (dialogHtml) => {
            const app = dialogHtml.closest(".app, .window-app");
            app.removeClass("theme-light").addClass("theme-dark");
            app.find(".window-title").prepend('<i class="fas fa-image" style="margin-right: 6px;"></i>');
            dialogHtml.find("#summon-type-selector").on("change", (evt) => {
                const selected = evt.target.value;
                dialogHtml.find(".summon-cfg-group").hide();
                dialogHtml.find(`.summon-cfg-group[data-target="${selected}"]`).show();
            });

            if (!game.user.hasPermission("FILES_BROWSE")) dialogHtml.find(".img-picker-btn").hide();

            dialogHtml.find(".img-picker-btn").on("click", (evt) => {
                evt.preventDefault();
                const targetId = $(evt.currentTarget).data("target");
                const inputElt = dialogHtml.find(`#${targetId}`);
                new FilePicker({
                    type: $(evt.currentTarget).data("type") || "image",
                    current: inputElt.val(),
                    callback: (path) => inputElt.val(path).trigger("change")
                }).render(true);
            });

            dialogHtml.find(".scale-slider").on("input", (evt) => {
                const targetId = $(evt.currentTarget).data("val-target");
                dialogHtml.find(`#${targetId}`).val(evt.target.value);
            });

            dialogHtml.find(".scale-num").on("change", (evt) => {
                const slider = dialogHtml.find(`#${$(evt.currentTarget).data("slider")}`);
                const v = parseFloat(evt.currentTarget.value);
                if (Number.isFinite(v)) slider.val(v);
                slider.trigger("input");
            });

            const syncRingHint = (key) => {
                const hasSubject = !!dialogHtml.find(`#${key}-subject-path`).val().trim();
                const kind = hasSubject ? "subject" : artKind(dialogHtml.find(`#${key}-img-path`).val().trim());
                const box = dialogHtml.find(`#${key}-ring-enabled`);
                const cutout = "Ring requires transparent cutout art. Full-frame images will cover the ring.";
                const text = {
                    video: "Dynamic token rings don't support animated art. Set a Ring Subject image to use the ring.",
                    mixed: "Ring is skipped automatically for any video file selected (unless a Ring Subject is set)."
                }[kind] ?? cutout;
                if (kind === "video") {
                    if (box.data("savedRing") === undefined) box.data("savedRing", box.is(":checked"));
                    box.prop("checked", false).prop("disabled", true);
                } else {
                    box.prop("disabled", false);
                    if (box.data("savedRing") !== undefined) {
                        box.prop("checked", box.data("savedRing"));
                        box.removeData("savedRing");
                    }
                }
                box.attr("title", cutout);
                dialogHtml.find(`#${key}-ring-hint`).text(text);
            };
            for (const key of Object.keys(configKeys)) {
                dialogHtml.find(`#${key}-img-path, #${key}-subject-path`).on("input change", () => syncRingHint(key));
                syncRingHint(key);
            }

            const theme = dramatisTheme(actor);
            const themeName = theme ? theme[0].toUpperCase() + theme.slice(1) : null;
            const syncDefaultArt = () => {
                const on = dialogHtml.find("#default-art").val() === "dramatis";
                dialogHtml.find("#default-art-hint").text(!on
                    ? "Summons with no art set below use the module's bundled art."
                    : theme
                        ? `Summons with no art set below use the ${themeName} set (your Grim Fascination), at their recommended size with the ring painted in. Spell zones get matching art.`
                        : "No Grim Fascination was found: only the theme-locked summons (Skeletal Lancer, Living Graveyard, Conglomerate of Limbs, Recurring Nightmare) and the spell zones get Dramatis art.");
                dialogHtml.find(".dramatis-zone-alpha").toggle(on || dialogHtml.find("#tendril-zone-mode").val() === "dramatis");
            };
            // Until the Paizo box has been saved once, it follows the art choice, as it did before it existed.
            const paizoBox = dialogHtml.find("#use-paizo-art");
            const paizoUnset = typeof actor.getFlag("necromancer-thrall-helper", "usePaizoArt") !== "boolean";
            paizoBox.on("change", () => paizoBox.data("touched", true));
            dialogHtml.find("#default-art").on("change", () => {
                if (paizoUnset && !paizoBox.data("touched")) paizoBox.prop("checked", dialogHtml.find("#default-art").val() !== "dramatis");
                syncDefaultArt();
            });
            syncDefaultArt();

            const syncOverride = (key) => {
                const own = [`#${key}-img-path`, `#${key}-portrait-path`, `#${key}-subject-path`].some(sel => dialogHtml.find(sel).val().trim());
                dialogHtml.find(`.look-override-note[data-kind="${key}"]`).toggleClass("active", own);
            };
            for (const key of Object.keys(configKeys)) {
                dialogHtml.find(`#${key}-img-path, #${key}-portrait-path, #${key}-subject-path`).on("input change", () => syncOverride(key));
                syncOverride(key);
            }

            // Dramatis art brings its own scale and painted ring, so the ring and scale settings only
            // matter for a summon once it has Token Art or a Ring Subject of its own (or pack art may win).
            // Paizo token pack art brings its own ring too, so only Image Scale stays live for it.
            const syncArtRows = () => {
                const dramatis = dialogHtml.find("#default-art").val() === "dramatis";
                const paizo = paizoBox.is(":checked");
                for (const key of Object.keys(configKeys)) {
                    const own = [`#${key}-img-path`, `#${key}-subject-path`].some(sel => dialogHtml.find(sel).val().trim());
                    const pack = !own && paizo && packKinds.has(key);
                    const unused = !own && !pack && dramatis && !!peekDramatisArt(actor, key);
                    const rows = dialogHtml.find(`.own-art-settings[data-kind="${key}"]`);
                    rows.toggleClass("unused", unused)
                        .attr("data-tooltip", unused ? "Outrider: Dramatis art uses its own scale and painted ring. These settings apply to Token Art or a Ring Subject set above." : null);
                    rows.find(".ring-setting").toggleClass("unused", pack)
                        .attr("data-tooltip", pack ? "Paizo token pack art has its own ring. The ring settings apply to Token Art or a Ring Subject set above." : null);
                }
            };
            dialogHtml.find("#default-art, #use-paizo-art").on("change", syncArtRows);
            for (const key of Object.keys(configKeys)) {
                dialogHtml.find(`#${key}-img-path, #${key}-subject-path`).on("input change", syncArtRows);
            }
            syncArtRows();

            const zoneHints = {
                outline: "Calm red outline; readable on light and dark maps.",
                dramatis: "Random reach aura per tendril from 0utrider/dramatis, at the Zone art opacity above. Art Scale 1 puts its ring on the 10 ft reach. Outline hidden.",
                custom: "One file per tendril (wildcard picks randomly). Outline hidden."
            };
            const syncZoneMode = () => {
                const mode = dialogHtml.find("#tendril-zone-mode").val();
                dialogHtml.find(".tz-dramatis").toggle(mode === "dramatis");
                dialogHtml.find(".tz-custom").toggle(mode === "custom");
                dialogHtml.find(".tz-tile").toggle(mode !== "outline");
                dialogHtml.find(".tz-alpha").toggle(mode !== "dramatis");
                dialogHtml.find("#tendril-zone-hint").text(zoneHints[mode]);
                syncDefaultArt();
            };
            dialogHtml.find("#tendril-zone-mode").on("change", syncZoneMode);
            syncZoneMode();

            const syncRing = (key) => {
                const linked = dialogHtml.find(`#${key}-ring-link`).is(":checked");
                const ring = dialogHtml.find(`#${key}-ring-scale`);
                ring.prop("disabled", linked);
                if (linked) ring.val(dialogHtml.find(`#${key}-img-scale`).val());
                dialogHtml.find(`#${key}-ring-scale-val`).val(ring.val()).prop("disabled", linked);
            };
            for (const key of Object.keys(configKeys)) {
                dialogHtml.find(`#${key}-ring-link`).on("change", () => syncRing(key));
                dialogHtml.find(`#${key}-img-scale`).on("input", () => syncRing(key));
            }
        },
        buttons: {
            save: {
                icon: '<i class="fas fa-save"></i>',
                label: "Save",
                callback: async (dialogHtml) => {
                    const updates = {};
                    for (const [key, map] of Object.entries(configKeys)) {
                        updates[`flags.necromancer-thrall-helper.${map.name}`] = dialogHtml.find(`#${key}-display-name`).val().trim();
                        updates[`flags.necromancer-thrall-helper.${map.img}`] = dialogHtml.find(`#${key}-img-path`).val();
                        const ringBox = dialogHtml.find(`#${key}-ring-enabled`);
                        updates[`flags.necromancer-thrall-helper.${map.ring}`] =
                            ringBox.is(":disabled") && ringBox.data("savedRing") !== undefined
                                ? ringBox.data("savedRing")
                                : ringBox.is(":checked");
                        updates[`flags.necromancer-thrall-helper.${map.scale}`] = parseFloat(dialogHtml.find(`#${key}-img-scale`).val());
                        updates[`flags.necromancer-thrall-helper.${map.portrait}`] = dialogHtml.find(`#${key}-portrait-path`).val().trim();
                        updates[`flags.necromancer-thrall-helper.${map.ringSubject}`] = dialogHtml.find(`#${key}-subject-path`).val().trim();
                        if (dialogHtml.find(`#${key}-ring-link`).is(":checked")) {
                            updates[`flags.necromancer-thrall-helper.-=${map.ringScale}`] = null;
                        } else {
                            updates[`flags.necromancer-thrall-helper.${map.ringScale}`] = parseFloat(dialogHtml.find(`#${key}-ring-scale`).val());
                        }
                    }
                    const zoneAlpha = parseFloat(dialogHtml.find("#tendril-zone-alpha").val());
                    const zoneScale = parseFloat(dialogHtml.find("#tendril-zone-scale").val());
                    // Only a changed choice is saved, so an untouched one keeps following the world setting.
                    const artChoice = dialogHtml.find("#default-art").val();
                    if (artChoice !== artSaved) {
                        updates["flags.necromancer-thrall-helper.dramatisArt"] = artChoice === "dramatis" ? "on" : "off";
                    }
                    const dramatisAlpha = parseFloat(dialogHtml.find("#dramatis-zone-alpha").val());
                    if (Number.isFinite(dramatisAlpha) && dramatisAlpha !== dramatisZoneAlpha(actor)) {
                        updates["flags.necromancer-thrall-helper.dramatisZoneAlpha"] = Math.min(1, Math.max(0.1, dramatisAlpha));
                    }
                    // Keep following the Dramatis default unless the zone style was actually changed.
                    const zoneMode = dialogHtml.find("#tendril-zone-mode").val();
                    const zoneModeChanged = zoneModeSaved || zoneMode !== zoneCfg.mode;
                    updates["flags.necromancer-thrall-helper.tendrilZone"] = {
                        ...(zoneModeChanged ? { mode: zoneMode } : {}),
                        customPath: dialogHtml.find("#tendril-zone-path").val().trim(),
                        alpha: Number.isFinite(zoneAlpha) ? Math.min(1, Math.max(0.05, zoneAlpha)) : 0.3,
                        scale: Number.isFinite(zoneScale) ? Math.min(5, Math.max(0.25, zoneScale)) : 1
                    };
                    updates["flags.necromancer-thrall-helper.usePaizoArt"] = dialogHtml.find("#use-paizo-art").is(":checked");
                    updates["flags.necromancer-thrall-helper.-=useBundledDefault"] = null;
                    await actor.update(updates);
                    notify("info", "Summon configurations updated successfully.");
                }
            }
        },
        default: "save"
    }, { classes: ["dialog", "necro-thrall", "necro-look", "necro-dark"], width: 380 }).render(true);
}
export const DECK_SIZE_DEFAULTS = { thrall: 56, actionScale: 100, actionCols: "2", spell: 96 };
const VALID_ACTION_COLS = new Set(["2", "3", "4", "5", "auto"]);

export function getDeckUiSizes() {
    let saved = {};
    try {
        saved = game.settings.get("necromancer-thrall-helper", "deckUiSizes") || {};
    } catch { /* not registered yet */ }
    const clamp = (val, min, max, fallback) => {
        const n = Number(val);
        return Number.isFinite(n) ? Math.min(max, Math.max(min, n)) : fallback;
    };
    const cols = String(saved.actionCols ?? DECK_SIZE_DEFAULTS.actionCols);
    return {
        thrall: clamp(saved.thrall, 48, 140, DECK_SIZE_DEFAULTS.thrall),
        actionScale: clamp(saved.actionScale, 70, 140, DECK_SIZE_DEFAULTS.actionScale),
        actionCols: VALID_ACTION_COLS.has(cols) ? cols : DECK_SIZE_DEFAULTS.actionCols,
        spell: clamp(saved.spell, 72, 200, DECK_SIZE_DEFAULTS.spell)
    };
}

export function applyDeckUiSizes(sizes = getDeckUiSizes(), el = null) {
    const deck = foundry.applications.instances.get("thrall-command-deck");
    const root = el || deck?.element;
    if (!root) return;
    const thrallScale = Math.max(0.85, Math.min(1.45, sizes.thrall / DECK_SIZE_DEFAULTS.thrall));
    const actionScale = Math.max(0.7, Math.min(1.4, sizes.actionScale / 100));
    const spellScale = Math.max(0.8, Math.min(1.35, sizes.spell / DECK_SIZE_DEFAULTS.spell));
    const actionGrid = sizes.actionCols === "auto"
        ? `repeat(auto-fill, minmax(min(100%, ${Math.round(150 * actionScale)}px), 1fr))`
        : `repeat(${sizes.actionCols}, minmax(0, 1fr))`;

    root.style.setProperty("--necro-tile-size", `${sizes.thrall}px`);
    root.style.setProperty("--necro-tile-scale", thrallScale.toFixed(2));
    root.style.setProperty("--necro-action-grid", actionGrid);
    root.style.setProperty("--necro-action-scale", actionScale.toFixed(2));
    root.style.setProperty("--necro-spell-size", `${sizes.spell}px`);
    root.style.setProperty("--necro-spell-scale", spellScale.toFixed(2));
    if (!el && deck?.rendered) deck._relayoutSoon?.();
}

/**
 * Open the "Necromancer Settings" dialog (zone borders, effect colors, Dismiss All filter, deck sizing, notifications).
 */
export function openNecroSettingsDialog(actor) {
    if (!actor) return;

    const saved = actor.getFlag("necromancer-thrall-helper", "effectColors") || {};
    const playerColor = ownerColor(actor);
    const zoneLinked = saved.zoneBorder?.linked !== false;
    const zoneColor = saved.zoneBorder?.color || playerColor;
    const rows = EFFECT_COLOR_KEYS.map(({ key, label, fallback }) => `
        <div class="necro-row">
            <label>${label}</label>
            <input type="color" class="necro-swatch fx-color" data-key="${key}" value="${saved[key] || fallback || playerColor}">
        </div>`).join("");
    const dismissFilter = getDismissAllFilter(actor);
    const dismissBoxes = DISMISS_ALL_CATEGORIES.map(({ key, label }) => `
        <label style="display: flex; align-items: center; gap: 6px; font-size: 0.88em; cursor: pointer;">
            <input type="checkbox" class="dismiss-filter-cb" data-key="${key}" ${dismissFilter[key] ? "checked" : ""} style="margin: 0; flex: 0 0 auto;">
            <span>${label}</span>
        </label>`).join("");
    const uiSizes = getDeckUiSizes();
    const colChoices = [
        ["2", "2 (Default)"],
        ["3", "3"],
        ["4", "4"],
        ["5", "5"],
        ["auto", "Auto-fit"]
    ].map(([v, l]) => `<option value="${v}" ${v === uiSizes.actionCols ? "selected" : ""}>${l}</option>`).join("");
    const level = game.settings.get("necromancer-thrall-helper", "notificationLevel");
    const levelOptions = Object.entries(game.settings.settings.get("necromancer-thrall-helper.notificationLevel").choices)
        .map(([v, l]) => `<option value="${v}" ${v === level ? "selected" : ""}>${l}</option>`).join("");

    let committed = false;

    new NecroDialog({
        title: "Necromancer Settings",
        content: `
            <form autocomplete="off" class="necro-settings-form">
                <h3>Zones</h3>
                <div class="necro-row">
                    <label>Zone borders</label>
                    <span class="necro-zone-controls">
                        <button type="button" id="fx-zone-link" class="necro-link-btn ${zoneLinked ? "linked" : ""}"><i class="fas fa-user"></i></button>
                        <input type="color" id="fx-zone-color" class="necro-swatch" value="${zoneLinked ? playerColor : zoneColor}" ${zoneLinked ? "disabled" : ""}>
                    </span>
                </div>
                <h3>Effect Colors</h3>
                <div class="necro-row">
                    <label title="Use the color of the player who owns this necromancer, even when the GM places the effect.">Effects use player color <span class="necro-chip" style="background: ${playerColor};"></span></label>
                    <input type="checkbox" id="fx-use-player" ${saved.usePlayer ? "checked" : ""}>
                </div>
                ${rows}
                <h3>Dismiss All Thralls Includes</h3>
                <div style="display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 4px 10px; margin-bottom: 8px;">
                    ${dismissBoxes}
                </div>
                <h3>Deck Sizing (This Device)</h3>
                <div class="necro-row">
                    <label title="Portrait tile size in the thrall roster. Applies to you only.">Thrall tiles</label>
                    <span class="necro-size-controls">
                        <input type="range" class="deck-size-slider" id="deck-size-thrall" min="48" max="140" step="4" value="${uiSizes.thrall}">
                        <span class="necro-size-val" id="deck-size-thrall-val">${uiSizes.thrall}px</span>
                    </span>
                </div>
                <div class="necro-row">
                    <label title="Height and font scale of Strike / Grave Spell action buttons. Applies to you only.">Action chip size</label>
                    <span class="necro-size-controls">
                        <input type="range" class="deck-size-slider" id="deck-size-action-scale" min="70" max="140" step="5" value="${uiSizes.actionScale}">
                        <span class="necro-size-val" id="deck-size-action-scale-val">${uiSizes.actionScale}%</span>
                    </span>
                </div>
                <div class="necro-row">
                    <label title="How many columns the action buttons use. Default matches the standard 2-column layout.">Action columns</label>
                    <select id="deck-size-action-cols">${colChoices}</select>
                </div>
                <div class="necro-row">
                    <label title="Width and scale of bottom Raise / Zones / Other spell buttons. Applies to you only.">Spell buttons</label>
                    <span class="necro-size-controls">
                        <input type="range" class="deck-size-slider" id="deck-size-spell" min="72" max="200" step="4" value="${uiSizes.spell}">
                        <span class="necro-size-val" id="deck-size-spell-val">${uiSizes.spell}px</span>
                    </span>
                </div>
                <h3>Notifications</h3>
                <div class="necro-row">
                    <label title="Applies to you only, on this device.">Pop-ups</label>
                    <select id="fx-notify-level">${levelOptions}</select>
                </div>
            </form>`,
        render: (dialogHtml) => {
            const app = dialogHtml.closest(".app, .window-app");
            app.removeClass("theme-light").addClass("theme-dark");
            app.find(".window-title").prepend('<i class="fas fa-cog" style="margin-right: 6px;"></i>');
            const linkBtn = dialogHtml.find("#fx-zone-link");
            const zoneInput = dialogHtml.find("#fx-zone-color");
            const syncZone = () => {
                const linked = linkBtn.hasClass("linked");
                zoneInput.prop("disabled", linked);
                if (linked) zoneInput.val(playerColor);
                linkBtn.attr("title", linked ? "Linked to player color (click to customize)" : "Custom (click to link to player color)");
            };
            linkBtn.on("click", (evt) => {
                evt.preventDefault();
                linkBtn.toggleClass("linked");
                if (!linkBtn.hasClass("linked")) zoneInput.val(zoneColor);
                syncZone();
            });
            syncZone();
            const syncEffects = () => dialogHtml.find(".fx-color").prop("disabled", dialogHtml.find("#fx-use-player").is(":checked"));
            dialogHtml.find("#fx-use-player").on("change", syncEffects);
            syncEffects();

            const readSizing = () => ({
                thrall: parseInt(dialogHtml.find("#deck-size-thrall").val(), 10) || DECK_SIZE_DEFAULTS.thrall,
                actionScale: parseInt(dialogHtml.find("#deck-size-action-scale").val(), 10) || DECK_SIZE_DEFAULTS.actionScale,
                actionCols: dialogHtml.find("#deck-size-action-cols").val() || DECK_SIZE_DEFAULTS.actionCols,
                spell: parseInt(dialogHtml.find("#deck-size-spell").val(), 10) || DECK_SIZE_DEFAULTS.spell
            });
            const previewSizing = () => {
                const live = readSizing();
                dialogHtml.find("#deck-size-thrall-val").text(`${live.thrall}px`);
                dialogHtml.find("#deck-size-action-scale-val").text(`${live.actionScale}%`);
                dialogHtml.find("#deck-size-spell-val").text(`${live.spell}px`);
                applyDeckUiSizes(live);
            };
            dialogHtml.find(".deck-size-slider").on("input", previewSizing);
            dialogHtml.find("#deck-size-action-cols").on("change", previewSizing);
        },
        buttons: {
            reset: {
                icon: '<i class="fas fa-rotate-left"></i>',
                label: "",
                callback: async () => {
                    committed = true;
                    await actor.unsetFlag("necromancer-thrall-helper", "effectColors");
                    await actor.unsetFlag("necromancer-thrall-helper", "dismissAllFilter");
                    await game.settings.set("necromancer-thrall-helper", "deckUiSizes", { ...DECK_SIZE_DEFAULTS });
                    applyDeckUiSizes(DECK_SIZE_DEFAULTS);
                    for (const item of actor.items) {
                        if (item.type === "spell" && item.flags?.["aoe-easy-resolve"]?.useCustomColor) {
                            await item.update({ "flags.aoe-easy-resolve.useCustomColor": false });
                        }
                    }
                    notify("info", "Settings reset to defaults.");
                }
            },
            save: {
                icon: '<i class="fas fa-save"></i>',
                label: "Save",
                callback: async (dialogHtml) => {
                    committed = true;
                    const linked = dialogHtml.find("#fx-zone-link").hasClass("linked");
                    const cfg = {
                        usePlayer: dialogHtml.find("#fx-use-player").is(":checked"),
                        zoneBorder: { linked, color: linked ? zoneColor : dialogHtml.find("#fx-zone-color").val() }
                    };
                    dialogHtml.find(".fx-color").each((_i, el) => { cfg[el.dataset.key] = el.value; });
                    const nextDismissFilter = {};
                    dialogHtml.find(".dismiss-filter-cb").each((_i, el) => {
                        nextDismissFilter[el.dataset.key] = el.checked;
                    });
                    const nextSizes = {
                        thrall: parseInt(dialogHtml.find("#deck-size-thrall").val(), 10) || DECK_SIZE_DEFAULTS.thrall,
                        actionScale: parseInt(dialogHtml.find("#deck-size-action-scale").val(), 10) || DECK_SIZE_DEFAULTS.actionScale,
                        actionCols: dialogHtml.find("#deck-size-action-cols").val() || DECK_SIZE_DEFAULTS.actionCols,
                        spell: parseInt(dialogHtml.find("#deck-size-spell").val(), 10) || DECK_SIZE_DEFAULTS.spell
                    };
                    await actor.setFlag("necromancer-thrall-helper", "effectColors", cfg);
                    await actor.setFlag("necromancer-thrall-helper", "dismissAllFilter", nextDismissFilter);
                    await game.settings.set("necromancer-thrall-helper", "deckUiSizes", nextSizes);
                    applyDeckUiSizes(nextSizes);
                    await syncAllParticleColors(actor);
                    await game.settings.set("necromancer-thrall-helper", "notificationLevel", dialogHtml.find("#fx-notify-level").val());
                    notify("info", "Settings saved.");
                }
            }
        },
        close: () => {
            if (!committed) applyDeckUiSizes();
        },
        default: "save"
    }, { classes: ["dialog", "necro-thrall", "necro-settings", "necro-dark"], width: 400 }).render(true);
}