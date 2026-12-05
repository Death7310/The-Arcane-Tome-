// What an item does, as buttons: a wand's charges and the spell it casts, a javelin that turns
// into a lightning bolt (a save), a potion's healing, a sword set ablaze (its fire joins every
// hit while it's on), a blade that hits Dragons harder (a button on your hits). Read from an
// item's text where its wording is the usual one, and set by hand otherwise. Charges come back as
// the item says: at dawn (with a Long Rest, or by hand), on a Long Rest, or a Short Rest.

import { ABILITIES, ABILITY_NAMES, type Ability } from './data';
import { blankItemPower, uid, type CastingTime, type Character, type Item, type ItemCharges, type ItemPower, type Recharge, type Weapon } from './model';

const TYPES = 'Acid|Bludgeoning|Cold|Fire|Force|Lightning|Necrotic|Piercing|Poison|Psychic|Radiant|Slashing|Thunder';
const ABILITY_WORD: Record<string, Ability> = Object.fromEntries(ABILITIES.map((a) => [ABILITY_NAMES[a].toLowerCase(), a])) as Record<string, Ability>;
const DICE = '\\d+d\\d+(?:\\s*[+-]\\s*\\d+)?';

const plain = (t: string) =>
  t
    .replace(/[’‘]/g, "'")
    .replace(/[“”]/g, '"')
    .replace(/[‒–—−]/g, '-')
    .replace(/\s+/g, ' ')
    .trim();

/** "1d6 + 1", tidied. */
const tidy = (d: string) => d.replace(/\s*([+-])\s*/g, ' $1 ').trim();

/** The time a use takes, from its wording. */
function timeOf(t: string): CastingTime {
  if (/\bbonus action\b/i.test(t)) return 'bonus';
  if (/\breaction\b/i.test(t)) return 'reaction';
  if (/\b(?:magic )?action\b/i.test(t)) return 'action';
  return 'other';
}

/** When something comes back, from its wording. */
function whenOf(t: string): Recharge {
  if (/\bdawn\b/i.test(t)) return 'dawn';
  if (/short or long rest|short rest/i.test(t)) return 'short';
  if (/long rest/i.test(t)) return 'long';
  return 'none';
}

/** The item's charges: how many (its own count, or the text's), and what comes back when. */
export function chargesFromText(text: string, count?: number): ItemCharges | null {
  const t = plain(text);
  const has = /\bhas (\d+) charges\b/i.exec(t);
  const beads = new RegExp(`\\b(\\d+)d(\\d+)\\s*\\+\\s*(\\d+) (?:beads|charges)\\b`, 'i').exec(t);
  const max = count || (has ? Number(has[1]) : beads ? Number(beads[1]) * Number(beads[2]) + Number(beads[3]) : 0);
  if (!max) return null;
  const back = new RegExp(`\\bregains? (all(?: of its)?(?: expended)? charges|(${DICE}|\\d+) (?:expended )?charges?)([^.]*)`, 'i').exec(t);
  if (!back) return { max, used: 0, regain: '', when: 'none' };
  return { max, used: 0, regain: back[2] ? tidy(back[2]) : 'all', when: whenOf(back[3] + (whenOf(back[3]) === 'none' ? ` ${t}` : '')) };
}

/** The paragraphs of an item's text, each with its heading ("Lightning Bolt") when it has one. */
function sections(text: string): { name: string; body: string }[] {
  return text
    .replace(/\r/g, '')
    .split(/\n\s*\n|\n(?=\s*\*\*\*)/)
    .map((p) => p.trim())
    .filter(Boolean)
    .map((p) => {
      const m = /^\*{2,3}([^*]+?)\.?\*{2,3}\.?\s*([\s\S]*)$/.exec(p);
      return m ? { name: m[1].trim().replace(/\.$/, ''), body: plain(m[2]) } : { name: '', body: plain(p.replace(/\*+/g, '')) };
    });
}

export interface ReadPowers {
  charges: ItemCharges | null;
  powers: ItemPower[];
  /**
   * Extra weapon damage the text makes conditional (while ablaze, against Dragons, for a
   * charge), which is a power here, not part of every hit.
   */
  conditional: { dice: string; type: string }[];
}

/**
 * Reads what an item does from its text. Its name names powers without a heading of their
 * own; spellLevel gives a spell's own level (for a spell cast from it at its lowest).
 */
