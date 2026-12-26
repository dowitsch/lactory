// Original pixel-art characters, drawn from string pixel maps. Pure module (no DOM at import).
// Canvas 20x24: the 16x24 body sits at x=2 so props may overhang 2 px on each side.
// Poses: stand, walkA, walkB, work (2-frame work loop = stand <-> work), sit.

export const SPRITE_W = 20;
export const SPRITE_H = 24;
const OX = 2;

// ---- base body (16 wide). k outline · h hair · s skin · c cheek · e eye · m mouth · t top · p pants · b boots
const STAND = [
  '................',
  '................',
  '................',
  '....kkkkkkkk....',
  '...khhhhhhhhk...',
  '..khhhhhhhhhhk..',
  '..khsssssssshk..',
  '..kssessssessk..',
  '..kssessssessk..',
  '..kscsssssscsk..',
  '..kssssmmssssk..',
  '...kssssssssk...',
  '..kkttttttttkk..',
  '.kttttttttttttk.',
  '.kttkttttTtkttk.',
  '.kttkttttTtkttk.',
  '.kttkttttTtkTtk.',
  '.ksskttttttkssk.',
  '..kkkppppppkkk..',
  '....kppppPpk....',
  '....kppkkpPk....',
  '....kppkkpPk....',
  '...kbbbkkbbbk...',
  '...kkkkkkkkkk...',
];
const LEGS = {
  walkA: [
    '....kppppPpk....',
    '....kppkkpPk....',
    '...kbbbkkpPk....',
    '...kkkkkkbbbk...',
    '........kkkkk...',
  ],
  walkB: [
    '....kppppPpk....',
    '....kppkkpPk....',
    '....kppkkbbbk...',
    '...kbbbkkkkkk...',
    '...kkkkk........',
  ],
};
// right arm raised (hand next to the head) — rows 8..17, cols 11..15; '_' erases
const ARM_UP = { x: 11, y: 8, map: ['..kk.', '.kssk', '.kssk', '.ktk.', 'tttk.', 'ttk..', 'k___.', 'k___.', 'k___.', 'k___.'] };
const HAND_STAND = [13, 17];
const HAND_UP = [14, 9];

// ---- hair (over the base head)
const HAIR = {
  short: [],
  spiky: [{ x: 0, y: 2, map: ['.....k.k.k.k....', '....khkhkhkhk...'] }],
  long: [{ x: 0, y: 5, map: ['.kh..........hk.', '.kh..........hk.', '.kh..........hk.', '.kh..........hk.', '.kh..........hk.', '.kh..........hk.', '.khh........hhk.', '..kh........hk..'] }],
  ponytail: [{ x: 12, y: 4, map: ['.kkk.', '.hhhk', '..aak', '..hhk', '..hhk', '..hhk', '..khk', '...k.'] }],
  bun: [{ x: 0, y: 0, map: ['......kkkk.a....', '.....khhhhka....', '.....khhhhk.....'] }],
  curly: [{ x: 0, y: 2, map: ['....kk.kk.kk....', '...khhkhhkhhk...', '..khhhhhhhhhhk..', '.khhhhhhhhhhhhk.', '.khhsssssssshhk.', '.kh..........hk.'] }],
  bald: [{ x: 0, y: 3, map: ['....kkkkkkkk....', '...kssssssssk...', '..khsssssssshk..'] }],
  neat: [{ x: 0, y: 4, map: ['...khhhhhhhhk...', '..khhhhhhkhhhk..', '..khhssssssshk..'] }],
};

