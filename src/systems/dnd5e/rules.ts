// Pure rules math for D&D 5e (2024). Every derived number is returned with the
// parts that produced it, so the sheet can show *why* a bonus is what it is.

import { addDice, multiplyDice } from '../../engine/dice';
import {
  ABILITIES,
  ABILITY_NAMES,
  ARMOR,
  CONDITIONS,
  FULL_CASTER_SLOTS,
  INCAPACITATING,
  PACT_SLOTS,
  SKILLS,
  classById,
  type Ability,
  type CasterType,
  type ConditionId,
  type SkillId,
} from './data';
import type { Character, Feature, Spell, UsesFormula, Weapon } from './model';

export interface Part {
  label: string;
  value: number;
}

export interface Breakdown {
  total: number;
  parts: Part[];
}

const sum = (parts: Part[]): Breakdown => ({ total: parts.reduce((a, p) => a + p.value, 0), parts: parts.filter((p) => p.value !== 0) });

export const abilityMod = (score: number): number => Math.floor((score - 10) / 2);

export const totalLevel = (c: Character): number => Math.max(1, c.classes.reduce((a, k) => a + Math.max(0, k.level), 0));

export const proficiencyBonus = (level: number): number => 2 + Math.floor((Math.max(1, Math.min(20, level)) - 1) / 4);

export const pb = (c: Character): number => proficiencyBonus(totalLevel(c));

export const mod = (c: Character, a: Ability): number => abilityMod(c.abilities[a]);

export const signed = (n: number): string => (n >= 0 ? `+${n}` : `−${Math.abs(n)}`);

/** 2024 Exhaustion: each level imposes −2 on every d20 Test. */
export const exhaustionPenalty = (c: Character): number => -2 * Math.max(0, Math.min(6, c.exhaustion));

function d20Extras(c: Character, kind: 'save' | 'check'): Part[] {
  return [
    { label: kind === 'save' ? 'Save bonus' : 'Check bonus', value: kind === 'save' ? c.bonus.saves : c.bonus.checks },
    { label: 'Exhaustion', value: exhaustionPenalty(c) },
  ];
}

export function abilityCheck(c: Character, a: Ability): Breakdown {
  const parts: Part[] = [{ label: `${ABILITY_NAMES[a]} modifier`, value: mod(c, a) }];
  if (c.jackOfAllTrades) parts.push({ label: 'Jack of All Trades', value: Math.floor(pb(c) / 2) });
  return sum([...parts, ...d20Extras(c, 'check')]);
}

/** The weapons in your hands (ready to attack with): those not put away. */
export const equippedWeapons = (c: Pick<Character, 'weapons'>): Weapon[] => c.weapons.filter((w) => w.equipped !== false);

/**
 * What your equipped items add to a number, one part each: a Ring of Protection's +1 AC. An item
 * that needs attunement adds only while you're attuned to it.
 */
export function itemParts(c: Pick<Character, 'inventory'> & Partial<Pick<Character, 'armor'>>, key: 'ac' | 'saves' | 'spellAttack' | 'spellDc'): Part[] {
  const on = (c.inventory ?? []).filter((i) => i.equipped && i.qty > 0 && (!i.attunement || i.attuned) && i.bonuses);
  const parts = on.filter((i) => i.bonuses![key]).map((i) => ({ label: i.name, value: i.bonuses![key]! }));
  // Bracers of Defense: only with no armor and no shield on.
  const bare = !!c.armor && (!c.armor.armorId || c.armor.armorId === 'none') && !c.armor.shield;
  if (key === 'ac' && bare) parts.push(...on.filter((i) => i.bonuses!.acNoArmor).map((i) => ({ label: i.name, value: i.bonuses!.acNoArmor! })));
  return parts;
}

export function savingThrow(c: Character, a: Ability): Breakdown {
  return sum([
    { label: `${ABILITY_NAMES[a]} modifier`, value: mod(c, a) },
    { label: 'Proficiency', value: c.saveProfs[a] ? pb(c) : 0 },
    ...itemParts(c, 'saves'),
    ...d20Extras(c, 'save'),
  ]);
}

