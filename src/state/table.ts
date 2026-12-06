// The "table": everything that happens when you click something rollable.
// Rolls dice, applies the result to the character (slots, uses, HP), and fires the
// matching animation + sound. UI components only call these functions.
//
// Every roll is decided up front, then thrown as animated dice; the result card, any
// HP change and the spell or attack effect are revealed once the dice come to rest.

import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { describe, isValid, naturalD20, rollDie, safeRoll, withModifier, type RollResult } from '../engine/dice';
import { centerOf, fx, perform, performAction, sound, throwPhases, weaponLook, type DicePhase, type StrikeLook, type Verdict } from '../fx';
import type { ActionMotion, Element as FxElement, Outcome, Point } from '../fx/types';
import { ABILITY_NAMES, classById, STANDARD_ACTIONS, type Ability, type DamageType, type StandardActionId } from '../systems/dnd5e/data';
import { emptyTurn, uid, type BattleWho, type CastingTime, type Enemy, type Character, type Companion, type CompanionAction, type CustomDie, type Feature, type Item, type ItemPower, type RolledDamage, type Spell, type Weapon } from '../systems/dnd5e/model';
import { evalFormula } from '../systems/dnd5e/formula';
import { allyWho, companionWho, damageTypeOf, enemyWho, inBattle, logEvent, retarget, saveIn, settlePlan, settleRoll, withDamage, youWho, type Answer } from '../systems/dnd5e/battle';
import { actionDice, actionExtra, actionHeal, actionMore, actionType, compEval, compMaxHp, compMod, companionAc, companionWeaponAttack, compWeaponAbility, goneAtZero, isHere, passTime, roundsText, summonsOf, tidyDice, timeText } from '../systems/dnd5e/companion';
import { castSummon } from '../systems/dnd5e/summon';
import { activeDamage, blockedBy, costAt, lastChargeRoll, powerWeapon, rechargeItems, spendPower } from '../systems/dnd5e/itempowers';
import { summonedCreature } from '../systems/dnd5e/spellimport';
import { attackAgainst, autoFailsSave, concentrationDc, damageTo, endConcentration, hurt, knownAc, learnAc, markDamage, markFromSpell, targetOf } from '../systems/dnd5e/enemies';
import type { CreatureDef } from '../systems/dnd5e/srd';
import { useCatalog } from './catalog';
import { buzz } from './device';
import {
  effectDice,
  incapacitatedBy,
  initiative as initiativeOf,
  maxHp,
  mod as abilityModOf,
  planSpell,
  pointSlot,
  rollMode,
  resolveTokens,
  savingThrow,
  signed,
  speed,
  spellAbility,
  spellAttack,
  spellSaveDc,
  usesMax,
  usesSpellPoints,
  weaponAbility,
  weaponAttack,
  attacksPerAction,
  hasNick,
  isLight,
  lightAfterNick,
  lightExtraDamageBonus,
  type Breakdown,
  type TestKind,
} from '../systems/dnd5e/rules';
import { ABBR, attackVerdict, counted, diceOf, phaseOf, plain, shortLabel, tokenParts, unitOf, type Counted, type Part } from './tally';

export type Advantage = 'normal' | 'adv' | 'dis';

export interface RollLine {
  label: string;
  total: number;
  /** Shown instead of the number, e.g. the faces a custom die landed on. */
  text?: string;
  detail: string;
  kind: 'd20' | 'damage' | 'healing' | 'dice' | 'info';
  nat?: 20 | 1;
  outcome?: Outcome;
}

export interface RollEntry {
  id: number;
  time: number;
  title: string;
  subtitle?: string;
  lines: RollLine[];
  element?: FxElement;
  /** Total healing the reader can apply to themselves from this entry. */
  healing?: number;
  /**
   * A weapon hit a companion's reaction can add damage to (Infused Strikes): whether it was a
   * critical hit (the extra dice double), who attacked (a companion can't boost its own hit),
   * and which reactions were already added ("companionId:actionId").
   */
  boost?: { crit: boolean; attacker: string; used: string[]; weapon?: string };
  /** Damage taken while concentrating: the save to keep the spell going, until it's rolled. */
  concentration?: { dc: number; spell: string; done: boolean };
  /** A saving throw in a battle, until you say whether it was made (for the battle's stats). */
  saveCheck?: { who: BattleWho; ability: Ability; done: boolean };
  /** What this roll was at: one attack (or one per beam or dart) or one saving-throw spell over several enemies. */
  targets?: RollTarget[];
}

/** An attack at an enemy, as the rules see it. */
interface Vs {
  id: string;
  name: string;
  ac: number | null;
  adv: string[];
  dis: string[];
  autoCrit: string | null;
  marks: { name: string; dice: string; type: string }[];
}

/** A part of a roll's damage, before the target's resistances. */
export interface DamagePiece {
  amount: number;
  type: string;
  what: string;
  who: 'you' | 'companion' | 'party';
  name: string;
}

/**
 * A roll at enemies. An attack with an unknown AC waits for the DM's Hit or Miss; a spell with
 * a saving throw waits for each enemy's Failed or Saved (unless it can't succeed).
 */
export interface RollTarget {
  /** This roll's id in the enemies' damage logs (to move it to another enemy). */
  key: string;
  /** effect: damage with no attack roll or save (a feature, a companion's effect): did it land? */
  kind: 'attack' | 'save' | 'auto' | 'effect';
  /** The attack roll's total and natural die, which tell you about an unknown AC. */
  total?: number;
  nat?: number;
  pieces: DamagePiece[];
  /** Save spells: half damage on a success, or none. */
  half?: boolean;
  enemies: { id: string; name: string; state: 'pending' | 'hit' | 'miss' | 'failed' | 'saved' }[];
}

/** Something someone else did, told by the DM or the player: see logAction. */
export type LoggedAction =
  | { kind: 'attack'; by: BattleWho; target: BattleWho; result: 'hit' | 'crit' | 'miss'; amount: number; type: string; what: string }
  | { kind: 'save'; by: BattleWho | null; who: BattleWho; ability: Ability; made: boolean; concentration: boolean; dc: number | null; what: string }
  | { kind: 'damage'; by: BattleWho; target: BattleWho; amount: number; type: string; what: string; save: 'none' | 'failed' | 'saved' | 'unknown'; half: boolean; ability: Ability };

export type SlotChoice = { kind: 'slot'; level: number } | { kind: 'pact'; level: number } | { kind: 'points'; level: number; cost: number } | { kind: 'free'; level: number } | { kind: 'item'; level: number; from: string };

/** How a way of casting reads on a button: "2nd-level slot", "Pact slot (1st)", "3rd level · 5 points". */
export function choiceLabel(ch: SlotChoice): string {
  if (ch.kind === 'pact') return `Pact slot (${ordinal(ch.level)})`;
  if (ch.kind === 'points') return `${ordinal(ch.level)} level · ${ch.cost} points`;
  if (ch.kind === 'free') return 'Without a slot';
  if (ch.kind === 'item') return `From ${ch.from} (${ordinal(ch.level)})`;
  return `${ordinal(ch.level)}-level slot`;
}

type Update = (fn: (c: Character) => void) => void;

let nextId = 1;

/** The roll history is kept between visits: the newest rolls, with long texts cut short. */
const LOG_KEY = 'arcane-tome:rolls';
const LOG_KEEP = 40;

function loadLog(): RollEntry[] {
  try {
    const raw = localStorage.getItem(LOG_KEY);
    const list: unknown = raw ? JSON.parse(raw) : [];
    if (!Array.isArray(list)) return [];
    const ok = list.filter((e): e is RollEntry => !!e && typeof e === 'object' && typeof (e as RollEntry).id === 'number' && Array.isArray((e as RollEntry).lines)).slice(0, LOG_KEEP);
    nextId = Math.max(nextId, ...ok.map((e) => e.id + 1));
    return ok;
  } catch {
    return [];
  }
}

function saveLog(log: RollEntry[]) {
  try {
    const slim = log.slice(0, LOG_KEEP).map((e) => ({ ...e, lines: e.lines.map((l) => (l.detail.length > 300 ? { ...l, detail: `${l.detail.slice(0, 300)}…` } : l)) }));
    localStorage.setItem(LOG_KEY, JSON.stringify(slim));
  } catch {
    /* Storage full or blocked: the history just isn't kept. */
  }
}

function d20Expr(mod: number, adv: Advantage): string {
  const base = adv === 'adv' ? '2d20kh1' : adv === 'dis' ? '2d20kl1' : '1d20';
  return withModifier(base, mod);
}

const capital = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

interface Mode {
  adv: Advantage;
  /** Why the roll has (or doesn't have) Advantage, and which effects add dice. */
  note: string;
  /** Dice from effects like Bless, e.g. "+1d4". */
  extra: string;
  autoFail: string | null;
}
const natOf = (r: RollResult): 20 | 1 | undefined => {
  const n = naturalD20(r);
  return n === 20 ? 20 : n === 1 ? 1 : undefined;
};

interface Crit {
  element?: FxElement;
  headline?: string;
}

interface Tally {
  look: StrikeLook;
  element: FxElement;
}

/** Throws the dice (an attack's in two throws: to hit, then damage), then reveals the result. */
function stage(phases: DicePhase[], origin: Point, present: () => void, crit: Crit = {}, tally?: Tally) {
  throwPhases(phases, { from: origin, critElement: crit.element, critHeadline: crit.headline, look: tally?.look, element: tally?.element, onSettled: present });
}

