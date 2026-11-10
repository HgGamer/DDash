/** Board grid maths. Both layouts must leave no empty cell: every column runs
 *  the full height of the workspace, so the tiles always fill it completely. */

export type BoardPlacement = { col: number; row: number; span: number };

function gcd(a: number, b: number): number {
  return b === 0 ? a : gcd(b, a % b);
}

function lcm(a: number, b: number): number {
  return (a / gcd(a, b)) * b;
}

/** 'main' layout: `n` tiles spread over `ceil(sqrt(n))` columns, the extra
 *  tiles going to the *later* columns so the first one stays the roomiest —
 *  1 window fills the board, 2 split it in half, 3 give the main window a
 *  full-height column beside a stack of two, 4 become a 2×2, and so on. Every
 *  column is filled top to bottom, hence the row count is the lcm of the
 *  per-column counts and each tile spans its column's share of it. */
export function mainPlacements(n: number): { rows: number; cells: BoardPlacement[] } {
  if (n <= 0) return { rows: 1, cells: [] };
  const counts = columnCounts(n);
  const rows = counts.reduce((acc, c) => lcm(acc, c), 1);
  const cells: BoardPlacement[] = [];
  counts.forEach((count, col) => {
    const span = rows / count;
    for (let k = 0; k < count; k++) cells.push({ col: col + 1, row: k * span + 1, span });
  });
  return { rows, cells };
}

/** Tiles per column for `n` tiles over `ceil(sqrt(n))` columns, the last
 *  columns taking the extra ones. Shared by 'main' and 'split'. */
export function columnCounts(n: number): number[] {
  if (n <= 0) return [];
  const cols = Math.ceil(Math.sqrt(n));
  const base = Math.floor(n / cols);
  const rem = n % cols;
  return Array.from({ length: cols }, (_, i) => base + (i >= cols - rem ? 1 : 0));
}

/** 'split' layout: a tree of containers. A leaf is one window; a split lays its
 *  children side by side ('h') or stacked ('v'), sized by fractions summing to 1. */
export type SplitNode =
  | { key: string }
  | { dir: 'h' | 'v'; sizes: number[]; children: SplitNode[] };

/** Separators snap to this fraction of the board. */
export const SPLIT_STEP = 1 / 24;

const isLeaf = (n: SplitNode): n is { key: string } => 'key' in n;
const equal = (k: number): number[] => Array.from({ length: k }, () => 1 / k);

export function splitKeys(n: SplitNode | null): string[] {
  if (!n) return [];
  return isLeaf(n) ? [n.key] : n.children.flatMap(splitKeys);
}

/** A saved tree from storage, or null when it is not one. */
export function parseSplit(v: unknown): SplitNode | null {
  const ok = (n: unknown): n is SplitNode => {
    if (!n || typeof n !== 'object') return false;
    const o = n as Record<string, unknown>;
    if (typeof o.key === 'string') return true;
    return (
      (o.dir === 'h' || o.dir === 'v') &&
      Array.isArray(o.children) &&
      Array.isArray(o.sizes) &&
      o.children.length === o.sizes.length &&
      o.children.length > 1 &&
      o.children.every(ok)
    );
  };
  return ok(v) ? v : null;
}

/** Takes `key` out of the tree. Its share goes to the previous sibling (the
 *  next one when it was first), and a split left with one child is replaced
 *  by that child, so the neighbouring container grows into the space. */
export function removeLeaf(n: SplitNode, key: string): SplitNode | null {
  if (isLeaf(n)) return n.key === key ? null : n;
  const i = n.children.findIndex((c) => isLeaf(c) && c.key === key);
  // Not a direct child: a split always keeps at least one child, so never null.
  if (i < 0) return { ...n, children: n.children.map((c) => removeLeaf(c, key) as SplitNode) };
  const sizes = n.sizes.filter((_, j) => j !== i);
  const children = n.children.filter((_, j) => j !== i);
  sizes[Math.max(0, i - 1)] += n.sizes[i];
  return children.length === 1 ? children[0] : { dir: n.dir, sizes, children };
}

/** Puts `key` beside the window `target`, on `edge` of it. The target's
 *  container splits: into the same container when it already runs that way,
 *  else into a new one in the target's place. */
export function insertLeaf(
  n: SplitNode,
  key: string,
  target: string,
  edge: 'top' | 'bottom' | 'left' | 'right',
): SplitNode {
  const dir = edge === 'top' || edge === 'bottom' ? 'v' : 'h';
  const after = edge === 'bottom' || edge === 'right';
  const pair = (t: SplitNode): SplitNode[] => (after ? [t, { key }] : [{ key }, t]);
  if (isLeaf(n)) return n.key === target ? { dir, sizes: [0.5, 0.5], children: pair(n) } : n;
  const i = n.children.findIndex((c) => isLeaf(c) && c.key === target);
  if (i >= 0 && n.dir === dir) {
    const half = n.sizes[i] / 2;
    return {
      ...n,
      sizes: [...n.sizes.slice(0, i), half, half, ...n.sizes.slice(i + 1)],
      children: [...n.children.slice(0, i), ...pair(n.children[i]), ...n.children.slice(i + 1)],
    };
  }
  return { ...n, children: n.children.map((c) => insertLeaf(c, key, target, edge)) };
}

