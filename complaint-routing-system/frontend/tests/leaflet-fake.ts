/**
 * A stand-in for Leaflet in tests: happy-dom cannot lay out a real map and no
 * test may load tiles. It records what the component asked for and lets a
 * test fire the map's and the marker's events.
 *
 *   vi.mock('leaflet', async () => (await import('./leaflet-fake')).leafletModule());
 */
type Handler = (event: Record<string, unknown>) => void;
type Point = { lat: number; lng: number };

const toPoint = (p: [number, number] | Point): Point => (Array.isArray(p) ? { lat: p[0], lng: p[1] } : { ...p });

class Evented {
  readonly handlers = new Map<string, Handler[]>();
  on(name: string, handler: Handler): this {
    this.handlers.set(name, [...(this.handlers.get(name) ?? []), handler]);
    return this;
  }
  fire(name: string, event: Record<string, unknown> = {}): void {
    for (const h of this.handlers.get(name) ?? []) h(event);
  }
}

export class FakeMap extends Evented {
  center: Point = { lat: 0, lng: 0 };
  zoom = 0;
  removed = false;
  readonly layers: unknown[] = [];
  constructor(readonly el: HTMLElement, readonly options: Record<string, unknown>) {
    super();
  }
  setView(p: [number, number] | Point, zoom: number): this {
    this.center = toPoint(p);
    this.zoom = zoom;
    return this;
  }
  getCenter(): Point { return { ...this.center }; }
  getZoom(): number { return this.zoom; }
  invalidateSize(): this { return this; }
  remove(): void { this.removed = true; }
  /** a click on the map at `p` */
  click(p: Point): void { this.fire('click', { latlng: p }); }
}

class FakeLayer extends Evented {
  map: FakeMap | null = null;
  addTo(map: FakeMap): this {
    this.map = map;
    map.layers.push(this);
    return this;
  }
  remove(): this {
    if (this.map) this.map.layers.splice(this.map.layers.indexOf(this), 1);
    this.map = null;
    return this;
  }
}

export class FakeTileLayer extends FakeLayer {
  constructor(readonly url: string, readonly options: Record<string, unknown>) { super(); }
}

export class FakeMarker extends FakeLayer {
  latlng: Point;
  constructor(p: [number, number], readonly options: Record<string, unknown>) {
    super();
    this.latlng = toPoint(p);
  }
  setLatLng(p: [number, number] | Point): this { this.latlng = toPoint(p); return this; }
  getLatLng(): Point { return { ...this.latlng }; }
  /** the person dragged the marker to `p` */
  dragTo(p: Point): void {
    this.latlng = { ...p };
    this.fire('dragend');
  }
}

export class FakeCircle extends FakeLayer {
  latlng: Point;
  radius: number;
  constructor(p: [number, number], readonly options: { radius: number }) {
    super();
    this.latlng = toPoint(p);
    this.radius = options.radius;
  }
  setLatLng(p: [number, number] | Point): this { this.latlng = toPoint(p); return this; }
  setRadius(r: number): this { this.radius = r; return this; }
}

export const created = {
  maps: [] as FakeMap[],
  tiles: [] as FakeTileLayer[],
  markers: [] as FakeMarker[],
  circles: [] as FakeCircle[],
  reset(): void {
    this.maps.length = 0;
    this.tiles.length = 0;
    this.markers.length = 0;
    this.circles.length = 0;
  },
  /** the newest map that is still on the page */
  get map(): FakeMap | undefined { return [...this.maps].reverse().find((m) => !m.removed); },
};

export function leafletModule() {
  const L = {
    map: (el: HTMLElement, options: Record<string, unknown>) => { const m = new FakeMap(el, options); created.maps.push(m); return m; },
    tileLayer: (url: string, options: Record<string, unknown>) => { const t = new FakeTileLayer(url, options); created.tiles.push(t); return t; },
    marker: (p: [number, number], options: Record<string, unknown>) => { const m = new FakeMarker(p, options); created.markers.push(m); return m; },
    circle: (p: [number, number], options: { radius: number }) => { const c = new FakeCircle(p, options); created.circles.push(c); return c; },
    divIcon: (options: Record<string, unknown>) => ({ ...options }),
  };
  return { ...L, default: L };
}