export function readItemPowers(text: string, opts: { name: string; category?: string; charges?: number; spellLevel?: (name: string) => number | undefined } = { name: 'Item' }): ReadPowers {
  const charges = chargesFromText(text, opts.charges);
  const powers: ItemPower[] = [];
  const conditional: { dice: string; type: string }[] = [];
  const all = plain(text);
  const levelOf = (spell: string) => opts.spellLevel?.(spell) ?? 1;
  const seen = new Set<string>();
  const addSpell = (p: Partial<ItemPower> & { spell: string }) => {
    const key = p.spell.toLowerCase();
    if (seen.has(key)) return;
    seen.add(key);
    powers.push(blankItemPower({ name: p.spell, kind: 'spell', castingTime: 'action', level: levelOf(p.spell), ...p }));
  };
  const potion = /potion/i.test(opts.category ?? '') || /\bdrink (?:this|the) potion\b/i.test(all);

  for (const { name, body } of sections(text)) {
    const title = name || opts.name;
    const cost = Number(/\bexpend (\d+) (?:of its )?charges?\b/i.exec(body)?.[1] ?? 0);
    const once = /can'?t be used again until (?:the )?next dawn|once per (?:day|dawn)/i.test(body) ? { max: 1, used: 0, when: 'dawn' as Recharge } : /until you finish a long rest/i.test(body) ? { max: 1, used: 0, when: 'long' as Recharge } : null;

    // Casting a spell from it, for charges: "expend 1 or more of its charges to cast Magic Missile
    // from it", "For 1 charge, you cast the level 1 version … increase the spell's level by 1 for each additional charge".
    for (const m of body.matchAll(/expend (?:1 or more|no more than (\d+)|(\d+)) (?:of its )?charges? to cast (?:the )?([A-Z][\w']*(?: [A-Z][\w']*)*)(?: \(save DC (\d+)\))? (?:spell )?from it/g)) {
      const perCharge = /for each additional charge/i.test(body);
      const lowest = Number(/level (\d) version/i.exec(body)?.[1] ?? NaN);
      addSpell({ spell: m[3], cost: Number(m[2] ?? 1) || 1, perCharge, maxCost: Number(m[1] ?? 0) || 0, dc: m[4] ?? '', ...(Number.isFinite(lowest) ? { level: lowest } : {}), text: body });
    }
    // "detonates as a level 3 Fireball (save DC 15)".
    for (const m of body.matchAll(/as a level (\d) ([A-Z][\w']*(?: [A-Z][\w']*)*)(?: spell)?(?: \(save DC (\d+)\))?/g))
      addSpell({ spell: m[2], level: Number(m[1]), cost: charges ? 1 : 0, dc: m[3] ?? '', consumes: false, text: body });
    // A table of spells and costs: "| Cure Wounds | 1 charge per spell level (maximum 4 …) |", "| Lesser Restoration | 2 |".
    for (const m of text.matchAll(/^\|\s*([A-Z][^|]*?)\s*\|\s*([^|]*?)\s*\|\s*$/gm)) {
      const spellName = m[1].trim();
      if (/^spell$/i.test(spellName) || /^-+$/.test(m[2])) continue;
      const per = /per spell level/i.test(m[2]);
      const n = Number(/(\d+)/.exec(m[2])?.[1] ?? NaN);
      if (!Number.isFinite(n)) continue;
      const max = Number(/maximum (\d+)/i.exec(m[2])?.[1] ?? 0);
      addSpell({ spell: spellName, cost: n, perCharge: per, maxCost: max, ...(per ? { level: 1 } : {}), text: '' });
    }
    // In prose: "Cure Wounds (1 charge per spell level, up to 4th), Lesser Restoration (2 charges)".
    for (const m of body.matchAll(/([A-Z][\w']*(?: [A-Z][\w']*){0,3}) \((\d+) charges?( per spell level)?[^)]*\)/g))
      addSpell({ spell: m[1], cost: Number(m[2]), perCharge: !!m[3], ...(m[3] ? { level: 1 } : {}), text: '' });

    // A saving throw it forces: "makes a DC 13 Dexterity saving throw, taking 4d6 Lightning damage on a failed save or half …".
    const save = new RegExp(`DC (\\d+) (Strength|Dexterity|Constitution|Intelligence|Wisdom|Charisma) saving throw[^.]*?(?:taking|takes?) (${DICE}) (${TYPES}) damage[^.]*?(half)?`, 'i').exec(body);
    if (save && !/as a level \d/i.test(body)) {
      powers.push(
        blankItemPower({ name: title, kind: 'roll', castingTime: timeOf(body), cost, uses: once, save: ABILITY_WORD[save[2].toLowerCase()], dc: save[1], half: !!save[5] || /half as much/i.test(body), dice: tidy(save[3]), damageType: save[4].toLowerCase(), text: body }),
      );
      continue;
    }
    // An attack roll it makes: "make a ranged spell attack (+7 to hit) … 3d6 Fire damage".
    const attack = new RegExp(`(melee|ranged)(?: spell| weapon)? attack[^.]*?(?:\\+(\\d+)(?: to hit)?|your spell attack modifier)[^.]*?(${DICE}) (${TYPES}) damage`, 'i').exec(body);
    if (attack && !/with this (?:magic )?weapon/i.test(body)) {
      powers.push(blankItemPower({ name: title, kind: 'roll', castingTime: timeOf(body), cost, uses: once, attack: attack[1].toLowerCase() as 'melee' | 'ranged', toHit: attack[2] ?? '{SPELLATK}', dice: tidy(attack[3]), damageType: attack[4].toLowerCase(), text: body }));
      continue;
    }
    // Healing: "You regain 2d4 + 2 Hit Points when you drink this potion", or by a table row for
    // this item ("| Potion of Healing (greater) | 4d4 + 4 | Uncommon |").
    const healRow = /regains? Hit Points/i.test(body) ? new RegExp(`^\\|\\s*${opts.name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\s*\\|\\s*(${DICE})\\s*\\|`, 'im').exec(text) : null;
    const heal = new RegExp(`regains? (${DICE}) Hit Points`, 'i').exec(body) ?? healRow;
    if (heal && !powers.some((p) => p.rollKind === 'healing')) {
      powers.push(blankItemPower({ name: potion ? 'Drink' : title, kind: 'roll', castingTime: potion ? 'bonus' : timeOf(body), cost, uses: once, dice: tidy(heal[1]), rollKind: 'healing', consumes: potion, text: body }));
      continue;
    }
    // A saving throw with no damage: "must succeed on a DC 15 Constitution saving throw or have the Paralyzed condition".
    const effect = /DC (\d+) (Strength|Dexterity|Constitution|Intelligence|Wisdom|Charisma) saving throw/i.exec(body);
    if (effect && (cost || once || /\b(?:magic )?action\b/i.test(body)) && !/with this (?:magic )?weapon|when you hit/i.test(body)) {
      powers.push(blankItemPower({ name: title === opts.name ? 'Use' : title, kind: 'roll', castingTime: timeOf(body), cost, uses: once, save: ABILITY_WORD[effect[2].toLowerCase()], dc: effect[1], dice: '', rollKind: 'other', text: body }));
      continue;
    }
    // Extra weapon damage: while it's on (a toggle), against some foes or for a charge (a button on
    // your hits), or always (left on the weapon).
    for (const sentence of body.split(/(?<=\.)\s+/)) {
      const x = new RegExp(`(?:extra|additional) (${DICE})(?: (${TYPES}))? damage`, 'i').exec(sentence);
      if (!x) continue;
      const dice = tidy(x[1]);
      const type = (x[2] ?? '').toLowerCase();
      const whileOn = /\bwhile (?:the |this |it )?(?:weapon |blade |sword )?(?:is )?(ablaze|active|activated|lit|glowing|charged|on fire|engulfed)/i.exec(sentence);
      const against = /[Ww]hen you hit (?:a|an) ([A-Z]\w+)(?: or (?:a|an) ([A-Z]\w+))?|against (?:a |an )?([A-Z]\w+)|if the target is (?:a|an) ([A-Z]\w+)/.exec(sentence);
      const chargeHit = /expend (\d+) (?:of its )?charges?/i.exec(sentence) ?? (cost ? ([`${cost}`, `${cost}`] as unknown as RegExpExecArray) : null);
      if (whileOn) {
        const word = whileOn[1].replace(/^\w/, (ch) => ch.toUpperCase());
        powers.push(blankItemPower({ name: `${title === opts.name ? word : title}`, kind: 'toggle', castingTime: /command/i.test(body) && /bonus action/i.test(body) ? 'bonus' : timeOf(body), dice, damageType: type, text: body }));
        conditional.push({ dice, type });
      } else if (against || chargeHit) {
        const many = (w: string) => (/(?:dead|folk|kin|ies)$/i.test(w) ? w : `${w}s`);
        const foes = against ? [against[1], against[2], against[3], against[4]].filter(Boolean).map(many) : [];
        powers.push(blankItemPower({ name: foes.length ? `Against ${foes.join(' and ')}` : title, kind: 'hit', castingTime: 'other', cost: chargeHit ? Number(chargeHit[1]) : 0, uses: once, dice, damageType: type, text: sentence }));
        conditional.push({ dice, type });
      }
    }
  }
  return { charges, powers, conditional };
}

