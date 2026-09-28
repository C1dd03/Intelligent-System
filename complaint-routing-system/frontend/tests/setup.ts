/** Vitest setup: happy-dom lacks window.visualViewport, which Vuetify's overlays (dialogs, menus) read. */
const w = globalThis as unknown as { visualViewport?: unknown; innerWidth?: number; innerHeight?: number };

if (typeof window !== 'undefined' && !w.visualViewport) {
  const viewport = {
    width: w.innerWidth || 1280,
    height: w.innerHeight || 800,
    offsetLeft: 0,
    offsetTop: 0,
    pageLeft: 0,
    pageTop: 0,
    scale: 1,
    onresize: null,
    onscroll: null,
    addEventListener: () => undefined,
    removeEventListener: () => undefined,
    dispatchEvent: () => true,
  };
  Object.defineProperty(window, 'visualViewport', { value: viewport, configurable: true });
}
