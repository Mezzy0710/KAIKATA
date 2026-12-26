// Icons, condition pills and flags of the side panel (docs/ux/three-step-panel/spec.md, section 2).
// Icons: Lucide, ISC (app-assets/licenses/lucide.txt). Flags: circle-flags, MIT, one SVG file per
// origin country of shipping_data.json in extension/app-assets/flags.

// Each part is a path's "d", or [tag, attributes]; drawn in Lucide's 24 × 24 box.
export const ICONS = {
  home: ['M15 21v-8a1 1 0 0 0-1-1h-4a1 1 0 0 0-1 1v8', 'M3 10a2 2 0 0 1 .709-1.528l7-6a2 2 0 0 1 2.582 0l7 6A2 2 0 0 1 21 10v9a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z'],
  info: [['circle', { cx: '12', cy: '12', r: '10' }], 'M12 16v-4', 'M12 8h.01'],
  check: ['M20 6 9 17l-5-5'],
  alert: ['m21.73 18-8-14a2 2 0 0 0-3.48 0l-8 14A2 2 0 0 0 4 21h16a2 2 0 0 0 1.73-3', 'M12 9v4', 'M12 17h.01'],
  loader: ['M21 12a9 9 0 1 1-6.219-8.56'],
  package: ['M11 21.73a2 2 0 0 0 2 0l7-4A2 2 0 0 0 21 16V8a2 2 0 0 0-1-1.73l-7-4a2 2 0 0 0-2 0l-7 4A2 2 0 0 0 3 8v8a2 2 0 0 0 1 1.73z', 'M12 22V12', ['polyline', { points: '3.29 7 12 12 20.71 7' }], 'm7.5 4.27 9 5.15'],
  down: ['m6 9 6 6 6-6'],
  up: ['m18 15-6-6-6 6'],
  left: ['m15 18-6-6 6-6'],
  right: ['m9 18 6-6-6-6'],
  cart: ['m2.05 2.05 1.099-.028a1 1 0 0 1 1.008.815l2.69 14.347A1 1 0 0 0 7.83 18H18', 'M4.563 5h16.435a1 1 0 0 1 .981 1.204l-1.026 6.226A2 2 0 0 1 18.962 14H6.25', ['circle', { cx: '18', cy: '20', r: '2' }], ['circle', { cx: '8', cy: '20', r: '2' }]],
  swap: ['M8 3 4 7l4 4', 'M4 7h16', 'm16 21 4-4-4-4', 'M20 17H4'],
  camera: ['M13.997 4a2 2 0 0 1 1.76 1.05l.486.9A2 2 0 0 0 18.003 7H20a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V9a2 2 0 0 1 2-2h1.997a2 2 0 0 0 1.759-1.048l.489-.904A2 2 0 0 1 10.004 4z', ['circle', { cx: '12', cy: '13', r: '3' }]],
  eye: ['M2.062 12.348a1 1 0 0 1 0-.696 10.75 10.75 0 0 1 19.876 0 1 1 0 0 1 0 .696 10.75 10.75 0 0 1-19.876 0', ['circle', { cx: '12', cy: '12', r: '3' }]],
  chart: ['M3 3v16a2 2 0 0 0 2 2h16', 'm19 9-5 5-4-4-3 3'],
  truck: ['M14 18V6a2 2 0 0 0-2-2H4a2 2 0 0 0-2 2v11a1 1 0 0 0 1 1h2', 'M15 18H9', 'M19 18h2a1 1 0 0 0 1-1v-3.65a1 1 0 0 0-.22-.624l-3.48-4.35A1 1 0 0 0 17.52 8H14', ['circle', { cx: '17', cy: '18', r: '2' }], ['circle', { cx: '7', cy: '18', r: '2' }]],
  trophy: ['M10 14.66v1.626a2 2 0 0 1-.976 1.696A5 5 0 0 0 7 21.978', 'M14 14.66v1.626a2 2 0 0 0 .976 1.696A5 5 0 0 1 17 21.978', 'M18 9h1.5a1 1 0 0 0 0-5H18', 'M4 22h16', 'M6 9a6 6 0 0 0 12 0V3a1 1 0 0 0-1-1H7a1 1 0 0 0-1 1z', 'M6 9H4.5a1 1 0 0 1 0-5H6'],
  calendar: ['M8 2v4', 'M16 2v4', ['rect', { x: '3', y: '4', width: '18', height: '18', rx: '2' }], 'M3 10h18'],
  lock: [['rect', { x: '3', y: '11', width: '18', height: '11', rx: '2' }], 'M7 11V7a5 5 0 0 1 10 0v4'],
  mail: [['rect', { x: '2', y: '4', width: '20', height: '16', rx: '2' }], 'm22 7-8.991 5.727a2 2 0 0 1-2.009 0L2 7'],
  bell: ['M10.268 21a2 2 0 0 0 3.464 0', 'M3.262 15.326A1 1 0 0 0 4 17h16a1 1 0 0 0 .74-1.673C19.41 13.956 18 12.499 18 8A6 6 0 0 0 6 8c0 4.499-1.411 5.956-2.738 7.326'],
  wand: ['m21.64 3.64-1.28-1.28a1.21 1.21 0 0 0-1.72 0L2.36 18.64a1.21 1.21 0 0 0 0 1.72l1.28 1.28a1.2 1.2 0 0 0 1.72 0L21.64 5.36a1.2 1.2 0 0 0 0-1.72', 'm14 7 3 3', 'M5 6v4', 'M19 14v4', 'M10 2v2', 'M7 8H3', 'M21 16h-4', 'M11 3H9'],
  ext: ['M15 3h6v6', 'M10 14 21 3', 'M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6'],
  list: ['M13 5h8', 'M13 12h8', 'M13 19h8', 'm3 17 2 2 4-4', 'm3 7 2 2 4-4'],
  layers: ['M12.83 2.18a2 2 0 0 0-1.66 0L2.6 6.08a1 1 0 0 0 0 1.83l8.58 3.91a2 2 0 0 0 1.66 0l8.58-3.9a1 1 0 0 0 0-1.83z', 'M2 12a1 1 0 0 0 .58.91l8.6 3.91a2 2 0 0 0 1.65 0l8.58-3.9A1 1 0 0 0 22 12', 'M2 17a1 1 0 0 0 .58.91l8.6 3.91a2 2 0 0 0 1.65 0l8.58-3.9A1 1 0 0 0 22 17'],
  store: ['M15 21v-5a1 1 0 0 0-1-1h-4a1 1 0 0 0-1 1v5', 'M17.774 10.31a1.12 1.12 0 0 0-1.549 0 2.5 2.5 0 0 1-3.451 0 1.12 1.12 0 0 0-1.548 0 2.5 2.5 0 0 1-3.452 0 1.12 1.12 0 0 0-1.549 0 2.5 2.5 0 0 1-3.77-3.248l2.889-4.184A2 2 0 0 1 7 2h10a2 2 0 0 1 1.653.873l2.895 4.192a2.5 2.5 0 0 1-3.774 3.244', 'M4 10.95V19a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-8.05'],
  file: ['M6 22a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h8a2.4 2.4 0 0 1 1.704.706l3.588 3.588A2.4 2.4 0 0 1 20 8v12a2 2 0 0 1-2 2z', 'M14 2v5a1 1 0 0 0 1 1h5', 'M10 9H8', 'M16 13H8', 'M16 17H8'],
  clock: [['circle', { cx: '12', cy: '12', r: '10' }], 'M12 6v6l4 2'],
  search: ['m21 21-4.34-4.34', ['circle', { cx: '11', cy: '11', r: '8' }]],
  hand: ['M18 11V6a2 2 0 0 0-2-2 2 2 0 0 0-2 2', 'M14 10V4a2 2 0 0 0-2-2 2 2 0 0 0-2 2v2', 'M10 10.5V6a2 2 0 0 0-2-2 2 2 0 0 0-2 2v8', 'M18 8a2 2 0 1 1 4 0v6a8 8 0 0 1-8 8h-2c-2.8 0-4.5-.86-5.99-2.34l-3.6-3.6a2 2 0 0 1 2.83-2.82L7 15'],
  sparkles: ['M11.017 2.814a1 1 0 0 1 1.966 0l1.051 5.558a2 2 0 0 0 1.594 1.594l5.558 1.051a1 1 0 0 1 0 1.966l-5.558 1.051a2 2 0 0 0-1.594 1.594l-1.051 5.558a1 1 0 0 1-1.966 0l-1.051-5.558a2 2 0 0 0-1.594-1.594l-5.558-1.051a1 1 0 0 1 0-1.966l5.558-1.051a2 2 0 0 0 1.594-1.594z', 'M20 2v4', 'M22 4h-4', ['circle', { cx: '4', cy: '20', r: '2' }]],
  plus: ['M5 12h14', 'M12 5v14'],
  minus: ['M5 12h14'],
  dot: [['circle', { cx: '12', cy: '12', r: '7' }]],
  x: ['M18 6 6 18', 'm6 6 12 12'],
  trash: ['M10 11v6', 'M14 11v6', 'M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6', 'M3 6h18', 'M8 6V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2'],
  refresh: ['M3 12a9 9 0 0 1 9-9 9.75 9.75 0 0 1 6.74 2.74L21 8', 'M21 3v5h-5', 'M21 12a9 9 0 0 1-9 9 9.75 9.75 0 0 1-6.74-2.74L3 16', 'M8 16H3v5'],
  restart: ['M3 12a9 9 0 1 0 9-9 9.75 9.75 0 0 0-6.74 2.74L3 8', 'M3 3v5h5'],
  pause: [['rect', { x: '14', y: '3', width: '5', height: '18', rx: '1' }], ['rect', { x: '5', y: '3', width: '5', height: '18', rx: '1' }]],
  sun: [['circle', { cx: '12', cy: '12', r: '4' }], 'M12 2v2', 'M12 20v2', 'm4.93 4.93 1.41 1.41', 'm17.66 17.66 1.41 1.41', 'M2 12h2', 'M20 12h2', 'm6.34 17.66-1.41 1.41', 'm19.07 4.93-1.41 1.41'],
  moon: ['M20.985 12.486a9 9 0 1 1-9.473-9.472c.405-.022.617.46.402.803a6 6 0 0 0 8.268 8.268c.344-.215.825-.004.803.401']
};

