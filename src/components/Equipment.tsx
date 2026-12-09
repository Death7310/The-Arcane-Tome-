// The Equipment page: what you have on and in hand. Your weapons in hand (put one away and it
// leaves Attacks, kept to take out again), the armor and shield you wear, items worn or held
// (attuned to three at most, their bonuses counted), magic items carried, and a maker for your own
// magic weapons and items, which go in your inventory too. Each can be edited after it's made (its
// powers and charges too), its charges spent and refilled here, and each weapon given its own look.

import { useState } from 'react';
import { useChar } from '../state/character';
import { ARMOR, DAMAGE_TYPES, WEAPONS, type DamageType } from '../systems/dnd5e/data';
import {
  ATTUNE_MAX,
  applySpec,
  armorItems,
  attuned,
  blankSpec,
  editTarget,
  holdWeapon,
  linkCandidate,
  linkWeapon,
  makeItem,
  otherMagic,
  specOf,
  wear,
  wearables,
  wearing,
  type EditRef,
  type MakeKind,
  type MakeSpec,
} from '../systems/dnd5e/equipment';
import { uid, type Item, type ItemBonuses, type Weapon } from '../systems/dnd5e/model';
import { armorClass, signed, weaponAttack, weaponDamageBonus } from '../systems/dnd5e/rules';
import { ChargesRow, ItemPowersEditor } from './ItemPowers';
import { LookPicker, usualLook } from './Look';
import { Check, Dialog, NumField, Panel, SelectField, TextField } from './ui';

const MAKE_KINDS: { id: MakeKind; name: string }[] = [
  { id: 'weapon', name: 'A weapon' },
  { id: 'armor', name: 'Armor' },
  { id: 'shield', name: 'A shield' },
  { id: 'worn', name: 'Something worn or held (a ring, cloak, wand, staff…)' },
  { id: 'gear', name: 'Something else (a potion, a trinket…)' },
];
const RARITIES = [{ id: '', name: 'Not set' }, ...['Common', 'Uncommon', 'Rare', 'Very Rare', 'Legendary', 'Artifact'].map((r) => ({ id: r, name: r }))];
const KIND_NAMES: Record<MakeKind, string> = { weapon: 'a weapon', armor: 'armor', shield: 'a shield', worn: 'worn or held', gear: 'carried' };

const bonusText = (b: ItemBonuses | null | undefined) =>
  b ? Object.entries(b).map(([k, v]) => `${signed(v as number)} ${{ ac: 'AC', acNoArmor: 'AC without armor or shield', saves: 'saves', spellAttack: 'spell attack', spellDc: 'spell DC' }[k as keyof ItemBonuses]}`).join(', ') : '';

/** Whether an item does things (charges or powers), for a ✦ by its name. */
const hasPowers = (i: Item | undefined) => !!i && ((i.powers?.length ?? 0) > 0 || !!i.charges);

/**
 * A magic weapon's or item's details, to make it or to edit it: name, what it's made from, its +N,
 * extra damage, rarity, attunement, what it adds while worn, its look and description. Making it
 * also sets its charges and whether it's on you now; once made, those are edited on the item.
 */
