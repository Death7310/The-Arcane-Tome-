// Items that do things, as buttons: the Items & powers panel (each item's charges, and its
// powers to press like your attacks), the editor where an item gets its charges and powers (read
// from its text, or set by hand), and the buttons a weapon hit offers for an item's extra damage.

import { useState } from 'react';
import { useCatalog } from '../state/catalog';
import { useChar } from '../state/character';
import { ordinal, useTable, type RollEntry } from '../state/table';
import { ABILITIES, ABILITY_NAMES, DAMAGE_TYPES, type Ability } from '../systems/dnd5e/data';
import { activeItems, blockedBy, chargesLine, costAt, hitPowers, powerWeapon, readItemPowers, topLevel } from '../systems/dnd5e/itempowers';
import { blankItemPower, type Item, type ItemPower, type Recharge, type Spell } from '../systems/dnd5e/model';
import { signed } from '../systems/dnd5e/rules';
import { spellFromDef } from '../systems/dnd5e/spells';
import { Check, ConfirmButton, NumField, Panel, SelectField, TextField } from './ui';
import { evalFormula } from '../systems/dnd5e/formula';
import type { Element } from '../fx/types';
import { LookPicker } from './Look';

const WHEN: { id: Recharge; name: string }[] = [
  { id: 'dawn', name: 'At dawn (and on a Long Rest)' },
  { id: 'long', name: 'On a Long Rest' },
  { id: 'short', name: 'On a Short or Long Rest' },
  { id: 'none', name: 'Never (used up)' },
];
const KINDS: { id: ItemPower['kind']; name: string }[] = [
  { id: 'roll', name: 'A roll: attack, save, heal or dice' },
  { id: 'spell', name: 'Casts a spell' },
  { id: 'hit', name: 'Extra damage on a hit (a button on your hits)' },
  { id: 'toggle', name: 'On / off: while on, extra damage on every hit' },
];
const TIMES = [
  { id: 'action', name: 'Action' },
  { id: 'bonus', name: 'Bonus Action' },
  { id: 'reaction', name: 'Reaction' },
  { id: 'other', name: 'No action (or part of another)' },
] as const;
const TYPE_OPTIONS = [{ id: '', name: 'Its weapon’s type (or none)' }, ...DAMAGE_TYPES.map((d) => ({ id: d as string, name: d.charAt(0).toUpperCase() + d.slice(1) }))];

/** A spell an item casts: yours by that name, else the rules'. */
function useItemSpell() {
  const { char: c } = useChar();
  const cat = useCatalog();
  return (name: string): Spell | null => {
    const n = name.trim().toLowerCase();
    const mine = c.spells.find((s) => s.name.trim().toLowerCase() === n);
    if (mine) return mine;
    const def = cat?.spells.find((s) => s.name.trim().toLowerCase() === n);
    return def ? spellFromDef(def, `item-${n}`) : null;
  };
}

/** What a power does, in a few words: "DC 15 CON · 4d6 lightning", "heals 2d4 + 2", "+2d6 fire on hits". */
function powerSummary(p: ItemPower, c: Parameters<typeof evalFormula>[1]): string {
  const bits: string[] = [];
  if (p.kind === 'spell') bits.push(`${p.spell || 'a spell'}, ${ordinal(p.level)}${p.dc ? ` · DC ${p.dc}` : ''}`);
  if (p.kind === 'roll') {
    if (p.attack) bits.push(`${signed(evalFormula(p.toHit || '{SPELLATK}', c) ?? 0)} to hit`);
    if (p.save) bits.push(`DC ${evalFormula(p.dc, c) ?? '?'} ${p.save.toUpperCase()}`);
    if (p.dice) bits.push(p.rollKind === 'healing' ? `heals ${p.dice}` : `${p.dice}${p.damageType ? ` ${p.damageType}` : ''}`);
  }
  if (p.kind === 'hit' || p.kind === 'toggle') bits.push(`+${p.dice || '?'}${p.damageType ? ` ${p.damageType}` : ''} on ${p.kind === 'toggle' ? 'every hit' : 'a hit'}`);
  if (p.cost) bits.push(`${p.cost}${p.kind === 'spell' && p.perCharge ? '+' : ''} charge${p.cost === 1 && !p.perCharge ? '' : 's'}`);
  if (p.uses) bits.push(`${p.uses.max - p.uses.used}/${p.uses.max} ${p.uses.when === 'dawn' ? 'per dawn' : p.uses.when === 'long' ? 'per Long Rest' : p.uses.when === 'short' ? 'per rest' : 'uses'}`);
  if (p.castingTime === 'bonus') bits.push('Bonus Action');
  if (p.castingTime === 'reaction') bits.push('Reaction');
  if (p.consumes) bits.push('used up');
  return bits.join(' · ');
}

