import { isHere } from '../systems/dnd5e/companion';
import { useRef, useState } from 'react';
import { InspirationSlot } from './Inspiration';
import { useChar } from '../state/character';
import { useTable } from '../state/table';
import { ARMOR, DAMAGE_TYPES, STANDARD_ACTIONS, UNARMORED_DEFENSES, WEAPONS, type Ability, type DamageType } from '../systems/dnd5e/data';
import { blankWeapon, uid, type Weapon } from '../systems/dnd5e/model';
import { extraAttackFeature, hasTwoWeaponFighting, nickWeapons, setExtraAttack, setNick, setTwoWeaponFighting, SWITCHED_ON, turnPlan } from '../systems/dnd5e/attackoptions';
import { itemDefFromWeapon, parseItemText } from '../systems/dnd5e/items';
import { addItemsToLibrary } from '../state/library';
import { useCatalog } from '../state/catalog';
import { AddItemDialog } from './Items';
import { TargetStrip } from './Enemies';
import { actionAttacks, armorClass, armorWarnings, attacksPerAction, equippedWeapons, hasNick, hitDice, isLight, lightAfterNick, lightExtraDamageBonus, maxHp, signed, speed, weaponAttack, weaponDamageBonus } from '../systems/dnd5e/rules';
import { LookPicker, usualLook } from './Look';
import { Check, ConfirmButton, NumField, Panel, SelectField, TextField, mathText } from './ui';
import { isValid } from '../engine/dice';

export function VitalsPanel() {
  const { char: c, update } = useChar();
  const t = useTable();
  const [amount, setAmount] = useState(5);
  const dialRef = useRef<HTMLDivElement>(null);
  const max = maxHp(c).total;
  const pct = Math.max(0, Math.min(1, c.hp.current / max));
  const R = 48;
  const C = 2 * Math.PI * R;
  const ac = armorClass(c);
  const warnings = armorWarnings(c);
  const armor = ARMOR.find((a) => a.id === c.armor.armorId) ?? ARMOR[0];

  return (
    <Panel title="Vitals" tab="combat">
      <div className="hp">
        <div className="hp-dial" ref={dialRef} aria-label={`Hit points ${c.hp.current} of ${max}`}>
          <svg viewBox="0 0 112 112" aria-hidden="true">
            <circle cx="56" cy="56" r={R} fill="none" stroke="var(--surface-2)" strokeWidth="9" />
            <circle
              cx="56"
              cy="56"
              r={R}
              fill="none"
              stroke={pct > 0.5 ? 'var(--good)' : pct > 0.2 ? 'var(--warn)' : 'var(--bad)'}
              strokeWidth="9"
              strokeLinecap="round"
              strokeDasharray={`${C * pct} ${C}`}
              style={{ transition: 'stroke-dasharray 0.4s ease' }}
            />
          </svg>
          <div>
            <div className="now">{c.hp.current}</div>
            <div className="of">of {max}{c.hp.temp ? ` · +${c.hp.temp} temp` : ''}</div>
          </div>
        </div>
        <div className="hp-controls">
          <div className="row">
            <NumField value={amount} min={0} ariaLabel="Amount" id="hp-amount" onChange={setAmount} />
            <button type="button" className="btn" style={{ color: 'var(--bad)' }} onClick={() => t.damageSelf(amount, dialRef.current)}>
              Damage
            </button>
            <button type="button" className="btn" style={{ color: 'var(--good)' }} onClick={() => t.healSelf(amount, dialRef.current)}>
              Heal
            </button>
          </div>
          <div className="grid-2">
            <NumField label="Current HP" id="hp-current" value={c.hp.current} min={0} max={max} onChange={(n) => update((d) => void (d.hp.current = n))} />
            <NumField label="Temp HP" id="hp-temp" value={c.hp.temp} min={0} onChange={(n) => update((d) => void (d.hp.temp = n))} />
          </div>
        </div>
      </div>

      {c.hp.current === 0 && (
        <>
          <h3>Death saving throws</h3>
          <div className="row">
            <span className="hint">Successes</span>
            <span className="pips">
              {[0, 1, 2].map((i) => (
                <button key={i} type="button" className="pip ok" aria-pressed={i < c.deathSaves.successes} aria-label={`Success ${i + 1}`} onClick={() => update((d) => void (d.deathSaves.successes = i < d.deathSaves.successes ? i : i + 1))} />
              ))}
            </span>
            <span className="hint">Failures</span>
            <span className="pips">
              {[0, 1, 2].map((i) => (
                <button key={i} type="button" className="pip fail" aria-pressed={i < c.deathSaves.failures} aria-label={`Failure ${i + 1}`} onClick={() => update((d) => void (d.deathSaves.failures = i < d.deathSaves.failures ? i : i + 1))} />
              ))}
            </span>
            <button type="button" className="btn small primary" onClick={(e) => t.deathSave(e.currentTarget)}>
              Roll death save
            </button>
          </div>
        </>
      )}

      <h3>Armor Class {ac.total}</h3>
      <div className="grid-2">
        <SelectField label="Armor" id="armor" value={c.armor.armorId} options={ARMOR.map((a) => ({ id: a.id, name: a.category === 'none' ? a.name : `${a.name} (${a.category}, ${a.base})` }))} onChange={(v) => update((d) => void (d.armor.armorId = v))} />
        {armor.category === 'none' ? (
          <SelectField label="Unarmored" id="unarmored" value={c.armor.unarmored} options={UNARMORED_DEFENSES.map((u) => ({ id: u.id, name: `${u.name} (${u.formula})` }))} onChange={(v) => update((d) => void (d.armor.unarmored = v))} />
        ) : (
          <NumField label="Armor +" id="armor-magic" value={c.armor.magicBonus} onChange={(n) => update((d) => void (d.armor.magicBonus = n))} />
        )}
        <NumField label="Other AC +" id="ac-bonus" value={c.bonus.ac} onChange={(n) => update((d) => void (d.bonus.ac = n))} />
        <div className="field">
          <span>Shield</span>
          <Check label="Shield (+2)" id="shield" checked={c.armor.shield} onChange={(b) => update((d) => void (d.armor.shield = b))} />
        </div>
      </div>
      <p className="hint" style={{ marginBottom: 0 }}>{mathText(ac, false)}</p>
      {warnings.map((w) => (
        <p key={w} className="hint" style={{ color: 'var(--warn)', margin: '4px 0 0' }}>
          {w}
        </p>
      ))}

      <h3>Hit Point Dice</h3>
      <div className="row">
        {hitDice(c).map((p) => (
          <button key={p.die} type="button" className="btn small" disabled={p.used >= p.total || c.hp.current >= max} onClick={(e) => t.spendHitDie(p.die, e.currentTarget)} title="Spend one during a Short Rest">
            d{p.die} · {p.total - p.used}/{p.total} left
          </button>
        ))}
      </div>

      <div className="row" style={{ marginTop: 12 }}>
        <InspirationSlot compact />
      </div>
      <div className="row" style={{ marginTop: 12 }}>
        <button type="button" className="btn" onClick={() => t.rest('short')}>
          Short Rest
        </button>
        <button type="button" className="btn" onClick={() => t.rest('long')}>
          Long Rest
        </button>
      </div>
    </Panel>
  );
}