function ItemFields({ spec, set, mode, idBase, usual }: { spec: MakeSpec; set: (p: Partial<MakeSpec>) => void; mode: 'make' | 'edit'; idBase: string; usual?: ReturnType<typeof usualLook> }) {
  const id = (k: string) => `${idBase}-${k}`;
  const making = mode === 'make';
  const base = WEAPONS.find((w) => w.name === spec.base);
  const setBonus = (k: keyof ItemBonuses, n: number) => set({ bonuses: { ...spec.bonuses, [k]: n } });
  // Once made, a weapon stays a weapon and armor armor; something worn can become carried and back.
  const kinds = making ? MAKE_KINDS : MAKE_KINDS.filter((k) => (spec.kind === 'worn' || spec.kind === 'gear' ? k.id === 'worn' || k.id === 'gear' : k.id === spec.kind));
  return (
    <div style={{ display: 'grid', gap: 10 }}>
      <div className="grid-2">
        <TextField label="Name" id={id('name')} value={spec.name} placeholder="Frostbite" onChange={(v) => set({ name: v })} />
        {kinds.length > 1 ? (
          <SelectField
            label="It is"
            id={id('kind')}
            value={spec.kind}
            options={kinds}
            onChange={(v) => set({ kind: v, ...(making ? { base: v === 'weapon' ? 'Longsword' : v === 'armor' ? 'Chain Mail' : spec.base, bonus: v === 'worn' || v === 'gear' ? 0 : spec.bonus || 1 } : {}) })}
          />
        ) : (
          <p className="hint" style={{ margin: 0, alignSelf: 'end' }}>It’s {KIND_NAMES[spec.kind]}.</p>
        )}
        {spec.kind === 'weapon' && (
          <SelectField
            label="Made from"
            id={id('base')}
            value={spec.base}
            options={[...(spec.base ? [] : [{ id: '', name: 'As it is (its own dice)' }]), ...WEAPONS.map((w) => ({ id: w.name, name: `${w.name} (${w.dice} ${w.type})` }))]}
            onChange={(v) => set({ base: v })}
          />
        )}
        {spec.kind === 'armor' && (
          <SelectField label="Made from" id={id('armor')} value={spec.base} options={ARMOR.filter((a) => a.id !== 'none').map((a) => ({ id: a.name, name: `${a.name} (AC ${a.base})` }))} onChange={(v) => set({ base: v })} />
        )}
        {(spec.kind === 'weapon' || spec.kind === 'armor' || spec.kind === 'shield') && (
          <SelectField
            label={spec.kind === 'weapon' ? 'Bonus to attack and damage' : 'Bonus to AC'}
            id={id('bonus')}
            value={String(spec.bonus)}
            options={[0, 1, 2, 3].map((n) => ({ id: String(n), name: n ? `+${n}` : 'None' }))}
            onChange={(v) => set({ bonus: Number(v) })}
          />
        )}
        {spec.kind === 'weapon' && (
          <>
            <TextField label="Extra damage on every hit (optional)" id={id('extra')} value={spec.extraDice} placeholder="1d6" onChange={(v) => set({ extraDice: v })} />
            {spec.extraDice.trim() && (
              <SelectField
                label="Its type"
                id={id('extra-type')}
                value={spec.extraType}
                options={[{ id: '', name: `${base?.type ?? 'The weapon’s'} (same)` }, ...DAMAGE_TYPES.map((d) => ({ id: d as string, name: d.charAt(0).toUpperCase() + d.slice(1) }))]}
                onChange={(v) => set({ extraType: v as DamageType | '' })}
              />
            )}
          </>
        )}
        {making && spec.kind === 'worn' && (
          <SelectField
            label="Kind"
            id={id('cat')}
            value={spec.category}
            options={['Wondrous item', 'Ring', 'Wand', 'Staff', 'Rod', 'Amulet', 'Cloak'].map((x) => ({ id: x, name: x }))}
            onChange={(v) => set({ category: v })}
          />
        )}
        <SelectField label="Rarity" id={id('rarity')} value={spec.rarity} options={RARITIES} onChange={(v) => set({ rarity: v })} />
        <Check label="Requires attunement" id={id('att')} checked={spec.attunement} onChange={(b) => set({ attunement: b })} />
        {making && <Check label={spec.kind === 'weapon' ? 'In hand now' : spec.kind === 'gear' ? 'Carried' : 'Worn now'} id={id('eq')} checked={spec.equip} onChange={(b) => set({ equip: b })} />}
      </div>
      {spec.kind !== 'gear' && (
        <>
          <h4 style={{ margin: 0 }}>
            While {spec.kind === 'weapon' ? 'held' : 'worn'}
            {spec.attunement ? ' and attuned' : ''}, it adds (optional)
          </h4>
          <div className="grid-auto" style={{ gridTemplateColumns: 'repeat(4, minmax(0, 1fr))', gap: 6 }}>
            <NumField label="AC" id={id('b-ac')} value={spec.bonuses.ac ?? 0} min={-5} max={5} onChange={(n) => setBonus('ac', n)} />
            <NumField label="Saves" id={id('b-sv')} value={spec.bonuses.saves ?? 0} min={-5} max={5} onChange={(n) => setBonus('saves', n)} />
            <NumField label="Spell attack" id={id('b-sa')} value={spec.bonuses.spellAttack ?? 0} min={-5} max={5} onChange={(n) => setBonus('spellAttack', n)} />
            <NumField label="Spell DC" id={id('b-dc')} value={spec.bonuses.spellDc ?? 0} min={-5} max={5} onChange={(n) => setBonus('spellDc', n)} />
          </div>
        </>
      )}
      {making && (
        <div className="grid-2">
          <NumField label="Charges (0: none)" id={id('ch')} value={spec.charges} min={0} max={99} onChange={(n) => set({ charges: n })} />
          {spec.charges > 0 && <TextField label="Comes back (dice, a number, or all)" id={id('back')} value={spec.regain} onChange={(v) => set({ regain: v })} />}
          {spec.charges > 0 && (
            <SelectField
              label="When"
              id={id('when')}
              value={spec.when}
              options={[
                { id: 'dawn', name: 'At dawn (and on a Long Rest)' },
                { id: 'long', name: 'On a Long Rest' },
                { id: 'short', name: 'On a Short or Long Rest' },
                { id: 'none', name: 'Never' },
              ]}
              onChange={(v) => set({ when: v })}
            />
          )}
        </div>
      )}
      {spec.kind === 'weapon' && (
        <LookPicker idBase={id('look')} look={spec.look} usual={base ? usualLook({ damage: [{ dice: base.dice, type: base.type }], ranged: base.ranged }) : (usual ?? usualLook({ damage: [], ranged: false }))} onChange={(l) => set({ look: l ?? {} })} />
      )}
      <TextField label="What it does (its description)" id={id('desc')} multiline value={spec.description} onChange={(v) => set({ description: v })} />
    </div>
  );
}