/** A spell power's button, with the level to cast it at when more charges raise it. */
function SpellPower({ item, p }: { item: Item; p: ItemPower }) {
  const t = useTable();
  const find = useItemSpell();
  const top = topLevel(item, p);
  const [level, setLevel] = useState(p.level);
  const at = Math.min(Math.max(level, p.level), Math.max(top, p.level));
  const spell = find(p.spell);
  const blocked = blockedBy(item, p, at);
  return (
    <span className="row item-power">
      <button
        type="button"
        className="cast"
        disabled={!spell || !!blocked}
        title={!spell ? `${p.spell} isn’t in your spells or the rules: add it to your spells` : blocked || p.text}
        onClick={(e) => spell && t.itemSpell(item, p, spell, at, e.currentTarget)}
      >
        <span>{p.name}</span>
        <small>{[`${ordinal(at)} level`, p.dc ? `DC ${p.dc}` : '', `${costAt(p, at)} charge${costAt(p, at) === 1 ? '' : 's'}`, blocked].filter(Boolean).join(' · ')}</small>
      </button>
      {p.perCharge && top > p.level && (
        <select className="input" style={{ width: 'auto' }} value={at} onChange={(e) => setLevel(Number(e.target.value))} aria-label={`${p.name}: level`}>
          {Array.from({ length: top - p.level + 1 }, (_, i) => p.level + i).map((n) => (
            <option key={n} value={n}>
              {ordinal(n)} ({costAt(p, n)} charge{costAt(p, n) === 1 ? '' : 's'})
            </option>
          ))}
        </select>
      )}
      {!spell && <span className="hint">{p.spell} isn’t in your spells or the rules.</span>}
    </span>
  );
}

/**
 * An item's charges: pips, spend one, get one back, refill them all, and (when they come back at
 * dawn) roll what dawn gives back.
 */
export function ChargesRow({ item }: { item: Item }) {
  const { update } = useChar();
  const t = useTable();
  const ch = item.charges;
  if (!ch) return null;
  const set = (fn: (x: NonNullable<Item['charges']>) => void) =>
    update((d) => {
      const x = d.inventory.find((y) => y.id === item.id);
      if (x?.charges) fn(x.charges);
    });
  return (
    <div className="row item-charges">
      <span className="pips" aria-hidden="true">
        {ch.max <= 20 && Array.from({ length: ch.max }, (_, i) => <i key={i} className={i < ch.max - ch.used ? '' : 'spent'} />)}
      </span>
      <span className="hint">{chargesLine(ch)}</span>
      <span className="row" style={{ gap: 4, flexWrap: 'nowrap' }}>
        <button type="button" className="btn small ghost icon" aria-label={`${item.name}: spend a charge`} disabled={ch.used >= ch.max} onClick={() => set((x) => void (x.used = Math.min(x.max, x.used + 1)))}>
          −
        </button>
        <button type="button" className="btn small ghost icon" aria-label={`${item.name}: get a charge back`} disabled={ch.used <= 0} onClick={() => set((x) => void (x.used = Math.max(0, x.used - 1)))}>
          +
        </button>
        <button type="button" className="btn small ghost" title="All its charges back" disabled={ch.used <= 0} onClick={() => set((x) => void (x.used = 0))}>
          Refill
        </button>
        {ch.when === 'dawn' && ch.used > 0 && (
          <button type="button" className="btn small ghost" title="Dawn without a Long Rest: roll what it regains now" onClick={() => t.itemDawn(item.id)}>
            Dawn
          </button>
        )}
      </span>
    </div>
  );
}