// ── Using powers ─────────────────────────────────────────────────────────────

/** Charges a power costs: its cost, plus one for each level above its own for a per-charge spell. */
export function costAt(p: ItemPower, level = p.level): number {
  return p.kind === 'spell' && p.perCharge ? p.cost + Math.max(0, level - p.level) : p.cost;
}

/** The highest level a per-charge spell reaches with the charges left (and its cap). */
export function topLevel(item: Item, p: ItemPower): number {
  if (p.kind !== 'spell' || !p.perCharge) return p.level;
  const left = item.charges ? item.charges.max - item.charges.used : 0;
  const cap = p.maxCost ? p.level + (p.maxCost - p.cost) : 9;
  return Math.max(p.level, Math.min(9, cap, p.level + (left - p.cost)));
}

/** Why it can't be used now ('' if it can): too few charges, no uses left, none of the item left. */
export function blockedBy(item: Item, p: ItemPower, level = p.level): string {
  if (item.qty <= 0) return `no ${item.name} left`;
  const need = costAt(p, level);
  const left = item.charges ? item.charges.max - item.charges.used : 0;
  if (need > 0 && left < need) return `${need} charge${need === 1 ? '' : 's'} needed, ${left} left`;
  if (p.uses && p.uses.used >= p.uses.max) return p.uses.when === 'none' ? 'used up' : `used until ${p.uses.when === 'dawn' ? 'dawn' : p.uses.when === 'long' ? 'a Long Rest' : 'a rest'}`;
  return '';
}

