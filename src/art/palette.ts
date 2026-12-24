// The game's palette. Small on purpose: every model draws from these, so they sit together.
// Warm, pale and woollen for the islanders and what they build; cold, wet and dark for what comes
// out of the sea; the only strong colours are the trades, fire, the raiders' glow, and brimglass:
// its yellow in the ground, and the pale light it burns with in a ward.
import * as THREE from 'three';
export const P = {
  // stone
  stone: 0xb9b3a4,
  stoneLight: 0xd3cdbd,
  stoneDark: 0x8d877b,
  stoneCut: 0x6c675f,
  whitewash: 0xe4ddcc,
  slate: 0x5f6870,
  slateDark: 0x434a52,
  // timber
  wood: 0xa7794a,
  woodLight: 0xc79b66,
  woodDark: 0x704c2f,
  woodTar: 0x3d2f27,
  endGrain: 0xd6b07c,
  // metal
  iron: 0x767d86,
  ironDark: 0x41464d,
  steel: 0xb4bcc5,
  brass: 0xcf9f48,
  copper: 0x5a9c8a,
  // cloth, leather, people
  cream: 0xe9e0c9,
  canvas: 0xd5c7a4,
  leather: 0x7d5335,
  leatherDark: 0x4a3122,
  rope: 0xbda06a,
  wicker: 0xb08a55,
  skin: 0xe2b490,
  skinDark: 0xb98a68,
  hair: 0x5b3d28,
  hairGrey: 0xb9b2a6,
  // the island
  grass: 0x7b9a54,
  grassLight: 0xa3bb68,
  grassDark: 0x5a7843,
  heather: 0x9c72a3,
  leaf: 0x3f6c47,
  leafLight: 0x6f9c58,
  leafDark: 0x2a4a3b,
  rowan: 0xc8682f,
  rowanLight: 0xe39a45,
  trunk: 0x6a4933,
  trunkLight: 0x8a6748,
  birch: 0xd9d3c4,
  rock: 0x878d95,
  rockLight: 0xa9aeb4,
  rockDark: 0x5b6169,
  moss: 0x71894a,
  ore: 0x7a4634,
  oreGlint: 0xd68a4e,
  sand: 0xd9caa2,
  seabed: 0x7e7964,
  dirt: 0x86694b,
  dirtDark: 0x6a5039,
  // brimglass and flax
  brim: 0xdcc63a,
  brimLight: 0xf3e588,
  brimDark: 0x9c8a2c,
  flax: 0xa9b36a,
  flaxDark: 0x6f8046,
  flaxFlower: 0x7f9be0,
  linen: 0xd8cca6,
  soot: 0x2a2523,
  clay: 0xa9644a,
  // fire and light
  flame: 0xffb24c,
  ember: 0xff6a2a,
  lamp: 0xffe3a6,
  wardLight: 0xfff3c0,
  danger: 0xb53c2f,
  // the tide-born
  chitin: 0x1c272f,
  chitinLight: 0x34505b,
  belly: 0x8ea399,
  barnacle: 0xbcb6a4,
  kelp: 0x2e4a3a,
  glow: 0x66eaff,
  tarGlow: 0x86ffb4,
  tar: 0x16141c,
} as const;

/** The ten trades. The HUD uses the same colours. */
export const TRADE = {
  builder: 0xe0a13c,
  woodcutter: 0x4f9a5f,
  forager: 0xd0708f,
  quarrier: 0x8a97a8,
  miner: 0xb4603f,
  crafter: 0x3aa39b,
  halberdier: 0x3f72b8,
  knight: 0xb5404c,
  arbalist: 0x9a9a3c,
  archer: 0x8f5fb8,
} as const;

/** A few of the colours above as colour objects, for code that tints things as it draws them. */
export const PAL = {
  sand: new THREE.Color(P.sand),
  grass: new THREE.Color(P.grass),
  rock: new THREE.Color(P.rock),
  seabed: new THREE.Color(P.seabed),
  dirt: new THREE.Color(P.dirt),
  stone: new THREE.Color(P.stone),
  wood: new THREE.Color(P.wood),
  device: new THREE.Color(P.woodLight),
  ore: new THREE.Color(P.ore),
  oreRock: new THREE.Color(0x4a4245),
  brim: new THREE.Color(P.brim),
  brimRock: new THREE.Color(0x6e6a4a),
  dirtDark: new THREE.Color(P.dirtDark),
  rockDark: new THREE.Color(P.rockDark),
  /** Rock that has stood in the weather: the crest of a mountain. */
  rockLight: new THREE.Color(0xb9b6ae),
  /** A warm bed in a cliff. */
  rockWarm: new THREE.Color(0x9c8f7c),
  /** Rock grown with lichen: low ledges, and bare rock on open land. */
  lichen: new THREE.Color(0x7f8a68),
  tar: new THREE.Color(0x2c2436),
};