/** Making your own magic weapon or item: it goes in your inventory (a weapon in Attacks too); then give it powers. */
function MakeItem({ onClose }: { onClose: () => void }) {
  const { char: c, update } = useChar();
  const [spec, setSpec] = useState<MakeSpec>(blankSpec());
  const [made, setMade] = useState<string | null>(null);
  const item = made ? c.inventory.find((i) => i.id === made) : undefined;
  return (
    <Dialog title={item ? `${item.name}: its powers` : 'Make a magic weapon or item'} onClose={onClose}>
      {!item ? (
        <div style={{ display: 'grid', gap: 10 }}>
          <ItemFields spec={spec} set={(p) => setSpec((s) => ({ ...s, ...p }))} mode="make" idBase="mk" />
          <div className="row">
            <button
              type="button"
              className="btn primary"
              disabled={!spec.name.trim()}
              onClick={() => {
                const id = uid();
                update((d) => void makeItem(d, spec, id));
                setMade(id);
              }}
            >
              Make it
            </button>
            <span className="hint">It goes in your inventory{spec.kind === 'weapon' ? ' and Attacks' : ''}; then give it powers (charges, spells, extra damage).</span>
          </div>
        </div>
      ) : (
        <div style={{ display: 'grid', gap: 10 }}>
          <p className="hint" style={{ margin: 0 }}>
            {item.name} is in your inventory{item.weaponId ? ' and in Attacks' : ''}. Give it powers here, or later with its Edit button on the Equipment page; they’re buttons in Items &amp; powers.
          </p>
          <ItemPowersEditor item={item} />
          <div className="row">
            <button type="button" className="btn primary" onClick={onClose}>
              Done
            </button>
            <button type="button" className="btn ghost" onClick={() => (setMade(null), setSpec(blankSpec()))}>
              Make another
            </button>
          </div>
        </div>
      )}
    </Dialog>
  );
}

/**
 * Editing a magic weapon or item after it's made: its details (each change saved as you make it),
 * its charges (how many it holds, how many are left, how they come back) and its powers. A weapon
 * from Attacks not in your inventory list yet gets its entry there first, to hold charges and powers.
 */
function EditItem({ target, onClose }: { target: EditRef; onClose: () => void }) {
  const { char: c, update } = useChar();
  const { item, weapon } = editTarget(c, target);
  if (!item && !weapon) return null;
  const spec = specOf({ item, weapon });
  const set = (p: Partial<MakeSpec>) => update((d) => applySpec(d, target, { ...specOf(editTarget(d, target)), ...p }));
  const cand = weapon && !item ? linkCandidate(c, weapon) : undefined;
  const split = !!cand && (!!cand.weaponId || (cand.qty > 1 && cand.name.trim().toLowerCase() !== weapon!.name.trim().toLowerCase()));
  return (
    <Dialog title={`Edit ${spec.name.trim() || 'this item'}`} onClose={onClose}>
      <div style={{ display: 'grid', gap: 12 }}>
        <ItemFields spec={spec} set={set} mode="edit" idBase={`ed-${item?.id ?? weapon!.id}`} usual={weapon ? usualLook(weapon) : undefined} />
        {item ? (
          <ItemPowersEditor item={item} />
        ) : (
          <div style={{ display: 'grid', gap: 6 }}>
            <h4 style={{ margin: 0 }}>Charges and powers</h4>
            <p className="hint" style={{ margin: 0 }}>
              {weapon!.name} is in Attacks but not in your inventory list, where an item keeps its charges and powers.
            </p>
            <div className="row">
              <button type="button" className="btn small" onClick={() => update((d) => void linkWeapon(d, weapon!.id))}>
                {!cand ? 'Add it to your inventory' : split ? `Split one off “${cand.name}” ×${cand.qty}` : `Use “${cand.name}” from your inventory`}
              </button>
            </div>
          </div>
        )}
        <p className="hint" style={{ margin: 0 }}>Changes are saved as you make them.</p>
        <div className="row">
          <button type="button" className="btn primary" onClick={onClose}>
            Done
          </button>
        </div>
      </div>
    </Dialog>
  );
}