/** One item's card: its charges (spend, get back, refill, dawn) and its powers to press. */
function ItemCard({ item }: { item: Item }) {
  const { char: c } = useChar();
  const t = useTable();
  return (
    <div className="item-card">
      <div className="row" style={{ justifyContent: 'space-between' }}>
        <b>{item.name}</b>
        {item.qty > 1 && <span className="hint">×{item.qty}</span>}
      </div>
      <ChargesRow item={item} />
      <div className="comp-actions">
        {(item.powers ?? []).map((p) =>
          p.kind === 'spell' ? (
            <SpellPower key={p.id} item={item} p={p} />
          ) : p.kind === 'toggle' ? (
            <button key={p.id} type="button" className={`cast toggle${p.active ? ' on' : ''}`} aria-pressed={p.active} title={p.text || undefined} onClick={() => t.itemToggle(item, p)}>
              <span>
                {p.name}: {p.active ? 'On' : 'Off'}
              </span>
              <small>{powerSummary(p, c)}</small>
            </button>
          ) : p.kind === 'hit' ? (
            <span key={p.id} className="hint item-hit">
              <b>{p.name}</b>: {powerSummary(p, c)}. Offered on your hits{powerWeapon(item, p) ? ` with ${c.weapons.find((w) => w.id === powerWeapon(item, p))?.name ?? 'its weapon'}` : ''}.
            </span>
          ) : (
            <button key={p.id} type="button" className="cast" disabled={!!blockedBy(item, p)} title={blockedBy(item, p) || p.text || undefined} onClick={(e) => t.itemUse(item, p, e.currentTarget)}>
              <span>{p.name}</span>
              <small>{[powerSummary(p, c), blockedBy(item, p)].filter(Boolean).join(' · ')}</small>
            </button>
          ),
        )}
      </div>
    </div>
  );
}

/**
 * Items & powers: your items that do things (charges, powers), each power a button like an
 * attack. Give any item powers in Gear → Inventory (▸ → Charges and powers).
 */
export function ItemPowersPanel() {
  const { char: c } = useChar();
  const items = activeItems(c);
  return (
    <Panel title="Items & powers" tab="combat">
      {items.length === 0 && (
        <p className="hint" style={{ margin: 0 }}>
          Magic items with charges or powers show here, each power a button like your attacks. Add one in Gear → Inventory (the item list, or paste its stat block), or give any item
          charges and powers there (▸ → Charges and powers).
        </p>
      )}
      {items.map((it) => (
        <ItemCard key={it.id} item={it} />
      ))}
    </Panel>
  );
}

