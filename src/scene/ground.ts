export interface TerrainMeta { e0: number; n0: number; cell: number; cols: number; rows: number; minH: number; maxH: number }
export interface Ground { meta: TerrainMeta; heights: Float32Array }
async function pixels(url: string) {
  const b = await createImageBitmap(await (await fetch(url)).blob(), { colorSpaceConversion: 'none', premultiplyAlpha: 'none' });
  const c = new OffscreenCanvas(b.width, b.height), x = c.getContext('2d', { willReadFrequently: true })!;
  x.drawImage(b, 0, 0);
  return x.getImageData(0, 0, b.width, b.height).data;
}
const loaded = new Map<string, Promise<Ground>>();
/** Terrain heights in metres, shared by the 3D scene and the elevation drawing. Works without WebGL. */
export function loadGround(base: string): Promise<Ground> {
  let p = loaded.get(base);
  if (!p) {
    p = Promise.all([fetch(base + 'terrain.json').then((r) => r.json() as Promise<TerrainMeta>), pixels(base + 'terrain-height.png')]).then(([meta, px]) => {
      const heights = new Float32Array(meta.cols * meta.rows); for (let i = 0; i < heights.length; i++) heights[i] = px[i * 4] * 256 + px[i * 4 + 1] + px[i * 4 + 2] / 256;
      return { meta, heights };
    });
    p.catch(() => loaded.delete(base)); loaded.set(base, p);
  }
  return p;
}
export function groundAt({ meta: m, heights }: Ground, e: number, n: number) { const c = Math.round((e - m.e0) / m.cell), r = Math.round((m.n0 - n) / m.cell); return c < 0 || r < 0 || c >= m.cols || r >= m.rows ? 0 : heights[r * m.cols + c]; }
