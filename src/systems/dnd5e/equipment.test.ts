// What you have on: weapons in hand or put away, armor worn, items worn and attuned (their
// bonuses counted only then), and the magic weapons and items you make.
import { describe, expect, it } from 'vitest';
import { buildAnaurys } from './anaurys';
import { turnPlan } from './attackoptions';
import { ATTUNE_MAX, applySpec, attuned, baseOf, blankSpec, bonusesFromText, editTarget, holdWeapon, kindOfCategory, linkWeapon, makeItem, otherMagic, specOf, wear, wearing, type EditRef, type MakeSpec } from './equipment';
import { blankCharacter, blankWeapon, normalizeCharacter, type Character } from './model';
import { armorClass, equippedWeapons, savingThrow, spellAttack } from './rules';
import classes from './srd/classes.json';
import creatures from './srd/creatures.json';
import feats from './srd/feats.json';
import items from './srd/items.json';
import spells from './srd/spells.json';
import subclasses from './srd/subclasses.json';
import type { Catalog } from './srd';

const cat = { classes, subclasses, feats, spells, creatures, items } as unknown as Catalog;
const text = (name: string) => (items as { name: string; text: string }[]).find((i) => i.name.startsWith(name))!.text;

describe('what an item is, and what it adds while worn', () => {
  it('reads its kind from its category', () => {
    expect(['Ring', 'Wondrous item', 'Wand', 'Staff', 'Potion', 'Armor', 'Shield', 'Weapon'].map(kindOfCategory)).toEqual(['worn', 'worn', 'worn', 'worn', 'gear', 'armor', 'shield', 'weapon']);
  });

  it('reads the SRD’s bonuses: a Ring of Protection, Bracers of Defense, a Wand of the War Mage', () => {
    expect(bonusesFromText(text('Ring of Protection'))).toEqual({ ac: 1, saves: 1 });
    expect(bonusesFromText(text('Cloak of Protection'))).toEqual({ ac: 1, saves: 1 });
    expect(bonusesFromText(text('Bracers of Defense'))).toEqual({ acNoArmor: 2 });
    expect(bonusesFromText(text('Wand of the War Mage'), 'Wand of the War Mage +2')).toEqual({ spellAttack: 2 });
    expect(bonusesFromText('A pleasant smell.')).toBeNull();
  });
});

describe('making and wearing', () => {
  it('a ring of protection you make adds to AC and saves only while worn and attuned', () => {
    const c = blankCharacter();
    const ac = armorClass(c).total;
    const save = savingThrow(c, 'dex').total;
    const id = makeItem(c, { ...blankSpec(), name: 'Ring of Protection', kind: 'worn', category: 'Ring', attunement: true, bonuses: { ac: 1, saves: 1 }, equip: true });
    const ring = c.inventory.find((i) => i.id === id)!;
    expect(ring).toMatchObject({ kind: 'worn', equipped: true, attuned: true, bonuses: { ac: 1, saves: 1 } });
    expect(armorClass(c).total).toBe(ac + 1);
    expect(savingThrow(c, 'dex').total).toBe(save + 1);
    ring.attuned = false;
    expect(armorClass(c).total).toBe(ac);
    ring.attuned = true;
    ring.equipped = false;
    expect(armorClass(c).total).toBe(ac);
    expect(attuned(c)).toHaveLength(1);
    expect(ATTUNE_MAX).toBe(3);
  });

  it('a weapon you make goes in Attacks and the inventory, linked, with its look', () => {
    const c = blankCharacter();
    const id = makeItem(c, { ...blankSpec(), name: 'Frostbite', kind: 'weapon', base: 'Rapier', bonus: 2, extraDice: '1d6', extraType: 'cold', look: { element: 'cold', shape: 'touch' } });
    const item = c.inventory.find((i) => i.id === id)!;
    const w = c.weapons.find((x) => x.id === item.weaponId)!;
    expect(w).toMatchObject({ name: 'Frostbite', magicBonus: 2, finesse: true, mastery: 'Vex', equipped: true, fx: { element: 'cold', shape: 'touch' } });
    expect(w.damage).toEqual([
      { dice: '1d8', type: 'piercing' },
      { dice: '1d6', type: 'cold' },
    ]);
    expect(item).toMatchObject({ kind: 'weapon', equipped: true });
  });

  it('armor you make is worn (your AC from it), and comes off again', () => {
    const c = blankCharacter();
    const id = makeItem(c, { ...blankSpec(), name: 'Mithral Plate', kind: 'armor', base: 'Plate', bonus: 1, equip: true });
    const plate = c.inventory.find((i) => i.id === id)!;
    expect(c.armor).toMatchObject({ armorId: 'plate', magicBonus: 1 });
    expect(wearing(c, plate)).toBe(true);
    expect(armorClass(c).total).toBe(19);
    wear(c, id, false);
    expect(c.armor.armorId).toBe('none');
    expect(plate.equipped).toBe(false);
  });

  it('Bracers of Defense count only with no armor and no shield', () => {
    const c = blankCharacter();
    makeItem(c, { ...blankSpec(), name: 'Bracers of Defense', kind: 'worn', attunement: true, bonuses: { acNoArmor: 2 }, equip: true });
    const bare = armorClass(c).total;
    c.armor.shield = true;
    expect(armorClass(c).total).toBe(bare); // +2 for the shield, the bracers' +2 gone
  });
});