function EditButton({ name, onEdit }: { name: string; onEdit: () => void }) {
  return (
    <button type="button" className="btn small ghost" aria-label={`Edit ${name}`} onClick={onEdit}>
      Edit
    </button>
  );
}

function WeaponRow({ w, onEdit }: { w: Weapon; onEdit: () => void }) {
  const { char: c, update } = useChar();
  const atk = weaponAttack(c, w);
  const bonus = weaponDamageBonus(c, w);
  const dmg = w.damage.map((d, i) => `${i === 0 && bonus ? `${d.dice}${signed(bonus)}` : d.dice} ${d.type}`).join(' + ');
  const item = c.inventory.find((i) => i.weaponId === w.id);
  const held = w.equipped !== false;
  return (
    <div className="item" style={{ padding: '8px 10px', display: 'grid', gap: 6 }}>
      <div className="row" style={{ justifyContent: 'space-between', flexWrap: 'nowrap' }}>
        <span>
          <b>{w.name}</b>{' '}
          <small className="hint">
            {signed(atk.total)} · {dmg}
            {hasPowers(item) ? ' · ✦ powers' : ''}
            {w.fx?.element ? ` · looks ${w.fx.element}` : ''}
          </small>
        </span>
        <span className="row" style={{ gap: 4, flexWrap: 'nowrap' }}>
          <EditButton name={w.name} onEdit={onEdit} />
          <button type="button" className="btn small" onClick={() => update((d) => holdWeapon(d, w.id, !held))}>
            {held ? 'Put away' : 'Take in hand'}
          </button>
        </span>
      </div>
      {item && <ChargesRow item={item} />}
    </div>
  );
}