/**
 * Spends a use (on a draft): its charges, its own use, and the item itself if it's used up (a
 * potion). Returns whether its last charge went (some items then roll to be destroyed).
 */
export function spendPower(d: Character, itemId: string, powerId: string, level?: number): { lastCharge: boolean } {
  const item = d.inventory.find((x) => x.id === itemId);
  const p = item?.powers?.find((x) => x.id === powerId);
  if (!item || !p) return { lastCharge: false };
  const need = costAt(p, level ?? p.level);
  let lastCharge = false;
  if (item.charges && need > 0) {
    item.charges.used = Math.min(item.charges.max, item.charges.used + need);
    lastCharge = item.charges.used >= item.charges.max;
  }
  if (p.uses) p.uses.used = Math.min(p.uses.max, p.uses.used + 1);
  if (p.consumes) {
    item.qty = Math.max(0, item.qty - 1);
    if (item.qty === 0) d.inventory = d.inventory.filter((x) => x.id !== item.id);
  }
  return { lastCharge };
}

/** Whether running out of charges risks it ("If you expend the wand's last charge, roll 1d20. On a 1 …"). */
export const lastChargeRoll = (item: Item): boolean => /last charge, roll (?:a )?d20/i.test(plain(item.description ?? ''));

/**
 * Charges and uses coming back (on a draft): at a Long Rest (dawn and Long Rest ones), a Short
 * Rest (Short Rest ones), or dawn by hand. roll gives a dice total. Returns a line for each.
 */