const SVG = 'http://www.w3.org/2000/svg';

// size: '' is 16 px, 'small' 14, 'large' 20. Always hidden from screen readers: an icon that
// stands alone needs a text next to it.
export function svgIcon(name, size = '') {
  const svg = document.createElementNS(SVG, 'svg');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('aria-hidden', 'true');
  svg.setAttribute('class', `svg-icon${size ? ` svg-${size}` : ''}${name === 'loader' ? ' spin' : ''}`);
  for (const part of ICONS[name] || []) {
    const [tag, attributes] = typeof part === 'string' ? ['path', { d: part }] : part;
    const node = document.createElementNS(SVG, tag);
    for (const [key, value] of Object.entries(attributes)) node.setAttribute(key, value);
    svg.append(node);
  }
  return svg;
}

export const CONDITION_NAMES = { MT: 'Mint', NM: 'Near Mint', EX: 'Excellent', GD: 'Good', LP: 'Light Played', PL: 'Played', PO: 'Poor' };
const CONDITION_CODES = { mint: 'MT', 'near mint': 'NM', excellent: 'EX', good: 'GD', 'light played': 'LP', played: 'PL', poor: 'PO' };
export const conditionCode = item => item.conditionCode || CONDITION_CODES[String(item.condition || '').toLowerCase()] || item.condition;

