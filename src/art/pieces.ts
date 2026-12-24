// One whole piece of anything that can be built, as a thing to look at: for the pictures in the
// building palette and for the gallery. Each stands on y = 0 with its footprint about the origin and
// its face towards +z.
import * as THREE from 'three';
import { BT, isShaped } from '../sim/config';
import { BLOCKS, F_STRUCT, isGate } from '../sim/config';
import { DOOR_HINGE, GATE_HINGE, cornerBlock, doorFrame, doorLeaf, gateFrame, gateLeaf, longStone, pillarBlock, planSideStairs, planStairStone, planStairs, sideStairs, spanBlock, spanRail, stairStone, stairsBlock, stoneBlock, timberBlock, winderBlock, woodStairs } from './build';
import { type Geo, artMaterial, merge } from './kit';
import { deviceObject } from './machines';
import { masonryBlock } from './masonry';

const QUARTER = Math.PI / 2;

function part(g: Geo, x = 0, y = 0, z = 0, turn = 0): THREE.Mesh {
  const m = new THREE.Mesh(g, artMaterial());
  m.position.set(x, y, z);
  m.rotation.y = turn;
  return m;
}

/** The whole piece. The caller owns its geometry (see `disposePiece`). */
export function pieceObject(type: BT): THREE.Group {
  const root = new THREE.Group();
  if (isShaped(type)) {
    root.add(part(masonryBlock(type), 0, 0.5, 0));
    return root;
  }
  switch (type) {
    case BT.Stone:
      root.add(part(stoneBlock(0), 0, 0.5, 0));
      break;
    case BT.Long:
      root.add(part(longStone(0), 0, 0.5, 0));
      break;
    case BT.Wood:
      root.add(part(timberBlock(0), 0, 0.5, 0));
      break;
    case BT.Corner:
      // Its round corner towards the eye.
      root.add(part(cornerBlock(0), 0, 0.5, 0));
      break;
    case BT.Pillar:
      root.add(part(pillarBlock(0), 0, 0.5, 0));
      break;
    case BT.Stairs:
      // The flight climbs towards +x: turned so that its treads show.
      root.add(part(stairsBlock(0), 0, 0.5, 0, QUARTER));
      break;
    case BT.Winder:
      root.add(part(winderBlock(1), 0, 0.5, 0, QUARTER));
      break;
    case BT.Span: {
      // Two cells of deck with the rail on both sides, as it hangs.
      const deck = spanBlock(0), rail = spanRail();
      for (const x of [-0.5, 0.5]) {
        root.add(part(deck, x, 0.5, 0));
        root.add(part(rail, x, 0.5, 0), part(rail, x, 0.5, 0, Math.PI));
      }
      break;
    }
    case BT.StairStone:
      root.add(part(stairStone(0), 0, 0.5, 0, QUARTER));
      break;
    case BT.SideStairs:
      root.add(part(sideStairs(1, 0), 0, 0.5, 0, QUARTER));
      break;
    case BT.WoodStairs:
      root.add(part(woodStairs(0), 0, 0.5, 0, QUARTER));
      break;
    case BT.Gate:
    case BT.IronGate: {
      const kind = type === BT.IronGate ? 1 : 0;
      root.add(part(gateFrame(kind), 0, 1, 0));
      const leaf = gateLeaf(0, kind);
      // Both doors ajar.
      root.add(part(leaf, -GATE_HINGE, 1, 0, -0.5), part(leaf, GATE_HINGE, 1, 0, Math.PI + 0.5));
      break;
    }
    case BT.Door:
      root.add(part(doorFrame(), 0, 1, 0), part(doorLeaf(0), -DOOR_HINGE, 1, 0, -0.5));
      break;
    default:
      root.add(deviceObject(type));
  }
  return root;
}

/** Parts of a model that are light, fire or something thrown, not the build of the thing: a plan leaves them out. */
const NOT_BUILD = new Set(['fire', 'flame', 'coldfire', 'beams', 'gloom', 'growth', 'hot', 'shot']);

/** Does the game draw this piece whole, from one model of its own (and not as a block among blocks)? */
export const setWhole = (type: BT): boolean =>
  type !== BT.Earth && type !== BT.Stairs && type !== BT.Winder && (isGate(type) || type === BT.Span || type === BT.StairStone || !(BLOCKS[type].flags & F_STRUCT));

/**
 * The plain shape of a piece that is set down whole - a store, a workshop, an engine, a lamp, a door
 * or a gate, a long flight of stairs, a span of bridge deck - for its blueprint and for the placing
 * cursor: the thing itself in outline, and not a box where it will stand. Its origin is the middle of
 * its foot, on the floor; a piece longer one way than the other lies along x.
 */
export function planShape(type: BT, hand = 0): Geo {
  const root = new THREE.Group();
  if (type === BT.Gate || type === BT.IronGate) {
    const kind = type === BT.IronGate ? 1 : 0;
    const leaf = gateLeaf(0, kind);
    root.add(part(gateFrame(kind), 0, 1, 0), part(leaf, -GATE_HINGE, 1, 0, 0), part(leaf, GATE_HINGE, 1, 0, Math.PI));
  } else if (type === BT.Door) root.add(part(doorFrame(), 0, 1, 0), part(doorLeaf(0), -DOOR_HINGE, 1, 0, 0));
  else if (type === BT.StairStone) root.add(part(planStairStone(), 0, 0.5, 0));
  else if (type === BT.SideStairs) root.add(part(planSideStairs(hand ? -1 : 1), 0, 0.5, 0));
  else if (type === BT.WoodStairs) root.add(part(planStairs(), 0, 0.5, 0));
  else if (type === BT.Span) root.add(part(spanBlock(0), 0, 0.5, 0));
  else root.add(deviceObject(type));
  root.updateMatrixWorld(true);
  const parts: Geo[] = [];
  root.traverse((c) => {
    const m = c as THREE.Mesh;
    if (!m.isMesh || NOT_BUILD.has(m.name)) return;
    for (let a: THREE.Object3D | null = m; a; a = a.parent) if (!a.visible) return;
    const src = m.geometry.index ? m.geometry.toNonIndexed() : m.geometry;
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', src.getAttribute('position').clone());
    g.setAttribute('normal', src.getAttribute('normal').clone());
    g.applyMatrix4(m.matrixWorld);
    parts.push(g);
  });
  const out = merge(parts);
  disposePiece(root);
  // (Of a single part, `merge` hands back the part itself.)
  if (parts.length > 1) for (const g of parts) g.dispose();
  out.computeBoundingBox();
  out.computeBoundingSphere();
  return out;
}

/** Give back what a piece made with `pieceObject` holds. (The material is shared and stays.) */
export function disposePiece(o: THREE.Object3D): void {
  const seen = new Set<THREE.BufferGeometry>();
  o.traverse((c) => {
    const g = (c as THREE.Mesh).geometry as THREE.BufferGeometry | undefined;
    if (g && !seen.has(g)) {
      seen.add(g);
      g.dispose();
    }
  });
}