export function rechargeItems(d: Character, on: 'long' | 'short' | 'dawn', roll: (dice: string) => number): string[] {
  const due = (w: Recharge) => (on === 'long' ? w === 'dawn' || w === 'long' || w === 'short' : on === 'short' ? w === 'short' : w === 'dawn');
  const out: string[] = [];
  for (const item of d.inventory) {
    const ch = item.charges;
    if (ch && ch.used > 0 && due(ch.when)) {
      const back = ch.regain.trim().toLowerCase() === 'all' || !ch.regain.trim() ? ch.used : Math.max(0, roll(ch.regain));
      const before = ch.used;
      ch.used = Math.max(0, ch.used - back);
      out.push(`${item.name} regains ${before - ch.used} charge${before - ch.used === 1 ? '' : 's'}${ch.regain && ch.regain !== 'all' ? ` (${ch.regain}: ${back})` : ''}: ${ch.max - ch.used} of ${ch.max}.`);
    }
    for (const p of item.powers ?? []) if (p.uses && p.uses.used > 0 && due(p.uses.when)) p.uses.used = 0;
  }
  return out;
}

/** Items that do something: charges or powers. */
export const activeItems = (c: Pick<Character, 'inventory'>): Item[] => c.inventory.filter((i) => i.qty > 0 && ((i.powers?.length ?? 0) > 0 || !!i.charges));

/** The weapon a hit or toggle power adds to: its own, the item's, or '' for any of yours. */
export const powerWeapon = (item: Item, p: ItemPower): string => p.weaponId || item.weaponId || '';

/** Powers that are on (toggles) and add to hits with this weapon: Flame Tongue ablaze. */
export function activeDamage(c: Pick<Character, 'inventory'>, w: Pick<Weapon, 'id'>): { item: Item; power: ItemPower }[] {
  return c.inventory.flatMap((item) => (item.powers ?? []).filter((p) => p.kind === 'toggle' && p.active && p.dice.trim() && (!powerWeapon(item, p) || powerWeapon(item, p) === w.id)).map((power) => ({ item, power })));
}

/** Powers offered on a hit with this weapon: Dragon Slayer against a Dragon, a charge for more. */
export function hitPowers(c: Pick<Character, 'inventory'>, weaponId: string): { item: Item; power: ItemPower; blocked: string }[] {
  return c.inventory.flatMap((item) =>
    (item.powers ?? [])
      .filter((p) => p.kind === 'hit' && p.dice.trim() && (!powerWeapon(item, p) || powerWeapon(item, p) === weaponId))
      .map((power) => ({ item, power, blocked: blockedBy(item, power) })),
  );
}

/** "5 of 7 charges · 1d6 + 1 back at dawn". */
export function chargesLine(ch: ItemCharges): string {
  const back = ch.when === 'none' ? '' : ` · ${ch.regain === 'all' || !ch.regain ? 'all' : ch.regain} back ${ch.when === 'dawn' ? 'at dawn' : ch.when === 'long' ? 'on a Long Rest' : 'on a Short Rest'}`;
  return `${ch.max - ch.used} of ${ch.max} charge${ch.max === 1 ? '' : 's'}${back}`;
}

/** A new power for an item, a copy for another (fresh ids). */
export const copyPower = (p: ItemPower): ItemPower => ({ ...structuredClone(p), id: uid() });

/**
 * An item as it's added, with what its text says it does: its charges and powers. Returns the
 * conditional weapon damage too, to keep off the weapon's every hit.
 */
export function withPowers<T extends Omit<Item, 'id'>>(inv: T, opts: { category?: string; charges?: number; spellLevel?: (name: string) => number | undefined } = {}): { item: T; conditional: ReadPowers['conditional'] } {
  const text = inv.description ?? '';
  if (!text.trim()) return { item: inv, conditional: [] };
  const r = readItemPowers(text, { name: inv.name, ...opts });
  return { item: { ...inv, ...(r.charges ? { charges: r.charges } : {}), ...(r.powers.length ? { powers: r.powers } : {}) }, conditional: r.conditional };
}

/** A weapon without the damage its item makes conditional (Flame Tongue's fire is a power, not every hit's). */
export function stripConditional(w: Weapon, conditional: ReadPowers['conditional']): Weapon {
  if (!conditional.length) return w;
  const left = [...conditional];
  const damage = w.damage.filter((part, i) => {
    if (i === 0) return true;
    const at = left.findIndex((x) => x.dice.replace(/\s+/g, '') === part.dice.replace(/\s+/g, '') && (!x.type || x.type === part.type));
    if (at < 0) return true;
    left.splice(at, 1);
    return false;
  });
  return { ...w, damage };
}