export function skillProfLevel(c: Character, id: SkillId): number {
  const lvl = c.skills[id] ?? 0;
  if (lvl === 0 && c.jackOfAllTrades) return 0.5;
  return lvl;
}

export function skillCheck(c: Character, id: SkillId): Breakdown {
  const skill = SKILLS.find((s) => s.id === id)!;
  const lvl = skillProfLevel(c, id);
  const label = lvl === 2 ? 'Expertise' : lvl === 1 ? 'Proficiency' : 'Jack of All Trades';
  return sum([
    { label: `${ABILITY_NAMES[skill.ability]} modifier`, value: mod(c, skill.ability) },
    { label, value: Math.floor(pb(c) * lvl) },
    ...d20Extras(c, 'check'),
  ]);
}

export function passive(c: Character, id: SkillId): Breakdown {
  const check = skillCheck(c, id);
  return sum([{ label: 'Base', value: 10 }, ...check.parts]);
}

export function initiative(c: Character): Breakdown {
  return sum([
    { label: 'Dexterity modifier', value: mod(c, 'dex') },
    ...(c.jackOfAllTrades ? [{ label: 'Jack of All Trades', value: Math.floor(pb(c) / 2) }] : []),
    { label: 'Initiative bonus', value: c.bonus.initiative },
    { label: 'Exhaustion', value: exhaustionPenalty(c) },
  ]);
}

export function armorClass(c: Character): Breakdown {
  const armor = ARMOR.find((a) => a.id === c.armor.armorId) ?? ARMOR[0];
  const dex = mod(c, 'dex');
  const parts: Part[] = [];
  if (armor.category === 'none') {
    switch (c.armor.unarmored) {
      case 'barbarian':
        parts.push({ label: 'Base', value: 10 }, { label: 'Dexterity', value: dex }, { label: 'Constitution', value: mod(c, 'con') });
        break;
      case 'monk':
        parts.push({ label: 'Base', value: 10 }, { label: 'Dexterity', value: dex }, { label: 'Wisdom', value: mod(c, 'wis') });
        break;
      case 'draconic':
        parts.push({ label: 'Base', value: 10 }, { label: 'Dexterity', value: dex }, { label: 'Charisma', value: mod(c, 'cha') });
        break;
      case 'mage_armor':
        parts.push({ label: 'Mage Armor', value: 13 }, { label: 'Dexterity', value: dex });
        break;
      default:
        parts.push({ label: 'Base', value: 10 }, { label: 'Dexterity', value: dex });
    }
  } else {
    parts.push({ label: armor.name, value: armor.base });
    if (armor.category === 'light') parts.push({ label: 'Dexterity', value: dex });
    if (armor.category === 'medium') parts.push({ label: 'Dexterity (max 2)', value: Math.min(2, dex) });
  }
  parts.push({ label: 'Armor enchantment', value: c.armor.magicBonus });
  // The Defense fighting style: +1 while wearing Light, Medium or Heavy armor.
  if (armor.category !== 'none' && hasFightingStyle(c, 'defense')) parts.push({ label: 'Defense fighting style', value: 1 });
  if (c.armor.shield) {
    parts.push({ label: 'Shield', value: 2 });
    // A magic shield's +1 (the one you wear, from your inventory).
    const magic = (c.inventory ?? []).filter((i) => i.wear?.shield && i.equipped && i.qty > 0 && i.wear.magicBonus).sort((a, b) => b.wear!.magicBonus - a.wear!.magicBonus)[0];
    if (magic) parts.push({ label: magic.name, value: magic.wear!.magicBonus });
  }
  parts.push({ label: 'Other AC bonus', value: c.bonus.ac });
  parts.push(...itemParts(c, 'ac'));
  for (const e of c.effects) if (e.ac) parts.push({ label: e.name, value: e.ac });
  return sum(parts);
}

