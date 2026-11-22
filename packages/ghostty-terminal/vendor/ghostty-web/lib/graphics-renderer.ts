/** Ghostty owns decoding, storage, placement pins and lifetime; Canvas only paints. */
export interface GraphicsPlacement {
  id: number;
  revision: number;
  pixels: Uint8Array;
  width: number;
  height: number;
  bpp: number;
  col: number;
  row: number;
  offsetX: number;
  offsetY: number;
  sourceX: number;
  sourceY: number;
  sourceWidth: number;
  sourceHeight: number;
  destWidth: number;
  destHeight: number;
  z: number;
}

export class GraphicsRenderer {
  private readonly images = new Map<string, HTMLCanvasElement>();
  private placements: GraphicsPlacement[] = [];

  prepare(placements: GraphicsPlacement[], document: Document, cellHeight: number, rows: number, viewportY: number): void {
    this.placements = placements.filter(p => {
      const top = (p.row + Math.floor(viewportY)) * cellHeight + p.offsetY;
      return top < rows * cellHeight && top + p.destHeight > 0;
    }).sort((a, b) => a.z - b.z || a.id - b.id);
    const used = new Set<string>();
    for (const p of this.placements) {
      const key = `${p.id}:${p.revision}`;
      used.add(key);
      if (this.images.has(key)) continue;
      const canvas = document.createElement('canvas');
      canvas.width = p.width;
      canvas.height = p.height;
      const ctx = canvas.getContext('2d');
      if (!ctx) continue;
      const image = ctx.createImageData(p.width, p.height);
      if (p.bpp === 4) image.data.set(p.pixels);
      else {
        for (let i = 0, j = 0; i < p.pixels.length; i += 3, j += 4) {
          image.data[j] = p.pixels[i]; image.data[j + 1] = p.pixels[i + 1];
          image.data[j + 2] = p.pixels[i + 2]; image.data[j + 3] = 255;
        }
      }
      ctx.putImageData(image, 0, 0);
      this.images.set(key, canvas);
    }
    for (const [key, canvas] of this.images) if (!used.has(key)) {
      canvas.width = canvas.height = 0;
      this.images.delete(key);
    }
  }

  draw(ctx: CanvasRenderingContext2D, cellWidth: number, cellHeight: number, viewportY: number,
    layer: 'below-background' | 'below-text' | 'above-text'): void {
    for (const p of this.placements) {
      const placementLayer = p.z < -1073741824 ? 'below-background' : p.z < 0 ? 'below-text' : 'above-text';
      if (placementLayer !== layer) continue;
      const image = this.images.get(`${p.id}:${p.revision}`);
      if (!image) continue;
      ctx.drawImage(image, p.sourceX, p.sourceY, p.sourceWidth, p.sourceHeight,
        p.col * cellWidth + p.offsetX, (p.row + Math.floor(viewportY)) * cellHeight + p.offsetY,
        p.destWidth, p.destHeight);
    }
  }

  dispose(): void {
    for (const canvas of this.images.values()) canvas.width = canvas.height = 0;
    this.images.clear();
    this.placements = [];
  }
}
