// Carte : fond gris, tracé de la ligne en relief, arrêts, itinéraire, couche 3D.
import maplibregl from 'maplibre-gl';
import 'maplibre-gl/dist/maplibre-gl.css';
import { buildStyle, applyPalette, paletteOf } from './style.js';
import { TransitLayer } from './three-layer.js';
import { bbox } from '../lib/geo.js';

const empty = () => ({ type: 'FeatureCollection', features: [] });

export class MapView {
  constructor(el, theme, handlers = {}, look = null) {
    this.theme = theme;
    this.look = look;
    this.handlers = handlers;
    this.pad = { top: 96, bottom: 220, left: 36, right: 36 };
    this.layer3d = new TransitLayer();
    this.map = new maplibregl.Map({
      container: el,
      style: buildStyle(theme, look),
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
    // Les mentions légales s'affichent en entier, puis se replient derrière le bouton « i ».
    setTimeout(() => {
      const el = this.map.getContainer().querySelector('.maplibregl-ctrl-attrib');
      if (el) { el.classList.remove('maplibregl-compact-show'); el.removeAttribute('open'); }
    }, 7000);
  }

  setup() {
    const map = this.map;
    for (const id of ['journey', 'trace', 'stops', 'user']) map.addSource(id, { type: 'geojson', data: empty() });
    const round = { 'line-cap': 'round', 'line-join': 'round' };
    const under = 'building-3d'; // le tracé passe sous les bâtiments translucides
    const width = ['interpolate', ['linear'], ['zoom'], 9, 5, 13, 9, 17, 27];
    const shadow = { 'line-color': '#000000', 'line-opacity': 0.3, 'line-width': width, 'line-blur': 6, 'line-translate': [2, 5], 'line-translate-anchor': 'viewport' };
    map.addLayer({ id: 'journey-walk', type: 'line', source: 'journey', filter: ['==', ['get', 'kind'], 'walk'], layout: round, paint: { 'line-color': '#8A8F98', 'line-width': 4.5, 'line-dasharray': [0.1, 1.8] } }, under);
    map.addLayer({ id: 'journey-shadow', type: 'line', source: 'journey', filter: ['==', ['get', 'kind'], 'pt'], layout: round, paint: shadow }, under);
    map.addLayer({ id: 'trace-shadow', type: 'line', source: 'trace', layout: round, paint: shadow }, under);
    map.addLayer(this.layer3d.ground, under);
    map.addLayer({ id: 'stops-hit', type: 'circle', source: 'stops', paint: { 'circle-radius': 18, 'circle-color': '#000000', 'circle-opacity': 0.01 } });
    map.addLayer({ id: 'user-halo', type: 'circle', source: 'user', paint: { 'circle-radius': 15, 'circle-color': '#3B82F6', 'circle-opacity': 0.2 } });
    map.addLayer({ id: 'user-dot', type: 'circle', source: 'user', paint: { 'circle-radius': 6, 'circle-color': '#3B82F6', 'circle-stroke-color': '#FFFFFF', 'circle-stroke-width': 2.5 } });
    map.addLayer(this.layer3d.objects);
    map.addLayer({
      id: 'stops-label', type: 'symbol', source: 'stops', minzoom: 12.5,
      layout: { 'text-field': ['get', 'name'], 'text-font': ['Noto Sans Regular'], 'text-size': 11.5, 'text-offset': [0, 1.3], 'text-anchor': 'top', 'text-max-width': 9, 'text-optional': true },
      paint: { 'text-color': '#888888', 'text-halo-color': '#000000', 'text-halo-width': 1.4 },
    });
    map.on('click', 'stops-hit', (e) => {
      const f = e.features && e.features[0];
      if (f && this.handlers.onStop) this.handlers.onStop(f.properties.id);
    });
    map.on('dragstart', () => this.handlers.onDrag && this.handlers.onDrag());
    this.paintTheme();
  }

  paintTheme() {
    const p = paletteOf(this.theme, this.look);
    const map = this.map;
    if (!map.getLayer('stops-label')) return;
    map.setPaintProperty('stops-label', 'text-color', this.theme === 'dark' ? '#C9CDD3' : '#3F444B');
    map.setPaintProperty('stops-label', 'text-halo-color', p.halo);
    for (const id of ['trace-shadow', 'journey-shadow']) map.setPaintProperty(id, 'line-opacity', this.theme === 'dark' ? 0.6 : 0.22);
    this.layer3d.setTheme(this.theme);
  }

  setTheme(theme) {
    this.theme = theme;
    applyPalette(this.map, theme, this.look);
    this.paintTheme();
  }

  /** Couleurs du thème choisi et livrée des véhicules. */
  setLook(look, livery) {
    this.layer3d.setLivery(livery);
    if (look === this.look) return;
    this.look = look;
    this.ready.then(() => this.setTheme(this.theme));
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
    // La marge laissée par le déplacement précédent est conservée par la carte : on n'ajoute que la différence,
    // sinon elle compte double et la ligne est cadrée trop petit (ou plus du tout sur un petit écran).
    const kept = this.map.getPadding(), { pad } = this;
    const padding = Object.fromEntries(Object.keys(pad).map((k) => [k, pad[k] - (kept[k] || 0)]));
    const view = this.map.cameraForBounds([[w, s], [e, n]], { padding, maxZoom, bearing: this.map.getBearing() });
    if (view) this.map.flyTo({ ...view, pitch: 52, duration: 1100, essential: true });
  }

  flyTo(lon, lat, zoom = 15) {
    this.map.flyTo({ center: [lon, lat], zoom: Math.max(zoom, Math.min(this.map.getZoom(), 16.5)), pitch: 52, padding: this.pad, duration: 1000, essential: true });
  }

  /** Guidage : caméra derrière l'utilisateur. */
  follow(lon, lat, { zoom = 16.6, bearing = null } = {}) {
    this.map.easeTo({ center: [lon, lat], zoom, pitch: 60, ...(bearing === null ? {} : { bearing }), padding: this.pad, duration: 900, essential: true });
  }

  /** Affiche une ligne : tracé, arrêts et couche 3D. */
  showLine(line, lines, stops, { fit = true, live = false } = {}) {
    this.layer3d.live = live;
    this.set('trace', live ? [] : lines.map((c) => ({ type: 'Feature', properties: {}, geometry: { type: 'LineString', coordinates: c } })));
    this.set('stops', live ? [] : stops.map((s) => ({ type: 'Feature', properties: { id: s.id, name: s.name }, geometry: { type: 'Point', coordinates: [s.lon, s.lat] } })));
    const all = lines.flat().concat(stops.map((s) => [s.lon, s.lat]));
    if (!all.length) return;
    const [w, s, e, n] = bbox(all);
    this.layer3d.setLine(line, lines, stops, [(w + e) / 2, (s + n) / 2]);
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
    this.layer3d.select(stop, color);
  }

  showJourney(journey) {
    if (!journey) {
      this.layer3d.setJourney(null);
      return this.set('journey', []);
    }
    const feats = journey.sections.filter((s) => s.coords && s.coords.length > 1).map((s) => ({
      type: 'Feature',
      properties: s.kind === 'pt' ? { kind: 'pt', color: s.line.color } : { kind: 'walk' },
      geometry: { type: 'LineString', coordinates: s.coords },
    }));
    this.set('journey', feats);
    this.layer3d.setJourney(feats.filter((f) => f.properties.kind === 'pt').map((f) => ({ coords: f.geometry.coordinates, color: f.properties.color })));
    this.fit(feats.flatMap((f) => f.geometry.coordinates), 16);
  }

  setUser(lon, lat) {
    this.set('user', lon == null ? [] : [{ type: 'Feature', properties: {}, geometry: { type: 'Point', coordinates: [lon, lat] } }]);
  }
}