export function armorWarnings(c: Character): string[] {
  const armor = ARMOR.find((a) => a.id === c.armor.armorId) ?? ARMOR[0];
  const out: string[] = [];
  if (armor.stealthDisadvantage) out.push(`${armor.name} gives Disadvantage on Stealth checks.`);
  if (armor.strength && c.abilities.str < armor.strength)
    out.push(`${armor.name} needs Strength ${armor.strength}; your Speed drops by 10 feet.`);
  return out;
}

const SPEED_ZERO: readonly ConditionId[] = ['grappled', 'restrained', 'paralyzed', 'petrified', 'unconscious'];

export function speed(c: Character): Breakdown {
  const armor = ARMOR.find((a) => a.id === c.armor.armorId) ?? ARMOR[0];
  const stuck = c.conditions.find((k) => SPEED_ZERO.includes(k));
  if (stuck) return { total: 0, parts: [{ label: `${conditionName(stuck)} (Speed 0)`, value: 0 }] };
  return sum([
    { label: 'Base speed', value: c.speed },
    { label: 'Speed bonus', value: c.bonus.speed },
    { label: 'Heavy armor (low Strength)', value: armor.strength && c.abilities.str < armor.strength ? -10 : 0 },
    { label: 'Exhaustion', value: -5 * Math.max(0, Math.min(6, c.exhaustion)) },
  ]);
}

export const averageHitDie = (die: number): number => die / 2 + 1;

/** Max HP using the fixed-value option: full hit die at level 1, then the average (rounded up) each level after. */
export function maxHp(c: Character): Breakdown {
  if (c.hp.maxOverride !== null && c.hp.maxOverride > 0) return { total: c.hp.maxOverride, parts: [{ label: 'Set by you', value: c.hp.maxOverride }] };
  const level = totalLevel(c);
  const parts: Part[] = [];
  c.classes.forEach((k, idx) => {
    const die = classById(k.classId).hitDie;
    if (k.level <= 0) return;
    // Your first level is the full die; every other level is its roll, or the fixed average.
    let value = 0;
    let rolled = 0;
    for (let lvl = 1; lvl <= k.level; lvl++) {
      const roll = k.hpRolls?.[lvl - 1];
      if (idx === 0 && lvl === 1) value += die;
      else if (typeof roll === 'number') (value += roll), rolled++;
      else value += averageHitDie(die);
    }
    parts.push({ label: `${classById(k.classId).name} hit dice (d${die}${rolled ? `, ${rolled} rolled` : ''})`, value });
  });
  parts.push({ label: `Constitution × ${level}`, value: mod(c, 'con') * level });
  parts.push({ label: `Bonus HP × ${level}`, value: c.bonus.hpPerLevel * level });
  const b = sum(parts);
  return { total: Math.max(1, b.total), parts: b.parts };
}

export interface HitDicePool {
  die: number;
  total: number;
  used: number;
  classIds: string[];
}

export function hitDice(c: Character): HitDicePool[] {
  const pools = new Map<number, HitDicePool>();
  for (const k of c.classes) {
    const die = classById(k.classId).hitDie;
    const p = pools.get(die) ?? { die, total: 0, used: 0, classIds: [] };
    p.total += k.level;
    p.used += k.hitDiceUsed;
    p.classIds.push(k.id);
    pools.set(die, p);
  }
  return [...pools.values()].sort((a, b) => b.die - a.die);
}

export const casterType = (k: Character['classes'][number]): CasterType => k.casterOverride ?? classById(k.classId).caster;

export function defaultSpellAbility(c: Character): Ability | null {
  for (const k of c.classes) {
    if (casterType(k) !== 'none') return classById(k.classId).spellAbility ?? 'int';
  }
  return null;
}

