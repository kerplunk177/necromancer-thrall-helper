import { getNecroEffect, findNecroEffects } from "./effect-catalog.js";
import { createNecroCard } from "./necro-card.js";

/*
 * What a necromancer gets when thralls are destroyed. One ability can destroy several at once (Reclaim
 * Power, Zombie Horde, Dismiss All), so the thralls of one moment are collected and handled together:
 * one Hit Point update, one effect and one card, however many fell.
 */
const COLLECT_MS = 300;
const pending = new Map(); // master actor uuid -> { master, thralls, timer }

const hasItem = (actor, slug, name) => actor.items.some(i => i.slug === slug || i.name === name);

/** Active GM: note a destroyed thrall. */
export function queueDestroyedThrall(master, tokenDoc) {
    let batch = pending.get(master.uuid);
    if (!batch) pending.set(master.uuid, batch = { master, thralls: [] });
    // Some abilities delete their thralls one by one: wait until no more are falling.
    clearTimeout(batch.timer);
    batch.timer = setTimeout(() => {
        pending.delete(master.uuid);
        resolveDestroyedThralls(batch.master, batch.thralls)
            .catch(err => console.error("Necromancer Thrall Helper | Thrall destruction effects failed:", err));
    }, COLLECT_MS);
    batch.thralls.push({ name: tokenDoc.name, x: tokenDoc.x, y: tokenDoc.y, w: tokenDoc.width || 1, h: tokenDoc.height || 1 });
}

export async function resolveDestroyedThralls(master, thralls) {
    if (hasItem(master, "blood", "Blood")) await sanguineReturn(master, thralls);
    if (hasItem(master, "flesh", "Flesh")) await goryRemainsCard(master, thralls);
    if (master.items.some(i => /reinforced\s*skeleton/i.test(i.name) || i.slug === "reinforced-skeleton")) {
        await refreshEffect(master, "reinforcedSkeleton");
    }
}

/** Put the effect on the actor for its full duration, replacing one that is still running. */
async function refreshEffect(master, key) {
    const old = findNecroEffects(master, key).map(i => i.id);
    if (old.length) await master.deleteEmbeddedDocuments("Item", old);
    await master.createEmbeddedDocuments("Item", [await getNecroEffect(key)]);
}

/** Blood Fascination: regain Hit Points for every thrall destroyed. */
async function sanguineReturn(master, thralls) {
    const { value, max } = master.system.attributes.hp;
    const healed = Math.min(max - value, Math.ceil((master.level || 1) / 4) * thralls.length);
    if (healed <= 0) return;

    await master.update({ "system.attributes.hp.value": value + healed });
    const token = master.getActiveTokens()[0];
    if (token && canvas.ready) {
        canvas.interface.createScrollingText(token.center, `+${healed} HP (Blood)`, {
            anchor: CONST.TEXT_ANCHOR_POINTS.TOP,
            fill: 0xef4444,
            direction: CONST.TEXT_ANCHOR_POINTS.UP
        });
    }
    const what = thralls.length === 1 ? "A thrall falls, and its" : `${thralls.length} thralls fall, and their`;
    await createNecroCard({
        speaker: ChatMessage.getSpeaker({ actor: master }),
        flavor: `<strong>Sanguine Return</strong>`,
        content: `<div style="background: rgba(0,0,0,0.3); padding: 6px; border-radius: 4px; border-left: 4px solid #ef4444;"><p style="margin: 0; font-size: 0.95em;">${what} infused blood rushes back to <b>${master.name}</b>, restoring <b>${healed} HP</b>.</p></div>`
    });
}

/** Flesh Fascination: offer difficult terrain where each thrall fell. */
async function goryRemainsCard(master, thralls) {
    const many = thralls.length > 1;
    const intro = many
        ? `<b>${thralls.length} thralls</b> collapse into heaps of grotesque meat.`
        : `<b>${thralls[0].name}</b> collapses into a heap of grotesque meat.`;
    const buttons = thralls.map(t => `<div style="text-align: center; margin-top: 4px;"><button type="button" class="flesh-terrain-btn" data-x="${t.x}" data-y="${t.y}" data-w="${t.w}" data-h="${t.h}" data-master="${master.id}" style="background: #1f2937; color: #d1d5db; border: 1px solid #4b5563; padding: 4px 8px; border-radius: 4px; cursor: pointer;"><i class="fas fa-spider"></i> Leave Gory Remains${many ? `: ${t.name}` : ""}</button></div>`).join("");
    await createNecroCard({
        speaker: ChatMessage.getSpeaker({ actor: master }),
        flavor: `<strong>Flesh Fascination</strong>`,
        content: `<div style="background: rgba(0,0,0,0.3); padding: 8px; border-radius: 4px; border-left: 4px solid #9ca3af;"><p style="margin: 0 0 6px 0;">${intro}</p><p style="margin: 0 0 8px 0; font-size: 0.9em; color: #ccc;">Do you want to leave behind difficult terrain (10 minutes)?</p>${buttons}</div>`
    });
}