export function TurnPanel() {
  const { char: c, update } = useChar();
  const t = useTable();
  const [feet, setFeet] = useState(5);
  const [attacking, setAttacking] = useState(false);
  const budget = speed(c).total * (1 + c.turn.dashes);
  const left = Math.max(0, budget - c.turn.movementUsed);
  const aa = actionAttacks(c);
  // Markers for the Action: one per attack of the Attack action, and one for the Nick swing.
  const marked = aa.per > 1 || aa.nick !== 'none';
  const actionText =
    aa.state === 'used'
      ? 'Used'
      : aa.state === 'partial'
        ? `${aa.left} attack${aa.left === 1 ? '' : 's'} left`
        : marked
          ? `${aa.per} attack${aa.per === 1 ? '' : 's'}${aa.nick !== 'none' ? ' + Nick' : ''}`
          : 'Ready';
  const actionLabel = `Action: ${actionText}${aa.nick === 'ready' ? ', Nick swing ready' : aa.nick === 'used' ? ', Nick swing used' : ''}. Tap to mark it ${c.turn.action ? 'unused (clears this turn’s attacks)' : 'used'}.`;
  const econ: { key: 'action' | 'bonus' | 'reaction'; label: string }[] = [
    { key: 'action', label: 'Action' },
    { key: 'bonus', label: 'Bonus Action' },
    { key: 'reaction', label: 'Reaction' },
  ];
  return (
    <Panel
      title="Your turn"
      tab="combat"
      actions={
        <button type="button" className="btn small primary" onClick={t.newTurn}>
          New turn
        </button>
      }
    >
      <div className="economy">
        {econ.map((e) =>
          e.key === 'action' ? (
            <button
              key={e.key}
              type="button"
              aria-pressed={c.turn.action}
              data-state={aa.state}
              aria-label={actionLabel}
              title={actionLabel}
              onClick={() =>
                update((d) => {
                  d.turn.action = !d.turn.action;
                  // Marking the Action unused starts its attacks over (a mis-tap, or the wrong turn).
                  if (!d.turn.action) {
                    if (aa.nick !== 'none') d.turn.lightExtra = false;
                    d.turn.attacks = 0;
                    d.turn.lightWith = [];
                  }
                })
              }
            >
              {e.label}
              {marked && (
                <span className="pips" aria-hidden="true">
                  {Array.from({ length: aa.per }, (_, i) => (
                    // Spent: an attack made, or the Action used on something else (a spell, a Dash).
                    <i key={i} className={i < aa.made || (c.turn.action && !c.turn.attacks) ? 'spent' : ''} />
                  ))}
                  {aa.nick !== 'none' && <i className={`nick ${aa.nick === 'ready' && aa.state !== 'used' ? '' : 'spent'}`} />}
                </span>
              )}
              <small>{actionText}</small>
            </button>
          ) : (
            <button key={e.key} type="button" aria-pressed={c.turn[e.key]} data-state={c.turn[e.key] ? 'used' : 'ready'} onClick={() => update((d) => void (d.turn[e.key] = !d.turn[e.key]))}>
              {e.label}
              <small>{c.turn[e.key] ? 'Used' : 'Ready'}</small>
            </button>
          ),
        )}
      </div>
      <div className="row" style={{ marginTop: 10 }}>
        <label className="row" style={{ gap: 6, flexWrap: 'nowrap' }} htmlFor="target-ac">
          <span className="hint">Target AC</span>
          <input
            id="target-ac"
            className="input ac"
            inputMode="numeric"
            placeholder="—"
            value={t.targetAc ?? ''}
            onChange={(e) => {
              const n = parseInt(e.target.value, 10);
              t.setTargetAc(Number.isFinite(n) && n > 0 ? n : null);
            }}
          />
        </label>
        <span className="hint">Optional. With an AC set, attacks show hit or miss and roll damage only on a hit.</span>
      </div>
      <h3>
        Movement · {left} of {budget} ft left
      </h3>
      <div className="meter" aria-hidden="true">
        <i style={{ width: `${budget ? (left / budget) * 100 : 0}%` }} />
      </div>
      <div className="row" style={{ marginTop: 8 }}>
        {[5, 10, 15, 30].map((f) => (
          <button key={f} type="button" className="btn small" onClick={(e) => t.move(f, e.currentTarget)}>
            Move {f} ft
          </button>
        ))}
        <NumField value={feet} min={0} step={5} ariaLabel="Custom distance in feet" id="move-ft" onChange={setFeet} className="ac" />
        <button type="button" className="btn small" onClick={(e) => t.move(feet, e.currentTarget)}>
          Move
        </button>
      </div>
      <h3>Actions</h3>
      <div className="actions-grid">
        <button type="button" className="btn small primary" aria-expanded={attacking} onClick={() => setAttacking((v) => !v)} title="Your Attack action, attack by attack">
          Attack
        </button>
        {STANDARD_ACTIONS.map((a) => (
          <button key={a.id} type="button" className="btn small" title={a.summary} onClick={(e) => t.standardAction(a.id, e.currentTarget)}>
            {a.name}
          </button>
        ))}
      </div>
      {attacking && equippedWeapons(c).length > 0 && <AttackAction />}
      {attacking && !equippedWeapons(c).length && <p className="hint">No weapons in hand: add them in Attacks, or take one out on the Equipment page.</p>}
      <TimePasses />
      <p className="hint" style={{ marginBottom: 0 }}>
        Attacks, spells and features mark the Action, Bonus Action or Reaction they use. Hover an action for its rule.
      </p>
    </Panel>
  );
}