/** The class a spell comes from, when it comes from one of your classes. */
export const spellClass = (c: Character, spell?: Pick<Spell, 'grantedBy'>): string | null => {
  const id = spell?.grantedBy;
  if (!id || id.startsWith('feat:')) return null;
  return c.classes.some((k) => k.classId === id) ? id : null;
};

/**
 * A spell's casting ability: its own override (a feat's chosen ability), else the ability of
 * the class it comes from (Wisdom for a Ranger's spells, Charisma for a Warlock's), else
 * the one set for the whole sheet, else your first spellcasting class's.
 */
export function spellAbility(c: Character, spell?: Pick<Spell, 'abilityOverride' | 'grantedBy'>): Ability | null {
  if (spell?.abilityOverride) return spell.abilityOverride;
  const cls = spellClass(c, spell);
  const fromClass = cls ? classById(cls).spellAbility : null;
  return fromClass || c.spellcasting.ability || defaultSpellAbility(c);
}

export function spellAttack(c: Character, spell?: Pick<Spell, 'abilityOverride' | 'grantedBy'>): Breakdown {
  const a = spellAbility(c, spell) ?? 'int';
  return sum([
    { label: `${ABILITY_NAMES[a]} modifier`, value: mod(c, a) },
    { label: 'Proficiency', value: pb(c) },
    { label: 'Spell attack bonus', value: c.bonus.spellAttack },
    ...itemParts(c, 'spellAttack'),
    { label: 'Exhaustion', value: exhaustionPenalty(c) },
  ]);
}

export function spellSaveDc(c: Character, spell?: Pick<Spell, 'abilityOverride' | 'grantedBy' | 'dcOverride'>): Breakdown {
  // Cast from an item with its own DC.
  if (spell?.dcOverride) return { total: spell.dcOverride, parts: [{ label: 'The item’s DC', value: spell.dcOverride }] };
  const a = spellAbility(c, spell) ?? 'int';
  return sum([
    { label: 'Base', value: 8 },
    { label: `${ABILITY_NAMES[a]} modifier`, value: mod(c, a) },
    { label: 'Proficiency', value: pb(c) },
    { label: 'Save DC bonus', value: c.bonus.spellDc },
    ...itemParts(c, 'spellDc'),
  ]);
}

/**
 * Your level as a spellcaster (Pact Magic aside). A single caster class uses its own table;
 * several use the multiclass rule: full levels + half (round up) + third (round down).
 */
export function casterLevel(c: Character): number {
  const casters = c.classes.filter((k) => {
    const t = casterType(k);
    return t === 'full' || t === 'half' || t === 'third';
  });
  if (casters.length === 0) return 0;
  if (casters.length === 1) {
    const k = casters[0];
    const t = casterType(k);
    return t === 'full' ? k.level : t === 'half' ? Math.ceil(k.level / 2) : k.level < 3 ? 0 : Math.ceil(k.level / 3);
  }
  return casters.reduce((acc, k) => {
    const t = casterType(k);
    return acc + (t === 'full' ? k.level : t === 'half' ? Math.ceil(k.level / 2) : Math.floor(k.level / 3));
  }, 0);
}

/** Spell slots by level (index 0 = 1st), from your spellcaster level (or as you set them by hand). */
export function spellSlots(c: Character): number[] {
  if (c.spellcasting.slotsOverride) return padSlots(c.spellcasting.slotsOverride);
  return padSlots(FULL_CASTER_SLOTS[Math.min(20, casterLevel(c))] ?? []);
}

// ── Spell points (Dungeon Master's Guide variant) ──────────────────────────
// Instead of slots, a pool of points: spend a spell level's cost to make a slot of that
// level, up to the highest level your spellcaster level allows, and only one slot each of
// 6th level and up per Long Rest. All points come back on a Long Rest. Pact Magic keeps its
// own slots. The pool uses the same spellcaster level as slots (half casters round up, as
// in the 2024 rules).

/** Points for a slot of each level (index = spell level). */
export const SPELL_POINT_COST = [0, 2, 3, 5, 6, 7, 9, 10, 11, 13];