// ---- hats (H hat, J brim/shade, a accent, w highlight)
const HATS = {
  none: [],
  hardhat: [{ x: 0, y: 0, map: ['.....kkkkkk.....', '....kHHHHHHk....', '...kHwHHHHHHk...', '..kHHHHHHHHHHk..', '.kJJJJJJJJJJJJk.', '..kkkkkkkkkkkk..'] }],
  cap: [{ x: 0, y: 2, map: ['....kkkkkkkk....', '...kHHHHHHHHk...', '..kHHHHHHHHHHk..', '..kJJJJJJJJJJJJk', '..khhhhhhhhhhkk.'] }],
  jrcap: [{ x: 0, y: 2, map: ['....kkkkkkkk....', '...kHwHwwHHHk...', '..kHwwHwHwHHHk..', '..kJJJJJJJJJJJJk', '..khhhhhhhhhhkk.'] }],
  beret: [{ x: 0, y: 1, map: ['.........k......', '.....kkkkkk.....', '...kkHHHHHHkk...', '..kHHHHHHHHHHk..', '..kJJJJJJJJJJk..'] }],
  helmet: [{ x: 0, y: 0, map: ['..........a.....', '..........k.....', '....kkkkkkkk....', '...kHwHHHHHHk...', '..kHHHHHHHHHHk..', '..kJJJJJJJJJJk..', '.kJJk......kJJk.', '.kJJk......kJJk.', '..kk........kk..'] }],
  conductor: [{ x: 0, y: 1, map: ['....kkkkkkkk....', '...kHHHHHHHHk...', '...kHHHaaHHHk...', '...kaaaaaaaak...', '..kJJJJJJJJJJk..'] }],
  guard: [{ x: 0, y: 1, map: ['...kkkkkkkkkk...', '..kHHHHHHHHHHk..', '..kHHHHaaHHHHk..', '...kHHHHHHHHk...', '..kJJJJJJJJJJk..'] }],
  headset: [{ x: 0, y: 3, map: ['...kAAAAAAAAk...', '..kA........Ak..', '.kAA.........kA.', '.kAA.........kA.', '.kAA............', '..kA............', '...kAAa.........'] }],
  goggles: [{ x: 0, y: 5, map: ['..kAggAAAAggAk..'] }],
  robot: [{ x: 0, y: 1, map: ['.......a........', '.......k........', '...kkkkkkkkkk...', '...kHHHHHHHHk...', '.._kHwHHHHHHk_..', '.._kHkkkkkkHk_..', '.._kHkggggkHk_..', '.._kHkkkkkkHk_..', '.._kHHHHHHHHk_..', '.._kHHAAAAHHk_..', '...kkkkkkkkkk...'] }],
};

// ---- faces
const FACES = {
  none: [],
  glasses: [{ x: 0, y: 7, map: ['...kgekkkkegk...', '...kkk....kkk...'] }],
  round: [{ x: 0, y: 6, map: ['...AAAA..AAAA...', '...AgeA..AgeA...', '...AgeAAAAgeA...', '...AAAA..AAAA...'] }],
  monocle: [{ x: 0, y: 6, map: ['.........aaa....', '........ag.ga...', '........ag.ga...', '.........aaa.a..', '.............a..', '..............a.'] }],
  mustache: [{ x: 0, y: 9, map: ['.....hhhhhh.....', '....hh.mm.hh....'] }],
  visor: [],
};

// ---- outfits (over the torso; a/A/u accents, w white)
const OUTFITS = {
  plain: [],
  vest: [{ x: 0, y: 12, map: ['....aaa..aaa....', '....aaa..aaa....', '.....aa..aa.....', '.....ww..ww.....', '.....aa..aa.....', '.....aa..aa.....'] }],
  vestB: [{ x: 0, y: 12, map: ['....aaa..aaa....', '....aaa..aaa....', '.....aakkaa.....', '.....wwkwww.....', '.....aakkaa.....', '.....aakkaa.....'] }],
  overalls: [{ x: 0, y: 12, map: ['.....p....p.....', '.....p....p.....', '.....appppa.....', '.....pppppp.....', '.....pPPPPp.....', '.....pppppp.....'] }],
  labcoat: [{ x: 0, y: 12, map: ['.......uu.......', '......kuuk......', '.......kk.a.....', '................', '................', '................', '...kttppppttk...', '...ktk....ktk...'] }],
  blazer: [{ x: 0, y: 12, map: ['......uwwu......', '......uwwu......', '.......ww.Aa....', '.......kk.aA....'] }],
  cardigan: [{ x: 0, y: 12, map: ['.......ww.......', '.......ww.......', '......uww.......', '.......ww.......', '......uww.......', '.......ww.......'] }],
  hoodie: [{ x: 0, y: 11, map: ['..kt........tk..', '...t.w..w.t.....', '......uuuu......', '......uuau......', '......uaau......', '......uauu......', '......uuuu......'] }],
  smock: [{ x: 0, y: 12, map: ['......wwww......', '................', '......a.........', '.........A......', '.......u........', '..........a.....'] }],
  tracksuit: [{ x: 0, y: 12, map: ['......a..a......', '..w....aa....w..', '..w....AA....w..', '..w..........w..', '..w..........w..'] }],
  uniform: [{ x: 0, y: 12, map: ['.......uu.......', '.......uu.......', '.......uu.aa....', '.......uu.aa....', '..........a.....', '................', '.....AAAAAA.....'] }],
  conductor: [{ x: 0, y: 12, map: ['......wwww......', '.......a........', '.......a.w......', '.......a.a......', '.......a........'] }],
  tunic: [{ x: 0, y: 12, map: ['....wwwwwwww....', '.....w....w.....', '................', '................', '................', '.....aaaaaa.....'] }],
  sleeves: [{ x: 0, y: 12, map: ['.......aa.......', '.......aa.......', '.......aa.......', '.......aa.......', '.ss.........ss..'] }],
  jumpsuit: [{ x: 0, y: 12, map: ['......kwwk......', '.......w........', '.......w.aa.....', '.......w.aa.....', '.......w........'] }],
  sweatervest: [{ x: 0, y: 13, map: ['.....uu..uu.....', '.....uuuuuu.....', '.....uuaauu.....', '.....uuuuuu.....'] }],
  polo: [{ x: 0, y: 12, map: ['......wwww......', '.......ww.......'] }],
  turtleneck: [{ x: 0, y: 11, map: ['....kttttttk....'] }],
  robot: [{ x: 0, y: 12, map: ['................', '................', '......aAAa......', '......AaaA......', '................'] }],
};

