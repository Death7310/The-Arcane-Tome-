// What you have on and in hand: your weapons (in hand, or put away), the armor and shield you
// wear, and items worn or held (a ring, a cloak, a wand), some needing attunement (3 at most).
// Also making a magic weapon or item of your own: it goes in your inventory, a weapon in Attacks.

import { ARMOR, WEAPONS, type DamageType } from './data';
import { blankWeapon, uid, type Character, type Item, type ItemBonuses, type Look, type Weapon } from './model';

/** At most three attuned items (the 2024 rules). */
export const ATTUNE_MAX = 3;

/** What an item is, for equipping, from its category: "Ring" and "Wand" are worn or held, "Potion" is gear. */
export function kindOfCategory(category = ''): Item['kind'] {
  const c = category.toLowerCase();
  if (/shield/.test(c)) return 'shield';
  if (/armou?r/.test(c)) return 'armor';
  if (/weapon/.test(c)) return 'weapon';
  if (/ring|wondrous|wand|staff|rod/.test(c)) return 'worn';
  return 'gear';
}

/**
 * What a worn item adds, from its text: "+1 bonus to Armor Class and saving throws", "a bonus to
 * spell attack rolls … +1", "your spell save DC increases by 1".
 */
export function bonusesFromText(text: string, name = ''): ItemBonuses | null {
  const t = text.replace(/\s+/g, ' ');
  const out: ItemBonuses = {};
  const plus = /\+(\d) bonus to ([^.]*)/gi;
  for (const m of t.matchAll(plus)) {
    const n = Number(m[1]);
    const what = m[2].toLowerCase();
    // "+2 bonus to Armor Class if you are wearing no armor and using no Shield" (Bracers of Defense).
    if (/armor class|\bac\b/.test(what) && /no armor/.test(what)) out.acNoArmor = n;
    else if (/armor class|\bac\b/.test(what)) out.ac = n;
    if (/saving throws/.test(what)) out.saves = n;
    if (/spell attack/.test(what)) out.spellAttack = n;
    if (/spell save dc/.test(what)) out.spellDc = n;
  }
  const dc = /spell save DC (?:increases|is increased) by (\d)/i.exec(t);
  if (dc) out.spellDc = Number(dc[1]);
  // A bonus "determined by the wand's rarity", named on it: Wand of the War Mage +1.
  const named = /\+(\d)\b/.exec(name);
  if (named && /bonus to spell attack rolls determined by/i.test(t)) out.spellAttack = Number(named[1]);
  return Object.keys(out).length ? out : null;
}

/** Your attuned items. */
export const attuned = (c: Pick<Character, 'inventory'>): Item[] => c.inventory.filter((i) => i.attunement && i.attuned && i.qty > 0);

/** Items worn or held (not weapons, armor or plain gear): rings, cloaks, wands, anything needing attunement. */
export const wearables = (c: Pick<Character, 'inventory'>): Item[] => c.inventory.filter((i) => i.qty > 0 && (i.kind === 'worn' || (i.attunement && i.kind !== 'weapon' && i.kind !== 'armor' && i.kind !== 'shield')));

/** Armor and shields you carry (to put on). */
export const armorItems = (c: Pick<Character, 'inventory'>): Item[] => c.inventory.filter((i) => i.qty > 0 && i.wear);

/** Whether an armor item is the one you wear now. */
export function wearing(c: Pick<Character, 'armor'>, i: Item): boolean {
  if (!i.wear) return false;
  return i.wear.shield ? c.armor.shield : !!i.wear.armorId && c.armor.armorId === i.wear.armorId && c.armor.magicBonus === i.wear.magicBonus;
}

/** Puts on (or takes off) an armor item: your armor (and its magic) or your shield. */
export function wear(d: Character, itemId: string, on: boolean) {
  const i = d.inventory.find((x) => x.id === itemId);
  if (!i?.wear) return;
  if (i.wear.shield) d.armor.shield = on;
  else if (on) d.armor = { ...d.armor, armorId: i.wear.armorId, magicBonus: i.wear.magicBonus };
  else if (wearing(d, i)) d.armor = { ...d.armor, armorId: 'none', magicBonus: 0 };
  for (const x of d.inventory) if (x.wear) x.equipped = wearing(d, x);
}