/** By spellcaster level (index 0–20): [spell points, highest slot level you can make]. */
export const SPELL_POINTS_TABLE: readonly (readonly [number, number])[] = [
  [0, 0], [4, 1], [6, 1], [14, 2], [17, 2], [27, 3], [32, 3], [38, 4], [44, 4], [57, 5], [64, 5],
  [73, 6], [73, 6], [83, 7], [83, 7], [94, 8], [94, 8], [107, 9], [114, 9], [123, 9], [133, 9],
];

export const usesSpellPoints = (c: Character): boolean => c.spellcasting.system === 'points';

export function spellPoints(c: Character): { max: number; left: number; maxLevel: number } {
  const [max, maxLevel] = SPELL_POINTS_TABLE[Math.min(20, casterLevel(c))];
  return { max, left: Math.max(0, max - c.spellcasting.pointsUsed), maxLevel };
}

/** Whether spell points can make a slot of this level right now, and if not, why. */
export function pointSlot(c: Character, level: number): { ok: boolean; cost: number; why: string } {
  const cost = SPELL_POINT_COST[level] ?? Infinity;
  const p = spellPoints(c);
  if (level > p.maxLevel) return { ok: false, cost, why: `Your highest slot is ${p.maxLevel ? `level ${p.maxLevel}` : 'none yet'}` };
  if (level >= 6 && c.spellcasting.highUsed.includes(level)) return { ok: false, cost, why: `Already made a level ${level} slot since your last Long Rest` };
  if (cost > p.left) return { ok: false, cost, why: `Needs ${cost} points; ${p.left} left` };
  return { ok: true, cost, why: '' };
}

const padSlots = (s: number[]): number[] => Array.from({ length: 9 }, (_, i) => Math.max(0, s[i] ?? 0));

export function pactSlots(c: Character): { count: number; level: number } {
  const lvl = c.classes.filter((k) => casterType(k) === 'pact').reduce((a, k) => a + k.level, 0);
  const [count, level] = PACT_SLOTS[Math.min(20, lvl)];
  return { count, level };
}

export const isSpellcaster = (c: Character): boolean =>
  spellSlots(c).some((n) => n > 0) || pactSlots(c).count > 0 || c.spells.length > 0;

/** 2024 cantrips gain a die (or a beam) at character levels 5, 11 and 17. */
export const cantripTier = (level: number): number => 1 + (level >= 5 ? 1 : 0) + (level >= 11 ? 1 : 0) + (level >= 17 ? 1 : 0);

/**
 * Replaces {PB}, {LEVEL}, {LEVEL:ranger} (one class's level), {MOD}, {STR}…{CHA},
 * {SPELLATK} and {SPELLDC} in a dice expression or formula with the character's numbers.
 */
export function resolveTokens(expr: string, c: Character, spell?: Pick<Spell, 'abilityOverride' | 'grantedBy'>): string {
  const spellMod = mod(c, spellAbility(c, spell) ?? 'int');
  return expr.replace(/\{(\w+)(?::([\w-]+))?\}/g, (whole, raw: string, arg?: string) => {
    const key = raw.toLowerCase();
    if (key === 'pb') return String(pb(c));
    if (key === 'level' && arg) {
      // A library class's id is "<pack>:<class>", so {LEVEL:ashwalker} finds it too.
      const want = arg.toLowerCase();
      return String(c.classes.filter((k) => k.classId === want || k.classId.endsWith(`:${want}`)).reduce((a, k) => a + k.level, 0));
    }
    if (key === 'level') return String(totalLevel(c));
    if (key === 'spellatk') return String(spellAttack(c, spell).total);
    if (key === 'spelldc') return String(spellSaveDc(c, spell).total);
    if (key === 'mod') return String(spellMod);
    if ((ABILITIES as readonly string[]).includes(key)) return String(mod(c, key as Ability));
    return whole;
  }).replace(/\+-/g, '-').replace(/-\+/g, '-').replace(/--/g, '+');
}