// ---- props. '@' = the hand pixel (drawn in skin). Maps are drawn "raised"; flip:true hangs them upside down when lowered.
const PROPS = {
  clipboard: { pal: { x: '#8a5a2b', y: '#f4f1ea', z: '#c9d1dc' }, map: ['..z..', 'kxzxk', 'kyyyk', '@ykyk', 'kyyyk', 'kkkkk'] },
  wrench: { flip: true, pal: { x: '#d5dbe3', y: '#7d8597' }, map: ['x.x', 'xxx', '.x.', '.y.', '.@.'] },
  roller: { flip: true, pal: { x: '#5ee6a8', X: '#2fa874', y: '#c9d1dc' }, map: ['xxxx', 'XXXX', '.y..', '.y..', '.@..'] },
  palette: { pal: { y: '#c8955a', x: '#ff5d5d', A: '#4aa3ff', z: '#5ee6a8', w: '#ffe066' }, map: ['.yyyy.', 'yxyAyy', 'yyzywy', '@yyyy.'] },
  remote: { pal: { d: '#2b2f3a', x: '#ff5d5d', y: '#4aa3ff' }, map: ['xd', 'dd', 'yd', '@d'] },
  tube: { pal: { w: '#d8f3ff', x: '#7cf05a' }, map: ['k.k', 'kwk', 'kxk', 'kxk', '.@.'] },
  magnifier: { flip: true, pal: { g: '#9fe3ff', w: '#ffffff', y: '#8a5a2b' }, map: ['.kkk.', 'kgwgk', 'kgggk', '.kkk.', '..y..', '..@..'] },
  phone: { pal: { g: '#60a5fa' }, map: ['kkk', 'kgk', 'kgk', 'k@k'] },
  redpen: { flip: true, pal: { x: '#ef4444' }, map: ['k', 'x', 'x', '@'] },
  marker: { flip: true, pal: { x: '#3b82f6', w: '#f4f1ea' }, map: ['x', 'w', 'w', '@'] },
  pencil: { flip: true, pal: { y: '#ffcf5a', p: '#ff9eb5' }, map: ['k', 'y', 'y', '@', 'p'] },
  flashlight: { pal: { z: '#fff3a8', x: '#4b5563' }, map: ['zz', 'xx', 'xx', '@x'] },
  stopwatch: { pal: { w: '#f4f1ea', x: '#ef4444' }, map: ['..k..', '.kkk.', 'kwwwk', 'kwxwk', 'kwwwk', '.k@k.'] },
  flag: { pal: { x: '#3ddc84', y: '#8a5a2b' }, map: ['yxxx', 'yxxx', 'yx..', 'y...', '@...'] },
  toolbox: { pal: { x: '#d64541', y: '#ffcf5a' }, map: ['.k@k.', 'kxxxk', 'kxyxk', 'kkkkk'], hang: true },
  blueprint: { flip: true, pal: { w: '#dbeafe', x: '#3b7dd8' }, map: ['ww', 'xx', 'xx', 'xx', '@x'] },
  scroll: { pal: { y: '#a0703a', w: '#f6ecd2', x: '#8a7a5a' }, map: ['yyy', 'wxw', 'www', 'wxw', 'y@y'] },
  quill: { pal: { w: '#f4f1ea', x: '#9aa3b2' }, map: ['.ww', 'wwx', 'wx.', '@..'] },
  sticky: { pal: { x: '#ffe066', y: '#e0b800' }, map: ['xxx', 'xyx', 'x@x'] },
  can: { pal: { z: '#d5dbe3', x: '#3ddc84', y: '#ffe066' }, map: ['zz', 'xx', 'yx', '@x'] },
  tablet: { pal: { g: '#60a5fa' }, map: ['kkkk', 'kggk', 'kggk', '@kkk'] },
  sketchbook: { pal: { x: '#ff7eb6', w: '#f4f1ea' }, map: ['xxx', 'xwx', 'xwx', '@xx'] },
  stamp: { pal: { y: '#c8955a', x: '#ef4444' }, map: ['.yy.', '.yy.', '.@y.', 'xxxx', 'xxxx'], hang: true },
};

