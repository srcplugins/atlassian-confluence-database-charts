// How many groups a chart draws, and how the rest become one "Other".
import { otherLabel } from './messages';
import { ExactSum } from './sum';
import type { Group } from './client';

/** The most bars and pie slices drawn; smaller groups past them are drawn as one "Other". */
const drawn = { bar: 20, pie: 10 } as const;

/**
 * At most `max` groups: the `max - 1` furthest from zero in their own order (a large loss is as
 * much worth a bar as a large gain) and the rest summed as "Other". Groups past the resolver's
 * limit arrive already summed in `other`, which joins them as "Other".
 */
export function fold(groups: Group[], other: number | null, max: number): Group[] {
  const fits = groups.length + (other === null ? 0 : 1) <= max;
  if (fits) return other === null ? groups : [...groups, { label: otherLabel, value: other }];
  // The resolver's "Other" is never ranked as a group of its own: it joins the folded rest.
  const keep = new Set(
    [...groups.keys()]
      .sort((a, b) => Math.abs(groups[b]?.value ?? 0) - Math.abs(groups[a]?.value ?? 0) || a - b)
      .slice(0, max - 1),
  );
  // Added exactly: 0.3 - 0.1 - 0.2 is 0, where the numbers themselves leave a "-0" to write.
  const rest = groups
    .filter((_, i) => !keep.has(i))
    .reduce((sum, g) => sum.add(g.value), new ExactSum().add(other ?? 0));
  return [...groups.filter((_, i) => keep.has(i)), { label: otherLabel, value: rest.rounded() }];
}

/**
 * What a bar or pie chart shows: the groups it draws, and the ones it can't (a pie has no slice
 * for zero or a loss), which are only written under it. Groups are numbered once, before any is
 * folded away or left out, so a group has one name in the chart and in the text.
 */
export function charted(
  display: 'bar' | 'pie',
  groups: Group[],
  other: number | null,
): { drawn: Group[]; undrawn: Group[] } {
  const named = distinct(groups);
  if (display === 'bar') return { drawn: distinct(fold(named, other, drawn.bar)), undrawn: [] };
  const slices = fold(
    named.filter((g) => g.value > 0),
    other !== null && other > 0 ? other : null,
    drawn.pie,
  );
  // The groups keep their names; an "Other" made here takes the first number they leave free.
  const kept = slices.filter((g) => named.includes(g));
  const left = named.filter((g) => g.value <= 0);
  const made = [
    ...slices.filter((g) => !named.includes(g)),
    ...(other !== null && other <= 0 ? [{ label: otherLabel, value: other }] : []),
  ];
  const others = distinct([...kept, ...left, ...made]).slice(kept.length + left.length);
  const folded = slices.length - kept.length;
  return {
    drawn: [...kept, ...others.slice(0, folded)],
    undrawn: [...left, ...others.slice(folded)],
  };
}

/**
 * Groups can share a label (two options named alike, an option called "Other" beside the folded
 * rest), but a chart tells groups apart by label: each repeat is numbered, "Done (2)".
 */
export function distinct(groups: Group[]): Group[] {
  const used = new Set<string>();
  return groups.map((g) => {
    let label = g.label;
    for (let n = 2; used.has(label); n++) label = `${g.label} (${n})`;
    used.add(label);
    return label === g.label ? g : { ...g, label };
  });
}