/** A weapon in hand, or put away (off the Attacks list, kept to take out again). */
export function holdWeapon(d: Character, weaponId: string, on: boolean) {
  const w = d.weapons.find((x) => x.id === weaponId);
  if (!w) return;
  w.equipped = on;
  for (const i of d.inventory) if (i.weaponId === weaponId) i.equipped = on;
}

/** What you can make. */
export type MakeKind = 'weapon' | 'armor' | 'shield' | 'worn' | 'gear';

export interface MakeSpec {
  name: string;
  kind: MakeKind;
  /** A weapon's base ("Longsword") or armor's ("Chain Mail"). */
  base: string;
  /** +1, +2, +3: to a weapon's attack and damage, or to armor's (or a shield's) AC. */
  bonus: number;
  /** A weapon's extra damage on every hit ("1d6" cold). */
  extraDice: string;
  extraType: DamageType | '';
  category: string;
  rarity: string;
  attunement: boolean;
  bonuses: ItemBonuses;
  charges: number;
  regain: string;
  when: 'dawn' | 'long' | 'short' | 'none';
  description: string;
  look: Look;
  /** On you now: the weapon in hand, the armor worn, the item worn. */
  equip: boolean;
}

export const blankSpec = (): MakeSpec => ({
  name: '',
  kind: 'weapon',
  base: 'Longsword',
  bonus: 1,
  extraDice: '',
  extraType: '',
  category: 'Wondrous item',
  rarity: 'Uncommon',
  attunement: false,
  bonuses: {},
  charges: 0,
  regain: '1d6 + 1',
  when: 'dawn',
  description: '',
  look: {},
  equip: true,
});

/**
 * Makes your magic weapon or item (on a draft): it goes in your inventory, a weapon also in
 * Attacks (linked, so its powers add to its hits), armor or a shield worn if you say so.
 * Returns the item's id.
 */
export function makeItem(d: Character, spec: MakeSpec, id = uid()): string {
  const name = spec.name.trim() || 'My magic item';
  const bonuses = Object.fromEntries(Object.entries(spec.bonuses).filter(([, v]) => typeof v === 'number' && v !== 0)) as ItemBonuses;
  const item: Item = {
    id,
    name,
    qty: 1,
    weight: 0,
    notes: '',
    description: spec.description.trim(),
    kind: spec.kind,
    rarity: spec.rarity,
    attunement: spec.attunement,
    attuned: spec.attunement && spec.equip,
    equipped: spec.equip,
    charges: spec.charges > 0 ? { max: spec.charges, used: 0, regain: spec.regain.trim() || 'all', when: spec.when } : null,
    powers: [],
    bonuses: Object.keys(bonuses).length ? bonuses : null,
    wear: null,
  };
  if (spec.kind === 'weapon') {
    const base = WEAPONS.find((w) => w.name === spec.base) ?? WEAPONS.find((w) => w.name === 'Longsword')!;
    const weapon: Weapon = blankWeapon({
      name,
      damage: [{ dice: base.dice, type: base.type }, ...(spec.extraDice.trim() ? [{ dice: spec.extraDice.trim(), type: (spec.extraType || base.type) as DamageType }] : [])],
      finesse: !!base.finesse,
      ranged: base.ranged,
      properties: base.properties,
      mastery: base.mastery,
      magicBonus: spec.bonus,
      notes: spec.description.trim(),
      equipped: spec.equip,
      base: base.name,
      fx: spec.look.element || spec.look.shape ? spec.look : null,
    });
    d.weapons.push(weapon);
    item.weaponId = weapon.id;
  }
  if (spec.kind === 'armor' || spec.kind === 'shield') {
    const armor = ARMOR.find((a) => a.name === spec.base);
    item.wear = spec.kind === 'shield' ? { armorId: '', shield: true, magicBonus: spec.bonus } : { armorId: armor?.id ?? 'none', shield: false, magicBonus: spec.bonus };
    item.weight = spec.kind === 'shield' ? 6 : 0;
  }
  if (spec.kind === 'worn' || spec.kind === 'gear') item.description = item.description || spec.category;
  d.inventory.push(item);
  if (item.wear && spec.equip) wear(d, id, true);
  return id;
}