// Janitor's mop stands next to him; scrub frame tilts it.
const MOP = {
  pal: { y: '#a0703a', x: '#e8e4d8', X: '#bdb7a6' },
  stand: { x: 12, y: 6, map: ['..y...', '..y...', '..y...', '..y...', '..y...', '..y...', '..y...', '..y...', '..y...', '..y...', '..y...', '..y...', '..y...', '..y...', '..y...', '.xxxx.', 'xXxxXx', 'x.xx.x'] },
  scrub: { x: 12, y: 6, map: ['....y.', '....y.', '....y.', '...y..', '...y..', '...y..', '...y..', '...y..', '..y...', '..y...', '..y...', '..y...', '..y...', '..y...', '..y...', '..xxxx', '.xXxxX', '.x.xx.'] },
};

export const BUCKET = {
  w: 9, h: 9,
  pal: { a: '#ffd84d', k: '#191523', x: '#f2c230', w: '#6fb7ff', y: '#8a6a10' },
  map: ['..a.a.a..', '..aaaaa..', 'kkkkkkkkk', 'kxwwwwwxk', '.kxxxxxk.', '.kxxxxxk.', '.kxyyyxk.', '.kxxxxxk.', '..kkkkk..'],
};

// ---- palettes
const K = '#191523';
const SKIN = [
  ['#f6d2b0', '#f0a89a'],
  ['#e8b48a', '#e08f7a'],
  ['#c98c5e', '#c26f5a'],
  ['#9a603d', '#8f4f3a'],
  ['#6e4128', '#6a3a2a'],
];
const skin = (i) => ({ s: SKIN[i][0], c: SKIN[i][1] });
const shade = (hex, f = 0.72) => {
  const n = parseInt(hex.slice(1), 16);
  const r = Math.round(((n >> 16) & 255) * f), g = Math.round(((n >> 8) & 255) * f), b = Math.round((n & 255) * f);
  return `#${((1 << 24) | (r << 16) | (g << 8) | b).toString(16).slice(1)}`;
};
const pal = (o) => ({ k: K, e: K, m: '#8a3a3a', w: '#f4f1ea', T: shade(o.t), P: shade(o.p), J: o.H ? shade(o.H, 0.8) : undefined, ...o });

/**
 * Character catalogue. dept drives the accent colour; label/blurb feed aria-labels and the Talk UI.
 */