/** One power's settings. */
function PowerEditor({ p, set, weapons, remove }: { p: ItemPower; set: (fn: (x: ItemPower) => void) => void; weapons: { id: string; name: string }[]; remove: () => void }) {
  const id = (k: string) => `ip-${k}-${p.id}`;
  return (
    <div className="item" style={{ padding: 10, display: 'grid', gap: 8 }}>
      <div className="grid-2">
        <TextField label="Name" id={id('name')} value={p.name} onChange={(v) => set((x) => void (x.name = v))} />
        <SelectField label="What it does" id={id('kind')} value={p.kind} options={KINDS} onChange={(v) => set((x) => void (x.kind = v))} />
        <SelectField label="Takes" id={id('time')} value={p.castingTime} options={TIMES} onChange={(v) => set((x) => void (x.castingTime = v))} />
        <NumField label={p.kind === 'spell' && p.perCharge ? 'Charges at its lowest level' : 'Charges per use'} id={id('cost')} value={p.cost} min={0} onChange={(n) => set((x) => void (x.cost = n))} />
        {p.kind === 'spell' && (
          <>
            <TextField label="Spell" id={id('spell')} value={p.spell} placeholder="Fireball" onChange={(v) => set((x) => void (x.spell = v))} />
            <NumField label="At level" id={id('level')} value={p.level} min={0} max={9} onChange={(n) => set((x) => void (x.level = n))} />
            <TextField label="Its own save DC (blank: yours)" id={id('sdc')} value={p.dc} placeholder="15" onChange={(v) => set((x) => void (x.dc = v))} />
            <Check label="Each extra charge raises it a level" id={id('per')} checked={p.perCharge} onChange={(b) => set((x) => void (x.perCharge = b))} />
            {p.perCharge && <NumField label="Most charges at once (0: no limit)" id={id('max')} value={p.maxCost} min={0} onChange={(n) => set((x) => void (x.maxCost = n))} />}
          </>
        )}
        {p.kind === 'roll' && (
          <>
            <SelectField
              label="Roll"
              id={id('how')}
              value={p.attack ?? (p.save ? 'save' : 'dice')}
              options={[
                { id: 'dice', name: 'Just dice' },
                { id: 'melee', name: 'Melee attack roll' },
                { id: 'ranged', name: 'Ranged attack roll' },
                { id: 'save', name: 'A saving throw' },
              ]}
              onChange={(v) =>
                set((x) => {
                  x.attack = v === 'melee' || v === 'ranged' ? v : null;
                  x.save = v === 'save' ? (x.save ?? 'dex') : null;
                })
              }
            />
            {p.attack && <TextField label="To hit (number or {SPELLATK})" id={id('hit')} value={p.toHit} placeholder="{SPELLATK}" onChange={(v) => set((x) => void (x.toHit = v))} />}
            {p.save && (
              <>
                <SelectField label="Save" id={id('save')} value={p.save} options={ABILITIES.map((a) => ({ id: a, name: ABILITY_NAMES[a] }))} onChange={(v) => set((x) => void (x.save = v as Ability))} />
                <TextField label="DC (number or {SPELLDC})" id={id('dc')} value={p.dc} placeholder="15" onChange={(v) => set((x) => void (x.dc = v))} />
                <Check label="Half damage on a success" id={id('half')} checked={p.half} onChange={(b) => set((x) => void (x.half = b))} />
              </>
            )}
            <SelectField
              label="The dice are"
              id={id('rk')}
              value={p.rollKind}
              options={[
                { id: 'damage', name: 'Damage' },
                { id: 'healing', name: 'Healing' },
                { id: 'other', name: 'Something else' },
              ]}
              onChange={(v) => set((x) => void (x.rollKind = v))}
            />
          </>
        )}
        {p.kind !== 'spell' && <TextField label="Dice" id={id('dice')} value={p.dice} placeholder="2d6" onChange={(v) => set((x) => void (x.dice = v))} />}
        {p.kind !== 'spell' && p.rollKind !== 'healing' && <SelectField label="Damage type" id={id('type')} value={p.damageType} options={TYPE_OPTIONS} onChange={(v) => set((x) => void (x.damageType = v))} />}
        {(p.kind === 'hit' || p.kind === 'toggle') && (
          <SelectField label="Adds to hits with" id={id('wpn')} value={p.weaponId} options={[{ id: '', name: 'Its own weapon (or any of yours)' }, ...weapons]} onChange={(v) => set((x) => void (x.weaponId = v))} />
        )}
        <SelectField
          label="Its own uses"
          id={id('uses')}
          value={p.uses ? p.uses.when : 'unlimited'}
          options={[{ id: 'unlimited', name: 'None of its own (charges only, or any time)' }, ...WHEN.map((w) => ({ id: w.id, name: `Once, back ${w.name.toLowerCase()}` }))]}
          onChange={(v) => set((x) => void (x.uses = v === 'unlimited' ? null : { max: x.uses?.max ?? 1, used: 0, when: v as Recharge }))}
        />
        {p.uses && <NumField label="Uses" id={id('umax')} value={p.uses.max} min={1} onChange={(n) => set((x) => void (x.uses = { ...x.uses!, max: n }))} />}
        <Check label="Using it uses the item up (a potion)" id={id('cons')} checked={p.consumes} onChange={(b) => set((x) => void (x.consumes = b))} />
      </div>
      {p.kind !== 'spell' && (
        <LookPicker
          idBase={id('look')}
          look={p.fx}
          usual={{ element: (p.rollKind === 'healing' ? 'healing' : p.damageType || 'force') as Element, shape: p.rollKind === 'healing' ? 'aura' : p.attack === 'ranged' ? 'bolt' : p.attack ? 'touch' : 'burst' }}
          onChange={(l) => set((x) => void (x.fx = l))}
        />
      )}
      <TextField label="What it does" id={id('text')} multiline value={p.text} onChange={(v) => set((x) => void (x.text = v))} />
      <ConfirmButton label="Remove this power" onConfirm={remove} />
    </div>
  );
}