/**
 * Time passing outside a fight, for what counts it (a summon's hour, Bless's minute): a minute,
 * ten or an hour. In a fight, New turn counts a round; a Short Rest is an hour, a Long Rest 8.
 */
function TimePasses() {
  const { char: c } = useChar();
  const t = useTable();
  const counting = c.effects.some((e) => e.rounds !== null) || c.companions.some((k) => isHere(k) && k.up?.rounds != null);
  if (!counting) return null;
  return (
    <div className="row time-passes" role="group" aria-label="Time passes">
      <span className="hint">Time passes:</span>
      {(
        [
          [10, '1 minute'],
          [100, '10 minutes'],
          [600, '1 hour'],
        ] as const
      ).map(([rounds, label]) => (
        <button key={label} type="button" className="btn small ghost" onClick={() => t.passTimeBy(rounds)} title={`${label} goes by: your timed effects and summons count it down`}>
          {label}
        </button>
      ))}
    </div>
  );
}

/**
 * Your Attack action, attack by attack: each attack it gives (two with Extra Attack), then the
 * off-hand swing with your other Light weapon (the Light property's extra attack, which D&D Beyond
 * lists as Two-Weapon Fighting; Nick makes it part of this Action), each with the weapons to make
 * it with and where it comes from. Your Bonus Action and companions follow, so the whole turn is
 * on one card. Roll results show as usual.
 */