export const CHARACTERS = {
  foreman: { label: 'Foreman', blurb: 'hard hat · hi-vis vest · clipboard', dept: 'Command', hair: 'short', hat: 'hardhat', outfit: 'vest', prop: 'clipboard', pal: pal({ ...skin(1), h: '#3b2a20', t: '#4a5d85', p: '#2f3a52', b: '#5a3a24', H: '#ffcf5a', a: '#c8f03c' }) },
  'foreman-b': { label: 'Foreman B', blurb: 'orange hard hat · "B" vest · clipboard', dept: 'Command', hair: 'short', hat: 'hardhat', outfit: 'vestB', prop: 'clipboard', pal: pal({ ...skin(3), h: '#1d1410', t: '#4a5d85', p: '#2f3a52', b: '#5a3a24', H: '#ff8a3d', a: '#ffb347' }) },
  product: { label: 'Product', blurb: 'cardigan · sticky notes · pencil', dept: 'Product', hair: 'long', hat: 'none', outfit: 'cardigan', prop: 'sticky', workProp: 'pencil', pal: pal({ ...skin(0), h: '#8a3b22', t: '#d99a3a', p: '#4a3f6b', b: '#3a2a1e', u: '#8a5a1b' }), extra: [{ x: 12, y: 6, map: ['.y', 'yk'], pal: { y: '#ffcf5a' } }] },
  quick: { label: 'Quick dev', blurb: 'ponytail · hoodie · lightning tee · energy drink', dept: 'Command', hair: 'ponytail', hat: 'none', outfit: 'hoodie', prop: 'can', pal: pal({ ...skin(3), h: '#24202e', t: '#7c5cff', p: '#2b3550', b: '#e8e4d8', u: '#1f1b2b', a: '#ffe066' }) },
  bob: { label: 'Bob', blurb: 'headset · friendly smile · support mug', dept: 'Command', hair: 'short', hat: 'headset', outfit: 'plain', prop: 'phone', pal: pal({ ...skin(2), h: '#5a3a24', t: '#3f9d8f', p: '#2f3a52', b: '#3a2a1e', A: '#2b2f3a', a: '#ffe066' }) },
  janitor: { label: 'Janitor', blurb: 'grey overalls · cap · mop & bucket (secret boss)', dept: 'Command', hair: 'short', hat: 'cap', outfit: 'overalls', face: 'mustache', mop: true, workArm: 'down', pal: pal({ ...skin(1), h: '#8a8f99', t: '#5d6577', p: '#7d8597', b: '#3a2a1e', H: '#2c3e66', a: '#ffcf5a' }) },
  'product-owner': { label: 'Product owner', blurb: 'blazer · target badge · tablet', dept: 'Product', hair: 'bun', hat: 'none', outfit: 'blazer', prop: 'tablet', pal: pal({ ...skin(2), h: '#e8c15a', t: '#2b3a67', p: '#22283a', b: '#191523', u: '#1d2a4f', A: '#ef4444', a: '#f4f1ea' }) },
  'requirements-engineer': { label: 'Requirements engineer', blurb: 'scroll · quill', dept: 'Product', hair: 'curly', hat: 'none', outfit: 'tunic', prop: 'scroll', workProp: 'quill', pal: pal({ ...skin(2), h: '#5a3a24', t: '#2a9d8f', p: '#3a4560', b: '#3a2a1e', a: '#ffcf5a' }) },
  'ux-critic': { label: 'UX critic', blurb: 'beret · monocle · sketchbook', dept: 'Product', hair: 'short', hat: 'beret', face: 'monocle', outfit: 'turtleneck', prop: 'sketchbook', pal: pal({ ...skin(0), h: '#1d1410', t: '#2a2a33', p: '#3a3a46', b: '#191523', H: '#d63b3b', a: '#ffcf5a' }) },
  architect: { label: 'Architect', blurb: 'blueprint roll · rolled sleeves · glasses', dept: 'Engineering', hair: 'neat', hat: 'none', face: 'glasses', outfit: 'sleeves', prop: 'blueprint', pal: pal({ ...skin(1), h: '#6b5b4b', t: '#e6ebf2', p: '#8c7a55', b: '#3a2a1e', a: '#3b7dd8', g: '#bfe6ff' }) },
  'laravel-engineer': { label: 'Laravel engineer', blurb: 'red overalls · wrench', dept: 'Engineering', hair: 'short', hat: 'none', outfit: 'overalls', prop: 'wrench', pal: pal({ ...skin(2), h: '#1d1410', t: '#d8dde6', p: '#e2483d', b: '#3a2a1e', a: '#ffcf5a' }) },
  'laravel-engineer-junior': { label: 'Laravel engineer (junior)', blurb: 'red overalls · wrench · JR cap', dept: 'Engineering', junior: true, hair: 'short', hat: 'jrcap', outfit: 'overalls', prop: 'wrench', pal: pal({ ...skin(0), h: '#a0522d', t: '#d8dde6', p: '#e2483d', b: '#3a2a1e', a: '#ffcf5a', H: '#e2483d' }) },
  'vue-engineer': { label: 'Vue engineer', blurb: 'green overalls · paint roller', dept: 'Engineering', hair: 'spiky', hat: 'none', outfit: 'overalls', prop: 'roller', pal: pal({ ...skin(1), h: '#e07b39', t: '#2f3a52', p: '#3fb37f', b: '#3a2a1e', a: '#ffcf5a' }) },
  'vue-engineer-junior': { label: 'Vue engineer (junior)', blurb: 'green overalls · paint roller · JR cap', dept: 'Engineering', junior: true, hair: 'short', hat: 'jrcap', outfit: 'overalls', prop: 'roller', pal: pal({ ...skin(4), h: '#1d1410', t: '#2f3a52', p: '#3fb37f', b: '#3a2a1e', a: '#ffcf5a', H: '#3fb37f' }) },
  ux: { label: 'UX lead', blurb: 'beret · palette · design-system binder', dept: 'Command', hair: 'bun', hat: 'beret', outfit: 'turtleneck', prop: 'palette', pal: pal({ ...skin(2), h: '#2b2233', t: '#e94f8a', p: '#2f3a52', b: '#191523', H: '#7c5cff', a: '#ffcf5a', A: '#4aa3ff', u: '#3ddc84' }) },
  'ux-qa': { label: 'UX QA', blurb: 'lab coat · checklist · magnifier', dept: 'Engineering', hair: 'neat', hat: 'none', face: 'glasses', outfit: 'smock', prop: 'clipboard', pal: pal({ ...skin(4), h: '#1d1410', t: '#f2f2f2', p: '#3a4560', b: '#191523', a: '#e2483d', g: '#bfe6ff' }) },
  'ui-designer': { label: 'UI designer', blurb: "painter's smock · palette", dept: 'Engineering', hair: 'bun', hat: 'none', outfit: 'smock', prop: 'palette', pal: pal({ ...skin(0), h: '#9b59b6', t: '#efe3c8', p: '#4a3f6b', b: '#191523', a: '#ff5d5d', A: '#4aa3ff', u: '#3ddc84' }) },
  'tv-engineer': { label: 'TV engineer', blurb: 'antenna helmet · remote', dept: 'Engineering', hair: 'short', hat: 'helmet', outfit: 'jumpsuit', prop: 'remote', pal: pal({ ...skin(3), h: '#1d1410', t: '#33415c', p: '#33415c', b: '#191523', H: '#b8c0cc', a: '#ff5d5d', w: '#9fb0cc' }) },
  'floorplan-engineer': { label: 'Floor-plan engineer', blurb: 'hard hat · blueprint', dept: 'Engineering', hair: 'short', hat: 'hardhat', outfit: 'jumpsuit', prop: 'blueprint', pal: pal({ ...skin(2), h: '#3b2a1a', t: '#1f6f78', p: '#1f6f78', b: '#191523', H: '#f2c14e', a: '#5ec4d0', w: '#cfe8ec' }) },
  'test-engineer': { label: 'Test engineer', blurb: 'lab coat · goggles · test tube', dept: 'Quality', hair: 'short', hat: 'goggles', outfit: 'labcoat', prop: 'tube', pal: pal({ ...skin(1), h: '#4b3621', t: '#eef2f7', p: '#3a4560', b: '#191523', u: '#60a5fa', a: '#ef4444', A: '#3a4560', g: '#7fe7ff' }) },
  'browser-qa': { label: 'Browser QA', blurb: 'magnifying glass · phone', dept: 'Quality', hair: 'curly', hat: 'none', outfit: 'polo', prop: 'magnifier', workProp: 'phone', pal: pal({ ...skin(4), h: '#1d1410', t: '#5dade2', p: '#2b3550', b: '#f4f1ea' }) },
  'code-reviewer': { label: 'Code reviewer', blurb: 'round glasses · red pen', dept: 'Quality', hair: 'bald', hat: 'none', face: 'round', outfit: 'sweatervest', prop: 'redpen', pal: pal({ ...skin(1), h: '#9aa0a6', t: '#dfe8f5', p: '#4a4f5c', b: '#3a2a1e', u: '#7b2d3b', a: '#ffcf5a', A: '#6b4a2b', g: '#d8f3ff' }) },
  'security-auditor': { label: 'Security auditor', blurb: 'guard uniform · shield badge · flashlight', dept: 'Quality', hair: 'short', hat: 'guard', outfit: 'uniform', prop: 'flashlight', pal: pal({ ...skin(4), h: '#1d1410', t: '#1f2d4d', p: '#1a2540', b: '#191523', H: '#1f2d4d', u: '#0f1830', a: '#ffcf5a', A: '#111827' }) },
  'quality-auditor': { label: 'Quality auditor', blurb: 'stopwatch · checklist', dept: 'Quality', hair: 'long', hat: 'none', outfit: 'polo', prop: 'stopwatch', workProp: 'clipboard', pal: pal({ ...skin(2), h: '#1d1410', t: '#f39c12', p: '#2b3550', b: '#191523' }) },
  'release-manager': { label: 'Release manager', blurb: 'conductor cap · whistle · signal flag (merge trains)', dept: 'Ops', hair: 'short', hat: 'conductor', outfit: 'conductor', prop: 'flag', pal: pal({ ...skin(0), h: '#5a3a24', t: '#22305a', p: '#1a2540', b: '#191523', H: '#22305a', a: '#ffcf5a' }) },
  'devops-engineer': { label: 'DevOps engineer', blurb: 'hi-vis · headset · toolbox', dept: 'Ops', hair: 'short', hat: 'headset', outfit: 'vest', prop: 'toolbox', workProp: 'wrench', pal: pal({ ...skin(2), h: '#3b2a20', t: '#2f3a52', p: '#2b3550', b: '#3a2a1e', a: '#ff7a1a', A: '#2a2a33' }) },
  'homelab-engineer': { label: 'Homelab engineer', blurb: 'orange cap · jumpsuit · wrench & toolbox (keeps the servers alive)', dept: 'Ops', hair: 'short', hat: 'cap', outfit: 'jumpsuit', prop: 'wrench', workProp: 'toolbox', pal: pal({ ...skin(1), h: '#4b3621', t: '#3a4560', p: '#3a4560', b: '#191523', H: '#ff7a1a', a: '#ffcf5a', w: '#9fb0cc' }) },
  'retro-coach': { label: 'Retro coach', blurb: 'tracksuit · whistle · whiteboard marker', dept: 'Learning', hair: 'short', hat: 'none', outfit: 'tracksuit', prop: 'marker', pal: pal({ ...skin(3), h: '#24202e', t: '#2f6fdd', p: '#2f6fdd', b: '#f4f1ea', a: '#f4f1ea', A: '#c9d1dc' }) },
  you: { label: 'You', blurb: 'the human · APPROVE stamp', dept: 'Command', hair: 'short', hat: 'none', outfit: 'plain', prop: 'stamp', pal: { k: '#ffcf5a', e: '#ffcf5a', m: '#2a3142', w: '#2a3142', s: '#2a3142', c: '#2a3142', h: '#2a3142', t: '#2a3142', T: '#232937', p: '#232937', P: '#1d2230', b: '#1d2230' } },
  visitor: { label: 'Visitor', blurb: 'helper robot', dept: 'Guests', hair: 'short', hat: 'robot', outfit: 'robot', prop: null, pal: null },
};

