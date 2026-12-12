// Responsive derivatives of the supplied artwork. Arbitrary uploads keep their original URL.
const COVER_WIDTHS = [400, 800, 1200, 1448] as const;

const ARTWORK_BASES: Record<string, string> = {
  '/public/projects/pantheon-pixel.png': '/public/projects/pantheon',
  '/public/projects/bg-platform-pixel.png': '/public/projects/bg-platform',
  '/public/projects/interpreter-pixel.png': '/public/projects/interpreter',
};

type ProjectImage = {
  image: string;
  width: number;
  height: number;
};

export type ProjectArt = ProjectImage & {
  avif?: string;
  webp?: string;
  motion?: string;
  detail?: ProjectImage & { motion: string };
};

function srcset(base: string, format: 'avif' | 'webp') {
  return COVER_WIDTHS.map((width) => `${base}-${width}.${format} ${width}w`).join(', ');
}

export function projectArt(value: string | null): ProjectArt | null {
  const image = value?.trim();
  if (!image || !/^(?:\/(?!\/)|https?:\/\/|data:image\/(?:png|jpe?g|webp|gif);base64,)/i.test(image)) return null;
  const base = Object.hasOwn(ARTWORK_BASES, image) ? ARTWORK_BASES[image] : undefined;
  if (!base) return { image, width: 4, height: 3 };
  const cover = `${base}-pixel`;
  return {
    image,
    width: 1448,
    height: 1086,
    avif: srcset(cover, 'avif'),
    webp: srcset(cover, 'webp'),
    motion: `${cover}-motion-480.webp`,
    detail: { image: `${base}-wide.webp`, width: 1440, height: 720, motion: `${base}-wide-motion.webp` },
  };
}