// Cardmarket's own condition colors. A code KAIKATA does not know gets a neutral pill.
export function conditionPill(code) {
  const wanted = String(code || '').trim().toUpperCase(), short = wanted === 'M' ? 'MT' : wanted, name = CONDITION_NAMES[short];
  const pill = document.createElement('span');
  pill.className = `cond${name ? ` cond-${short.toLowerCase()}` : ''}`;
  pill.textContent = name ? short : '?';
  pill.title = name || 'Condition unknown';
  return pill;
}

export const FLAG_CODES = {
  Austria: 'at', Belgium: 'be', Bulgaria: 'bg', Croatia: 'hr', Cyprus: 'cy', 'Czech Republic': 'cz', Denmark: 'dk', Estonia: 'ee',
  Finland: 'fi', France: 'fr', Germany: 'de', Greece: 'gr', Hungary: 'hu', Iceland: 'is', Ireland: 'ie', Italy: 'it', Latvia: 'lv',
  Liechtenstein: 'li', Lithuania: 'lt', Luxembourg: 'lu', Malta: 'mt', Netherlands: 'nl', Norway: 'no', Poland: 'pl', Portugal: 'pt',
  Romania: 'ro', Slovakia: 'sk', Slovenia: 'si', Spain: 'es', Sweden: 'se', Switzerland: 'ch', 'United Kingdom': 'gb'
};

// country: a name as in shipping_data.json. Anything else is a neutral circle, never a guess.
export function flag(country) {
  const code = Object.hasOwn(FLAG_CODES, country || '') ? FLAG_CODES[country] : '';
  const node = document.createElement(code ? 'img' : 'span');
  node.className = code ? 'flag' : 'flag flag-unknown';
  node.title = code ? country : 'Country unknown';
  if (code) { node.src = `../app-assets/flags/${code}.svg`; node.alt = country; node.width = node.height = 20; }
  else { node.setAttribute('role', 'img'); node.setAttribute('aria-label', 'Country unknown'); }
  return node;
}