export const DEPT_COLOR = { Command: '#f5a524', Product: '#38bdf8', Engineering: '#a78bfa', Quality: '#4ade80', Ops: '#fb7185', Learning: '#ffcf5a', Guests: '#94a3b8' };

/** Character key for an agent/lane name; unknown names are visitors. */
export function characterFor(name) {
  const n = String(name || '').toLowerCase();
  if (CHARACTERS[n] && n !== 'visitor') return n;
  if (n === 'lane-b' || n === 'foreman b') return 'foreman-b';
  return 'visitor';
}

export function hashHue(name) {
  let h = 2166136261;
  for (const ch of String(name)) { h ^= ch.codePointAt(0); h = Math.imul(h, 16777619); }
  return Math.abs(h) % 360;
}

function hsl(hh, s, l) {
  s /= 100; l /= 100;
  const f = (n) => {
    const k = (n + hh / 30) % 12;
    const c = l - s * Math.min(l, 1 - l) * Math.max(-1, Math.min(k - 3, 9 - k, 1));
    return Math.round(c * 255).toString(16).padStart(2, '0');
  };
  return `#${f(0)}${f(8)}${f(4)}`;
}

function visitorPalette(name) {
  const hue = hashHue(name);
  return pal({ s: '#b8c0cc', c: '#b8c0cc', h: '#b8c0cc', t: hsl(hue, 45, 52), p: hsl(hue, 35, 34), b: '#2b2f3a', H: hsl(hue, 40, 66), g: '#7fe7ff', a: '#ff5d5d', A: '#2b2f3a', w: '#e8ecf4' });
}