/** An item's charges and powers, in the inventory: read from its text, or set by hand. */
export function ItemPowersEditor({ item }: { item: Item }) {
  const { char: c, update } = useChar();
  const cat = useCatalog();
  const [said, setSaid] = useState('');
  const set = (fn: (x: Item) => void) =>
    update((d) => {
      const x = d.inventory.find((y) => y.id === item.id);
      if (x) fn(x);
    });
  const weapons = c.weapons.map((w) => ({ id: w.id, name: w.name }));
  const ch = item.charges;
  const read = () => {
    const r = readItemPowers(item.description || item.notes, { name: item.name, spellLevel: (n) => cat?.spells.find((s) => s.name.toLowerCase() === n.toLowerCase())?.level });
    set((x) => {
      if (r.charges) x.charges = { ...r.charges, used: Math.min(r.charges.max, x.charges?.used ?? 0) };
      if (r.powers.length) x.powers = r.powers;
    });
    setSaid(r.charges || r.powers.length ? `Read ${[r.charges ? `${r.charges.max} charges` : '', r.powers.length ? `${r.powers.length} power${r.powers.length === 1 ? '' : 's'}` : ''].filter(Boolean).join(' and ')} from its text.` : 'Nothing in its text reads as charges or powers: set them by hand.');
  };
  return (
    <div className="item-powers-editor" style={{ display: 'grid', gap: 8 }}>
      <h4 style={{ margin: 0 }}>Charges and powers</h4>
      <div className="row">
        {(item.description || item.notes) && (
          <button type="button" className="btn small" onClick={read}>
            Read them from its text
          </button>
        )}
        {!ch && (
          <button type="button" className="btn small ghost" onClick={() => set((x) => void (x.charges = { max: 3, used: 0, regain: 'all', when: 'long' }))}>
            Give it charges
          </button>
        )}
        <button type="button" className="btn small ghost" onClick={() => set((x) => void (x.powers = [...(x.powers ?? []), blankItemPower({ weaponId: x.weaponId ?? '' })]))}>
          Add a power
        </button>
        {said && (
          <span className="hint" role="status">
            {said}
          </span>
        )}
      </div>
      {ch && (
        <div className="grid-2">
          <NumField label="Charges (most it holds)" id={`ic-max-${item.id}`} value={ch.max} min={1} onChange={(n) => set((x) => void (x.charges = { ...x.charges!, max: n, used: Math.min(n, x.charges!.used) }))} />
          <NumField label="Charges left" id={`ic-left-${item.id}`} value={ch.max - ch.used} min={0} max={ch.max} onChange={(n) => set((x) => void (x.charges = { ...x.charges!, used: Math.max(0, x.charges!.max - n) }))} />
          <TextField label="Comes back (dice, a number, or all)" id={`ic-back-${item.id}`} value={ch.regain} placeholder="1d6 + 1" onChange={(v) => set((x) => void (x.charges = { ...x.charges!, regain: v }))} />
          <SelectField label="When" id={`ic-when-${item.id}`} value={ch.when} options={WHEN} onChange={(v) => set((x) => void (x.charges = { ...x.charges!, when: v }))} />
          <ConfirmButton label="No charges" onConfirm={() => set((x) => void (x.charges = null))} />
        </div>
      )}
      {(item.powers ?? []).map((p, i) => (
        <PowerEditor
          key={p.id}
          p={p}
          weapons={weapons}
          set={(fn) => set((x) => fn(x.powers![i]))}
          remove={() => set((x) => void x.powers!.splice(i, 1))}
        />
      ))}
      {(item.powers?.length || ch) && <p className="hint" style={{ margin: 0 }}>Its powers are buttons in Combat → Items & powers; a hit power is offered on your hits, an on/off power adds to every hit while it’s on.</p>}
    </div>
  );
}

/** On a weapon hit: your items' extra damage for it (Dragon Slayer against a Dragon), as buttons. */
export function ItemHitButtons({ e }: { e: RollEntry }) {
  const { char: c } = useChar();
  const t = useTable();
  if (!e.boost || e.boost.attacker || !e.boost.weapon) return null;
  const offers = hitPowers(c, e.boost.weapon).filter((x) => !e.boost!.used.includes(`item:${x.item.id}:${x.power.id}`));
  if (!offers.length) return null;
  return (
    <div className="row boosts">
      {offers.map(({ item, power, blocked }) => (
        <button
          key={`${item.id}:${power.id}`}
          type="button"
          className={`btn small boost el-${power.damageType || 'arcane'}`}
          disabled={!!blocked}
          title={blocked || power.text || undefined}
          onClick={(ev) => t.itemHit(e.id, item, power, ev.currentTarget)}
        >
          {item.name}: {power.name} +{power.dice}
          {power.damageType ? ` ${power.damageType}` : ''}
          {power.cost ? ` (${power.cost} charge${power.cost === 1 ? '' : 's'})` : ''}
          {blocked ? ` · ${blocked}` : ''}
        </button>
      ))}
    </div>
  );
}
