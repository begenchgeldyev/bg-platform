import { describe, expect, test } from 'bun:test';
import { servePublicAsset } from '../site';
import { projectArt } from './project-art';

const WIDTHS = [400, 800, 1200, 1448];
const ARTWORK = ['pantheon', 'bg-platform', 'interpreter'];

async function readWebp(url: string) {
  const response = await servePublicAsset(url);
  expect(response.status).toBe(200);
  expect(response.headers.get('Content-Type')).toBe('image/webp');
  const bytes = Buffer.from(await response.arrayBuffer());
  expect(bytes.toString('ascii', 0, 4)).toBe('RIFF');
  expect(bytes.toString('ascii', 8, 12)).toBe('WEBP');

  let dimensions: [number, number] | undefined;
  let frames = 0;
  let duration = 0;
  let loop: number | undefined;
  for (let offset = 12; offset + 8 <= bytes.length; ) {
    const kind = bytes.toString('ascii', offset, offset + 4);
    const size = bytes.readUInt32LE(offset + 4);
    const data = offset + 8;
    if (kind === 'VP8X') dimensions = [bytes.readUIntLE(data + 4, 3) + 1, bytes.readUIntLE(data + 7, 3) + 1];
    if (!dimensions && kind === 'VP8 ') dimensions = [bytes.readUInt16LE(data + 6) & 0x3fff, bytes.readUInt16LE(data + 8) & 0x3fff];
    if (!dimensions && kind === 'VP8L') {
      const packed = bytes.readUInt32LE(data + 1);
      dimensions = [(packed & 0x3fff) + 1, ((packed >>> 14) & 0x3fff) + 1];
    }
    if (kind === 'ANIM') loop = bytes.readUInt16LE(data + 4);
    if (kind === 'ANMF') {
      frames++;
      duration += bytes.readUIntLE(data + 12, 3);
    }
    offset = data + size + (size % 2);
  }
  return { dimensions, frames, duration, loop, size: bytes.length };
}

describe('project cover delivery', () => {
  test('known artwork exposes AVIF and WebP srcsets over a working PNG fallback', async () => {
    for (const name of ARTWORK) {
      const wide = `/public/projects/${name}-wide`;
      const base = `/public/projects/${name}-pixel`;
      const png = `${base}.png`;
      const candidates = (format: string) => WIDTHS.map((width) => `${base}-${width}.${format} ${width}w`).join(', ');
      expect(projectArt(png)).toEqual({
        image: png,
        width: 1448,
        height: 1086,
        avif: candidates('avif'),
        webp: candidates('webp'),
        motion: `${base}-motion-480.webp`,
        detail: { image: `${wide}.webp`, width: 1440, height: 720, motion: `${wide}-motion.webp` },
      });
      for (const width of WIDTHS) {
        for (const extension of ['avif', 'webp']) {
          const response = await servePublicAsset(`${base}-${width}.${extension}`);
          expect(response.status).toBe(200);
          const bytes = new Uint8Array(await response.arrayBuffer());
          expect(new TextDecoder().decode(bytes.subarray(8, 12))).toBe(extension === 'avif' ? 'avif' : 'WEBP');
          expect(response.headers.get('Content-Type')).toBe(`image/${extension}`);
        }
      }
      const fallback = await servePublicAsset(png);
      expect(fallback.status).toBe(200);
      expect(fallback.headers.get('Content-Type')).toBe('image/png');
      const card = await readWebp(`${base}-motion-480.webp`);
      expect(card.dimensions).toEqual([480, 360]);
      expect(card.loop).toBe(0);
      expect(card.frames).toBeGreaterThanOrEqual(name === 'pantheon' ? 90 : 191);
      expect(card.duration).toBe(name === 'pantheon' ? 5999 : 7999);
      expect(card.size).toBeLessThan(1_000_000);
    }
  });

  test.each(ARTWORK)('serves static and looping 2:1 detail artwork for %s', async (name) => {
    const base = `/public/projects/${name}-wide`;
    const still = await readWebp(`${base}.webp`);
    expect(still.dimensions).toEqual([1440, 720]);
    expect(still.loop).toBeUndefined();
    expect(still.frames).toBe(0);

    const motion = await readWebp(`${base}-motion.webp`);
    expect(motion.dimensions).toEqual([1440, 720]);
    expect(motion.loop).toBe(0);
    expect(motion.frames).toBe(name === 'pantheon' ? 90 : 192);
    expect(motion.duration).toBe(name === 'pantheon' ? 5999 : 7999);
    expect(motion.size).toBeLessThan(3_000_000);
  });

  test('supports valid uploads and external images without guessing derivative URLs', () => {
    for (const url of ['https://example.com/cover.png', 'data:image/png;base64,AAAA', '/public/other.png']) {
      expect(projectArt(url)).toEqual({ image: url, width: 4, height: 3 });
    }
    for (const url of ['__proto__', '//example.com/image', 'javascript:alert(1)', 'data:text/html,unsafe']) {
      expect(projectArt(url)).toBeNull();
    }
  });
});