const defFor = (name) => {
  const key = characterFor(name);
  const d = CHARACTERS[key];
  return { key, ...d, pal: key === 'visitor' ? visitorPalette(name) : d.pal };
};

// ---- composition
function blank() { return Array.from({ length: SPRITE_H }, () => new Array(SPRITE_W).fill(null)); }

function paint(grid, rows, ox, oy, colorOf) {
  rows.forEach((row, ry) => {
    for (let rx = 0; rx < row.length; rx++) {
      const ch = row[rx];
      const x = ox + rx, y = oy + ry;
      if (ch === '.' || x < 0 || y < 0 || x >= SPRITE_W || y >= SPRITE_H) continue;
      grid[y][x] = ch === '_' ? null : colorOf(ch);
    }
  });
}

function applyParts(grid, parts, colorOf) {
  for (const p of parts || []) paint(grid, p.map, OX + p.x, p.y, p.pal ? (ch) => p.pal[ch] || colorOf(ch) : colorOf);
}

function drawProp(grid, propName, hand, raised, d) {
  const prop = PROPS[propName];
  if (!prop) return;
  const lowered = !raised;
  let map = prop.map;
  if (lowered && prop.flip) map = [...map].reverse();
  let gx = 0, gy = 0;
  map.forEach((row, y) => { const i = row.indexOf('@'); if (i >= 0) { gx = i; gy = y; } });
  const colorOf = (ch) => (ch === '@' ? d.pal.s : ch === 'k' ? K : prop.pal[ch] || d.pal[ch] || K);
  paint(grid, map, OX + hand[0] - gx, hand[1] - gy, colorOf);
}

