interface Desktop {
  quit(): void;
  fullscreen(): void;
}

/** What the desktop build adds to the page; undefined in a browser. */
export const desktop = (globalThis as { orionDesktop?: Desktop }).orionDesktop;