export function swapLeaves(n: SplitNode, a: string, b: string): SplitNode {
  if (isLeaf(n)) return n.key === a ? { key: b } : n.key === b ? { key: a } : n;
  return { ...n, children: n.children.map((c) => swapLeaves(c, a, b)) };
}

/** Moves window `key` to `edge` of window `target` ('swap': trade places). */
export function dropLeaf(
  tree: SplitNode,
  key: string,
  target: string,
  edge: 'top' | 'bottom' | 'left' | 'right' | 'swap',
): SplitNode {
  if (key === target) return tree;
  if (edge === 'swap') return swapLeaves(tree, key, target);
  const rest = removeLeaf(tree, key);
  return rest ? insertLeaf(rest, key, target, edge) : tree;
}

/** The tree holding exactly `keys`: the saved one with closed windows taken
 *  out and new ones added beside the last window; or, with nothing saved,
 *  `ceil(sqrt(n))` even columns as in 'main'. */
export function fitSplit(saved: SplitNode | null, keys: string[]): SplitNode | null {
  if (!keys.length) return null;
  let tree = saved;
  for (const k of splitKeys(saved)) if (!keys.includes(k)) tree = tree && removeLeaf(tree, k);
  if (!tree) {
    const counts = columnCounts(keys.length);
    let i = 0;
    const cols: SplitNode[] = counts.map((c) => {
      const rows = keys.slice(i, (i += c)).map((key) => ({ key }));
      return rows.length === 1 ? rows[0] : { dir: 'v', sizes: equal(c), children: rows };
    });
    return cols.length === 1 ? cols[0] : { dir: 'h', sizes: equal(cols.length), children: cols };
  }
  for (const k of keys) {
    const have = splitKeys(tree);
    if (!have.includes(k)) tree = insertLeaf(tree, k, have[have.length - 1], 'right');
  }
  return tree;
}

/** Moves the separator after `sizes[i]` to `pos` (a fraction of the split),
 *  kept `min` clear of its neighbours. Only the two sizes beside it change,
 *  so every separator moves on its own. */
export function moveSeparator(sizes: number[], i: number, pos: number, min: number): number[] {
  const start = sizes.slice(0, i).reduce((a, b) => a + b, 0);
  const end = start + sizes[i] + sizes[i + 1];
  const p = Math.min(end - min, Math.max(start + min, pos));
  const next = [...sizes];
  next[i] = p - start;
  next[i + 1] = end - p;
  return next;
}

export type Rect = { x: number; y: number; w: number; h: number };
export type SplitHandle = { path: number[]; i: number; dir: 'h' | 'v'; node: Rect; at: number };

/** Board-fraction rects for every window, and one handle per separator. */
export function layoutSplit(tree: SplitNode): { cells: Map<string, Rect>; handles: SplitHandle[] } {
  const cells = new Map<string, Rect>();
  const handles: SplitHandle[] = [];
  const walk = (n: SplitNode, r: Rect, path: number[]) => {
    if (isLeaf(n)) return void cells.set(n.key, r);
    let off = 0;
    n.children.forEach((c, i) => {
      const s = n.sizes[i];
      const cr =
        n.dir === 'h'
          ? { x: r.x + off * r.w, y: r.y, w: s * r.w, h: r.h }
          : { x: r.x, y: r.y + off * r.h, w: r.w, h: s * r.h };
      walk(c, cr, [...path, i]);
      off += s;
      if (i < n.children.length - 1)
        handles.push({
          path,
          i,
          dir: n.dir,
          node: r,
          at: n.dir === 'h' ? r.x + off * r.w : r.y + off * r.h,
        });
    });
  };
  walk(tree, { x: 0, y: 0, w: 1, h: 1 }, []);
  return { cells, handles };
}

/** Drags handle `h` to `abs` (a fraction of the board), snapped to the board
 *  grid, so separators in different containers line up. */
export function dragHandle(tree: SplitNode, h: SplitHandle, abs: number): SplitNode {
  const start = h.dir === 'h' ? h.node.x : h.node.y;
  const extent = h.dir === 'h' ? h.node.w : h.node.h;
  const snapped = Math.round(abs / SPLIT_STEP) * SPLIT_STEP;
  const update = (n: SplitNode, depth: number): SplitNode => {
    if (isLeaf(n)) return n;
    if (depth === h.path.length)
      return {
        ...n,
        sizes: moveSeparator(n.sizes, h.i, (snapped - start) / extent, SPLIT_STEP / extent),
      };
    const j = h.path[depth];
    return { ...n, children: n.children.map((c, k) => (k === j ? update(c, depth + 1) : c)) };
  };
  return update(tree, 0);
}

/** 'tile' layout: equal cells in `cols` columns, except that a part-filled last
 *  row widens its tiles to span the leftover columns instead of leaving a gap. */
export function tileSpans(n: number, cols: number): number[] {
  const spans = Array.from({ length: Math.max(0, n) }, () => 1);
  if (n <= 0 || cols <= 1) return spans;
  const rem = n % cols;
  if (rem === 0) return spans;
  const base = Math.floor(cols / rem);
  const extra = cols % rem;
  for (let i = 0; i < rem; i++) spans[n - rem + i] = base + (i < extra ? 1 : 0);
  return spans;
}
