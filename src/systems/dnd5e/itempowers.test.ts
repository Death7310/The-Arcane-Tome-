// Items that do things: charges, spells cast from them, saves, heals, extra damage while on or
// on a hit, read from the SRD 5.2.1's own magic items, spent, and recharged.
import { describe, expect, it } from 'vitest';
import { pageLines, type Run } from '../../import/extract';
import { activeDamage, activeItems, blockedBy, chargesLine, costAt, hitPowers, readItemPowers, rechargeItems, spendPower, stripConditional, topLevel, withPowers } from './itempowers';
import { inventoryFromResolved, resolveItem, weaponFromResolved } from './items';
import { blankCharacter, blankWeapon, normalizeCharacter, readItem, uid, type Character, type Item } from './model';
import items from './srd/items.json';
import spells from './srd/spells.json';
import type { ItemDef } from './srd';

const defs = items as unknown as ItemDef[];
const def = (name: string) => defs.find((d) => d.name.startsWith(name))!;
const spellLevel = (n: string) => spells.find((s) => s.name.toLowerCase() === n.toLowerCase())?.level;
const read = (name: string) => readItemPowers(def(name).text, { name, category: def(name).category, charges: def(name).charges, spellLevel });
const carrying = (...names: string[]): Character => {
  const c = blankCharacter();
  for (const n of names) c.inventory.push({ id: uid(), ...withPowers({ name: n, qty: 1, weight: 0, notes: '', description: def(n).text }, { category: def(n).category, charges: def(n).charges, spellLevel }).item });
  return c;
};

describe('reading what an item does from its text', () => {
  it('a wand: 7 charges back 1d6 + 1 at dawn, Magic Missile for 1 to 3 charges, a level higher for each', () => {
    const r = read('Wand of Magic Missiles');
    expect(r.charges).toEqual({ max: 7, used: 0, regain: '1d6 + 1', when: 'dawn' });
    expect(r.powers).toHaveLength(1);
    expect(r.powers[0]).toMatchObject({ kind: 'spell', spell: 'Magic Missile', level: 1, cost: 1, perCharge: true, maxCost: 3 });
  });

  it('a wand with its own DC: Fireball at 3rd, save DC 15', () => {
    expect(read('Wand of Fireballs').powers[0]).toMatchObject({ spell: 'Fireball', level: 3, dc: '15', perCharge: true, maxCost: 3 });
  });

  it('a staff’s table of spells and costs', () => {
    expect(read('Staff of Healing').powers.map((p) => [p.spell, p.cost, p.perCharge, p.level])).toEqual([
      ['Cure Wounds', 1, true, 1],
      ['Lesser Restoration', 2, false, 2],
      ['Mass Cure Wounds', 5, false, 5],
    ]);
  });

  it('a javelin’s lightning bolt: a DC 13 Dexterity save for 4d6, half on a success, once until dawn', () => {
    expect(read('Javelin of Lightning').powers[0]).toMatchObject({ name: 'Lightning Bolt', kind: 'roll', save: 'dex', dc: '13', dice: '4d6', damageType: 'lightning', half: true, uses: { max: 1, when: 'dawn' } });
  });

  it('a potion: heals 2d4 + 2 as a Bonus Action and is used up', () => {
    expect(read('Potion of Healing').powers[0]).toMatchObject({ name: 'Drink', rollKind: 'healing', dice: '2d4 + 2', castingTime: 'bonus', consumes: true });
  });

  it('a wand of paralysis: a DC 15 Constitution save for a charge', () => {
    expect(read('Wand of Paralysis').powers[0]).toMatchObject({ kind: 'roll', save: 'con', dc: '15', cost: 1, dice: '' });
  });

  it('weapons: Flame Tongue’s fire while ablaze (on/off), a Mace of Disruption’s against Fiends and Undead (on a hit)', () => {
    expect(read('Flame Tongue').powers[0]).toMatchObject({ kind: 'toggle', name: 'Ablaze', dice: '2d6', damageType: 'fire', castingTime: 'bonus' });
    expect(read('Mace of Disruption').powers[0]).toMatchObject({ kind: 'hit', name: 'Against Fiends and Undead', dice: '2d6', damageType: 'radiant' });
    expect(read('Frost Brand').powers).toEqual([]);
  });
});

describe('a Flame Tongue scimitar', () => {
  const r = resolveItem('Flame Tongue Scimitar', defs);
  const fresh = withPowers(inventoryFromResolved(r, defs), { category: 'Weapon', spellLevel });
  const weapon = { ...stripConditional(weaponFromResolved(r)!, fresh.conditional), id: 'w1' };

  it('doesn’t add its fire to every hit: only while it’s ablaze', () => {
    expect(weaponFromResolved(r)!.damage.map((d) => d.dice)).toEqual(['1d6', '2d6']);
    expect(weapon.damage.map((d) => d.dice)).toEqual(['1d6']);
    const c = blankCharacter();
    c.weapons.push(weapon);
    c.inventory.push({ ...fresh.item, id: 'i1', weaponId: 'w1' });
    expect(activeDamage(c, weapon)).toEqual([]);
    c.inventory[0].powers![0].active = true;
    expect(activeDamage(c, weapon).map((x) => x.power.dice)).toEqual(['2d6']);
    expect(activeDamage(c, { id: 'other' })).toEqual([]);
  });
});