/** Bonuses kept: the numbers set (not 0). */
const keptBonuses = (b: ItemBonuses): ItemBonuses | null => {
  const out = Object.fromEntries(Object.entries(b).filter(([, v]) => typeof v === 'number' && v !== 0)) as ItemBonuses;
  return Object.keys(out).length ? out : null;
};

/** What to edit: an inventory item, a weapon in Attacks, or both when they're linked. */
export interface EditRef {
  itemId?: string;
  weaponId?: string;
}

/** The item and the weapon an edit is about (each when there is one). */
export function editTarget(c: Pick<Character, 'inventory' | 'weapons'>, ref: EditRef): { item?: Item; weapon?: Weapon } {
  const item = ref.itemId ? c.inventory.find((i) => i.id === ref.itemId) : ref.weaponId ? c.inventory.find((i) => i.weaponId === ref.weaponId) : undefined;
  const wid = ref.weaponId ?? item?.weaponId;
  const weapon = wid ? c.weapons.find((w) => w.id === wid) : undefined;
  return { item, weapon };
}

/**
 * The weapon a weapon is made from: the one it was made from, else the one in its name with its
 * dice ("Dragon Wing Shortbow": a Shortbow), else the only one with its dice, damage and reach.
 * '' when that can't be told (keep it as it is).
 */
export function baseOf(w: Pick<Weapon, 'name' | 'damage' | 'ranged' | 'finesse' | 'base'>): string {
  if (w.base && WEAPONS.some((x) => x.name === w.base)) return w.base;
  const first = w.damage[0];
  if (!first) return '';
  const fits = WEAPONS.filter((x) => x.dice === first.dice && x.type === first.type && x.ranged === w.ranged);
  const named = fits.filter((x) => w.name.toLowerCase().includes(x.name.toLowerCase())).sort((a, b) => b.name.length - a.name.length)[0];
  if (named) return named.name;
  const alike = fits.filter((x) => !!x.finesse === !!w.finesse);
  return alike.length === 1 ? alike[0].name : '';
}

/** What an item (or weapon) is now, as the maker's form: to edit it after it's made. */
export function specOf({ item, weapon }: { item?: Item; weapon?: Weapon }): MakeSpec {
  const s = blankSpec();
  const kind: MakeKind = weapon ? 'weapon' : (item?.kind ?? (item?.wear ? (item.wear.shield ? 'shield' : 'armor') : 'gear'));
  const extra = weapon?.damage[1];
  return {
    ...s,
    name: weapon?.name ?? item?.name ?? '',
    kind,
    base: weapon ? baseOf(weapon) : item?.wear && !item.wear.shield ? (ARMOR.find((a) => a.id === item.wear!.armorId)?.name ?? '') : '',
    bonus: weapon ? weapon.magicBonus : (item?.wear?.magicBonus ?? 0),
    extraDice: extra?.dice ?? '',
    extraType: extra?.type ?? '',
    category: '',
    rarity: item?.rarity ?? '',
    attunement: !!item?.attunement,
    bonuses: item?.bonuses ?? {},
    charges: item?.charges?.max ?? 0,
    regain: item?.charges?.regain ?? s.regain,
    when: item?.charges?.when ?? s.when,
    // An item's text, else its weapon's notes (a bow from Attacks, its rules written there).
    description: item?.description || weapon?.notes || '',
    look: weapon?.fx ?? {},
    equip: item ? !!item.equipped : weapon?.equipped !== false,
  };
}

/**
 * Edits a magic weapon or item (on a draft) to match the form: its name, rarity, attunement,
 * bonuses and description; a weapon's base, +N, extra damage and look; armor's base and +N (on
 * you at once if you wear it). Charges and powers are edited on the item itself.
 */