/** Pixel grid (rows of colour|null) for a character pose. */
export function spriteGrid(name, pose = 'stand') {
  const d = defFor(name);
  const colorOf = (ch) => d.pal[ch] || '#ff00ff';
  const grid = blank();
  const sitting = pose === 'sit';
  const base = [...STAND];
  if (pose === 'walkA' || pose === 'walkB') base.splice(19, 5, ...LEGS[pose]);
  paint(grid, base, OX, 0, colorOf);
  applyParts(grid, HAIR[d.hair], colorOf);
  applyParts(grid, OUTFITS[d.outfit], colorOf);
  applyParts(grid, FACES[d.face || 'none'], colorOf);
  applyParts(grid, HATS[d.hat], colorOf);
  applyParts(grid, d.extra, colorOf);
  const working = pose === 'work';
  const armUp = working && d.workArm !== 'down';
  if (armUp) paint(grid, ARM_UP.map, OX + ARM_UP.x, ARM_UP.y, colorOf);
  if (d.mop) {
    const m = working ? MOP.scrub : MOP.stand;
    paint(grid, m.map, OX + m.x, m.y, (ch) => MOP.pal[ch] || colorOf(ch));
  } else if (!sitting) {
    const propName = working ? d.workProp || d.prop : d.prop;
    if (propName) drawProp(grid, propName, armUp ? HAND_UP : HAND_STAND, armUp && !PROPS[propName].hang, d);
  }
  if (!sitting) return grid;
  // sit: drop the legs (rows 19-21) and lower the body by 3 px
  const out = blank();
  const keep = [...grid.slice(0, 19), ...grid.slice(22, 24)];
  keep.forEach((row, i) => { out[i + 3] = row; });
  if (d.mop) out.forEach((row) => row.splice(OX + 12, 6, ...new Array(6).fill(null)));
  return out;
}

/** SVG path markup for a grid: one <path> per colour, horizontal runs. */
export function gridPaths(grid, dx = 0, dy = 0) {
  const byColor = new Map();
  grid.forEach((row, y) => {
    let x = 0;
    while (x < row.length) {
      const c = row[x];
      if (!c) { x++; continue; }
      let w = 1;
      while (x + w < row.length && row[x + w] === c) w++;
      if (!byColor.has(c)) byColor.set(c, []);
      byColor.get(c).push(`M${x + dx} ${y + dy}h${w}v1h-${w}z`);
      x += w;
    }
  });
  return [...byColor].map(([c, d]) => `<path fill="${c}" d="${d.join('')}"/>`).join('');
}

const POSES = ['stand', 'walkA', 'walkB', 'work', 'sit'];
const svgCache = new Map();

/** Full animated sprite: one <g> per pose, CSS (scene.css) picks the visible frame. */
export function spriteSVG(name) {
  const key = characterFor(name) === 'visitor' ? `visitor:${name}` : characterFor(name);
  if (svgCache.has(key)) return svgCache.get(key);
  const groups = POSES.map((p) => `<g class="f-${p}">${gridPaths(spriteGrid(name, p))}</g>`).join('');
  const svg = `<svg class="px-sprite" viewBox="0 0 ${SPRITE_W} ${SPRITE_H}" shape-rendering="crispEdges" aria-hidden="true" focusable="false">${groups}</svg>`;
  svgCache.set(key, svg);
  return svg;
}

export function bucketSVG() {
  const g = BUCKET.map.map((row) => [...row].map((ch) => (ch === '.' ? null : BUCKET.pal[ch])));
  return `<svg class="px-bucket" viewBox="0 0 ${BUCKET.w} ${BUCKET.h}" shape-rendering="crispEdges" aria-hidden="true" focusable="false">${gridPaths(g)}</svg>`;
}

export const characterDef = defFor;
