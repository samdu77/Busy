// Carte : fond gris, tracé de la ligne en relief, arrêts, itinéraire, couche 3D.
import maplibregl from 'maplibre-gl';
import 'maplibre-gl/dist/maplibre-gl.css';
import { buildStyle, applyPalette, PALETTES } from './style.js';
import { TransitLayer } from './three-layer.js';
import { bbox } from '../lib/geo.js';

const empty = () => ({ type: 'FeatureCollection', features: [] });

function shade(hex, f) {
  const n = parseInt(hex.slice(1), 16);
  const c = [n >> 16, (n >> 8) & 255, n & 255].map((v) => Math.max(0, Math.min(255, Math.round(v * f))));
  return '#' + c.map((v) => v.toString(16).padStart(2, '0')).join('');
}

export class MapView {
  constructor(el, theme, handlers = {}) {
    this.theme = theme;
    this.handlers = handlers;
    this.pad = { top: 96, bottom: 220, left: 36, right: 36 };
    this.layer3d = new TransitLayer();
    this.map = new maplibregl.Map({
      container: el,
      style: buildStyle(theme),
      center: [2.3488, 48.8534],
      zoom: 11.3,
      pitch: 52,
      bearing: -12,
      maxPitch: 68,
      minZoom: 7,
      maxBounds: [[0.6, 47.6], [4.4, 50.0]],
      attributionControl: false,
      dragRotate: true,
      pitchWithRotate: true,
    });
    this.map.addControl(new maplibregl.AttributionControl({ compact: true }), 'top-right');
    this.ready = new Promise((res) => this.map.once('style.load', () => { this.setup(); res(); }));
  }

  setup() {
    const map = this.map;
    for (const id of ['journey', 'trace', 'stops', 'selected', 'user']) map.addSource(id, { type: 'geojson', data: empty() });
    const round = { 'line-cap': 'round', 'line-join': 'round' };
    map.addLayer({ id: 'journey-walk', type: 'line', source: 'journey', filter: ['==', ['get', 'kind'], 'walk'], layout: round, paint: { 'line-color': '#8A8F98', 'line-width': 4, 'line-dasharray': [0.2, 2] } });
    map.addLayer({ id: 'journey-pt-side', type: 'line', source: 'journey', filter: ['==', ['get', 'kind'], 'pt'], layout: round, paint: { 'line-color': ['get', 'side'], 'line-width': 7, 'line-translate': [0, 3], 'line-translate-anchor': 'viewport' } });
    map.addLayer({ id: 'journey-pt', type: 'line', source: 'journey', filter: ['==', ['get', 'kind'], 'pt'], layout: round, paint: { 'line-color': ['get', 'color'], 'line-width': 7 } });
    // Tracé « en relief » : ombre portée, tranche plus sombre, dessus à la couleur de la ligne.
    const width = ['interpolate', ['linear'], ['zoom'], 9, 3.5, 13, 6, 17, 10];
    map.addLayer({ id: 'trace-shadow', type: 'line', source: 'trace', layout: round, paint: { 'line-color': '#000000', 'line-opacity': 0.3, 'line-width': width, 'line-blur': 5, 'line-translate': [0, 8], 'line-translate-anchor': 'viewport' } });
    map.addLayer({ id: 'trace-side', type: 'line', source: 'trace', layout: round, paint: { 'line-color': '#444444', 'line-width': width, 'line-translate': [0, 4], 'line-translate-anchor': 'viewport' } });
    map.addLayer({ id: 'trace-top', type: 'line', source: 'trace', layout: round, paint: { 'line-color': '#888888', 'line-width': width } });
    map.addLayer({ id: 'stops-dot', type: 'circle', source: 'stops', paint: { 'circle-radius': ['interpolate', ['linear'], ['zoom'], 9, 1.8, 13, 4, 16, 6.5], 'circle-color': '#FFFFFF', 'circle-stroke-color': '#888888', 'circle-stroke-width': ['interpolate', ['linear'], ['zoom'], 9, 0.8, 13, 2, 16, 3] } });
    map.addLayer({ id: 'stops-hit', type: 'circle', source: 'stops', paint: { 'circle-radius': 18, 'circle-color': '#000000', 'circle-opacity': 0.01 } });
    map.addLayer({ id: 'selected-halo', type: 'circle', source: 'selected', paint: { 'circle-radius': 16, 'circle-color': ['get', 'color'], 'circle-opacity': 0.25 } });
    map.addLayer({ id: 'selected-dot', type: 'circle', source: 'selected', paint: { 'circle-radius': 7, 'circle-color': '#FFFFFF', 'circle-stroke-color': ['get', 'color'], 'circle-stroke-width': 4 } });
    map.addLayer({ id: 'user-halo', type: 'circle', source: 'user', paint: { 'circle-radius': 15, 'circle-color': '#3B82F6', 'circle-opacity': 0.2 } });
    map.addLayer({ id: 'user-dot', type: 'circle', source: 'user', paint: { 'circle-radius': 6, 'circle-color': '#3B82F6', 'circle-stroke-color': '#FFFFFF', 'circle-stroke-width': 2.5 } });
    map.addLayer(this.layer3d);
    map.addLayer({
      id: 'stops-label', type: 'symbol', source: 'stops', minzoom: 12.5,
      layout: { 'text-field': ['get', 'name'], 'text-font': ['Noto Sans Regular'], 'text-size': 11.5, 'text-offset': [0, 1.1], 'text-anchor': 'top', 'text-max-width': 9, 'text-optional': true },
      paint: { 'text-color': '#888888', 'text-halo-color': '#000000', 'text-halo-width': 1.4 },
    });
    map.on('click', 'stops-hit', (e) => {
      const f = e.features && e.features[0];
      if (f && this.handlers.onStop) this.handlers.onStop(f.properties.id);
    });
    this.paintTheme();
  }