function AttackAction() {
  const { char: c, update } = useChar();
  const t = useTable();
  const per = attacksPerAction(c);
  const inHand = equippedWeapons(c);
  const lights = inHand.filter(isLight);
  const offHand = lights.length >= 2;
  const nick = offHand && lights.some(hasNick);
  // Your DM's ruling: one more off-hand swing, as your Bonus Action, after the Nick swing.
  const ruled = nick && lightAfterNick(c);
  const made = c.turn.attacks;
  const swing = (w: Weapon, light = false) => {
    const atk = weaponAttack(c, w);
    const bonus = light ? lightExtraDamageBonus(c, w).bonus : weaponDamageBonus(c, w);
    const dmg = w.damage.map((d, i) => `${i === 0 && bonus ? `${d.dice}${signed(bonus)}` : d.dice} ${d.type}`).join(' + ');
    return (
      <button key={w.id} type="button" className="btn small" onClick={(e) => t.attack(w, e.currentTarget, light ? { light: true } : {})} title={`${w.name}: ${signed(atk.total)} to hit, ${dmg}`}>
        {w.name} {signed(atk.total)} · {dmg}
      </button>
    );
  };
  const step = (key: string, label: string, from: string, done: boolean, now: boolean, buttons: React.ReactNode) => (
    <li key={key} className={`attack-step${done ? ' done' : now ? ' now' : ''}`}>
      <span className="attack-step-head">
        <b>
          {done ? '✓ ' : ''}
          {label}
        </b>
        <small>{from}</small>
      </span>
      {!done && <span className="row attack-step-buttons">{buttons}</span>}
    </li>
  );
  // The off-hand swing needs an attack with a Light weapon first, then the other one.
  const otherLights = lights.filter((w) => c.turn.lightWith.some((id) => id !== w.id));
  const total = per.count + (offHand ? 1 : 0) + (ruled ? 1 : 0);
  const doneCount = Math.min(made, per.count) + (c.turn.lightExtra ? 1 : 0) + (ruled && c.turn.lightBonus ? 1 : 0);
  // A companion you command with your Bonus Action (a Drakewarden's drake); others act without one.
  const commanded = (k: (typeof c.companions)[number]) => isHere(k) && (/bonus action/i.test(k.notes) || k.actions.some((a) => /infused strikes/i.test(a.name)));
  return (
    <section className="attack-action" aria-label="Attack action">
      <h4>
        {ruled ? 'Your attacks' : 'Your Attack action'}: {doneCount} of {total} made
      </h4>
      <ol className="attack-steps">
        {Array.from({ length: per.count }, (_, i) =>
          step(`a${i}`, `Attack ${i + 1}`, i === 0 ? 'The Attack action' : `${per.from}: the Attack action is ${per.count} attacks`, made > i, made === i, inHand.map((w) => swing(w))),
        )}
        {offHand &&
          step(
            'light',
            'Off-hand swing',
            `Your other Light weapon (D&D Beyond lists this as Two-Weapon Fighting), once per turn, after attacking with a Light weapon. ${nick ? 'Nick: part of this Action.' : 'Uses your Bonus Action.'}${hasTwoWeaponFighting(c) ? ' Adds your modifier (Two-Weapon Fighting style).' : ' No modifier on its damage.'}`,
            c.turn.lightExtra,
            !c.turn.lightExtra && otherLights.length > 0,
            otherLights.length ? otherLights.map((w) => swing(w, true)) : <span className="hint">Attack with a Light weapon first, then swing the other one.</span>,
          )}
        {ruled &&
          step(
            'light2',
            'Off-hand swing again',
            'Your DM’s ruling: after the Nick swing, one more with your other Light weapon as your Bonus Action (as written, Nick’s is the only one). It takes your Bonus Action, so a companion can’t be commanded this turn.',
            !!c.turn.lightBonus,
            c.turn.lightExtra && !c.turn.lightBonus && !c.turn.bonus,
            c.turn.bonus && !c.turn.lightBonus ? <span className="hint">Your Bonus Action is already used.</span> : otherLights.length ? otherLights.map((w) => swing(w, true)) : <span className="hint">After the Nick swing.</span>,
          )}
      </ol>
      <p className="hint attack-turn">
        <b>Bonus Action:</b> {c.turn.lightBonus ? 'used by the off-hand swing (your DM’s ruling)' : c.turn.bonus ? 'used' : ruled ? 'free: the 4th attack (off-hand swing again) or a companion’s command, not both' : nick || !offHand ? 'free' : 'free, unless the off-hand swing takes it'}
        {c.companions
          .filter(commanded)
          .map((k) => (
            <span key={k.id} className="row" style={{ marginTop: 4 }}>
              {k.actions
                .filter((a) => a.attack)
                .map((a) => (
                  <button
                    key={a.id}
                    type="button"
                    className="btn small"
                    disabled={c.turn.bonus}
                    onClick={(e) => {
                      update((d) => void (d.turn.bonus = true));
                      t.companionAct(k, a, e.currentTarget);
                    }}
                    title={`Command ${k.name} with your Bonus Action`}
                  >
                    Command {k.name}: {a.name}
                  </button>
                ))}
            </span>
          ))}
        {c.companions.some((k) => isHere(k) && k.actions.some((a) => a.boost)) && <span style={{ display: 'block', marginTop: 4 }}>Reaction: {c.companions.find((k) => isHere(k) && k.actions.some((a) => a.boost))!.name}’s Infused Strikes is offered on your hits.</span>}
      </p>
    </section>
  );
}