/** The Equipment page's main panel. */
export function EquipmentPanel() {
  const { char: c, update } = useChar();
  const [making, setMaking] = useState(false);
  const [editing, setEditing] = useState<EditRef | null>(null);
  const held = c.weapons.filter((w) => w.equipped !== false);
  const away = c.weapons.filter((w) => w.equipped === false);
  const armors = armorItems(c);
  const worn = wearables(c);
  const carried = otherMagic(c);
  const tuned = attuned(c).length;
  const armorName = ARMOR.find((a) => a.id === c.armor.armorId)?.name ?? 'No armor';
  const setItem = (id: string, fn: (x: Item) => void) =>
    update((d) => {
      const x = d.inventory.find((y) => y.id === id);
      if (x) fn(x);
    });
  return (
    <Panel
      title="Equipment"
      tab="equipment"
      actions={
        <button type="button" className="btn small" onClick={() => setMaking(true)}>
          Make a magic item
        </button>
      }
    >
      <h3 style={{ marginTop: 0 }}>In hand</h3>
      {held.length === 0 && <p className="hint">No weapons in hand. Take one out below, add one in Attacks, or make one.</p>}
      {held.map((w) => (
        <WeaponRow key={w.id} w={w} onEdit={() => setEditing({ weaponId: w.id })} />
      ))}
      {away.length > 0 && (
        <>
          <h3>Put away</h3>
          <p className="hint" style={{ marginTop: 0 }}>Carried but not in hand: not in Attacks until you take it out.</p>
          {away.map((w) => (
            <WeaponRow key={w.id} w={w} onEdit={() => setEditing({ weaponId: w.id })} />
          ))}
        </>
      )}

      <h3>Armor</h3>
      <p className="hint" style={{ marginTop: 0 }}>
        Wearing <b>{armorName}</b>
        {c.armor.magicBonus ? ` +${c.armor.magicBonus}` : ''}
        {c.armor.shield ? ' and a shield' : ''}: AC {armorClass(c).total}.
      </p>
      {armors.map((i) => {
        const on = wearing(c, i);
        return (
          <div key={i.id} className="item" style={{ padding: '6px 10px', display: 'grid', gap: 4 }}>
            <div className="row" style={{ justifyContent: 'space-between', flexWrap: 'nowrap' }}>
              <span>
                <b>{i.name}</b>{' '}
                <small className="hint">
                  {i.wear!.shield ? 'Shield' : (ARMOR.find((a) => a.id === i.wear!.armorId)?.name ?? 'Armor')}
                  {i.wear!.magicBonus ? ` +${i.wear!.magicBonus}` : ''}
                  {hasPowers(i) ? ' · ✦ powers' : ''}
                </small>
              </span>
              <span className="row" style={{ gap: 4, flexWrap: 'nowrap' }}>
                <EditButton name={i.name} onEdit={() => setEditing({ itemId: i.id })} />
                <button type="button" className="btn small" onClick={() => update((d) => wear(d, i.id, !on))}>
                  {on ? 'Take off' : 'Wear'}
                </button>
              </span>
            </div>
            <ChargesRow item={i} />
          </div>
        );
      })}
      {!armors.length && <p className="hint">Armor from your inventory (Item list → armor) can be put on here; or pick it in Vitals.</p>}

      <h3>
        Worn and attuned{' '}
        <small className="hint">
          · attuned to {tuned} of {ATTUNE_MAX}
        </small>
      </h3>
      {tuned > ATTUNE_MAX && <p className="hint" style={{ color: 'var(--bad)' }}>That’s more than {ATTUNE_MAX}: end attunement to one.</p>}
      {worn.length === 0 && <p className="hint">Rings, cloaks, wands and other worn or held magic items show here once they’re in your inventory.</p>}
      {worn.map((i) => (
        <div key={i.id} className="item" style={{ padding: '6px 10px', display: 'grid', gap: 4 }}>
          <div className="row" style={{ justifyContent: 'space-between', flexWrap: 'nowrap' }}>
            <span>
              <b>{i.name}</b> <small className="hint">{[i.rarity, i.attunement ? 'requires attunement' : '', bonusText(i.bonuses), hasPowers(i) ? '✦ powers' : ''].filter(Boolean).join(' · ')}</small>
            </span>
            <EditButton name={i.name} onEdit={() => setEditing({ itemId: i.id })} />
          </div>
          <span className="row">
            <Check label="Worn / held" id={`eq-on-${i.id}`} checked={!!i.equipped} onChange={(b) => setItem(i.id, (x) => void (x.equipped = b))} />
            {i.attunement && <Check label="Attuned" id={`eq-att-${i.id}`} checked={!!i.attuned} onChange={(b) => setItem(i.id, (x) => void (x.attuned = b))} />}
            {i.bonuses && i.attunement && !i.attuned && <span className="hint">its bonuses count once you’re attuned</span>}
            {i.bonuses && !i.equipped && <span className="hint">its bonuses count while it’s worn</span>}
          </span>
          <ChargesRow item={i} />
        </div>
      ))}

      {carried.length > 0 && (
        <>
          <h3>Carried</h3>
          <p className="hint" style={{ marginTop: 0 }}>Magic items you carry but don’t wear or hold: potions, trinkets, anything with charges.</p>
          {carried.map((i) => (
            <div key={i.id} className="item" style={{ padding: '6px 10px', display: 'grid', gap: 4 }}>
              <div className="row" style={{ justifyContent: 'space-between', flexWrap: 'nowrap' }}>
                <span>
                  <b>{i.name}</b>
                  {i.qty > 1 ? ` ×${i.qty}` : ''} <small className="hint">{[i.rarity, bonusText(i.bonuses), hasPowers(i) ? '✦ powers' : ''].filter(Boolean).join(' · ')}</small>
                </span>
                <EditButton name={i.name} onEdit={() => setEditing({ itemId: i.id })} />
              </div>
              <ChargesRow item={i} />
            </div>
          ))}
        </>
      )}
      <p className="hint" style={{ marginBottom: 0 }}>
        Everything here is in your inventory too. Edit a magic item to change it, give it charges or add powers; its powers are buttons in Items &amp; powers.
      </p>
      {making && <MakeItem onClose={() => setMaking(false)} />}
      {editing && <EditItem target={editing} onClose={() => setEditing(null)} />}
    </Panel>
  );
}
