// Les bonus Supporter qui changent l'apparence : livrées des véhicules et couleurs de l'appli.

/** Livrées 3D (dessinées dans map/models.js). `dot` : la pastille du choix. */
export const LIVERIES = [
  { id: '', name: 'D’origine', dot: 'linear-gradient(180deg, #F3F4F5 50%, #00A88F 50%)' },
  { id: 'or', name: 'Or', dot: 'linear-gradient(135deg, #FFE9A8, #E0A52A 45%, #9A6A12)' },
  { id: 'neon', name: 'Néon', dot: 'linear-gradient(180deg, #14161C 40%, #25F0C8 40% 56%, #14161C 56%)' },
  { id: 'arc', name: 'Arc-en-ciel', dot: 'linear-gradient(90deg, #F2555A, #F5A623, #F7E03C, #4CD27A, #3E9BF0, #9B6BF2)' },
  { id: 'retro', name: 'Rétro', dot: 'linear-gradient(180deg, #F4E9CB 52%, #1E5A3C 52%)' },
  { id: 'zebre', name: 'Zèbre', dot: 'repeating-linear-gradient(90deg, #15171A 0 7px, #FFFFFF 7px 14px)' },
  { id: 'noel', name: 'Noël', dot: 'linear-gradient(180deg, #FFFFFF 38%, #C2161F 38%)' },
];

/** Couleurs : boutons, panneaux et carte assortis. `hue` : teinte donnée aux gris (rien pour l'original). */
export const LOOKS = [
  { id: '', name: 'Jaune', accent: '#FFD02E' },
  { id: 'corail', name: 'Corail', accent: '#FF8A70', hue: 10 },
  { id: 'menthe', name: 'Menthe', accent: '#52DDA9', hue: 160 },
  { id: 'ciel', name: 'Ciel', accent: '#70BFFF', hue: 210 },
  { id: 'lilas', name: 'Lilas', accent: '#BDA6FF', hue: 258 },
];

export const byId = (list, id) => list.find((x) => x.id === id) || list[0];

/** Même clarté, autre teinte. */
export function tint(hex, hue, sat) {
  const n = parseInt(hex.slice(1), 16);
  const rgb = [n >> 16, (n >> 8) & 255, n & 255].map((v) => v / 255);
  const l = (Math.max(...rgb) + Math.min(...rgb)) / 2;
  const a = sat * Math.min(l, 1 - l);
  const f = (k) => { const t = (k + hue / 30) % 12; return Math.round(255 * (l - a * Math.max(-1, Math.min(t - 3, 9 - t, 1)))); };
  return '#' + [f(0), f(8), f(4)].map((v) => v.toString(16).padStart(2, '0')).join('').toUpperCase();
}
