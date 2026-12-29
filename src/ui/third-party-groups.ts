/** Categories of the Third Party Content objects in the palette, in the order they are listed. */
const PACK = 'pack:third-party-objects/', CHRISTMAS = 'pack:third-party-christmas/';
export const OTHER = 'Other';

const GROUPS: [string, string[]][] = [
  ['Trees', ['spruce-tall', 'spruce', 'spruce-short', 'spruce-wide', 'snowy-pine', 'frosted-pine', 'dead-pine', 'dead-pine-tall', 'autumn-tree', 'autumn-tree-round', 'autumn-cypress',
    'palm-short-left', 'palm-short-right', 'palm-tall-left', 'palm-tall-right']],
  ['Cacti and desert plants', ['joshua-tree', 'joshua-tree-small', 'saguaro', 'saguaro-small', 'prickly-pear', 'prickly-pear-small', 'barrel-cactus', 'agave', 'agave-small',
    'desert-saguaro', 'desert-cactus-flowers', 'desert-prickly-pear']],
  ['Rocks', ['boulder-pile', 'boulder', 'rock-pillar', 'rock-spire', 'rock-crag', 'grey-rock', 'rock-pale', 'rock-brown', 'rock-dark']],
  ['Logs, flowers and props', ['stump', 'stump-small', 'log', 'red-flower', 'wooden-sign', 'canoe', 'stone-head', 'stone-column']],
];
const byRef = new Map(GROUPS.flatMap(([name, ids]) => ids.map((id): [string, string] => [PACK + id, name])));

/** The category of a shipped object, by its asset reference. */
export function thirdPartyGroup(ref: string): string {
  return ref.startsWith(CHRISTMAS) ? 'Christmas' : byRef.get(ref) ?? OTHER;
}

/** Items by category, empty categories left out; the items keep their order. */
export function groupThirdParty<T extends { id: string }>(items: readonly T[]): [string, T[]][] {
  return ['Christmas', ...GROUPS.map(([name]) => name), OTHER]
    .map((name): [string, T[]] => [name, items.filter(i => thirdPartyGroup(i.id) === name)])
    .filter(([, list]) => list.length > 0);
}
