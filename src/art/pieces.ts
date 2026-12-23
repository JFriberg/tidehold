// One whole piece of anything that can be built, as a thing to look at: for the pictures in the
// building palette and for the gallery. Each stands on y = 0 with its footprint about the origin and
// its face towards +z.
import * as THREE from 'three';
import { BT, isShaped } from '../sim/config';
import { GATE_HINGE, cornerBlock, gateFrame, gateLeaf, longStone, pillarBlock, spanBlock, spanRail, stairsBlock, stoneBlock, timberBlock, winderBlock } from './build';
import { type Geo, artMaterial } from './kit';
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
    case BT.Gate: {
      root.add(part(gateFrame(), 0, 1, 0));
      const leaf = gateLeaf(0);
      // Both doors ajar.
      root.add(part(leaf, -GATE_HINGE, 1, 0, -0.5), part(leaf, GATE_HINGE, 1, 0, Math.PI + 0.5));
      break;
    }
    default:
      root.add(deviceObject(type));
  }
  return root;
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