const ABILITY_OPTIONS: { id: Ability | 'auto'; name: string }[] = [
  { id: 'auto', name: 'Auto (STR / DEX)' },
  { id: 'str', name: 'Strength' },
  { id: 'dex', name: 'Dexterity' },
  { id: 'con', name: 'Constitution' },
  { id: 'int', name: 'Intelligence' },
  { id: 'wis', name: 'Wisdom' },
  { id: 'cha', name: 'Charisma' },
];

const DAMAGE_OPTIONS = DAMAGE_TYPES.map((d) => ({ id: d, name: d.charAt(0).toUpperCase() + d.slice(1) }));

export function AttacksPanel() {
  const { char: c, update } = useChar();
  const t = useTable();
  const [open, setOpen] = useState<string | null>(null);
  const [pick, setPick] = useState('');
  const [adding, setAdding] = useState(false);
  // With two Light weapons, each gets a button for the Light property's extra attack.
  const inHand = equippedWeapons(c);
  const away = c.weapons.length - inHand.length;
  const twoLight = inHand.filter(isLight).length >= 2;
  return (
    <Panel title="Attacks" tab="combat">
      <TargetStrip />
      {adding && <AddItemDialog mode="weapon" onClose={() => setAdding(false)} />}
      {inHand.length > 0 && <AttackOptions twoLight={twoLight} />}
      <div className="list">
        {c.weapons.length === 0 && <p className="hint">No weapons yet. Add one below.</p>}
        {away > 0 && <p className="hint" style={{ margin: 0 }}>{away} weapon{away === 1 ? '' : 's'} put away: take {away === 1 ? 'it' : 'them'} in hand on the Equipment page.</p>}
        {c.weapons.map((w, idx) => {
          // Weapons put away (Equipment page) aren't attacked with.
          if (w.equipped === false) return null;
          const atk = weaponAttack(c, w);
          const bonus = weaponDamageBonus(c, w);
          const dmgText = w.damage.map((d, i) => `${i === 0 && bonus ? `${d.dice}${signed(bonus)}` : d.dice} ${d.type}`).join(' + ');
          const el = w.damage[0]?.type ?? 'bludgeoning';
          return (
            <div className={`item el-${el}`} key={w.id}>
              <div className="item-head">
                <button type="button" className="item-title" onClick={() => setOpen(open === w.id ? null : w.id)} aria-expanded={open === w.id}>
                  <b>{w.name}</b>
                  <small>
                    {signed(atk.total)} to hit · {dmgText}
                    {w.mastery ? ` · ${w.mastery}` : ''}
                  </small>
                </button>
                <div className="attack-btns">
                  <button type="button" className="cast" title={mathText(atk)} onClick={(e) => t.attack(w, e.currentTarget)}>
                    Attack {signed(atk.total)}
                  </button>
                  {twoLight && isLight(w) && <LightExtraButton weapon={w} />}
                </div>
              </div>
              {open === w.id && (
                <div className="item-body">
                  <div className="grid-2">
                    <TextField label="Name" id={`w-name-${w.id}`} value={w.name} onChange={(v) => update((d) => void (d.weapons[idx].name = v))} />
                    <SelectField label="Ability" id={`w-ab-${w.id}`} value={w.ability} options={ABILITY_OPTIONS} onChange={(v) => update((d) => void (d.weapons[idx].ability = v))} />
                    <NumField label="Magic +" id={`w-magic-${w.id}`} value={w.magicBonus} onChange={(n) => update((d) => void (d.weapons[idx].magicBonus = n))} />
                    <TextField label="Mastery" id={`w-mastery-${w.id}`} value={w.mastery} onChange={(v) => update((d) => void (d.weapons[idx].mastery = v))} />
                  </div>
                  {w.damage.map((part, pi) => (
                    <div className="damage-row" key={pi}>
                      <TextField label={pi === 0 ? 'Damage dice' : 'Extra damage'} id={`w-dice-${w.id}-${pi}`} value={part.dice} onChange={(v) => update((d) => void (d.weapons[idx].damage[pi].dice = v))} />
                      <SelectField label="Type" id={`w-type-${w.id}-${pi}`} value={part.type} options={DAMAGE_OPTIONS} onChange={(v) => update((d) => void (d.weapons[idx].damage[pi].type = v as DamageType))} />
                      {pi > 0 ? (
                        <button type="button" className="btn small ghost" onClick={() => update((d) => void d.weapons[idx].damage.splice(pi, 1))}>
                          Remove
                        </button>
                      ) : (
                        <span />
                      )}
                    </div>
                  ))}
                  {w.damage.some((p) => !isValid(p.dice)) && <p className="hint" style={{ color: 'var(--bad)' }}>Dice must look like 1d8, 2d6 or 1d4+1.</p>}
                  <div className="row">
                    <Check label="Proficient" id={`w-prof-${w.id}`} checked={w.proficient} onChange={(b) => update((d) => void (d.weapons[idx].proficient = b))} />
                    <Check label="Finesse" id={`w-fin-${w.id}`} checked={w.finesse} onChange={(b) => update((d) => void (d.weapons[idx].finesse = b))} />
                    <Check label="Ranged" id={`w-rng-${w.id}`} checked={w.ranged} onChange={(b) => update((d) => void (d.weapons[idx].ranged = b))} />
                  </div>
                  <TextField label="Properties" id={`w-props-${w.id}`} value={w.properties} onChange={(v) => update((d) => void (d.weapons[idx].properties = v))} />
                  <TextField label="Description" id={`w-notes-${w.id}`} multiline value={w.notes} placeholder="What the weapon does, its rarity, attunement…" onChange={(v) => update((d) => void (d.weapons[idx].notes = v))} />
                  <LookPicker idBase={`wlk-${w.id}`} look={w.fx} usual={usualLook(w)} onChange={(l) => update((d) => void (d.weapons[idx].fx = l))} />
                  <FillFromText weapon={w} onApply={(next) => update((d) => void (d.weapons[idx] = { ...next, id: w.id }))} />
                  <div className="row">
                    <button type="button" className="btn small" onClick={() => update((d) => void d.weapons[idx].damage.push({ dice: '1d6', type: 'fire' }))}>
                      Add extra damage (e.g. Flame Tongue)
                    </button>
                    <ConfirmButton label="Delete weapon" onConfirm={() => update((d) => void d.weapons.splice(idx, 1))} />
                  </div>
                  <SaveWeapon weapon={w} />
                </div>
              )}
            </div>
          );
        })}
      </div>
      <div className="row" style={{ marginTop: 10 }}>
        <select className="input" style={{ flex: 1, minWidth: 0 }} value={pick} id="add-weapon" aria-label="Weapon to add" onChange={(e) => setPick(e.target.value)}>
          <option value="">Choose a weapon…</option>
          {(['simple', 'martial'] as const).map((cat) => (
            <optgroup key={cat} label={cat === 'simple' ? 'Simple weapons' : 'Martial weapons'}>
              {WEAPONS.filter((w) => w.category === cat).map((w) => (
                <option key={w.name} value={w.name}>
                  {w.name} ({w.dice} {w.type})
                </option>
              ))}
            </optgroup>
          ))}
        </select>
        <button
          type="button"
          className="btn small"
          disabled={!pick}
          onClick={() => {
            const def = WEAPONS.find((w) => w.name === pick);
            if (!def) return;
            const id = uid();
            update((d) => void d.weapons.push(blankWeapon({ id, name: def.name, damage: [{ dice: def.dice, type: def.type }], finesse: !!def.finesse, ranged: def.ranged, properties: def.properties, mastery: def.mastery })));
            setPick('');
          }}
        >
          Add
        </button>
        <button type="button" className="btn small ghost" onClick={() => setAdding(true)} title="Magic weapons, your rules library's weapons, or paste a stat block">
          More…
        </button>
        <button
          type="button"
          className="btn small ghost"
          onClick={() => {
            const w = blankWeapon();
            update((d) => void d.weapons.push(w));
            setOpen(w.id);
          }}
        >
          Custom
        </button>
      </div>
    </Panel>
  );
}

