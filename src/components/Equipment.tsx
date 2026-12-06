// The Equipment page: what you have on and in hand. Your weapons in hand (put one away and it
// leaves Attacks, kept to take out again), the armor and shield you wear, items worn or held
// (attuned to three at most, their bonuses counted), and a maker for your own magic weapons and
// items, which go in your inventory too. Each weapon (and item power) can have its own look.

import { useState } from 'react';
import { useChar } from '../state/character';
import { ARMOR, DAMAGE_TYPES, WEAPONS, type DamageType } from '../systems/dnd5e/data';
import { ATTUNE_MAX, armorItems, attuned, blankSpec, holdWeapon, makeItem, wear, wearables, wearing, type MakeKind, type MakeSpec } from '../systems/dnd5e/equipment';
import { uid, type ItemBonuses, type Weapon } from '../systems/dnd5e/model';
import { armorClass, signed, weaponAttack, weaponDamageBonus } from '../systems/dnd5e/rules';
import { ItemPowersEditor } from './ItemPowers';
import { LookPicker, usualLook } from './Look';
import { Check, Dialog, NumField, Panel, SelectField, TextField } from './ui';

function WeaponRow({ w }: { w: Weapon }) {
  const { char: c, update } = useChar();
  const [open, setOpen] = useState(false);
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
            {item && ((item.powers?.length ?? 0) > 0 || item.charges) ? ' · ✦ powers' : ''}
            {w.fx?.element ? ` · looks ${w.fx.element}` : ''}
          </small>
        </span>
        <span className="row" style={{ gap: 4, flexWrap: 'nowrap' }}>
          <button type="button" className="btn small ghost" aria-expanded={open} onClick={() => setOpen((o) => !o)}>
            Look
          </button>
          <button type="button" className="btn small" onClick={() => update((d) => holdWeapon(d, w.id, !held))}>
            {held ? 'Put away' : 'Take in hand'}
          </button>
        </span>
      </div>
      {open && (
        <LookPicker
          idBase={`wl-${w.id}`}
          look={w.fx}
          usual={usualLook(w)}
          onChange={(l) =>
            update((d) => {
              const x = d.weapons.find((y) => y.id === w.id);
              if (x) x.fx = l;
            })
          }
        />
      )}
    </div>
  );
}

const MAKE_KINDS: { id: MakeKind; name: string }[] = [
  { id: 'weapon', name: 'A weapon' },
  { id: 'armor', name: 'Armor' },
  { id: 'shield', name: 'A shield' },
  { id: 'worn', name: 'Something worn or held (a ring, cloak, wand, staff…)' },
  { id: 'gear', name: 'Something else (a potion, a trinket…)' },
];
const RARITIES = ['Common', 'Uncommon', 'Rare', 'Very Rare', 'Legendary', 'Artifact'].map((r) => ({ id: r, name: r }));