export function applySpec(d: Character, ref: EditRef, spec: MakeSpec) {
  const { item, weapon } = editTarget(d, ref);
  const oldName = weapon?.name ?? item?.name;
  const oldText = item?.description ?? '';
  if (item) {
    // A linked item keeps its own name ("Scimitar" ×2) unless it went by the weapon's.
    if (!weapon || item.name === oldName) item.name = spec.name;
    item.rarity = spec.rarity || undefined;
    item.attunement = spec.attunement;
    if (!spec.attunement) item.attuned = false;
    item.bonuses = keptBonuses(spec.bonuses);
    item.description = spec.description;
    if (!item.wear && !weapon && (spec.kind === 'worn' || spec.kind === 'gear')) item.kind = spec.kind;
    if (item.wear) {
      const on = wearing(d, item);
      item.wear = item.wear.shield ? { ...item.wear, magicBonus: spec.bonus } : { armorId: ARMOR.find((a) => a.name === spec.base)?.id ?? item.wear.armorId, shield: false, magicBonus: spec.bonus };
      if (on) wear(d, item.id, true);
    }
  }
  if (weapon) {
    weapon.name = spec.name;
    // Its description, unless you wrote the weapon's own notes in Attacks.
    if (!item || !weapon.notes || weapon.notes === oldText) weapon.notes = spec.description;
    weapon.magicBonus = spec.bonus;
    const base = WEAPONS.find((w) => w.name === spec.base);
    const rebased = !!base && base.name !== baseOf(weapon);
    const first = rebased ? { dice: base!.dice, type: base!.type } : (weapon.damage[0] ?? { dice: '1d4', type: 'bludgeoning' as DamageType });
    if (rebased) {
      weapon.finesse = !!base!.finesse;
      weapon.ranged = base!.ranged;
      weapon.properties = base!.properties;
      weapon.mastery = base!.mastery;
    }
    if (base) weapon.base = base.name;
    const extra = spec.extraDice.trim();
    weapon.damage = [first, ...(extra ? [{ dice: extra, type: (spec.extraType || first.type) as DamageType }] : []), ...weapon.damage.slice(2)];
    weapon.fx = spec.look.element || spec.look.shape ? spec.look : null;
  }
}

/**
 * The inventory entry a weapon in Attacks could be linked to: one by its name ("Scimitar" for
 * "Scimitar (off hand)") not linked yet, or a linked one with more than one to split off.
 */
export function linkCandidate(c: Pick<Character, 'inventory'>, w: Pick<Weapon, 'name'>): Item | undefined {
  const names = [w.name, w.name.replace(/\s*\([^)]*\)/g, '')].map((n) => n.trim().toLowerCase());
  const same = c.inventory.filter((i) => i.qty > 0 && names.includes(i.name.trim().toLowerCase()));
  return same.find((i) => !i.weaponId) ?? same.find((i) => i.qty > 1);
}

/**
 * Gives a weapon from Attacks its entry in the inventory (so it can have charges and powers):
 * the one by its name, one split off a stack (Scimitar ×2 → ×1, and one for the off hand), or a
 * new one. Returns the item's id.
 */
export function linkWeapon(d: Character, weaponId: string, newId = uid()): string | null {
  const w = d.weapons.find((x) => x.id === weaponId);
  if (!w) return null;
  const have = d.inventory.find((i) => i.weaponId === weaponId);
  if (have) return have.id;
  const held = w.equipped !== false;
  const cand = linkCandidate(d, w);
  // The whole entry when it's just this one (or goes by its name); else one split off the stack.
  if (cand && !cand.weaponId && (cand.qty === 1 || cand.name.trim().toLowerCase() === w.name.trim().toLowerCase())) {
    Object.assign(cand, { weaponId, kind: 'weapon', equipped: held });
    return cand.id;
  }
  if (cand) cand.qty -= 1;
  d.inventory.push({ id: newId, name: w.name, qty: 1, weight: cand?.weight ?? 0, notes: '', description: w.notes, kind: 'weapon', equipped: held, weaponId });
  return newId;
}

/** Your magic items carried but not held or worn (a potion, a trinket with charges). */
export const otherMagic = (c: Pick<Character, 'inventory'>): Item[] =>
  c.inventory.filter((i) => i.qty > 0 && !i.weaponId && !i.wear && !wearables(c).includes(i) && (!!i.rarity || !!i.charges || (i.powers?.length ?? 0) > 0 || !!i.bonuses));
