import { notify } from "../system/notify.js";
import { getTokenDistance, applyCustomVisuals } from "./spell-helpers.js";
import { dramatisActive } from "../system/dramatis-art.js";
import { applyBundledTint } from "../system/thrall-manager.js";
import { executeDelete } from "../system/socket.js";    
import { getNecroEffect } from "../system/effect-catalog.js";
import { NecroDialog } from "../ui/necro-dialog.js";
import { createNecroCard } from "../system/necro-card.js";

/**
 * The fused thrall's token update: Large, and the Amalgamate look from Default Thrall Look (custom
 * art, else Outrider: Dramatis art) when there is one. Otherwise its own art, scaled up a little.
 */
async function amalgamLook(actor, tokenDoc) {
    const MODULE = "necromancer-thrall-helper";
    const update = { name: `Amalgamation (${tokenDoc.name})`, width: 2, height: 2, "texture.scaleX": 1.25, "texture.scaleY": 1.25 };
    const hasCustom = !!(actor.getFlag(MODULE, "amalgamImg") || actor.getFlag(MODULE, "amalgamRingSubject"));
    const src = tokenDoc._source;
    if (!hasCustom && !dramatisActive(actor)) {
        // The bundled token gets the Amalgamation tint.
        const look = applyBundledTint({ texture: { src: src.texture?.src } }, "amalgam");
        if (look.texture.tint) {
            update["texture.tint"] = look.texture.tint;
            update.alpha = look.alpha ?? 1;
        }
        return update;
    }
    const payload = {
        name: update.name,
        actorId: src.actorId,
        texture: { src: src.texture?.src, scaleX: 1.25, scaleY: 1.25 },
        ring: foundry.utils.deepClone(src.ring),
        flags: {}
    };
    await applyCustomVisuals(payload, actor, "amalgam");
    update.name = payload.name;
    update["texture.src"] = payload.texture.src;
    update["texture.scaleX"] = payload.texture.scaleX ?? 1.25;
    update["texture.scaleY"] = payload.texture.scaleY ?? 1.25;
    update.ring = payload.ring;
    if (payload.texture.tint) update["texture.tint"] = payload.texture.tint;
    const portrait = payload.flags?.[MODULE]?.portrait;
    if (portrait) {
        update[`flags.${MODULE}.portrait`] = portrait;
        update["delta.img"] = portrait;
    }
    return update;
}

export async function executeAmalgamate({ deck, actor, tokenDoc }) {
    const necroTokens = actor.getActiveTokens();
    if (necroTokens.length === 0) return notify("warn", "No Necromancer token found on the canvas.");
    const necroToken = necroTokens[0];

    if (getTokenDistance(tokenDoc, necroToken) > 30) {
        return notify("warn", `${tokenDoc.name} is too far from you (must be within 30 feet).`);
    }

    const eligibleThralls = canvas.tokens.placeables.filter(t => {
        if (t.id === tokenDoc.id || !t.actor) return false;
        const masterId = t.document.getFlag("necromancer-thrall-helper", "masterId") || t.actor.getFlag("necromancer-thrall-helper", "masterId");
        if (masterId !== actor.id) return false;
        if (getTokenDistance(tokenDoc, t) > 5) return false;
        return getTokenDistance(necroToken, t) <= 30;
    });

    if (eligibleThralls.length === 0) {
        return notify("warn", `There are no other adjacent thralls within 30 feet of you to fuse with ${tokenDoc.name}.`);
    }

    const optionsHtml = eligibleThralls.map(t => `<option value="${t.id}">${t.name}</option>`).join("");
    const dialogContent = `
        <form>
            <p>Select an adjacent thrall to sacrifice and fuse into <b>${tokenDoc.name}</b>:</p>
            <div class="form-group" style="margin-bottom: 8px;">
                <label style="font-weight: bold;">Secondary Thrall:</label>
                <div class="form-fields" style="margin-top: 4px;">
                    <select id="amalgamate-target-select" style="width: 100%; padding: 4px;">${optionsHtml}</select>
                </div>
            </div>
        </form>
    `;

    new NecroDialog({
        title: "Amalgamate Thralls",
        content: dialogContent,
        buttons: {
            fuse: {
                icon: '<i class="fas fa-biohazard"></i>',
                label: "Amalgamate",
                callback: async ($html) => {
                    const secondaryId = $html.find("#amalgamate-target-select").val();
                    const secondaryToken = canvas.tokens.get(secondaryId);
                    if (!secondaryToken) return;

                    const secondaryName = secondaryToken.name;
                    const masterLevel = actor.level || 1;

                    await tokenDoc.update(await amalgamLook(actor, tokenDoc));

                    const effectData = await getNecroEffect("amalgamation", {}, { masterLevel });

                    if (tokenDoc.actor) {
                        await tokenDoc.actor.createEmbeddedDocuments("Item", [effectData]);
                    }

                    await executeDelete(secondaryToken.id);
                    deck.render({ force: false });

                    await createNecroCard({
                        speaker: ChatMessage.getSpeaker({ actor }),
                        flavor: `<strong>Amalgamate!</strong>`,
                        content: `
                            <div style="background: rgba(0,0,0,0.3); padding: 8px; border-radius: 4px; border-left: 4px solid #a855f7;">
                                <p style="margin: 0 0 5px 0;"><b>${actor.name}</b> tears apart <b>${secondaryName}</b> and grafts its remains onto <b>${tokenDoc.name}</b>!</p>
                                <p style="margin: 0; font-size: 0.95em;">The thrall swells into a <b>Large Amalgamation</b> (Speed 25 ft, Reach 10 ft) with <b>+${masterLevel} status bonus to Strike damage</b>.</p>
                            </div>
                        `
                    });
                }
            },
            cancel: { icon: '<i class="fas fa-times"></i>', label: "Cancel" }
        },
        default: "fuse"
    }).render(true);
}