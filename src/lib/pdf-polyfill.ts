/**
 * Register the browser globals that pdf.js (via pdf-parse v2 → pdfjs-dist)
 * expects but that Node.js does not provide. Without this, PDF uploads fail
 * on the server with "DOMMatrix is not defined" (and, for rendering paths,
 * "Path2D / ImageData is not defined").
 *
 * Primary source is @napi-rs/canvas (already in the dependency tree), which
 * ships spec-correct implementations. If its native binary is unavailable on
 * the host, we fall back to a minimal pure-JS DOMMatrix good enough for
 * pdf.js text extraction so uploads still work.
 *
 * Call `ensurePdfGlobals()` once before importing / using pdf-parse.
 */

let done = false;

export async function ensurePdfGlobals(): Promise<void> {
  if (done) return;

  const g = globalThis as Record<string, unknown>;
  const missing = () =>
    typeof g.DOMMatrix === "undefined" ||
    typeof g.Path2D === "undefined" ||
    typeof g.ImageData === "undefined";

  if (missing()) {
    try {
      const canvas = (await import("@napi-rs/canvas")) as unknown as Record<string, unknown>;
      for (const key of ["DOMMatrix", "DOMPoint", "Path2D", "ImageData"]) {
        if (typeof g[key] === "undefined" && canvas[key]) g[key] = canvas[key];
      }
    } catch (err) {
      // Native module unavailable on this host — fall through to the JS shim.
      console.warn(
        "[pdf] @napi-rs/canvas unavailable, using minimal DOMMatrix polyfill:",
        err instanceof Error ? err.message : err
      );
    }
  }

  if (typeof g.DOMMatrix === "undefined") {
    g.DOMMatrix = MinimalDOMMatrix;
  }

  done = true;
}

/**
 * Minimal 2-D DOMMatrix sufficient for pdf.js text-content extraction.
 * Column-vector convention matching the DOMMatrix spec (a, b, c, d, e, f).
 */
class MinimalDOMMatrix {
  a = 1;
  b = 0;
  c = 0;
  d = 1;
  e = 0;
  f = 0;

  constructor(init?: number[] | string) {
    if (Array.isArray(init)) {
      if (init.length === 6) {
        [this.a, this.b, this.c, this.d, this.e, this.f] = init;
      } else if (init.length === 16) {
        // Take the 2-D components from a 4x4 matrix.
        this.a = init[0];
        this.b = init[1];
        this.c = init[4];
        this.d = init[5];
        this.e = init[12];
        this.f = init[13];
      }
    } else if (typeof init === "string") {
      const m = init.match(/matrix\(([^)]+)\)/);
      if (m) {
        const p = m[1].split(",").map((n) => parseFloat(n.trim()));
        if (p.length === 6) [this.a, this.b, this.c, this.d, this.e, this.f] = p;
      }
    }
  }

  get is2D() {
    return true;
  }

  get isIdentity() {
    return (
      this.a === 1 &&
      this.b === 0 &&
      this.c === 0 &&
      this.d === 1 &&
      this.e === 0 &&
      this.f === 0
    );
  }

  multiply(o: MinimalDOMMatrix): MinimalDOMMatrix {
    const r = new MinimalDOMMatrix();
    r.a = this.a * o.a + this.c * o.b;
    r.b = this.b * o.a + this.d * o.b;
    r.c = this.a * o.c + this.c * o.d;
    r.d = this.b * o.c + this.d * o.d;
    r.e = this.a * o.e + this.c * o.f + this.e;
    r.f = this.b * o.e + this.d * o.f + this.f;
    return r;
  }

  multiplySelf(o: MinimalDOMMatrix): MinimalDOMMatrix {
    const r = this.multiply(o);
    Object.assign(this, r);
    return this;
  }

  translate(tx = 0, ty = 0): MinimalDOMMatrix {
    return this.multiply(Object.assign(new MinimalDOMMatrix(), { e: tx, f: ty }));
  }

  scale(sx = 1, sy = sx): MinimalDOMMatrix {
    return this.multiply(Object.assign(new MinimalDOMMatrix(), { a: sx, d: sy }));
  }

  transformPoint(p: { x?: number; y?: number } = {}) {
    const x = p.x ?? 0;
    const y = p.y ?? 0;
    return { x: this.a * x + this.c * y + this.e, y: this.b * x + this.d * y + this.f };
  }

  inverse(): MinimalDOMMatrix {
    const det = this.a * this.d - this.b * this.c;
    const r = new MinimalDOMMatrix();
    if (!det) return r;
    r.a = this.d / det;
    r.b = -this.b / det;
    r.c = -this.c / det;
    r.d = this.a / det;
    r.e = (this.c * this.f - this.d * this.e) / det;
    r.f = (this.b * this.e - this.a * this.f) / det;
    return r;
  }

  toString() {
    return `matrix(${this.a}, ${this.b}, ${this.c}, ${this.d}, ${this.e}, ${this.f})`;
  }
}
