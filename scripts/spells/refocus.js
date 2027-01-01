import { executeDelete } from "../system/socket.js";
import { notify } from "../system/notify.js";
import { NecroDialog } from "../ui/necro-dialog.js";
import { createNecroCard } from "../system/necro-card.js";
import { getActorThrallTokens } from "./spell-helpers.js";

/** Focus Points a Refocus gives back: 1, 2 when a thrall is destroyed for it, all of them with Grave Focus. */
export function refocusGain(actor, withThrall) {
    const { value = 0, max = 0 } = actor.system?.resources?.focus ?? {};
    const missing = Math.max(0, max - value);
    const graveFocus = actor.items.some(i => i.slug === "grave-focus" || i.name === "Grave Focus");
    return Math.min(missing, graveFocus ? missing : withThrall ? 2 : 1);
}

export function openRefocusDialog(deck, actor) {
    if (!refocusGain(actor, true)) return notify("info", "Your focus pool is already full.");
    const esc = foundry.utils.escapeHTML ?? (t => t);
    const thralls = getActorThrallTokens(actor);
    // Destroying a thrall is only worth offering when it gives back more.
    const offerThrall = thralls.length > 0 && refocusGain(actor, true) > refocusGain(actor, false);
    const options = offerThrall
        ? `<div class="form-group"><label>Destroy a thrall:</label><div class="form-fields"><select id="refocus-thrall"><option value="">No (regain ${refocusGain(actor, false)})</option>${thralls.map(t => `<option value="${t.id}">${esc(t.name)} (regain ${refocusGain(actor, true)})</option>`).join("")}</select></div></div>`
        : "";

    new NecroDialog({
        title: "Refocus",
        content: `<p>Spend 10 minutes speaking to the dead${offerThrall ? "" : ` and regain <b>${refocusGain(actor, false)}</b> Focus Point(s)`}?</p><form>${options}</form>`,
        buttons: {
            refocus: {
                icon: '<i class="fas fa-book-skull"></i>',
                label: "Refocus",
                callback: async (dialogHtml) => {
                    const thrall = canvas.scene?.tokens.get(dialogHtml.find("#refocus-thrall").val() || "");
                    const gain = refocusGain(actor, !!thrall);
                    if (!gain) return;
                    if (thrall) await executeDelete(thrall.id);
                    await actor.update({ "system.resources.focus.value": (actor.system.resources.focus.value || 0) + gain });
                    await createNecroCard({
                        speaker: ChatMessage.getSpeaker({ actor }),
                        flavor: `<strong>Refocus</strong>`,
                        content: `<p><b>${actor.name}</b> spends 10 minutes among the dead${thrall ? `, destroying <b>${esc(thrall.name)}</b>` : ""} and regains <b>${gain}</b> Focus Point(s).</p>`
                    });
                    deck?.render({ force: false });
                }
            },
            cancel: { icon: '<i class="fas fa-times"></i>', label: "Cancel" }
        },
        default: "refocus"
    }).render(true);
}

export function bindRefocusButton(deck, html) {
    html.querySelector(".refocus-btn")?.addEventListener("click", (e) => {
        e.preventDefault();
        const actor = game.actors.get(deck.necroId) || game.user.character;
        if (actor) openRefocusDialog(deck, actor);
    });
}
