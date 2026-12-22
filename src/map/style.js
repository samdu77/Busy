import { tint } from '../lib/looks.js';

// Fond de carte sobre en niveaux de gris (tuiles vectorielles OpenFreeMap / OpenStreetMap).
export const PALETTES = {
  dark: {
    bg: '#101113', water: '#07080A', green: '#131517', building: '#17191C', buildingLine: '#1D2024',
    minor: '#1B1D21', major: '#25282D', motorway: '#2E3238', rail: '#22252A', tower: '#2B2F36', sky: '#0B0C0E', horizon: '#1A1D22', light: '#DCE4F2', glass: 0.72, sun: 0.38,
    label: '#7C828B', labelMinor: '#5B6068', halo: '#101113',
  },
  light: {
    bg: '#F3F3F1', water: '#D9DDE1', green: '#E9ECE7', building: '#E9E9E6', buildingLine: '#DDDDD9',
    minor: '#FFFFFF', major: '#FFFFFF', motorway: '#E4E5E7', rail: '#CFD1D4', tower: '#F1F1EE', sky: '#DCE6EF', horizon: '#F6F6F4', light: '#FFFFFF', glass: 0.74, sun: 0.2,
    label: '#6F747B', labelMinor: '#9A9EA4', halo: '#FFFFFF',
  },
};

/** Couleurs du fond, assorties au thème choisi (voir lib/looks.js). */
export function paletteOf(theme, look) {
  const p = PALETTES[theme] || PALETTES.dark;
  if (!look || look.hue === undefined) return p;
  const sat = theme === 'light' ? 0.42 : 0.3;
  const soft = { water: 1.5, label: 0.5, labelMinor: 0.5 }; // l'eau se colore plus, les noms moins
  const out = { ...p };
  for (const [k, v] of Object.entries(p)) if (typeof v === 'string' && k !== 'light') out[k] = tint(v, look.hue, Math.min(1, sat * (soft[k] || 1)));
  return out;
}

const cls = (...c) => ['in', ['get', 'class'], ['literal', c]];
const w = (...stops) => ['interpolate', ['exponential', 1.5], ['zoom'], ...stops];
// Les bâtiments sortent de terre en zoomant.
const rise = (h) => ['interpolate', ['linear'], ['zoom'], 13.5, 0, 15, h];
const name = ['coalesce', ['get', 'name:fr'], ['get', 'name']];

const lightOf = (p) => ({ anchor: 'map', position: [1.3, 320, 40], color: p.light, intensity: p.sun });
const skyOf = (p) => ({ 'sky-color': p.sky, 'horizon-color': p.horizon, 'fog-color': p.horizon, 'sky-horizon-blend': 0.7, 'horizon-fog-blend': 0.6, 'fog-ground-blend': 0.6, 'atmosphere-blend': 0 });

export function buildStyle(theme, look) {
  const p = paletteOf(theme, look);
  const road = (id, filter, color, width, minzoom) => ({
    id, type: 'line', source: 'omt', 'source-layer': 'transportation', minzoom, filter,
    layout: { 'line-cap': 'round', 'line-join': 'round' },
    paint: { 'line-color': color, 'line-width': width },
  });
  const label = (id, filter, size, color, minzoom, maxzoom, font = 'Noto Sans Regular') => ({
    id, type: 'symbol', source: 'omt', 'source-layer': 'place', minzoom, maxzoom, filter,
    layout: { 'text-field': name, 'text-font': [font], 'text-size': size, 'text-max-width': 8, 'text-letter-spacing': 0.04, 'text-padding': 6 },
    paint: { 'text-color': color, 'text-halo-color': p.halo, 'text-halo-width': 1.2 },
  });
  return {
    version: 8,
    light: lightOf(p),
    sky: skyOf(p),
    glyphs: 'https://tiles.openfreemap.org/fonts/{fontstack}/{range}.pbf',
    sources: {
      omt: { type: 'vector', url: 'https://tiles.openfreemap.org/planet', attribution: '© OpenStreetMap · OpenFreeMap · Île-de-France Mobilités' },
    },
    layers: [
      { id: 'bg', type: 'background', paint: { 'background-color': p.bg } },
      { id: 'green', type: 'fill', source: 'omt', 'source-layer': 'landcover', filter: cls('wood', 'grass'), paint: { 'fill-color': p.green } },
      { id: 'park', type: 'fill', source: 'omt', 'source-layer': 'park', paint: { 'fill-color': p.green } },
      { id: 'water', type: 'fill', source: 'omt', 'source-layer': 'water', paint: { 'fill-color': p.water } },
      { id: 'waterway', type: 'line', source: 'omt', 'source-layer': 'waterway', minzoom: 11, paint: { 'line-color': p.water, 'line-width': w(11, 0.6, 16, 4) } },
      { id: 'building', type: 'fill', source: 'omt', 'source-layer': 'building', minzoom: 13, paint: { 'fill-color': p.building, 'fill-outline-color': p.buildingLine, 'fill-opacity': ['interpolate', ['linear'], ['zoom'], 13, 0, 14, 1] } },
      road('rail', cls('rail', 'transit'), p.rail, w(8, 0.4, 14, 1.2, 18, 3), 8),
      road('road-minor', cls('minor', 'service', 'track'), p.minor, w(12, 0.4, 14, 1.6, 18, 12), 12),
      road('road-mid', cls('secondary', 'tertiary'), p.major, w(9, 0.3, 13, 2, 18, 18), 9),
      road('road-major', cls('primary', 'trunk'), p.major, w(7, 0.4, 13, 3, 18, 24), 7),
      road('road-motorway', cls('motorway'), p.motorway, w(5, 0.5, 13, 3.6, 18, 28), 5),
      {
        id: 'building-3d', type: 'fill-extrusion', source: 'omt', 'source-layer': 'building', minzoom: 13.5,
        filter: ['!=', ['get', 'hide_3d'], true],
        paint: {
          'fill-extrusion-color': p.tower,
          'fill-extrusion-height': rise(['coalesce', ['get', 'render_height'], 8]),
          'fill-extrusion-base': rise(['coalesce', ['get', 'render_min_height'], 0]),
          'fill-extrusion-opacity': ['interpolate', ['linear'], ['zoom'], 13.5, 0, 14.5, p.glass],
          'fill-extrusion-vertical-gradient': true,
        },
      },
      label('label-hood', cls('suburb', 'neighbourhood', 'quarter'), 10.5, p.labelMinor, 13, 24),
      label('label-village', cls('village', 'hamlet'), 11, p.labelMinor, 11.5, 24),
      label('label-town', cls('town'), ['interpolate', ['linear'], ['zoom'], 9, 11, 14, 14], p.label, 9, 16),
      label('label-city', cls('city'), ['interpolate', ['linear'], ['zoom'], 6, 12, 12, 17], p.label, 4, 14, 'Noto Sans Bold'),
    ],
  };
}

/** Change les couleurs du fond sans recharger la carte. */
export function applyPalette(map, theme, look) {
  const p = paletteOf(theme, look);
  map.setLight(lightOf(p));
  map.setSky(skyOf(p));
  for (const layer of buildStyle(theme, look).layers) {
    if (!map.getLayer(layer.id)) continue;
    for (const [k, v] of Object.entries(layer.paint || {})) map.setPaintProperty(layer.id, k, v);
  }
}