/**
 * The Light property's extra attack with this weapon: after attacking with a different Light
 * weapon in the Attack action, once per turn. A Bonus Action, or part of the Attack action with
 * the Nick mastery; no ability modifier on the damage unless Two-Weapon Fighting adds it.
 */
function LightExtraButton({ weapon: w }: { weapon: Weapon }) {
  const { char: c } = useChar();
  const t = useTable();
  const nick = hasNick(w);
  const dmg = lightExtraDamageBonus(c, w);
  const dice = w.damage.map((d, i) => `${i === 0 && dmg.bonus ? `${d.dice}${signed(dmg.bonus)}` : d.dice} ${d.type}`).join(' + ');
  // By your DM's ruling, a second off-hand swing (a Bonus Action) follows the Nick swing.
  const again = c.turn.lightExtra && lightAfterNick(c) && !c.turn.lightBonus;
  const ready = c.turn.lightWith.some((id) => id !== w.id) && (!c.turn.lightExtra || (again && !c.turn.bonus));
  const title = [
    `Light extra attack with the ${w.name}: ${dice}.`,
    nick ? 'Nick: part of the Attack action, so your Bonus Action stays free.' : 'Uses your Bonus Action (the Nick mastery would make it part of the Attack action).',
    `Damage: ${dmg.why}.`,
    'Once per turn, after attacking with a different Light weapon in the Attack action.',
  ].join(' ');
  return (
    <button
      type="button"
      className={`btn small${ready ? '' : ' ghost'}`}
      title={again ? `${title} Your DM’s ruling: one more off-hand swing now, as your Bonus Action.` : title}
      aria-label={`${nick && !again ? 'Nick' : 'Bonus'} attack with the ${w.name}`}
      onClick={(e) => t.attack(w, e.currentTarget, { light: true })}
    >
      {nick && !again ? 'Nick' : 'Bonus'} {signed(weaponAttack(c, w).total)}
    </button>
  );
}

