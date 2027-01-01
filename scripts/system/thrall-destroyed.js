import { getNecroEffect, findNecroEffects } from "./effect-catalog.js";
import { createNecroCard } from "./necro-card.js";
import { tokensWithin } from "./rules-helpers.js";

/*
 * What a necromancer gets when thralls are destroyed. One ability can destroy several at once (Reclaim
 * Power, Zombie Horde, Dismiss All), so the thralls of one moment are collected and handled together:
 * one Hit Point update, one effect and one card, however many fell.
 */
const COLLECT_MS = 300;
const pending = new Map(); // master actor uuid -> { master, thralls, timer }

const MODULE = "necromancer-thrall-helper";

/** World settings: does sending a thrall away count as destroying it for this ability? */
const DISMISS_SETTINGS = [
    {
        key: "dismissHealsBlood",
        name: "Dismissing Thralls: Blood Healing",
        hint: "Dismissing a thrall heals a necromancer with the Blood fascination, as destroying it does. Turn off if dismissing leftover thralls becomes free healing at your table, for example after a fight."
    },
    {
        key: "dismissLeavesFlesh",
        name: "Dismissing Thralls: Flesh Terrain",
        hint: "Dismissing a thrall offers a necromancer with the Flesh fascination difficult terrain in its space. Turn off if you want that terrain to cost a real sacrifice, or to keep the card out of chat when thralls are cleaned up."
    },
    {
        key: "dismissBecomeAsSpirit",
        name: "Dismissing Thralls: Become as Spirit",
        hint: "Dismissing a thrall grants the feat's resistance to all damage for 1 round. Turn off if a necromancer shouldn't get that resistance every round without spending an action or a spell on the thrall."
    },
    {
        key: "dismissSanguineMastery",
        name: "Dismissing Thralls: Sanguine Mastery",
        hint: "Dismissing a thrall lets the necromancer make an adjacent creature bleed. Turn off if thralls shouldn't be dismissed just to add bleed damage for free."
    },
    {
        key: "dismissReinforcedSkeleton",
        name: "Dismissing Thralls: Reinforced Skeleton",
        hint: "Dismissing a thrall raises the feat's Speed bonus to +10 feet for 1 round. Turn off if a necromancer shouldn't get the extra Speed every round just by dismissing a thrall."
    },
    {
        key: "dismissThickSkin",
        name: "Dismissing Thralls: Thick Skin",
        hint: "Dismissing a thrall sets off the feat's burst, which can sicken enemies next to the necromancer. Turn off if that should take a real sacrifice, or if cleaning up thralls keeps calling for saves."
    }
];

export function registerDismissSettings() {
    for (const { key, name, hint } of DISMISS_SETTINGS) {
        game.settings.register(MODULE, key, { name, hint, scope: "world", config: true, type: Boolean, default: true });
    }
}

/** Does this destroyed or dismissed thrall count for the ability behind a setting? */
export const thrallCounts = (key, dismissed) => !dismissed || game.settings.get(MODULE, key);
const counting = (thralls, key) => thralls.filter(t => thrallCounts(key, t.dismissed));

const hasItem = (actor, slug, name) => actor.items.some(i => i.slug === slug || i.name === name);

/** "Whenever you destroy a thrall" abilities skip thralls an enemy brought to 0 HP. */
export const destroyedByNecromancer = (tokenDoc) => (tokenDoc.actor?.system?.attributes?.hp?.value ?? 0) > 0;

/** Active GM: note a destroyed thrall. `dismissed`: its owner sent it away (see DISMISS_SETTINGS). */
export function queueDestroyedThrall(master, tokenDoc, { dismissed = false } = {}) {
    let batch = pending.get(master.uuid);
    if (!batch) pending.set(master.uuid, batch = { master, thralls: [] });
    // Some abilities delete their thralls one by one: wait until no more are falling.
    clearTimeout(batch.timer);
    batch.timer = setTimeout(() => {
        pending.delete(master.uuid);
        resolveDestroyedThralls(batch.master, batch.thralls)
            .catch(err => console.error("Necromancer Thrall Helper | Thrall destruction effects failed:", err));
    }, COLLECT_MS);
    const byNecromancer = destroyedByNecromancer(tokenDoc);
    const neighbours = byNecromancer && hasItem(master, "sanguine-mastery", "Sanguine Mastery") ? bleedTargets(tokenDoc) : [];
    batch.thralls.push({ dismissed, byNecromancer, neighbours, name: tokenDoc.name, x: tokenDoc.x, y: tokenDoc.y, level: tokenDoc.level ?? "", w: tokenDoc.width || 1, h: tokenDoc.height || 1 });
}