describe('weapons in hand', () => {
  it('putting a scimitar away takes it off your attacks, and the Nick swing with it', () => {
    const c = buildAnaurys(cat);
    expect(turnPlan(c).light).toBe('nick');
    const off = c.weapons.find((w) => /off hand/i.test(w.name))!;
    holdWeapon(c, off.id, false);
    expect(equippedWeapons(c).some((w) => w.id === off.id)).toBe(false);
    expect(turnPlan(c).light).toBe('none');
    holdWeapon(c, off.id, true);
    expect(turnPlan(c).light).toBe('nick');
  });

  it('keeps what’s on you through a save', () => {
    const c = blankCharacter();
    makeItem(c, { ...blankSpec(), name: 'Ring of Protection', kind: 'worn', attunement: true, bonuses: { ac: 1, saves: 1 }, equip: true });
    makeItem(c, { ...blankSpec(), name: 'Frostbite', kind: 'weapon', base: 'Rapier', equip: false, look: { element: 'cold' } });
    const again = normalizeCharacter(JSON.parse(JSON.stringify(c)));
    expect(again.inventory[0]).toMatchObject({ kind: 'worn', equipped: true, attuned: true, attunement: true, bonuses: { ac: 1, saves: 1 } });
    expect(again.weapons[0]).toMatchObject({ equipped: false, fx: { element: 'cold' } });
    expect(spellAttack(again).total).toBe(spellAttack(c).total);
  });
});

describe('editing what you made', () => {
  const edit = (c: Character, ref: EditRef, p: Partial<MakeSpec>) => applySpec(c, ref, { ...specOf(editTarget(c, ref)), ...p });

  it('a weapon you made: its name, +N, extra damage and look change in Attacks and the inventory', () => {
    const c = blankCharacter();
    const id = makeItem(c, { ...blankSpec(), name: 'Frostbite', kind: 'weapon', base: 'Rapier', bonus: 1, extraDice: '1d6', extraType: 'cold', description: 'Cold to the touch.' });
    const ref = { itemId: id };
    expect(specOf(editTarget(c, ref))).toMatchObject({ name: 'Frostbite', kind: 'weapon', base: 'Rapier', bonus: 1, extraDice: '1d6', extraType: 'cold', description: 'Cold to the touch.' });
    edit(c, ref, { name: 'Winter’s Bite', bonus: 2, extraDice: '2d6', look: { element: 'cold', shape: 'ray' } });
    const item = c.inventory.find((i) => i.id === id)!;
    const w = c.weapons.find((x) => x.id === item.weaponId)!;
    expect(item.name).toBe('Winter’s Bite');
    expect(w).toMatchObject({ name: 'Winter’s Bite', magicBonus: 2, fx: { element: 'cold', shape: 'ray' } });
    expect(w.damage).toEqual([
      { dice: '1d8', type: 'piercing' },
      { dice: '2d6', type: 'cold' },
    ]);
    edit(c, ref, { extraDice: '', description: 'Now plain.' });
    expect(w.damage).toEqual([{ dice: '1d8', type: 'piercing' }]);
    expect(w.notes).toBe('Now plain.');
    expect(item.description).toBe('Now plain.');
  });

  it('remade from another weapon: its dice and properties follow', () => {
    const c = blankCharacter();
    const id = makeItem(c, { ...blankSpec(), name: 'Frostbite', kind: 'weapon', base: 'Rapier' });
    edit(c, { itemId: id }, { base: 'Longsword' });
    const w = c.weapons[0];
    expect(w).toMatchObject({ base: 'Longsword', finesse: false, mastery: 'Sap', damage: [{ dice: '1d8', type: 'slashing' }] });
  });

  it('armor you wear: a new +N is on you at once; a +1 shield adds its +1', () => {
    const c = blankCharacter();
    const plate = makeItem(c, { ...blankSpec(), name: 'Plate of Ages', kind: 'armor', base: 'Plate', bonus: 1, equip: true });
    expect(armorClass(c).total).toBe(19);
    edit(c, { itemId: plate }, { bonus: 2 });
    expect(c.armor.magicBonus).toBe(2);
    expect(armorClass(c).total).toBe(20);
    makeItem(c, { ...blankSpec(), name: 'Shield +1', kind: 'shield', bonus: 1, equip: true });
    expect(armorClass(c).total).toBe(23);
  });

  it('no longer needing attunement ends it; something carried can become worn', () => {
    const c = blankCharacter();
    const id = makeItem(c, { ...blankSpec(), name: 'Lucky Coin', kind: 'gear', equip: true });
    expect(otherMagic(c).map((i) => i.name)).toEqual(['Lucky Coin']);
    edit(c, { itemId: id }, { kind: 'worn', attunement: true, bonuses: { saves: 1 } });
    const coin = c.inventory[0];
    coin.attuned = true;
    expect(otherMagic(c)).toHaveLength(0);
    expect(attuned(c)).toHaveLength(1);
    edit(c, { itemId: id }, { attunement: false });
    expect(coin).toMatchObject({ attunement: false, attuned: false, kind: 'worn', bonuses: { saves: 1 } });
    expect(attuned(c)).toHaveLength(0);
  });
});