export interface SpellCastPlan {
  slotLevel: number;
  instances: number;
  damage: { dice: string; type: string }[];
  healing: string;
}

/** Works out dice and instance counts for casting `spell` with a slot of `slotLevel` (0 for cantrips). */
export function planSpell(c: Character, spell: Spell, slotLevel: number): SpellCastPlan {
  const above = spell.level > 0 ? Math.max(0, slotLevel - spell.level) : 0;
  const tier = cantripTier(totalLevel(c));
  let instances = Math.max(1, spell.instances) + spell.upcastInstances * above;
  if (spell.level === 0 && spell.scaling === 'cantrip_beams') instances = Math.max(1, spell.instances) * tier;

  const scale = (dice: string, isFirst: boolean): string => {
    let d = resolveTokens(dice, c, spell);
    if (spell.level === 0 && spell.scaling === 'cantrip_dice') d = multiplyDiceOnly(d, tier);
    if (isFirst && above > 0 && spell.upcastDice) d = addDice(d, resolveTokens(spell.upcastDice, c, spell), above);
    return d;
  };
  const damage = spell.damage.filter((p) => p.dice.trim()).map((p, idx) => ({ dice: scale(p.dice, idx === 0), type: p.type }));
  let healing = spell.healing.trim() ? resolveTokens(spell.healing, c, spell) : '';
  if (healing && above > 0 && spell.upcastDice && damage.length === 0) healing = addDice(healing, resolveTokens(spell.upcastDice, c, spell), above);
  return { slotLevel, instances, damage, healing };
}

/** Like multiplyDice, but leaves flat modifiers alone ("1d8+3" ×2 → "2d8+3"). */
function multiplyDiceOnly(expr: string, factor: number): string {
  const m = /^(\d*d\d+)(.*)$/.exec(expr);
  if (!m) return multiplyDice(expr, factor);
  return multiplyDice(m[1], factor) + m[2];
}

export function weaponAbility(c: Character, w: Weapon): Ability {
  if (w.ability !== 'auto') return w.ability;
  if (w.finesse) return mod(c, 'dex') > mod(c, 'str') ? 'dex' : 'str';
  return w.ranged ? 'dex' : 'str';
}

/** A fighting style taken as a feat or named as a feature ("Archery", "Fighting Style: Archery"). */
export const hasFightingStyle = (c: Character, style: string) => c.features.some((f) => new RegExp(`^(?:fighting style\\s*[:(-]\\s*)?${style}\\)?$`, 'i').test(f.name.trim()));

export function weaponAttack(c: Character, w: Weapon): Breakdown {
  const a = weaponAbility(c, w);
  return sum([
    { label: `${ABILITY_NAMES[a]} modifier`, value: mod(c, a) },
    { label: 'Proficiency', value: w.proficient ? pb(c) : 0 },
    { label: 'Magic weapon', value: w.magicBonus },
    // The Archery fighting style: +2 to attack rolls with Ranged weapons.
    { label: 'Archery', value: w.ranged && hasFightingStyle(c, 'archery') ? 2 : 0 },
    { label: 'Exhaustion', value: exhaustionPenalty(c) },
  ]);
}

export function weaponDamageBonus(c: Character, w: Weapon): number {
  return mod(c, weaponAbility(c, w)) + w.magicBonus;
}

/**
 * How many attacks one Attack action gives: Extra Attack (Barbarian, Fighter, Monk, Paladin and
 * Ranger at 5) makes it two, and the Fighter's Two and Three Extra Attacks three and four. They
 * don't add up across classes, so the best one counts. Read from the features' names, so one
 * added by hand counts too.
 */