export async function resolveDestroyedThralls(master, thralls) {
    const blood = counting(thralls, "dismissHealsBlood"), flesh = counting(thralls, "dismissLeavesFlesh");
    if (blood.length && hasItem(master, "blood", "Blood")) await sanguineReturn(master, blood);
    if (flesh.length && hasItem(master, "flesh", "Flesh")) await goryRemainsCard(master, flesh);
    const destroyed = thralls.filter(t => t.byNecromancer);
    if (counting(destroyed, "dismissReinforcedSkeleton").length && master.items.some(i => /reinforced\s*skeleton/i.test(i.name) || i.slug === "reinforced-skeleton")) {
        await refreshEffect(master, "reinforcedSkeleton");
    }
    if (counting(destroyed, "dismissBecomeAsSpirit").length && hasItem(master, "become-as-spirit", "Become as Spirit")) {
        await refreshEffect(master, "becomeAsSpirit");
    }
    await sanguineMasteryCard(master, counting(destroyed, "dismissSanguineMastery"));
}

/** Put the effect on the actor for its full duration, replacing one that is still running. */
async function refreshEffect(master, key) {
    const old = findNecroEffects(master, key).map(i => i.id);
    if (old.length) await master.deleteEmbeddedDocuments("Item", old);
    await master.createEmbeddedDocuments("Item", [await getNecroEffect(key, {}, { level: master.level })]);
}

/** Living enemies next to a thrall, noted while its position still counts. */
function bleedTargets(tokenDoc) {
    return tokensWithin(tokenDoc, 5, t => (t.actor.system?.attributes?.hp?.value ?? 0) > 0
        && t.actor.system?.details?.alliance !== "party"
        && t.disposition !== CONST.TOKEN_DISPOSITIONS.FRIENDLY).map(t => ({ uuid: t.uuid, name: t.name }));
}

/** Sanguine Mastery: pick a creature next to the destroyed thrall to bleed. */
async function sanguineMasteryCard(master, thralls) {
    const targets = new Map(thralls.flatMap(t => t.neighbours).map(t => [t.uuid, t]));
    if (!targets.size) return;
    const buttons = [...targets.values()].map(t => `<button type="button" class="sanguine-bleed-btn" data-necro-id="${master.id}" data-target-uuid="${t.uuid}" style="background: #3a0000; color: #f87171; border: 1px solid #b91c1c; padding: 4px 8px; border-radius: 4px; cursor: pointer; flex: 1; min-width: 110px;"><i class="fas fa-tint"></i> ${t.name}</button>`).join("");
    await createNecroCard({
        speaker: ChatMessage.getSpeaker({ actor: master }),
        flavor: `<strong>Sanguine Mastery</strong>`,
        content: `<div style="background: rgba(0,0,0,0.3); padding: 8px; border-radius: 4px; border-left: 4px solid #b91c1c;"><p style="margin: 0 0 6px 0;">Blood sprays from the destroyed thrall${thralls.length > 1 ? "s" : ""}. Choose ${thralls.length > 1 ? "one adjacent creature per thrall" : "an adjacent creature"}: it takes 1 persistent bleed damage, or 1 more if it is already bleeding (once per round each).</p><div style="display: flex; gap: 6px; flex-wrap: wrap;">${buttons}</div></div>`
    });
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
    const buttons = thralls.map(t => `<div style="text-align: center; margin-top: 4px;"><button type="button" class="flesh-terrain-btn" data-x="${t.x}" data-y="${t.y}" data-w="${t.w}" data-h="${t.h}" data-level="${t.level}" data-master="${master.id}" style="background: #1f2937; color: #d1d5db; border: 1px solid #4b5563; padding: 4px 8px; border-radius: 4px; cursor: pointer;"><i class="fas fa-spider"></i> Leave Gory Remains${many ? `: ${t.name}` : ""}</button></div>`).join("")
        + (many ? `<div style="text-align: center; margin-top: 4px;"><button type="button" class="flesh-terrain-all-btn" style="background: #374151; color: #f3f4f6; border: 1px solid #6b7280; padding: 4px 8px; border-radius: 4px; cursor: pointer;"><i class="fas fa-spider"></i> Leave them all</button></div>` : "");
    await createNecroCard({
        speaker: ChatMessage.getSpeaker({ actor: master }),
        flavor: `<strong>Flesh Fascination</strong>`,
        content: `<div style="background: rgba(0,0,0,0.3); padding: 8px; border-radius: 4px; border-left: 4px solid #9ca3af;"><p style="margin: 0 0 6px 0;">${intro}</p><p style="margin: 0 0 8px 0; font-size: 0.9em; color: #ccc;">Do you want to leave behind difficult terrain (10 minutes)?</p>${buttons}</div>`
    });
}
