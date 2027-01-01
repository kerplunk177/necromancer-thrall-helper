import { notify } from "../system/notify.js";
import { NecroDialog } from "../ui/necro-dialog.js";
import { createNecroCard } from "../system/necro-card.js";
import { tokensWithin } from "../system/rules-helpers.js";
import { getActorThrallTokens, getSpellDC, postManualSaveCard } from "./spell-helpers.js";

const MODULE = "necromancer-thrall-helper";
const findFeat = (actor) => actor?.items.find(i => i.slug === "march-of-the-dead" || i.name === "March of the Dead");

/** Living creatures on the scene that aren't the party's, with at least `count` of the thralls adjacent. */
export function surroundedEnemies(actor, count = 3) {
    const thrallIds = new Set(getActorThrallTokens(actor).map(t => t.id));
    return (canvas.scene?.tokens ?? []).filter(t => {
        if (!t.actor || t.hidden || thrallIds.has(t.id) || t.actor.id === actor.id) return false;
        if ((t.actor.system?.attributes?.hp?.value ?? 0) <= 0) return false;
        if (t.actor.system?.details?.alliance === "party" || t.disposition === CONST.TOKEN_DISPOSITIONS.FRIENDLY) return false;
        return tokensWithin(t, 5, other => thrallIds.has(other.id)).length >= count;
    });
}

let preview = null;
export function clearMarchPreview() {
    if (preview && !preview.destroyed) preview.destroy();
    preview = null;
}

/** Outline the enemies that would have to save right now. */
export function showMarchPreview(actor) {
    clearMarchPreview();
    if (!canvas.ready || !actor) return;
    const pad = 3;
    preview = new PIXI.Graphics();
    preview.eventMode = "none";
    preview.beginFill(0xef4444, 0.18);
    preview.lineStyle(3, 0xef4444, 0.95);
    for (const doc of surroundedEnemies(actor)) {
        const token = doc.object;
        if (token?.isVisible) preview.drawRoundedRect(token.x - pad, token.y - pad, token.w + pad * 2, token.h + pad * 2, 8);
    }
    preview.endFill();
    preview.zIndex = 997;
    canvas.tokens.addChild(preview);
}

/** First half: note the daily use and post the card whose button calls for the saves after the Strides. */
export function startMarch(deck, actor) {
    const necroDoc = actor.getActiveTokens(false, true)[0];
    if (!necroDoc) return notify("warn", "Necromancer token not found on the canvas.");
    const thrallIds = new Set(getActorThrallTokens(actor).map(t => t.id));
    const inRange = tokensWithin(necroDoc, 60, t => thrallIds.has(t.id)).length;
    if (!inRange) return notify("warn", "No thralls within 60 feet to command.");

    new NecroDialog({
        title: "March of the Dead",
        content: `<p>Command <b>${inRange}</b> thrall(s) within 60 feet to Stride? You can do this once per day.</p>`,
        buttons: {
            march: {
                icon: '<i class="fas fa-shoe-prints"></i>',
                label: "March",
                callback: async () => {
                    if (actor.getFlag(MODULE, "marchOfTheDeadUsed")) return notify("warn", "March of the Dead was already used today.");
                    await actor.setFlag(MODULE, "marchOfTheDeadUsed", true);
                    await createNecroCard({
                        speaker: ChatMessage.getSpeaker({ actor }),
                        flavor: `<strong>March of the Dead</strong>`,
                        content: `<div style="background: rgba(0,0,0,0.3); padding: 8px; border-radius: 4px; border-left: 4px solid #a855f7;"><p style="margin: 0 0 8px 0;"><b>${actor.name}</b> compels the horde! Move up to <b>${inRange}</b> thrall(s), each with one Stride. Then call for the saves: every enemy next to three or more thralls is overwhelmed.</p><div style="text-align: center;"><button type="button" class="march-resolve-btn" data-necro-id="${actor.id}" style="background: #3b0764; color: #d8b4fe; border: 1px solid #7e22ce; padding: 5px 8px; border-radius: 4px; cursor: pointer;"><i class="fas fa-users"></i> All moved: call for saves</button></div></div>`
                    });
                    deck?.render({ force: false });
                }
            },
            cancel: { icon: '<i class="fas fa-times"></i>', label: "Cancel" }
        },
        default: "march"
    }).render(true);
}

/** Second half: Fortitude saves for the surrounded enemies. Returns false when there was nobody to save. */
export async function resolveMarch(actor) {
    const feat = findFeat(actor);
    if (!feat) { notify("warn", `${actor.name} doesn't have March of the Dead.`); return false; }
    const targets = surroundedEnemies(actor);
    if (!targets.length) { notify("info", "No enemy is next to three or more thralls."); return false; }
    await postManualSaveCard({
        actor,
        spell: feat,
        itemName: "March of the Dead",
        saveTypeLabel: "Fortitude",
        saveTypeSlug: "fortitude",
        saveDC: getSpellDC(actor),
        targetTokens: targets,
        flavor: `<strong>March of the Dead</strong>`
    });
    return true;
}

export function bindMarchButton(deck, html) {
    clearMarchPreview(); // a redrawn deck never gets the old button's mouseleave
    const button = html.querySelector(".march-btn");
    button?.addEventListener("mouseenter", () => showMarchPreview(game.actors.get(deck.necroId)));
    button?.addEventListener("mouseleave", clearMarchPreview);
    button?.addEventListener("click", (e) => {
        e.preventDefault();
        clearMarchPreview();
        const actor = game.actors.get(deck.necroId) || game.user.character;
        if (actor) startMarch(deck, actor);
    });
}