/**
 * The features that change how you attack, as switches: Extra Attack, the Two-Weapon Fighting
 * style and the Nick mastery. Each switch puts the real feature (or the mastery) on the sheet,
 * and the line under them says what they add up to on your turn, by the 2024 rules.
 */
function AttackOptions({ twoLight }: { twoLight: boolean }) {
  const { char: c, update } = useChar();
  const per = attacksPerAction(c);
  const granted = extraAttackFeature(c);
  const fromClass = !!granted && granted.source !== SWITCHED_ON;
  const twf = hasTwoWeaponFighting(c);
  const nicks = nickWeapons(c);
  const nickOn = nicks.some(hasNick);
  const plan = turnPlan(c);
  // A Fighting Style other than this one (a Ranger's Druidic Warrior): you have one, not two.
  const otherStyle = c.features.find((f) => /^fighting style\s*:/i.test(f.name) && !/two-weapon/i.test(f.name));
  const row = (id: string, label: string, checked: boolean, onChange: (b: boolean) => void, note: string, disabled = false) => (
    <label className="option" htmlFor={id}>
      <input id={id} type="checkbox" checked={checked} disabled={disabled} onChange={(e) => onChange(e.target.checked)} />
      <span>
        <b>{label}</b>
        <small>{note}</small>
      </span>
    </label>
  );
  return (
    <section className="attack-options" aria-label="Attack options">
      {row(
        'opt-extra',
        per.count > 2 ? per.from : 'Extra Attack',
        per.count > 1,
        (b) => update((d) => setExtraAttack(d, b)),
        fromClass ? `${per.count} attacks each Attack action · from ${granted!.source || 'your class'}` : per.count > 1 ? '2 attacks each Attack action · turned on here' : 'Off: one attack each Attack action. A class gives it at 5th level (Ranger, Fighter, Paladin…)',
        fromClass,
      )}
      {twoLight &&
        row(
          'opt-twf',
          'Two-Weapon Fighting',
          twf,
          (b) => update((d) => setTwoWeaponFighting(d, b)),
          `${twf ? 'On' : 'Off'}: the off-hand swing ${twf ? 'adds' : 'doesn’t add'} your modifier to its damage. It gives no extra attacks.${otherStyle && !twf ? ` Your Fighting Style is ${otherStyle.name.replace(/^fighting style\s*:\s*/i, '')}: turn this on only if you took this one instead.` : ''}`,
        )}
      {twoLight &&
        nicks.length > 0 &&
        row(
          'opt-nick',
          `Nick (${[...new Set(nicks.map((w) => w.name.replace(/\s*\(.*\)$/, '')))].join(', ')})`,
          nickOn,
          (b) => update((d) => setNick(d, b)),
          nickOn ? 'On: the off-hand swing is part of the Attack action, so your Bonus Action stays free' : 'Off: the off-hand swing uses your Bonus Action. Nick needs Weapon Mastery with the weapon',
        )}
      {twoLight &&
        nickOn &&
        row(
          'opt-ruling-nick',
          'My DM’s ruling: an off-hand Bonus Action swing after Nick’s too',
          !!c.rulings?.lightAfterNick,
          (b) => update((d) => void (d.rulings = { ...d.rulings, lightAfterNick: b })),
          c.rulings?.lightAfterNick
            ? 'On (a table ruling, not the rules as written): Extra Attack, Nick and one more off-hand swing as your Bonus Action'
            : 'Off, by the rules as written: Nick moves the one Light extra attack into the Attack action, once per turn. Turn on only if your DM rules otherwise',
        )}
      <p className="hint turn-plan">
        {plan.text}
        {c.turn.attacks > 0 || c.turn.lightExtra ? ` This turn: ${Math.min(c.turn.attacks, per.count)} of ${per.count} made${plan.light !== 'none' ? `, off-hand swing ${c.turn.lightExtra ? 'made' : 'ready'}` : ''}.` : ''}
      </p>
    </section>
  );
}

