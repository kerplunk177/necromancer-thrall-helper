import { notify, notifyForce } from "../system/notify.js";
import { NecroDialog } from "../ui/necro-dialog.js";
import { createNecroCard } from "../system/necro-card.js";
import { tokenDocDistance } from "../system/rules-helpers.js";
import { classifyThrallToken } from "./spell-helpers.js";

/** Put a token somewhere without walking there: no walls, no path, no reactions. */
const placeAt = (tokenDoc, { x, y, elevation, level }) => tokenDoc.move(
    [{ x, y, elevation, ...(level ? { level } : {}), action: "displace" }],
    { autoRotate: false, showRuler: false, constrainOptions: { ignoreWalls: true, ignoreCost: true } }
);
const positionOf = ({ x, y, elevation, level }) => ({ x, y, elevation, level });

/** Swap two tokens. If either can't move, both go back and the result is false. */
export async function swapTokens(a, b) {
    const from = positionOf(a), to = positionOf(b);
    const moved = await Promise.allSettled([placeAt(a, to), placeAt(b, from)]);
    if (moved.every(r => r.status === "fulfilled" && r.value !== false)) return true;
    console.warn("Necromancer Thrall Helper | Sanguine Transference could not move both tokens:", moved);
    await Promise.allSettled([placeAt(a, from), placeAt(b, to)]);
    return false;
}

/** Sanguine Transference: reform in a thrall's space and leave the thrall where you stood. */
export async function executeSanguineTransference({ deck, actor, tokenDoc }) {
    const necroDoc = actor.getActiveTokens(false, true)[0];
    if (!necroDoc) return notify("warn", "Necromancer token not found on the canvas.");
    if (classifyThrallToken(tokenDoc) === "horde") return notify("warn", "A Zombie Horde isn't a single thrall you can reform in.");
    if (!necroDoc.isOwner || !tokenDoc.isOwner) return notifyForce("warn", "You need to own both your token and the thrall's. Ask the GM to give you ownership.");
    const distance = tokenDocDistance(necroDoc, tokenDoc);
    if (distance > 60) return notify("warn", `${tokenDoc.name} is ${distance} ft away. Sanguine Transference reaches 60 ft.`);

    new NecroDialog({
        title: "Sanguine Transference",
        content: `<p>Swap places with <b>${tokenDoc.name}</b>? Your body reforms in its space and the thrall is left in yours. This doesn't trigger reactions.</p>`,
        buttons: {
            swap: {
                icon: '<i class="fas fa-people-arrows"></i>',
                label: "Swap",
                callback: async () => {
                    const focus = actor.system?.resources?.focus?.value || 0;
                    if (focus <= 0) return notify("warn", "You have no Focus Points remaining!");
                    if (!await swapTokens(necroDoc, tokenDoc)) {
                        return notifyForce("error", "Sanguine Transference could not move the tokens. No Focus Point was spent.");
                    }
                    await actor.update({ "system.resources.focus.value": focus - 1 });
                    await createNecroCard({
                        speaker: ChatMessage.getSpeaker({ actor }),
                        flavor: `<strong>Sanguine Transference</strong>`,
                        content: `<div style="background: rgba(0,0,0,0.3); padding: 8px; border-radius: 4px; border-left: 4px solid #ef4444;"><p style="margin: 0;"><b>${actor.name}</b> dissolves into blood and reforms where <b>${tokenDoc.name}</b> stood, leaving the thrall behind.</p></div>`
                    });
                    deck?.render({ force: false });
                }
            },
            cancel: { icon: '<i class="fas fa-times"></i>', label: "Cancel" }
        },
        default: "swap"
    }).render(true);
}