describe('using and recharging', () => {
  it('a wand at 3rd level spends 3 charges; with 2 left it reaches 2nd at most', () => {
    const c = carrying('Wand of Magic Missiles');
    const wand = c.inventory[0];
    const mm = wand.powers![0];
    expect(costAt(mm, 3)).toBe(3);
    spendPower(c, wand.id, mm.id, 3);
    expect(wand.charges!.used).toBe(3);
    wand.charges!.used = 5;
    expect(topLevel(wand, mm)).toBe(2);
    expect(blockedBy(wand, mm, 3)).toBe('3 charges needed, 2 left');
    expect(spendPower(c, wand.id, mm.id, 2).lastCharge).toBe(true);
  });

  it('a potion drunk is gone; a use until dawn is used', () => {
    const c = carrying('Potion of Healing', 'Javelin of Lightning');
    const [potion, javelin] = c.inventory;
    spendPower(c, potion.id, potion.powers![0].id);
    expect(c.inventory.some((x) => x.id === potion.id)).toBe(false);
    spendPower(c, javelin.id, javelin.powers![0].id);
    expect(blockedBy(javelin, javelin.powers![0])).toBe('used until dawn');
  });

  it('a Long Rest brings back dawn charges (rolled) and uses; a Short Rest doesn’t', () => {
    const c = carrying('Wand of Magic Missiles', 'Javelin of Lightning');
    c.inventory[0].charges!.used = 6;
    c.inventory[1].powers![0].uses!.used = 1;
    expect(rechargeItems(c, 'short', () => 4)).toEqual([]);
    expect(rechargeItems(c, 'long', () => 4)).toEqual(['Wand of Magic Missiles regains 4 charges (1d6 + 1: 4): 5 of 7.']);
    expect(c.inventory[1].powers![0].uses!.used).toBe(0);
    expect(chargesLine(c.inventory[0].charges!)).toBe('5 of 7 charges · 1d6 + 1 back at dawn');
  });

  it('offers a hit power on hits with its weapon, and lists items that do things', () => {
    const c = carrying('Mace of Disruption', 'Wand of Fireballs');
    c.inventory.push({ id: 'rope', name: 'Rope', qty: 1, weight: 5, notes: '' });
    c.inventory[0].weaponId = 'mace';
    expect(hitPowers(c, 'mace').map((x) => x.power.name)).toEqual(['Against Fiends and Undead']);
    expect(hitPowers(c, 'sword')).toEqual([]);
    expect(activeItems(c).map((x) => x.name)).toEqual(['Mace of Disruption', 'Wand of Fireballs']);
  });

  it('keeps charges and powers through a save, and reads a bad one safely', () => {
    const c = carrying('Wand of Magic Missiles');
    c.inventory[0].charges!.used = 2;
    const again = normalizeCharacter(JSON.parse(JSON.stringify(c)));
    expect(again.inventory[0].charges).toEqual({ max: 7, used: 2, regain: '1d6 + 1', when: 'dawn' });
    expect(again.inventory[0].powers![0]).toMatchObject({ kind: 'spell', spell: 'Magic Missile' });
    const odd = readItem({ name: 'Odd', charges: { max: 'x' } as unknown as Item['charges'], powers: [{ kind: 'boom', cost: -3 } as never] });
    expect(odd.charges).toBeNull();
    expect(odd.powers![0]).toMatchObject({ kind: 'roll', cost: 0 });
    expect(blankWeapon().damage.length).toBeGreaterThan(0);
  });
});

describe('a two-column page', () => {
  const run = (str: string, x: number, y: number, w = 200): Run => ({ str, x, y, w, size: 10, eol: false });
  const left = Array.from({ length: 8 }, (_, i) => run(`Left ${i + 1}`, 40, 700 - i * 14));
  const right = Array.from({ length: 8 }, (_, i) => run(`Right ${i + 1}`, 320, 700 - i * 14));

  it('listed straight across the page, reads the left column, then the right', () => {
    const across = left.flatMap((l, i) => [l, right[i]]);
    const lines = pageLines([run('Chapter Title', 150, 740, 300), ...across], 560).map((l) => l.text);
    expect(lines).toEqual(['Chapter Title', ...left.map((l) => l.str), ...right.map((r) => r.str)]);
  });

  it('listed column by column already, reads as it comes', () => {
    const lines = pageLines([...left.map((r) => ({ ...r, eol: true })), ...right.map((r) => ({ ...r, eol: true }))], 560).map((l) => l.text);
    expect(lines).toEqual([...left.map((l) => l.str), ...right.map((r) => r.str)]);
  });
});

describe('an item whose name starts with a type word', () => {
  it('keeps its name: "Rod of Embers" isn’t its type line', async () => {
    const { parseItemText } = await import('./items');
    expect(parseItemText('Rod of Embers\nRod, rare (requires attunement)\nThis rod has 5 charges.')).toMatchObject({ name: 'Rod of Embers', category: 'Rod' });
    expect(parseItemText('Potion of Healing\nPotion, common\nYou regain 2d4 + 2 Hit Points when you drink this potion.').name).toBe('Potion of Healing');
    expect(parseItemText('Wondrous item, rare\nIt hums.').name).not.toBe('Wondrous item, rare');
  });
});