/** Paste a stat block into a weapon you already have: its damage, properties, bonus and description are filled in. */
function FillFromText({ weapon, onApply }: { weapon: Weapon; onApply: (w: Weapon) => void }) {
  const cat = useCatalog();
  const [text, setText] = useState<string | null>(null);
  const [note, setNote] = useState('');
  if (text === null)
    return (
      <div className="row">
        <button type="button" className="btn small ghost" onClick={() => (setText(''), setNote(''))}>
          Fill from a pasted stat block
        </button>
        {note && (
          <span className="hint" role="status">
            {note}
          </span>
        )}
      </div>
    );
  return (
    <div style={{ display: 'grid', gap: 6 }}>
      <label className="field" htmlFor={`w-paste-${weapon.id}`}>
        <span>Paste the weapon’s stat block or description</span>
        <textarea id={`w-paste-${weapon.id}`} className="input" style={{ minHeight: 120 }} value={text} onChange={(e) => setText(e.target.value)} autoFocus />
      </label>
      <div className="row">
        <button
          type="button"
          className="btn small primary"
          disabled={!text.trim()}
          onClick={() => {
            // The pasted block renames the weapon only if it starts with a name (a short line, not a
            // sentence or a "Damage: …" field); otherwise this weapon keeps its own.
            const first = text.trim().split('\n')[0];
            const named = first.length <= 50 && !/[.:]/.test(first.replace(/\d+\.\d+/g, '')) && !/^(weapon|armou?r|damage|properties|mastery|range|weight)\b/i.test(first);
            const p = parseItemText(named ? text : `${weapon.name}\n${text}`, cat?.items ?? []);
            if (!p.weapon) {
              setNote('That didn’t read as a weapon: no damage dice or base weapon found.');
              setText(null);
              return;
            }
            onApply({ ...p.weapon, name: p.name === 'New item' ? weapon.name : p.name, proficient: weapon.proficient, ability: weapon.ability });
            setNote(`Filled in: ${p.found.slice(0, 3).join('; ')}${p.check.length ? `. Check: ${p.check.join(' ')}` : ''}`);
            setText(null);
          }}
        >
          Fill it in
        </button>
        <button type="button" className="btn small ghost" onClick={() => setText(null)}>
          Cancel
        </button>
      </div>
    </div>
  );
}

/** Saves a weapon as you've set it up to your item library, to add again or to another character. */
function SaveWeapon({ weapon: w }: { weapon: Weapon }) {
  const { char: c } = useChar();
  const [pack, setPack] = useState('My items');
  const [message, setMessage] = useState('');
  const weight = c.inventory.find((i) => i.name.toLowerCase() === w.name.toLowerCase())?.weight ?? 0;
  return (
    <div className="row">
      <button
        type="button"
        className="btn small ghost"
        disabled={!w.name.trim() || !pack.trim()}
        onClick={async () => {
          try {
            const r = await addItemsToLibrary(pack.trim(), [itemDefFromWeapon(w, weight)], 'your Attacks');
            setMessage(`${r.replaced ? 'Updated' : 'Saved'} ${w.name} in ${pack.trim()}: find it in the item list.`);
          } catch (err) {
            setMessage((err as Error).message);
          }
        }}
      >
        Save to my item library
      </button>
      <input className="input" style={{ width: 120 }} value={pack} onChange={(e) => setPack(e.target.value)} aria-label="Library list to save the weapon in" />
      {message && (
        <span className="hint" role="status">
          {message}
        </span>
      )}
    </div>
  );
}