  paintTheme() {
    const p = PALETTES[this.theme];
    const map = this.map;
    if (!map.getLayer('stops-label')) return;
    map.setPaintProperty('stops-label', 'text-color', this.theme === 'dark' ? '#C9CDD3' : '#3F444B');
    map.setPaintProperty('stops-label', 'text-halo-color', p.halo);
    map.setPaintProperty('stops-dot', 'circle-color', this.theme === 'dark' ? '#101113' : '#FFFFFF');
    map.setPaintProperty('selected-dot', 'circle-color', this.theme === 'dark' ? '#101113' : '#FFFFFF');
    map.setPaintProperty('trace-shadow', 'line-opacity', this.theme === 'dark' ? 0.55 : 0.22);
    this.layer3d.setPostColor(this.theme === 'dark' ? 0xe9ebee : 0x4a4f57);
  }

  setTheme(theme) {
    this.theme = theme;
    applyPalette(this.map, theme);
    this.paintTheme();
  }

  setPadding(top, bottom) {
    this.pad = { top, bottom, left: 36, right: 36 };
  }

  set(id, features) {
    const src = this.map.getSource(id);
    if (src) src.setData({ type: 'FeatureCollection', features });
  }

  fit(coords, maxZoom = 15.2) {
    if (!coords.length) return;
    const [w, s, e, n] = bbox(coords);
    this.map.fitBounds([[w, s], [e, n]], { padding: this.pad, maxZoom, pitch: 52, duration: 1100, essential: true });
  }

  flyTo(lon, lat, zoom = 15) {
    this.map.flyTo({ center: [lon, lat], zoom: Math.max(zoom, Math.min(this.map.getZoom(), 16.5)), pitch: 52, padding: this.pad, duration: 1000, essential: true });
  }

  /** Affiche une ligne : tracé, arrêts et couche 3D. */
  showLine(line, lines, stops, { fit = true } = {}) {
    const map = this.map;
    this.set('trace', lines.map((c) => ({ type: 'Feature', properties: {}, geometry: { type: 'LineString', coordinates: c } })));
    this.set('stops', stops.map((s) => ({ type: 'Feature', properties: { id: s.id, name: s.name }, geometry: { type: 'Point', coordinates: [s.lon, s.lat] } })));
    map.setPaintProperty('trace-top', 'line-color', line.color);
    map.setPaintProperty('trace-side', 'line-color', shade(line.color, 0.55));
    map.setPaintProperty('stops-dot', 'circle-stroke-color', line.color);
    const all = lines.flat().concat(stops.map((s) => [s.lon, s.lat]));
    if (!all.length) return;
    const [w, s, e, n] = bbox(all);
    this.layer3d.setLine(line, stops, [(w + e) / 2, (s + n) / 2]);
    if (fit) this.fit(all);
  }

  clearLine() {
    this.set('trace', []);
    this.set('stops', []);
    this.layer3d.clear();
  }

  setVehicles(list) {
    this.layer3d.setVehicles(list);
  }

  selectStop(stop, color = '#3B82F6') {
    this.set('selected', stop ? [{ type: 'Feature', properties: { color }, geometry: { type: 'Point', coordinates: [stop.lon, stop.lat] } }] : []);
  }

  showJourney(journey) {
    if (!journey) return this.set('journey', []);
    const feats = journey.sections.filter((s) => s.coords && s.coords.length > 1).map((s) => ({
      type: 'Feature',
      properties: s.kind === 'pt' ? { kind: 'pt', color: s.line.color, side: shade(s.line.color, 0.55) } : { kind: 'walk' },
      geometry: { type: 'LineString', coordinates: s.coords },
    }));
    this.set('journey', feats);
    this.fit(feats.flatMap((f) => f.geometry.coordinates), 16);
  }

  setUser(lon, lat) {
    this.set('user', lon == null ? [] : [{ type: 'Feature', properties: {}, geometry: { type: 'Point', coordinates: [lon, lat] } }]);
  }
}
