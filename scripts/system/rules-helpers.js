import { getTokenDistance, areTokensOnSameLevel } from "../spells/spell-helpers.js";

/** The TokenDocument behind a canvas token; a document is returned as it is. */
export const toTokenDoc = (token) => token?.document ?? token ?? null;

/** Highest value of a valued condition on an actor (0 when it doesn't have it). */
export function conditionValue(actor, slug) {
    const values = (actor?.itemTypes?.condition ?? []).filter(c => c.slug === slug).map(c => c.value ?? 0);
    return Math.max(0, ...values);
}

/**
 * Make sure a valued condition is at least `value`. Most effects set a condition ("becomes drained 2"),
 * they don't add to one the target already has; PF2e's increaseCondition() adds.
 * Returns how much the value went up (0 when it was already that high).
 */
export async function applyConditionAtLeast(actor, slug, value) {
    if (typeof actor?.increaseCondition !== "function" || !(value > 0)) return 0;
    const before = conditionValue(actor, slug);
    if (before >= value) return 0;
    // increaseCondition() raises the unlocked condition, or creates one when every copy is locked.
    const own = actor.itemTypes?.condition?.find(c => c.slug === slug && !c.isLocked);
    await actor.increaseCondition(slug, { value: value - (own?.value ?? 0) });
    return value - before;
}

/**
 * Give an actor persistent damage. increaseCondition("persistent-damage") only opens PF2e's editor
 * window, so the condition is created directly. PF2e keeps only the strongest one of each type active.
 */
export async function applyPersistentDamage(actor, formula, damageType, dc = 15) {
    return actor.createEmbeddedDocuments("Item", [{
        type: "condition",
        name: "Persistent Damage",
        img: "systems/pf2e/icons/conditions/persistent-damage.webp",
        system: { slug: "persistent-damage", persistent: { formula: String(formula), damageType, dc } }
    }]);
}

/** A damage formula raised by a flat amount: "10" to "11", "2d6" to "2d6 + 1", "2d6 + 1" to "2d6 + 2". */
export function raiseFormula(formula, amount = 1) {
    const text = String(formula).trim();
    if (/^\d+$/.test(text)) return String(Number(text) + amount);
    const flat = text.match(/^(.*\S)\s*\+\s*(\d+)$/);
    return flat ? `${flat[1]} + ${Number(flat[2]) + amount}` : `${text} + ${amount}`;
}

/** Sanguine Mastery: 1 persistent bleed, or 1 more when the creature is already bleeding. */
export async function applyOrRaiseBleed(actor) {
    const bleeds = (actor.itemTypes?.condition ?? []).filter(c => c.system.persistent?.damageType === "bleed");
    const strongest = bleeds.sort((a, b) => (b.system.persistent.expectedValue ?? 0) - (a.system.persistent.expectedValue ?? 0))[0];
    if (!strongest) return applyPersistentDamage(actor, 1, "bleed");
    return strongest.update({ "system.persistent.formula": raiseFormula(strongest.system.persistent.formula) });
}

/** Distance in feet between two tokens, also when one is on a level this client isn't viewing. */
export function tokenDocDistance(tokenA, tokenB) {
    const a = toTokenDoc(tokenA), b = toTokenDoc(tokenB);
    if (!a || !b) return 999;
    const drawn = (doc) => doc.object && !doc.object.destroyed; // a deleted token's object may be gone already
    if (drawn(a) && drawn(b)) return getTokenDistance(a.object, b.object);
    const scene = a.parent ?? canvas.scene;
    const size = scene?.grid?.size || 100, feet = scene?.grid?.distance || 5;
    const gap = (p, pLen, q, qLen) => Math.ceil(Math.max(q - (p + pLen * size), p - (q + qLen * size), 0) / size);
    const overlap = a.x < b.x + b.width * size && b.x < a.x + a.width * size
        && a.y < b.y + b.height * size && b.y < a.y + a.height * size;
    if (overlap) return 0;
    const dx = gap(a.x, a.width, b.x, b.width) + 1;
    const dy = gap(a.y, a.height, b.y, b.height) + 1;
    return (Math.max(dx, dy) + Math.floor(Math.min(dx, dy) / 2)) * feet;
}

/** Tokens of the scene within `feet` of a token and on its level. */
export function tokensWithin(token, feet, predicate = () => true) {
    const doc = toTokenDoc(token);
    return (doc?.parent?.tokens ?? []).filter(t =>
        t.id !== doc.id && t.actor && areTokensOnSameLevel(doc, t) && predicate(t) && tokenDocDistance(doc, t) <= feet);
}

/** True at most once per `ms` for the same key: stops one event from posting its card twice. */
const recent = new Map();
export function firstWithin(key, ms) {
    const now = Date.now();
    for (const [k, at] of recent) if (now - at > 60000) recent.delete(k);
    if (now - (recent.get(key) ?? -Infinity) < ms) return false;
    recent.set(key, now);
    return true;
}

/**
 * The one user who should see a prompt about this actor: a connected player who owns it (the one it is
 * assigned to first), else the active GM. Region scripts run on every client.
 */
export function promptUser(actor) {
    const players = game.users.filter(u => u.active && !u.isGM && actor.testUserPermission(u, "OWNER"));
    return players.find(u => u.character?.id === actor.id) ?? players[0] ?? game.users.activeGM ?? null;
}