/** Making your own magic weapon or item: it goes in your inventory (a weapon in Attacks too); then give it powers. */
function MakeItem({ onClose }: { onClose: () => void }) {
  const { char: c, update } = useChar();
  const [spec, setSpec] = useState<MakeSpec>(blankSpec());
  const [made, setMade] = useState<string | null>(null);
  const set = (p: Partial<MakeSpec>) => setSpec((s) => ({ ...s, ...p }));
  const setBonus = (k: keyof ItemBonuses, n: number) => setSpec((s) => ({ ...s, bonuses: { ...s.bonuses, [k]: n } }));
  const item = made ? c.inventory.find((i) => i.id === made) : undefined;
  const base = WEAPONS.find((w) => w.name === spec.base);
  return (
    <Dialog title={item ? `${item.name}: its powers` : 'Make a magic weapon or item'} onClose={onClose}>
      {!item ? (
        <div style={{ display: 'grid', gap: 10 }}>
          <div className="grid-2">
            <TextField label="Name" id="mk-name" value={spec.name} placeholder="Frostbite" onChange={(v) => set({ name: v })} />
            <SelectField
              label="It is"
              id="mk-kind"
              value={spec.kind}
              options={MAKE_KINDS}
              onChange={(v) => set({ kind: v, base: v === 'weapon' ? 'Longsword' : v === 'armor' ? 'Chain Mail' : spec.base, bonus: v === 'worn' || v === 'gear' ? 0 : spec.bonus || 1 })}
            />
            {spec.kind === 'weapon' && <SelectField label="Made from" id="mk-base" value={spec.base} options={WEAPONS.map((w) => ({ id: w.name, name: `${w.name} (${w.dice} ${w.type})` }))} onChange={(v) => set({ base: v })} />}
            {spec.kind === 'armor' && <SelectField label="Made from" id="mk-armor" value={spec.base} options={ARMOR.filter((a) => a.id !== 'none').map((a) => ({ id: a.name, name: `${a.name} (AC ${a.base})` }))} onChange={(v) => set({ base: v })} />}
            {(spec.kind === 'weapon' || spec.kind === 'armor' || spec.kind === 'shield') && (
              <SelectField
                label={spec.kind === 'weapon' ? 'Bonus to attack and damage' : 'Bonus to AC'}
                id="mk-bonus"
                value={String(spec.bonus)}
                options={[0, 1, 2, 3].map((n) => ({ id: String(n), name: n ? `+${n}` : 'None' }))}
                onChange={(v) => set({ bonus: Number(v) })}
              />
            )}
            {spec.kind === 'weapon' && (
              <>
                <TextField label="Extra damage on every hit (optional)" id="mk-extra" value={spec.extraDice} placeholder="1d6" onChange={(v) => set({ extraDice: v })} />
                {spec.extraDice.trim() && (
                  <SelectField
                    label="Its type"
                    id="mk-extra-type"
                    value={spec.extraType}
                    options={[{ id: '', name: `${base?.type ?? 'The weapon’s'} (same)` }, ...DAMAGE_TYPES.map((d) => ({ id: d as string, name: d.charAt(0).toUpperCase() + d.slice(1) }))]}
                    onChange={(v) => set({ extraType: v as DamageType | '' })}
                  />
                )}
              </>
            )}
            {spec.kind === 'worn' && (
              <SelectField
                label="Kind"
                id="mk-cat"
                value={spec.category}
                options={['Wondrous item', 'Ring', 'Wand', 'Staff', 'Rod', 'Amulet', 'Cloak'].map((x) => ({ id: x, name: x }))}
                onChange={(v) => set({ category: v })}
              />
            )}
            <SelectField label="Rarity" id="mk-rarity" value={spec.rarity} options={RARITIES} onChange={(v) => set({ rarity: v })} />
            <Check label="Requires attunement" id="mk-att" checked={spec.attunement} onChange={(b) => set({ attunement: b })} />
            <Check label={spec.kind === 'weapon' ? 'In hand now' : spec.kind === 'gear' ? 'Carried' : 'Worn now'} id="mk-eq" checked={spec.equip} onChange={(b) => set({ equip: b })} />
          </div>
          {spec.kind !== 'gear' && (
            <>
              <h4 style={{ margin: 0 }}>While {spec.kind === 'weapon' ? 'held' : 'worn'}{spec.attunement ? ' and attuned' : ''}, it adds (optional)</h4>
              <div className="grid-auto" style={{ gridTemplateColumns: 'repeat(4, minmax(0, 1fr))', gap: 6 }}>
                <NumField label="AC" id="mk-b-ac" value={spec.bonuses.ac ?? 0} min={-5} max={5} onChange={(n) => setBonus('ac', n)} />
                <NumField label="Saves" id="mk-b-sv" value={spec.bonuses.saves ?? 0} min={-5} max={5} onChange={(n) => setBonus('saves', n)} />
                <NumField label="Spell attack" id="mk-b-sa" value={spec.bonuses.spellAttack ?? 0} min={-5} max={5} onChange={(n) => setBonus('spellAttack', n)} />
                <NumField label="Spell DC" id="mk-b-dc" value={spec.bonuses.spellDc ?? 0} min={-5} max={5} onChange={(n) => setBonus('spellDc', n)} />
              </div>
            </>
          )}
          <div className="grid-2">
            <NumField label="Charges (0: none)" id="mk-ch" value={spec.charges} min={0} max={50} onChange={(n) => set({ charges: n })} />
            {spec.charges > 0 && <TextField label="Comes back (dice, a number, or all)" id="mk-back" value={spec.regain} onChange={(v) => set({ regain: v })} />}
            {spec.charges > 0 && (
              <SelectField
                label="When"
                id="mk-when"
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
          {spec.kind === 'weapon' && base && <LookPicker idBase="mk-look" look={spec.look} usual={usualLook({ damage: [{ dice: base.dice, type: base.type }], ranged: base.ranged })} onChange={(l) => set({ look: l ?? {} })} />}
          <TextField label="What it does (its description)" id="mk-desc" multiline value={spec.description} onChange={(v) => set({ description: v })} />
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
            {item.name} is in your inventory{item.weaponId ? ' and in Attacks' : ''}. Give it powers here (or later from Inventory, ▸ → Charges and powers); they’re buttons in Items &amp; powers.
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

/** The Equipment page's main panel. */
export function EquipmentPanel() {
  const { char: c, update } = useChar();
  const [making, setMaking] = useState(false);
  const held = c.weapons.filter((w) => w.equipped !== false);
  const away = c.weapons.filter((w) => w.equipped === false);
  const armors = armorItems(c);
  const worn = wearables(c);
  const tuned = attuned(c).length;
  const armorName = ARMOR.find((a) => a.id === c.armor.armorId)?.name ?? 'No armor';
  const bonusText = (b: ItemBonuses | null | undefined) =>
    b ? Object.entries(b).map(([k, v]) => `${signed(v as number)} ${{ ac: 'AC', acNoArmor: 'AC without armor or shield', saves: 'saves', spellAttack: 'spell attack', spellDc: 'spell DC' }[k as keyof ItemBonuses]}`).join(', ') : '';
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
        <WeaponRow key={w.id} w={w} />
      ))}
      {away.length > 0 && (
        <>
          <h3>Put away</h3>
          <p className="hint" style={{ marginTop: 0 }}>Carried but not in hand: not in Attacks until you take it out.</p>
          {away.map((w) => (
            <WeaponRow key={w.id} w={w} />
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
          <div key={i.id} className="row item" style={{ padding: '6px 10px', justifyContent: 'space-between' }}>
            <span>
              <b>{i.name}</b> <small className="hint">{i.wear!.shield ? 'Shield' : (ARMOR.find((a) => a.id === i.wear!.armorId)?.name ?? 'Armor')}{i.wear!.magicBonus ? ` +${i.wear!.magicBonus}` : ''}</small>
            </span>
            <button type="button" className="btn small" onClick={() => update((d) => wear(d, i.id, !on))}>
              {on ? 'Take off' : 'Wear'}
            </button>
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
          <span>
            <b>{i.name}</b>{' '}
            <small className="hint">{[i.rarity, i.attunement ? 'requires attunement' : '', bonusText(i.bonuses)].filter(Boolean).join(' · ')}</small>
          </span>
          <span className="row">
            <Check
              label="Worn / held"
              id={`eq-on-${i.id}`}
              checked={!!i.equipped}
              onChange={(b) =>
                update((d) => {
                  const x = d.inventory.find((y) => y.id === i.id);
                  if (x) x.equipped = b;
                })
              }
            />
            {i.attunement && (
              <Check
                label="Attuned"
                id={`eq-att-${i.id}`}
                checked={!!i.attuned}
                onChange={(b) =>
                  update((d) => {
                    const x = d.inventory.find((y) => y.id === i.id);
                    if (x) x.attuned = b;
                  })
                }
              />
            )}
            {i.bonuses && i.attunement && !i.attuned && <span className="hint">its bonuses count once you’re attuned</span>}
            {i.bonuses && !i.equipped && <span className="hint">its bonuses count while it’s worn</span>}
          </span>
        </div>
      ))}
      <p className="hint" style={{ marginBottom: 0 }}>Everything here is in your inventory too. Magic items’ powers are buttons in Items &amp; powers.</p>
      {making && <MakeItem onClose={() => setMaking(false)} />}
    </Panel>
  );
}