export function attacksPerAction(c: Character): { count: number; from: string } {
  let best = { count: 1, from: '' };
  for (const f of c.features) {
    const name = f.name.trim();
    const n = /^extra attack\b/i.test(name) ? 2 : /^two extra attacks\b/i.test(name) ? 3 : /^three extra attacks\b/i.test(name) ? 4 : 1;
    if (n > best.count) best = { count: n, from: name };
  }
  return best;
}

/**
 * Your Attack action this turn, for its button: how many attacks it gives and how many are made,
 * and the Nick swing (the Light extra attack, made part of the Attack action by a Nick weapon):
 * none (no two Light weapons, or no Nick), ready, used, or off (this turn's attacks weren't with
 * a Light weapon, so it can't be made). ready: the Action is unused; partial: attacks are made
 * and some are left; used: nothing left (or the Action went on something else).
 */
export function actionAttacks(c: Character): { per: number; made: number; nick: 'none' | 'ready' | 'used' | 'off'; left: number; state: 'ready' | 'partial' | 'used' } {
  const per = attacksPerAction(c).count;
  const made = Math.min(c.turn.attacks, per);
  const lights = equippedWeapons(c).filter(isLight);
  const nickWeapon = lights.length >= 2 && lights.some(hasNick);
  const nick = !nickWeapon ? 'none' : c.turn.lightExtra ? 'used' : c.turn.attacks > 0 && !c.turn.lightWith.length ? 'off' : 'ready';
  const left = per - made + (nick === 'ready' ? 1 : 0);
  const state = !c.turn.action ? 'ready' : c.turn.attacks > 0 && left > 0 ? 'partial' : 'used';
  return { per, made, nick, left, state };
}

/**
 * Your DM's ruling that the Light property's Bonus Action swing comes after Nick's too (four
 * attacks with Extra Attack), when it's on and you have two Light weapons, one with Nick.
 */
export function lightAfterNick(c: Character): boolean {
  const lights = equippedWeapons(c).filter(isLight);
  return !!c.rulings?.lightAfterNick && lights.length >= 2 && lights.some(hasNick);
}

/** A weapon with the Light property (Dagger, Scimitar, Shortsword…), which can make the Light extra attack. */
export const isLight = (w: Weapon) => /\blight\b/i.test(w.properties);

/** Whether this weapon's mastery is Nick (the Light extra attack is then part of the Attack action, not a Bonus Action). */
export const hasNick = (w: Weapon) => /^nick$/i.test(w.mastery.trim());

/**
 * Damage bonus for the Light property's extra attack: no ability modifier unless it's negative,
 * or with the Two-Weapon Fighting style, which adds it.
 */
export function lightExtraDamageBonus(c: Character, w: Weapon): { bonus: number; addsMod: boolean; why: string } {
  const m = mod(c, weaponAbility(c, w));
  if (hasFightingStyle(c, 'two-weapon fighting')) return { bonus: m + w.magicBonus, addsMod: true, why: 'Two-Weapon Fighting adds your modifier' };
  if (m < 0) return { bonus: m + w.magicBonus, addsMod: true, why: 'a negative modifier still counts' };
  return { bonus: w.magicBonus, addsMod: false, why: `no ${ABILITY_NAMES[weaponAbility(c, w)]} modifier on its damage (Light property)` };
}

export function usesMax(c: Character, f: Feature): number | null {
  return resolveUses(c, f.usesMax);
}

export function resolveUses(c: Character, u: UsesFormula | null): number | null {
  if (u === null) return null;
  if (typeof u === 'number') return u;
  if (u === 'pb') return pb(c);
  if (u === 'level') return totalLevel(c);
  if (u.startsWith('mod:')) return Math.max(1, mod(c, u.slice(4) as Ability));
  if (u.startsWith('class:')) return c.classes.filter((k) => k.classId === u.slice(6)).reduce((a, k) => a + k.level, 0);
  return null;
}

/** 2024: carry 15 × STR lb; drag, lift or push 30 × STR lb. Tiny creatures halve, Large+ double, etc. — not modelled. */
export const carryingCapacity = (c: Character): { carry: number; push: number } => ({
  carry: c.abilities.str * 15,
  push: c.abilities.str * 30,
});

