// A chosen look for an attack or an item's power: its element (the colour and particles of the
// effect) and how it travels, with a preview. Unset parts follow the usual.

import { ELEMENTS, SHAPES, type Element, type Shape } from '../fx/types';
import { useTable } from '../state/table';
import type { Look, Weapon } from '../systems/dnd5e/model';
import { SelectField } from './ui';

/**
 * A look for an attack or a power: its element (colour and particles) and how it travels, with a
 * preview. Unset parts follow the usual (its damage type, its reach).
 */
export function LookPicker({ look, onChange, usual, idBase }: { look: Look | null | undefined; onChange: (l: Look | null) => void; usual: { element: Element; shape: Shape }; idBase: string }) {
  const t = useTable();
  const el = look?.element ?? usual.element;
  const sh = look?.shape ?? usual.shape;
  const set = (next: Look) => onChange(next.element || next.shape ? next : null);
  return (
    <div className="row look-picker">
      <SelectField
        label="Look"
        id={`${idBase}-el`}
        value={look?.element ?? ''}
        options={[{ id: '', name: `Usual (${ELEMENTS.find((e) => e.id === usual.element)?.name ?? usual.element})` }, ...ELEMENTS.map((e) => ({ id: e.id as string, name: e.name }))]}
        onChange={(v) => set({ ...look, element: (v || undefined) as Element | undefined })}
      />
      <SelectField
        label="Moves as"
        id={`${idBase}-sh`}
        value={look?.shape ?? ''}
        options={[{ id: '', name: `Usual (${SHAPES.find((s) => s.id === usual.shape)?.name ?? usual.shape})` }, ...SHAPES.map((s) => ({ id: s.id as string, name: s.name }))]}
        onChange={(v) => set({ ...look, shape: (v || undefined) as Shape | undefined })}
      />
      <button type="button" className="btn small ghost" onClick={(e) => t.preview(el, sh, 1, e.currentTarget)}>
        Preview
      </button>
    </div>
  );
}

/** A weapon's usual look: its damage type, thrown or shot if it's ranged. */
export const usualLook = (w: Pick<Weapon, 'damage' | 'ranged'>) => ({ element: (w.damage[0]?.type ?? 'bludgeoning') as Element, shape: (w.ranged ? 'bolt' : 'touch') as Shape });