export function useTableState(char: Character, update: Update) {
  const [log, setLog] = useState<RollEntry[]>(loadLog);
  useEffect(() => saveLog(log), [log]);
  const logRef = useRef(log);
  logRef.current = log;
  // The creature list, for enemies whose stats you've chosen to reveal.
  const cat = useCatalog();
  const creaturesRef = useRef<CreatureDef[]>([]);
  creaturesRef.current = cat?.creatures ?? [];
  const [latest, setLatest] = useState<RollEntry | null>(null);
  const [adv, setAdv] = useState<Advantage>('normal');
  const [targetAc, setTargetAc] = useState<number | null>(null);
  const charRef = useRef(char);
  charRef.current = char;
  const advRef = useRef(adv);
  advRef.current = adv;
  const acRef = useRef(targetAc);
  acRef.current = targetAc;

  const push = useCallback((e: Omit<RollEntry, 'id' | 'time'>) => {
    const entry: RollEntry = { ...e, id: nextId++, time: Date.now() };
    // A buzz on a natural 20 or 1 (phones that can vibrate).
    const nats = e.lines.filter((l) => l.kind === 'd20').map((l) => l.nat);
    if (nats.includes(20)) void buzz('crit');
    else if (nats.includes(1)) void buzz('fumble');
    setLog((l) => [entry, ...l].slice(0, 200));
    setLatest(entry);
    return entry;
  }, []);

  /** Consumes the one-shot advantage toggle. */
  const takeAdv = useCallback((): Advantage => {
    const a = advRef.current;
    if (a !== 'normal') setAdv('normal');
    return a;
  }, []);

  const spendTime = useCallback(
    (t: CastingTime) => {
      if (t === 'other') return;
      update((c) => {
        if (t === 'action') c.turn.action = true;
        if (t === 'bonus') c.turn.bonus = true;
        if (t === 'reaction') c.turn.reaction = true;
      });
    },
    [update],
  );

  /**
   * Works out a d20 test's Advantage from your choice plus your conditions (one of each
   * cancels out, as the rules say), and the dice effects like Bless add.
   */
  const modeFor = useCallback(
    (kind: TestKind, against: { adv: string[]; dis: string[] } = { adv: [], dis: [] }): Mode => {
      const c = charRef.current;
      const manual = takeAdv();
      const m = rollMode(c, kind);
      // Your own conditions and effects, plus what your target's conditions add (a Prone foe within 5 feet…).
      const advWhy = [...(manual === 'adv' ? ['your choice'] : []), ...m.adv, ...against.adv];
      const disWhy = [...(manual === 'dis' ? ['your choice'] : []), ...m.dis, ...against.dis];
      const adv: Advantage = advWhy.length && disWhy.length ? 'normal' : advWhy.length ? 'adv' : disWhy.length ? 'dis' : 'normal';
      const bonus = effectDice(c, kind);
      const notes: string[] = [];
      if (advWhy.length && disWhy.length) notes.push(`Advantage (${advWhy.join(', ')}) and Disadvantage (${disWhy.join(', ')}) cancel out`);
      else if (adv === 'adv') notes.push(`Advantage: ${advWhy.join(', ')}`);
      else if (adv === 'dis') notes.push(`Disadvantage: ${disWhy.join(', ')}`);
      if (bonus.names.length) notes.push(`+ ${bonus.names.join(', ')}`);
      return { adv, note: notes.join(' · '), extra: bonus.expr, autoFail: m.autoFail };
    },
    [takeAdv],
  );

  /** A warning when a condition stops you acting, shown on the result rather than blocking the tap. */
  const actingWarning = () => {
    const by = incapacitatedBy(charRef.current);
    return by ? `${by}: you can't take actions` : '';
  };

  /** Ability checks, saves, skills, initiative. */
  const test = useCallback(
    (title: string, b: Breakdown, originEl?: Element | null, subtitle?: string, kind: TestKind = { type: 'check', ability: 'str' }) => {
      const mode = modeFor(kind);
      const c = charRef.current;
      const battleSave = kind.type === 'save' && inBattle(c);
      if (mode.autoFail) {
        if (battleSave) update((d) => void logEvent(d, { kind: 'save', by: forcedBy(d), target: youWho(d), what: title, ability: kind.ability, dc: null, saved: false, low: 0, high: 0, type: '', roll: uid() }));
        push({
          title,
          subtitle,
          lines: [{ label: 'Automatic failure', total: 0, detail: `${mode.autoFail}: you automatically fail Strength and Dexterity saving throws.`, kind: 'info' }],
        });
        return;
      }
      const r = safeRoll(d20Expr(b.total, mode.adv) + mode.extra);
      const entry = {
        title,
        subtitle: [subtitle, mode.note].filter(Boolean).join(' · ') || undefined,
        lines: [{ label: title, total: r.total, detail: describe(r), kind: 'd20' as const, nat: natOf(r) }],
        ...(battleSave ? { saveCheck: { who: youWho(c), ability: kind.ability, done: false } } : {}),
      };
      stage(plain(diceOf(r, undefined, true)), centerOf(originEl), () => push(entry), { headline: 'NATURAL 20!' });
    },
    [push, modeFor, update],
  );

  /** Rolls your initiative (with any Advantage you have) and returns it, for the turn order. */
  const rollInitiative = useCallback(
    (originEl?: Element | null): number => {
      const c = charRef.current;
      const b = initiativeOf(c);
      const mode = modeFor({ type: 'initiative' });
      const r = safeRoll(d20Expr(b.total, mode.adv) + mode.extra);
      stage(plain(diceOf(r, undefined, true)), centerOf(originEl), () =>
        push({ title: 'Initiative', subtitle: mode.note || undefined, lines: [{ label: 'Initiative', total: r.total, detail: describe(r), kind: 'd20', nat: natOf(r) }] }),
      );
      return r.total;
    },
    [push, modeFor],
  );

  const freeRoll = useCallback(
    (expression: string, label?: string, originEl?: Element | null, element?: FxElement) => {
      const r = safeRoll(expression);
      const single = naturalD20(r) !== undefined;
      const entry = {
        title: label ?? expression,
        lines: [{ label: r.successes !== undefined ? 'Successes' : 'Total', total: r.total, detail: describe(r), kind: 'dice' as const, nat: natOf(r) }],
        element,
      };
      stage(plain(diceOf(r, element, single)), centerOf(originEl), () => push(entry), { element, headline: 'NATURAL 20!' });
    },
    [push],
  );

  /** A saved die from the Dice page: a formula, or a die with its own labelled faces. */
  const rollCustom = useCallback(
    (die: CustomDie, originEl?: Element | null) => {
      if (die.kind === 'formula') {
        freeRoll(resolveTokens(die.formula, charRef.current), die.name, originEl, die.element);
        return;
      }
      const faces = die.faces.filter((f) => f.trim());
      if (faces.length < 2) return;
      const count = Math.max(1, Math.min(10, die.count));
      const landed = Array.from({ length: count }, () => faces[rollDie(faces.length) - 1]);
      const entry = {
        title: die.name,
        element: die.element,
        lines: [{ label: count > 1 ? `${count} dice` : 'Result', total: 0, text: landed.join(', '), detail: `${count}× d${faces.length} [${faces.join(' / ')}]`, kind: 'dice' as const }],
      };
      const specs = landed.map((v) => ({ sides: faces.length, value: v, faces, element: die.element }));
      stage(plain(specs), centerOf(originEl), () => push(entry));
    },
    [freeRoll, push],
  );

  /**
   * One attack roll (+ damage on a hit). Shared by weapons and attack spells. Returns the
   * result lines, and the attack and damage rolls for the tally.
   */
  const attackOnce = (
    toHit: Breakdown,
    mode: Mode,
    damage: { dice: string; type: string; known: Part[] }[],
    dmgBonus: number,
    look: { element?: FxElement; orb: boolean },
    vs?: Vs,
  ) => {
    const atk = safeRoll(d20Expr(toHit.total, mode.adv) + mode.extra);
    const nat = naturalD20(atk);
    // At an enemy: its AC as you know it (null while unknown). Otherwise the Target AC box.
    const ac = vs ? vs.ac : acRef.current;
    // Without a target AC the app can't know whether it hit ('none'): damage is still rolled,
    // labelled for the DM to confirm, rather than the attack being assumed to land.
    let outcome: Outcome = nat === 20 ? 'crit' : nat === 1 ? 'miss' : ac !== null ? (atk.total >= ac ? 'hit' : 'miss') : 'none';
    // A hit from within 5 feet on a Paralyzed or Unconscious foe is a critical hit.
    if (vs?.autoCrit && outcome === 'hit') outcome = 'crit';
    const unknown = outcome === 'none';
    const at = vs ? ` vs ${vs.name}` : '';
    const lines: RollLine[] = [
      {
        label: 'Attack',
        total: atk.total,
        detail:
          describe(atk) +
          (ac !== null ? `${at} (AC ${ac})` : unknown ? (vs ? `${at}: its AC isn't known, so tap Hit or Miss once your DM says` : ` · no target AC set: ask your DM whether ${atk.total} hits`) : at) +
          (vs?.autoCrit && outcome === 'crit' && nat !== 20 ? ` · ${vs.autoCrit}` : ''),
        kind: 'd20',
        nat: natOf(atk),
        outcome,
      },
    ];
    const known = toHit.parts.map((p) => ({ label: shortLabel(p.label), value: p.value }));
    const attackRow = counted([{ r: atk, known, element: look.element, test: true, orb: look.orb }], atk.total, 'to hit', attackVerdict(outcome, nat, ac));
    const hits: { r: RollResult; known: Part[]; element: FxElement; orb: boolean }[] = [];
    let dealt = 0;
    const pieces: { amount: number; type: string; what: string }[] = [];
    if (outcome !== 'miss') {
      damage.forEach((d, i) => {
        const r = safeRoll(i === 0 ? withModifier(d.dice, dmgBonus) : d.dice, { critical: outcome === 'crit' });
        dealt += Math.max(0, r.total);
        lines.push({ label: `${capital(d.type)} damage${unknown ? ' (if it hits)' : ''}`, total: Math.max(0, r.total), detail: describe(r), kind: 'damage', outcome });
        hits.push({ r, known: d.known, element: d.type as FxElement, orb: look.orb });
        pieces.push({ amount: Math.max(0, r.total), type: d.type, what: '' });
      });
      // Your marks on the target (Hunter's Mark, Hex) add their dice to each hit, doubled on a crit.
      for (const m of vs?.marks ?? []) {
        const r = safeRoll(m.dice, { critical: outcome === 'crit' });
        dealt += Math.max(0, r.total);
        lines.push({ label: `${m.name} (${capital(m.type)})${unknown ? ' (if it hits)' : ''}`, total: Math.max(0, r.total), detail: describe(r), kind: 'damage', outcome });
        hits.push({ r, known: [], element: (m.type || 'force') as FxElement, orb: look.orb });
        pieces.push({ amount: Math.max(0, r.total), type: m.type, what: m.name });
      }
    }
    if (nat === 1) outcome = 'miss';
    return { lines, outcome, dealt, attackRow, hits, pieces, total: atk.total, nat };
  };

  /**
   * An attack at your current target: its AC (or null when unknown), Advantage or Disadvantage
   * from its conditions, critical hits it can't avoid, and your marks on it (yours only: a
   * companion's hits don't carry your Hunter's Mark).
   */
  const vsFor = (e: Enemy, ranged: boolean, yours: boolean): Vs => {
    const a = attackAgainst(e, ranged);
    return { id: e.id, name: e.name, ac: knownAc(e, creaturesRef.current), adv: a.adv, dis: a.dis, autoCrit: a.autoCrit, marks: yours ? markDamage(e) : [] };
  };
  const vsTarget = (c: Character, ranged: boolean, yours: boolean): Vs | undefined => {
    const e = targetOf(c);
    return e ? vsFor(e, ranged, yours) : undefined;
  };

  /** What damage does to an enemy, in words: "Goblin 1 takes 7 (resists fire: halved)". */
  const landText = (enemyId: string, pieces: Pick<DamagePiece, 'amount' | 'type'>[]): string => {
    const e = charRef.current.enemies.find((x) => x.id === enemyId);
    if (!e) return '';
    const notes = pieces.map((p) => damageTo(e, p.amount, p.type).note).filter(Boolean);
    const took = pieces.reduce((a, p) => a + damageTo(e, p.amount, p.type).amount, 0);
    return `${e.name} takes ${took}${notes.length ? ` (${[...new Set(notes)].join('; ')})` : ''}`;
  };

  /** Records damage on an enemy (after its resistances); returns notes on what changed it. */
  const applyPieces = (enemyId: string, pieces: DamagePiece[], key: string): string => {
    const text = landText(enemyId, pieces);
    if (!text) return '';
    update((d) => {
      const x = d.enemies.find((y) => y.id === enemyId);
      if (x) for (const p of pieces) hurt(x, { roll: key, who: p.who, name: p.name, amount: p.amount, type: p.type, what: p.what });
    });
    return text;
  };

  /** Who's acting now in initiative, when it's someone else's turn (their damage to you is theirs). */
  const actingNow = (c: Character): BattleWho | null => {
    const x = c.fight?.order[c.fight.turn];
    if (!x) return null;
    if (x.kind === 'enemy') return enemyWho({ id: x.ref, name: x.name });
    if (x.kind === 'ally') return allyWho(x.name);
    return null;
  };
  /** A save made on an enemy's turn is against that enemy; on anyone else's, against no one in particular. */
  const forcedBy = (c: Character): BattleWho | null => {
    const w = actingNow(c);
    return w?.side === 'enemy' ? w : null;
  };

  /**
   * Damage with no attack roll (a feature, a companion's breath): at your target it waits for
   * the answer, its save (Failed or Saved) or whether it landed, and in the battle it counts as
   * a range until then. Pressing a feature doesn't always mean its damage hit something, so
   * nothing lands on its own. Returns the roll's target for its result card, if any.
   */
  const noteEffect = (pieces: RolledDamage[], what: string, by: BattleWho, save: { ability: Ability; dc: number | null; half: boolean } | null): RollTarget | null => {
    if (!pieces.some((p) => p.amount > 0)) return null;
    const c = charRef.current;
    const e = targetOf(c);
    const roll = uid();
    const kind = save ? ('save' as const) : ('damage' as const);
    const how = save ? { ability: save.ability, dc: save.dc, saved: null, half: save.half } : { result: 'unknown' as const };
    update((d) => void logEvent(d, withDamage(d, { kind, by, target: e ? enemyWho(e) : null, what, ...how, pieces, roll })));
    if (!e) return null;
    return { key: roll, kind: save ? 'save' : 'effect', pieces: pieces.map((p) => ({ ...p, who: p.who, name: p.name })), half: save?.half ?? false, enemies: [{ id: e.id, name: e.name, state: 'pending' }] };
  };

  /**
   * An attack roll, kept in the battle (with its damage: certain, or from nothing to all of it
   * while the DM hasn't said whether it hit). At an enemy it also lands or waits, as atTarget does.
   */
  const noteAttack = (
    vs: Vs | undefined,
    res: { outcome: Outcome; pieces: { amount: number; type: string; what: string }[]; total: number; nat?: number },
    what: string,
    who: DamagePiece['who'],
    name: string,
    by: BattleWho,
  ): { target: RollTarget; lines: RollLine[] } | null => {
    const at = vs ? atTarget(vs, res, what, who, name) : null;
    const pieces: RolledDamage[] = res.pieces.map((p) => ({ ...p, what: p.what || what, who, name }));
    const result = res.outcome === 'none' ? 'unknown' : res.outcome === 'crit' ? 'crit' : res.outcome === 'miss' ? 'miss' : 'hit';
    const roll = at?.target.key ?? uid();
    update((d) => void logEvent(d, withDamage(d, { kind: 'attack', by, target: vs ? enemyWho(vs) : null, what, result, pieces, roll })));
    return at;
  };

  /**
   * An attack's record at its target: the damage lands now on a hit or crit, waits for the DM's
   * Hit or Miss when the AC isn't known, and a miss changes nothing.
   */
  const atTarget = (
    vs: Vs,
    res: { outcome: Outcome; pieces: { amount: number; type: string; what: string }[]; total: number; nat?: number },
    what: string,
    who: DamagePiece['who'],
    name: string,
  ): { target: RollTarget; lines: RollLine[] } => {
    const pieces: DamagePiece[] = res.pieces.map((p) => ({ ...p, what: p.what || what, who, name }));
    const key = uid();
    const state = res.outcome === 'none' ? 'pending' : res.outcome === 'miss' ? 'miss' : 'hit';
    const lines: RollLine[] = [];
    if (state === 'hit' && pieces.length) lines.push({ label: 'Damage dealt', total: 0, text: '✓', detail: applyPieces(vs.id, pieces, key), kind: 'info' });
    return { target: { key, kind: 'attack', total: res.total, nat: res.nat, pieces, enemies: [{ id: vs.id, name: vs.name, state }] }, lines };
  };

  /** Adds a line to a result already shown (and brings it back up). */
  const amend = (entryId: number, fn: (e: RollEntry) => RollEntry) => {
    const entry = logRef.current.find((e) => e.id === entryId);
    if (!entry) return;
    const next = fn(entry);
    setLog((l) => l.map((e) => (e.id === entryId ? next : e)));
    setLatest(next);
  };

  const label = (outcome: Outcome, dealt: number, type: string) =>
    outcome === 'miss' ? 'MISS' : outcome === 'crit' ? `CRIT! ${dealt}` : `${dealt}${type ? ` ${type}` : ''}${outcome === 'none' ? '?' : ''}`;

  /**
   * A weapon attack. Normally one of the attacks of your Attack action (Extra Attack gives more
   * than one, counted on the turn). With `light`, it's the Light property's extra attack instead:
   * after attacking with a different Light weapon in the Attack action, once per turn, as a Bonus
   * Action (or as part of the Attack action with the Nick mastery), with no ability modifier on its
   * damage unless it's negative or you have the Two-Weapon Fighting style. Things out of turn are
   * noted on the result, not blocked: the DM rules, and the turn may not have been started.
   */
  const attack = useCallback(
    (w: Weapon, originEl?: Element | null, opts: { light?: boolean } = {}) => {
      const c = charRef.current;
      const vs = vsTarget(c, w.ranged, true);
      const mode = modeFor({ type: 'attack' }, vs);
      const ability = weaponAbility(c, w);
      const mod = abilityModOf(c, ability);
      const light = !!opts.light;
      const extra = light ? lightExtraDamageBonus(c, w) : null;
      const dmgBonus = extra ? extra.bonus : mod + w.magicBonus;
      const damage = w.damage.map((d, i) => ({ ...d, known: i === 0 ? [...(extra && !extra.addsMod ? [] : [{ label: ABBR(ability), value: mod }]), { label: 'MAGIC', value: w.magicBonus }] : [] }));
      // An item's power that's on (Flame Tongue ablaze) joins every hit with this weapon.
      const lit = activeDamage(c, w);
      for (const { power } of lit) damage.push({ dice: tidyDice(resolveTokens(power.dice, c)), type: (power.damageType || w.damage[0]?.type || 'force') as DamageType, known: [] });
      // Its look, if you chose one (a frost blade's ice), else its damage type's.
      const element = (w.fx?.element ?? w.damage[0]?.type ?? 'bludgeoning') as FxElement;
      const shape = w.fx?.shape ?? (w.ranged ? 'bolt' : 'touch');
      const res = attackOnce(weaponAttack(c, w), mode, damage, dmgBonus, { orb: false }, vs);
      const warn = actingWarning();
      const from = centerOf(originEl);
      const to = fx.defaultTarget(from);
      const per = attacksPerAction(c);
      // By your DM's ruling, after the Nick swing: one more off-hand swing, as your Bonus Action.
      const ruled = lightAfterNick(c);
      const bonusSwing = light && ruled && c.turn.lightExtra && !c.turn.lightBonus;
      const nick = light && hasNick(w) && !bonusSwing;
      const turnNotes: string[] = [];
      if (light) {
        turnNotes.push(bonusSwing ? 'Off-hand swing again: your Bonus Action (your DM’s ruling)' : nick ? 'Light extra attack, part of the Attack action (Nick)' : 'Light extra attack: your Bonus Action');
        if (!c.turn.lightWith.some((id) => id !== w.id)) turnNotes.push('it needs the Attack action with a different Light weapon first this turn');
        if (c.turn.lightExtra && !bonusSwing) turnNotes.push(ruled ? 'you’ve made both off-hand swings this turn' : 'you’ve already made it this turn');
        else if (!nick && c.turn.bonus) turnNotes.push('your Bonus Action is already used');
        if (extra) turnNotes.push(extra.why);
        update((d) => {
          if (bonusSwing) {
            d.turn.lightBonus = true;
            d.turn.bonus = true;
            return;
          }
          d.turn.lightExtra = true;
          if (!nick) d.turn.bonus = true;
        });
      } else {
        const n = c.turn.attacks + 1;
        if (per.count > 1 || n > 1) turnNotes.push(n <= per.count ? `Attack ${n} of ${per.count}${per.from ? ` (${per.from})` : ''}` : `Attack ${n}: more than your Attack action’s ${per.count} (start a New turn?)`);
        update((d) => {
          d.turn.action = true;
          d.turn.attacks += 1;
          if (isLight(w) && !d.turn.lightWith.includes(w.id)) d.turn.lightWith.push(w.id);
        });
      }
      const phases = [phaseOf([res.attackRow])];
      if (res.hits.length) phases.push(phaseOf([counted(res.hits, res.dealt, unitOf(w.damage.map((d) => d.type)), undefined, res.outcome === 'crit')]));
      stage(
        phases,
        from,
        () => {
          const travels = shape === 'bolt' || shape === 'ray' || shape === 'line' || shape === 'cone';
          perform({ element, shape, from: travels ? from : to, to, power: 0, outcome: res.outcome, label: label(res.outcome, res.dealt, '') });
          const at = noteAttack(vs, res, w.name, 'you', '', youWho(charRef.current));
          push({
            title: vs ? `${w.name} → ${vs.name}` : w.name,
            subtitle: [warn, ...turnNotes, ...lit.map((x) => `${x.item.name}: ${x.power.name} (+${x.power.dice}${x.power.damageType ? ` ${x.power.damageType}` : ''})`), mode.note, w.mastery ? `Mastery: ${w.mastery}` : ''].filter(Boolean).join(' · ') || undefined,
            lines: at ? [...res.lines, ...at.lines] : res.lines,
            element,
            ...(res.outcome !== 'miss' ? { boost: { crit: res.outcome === 'crit', attacker: '', used: [], weapon: w.id } } : {}),
            ...(at ? { targets: [at.target] } : {}),
          });
        },
        { element, headline: 'CRITICAL!' },
        { look: weaponLook(w.name, w.damage[0]?.type ?? '', w.ranged), element },
      );
    },
    [push, modeFor, update],
  );

  /** The companion as it is now (the button may hold an older copy). */
  const liveCompanion = (comp: Companion) => charRef.current.companions.find((k) => k.id === comp.id) ?? comp;

  /**
   * A companion's roll: the Advantage you set by hand plus its own conditions (yours aren't
   * its), cancelling as the rules say. Your effects like Bless don't carry over to it.
   */
  const companionMode = (comp: Companion, kind: TestKind, against: { adv: string[]; dis: string[] } = { adv: [], dis: [] }): Mode => {
    const manual = takeAdv();
    const m = rollMode(comp, kind);
    const advWhy = [...(manual === 'adv' ? ['your choice'] : []), ...m.adv, ...against.adv];
    const disWhy = [...(manual === 'dis' ? ['your choice'] : []), ...m.dis, ...against.dis];
    const adv: Advantage = advWhy.length && disWhy.length ? 'normal' : advWhy.length ? 'adv' : disWhy.length ? 'dis' : 'normal';
    const note =
      advWhy.length && disWhy.length
        ? `Advantage (${advWhy.join(', ')}) and Disadvantage (${disWhy.join(', ')}) cancel out`
        : adv === 'adv'
          ? `Advantage: ${advWhy.join(', ')}`
          : adv === 'dis'
            ? `Disadvantage: ${disWhy.join(', ')}`
            : '';
    return { adv, note, extra: '', autoFail: m.autoFail };
  };

  const TURN_PART: Partial<Record<CompanionAction['kind'] | CastingTime, 'action' | 'bonus' | 'reaction'>> = { action: 'action', bonus: 'bonus', reaction: 'reaction' };
  const TURN_NAME = { action: 'Action', bonus: 'Bonus Action', reaction: 'Reaction' } as const;

  /**
   * Marks what a companion used this turn, and says (rather than blocks) when it couldn't:
   * it already used that part of its turn, or a condition stops it acting.
   */
  const spendCompanion = (comp: Companion, kind: CompanionAction['kind'] | CastingTime): string => {
    const live = liveCompanion(comp);
    const part = TURN_PART[kind];
    const warnings: string[] = [];
    const by = incapacitatedBy(live);
    if (by && kind !== 'trait') warnings.push(`${by}: it can't take actions`);
    if (part && live.turn[part]) warnings.push(`It already used its ${TURN_NAME[part]} this turn`);
    if (part)
      update((d) => {
        const k = d.companions.find((x) => x.id === comp.id);
        if (k) k.turn[part] = true;
      });
    return warnings.join(' · ');
  };

  /** One of a companion's actions: an attack, a saving-throw effect, or a rule to read. */
  const companionAct = useCallback(
    (comp: Companion, action: CompanionAction, originEl?: Element | null) => {
      const c = charRef.current;
      const title = `${comp.name}: ${action.name}`;
      const warn = spendCompanion(comp, action.kind);
      const from = centerOf(originEl);
      const type = actionType(liveCompanion(comp), action) || 'bludgeoning';
      const element = type as FxElement;
      const dice = actionDice(action, c, comp);
      const damage = dice && isValid(dice) ? [{ dice, type, known: [] as Part[] }] : [];
      // Extra damage of its essence type from your level (a drake's Magic Fang).
      const extra = actionExtra(action, c, comp);
      if (damage.length && extra && isValid(extra)) damage.push({ dice: extra, type: liveCompanion(comp).essence || type, known: [] as Part[] });
      // More damage on the same hit, of its own type (a Poison Jab's 1d4 Poison).
      if (damage.length && action.attack) for (const m of actionMore(action, c, comp)) if (isValid(m.dice)) damage.push({ dice: m.dice, type: m.type || type, known: [] as Part[] });
      if (action.attack) {
        const toHit = compEval(comp, action.toHit, c) ?? 0;
        const vs = vsTarget(c, action.attack === 'ranged', false);
        const mode = companionMode(liveCompanion(comp), { type: 'attack' }, vs);
        const res = attackOnce({ total: toHit, parts: [{ label: 'Attack bonus', value: toHit }] }, mode, damage, 0, { orb: false }, vs);
        const to = fx.defaultTarget(from);
        const phases = [phaseOf([res.attackRow])];
        if (res.hits.length) phases.push(phaseOf([counted(res.hits, res.dealt, type, undefined, res.outcome === 'crit')]));
        stage(
          phases,
          from,
          () => {
            perform({ element, shape: action.attack === 'ranged' ? 'bolt' : 'touch', from: action.attack === 'ranged' ? from : to, to, power: 0, outcome: res.outcome, label: label(res.outcome, res.dealt, '') });
            const at = noteAttack(vs, res, action.name, 'companion', comp.name, companionWho(comp));
            push({
              title: vs ? `${title} → ${vs.name}` : title,
              subtitle: [warn, action.reach, mode.note].filter(Boolean).join(' · ') || undefined,
              lines: at ? [...res.lines, ...at.lines] : res.lines,
              element,
              ...(res.outcome !== 'miss' ? { boost: { crit: res.outcome === 'crit', attacker: comp.id, used: [] } } : {}),
              ...(at ? { targets: [at.target] } : {}),
            });
          },
          { element, headline: 'CRITICAL!' },
          { look: weaponLook(action.name, type, action.attack === 'ranged'), element },
        );
        return;
      }
      const lines: RollLine[] = [];
      let verdict: Verdict | undefined;
      if (action.save) {
        const dc = compEval(comp, action.dc, c);
        lines.push({ label: `${ABILITY_NAMES[action.save]} save`, total: dc ?? 0, detail: dc === null ? 'Set this action’s DC to see it here.' : `DC ${dc}`, kind: 'info' });
        if (dc !== null) verdict = { text: `DC ${dc}`, tone: 'info', note: `${ABBR(action.save)} save` };
      }
      // Healing it gives (a steed's Healing Touch): rolled, then given to you or a companion from the result.
      const heal = damage.length ? '' : actionHeal(action, c, comp);
      if (heal && isValid(heal)) {
        const r = safeRoll(heal);
        const healed = Math.max(0, r.total);
        lines.push({ label: 'Healing', total: healed, detail: describe(r), kind: 'healing' });
        stage(
          [phaseOf([counted([{ r, known: [], element: 'healing', orb: true }], healed, 'healing')])],
          from,
          () => {
            perform({ element: 'healing', shape: 'touch', from, power: 1, outcome: 'hit', label: `+${healed}` });
            push({ title, subtitle: warn || undefined, lines, element: 'healing', healing: healed });
          },
          {},
          { look: 'orb', element: 'healing' },
        );
        return;
      }
      if (!damage.length) {
        push({ title, subtitle: warn || undefined, lines: lines.length ? lines : [{ label: action.kind === 'trait' ? 'Trait' : 'Used', total: 0, detail: action.text || action.name, kind: 'info' }] });
        return;
      }
      const r = safeRoll(damage[0].dice);
      const dealt = Math.max(0, r.total);
      lines.push({ label: `${capital(type)} damage`, total: dealt, detail: describe(r), kind: 'damage' });
      const effect = inBattle(c)
        ? noteEffect([{ amount: dealt, type, what: action.name, who: 'companion', name: comp.name }], action.name, companionWho(comp), action.save ? { ability: action.save, dc: compEval(comp, action.dc, c), half: /\bhalf\b/i.test(action.text) } : null)
        : null;
      stage(
        [phaseOf([counted([{ r, known: [], element, orb: true }], dealt, type, verdict)])],
        from,
        () => {
          perform({ element, shape: /cone|breath/i.test(action.text) ? 'cone' : 'burst', from, to: fx.defaultTarget(from), power: 1, outcome: 'hit', label: `${dealt} ${type}` });
          push({ title: effect ? `${title} → ${effect.enemies[0].name}` : title, subtitle: warn || undefined, lines, element, ...(effect ? { targets: [effect] } : {}) });
        },
        {},
        { look: 'orb', element },
      );
    },
    [push],
  );

  /** A companion's ability check or saving throw, with its conditions (a Paralyzed companion fails STR and DEX saves). */
  const companionTest = useCallback(
    (comp: Companion, what: string, bonus: number, originEl?: Element | null, kind: TestKind = { type: 'check', ability: 'str' }) => {
      const mode = companionMode(liveCompanion(comp), kind);
      const title = `${comp.name}: ${what}`;
      const battleSave = kind.type === 'save' && inBattle(charRef.current);
      if (mode.autoFail) {
        if (battleSave) update((d) => void logEvent(d, { kind: 'save', by: forcedBy(d), target: companionWho(comp), what, ability: kind.ability, dc: null, saved: false, low: 0, high: 0, type: '', roll: uid() }));
        push({ title, lines: [{ label: what, total: 0, detail: `Fails automatically: ${mode.autoFail}`, kind: 'info' }] });
        return;
      }
      const r = safeRoll(d20Expr(bonus, mode.adv));
      const entry = {
        title,
        subtitle: mode.note || undefined,
        lines: [{ label: what, total: r.total, detail: describe(r), kind: 'd20' as const, nat: natOf(r) }],
        ...(battleSave ? { saveCheck: { who: companionWho(comp), ability: kind.ability, done: false } } : {}),
      };
      stage(plain(diceOf(r, undefined, true)), centerOf(originEl), () => push(entry), { headline: 'NATURAL 20!' });
    },
    [push],
  );

  /** An attack with a weapon the companion wields: its own modifier and Proficiency Bonus, struck hit by hit like yours. */
  const companionWeapon = useCallback(
    (comp: Companion, w: Weapon, originEl?: Element | null) => {
      const c = charRef.current;
      const live = liveCompanion(comp);
      const vs = vsTarget(c, w.ranged, false);
      const mode = companionMode(live, { type: 'attack' }, vs);
      const ability = compWeaponAbility(live, w);
      const mod = compMod(live, ability);
      const damage = w.damage.map((d, i) => ({ ...d, known: i === 0 ? [{ label: ABBR(ability), value: mod }, { label: 'MAGIC', value: w.magicBonus }] : [] }));
      const element = (w.damage[0]?.type ?? 'bludgeoning') as FxElement;
      const res = attackOnce(companionWeaponAttack(live, w, c), mode, damage, mod + w.magicBonus, { orb: false }, vs);
      const warn = spendCompanion(comp, 'action');
      const from = centerOf(originEl);
      const to = fx.defaultTarget(from);
      const phases = [phaseOf([res.attackRow])];
      if (res.hits.length) phases.push(phaseOf([counted(res.hits, res.dealt, unitOf(w.damage.map((d) => d.type)), undefined, res.outcome === 'crit')]));
      stage(
        phases,
        from,
        () => {
          perform({ element, shape: w.ranged ? 'bolt' : 'touch', from: w.ranged ? from : to, to, power: 0, outcome: res.outcome, label: label(res.outcome, res.dealt, '') });
          const at = noteAttack(vs, res, w.name, 'companion', comp.name, companionWho(comp));
          push({
            title: `${comp.name}: ${w.name}${vs ? ` → ${vs.name}` : ''}`,
            subtitle: [warn, mode.note, w.mastery ? `Mastery: ${w.mastery}` : ''].filter(Boolean).join(' · ') || undefined,
            lines: at ? [...res.lines, ...at.lines] : res.lines,
            element,
            ...(res.outcome !== 'miss' ? { boost: { crit: res.outcome === 'crit', attacker: comp.id, used: [] } } : {}),
            ...(at ? { targets: [at.target] } : {}),
          });
        },
        { element, headline: 'CRITICAL!' },
        { look: weaponLook(w.name, w.damage[0]?.type ?? '', w.ranged), element },
      );
    },
    [push],
  );

  /**
   * A companion's reaction added to a hit already rolled (a drake's Infused Strikes): rolls its
   * dice, twice as many on a critical hit, adds the damage to that hit's result, and spends the
   * companion's reaction.
   */
  const boostHit = useCallback(
    (entryId: number, comp: Companion, action: CompanionAction, originEl?: Element | null) => {
      const c = charRef.current;
      const entry = logRef.current.find((e) => e.id === entryId);
      const key = `${comp.id}:${action.id}`;
      if (!entry?.boost || entry.boost.used.includes(key)) return;
      const dice = actionDice(action, c, comp);
      const type = actionType(liveCompanion(comp), action);
      const warn = spendCompanion(comp, 'reaction');
      const r = safeRoll(dice, { critical: entry.boost.crit });
      const dealt = Math.max(0, r.total);
      const line: RollLine = {
        label: `${comp.name}: ${action.name}${type ? ` (${capital(type)})` : ''}`,
        total: dealt,
        detail: [describe(r), entry.boost.crit && !r.unreadable ? 'dice doubled for the critical hit' : '', warn].filter(Boolean).join(' · '),
        kind: 'damage',
      };
      // At an enemy: the extra damage joins the hit's damage, landing now if it already hit, or
      // when you tap Hit if the DM hasn't said yet.
      const t = entry.targets?.[0];
      const piece: DamagePiece = { amount: dealt, type, what: action.name, who: 'companion', name: comp.name };
      const lines = [...entry.lines, line];
      if (t) {
        for (const en of t.enemies) if (en.state === 'hit') lines.push({ label: 'Damage dealt', total: 0, text: '✓', detail: applyPieces(en.id, [piece], t.key), kind: 'info' });
      }
      // In the battle: the companion's damage, certain on a hit, or waiting on the same Hit or Miss.
      const en0 = t?.enemies[0];
      update((d) => void logEvent(d, withDamage(d, { kind: 'damage', by: companionWho(comp), target: en0 ? enemyWho(en0) : null, what: action.name, ...(en0?.state === 'pending' ? { result: 'unknown' as const } : {}), pieces: [piece], roll: t?.key ?? uid() })));
      const next: RollEntry = {
        ...entry,
        lines,
        boost: { ...entry.boost, used: [...entry.boost.used, key] },
        ...(t && entry.targets ? { targets: [{ ...t, pieces: [...t.pieces, piece] }, ...entry.targets.slice(1)] } : {}),
      };
      setLog((l) => l.map((e) => (e.id === entryId ? next : e)));
      setLatest(next);
      const from = centerOf(originEl);
      perform({ element: (type || 'arcane') as FxElement, shape: 'burst', from, to: fx.defaultTarget(from), power: 0, outcome: 'hit', label: `+${dealt}${type ? ` ${type}` : ''}` });
    },
    [],
  );

  /**
   * An item's power added to your hit (Dragon Slayer against a Dragon, a charge for more): its
   * dice (doubled on a critical hit) join the hit's damage, and its charge or use is spent.
   */
  const itemHit = useCallback(
    (entryId: number, item: Item, power: ItemPower, originEl?: Element | null) => {
      const c = charRef.current;
      const entry = logRef.current.find((e) => e.id === entryId);
      const key = `item:${item.id}:${power.id}`;
      const live = c.inventory.find((x) => x.id === item.id);
      const p = live?.powers?.find((x) => x.id === power.id);
      if (!entry?.boost || entry.boost.used.includes(key) || !live || !p) return;
      const blocked = blockedBy(live, p);
      if (blocked) return;
      const weapon = c.weapons.find((w) => w.id === entry.boost!.weapon);
      const type = p.damageType || weapon?.damage[0]?.type || 'force';
      const r = safeRoll(tidyDice(resolveTokens(p.dice, c)), { critical: entry.boost.crit });
      const dealt = Math.max(0, r.total);
      update((d) => void spendPower(d, live.id, p.id));
      const left = live.charges && costAt(p) ? `${live.charges.max - live.charges.used - costAt(p)} charges left` : '';
      const line: RollLine = {
        label: `${live.name}: ${p.name} (${capital(type)})`,
        total: dealt,
        detail: [describe(r), entry.boost.crit && !r.unreadable ? 'dice doubled for the critical hit' : '', left].filter(Boolean).join(' · '),
        kind: 'damage',
      };
      const t = entry.targets?.[0];
      const piece: DamagePiece = { amount: dealt, type, what: `${live.name}: ${p.name}`, who: 'you', name: '' };
      const lines = [...entry.lines, line];
      if (t) for (const en of t.enemies) if (en.state === 'hit') lines.push({ label: 'Damage dealt', total: 0, text: '✓', detail: applyPieces(en.id, [piece], t.key), kind: 'info' });
      const en0 = t?.enemies[0];
      update((d) => void logEvent(d, withDamage(d, { kind: 'damage', by: youWho(d), target: en0 ? enemyWho(en0) : null, what: piece.what, ...(en0?.state === 'pending' ? { result: 'unknown' as const } : {}), pieces: [piece], roll: t?.key ?? uid() })));
      const next: RollEntry = { ...entry, lines, boost: { ...entry.boost, used: [...entry.boost.used, key] }, ...(t && entry.targets ? { targets: [{ ...t, pieces: [...t.pieces, piece] }, ...entry.targets.slice(1)] } : {}) };
      setLog((l) => l.map((e) => (e.id === entryId ? next : e)));
      setLatest(next);
      const from = centerOf(originEl);
      perform({ element: (p.fx?.element ?? type) as FxElement, shape: p.fx?.shape ?? 'burst', from, to: fx.defaultTarget(from), power: 0, outcome: 'hit', label: `+${dealt} ${type}` });
    },
    [update],
  );

  /** Its last charge spent: the d20 some items roll to see if they're destroyed. */
  const lastChargeLine = (item: Item, p: ItemPower, level?: number): RollLine[] => {
    const left = item.charges ? item.charges.max - item.charges.used - costAt(p, level) : 1;
    if (!item.charges || costAt(p, level) <= 0 || left > 0 || !lastChargeRoll(item)) return [];
    const r = safeRoll('1d20');
    return [{ label: 'Last charge: d20', total: r.total, detail: r.total === 1 ? `A 1: by its text, ${item.name} is destroyed.` : `${r.total}: it survives.`, kind: 'info' }];
  };

  /**
   * One of an item's powers, as a button: an attack roll, a saving throw (with its damage), a heal
   * or plain dice. Its charges or use are spent, a potion is drunk; it takes its action.
   */
  const itemUse = useCallback(
    (item: Item, power: ItemPower, originEl?: Element | null) => {
      const c = charRef.current;
      const live = c.inventory.find((x) => x.id === item.id) ?? item;
      const p = live.powers?.find((x) => x.id === power.id) ?? power;
      const title = `${live.name}: ${p.name}`;
      const blocked = blockedBy(live, p);
      if (blocked) {
        push({ title, lines: [{ label: 'Can’t use it now', total: 0, detail: blocked, kind: 'info' }] });
        return;
      }
      const warn = p.castingTime === 'other' ? '' : actingWarning();
      spendTime(p.castingTime);
      const tail = lastChargeLine(live, p);
      const left = live.charges && costAt(p) ? `${costAt(p)} charge${costAt(p) === 1 ? '' : 's'} spent, ${live.charges.max - live.charges.used - costAt(p)} left` : '';
      update((d) => void spendPower(d, live.id, p.id));
      const subtitle = [warn, left, p.consumes ? `${live.name} used up` : ''].filter(Boolean).join(' · ') || undefined;
      const from = centerOf(originEl);
      const type = p.damageType || 'force';
      const element = (p.fx?.element ?? (p.rollKind === 'healing' ? 'healing' : type)) as FxElement;
      const dice = p.dice.trim() ? tidyDice(resolveTokens(p.dice, c)) : '';
      const damage = dice && isValid(dice) && p.rollKind === 'damage' ? [{ dice, type: type as DamageType, known: [] as Part[] }] : [];
      if (p.attack) {
        const toHit = evalFormula(p.toHit || '{SPELLATK}', c) ?? 0;
        const vs = vsTarget(c, p.attack === 'ranged', true);
        const mode = modeFor({ type: 'attack' }, vs);
        const res = attackOnce({ total: toHit, parts: [{ label: 'Attack bonus', value: toHit }] }, mode, damage, 0, { orb: false }, vs);
        const to = fx.defaultTarget(from);
        const phases = [phaseOf([res.attackRow])];
        if (res.hits.length) phases.push(phaseOf([counted(res.hits, res.dealt, type, undefined, res.outcome === 'crit')]));
        stage(
          phases,
          from,
          () => {
            const shape = p.fx?.shape ?? (p.attack === 'ranged' ? 'bolt' : 'touch');
            const travels = shape === 'bolt' || shape === 'ray' || shape === 'line' || shape === 'cone';
            perform({ element, shape, from: travels ? from : to, to, power: 0, outcome: res.outcome, label: label(res.outcome, res.dealt, '') });
            const at = noteAttack(vs, res, title, 'you', '', youWho(charRef.current));
            push({ title: vs ? `${title} → ${vs.name}` : title, subtitle, lines: [...res.lines, ...(at ? at.lines : []), ...tail], element, ...(at ? { targets: [at.target] } : {}) });
          },
          { element, headline: 'CRITICAL!' },
          { look: 'orb', element },
        );
        return;
      }
      const lines: RollLine[] = [];
      let verdict: Verdict | undefined;
      const dc = p.save ? evalFormula(p.dc, c) : null;
      if (p.save) {
        lines.push({ label: `${ABILITY_NAMES[p.save]} save`, total: dc ?? 0, detail: dc === null ? 'Set this power’s DC to see it here.' : `DC ${dc}${dice ? (p.half ? ' · half damage on a success' : ' · no damage on a success') : ''}`, kind: 'info' });
        if (dc !== null) verdict = { text: `DC ${dc}`, tone: 'info', note: `${ABBR(p.save)} save` };
      }
      if (!dice || !isValid(dice)) {
        push({ title, subtitle, lines: [...(lines.length ? lines : [{ label: 'Used', total: 0, detail: p.text || p.name, kind: 'info' as const }]), ...tail], element });
        return;
      }
      const r = safeRoll(dice);
      const amount = Math.max(0, r.total);
      const healing = p.rollKind === 'healing';
      lines.push({ label: healing ? 'Healing' : p.rollKind === 'damage' ? `${capital(type)} damage` : 'Result', total: amount, detail: describe(r), kind: healing ? 'healing' : p.rollKind === 'damage' ? 'damage' : 'dice' });
      const effect = p.rollKind === 'damage' && inBattle(c) ? noteEffect([{ amount, type, what: title, who: 'you', name: '' }], title, youWho(c), p.save ? { ability: p.save, dc, half: p.half } : null) : null;
      stage(
        [phaseOf([counted([{ r, known: [], element, orb: true }], amount, healing ? 'healing' : type, verdict)])],
        from,
        () => {
          perform({ element, shape: p.fx?.shape ?? (healing ? 'aura' : /line|bolt/i.test(p.text) ? 'bolt' : 'burst'), from, to: healing ? undefined : fx.defaultTarget(from), power: 1, outcome: 'hit', label: healing ? `+${amount}` : `${amount} ${type}` });
          push({ title: effect ? `${title} → ${effect.enemies[0].name}` : title, subtitle, lines: [...lines, ...tail], element, ...(healing ? { healing: amount } : {}), ...(effect ? { targets: [effect] } : {}) });
        },
        {},
        { look: 'orb', element },
      );
    },
    [push, update, spendTime, modeFor],
  );

  /** A spell cast from an item (a wand's Fireball): your spellcasting, or the item's own DC; its charges spent. */
  const itemSpell = useCallback(
    (item: Item, power: ItemPower, spell: Spell, level: number, originEl?: Element | null) => {
      const c = charRef.current;
      const live = c.inventory.find((x) => x.id === item.id) ?? item;
      const p = live.powers?.find((x) => x.id === power.id) ?? power;
      const blocked = blockedBy(live, p, level);
      if (blocked) {
        push({ title: `${live.name}: ${p.name}`, lines: [{ label: 'Can’t use it now', total: 0, detail: blocked, kind: 'info' }] });
        return;
      }
      const tail = lastChargeLine(live, p, level);
      update((d) => void spendPower(d, live.id, p.id, level));
      const dc = Number(p.dc);
      cast({ ...spell, ...(Number.isFinite(dc) && dc > 0 ? { dcOverride: dc } : {}) }, { kind: 'item', level, from: live.name }, originEl, undefined);
      if (tail.length) push({ title: `${live.name}: last charge`, lines: tail });
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [push, update],
  );

  /** Turning a power on or off (Flame Tongue's flames): it takes its action to turn on. */
  const itemToggle = useCallback(
    (item: Item, power: ItemPower) => {
      const c = charRef.current;
      const live = c.inventory.find((x) => x.id === item.id);
      const p = live?.powers?.find((x) => x.id === power.id);
      if (!live || !p) return;
      const on = !p.active;
      if (on) spendTime(p.castingTime);
      update((d) => {
        const x = d.inventory.find((y) => y.id === live.id)?.powers?.find((y) => y.id === p.id);
        if (x) x.active = on;
      });
      push({ title: `${live.name}: ${p.name} ${on ? 'on' : 'off'}`, lines: [{ label: on ? 'On' : 'Off', total: 0, detail: on ? `Your hits${powerWeapon(live, p) ? ` with ${c.weapons.find((w) => w.id === powerWeapon(live, p))?.name ?? 'it'}` : ''} deal an extra ${p.dice}${p.damageType ? ` ${p.damageType}` : ''} damage.` : 'Its extra damage stops.', kind: 'info' }] });
    },
    [push, update, spendTime],
  );

  /** Dawn, without a Long Rest: an item's dawn charges and uses come back now. */
  const itemDawn = useCallback(
    (itemId: string) => {
      const c = charRef.current;
      const one = { ...c, inventory: c.inventory.filter((x) => x.id === itemId) };
      const draft = structuredClone(one);
      const rolled: number[] = [];
      const lines = rechargeItems(draft, 'dawn', (dice) => {
        const n = Math.max(0, safeRoll(dice).total);
        rolled.push(n);
        return n;
      });
      let k = 0;
      update((d) => {
        const item = d.inventory.find((x) => x.id === itemId);
        if (item) rechargeItems({ ...d, inventory: [item] }, 'dawn', () => rolled[k++] ?? 0);
      });
      push({ title: 'Dawn', lines: [{ label: 'Recharged', total: 0, detail: lines.join(' ') || 'Nothing to regain.', kind: 'info' }] });
    },
    [push, update],
  );

  /**
   * The DM's answer to an attack at an enemy whose AC you don't know: a hit lands the damage
   * (yours, your marks', a companion's reaction), and either way the answer narrows its AC.
   */
  const settleHit = useCallback((entryId: number, index: number, enemyId: string, hit: boolean) => {
    const entry = logRef.current.find((e) => e.id === entryId);
    const t = entry?.targets?.[index];
    const en = t?.enemies.find((x) => x.id === enemyId);
    if (!entry || !t || !en || en.state !== 'pending') return;
    const answer: Answer = hit ? 'hit' : 'miss';
    const fallback = { pieces: t.pieces, half: false };
    const plan = settlePlan(charRef.current, t.key, enemyId, answer, fallback);
    update((d) => {
      const x = d.enemies.find((y) => y.id === enemyId);
      if (x && t.total !== undefined) learnAc(x, t.total, hit, t.nat);
      settleRoll(d, t.key, enemyId, answer, fallback);
    });
    const detail = plan.already ? `Already answered in the battle` : hit ? landText(enemyId, plan.land) : t.kind === 'attack' ? `Missed ${en.name}` : `Didn’t land on ${en.name}`;
    amend(entryId, (e) => ({
      ...e,
      lines: [...e.lines, { label: hit ? 'Damage dealt' : t.kind === 'attack' ? 'Missed' : 'Didn’t land', total: 0, text: hit ? '✓' : '✕', detail: t.kind === 'attack' ? `${detail}. Noted toward its AC.` : `${detail}.`, kind: 'info', outcome: hit ? 'hit' : 'miss' }],
      targets: e.targets?.map((x, i) => (i === index ? { ...t, enemies: t.enemies.map((y) => (y.id === enemyId ? { ...y, state: hit ? 'hit' : 'miss' } : y)) } : x)),
      // A miss leaves nothing for a companion's reaction to add to.
      ...(hit ? {} : { boost: undefined }),
    }));
  }, []);

  /** A spell's saving throw, as the DM rolled it for one enemy: full damage on a failure, half (or none) on a success. */
  const settleSave = useCallback((entryId: number, index: number, enemyId: string, saved: boolean) => {
    const entry = logRef.current.find((e) => e.id === entryId);
    const t = entry?.targets?.[index];
    const en = t?.enemies.find((x) => x.id === enemyId);
    if (!entry || !t || !en || en.state !== 'pending') return;
    const answer: Answer = saved ? 'saved' : 'failed';
    const fallback = { pieces: t.pieces, half: !!t.half };
    const plan = settlePlan(charRef.current, t.key, enemyId, answer, fallback);
    update((d) => settleRoll(d, t.key, enemyId, answer, fallback));
    const detail = plan.already ? 'Already answered in the battle' : plan.land.some((p) => p.amount > 0) ? landText(enemyId, plan.land) : `${en.name} takes no damage`;
    amend(entryId, (e) => ({
      ...e,
      lines: [...e.lines, { label: `${en.name}: ${saved ? 'saved' : 'failed'}`, total: 0, text: saved ? '½' : '✓', detail, kind: 'info' }],
      targets: e.targets?.map((x, i) => (i === index ? { ...t, enemies: t.enemies.map((y) => (y.id === enemyId ? { ...y, state: saved ? 'saved' : 'failed' } : y)) } : x)),
    }));
  }, []);

  /** Moves a roll's damage from one enemy to another (it was meant for Goblin 3, not Goblin 2). */
  const moveRoll = useCallback((entryId: number, index: number, fromId: string, toId: string) => {
    const entry = logRef.current.find((e) => e.id === entryId);
    const t = entry?.targets?.[index];
    const from = t?.enemies.find((x) => x.id === fromId);
    const to = charRef.current.enemies.find((x) => x.id === toId);
    if (!entry || !t || !from || !to || fromId === toId) return;
    const landed = from.state === 'hit' || from.state === 'failed' || from.state === 'saved';
    const halved = from.state === 'saved';
    const pieces = halved ? (t.half ? t.pieces.map((p) => ({ ...p, amount: Math.floor(p.amount / 2) })) : []) : t.pieces;
    update((d) => {
      const a = d.enemies.find((y) => y.id === fromId);
      if (a) a.hits = a.hits.filter((h) => h.roll !== t.key);
      const b = d.enemies.find((y) => y.id === toId);
      if (b) retarget(d, t.key, fromId, b);
    });
    const detail = landed && pieces.length ? applyPieces(toId, pieces, t.key) : `Now at ${to.name}`;
    amend(entryId, (e) => ({
      ...e,
      title: e.title.replace(` → ${from.name}`, ` → ${to.name}`),
      lines: [...e.lines, { label: `Moved to ${to.name}`, total: 0, text: '↪', detail, kind: 'info' }],
      targets: e.targets?.map((x, i) => (i === index ? { ...t, enemies: t.enemies.map((y) => (y.id === fromId ? { ...y, id: to.id, name: to.name } : y)) } : x)),
    }));
  }, []);

  /**
   * The Constitution save to keep concentrating after taking damage: rolled with your save
   * bonus and conditions; a failure ends the spell, and its marks come off your enemies.
   */
  const concentrationSave = useCallback(
    (entryId: number, originEl?: Element | null) => {
      const c = charRef.current;
      const entry = logRef.current.find((e) => e.id === entryId);
      const k = entry?.concentration;
      if (!entry || !k || k.done) return;
      const finish = (line: RollLine) => {
        const next: RollEntry = { ...entry, lines: [...entry.lines, line], concentration: { ...k, done: true } };
        setLog((l) => l.map((e) => (e.id === entryId ? next : e)));
        setLatest(next);
      };
      if (c.spellcasting.concentratingOn !== k.spell) return finish({ label: 'Concentration', total: 0, detail: `You're no longer concentrating on ${k.spell}.`, kind: 'info' });
      const mode = modeFor({ type: 'save', ability: 'con' });
      const noteSave = (kept: boolean) => (d: Character) =>
        void logEvent(d, { kind: 'save', by: null, target: youWho(d), what: k.spell, ability: 'con', dc: k.dc, saved: kept, concentration: true, low: 0, high: 0, type: '', roll: uid() });
      // A summoning spell's creature goes with it.
      const going = summonsOf(c, k.spell).map((x) => x.name);
      const goes = going.length ? ` ${going.join(' and ')} disappear${going.length === 1 ? 's' : ''}.` : '';
      if (mode.autoFail) {
        update((d) => {
          endConcentration(d);
          noteSave(false)(d);
        });
        return finish({ label: `Concentration save (DC ${k.dc})`, total: 0, detail: `${mode.autoFail}: concentration on ${k.spell} ends.${goes}`, kind: 'info', outcome: 'miss' });
      }
      const r = safeRoll(d20Expr(savingThrow(c, 'con').total, mode.adv) + mode.extra);
      const kept = r.total >= k.dc;
      const marked = c.enemies.filter((e) => e.marks.some((m) => m.spell === k.spell)).map((e) => e.name);
      update((d) => {
        if (!kept) endConcentration(d);
        noteSave(kept)(d);
      });
      stage(plain(diceOf(r, undefined, true)), centerOf(originEl), () =>
        finish({
          label: `Concentration save (DC ${k.dc})`,
          total: r.total,
          detail: [describe(r), mode.note, kept ? `You keep ${k.spell}.` : `Failed: ${k.spell} ends${marked.length ? `, and its mark comes off ${marked.join(', ')}` : ''}.${goes}`].filter(Boolean).join(' · '),
          kind: 'd20',
          nat: natOf(r),
          outcome: kept ? 'hit' : 'miss',
        }),
      );
    },
    [modeFor, update],
  );

  /** A companion's turn starts over (its own initiative, or a new round). */
  const companionNewTurn = useCallback(
    (comp: Companion) =>
      update((d) => {
        const k = d.companions.find((x) => x.id === comp.id);
        if (k) k.turn = emptyTurn();
      }),
    [update],
  );

  /** Spell slots the spell can be cast with right now, lowest first. */
  const slotChoices = useCallback((spell: Spell, slots: number[], pact: { count: number; level: number }): SlotChoice[] => {
    const c = charRef.current;
    if (spell.level === 0) return [{ kind: 'free', level: 0 }];
    const out: SlotChoice[] = [];
    for (let lvl = spell.level; lvl <= 9; lvl++) {
      if (usesSpellPoints(c)) {
        const p = pointSlot(c, lvl);
        if (p.ok) out.push({ kind: 'points', level: lvl, cost: p.cost });
      } else if (slots[lvl - 1] - (c.spellcasting.slotsUsed[lvl - 1] ?? 0) > 0) out.push({ kind: 'slot', level: lvl });
    }
    if (pact.count - c.spellcasting.pactUsed > 0 && pact.level >= spell.level) out.push({ kind: 'pact', level: pact.level });
    return out;
  }, []);

  const cast = useCallback(
    /** targetIds: the enemies it's at (undefined: your current target; null or []: none). */
    (spell: Spell, choice: SlotChoice, originEl?: Element | null, targetIds?: string[] | null) => {
      const c = charRef.current;
      const current = targetOf(c);
      const chosen = (targetIds === undefined ? (current ? [current.id] : []) : (targetIds ?? [])).map((id) => c.enemies.find((e) => e.id === id)).filter((e): e is Enemy => !!e);
      const touch = spell.shape === 'touch' || /^touch/i.test(spell.range);
      const vs = chosen[0] && spell.resolution === 'attack' ? vsFor(chosen[0], !touch, true) : undefined;
      const targets: RollTarget[] = [];
      const targetLines: RollLine[] = [];
      const slotLevel = choice.kind === 'free' && spell.level > 0 ? spell.level : Math.max(choice.level, spell.level);
      const plan = planSpell(c, spell, slotLevel);
      const from = centerOf(originEl);
      const selfCentred = /^self/i.test(spell.range) && (spell.shape === 'burst' || spell.shape === 'aura');
      const to = selfCentred ? from : fx.defaultTarget(from);
      const target = spell.shape === 'touch' ? undefined : to;
      const power = spell.level === 0 ? 0 : slotLevel;
      const lines: RollLine[] = [];
      const effects: (() => void)[] = [];
      // The tally: the attack rolls in one throw, then every die of damage (or healing) in the next.
      const attackRows: Counted[] = [];
      const amounts: { r: RollResult; known: Part[]; element: FxElement; orb: boolean }[] = [];
      let amount = 0;
      let verdict: Verdict | undefined;
      let crit = false;
      let healing: number | undefined;
      const mode: Mode = spell.resolution === 'attack' ? modeFor({ type: 'attack' }, vs) : { adv: 'normal', note: '', extra: '', autoFail: null };
      const warn = spell.castingTime === 'other' ? '' : actingWarning();
      const levelText =
        spell.level === 0
          ? 'Cantrip'
          : choice.kind === 'points'
            ? `${ordinal(slotLevel)} level · ${choice.cost} spell points`
            : choice.kind === 'item'
              ? `${ordinal(slotLevel)} level · from ${choice.from}`
              : `${ordinal(slotLevel)}-level ${choice.kind === 'pact' ? 'pact slot' : choice.kind === 'free' ? '(no slot)' : 'slot'}`;
      const ability = spellAbility(c, spell);
      const raw = spell.damage.filter((p) => p.dice.trim());
      const damage = plan.damage.map((d, i) => ({ ...d, known: tokenParts(raw[i]?.dice ?? '', c, spell) }));
      // A spell that summons a creature (Summon Beast): it appears, or comes again, at this slot's level.
      const summon = castSummon(c, spell, slotLevel);

      update((d) => {
        if (choice.kind === 'slot') d.spellcasting.slotsUsed[choice.level - 1] = (d.spellcasting.slotsUsed[choice.level - 1] ?? 0) + 1;
        if (choice.kind === 'pact') d.spellcasting.pactUsed += 1;
        if (choice.kind === 'points') {
          d.spellcasting.pointsUsed += choice.cost;
          if (choice.level >= 6 && !d.spellcasting.highUsed.includes(choice.level)) d.spellcasting.highUsed.push(choice.level);
        }
        if (spell.concentration) {
          // A new concentration spell (even the same one again) ends the old casting, and the marks it put on enemies.
          endConcentration(d);
          d.spellcasting.concentratingOn = spell.name;
        }
        // Its creature comes after the old casting has ended (so recasting it doesn't send the new one away).
        const s = castSummon(d, spell, slotLevel);
        if (s) {
          if (s.index >= 0) d.companions[s.index] = s.comp;
          else d.companions.push(s.comp);
        }
      });
      spendTime(spell.castingTime);

      const stagger = spell.shape === 'ray' ? 230 : 300;
      const typeOf = plan.damage[0]?.type ?? '';

      if (spell.resolution === 'attack') {
        for (let i = 0; i < plan.instances; i++) {
          const res = attackOnce(spellAttack(c, spell), mode, damage, 0, { element: spell.element, orb: true }, vs);
          const prefix = plan.instances > 1 ? `#${i + 1} ` : '';
          res.lines.forEach((l) => lines.push({ ...l, label: prefix + l.label }));
          const at = noteAttack(vs, res, `${spell.name}${plan.instances > 1 ? ` #${i + 1}` : ''}`, 'you', '', youWho(c));
          if (at) {
            targets.push(at.target);
            at.lines.forEach((l) => targetLines.push({ ...l, label: prefix + l.label }));
          }
          attackRows.push(plan.instances > 1 ? { ...res.attackRow, row: { ...res.attackRow.row, caption: `${res.attackRow.row.caption} · #${i + 1}` } } : res.attackRow);
          amounts.push(...res.hits);
          amount += res.dealt;
          crit ||= res.outcome === 'crit';
          effects.push(() => perform({ element: spell.element, shape: spell.shape, from, to: target, power, outcome: res.outcome, label: label(res.outcome, res.dealt, typeOf), delayMs: i * stagger }));
        }
      } else if (spell.resolution === 'save' || spell.resolution === 'auto') {
        const dc = spellSaveDc(c, spell).total;
        if (spell.resolution === 'save') {
          lines.push({ label: `${ABILITY_NAMES[spell.saveAbility]} save`, total: dc, detail: `DC ${dc}${spell.halfOnSave ? ' · half damage on a success' : ' · no damage on a success'}`, kind: 'info' });
          verdict = { text: `DC ${dc}`, tone: 'info', note: `${ABBR(spell.saveAbility)} save${spell.halfOnSave ? ', half' : ''}` };
        }
        const pieces: DamagePiece[] = [];
        for (let i = 0; i < plan.instances; i++) {
          let dealt = 0;
          damage.forEach((d) => {
            const r = safeRoll(d.dice);
            dealt += Math.max(0, r.total);
            pieces.push({ amount: Math.max(0, r.total), type: d.type, what: spell.name, who: 'you', name: '' });
            const half = spell.resolution === 'save' && spell.halfOnSave ? ` (save: ${Math.floor(Math.max(0, r.total) / 2)})` : '';
            lines.push({ label: `${plan.instances > 1 ? `#${i + 1} ` : ''}${capital(d.type)} damage${half}`, total: Math.max(0, r.total), detail: describe(r), kind: 'damage' });
            amounts.push({ r, known: d.known, element: d.type as FxElement, orb: true });
          });
          amount += dealt;
          effects.push(() => perform({ element: spell.element, shape: spell.shape, from, to: target, power, outcome: 'hit', label: plan.damage.length ? `${dealt} ${typeOf}` : undefined, delayMs: i * stagger }));
        }
        // At enemies: an automatic hit lands on each; a save spell waits for each one's save,
        // unless it can't succeed (a Stunned foe against a Dexterity save).
        if (chosen.length && pieces.length) {
          const key = uid();
          const enemies = chosen.map((e) => {
            if (spell.resolution === 'auto') {
              targetLines.push({ label: 'Damage dealt', total: 0, text: '✓', detail: applyPieces(e.id, pieces, key), kind: 'info' });
              return { id: e.id, name: e.name, state: 'hit' as const };
            }
            const auto = autoFailsSave(e, spell.saveAbility);
            if (auto) {
              targetLines.push({ label: `${e.name}: fails`, total: 0, text: '✓', detail: `${auto}. ${applyPieces(e.id, pieces, key)}`, kind: 'info' });
              return { id: e.id, name: e.name, state: 'failed' as const };
            }
            return { id: e.id, name: e.name, state: 'pending' as const };
          });
          targets.push({ key, kind: spell.resolution === 'auto' ? 'auto' : 'save', pieces, half: spell.halfOnSave, enemies });
          // The battle keeps each enemy's share: certain once it lands, half-to-full while its save isn't known.
          update((d) => {
            for (const en of enemies)
              logEvent(
                d,
                withDamage(d, {
                  kind: spell.resolution === 'auto' ? 'damage' : 'save',
                  by: youWho(d),
                  target: enemyWho(en),
                  what: spell.name,
                  ...(spell.resolution === 'save' ? { ability: spell.saveAbility, dc, saved: en.state === 'failed' ? false : null, half: spell.halfOnSave } : {}),
                  pieces,
                  roll: key,
                }),
              );
          });
        } else if (pieces.length) {
          // At no enemy in particular: kept as one target's worth (half to full while unknown).
          update((d) => void logEvent(d, withDamage(d, { kind: spell.resolution === 'auto' ? 'damage' : 'save', by: youWho(d), target: null, what: spell.name, ...(spell.resolution === 'save' ? { ability: spell.saveAbility, dc, saved: null, half: spell.halfOnSave } : {}), pieces, roll: uid() })));
        }
      } else if (spell.resolution === 'heal') {
        const r = safeRoll(plan.healing || '0');
        healing = Math.max(0, r.total);
        lines.push({ label: 'Healing', total: healing, detail: describe(r), kind: 'healing' });
        amounts.push({ r, known: tokenParts(spell.healing, c, spell), element: 'healing', orb: true });
        amount = healing;
        const healed = healing;
        effects.push(() => perform({ element: spell.element, shape: spell.shape, from, to: target, power, outcome: 'hit', label: `+${healed}` }));
      } else {
        effects.push(() => perform({ element: spell.element, shape: spell.shape, from, to: target, power, label: spell.name }));
        // A summoning spell's creature is on its card under Companions; the result keeps to the spell.
        const creature = summon ? summonedCreature(spell.description) : null;
        const text = creature ? spell.description.slice(0, spell.description.length - creature.length).trim() : spell.description;
        lines.push({ label: spell.castingTimeText || 'Cast', total: 0, detail: text || 'Cast.', kind: 'info' });
      }

      if (summon) {
        const k = summon.comp;
        const cls = k.origin?.castBy ? classById(k.origin.castBy) : null;
        const how = cls ? ` with your ${cls.id === k.origin!.castBy ? cls.name : k.origin!.castBy} spellcasting` : '';
        lines.push({
          label: `${k.name} ${summon.index >= 0 ? 'is summoned again' : 'appears'}`,
          total: 0,
          text: '✓',
          detail: `At ${ordinal(slotLevel)} level${k.origin?.form ? `, ${k.origin.form} form` : ''}${how}: AC ${companionAc(k, c).total}, ${k.hp} HP, full. It's under Companions.`,
          kind: 'info',
        });
      }

      // A marking spell (Hunter's Mark, Hex) goes on the enemies it's at: your hits on them add its dice.
      const mark = chosen.length ? markFromSpell(spell) : null;
      if (mark) {
        update((d) => {
          for (const e of d.enemies) if (chosen.some((x) => x.id === e.id)) e.marks.push({ ...mark, id: uid() });
        });
        targetLines.push({ label: `${spell.name} on ${chosen.map((e) => e.name).join(', ')}`, total: 0, text: '✓', detail: `+${mark.dice} ${mark.type} on each of your hits with an attack roll${mark.spell ? ', while you concentrate' : ''}.`, kind: 'info' });
      }
      const entry = {
        title: chosen.length ? `${spell.name} → ${chosen.map((e) => e.name).join(', ')}` : spell.name,
        subtitle: [warn, levelText, ability ? `${ABILITY_NAMES[ability]} spell` : '', spell.concentration ? 'Concentration' : '', mode.note].filter(Boolean).join(' · '),
        lines: [...lines, ...targetLines],
        element: spell.element,
        healing,
        ...(targets.length ? { targets } : {}),
      };
      const present = () => {
        effects.forEach((e) => e());
        push(entry);
      };
      const phases: DicePhase[] = [];
      if (attackRows.length) phases.push(phaseOf(attackRows));
      if (amounts.length) {
        const unit = spell.resolution === 'heal' ? 'healing' : unitOf(plan.damage.map((d) => d.type));
        phases.push(phaseOf([counted(amounts, amount, unit, verdict, crit)]));
      }
      if (phases.length) stage(phases, from, present, { element: spell.element, headline: 'CRITICAL!' }, { look: 'orb', element: spell.element });
      else present();
    },
    [push, spendTime, modeFor, update],
  );

  const useFeature = useCallback(
    (f: Feature, originEl?: Element | null) => {
      const c = charRef.current;
      const max = usesMax(c, f);
      if (max !== null && f.usesSpent >= max) {
        sound.click();
        push({ title: f.name, lines: [{ label: 'No uses left', total: 0, detail: `Recharges on a ${f.recharge === 'short' ? 'Short or Long' : 'Long'} Rest.`, kind: 'info' }] });
        return;
      }
      update((d) => {
        const target = d.features.find((x) => x.id === f.id);
        if (target && max !== null) target.usesSpent += 1;
      });
      spendTime(f.castingTime);
      const from = centerOf(originEl);
      if (!f.roll.trim()) {
        perform({ element: f.element, shape: f.shape, from, power: 1, outcome: 'hit', label: f.name });
        push({ title: f.name, subtitle: f.source || undefined, lines: [{ label: 'Used', total: 0, detail: f.description || f.name, kind: 'info' }], element: f.element });
        return;
      }
      const r = safeRoll(resolveTokens(f.roll, c));
      const total = Math.max(0, r.total);
      const kind = f.rollKind === 'healing' ? 'healing' : f.rollKind === 'damage' ? 'damage' : 'dice';
      // Damage: its save, if the text names one ("…makes a Dexterity saving throw… half as much").
      const saveAbility = f.rollKind === 'damage' ? saveIn(f.description) : null;
      const effect =
        f.rollKind === 'damage' && inBattle(c)
          ? noteEffect([{ amount: total, type: damageTypeOf(f.element), what: f.name, who: 'you', name: '' }], f.name, youWho(c), saveAbility ? { ability: saveAbility, dc: null, half: /\bhalf\b/i.test(f.description) } : null)
          : null;
      const entry = {
        title: effect ? `${f.name} → ${effect.enemies[0].name}` : f.name,
        subtitle: f.source || undefined,
        lines: [{ label: f.rollKind === 'healing' ? 'Healing' : f.rollKind === 'damage' ? 'Damage' : 'Result', total, detail: describe(r), kind } as RollLine],
        element: f.element,
        healing: f.rollKind === 'healing' ? total : undefined,
        ...(effect ? { targets: [effect] } : {}),
      };
      const unit = f.rollKind === 'healing' ? 'healing' : f.rollKind === 'damage' ? 'damage' : 'total';
      const tally = phaseOf([counted([{ r, known: tokenParts(f.roll, c), element: f.element, orb: true }], total, unit)]);
      stage(
        [tally],
        from,
        () => {
          perform({ element: f.element, shape: f.shape, from, power: 1, outcome: 'hit', label: f.rollKind === 'healing' ? `+${total}` : String(total) });
          push(entry);
        },
        {},
        { look: 'orb', element: f.element },
      );
    },
    [push, spendTime, update],
  );

  const standardAction = useCallback(
    (id: StandardActionId, originEl?: Element | null) => {
      const def = STANDARD_ACTIONS.find((a) => a.id === id)!;
      const from = centerOf(originEl);
      const motion: ActionMotion = (['dash', 'dodge', 'disengage', 'hide', 'help', 'search'] as const).includes(id as never) ? (id as ActionMotion) : 'generic';
      performAction(motion, from, def.name);
      update((d) => {
        d.turn.action = true;
        if (id === 'dash') d.turn.dashes += 1;
      });
      push({ title: def.name, lines: [{ label: 'Action', total: 0, detail: def.summary, kind: 'info' }] });
    },
    [push, update],
  );

  const move = useCallback(
    (feet: number, originEl?: Element | null) => {
      const c = charRef.current;
      const budget = speed(c).total * (1 + c.turn.dashes);
      const left = budget - c.turn.movementUsed - feet;
      performAction('move', centerOf(originEl), `${feet} ft`);
      update((d) => {
        d.turn.movementUsed += feet;
      });
      push({ title: `Move ${feet} ft`, lines: [{ label: 'Movement left', total: Math.max(0, left), detail: left < 0 ? `${-left} ft over your Speed this turn.` : `${left} of ${budget} ft remaining this turn.`, kind: 'info' }] });
    },
    [push, update],
  );

  /** What ran out as time passed, as result lines. */
  const endedLines = (ended: { effects: string[]; summons: string[] }): RollLine[] => {
    const lines: RollLine[] = [];
    if (ended.effects.length) lines.push({ label: 'Ended', total: 0, detail: `${ended.effects.join(', ')} ${ended.effects.length === 1 ? 'has' : 'have'} worn off.`, kind: 'info' });
    if (ended.summons.length) lines.push({ label: 'Gone', total: 0, detail: `${ended.summons.join(' and ')}: ${ended.summons.length === 1 ? 'its' : 'their'} spell’s duration ran out.`, kind: 'info' });
    return lines;
  };

  const newTurn = useCallback(() => {
    // Worked out from now (pure), applied inside the update.
    const ended = passTime(structuredClone(charRef.current), 1);
    update((d) => {
      d.turn = emptyTurn();
      // Companions act on your turn (or right after it), so theirs starts over too.
      d.companions.forEach((k) => void (k.turn = emptyTurn()));
      passTime(d, 1);
    });
    sound.click();
    const lines = endedLines(ended);
    if (lines.length) push({ title: 'New turn', lines });
  }, [push, update]);

  /**
   * Time passes outside a fight (a walk, a search, waiting): your timed effects and summons count
   * it down, a round being 6 seconds, and anything that runs out ends. Your turn starts over.
   */
  const passTimeBy = useCallback(
    (rounds: number) => {
      const ended = passTime(structuredClone(charRef.current), rounds);
      update((d) => {
        d.turn = emptyTurn();
        d.companions.forEach((k) => void (k.turn = emptyTurn()));
        passTime(d, rounds);
      });
      const lines = endedLines(ended);
      const left = charRef.current.companions.filter((k) => isHere(k) && k.up?.rounds != null && k.up.rounds > rounds).map((k) => `${k.name}: ${roundsText(k.up!.rounds! - rounds)} left`);
      push({ title: `${timeText(rounds)} ${/^1 /.test(timeText(rounds)) ? 'passes' : 'pass'}`, lines: lines.length || left.length ? [...lines, ...(left.length ? [{ label: 'Still here', total: 0, detail: left.join(' · '), kind: 'info' as const }] : [])] : [{ label: 'Time', total: 0, detail: 'Nothing that counts time ran out.', kind: 'info' }] });
    },
    [push, update],
  );

  const damageSelf = useCallback(
    /** opts.from: who did it (default: whoever's turn it is); opts.log false when the battle already has it. */
    (amount: number, originEl?: Element | null, opts: { from?: BattleWho | null; log?: boolean; what?: string } = {}) => {
      if (amount <= 0) return;
      const c = charRef.current;
      if (opts.log !== false) update((d) => void logEvent(d, { kind: 'damage', by: opts.from === undefined ? actingNow(d) : opts.from, target: youWho(d), what: opts.what ?? '', low: amount, high: amount, type: '', roll: uid() }));
      const max = maxHp(c).total;
      let rest = amount;
      const fromTemp = Math.min(c.hp.temp, rest);
      rest -= fromTemp;
      const newHp = Math.max(0, c.hp.current - rest);
      const overflow = rest - c.hp.current;
      const concentrating = c.spellcasting.concentratingOn;
      update((d) => {
        d.hp.temp -= fromTemp;
        d.hp.current = newHp;
        if (c.hp.current === 0 && rest > 0) d.deathSaves.failures = Math.min(3, d.deathSaves.failures + 1);
        // Falling Unconscious ends concentration (Incapacitated).
        if (newHp === 0) endConcentration(d);
      });
      fx.hurt(centerOf(originEl), amount);
      sound.hurt(amount);
      const notes: string[] = [];
      if (fromTemp) notes.push(`${fromTemp} absorbed by temporary HP`);
      if (newHp === 0 && overflow >= max) notes.push('Massive damage: the excess equals or exceeds your HP maximum — instant death.');
      else if (newHp === 0) notes.push('You drop to 0 HP and fall Unconscious. Start making Death Saving Throws.');
      if (c.hp.current === 0 && rest > 0) notes.push('Damage at 0 HP counts as a failed death save.');
      const keep = concentrating && newHp > 0;
      if (concentrating && newHp === 0) notes.push(`Unconscious: your concentration on ${concentrating} ends.`);
      if (keep) notes.push(`You're concentrating on ${concentrating}: make a DC ${concentrationDc(amount)} Constitution save to keep it.`);
      push({
        title: 'Took damage',
        lines: [{ label: 'Damage', total: amount, detail: notes.join(' ') || `${newHp} HP left.`, kind: 'damage' }],
        ...(keep ? { concentration: { dc: concentrationDc(amount), spell: concentrating, done: false } } : {}),
      });
    },
    [push, update],
  );

  const healSelf = useCallback(
    (amount: number, originEl?: Element | null) => {
      if (amount <= 0) return;
      const c = charRef.current;
      const max = maxHp(c).total;
      update((d) => {
        if (d.hp.current === 0) d.deathSaves = { successes: 0, failures: 0 };
        d.hp.current = Math.min(max, d.hp.current + amount);
      });
      fx.healed(centerOf(originEl), amount);
      sound.element('healing', { power: 1 });
    },
    [update],
  );

  /** Healing from a result given to a companion, up to its maximum. */
  const healCompanion = useCallback(
    (id: string, amount: number, originEl?: Element | null) => {
      if (amount <= 0) return;
      update((d) => {
        const k = d.companions.find((x) => x.id === id);
        if (k) k.hp = Math.min(compMaxHp(k, d), k.hp + amount);
      });
      fx.healed(centerOf(originEl), amount);
      sound.element('healing', { power: 1 });
    },
    [update],
  );

  const deathSave = useCallback(
    (originEl?: Element | null) => {
      const r = safeRoll('1d20');
      const nat = naturalD20(r);
      const c = charRef.current;
      let detail: string;
      if (nat === 20) detail = 'Natural 20: you regain 1 Hit Point.';
      else if (nat === 1) detail = 'Natural 1: two failures.';
      else if (r.total >= 10) detail = c.deathSaves.successes + 1 >= 3 ? 'Third success: you are Stable.' : 'Success.';
      else detail = c.deathSaves.failures + 1 >= 3 ? 'Third failure: you die.' : 'Failure.';
      stage(
        plain(diceOf(r, undefined, true)),
        centerOf(originEl),
        () => {
          update((d) => {
            if (nat === 20) {
              d.hp.current = 1;
              d.deathSaves = { successes: 0, failures: 0 };
            } else if (nat === 1) d.deathSaves.failures = Math.min(3, d.deathSaves.failures + 2);
            else if (r.total >= 10) d.deathSaves.successes = Math.min(3, d.deathSaves.successes + 1);
            else d.deathSaves.failures = Math.min(3, d.deathSaves.failures + 1);
          });
          push({ title: 'Death saving throw', lines: [{ label: 'd20', total: r.total, detail: `${describe(r)} — ${detail}`, kind: 'd20', nat: natOf(r) }] });
        },
        { element: 'radiant', headline: 'BACK ON YOUR FEET!' },
      );
    },
    [push, update],
  );

  const spendHitDie = useCallback(
    (die: number, originEl?: Element | null) => {
      const c = charRef.current;
      const k = c.classes.find((x) => classById(x.classId).hitDie === die && x.hitDiceUsed < x.level);
      if (!k) return;
      const con = Math.floor((c.abilities.con - 10) / 2);
      const r = safeRoll(withModifier(`1d${die}`, con));
      const gained = Math.max(0, r.total);
      const max = maxHp(c).total;
      const origin = centerOf(originEl);
      // Mark the die spent now so a double tap can't spend two.
      update((d) => {
        d.classes.find((x) => x.id === k.id)!.hitDiceUsed += 1;
      });
      stage(plain(diceOf(r, 'healing')), origin, () => {
        update((d) => {
          d.hp.current = Math.min(max, d.hp.current + gained);
        });
        fx.healed(origin, gained);
        push({ title: `Hit Die (d${die})`, subtitle: 'Short Rest', lines: [{ label: 'Hit Points regained', total: gained, detail: describe(r), kind: 'healing' }] });
      });
    },
    [push, update],
  );

  const rest = useCallback(
    (kind: 'short' | 'long') => {
      const c = charRef.current;
      // A Short Rest is an hour, a Long Rest 8: durations count them down (a 1-hour summon is gone after either).
      const restRounds = kind === 'long' ? 4800 : 600;
      const longGone = kind === 'long' ? c.companions.filter((k) => isHere(k) && c.spellcasting.concentratingOn && k.origin?.kind === 'spell' && k.origin.name.trim().toLowerCase() === c.spellcasting.concentratingOn.trim().toLowerCase()).map((k) => k.name) : [];
      const ended = passTime(structuredClone(c), restRounds);
      // Items' charges and uses: rolled once here, applied in the update.
      const rolled: number[] = [];
      const recharged = rechargeItems(structuredClone(c), kind, (dice) => {
        const n = Math.max(0, safeRoll(dice).total);
        rolled.push(n);
        return n;
      });
      let ri = 0;
      update((d) => {
        passTime(d, restRounds);
        rechargeItems(d, kind, () => rolled[ri++] ?? 0);
        d.spellcasting.pactUsed = 0;
        d.features.forEach((f) => {
          if (f.recharge === 'short' || (kind === 'long' && f.recharge === 'long')) f.usesSpent = 0;
        });
        d.turn = emptyTurn();
      // Companions act on your turn (or right after it), so theirs starts over too.
      d.companions.forEach((k) => void (k.turn = emptyTurn()));
        if (kind === 'long') {
          d.hp.current = maxHp(c).total;
          d.hp.temp = 0;
          d.spellcasting.slotsUsed = d.spellcasting.slotsUsed.map(() => 0);
          d.spellcasting.pointsUsed = 0;
          d.spellcasting.highUsed = [];
          endConcentration(d);
          d.classes.forEach((k) => (k.hitDiceUsed = 0));
          d.deathSaves = { successes: 0, failures: 0 };
          d.exhaustion = Math.max(0, d.exhaustion - 1);
        }
      });
      sound.element('healing', { power: kind === 'long' ? 3 : 1 });
      fx.healed({ x: window.innerWidth / 2, y: window.innerHeight * 0.4 }, 0);
      push({
        title: kind === 'long' ? 'Long Rest' : 'Short Rest',
        lines: [
          {
            label: 'Recovered',
            total: 0,
            detail:
              kind === 'long'
                ? 'HP, spell slots, Hit Point Dice and Long Rest features restored; Exhaustion reduced by 1.'
                : 'Pact slots and Short Rest features restored. Spend Hit Point Dice to heal.',
            kind: 'info',
          },
          ...endedLines({ effects: ended.effects, summons: [...new Set([...ended.summons, ...longGone])] }),
          ...(recharged.length ? [{ label: 'Items', total: 0, detail: recharged.join(' '), kind: 'info' as const }] : []),
        ],
      });
    },
    [push, update],
  );

  /**
   * A concentration save for damage taken outside the app (HP kept on paper, a hit entered by
   * hand): the DC from the damage, and the save one tap away on the result.
   */
  const concentrationCheck = useCallback(
    (damage: number) => {
      const spell = charRef.current.spellcasting.concentratingOn;
      if (!spell || damage <= 0) return;
      const dc = concentrationDc(damage);
      push({ title: 'Concentration', lines: [{ label: 'Damage taken', total: damage, detail: `DC ${dc} Constitution save to keep ${spell} (DC 10, or half the damage if that's more).`, kind: 'info' }], concentration: { dc, spell, done: false } });
    },
    [push],
  );

  /** Whether a save rolled in a battle was made (the DM knows the DC): kept for the battle's stats. */
  const settleSaveCheck = useCallback(
    (entryId: number, made: boolean) => {
      const entry = logRef.current.find((e) => e.id === entryId);
      const k = entry?.saveCheck;
      if (!entry || !k || k.done) return;
      const total = entry.lines[0]?.total ?? 0;
      update((d) => {
        logEvent(d, { kind: 'save', by: forcedBy(d), target: k.who, what: entry.title, ability: k.ability, dc: null, saved: made, low: 0, high: 0, type: '', roll: uid() });
      });
      amend(entryId, (e) => ({
        ...e,
        saveCheck: { ...k, done: true },
        lines: [...e.lines, { label: made ? 'Made it' : 'Failed', total: 0, text: made ? '✓' : '✕', detail: `${total} ${made ? 'made' : 'failed'} the save: kept in the battle.`, kind: 'info', outcome: made ? 'hit' : 'miss' }],
      }));
    },
    [update],
  );

  /**
   * Answers an open roll from the battle's list: through its roll card when that's still in the
   * history (so the card shows it too), otherwise straight in the battle.
   */
  const settleOpen = useCallback(
    (roll: string, ref: string, answer: Answer) => {
      const entry = logRef.current.find((e) => e.targets?.some((t) => t.key === roll && t.enemies.some((x) => x.id === ref && x.state === 'pending')));
      const index = entry?.targets?.findIndex((t) => t.key === roll) ?? -1;
      if (entry && index >= 0) {
        if (answer === 'hit' || answer === 'miss') settleHit(entry.id, index, ref, answer === 'hit');
        else settleSave(entry.id, index, ref, answer === 'saved');
        return;
      }
      // Not at an enemy: damage on you or a companion lands on its Hit Points.
      const c = charRef.current;
      const plan = settlePlan(c, roll, ref, answer);
      const ev = c.battle?.events.find((e) => plan.events.includes(e.id));
      const amount = plan.land.reduce((a, p) => a + Math.max(0, p.amount), 0);
      update((d) => settleRoll(d, roll, ref, answer));
      if (!ev?.target || amount <= 0) return;
      if (ev.target.side === 'you') damageSelf(amount, null, { from: ev.by, log: false, what: ev.what });
      else if (ev.target.side === 'companion')
        update((d) => {
          const k = d.companions.find((x) => x.id === ev.target!.ref || x.name === ev.target!.name);
          if (!k) return;
          const fromTemp = Math.min(k.tempHp, amount);
          k.tempHp -= fromTemp;
          k.hp = Math.max(0, k.hp - (amount - fromTemp));
          goneAtZero(k);
        });
    },
    [settleHit, settleSave, update, damageSelf],
  );

  /**
   * Something someone else did on their turn, as the DM or they tell it: an attack (hit, crit or
   * miss, and its damage), a saving throw (made or failed), or damage from a spell or effect
   * (with its save made, failed, or not known). Damage lands where the app keeps it: on an enemy,
   * on you (with your concentration save), or on a companion.
   */
  const logAction = useCallback(
    (a: LoggedAction) => {
      const c = charRef.current;
      const landOn = (target: BattleWho, amount: number, by: BattleWho, type: string, what: string) => {
        if (amount <= 0) return '';
        if (target.side === 'you') {
          damageSelf(amount, null, { from: by, log: false, what });
          return '';
        }
        if (target.side === 'enemy') {
          const piece: DamagePiece = { amount, type, what, who: by.side === 'you' ? 'you' : by.side === 'companion' ? 'companion' : 'party', name: by.side === 'you' ? '' : by.name };
          return applyPieces(target.ref, [piece], uid());
        }
        if (target.side === 'companion') {
          const k = c.companions.find((x) => x.id === target.ref || x.name === target.name);
          if (k) {
            update((d) => {
              const x = d.companions.find((y) => y.id === k.id);
              if (!x) return;
              const fromTemp = Math.min(x.tempHp, amount);
              x.tempHp -= fromTemp;
              x.hp = Math.max(0, x.hp - (amount - fromTemp));
              goneAtZero(x);
            });
            return `${k.name} takes ${amount}`;
          }
        }
        return '';
      };
      const piece = (by: BattleWho, amount: number, type: string, what: string): RolledDamage => ({ amount, type, what, who: by.side === 'you' ? 'you' : by.side === 'companion' ? 'companion' : 'party', name: by.side === 'you' ? '' : by.name });
      let detail = '';
      if (a.kind === 'attack') {
        const lands = a.result !== 'miss';
        update((d) => void logEvent(d, withDamage(d, { kind: 'attack', by: a.by, target: a.target, what: a.what, result: a.result, pieces: lands && a.amount > 0 ? [piece(a.by, a.amount, a.type, a.what)] : [], roll: uid() })));
        detail = lands ? landOn(a.target, a.amount, a.by, a.type, a.what) : '';
        push({
          title: `${a.by.name} → ${a.target.name}`,
          subtitle: a.what || undefined,
          lines: [{ label: a.result === 'crit' ? 'Critical hit' : a.result === 'hit' ? 'Hit' : 'Miss', total: lands ? a.amount : 0, text: a.result === 'miss' ? '✕' : undefined, detail: [detail, 'Kept in the battle.'].filter(Boolean).join(' · '), kind: lands && a.amount ? 'damage' : 'info', outcome: a.result === 'miss' ? 'miss' : a.result }],
        });
      } else if (a.kind === 'save') {
        update((d) => {
          logEvent(d, { kind: 'save', by: a.by, target: a.who, what: a.what || (a.concentration ? 'Concentration' : ''), ability: a.ability, dc: a.dc, saved: a.made, ...(a.concentration ? { concentration: true } : {}), low: 0, high: 0, type: '', roll: uid() });
          // You failing a concentration save, logged here: the spell ends as if you'd rolled it.
          if (a.who.side === 'you' && a.concentration && !a.made) endConcentration(d);
        });
        push({ title: `${a.who.name}: ${ABILITY_NAMES[a.ability]}${a.concentration ? ' concentration' : ''} save`, lines: [{ label: a.made ? 'Made it' : 'Failed', total: 0, text: a.made ? '✓' : '✕', detail: 'Kept in the battle.', kind: 'info', outcome: a.made ? 'hit' : 'miss' }] });
      } else {
        const roll = uid();
        const pieces = a.amount > 0 ? [piece(a.by, a.amount, a.type, a.what)] : [];
        const saved = a.save === 'unknown' ? null : a.save === 'saved';
        update((d) =>
          void logEvent(
            d,
            withDamage(d, {
              kind: a.save === 'none' ? 'damage' : 'save',
              by: a.by,
              target: a.target,
              what: a.what,
              ...(a.save === 'none' ? {} : { ability: a.ability, dc: null, saved, half: a.half }),
              pieces,
              roll,
            }),
          ),
        );
        // Known now: it lands. Not known: the battle keeps the range, to answer when the DM says.
        if (a.save !== 'unknown') {
          const landed = a.save === 'saved' ? (a.half ? Math.floor(a.amount / 2) : 0) : a.amount;
          detail = landOn(a.target, landed, a.by, a.type, a.what);
        }
        const half = a.half ? Math.floor(a.amount / 2) : 0;
        push({
          title: `${a.by.name} → ${a.target.name}`,
          subtitle: a.what || undefined,
          lines: [
            {
              label: a.save === 'unknown' ? `Damage: ${half}–${a.amount}` : 'Damage',
              total: a.save === 'unknown' ? a.amount : a.save === 'saved' ? half : a.amount,
              detail: [a.save === 'unknown' ? 'Its save isn’t known: the battle counts the range until you answer it there.' : a.save === 'none' ? '' : a.save === 'saved' ? 'Save made' : 'Save failed', detail, 'Kept in the battle.'].filter(Boolean).join(' · '),
              kind: 'damage',
            },
          ],
        });
      }
    },
    [push, update, damageSelf],
  );

  const preview = useCallback((element: FxElement, shape: Spell['shape'], power: number, originEl?: Element | null) => {
    const from = centerOf(originEl);
    perform({ element, shape, from, to: shape === 'touch' ? undefined : fx.defaultTarget(from), power, outcome: 'hit', label: 'Preview' });
  }, []);

  /** A line in the roll history for something that isn't a roll (leveling up, say). */
  const note = useCallback((title: string, detail: string) => push({ title, lines: [{ label: title, total: 0, detail, kind: 'info' }] }), [push]);

  return useMemo(
    () => ({
      log,
      note,
      companionAct,
      companionTest,
      companionWeapon,
      companionNewTurn,
      boostHit,
      settleHit,
      settleSave,
      rollInitiative,
      moveRoll,
      concentrationSave,
      concentrationCheck,
      settleSaveCheck,
      settleOpen,
      logAction,
      latest,
      dismissLatest: () => setLatest(null),
      clearLog: () => setLog([]),
      adv,
      setAdv,
      targetAc,
      setTargetAc,
      test,
      freeRoll,
      rollCustom,
      attack,
      cast,
      slotChoices,
      useFeature,
      standardAction,
      move,
      newTurn,
      passTimeBy,
      damageSelf,
      healSelf,
      healCompanion,
      itemUse,
      itemSpell,
      itemToggle,
      itemHit,
      itemDawn,
      deathSave,
      spendHitDie,
      rest,
      preview,
    }),
    [log, note, companionAct, companionTest, companionWeapon, companionNewTurn, boostHit, settleHit, settleSave, rollInitiative, moveRoll, concentrationSave, concentrationCheck, settleSaveCheck, settleOpen, logAction, latest, adv, targetAc, test, freeRoll, rollCustom, attack, cast, slotChoices, useFeature, standardAction, move, newTurn, passTimeBy, damageSelf, healSelf, healCompanion, itemUse, itemSpell, itemToggle, itemHit, itemDawn, deathSave, spendHitDie, rest, preview],
  );
}

export type Table = ReturnType<typeof useTableState>;

export const TableContext = createContext<Table | null>(null);

export function useTable(): Table {
  const t = useContext(TableContext);
  if (!t) throw new Error('useTable outside TableContext');
  return t;
}

export function ordinal(n: number): string {
  return n === 1 ? '1st' : n === 2 ? '2nd' : n === 3 ? '3rd' : `${n}th`;
}

export { signed };
