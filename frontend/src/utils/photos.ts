/**
 * Photos taken in the field (bon, BL, facture): made small BEFORE they are
 * kept, shown or sent — memory is the scarce thing on a pompiste's phone.
 *
 * Field bug 2026-12-04 (blank screen / app relaunched after a few bons):
 * the camera's photo (12–50 MP) was decoded at FULL size to be shrunk — a
 * 48 MP photo cost the page +222 MB at once, three photos picked together
 * were decoded in parallel (+167 MB), and every preview showed the 1600 px
 * copy (7.7 MB decoded each, up to 10 of them). Measured in Chromium:
 *
 *   48 MP photo  : +222 MB → +93 MB   (decoded straight at a reduced scale)
 *   12 MP photo  :  +57 MB → +42 MB
 *   3 photos     : decoded one after the other, never together
 *   preview      : a 240 px thumbnail (0.2 MB decoded) instead of 1600 px
 *
 * `ImageDecoder` (WebCodecs) decodes a JPEG directly at 1/8…7/8 scale. It is
 * used only where the browser also applies the photo's EXIF orientation to
 * what it returns (`VideoFrame.rotation`, Chrome ≥ 128) — otherwise a
 * portrait photo would come out sideways — else the plain full decode.
 */

/** Longest side of the photo sent to the server (same as before). */
const MAX_SIDE = 1600;
/** Asked from the scaled decoder: it returns the smallest JPEG scale ≥ this, always ≥ MAX_SIDE. */
const DECODE_HINT = 2400;
const THUMB_SIDE = 240;

export type PickedPhoto = {
  /** What is sent: ≤ 1600 px JPEG (or the original file when it can't be read / is a PDF). */
  file: File;
  /** What is shown: a small thumbnail (or the file itself for a non-image). Revoke with releasePhotos. */
  url: string;
};

type Decoded = { bitmap: ImageBitmap };

function canDecodeScaled(type: string): boolean {
  const w = window as unknown as { ImageDecoder?: unknown; VideoFrame?: { prototype: object } };
  const frame = w.VideoFrame;
  return (
    (type === 'image/jpeg' || type === 'image/jpg') &&
    typeof w.ImageDecoder === 'function' &&
    !!frame &&
    'rotation' in frame.prototype
  );
}

async function decodeScaled(file: File): Promise<Decoded | null> {
  if (!canDecodeScaled(file.type)) return null;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const Decoder = (window as any).ImageDecoder;
  let decoder: { decode: () => Promise<{ image: VideoFrame }>; close: () => void } | null = null;
  try {
    decoder = new Decoder({ data: file.stream(), type: 'image/jpeg', desiredWidth: DECODE_HINT, desiredHeight: DECODE_HINT });
    const { image } = await decoder!.decode();
    try {
      // createImageBitmap(VideoFrame) applies the frame's rotation (EXIF orientation).
      return { bitmap: await createImageBitmap(image) };
    } finally {
      image.close();
    }
  } catch {
    return null;
  } finally {
    try {
      decoder?.close();
    } catch {
      /* already closed */
    }
  }
}

async function decode(file: File): Promise<Decoded | null> {
  const scaled = await decodeScaled(file);
  if (scaled) return scaled;
  try {
    return { bitmap: await createImageBitmap(file) };
  } catch {
    return null;
  }
}

/** Draws the bitmap into a JPEG of at most `side` px, then frees the canvas at once. */
async function toJpeg(bitmap: ImageBitmap, side: number, quality: number): Promise<Blob | null> {
  const scale = Math.min(1, side / Math.max(bitmap.width, bitmap.height));
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.round(bitmap.width * scale));
  canvas.height = Math.max(1, Math.round(bitmap.height * scale));
  try {
    const ctx = canvas.getContext('2d');
    if (!ctx) return null;
    ctx.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    return await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/jpeg', quality));
  } finally {
    // A canvas keeps its pixels until garbage-collected: release them now.
    canvas.width = 0;
    canvas.height = 0;
  }
}

/** One photo: the ≤ 1600 px JPEG to send and its thumbnail. Never throws (keeps the original). */
export async function preparePhoto(file: File): Promise<{ file: File; thumb: Blob | null }> {
  if (!file.type.startsWith('image/') || file.type === 'image/gif') return { file, thumb: null };
  const decoded = await decode(file);
  if (!decoded) return { file, thumb: null };
  const { bitmap } = decoded;
  try {
    const full = await toJpeg(bitmap, MAX_SIDE, 0.82);
    const thumb = await toJpeg(bitmap, THUMB_SIDE, 0.7);
    const sent = full && full.size < file.size ? new File([full], file.name.replace(/\.[^.]+$/, '') + '.jpg', { type: 'image/jpeg' }) : file;
    return { file: sent, thumb };
  } finally {
    bitmap.close();
  }
}

/** Kept for the callers that only need the file to send. */
export async function compress(file: File): Promise<File> {
  return (await preparePhoto(file)).file;
}

/**
 * Photos picked / taken, prepared ONE AT A TIME (never several full photos
 * in memory together), each with its small preview URL.
 */
export async function preparePhotos(list: FileList | File[] | null): Promise<PickedPhoto[]> {
  const out: PickedPhoto[] = [];
  for (const original of Array.from(list ?? [])) {
    const { file, thumb } = await preparePhoto(original);
    out.push({ file, url: URL.createObjectURL(thumb ?? file) });
  }
  return out;
}

/** A photo prepared before (e.g. restored from a draft): only its preview is rebuilt. */
export async function previewFor(file: File): Promise<PickedPhoto> {
  if (!file.type.startsWith('image/')) return { file, url: URL.createObjectURL(file) };
  const decoded = await decode(file);
  if (!decoded) return { file, url: URL.createObjectURL(file) };
  try {
    const thumb = await toJpeg(decoded.bitmap, THUMB_SIDE, 0.7);
    return { file, url: URL.createObjectURL(thumb ?? file) };
  } finally {
    decoded.bitmap.close();
  }
}

export function releasePhotos(photos: PickedPhoto[]) {
  photos.forEach((p) => URL.revokeObjectURL(p.url));
}