/** Long jump (running start) = STR score in feet; high jump = 3 + STR modifier feet. */
export const jump = (c: Character): { long: number; high: number } => ({
  long: c.abilities.str,
  high: Math.max(0, 3 + mod(c, 'str')),
});

export const inventoryWeight = (c: Character): number =>
  Math.round(c.inventory.reduce((a, i) => a + i.qty * i.weight, 0) * 100) / 100;

export function classSummary(c: Character): string {
  return c.classes
    .map((k) => `${classById(k.classId).name}${k.subclass ? ` (${k.subclass})` : ''} ${k.level}`)
    .join(' / ');
}

export const conditionName = (id: ConditionId): string => CONDITIONS.find((k) => k.id === id)?.name ?? id;

/** Anything with conditions: a character, or a companion. */
type Conditioned = Pick<Character, 'conditions'>;

export const has = (c: Conditioned, id: ConditionId): boolean => c.conditions.includes(id);

/** Which incapacitating condition stops you taking actions, if any. */
export function incapacitatedBy(c: Conditioned): string | null {
  const k = c.conditions.find((x) => INCAPACITATING.includes(x));
  return k ? conditionName(k) : null;
}

export type TestKind =
  | { type: 'attack' }
  | { type: 'check'; ability: Ability }
  | { type: 'save'; ability: Ability }
  | { type: 'initiative' };

export interface RollMode {
  adv: string[];
  dis: string[];
  /** A save you fail without rolling, and why. */
  autoFail: string | null;
}

/**
 * Advantage, Disadvantage and automatic failures your conditions impose on a d20 test.
 * Only effects the rules apply unconditionally to your own rolls are automated; anything
 * that depends on the attacker or the situation stays a reminder.
 */
export function rollMode(c: Conditioned, kind: TestKind): RollMode {
  const adv: string[] = [];
  const dis: string[] = [];
  let autoFail: string | null = null;
  const on = (id: ConditionId) => has(c, id);
  if (kind.type === 'attack') {
    for (const id of ['blinded', 'poisoned', 'prone', 'restrained'] as const) if (on(id)) dis.push(conditionName(id));
    if (on('frightened')) dis.push('Frightened (source in sight)');
    if (on('invisible')) adv.push('Invisible');
  } else if (kind.type === 'check') {
    if (on('poisoned')) dis.push('Poisoned');
    if (on('frightened')) dis.push('Frightened (source in sight)');
  } else if (kind.type === 'save') {
    if (kind.ability === 'str' || kind.ability === 'dex') {
      const k = c.conditions.find((x) => ['paralyzed', 'petrified', 'stunned', 'unconscious'].includes(x));
      if (k) autoFail = conditionName(k);
    }
    if (kind.ability === 'dex' && on('restrained')) dis.push('Restrained');
  } else {
    if (on('invisible')) adv.push('Invisible');
    if (incapacitatedBy(c)) dis.push(incapacitatedBy(c)!);
    if (on('poisoned')) dis.push('Poisoned');
    if (on('frightened')) dis.push('Frightened (source in sight)');
  }
  return { adv, dis, autoFail };
}

/** Dice or flat bonuses from effects like Bless, appended to a d20 roll ("+1d4-1d4"). */
export function effectDice(c: Character, kind: TestKind): { expr: string; names: string[] } {
  const applies = (e: Character['effects'][number]) =>
    kind.type === 'attack' ? e.attacks : kind.type === 'save' ? e.saves : e.checks; // initiative is a Dexterity check
  const parts: string[] = [];
  const names: string[] = [];
  for (const e of c.effects) {
    const b = e.bonus.trim().replace(/\s+/g, '');
    if (!b || !applies(e)) continue;
    parts.push(/^[+-]/.test(b) ? b : `+${b}`);
    names.push(e.name);
  }
  return { expr: parts.join(''), names };
}