describe('weapons from Attacks, given their inventory entry', () => {
  it('the bow uses its own entry; the scimitars split their stack of two', () => {
    const c = buildAnaurys(cat);
    const bow = c.weapons.find((w) => w.name === 'Dragon Wing Shortbow')!;
    expect(specOf(editTarget(c, { weaponId: bow.id }))).toMatchObject({ base: 'Shortbow', description: expect.stringContaining('Fizban') });
    const bowItem = linkWeapon(c, bow.id)!;
    expect(c.inventory.find((i) => i.id === bowItem)).toMatchObject({ name: 'Dragon Wing Shortbow', weaponId: bow.id, kind: 'weapon', qty: 1 });
    const main = c.weapons.find((w) => w.name === 'Scimitar')!;
    const off = c.weapons.find((w) => w.name === 'Scimitar (off hand)')!;
    const stack = linkWeapon(c, main.id)!;
    expect(c.inventory.find((i) => i.id === stack)).toMatchObject({ name: 'Scimitar', qty: 2, weaponId: main.id });
    const offItem = linkWeapon(c, off.id)!;
    expect(c.inventory.find((i) => i.id === stack)!.qty).toBe(1);
    expect(c.inventory.find((i) => i.id === offItem)).toMatchObject({ name: 'Scimitar (off hand)', qty: 1, weight: 3, weaponId: off.id });
    expect(linkWeapon(c, off.id)).toBe(offItem);
    // Renaming the off-hand weapon keeps the "Scimitar" entry's name.
    applySpec(c, { weaponId: main.id }, { ...specOf(editTarget(c, { weaponId: main.id })), name: 'Scimitar of Speed' });
    expect(c.weapons.find((w) => w.id === main.id)!.name).toBe('Scimitar of Speed');
    expect(c.inventory.find((i) => i.id === stack)!.name).toBe('Scimitar of Speed');
  });

  it('a new entry when there’s none by its name', () => {
    const c = blankCharacter();
    const w = blankWeapon({ name: 'Glaive of Ruin', damage: [{ dice: '1d10', type: 'slashing' }] });
    c.weapons.push(w);
    const id = linkWeapon(c, w.id)!;
    expect(c.inventory.find((i) => i.id === id)).toMatchObject({ name: 'Glaive of Ruin', qty: 1, weaponId: w.id, kind: 'weapon', equipped: true });
  });

  it('tells a weapon’s base by its name, its dice, or not at all', () => {
    const w = (name: string, dice: string, type: 'slashing' | 'piercing', finesse = false) => blankWeapon({ name, damage: [{ dice, type }], finesse });
    expect(baseOf(w('Scimitar (off hand)', '1d6', 'slashing', true))).toBe('Scimitar');
    expect(baseOf(w('Needle', '1d8', 'piercing', true))).toBe('Rapier');
    expect(baseOf(w('Old Faithful', '1d8', 'slashing'))).toBe('');
  });
});
