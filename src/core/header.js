// The home-page header photo. Each operation can have its own picture; with none, the app shows the
// bundled default (assets/header-default.svg). The chosen photo is stored as one record in the
// operation (type 'header'), so it is per-operation, switches with the operation, and rides along in
// backup export/import like every other record — never uploaded anywhere.
//
// The picture is shrunk on-device to a header-sized JPEG (resizeHeaderPhoto) before it is stored, so
// backups stay a reasonable size.

export const HEADER = 'header';
export const DEFAULT_HEADER = 'assets/header-default.svg';
export const MAX_HEADER_BYTES = 15 * 1024 * 1024; // reject very large files before decoding
const MAX_HEADER_WIDTH = 1200;

/** The operation's stored header record, or null. (ops = scope(store, opId).) */
export async function getHeader(ops) {
  const rows = await ops.list(HEADER);
  return rows.length ? rows[rows.length - 1] : null; // one per operation; newest wins if ever duplicated
}

/** The dataUrl to show in the header: the operation's own photo, or the bundled default. */
export async function headerSrc(ops) {
  const rec = await getHeader(ops);
  return rec?.data?.dataUrl || DEFAULT_HEADER;
}

/** Store (or replace) the operation's header photo. `photo` = { dataUrl, width, height }. */
export async function setHeader(ops, photo) {
  if (!photo || typeof photo.dataUrl !== 'string' || !photo.dataUrl) throw new Error('No photo to save.');
  const existing = await getHeader(ops);
  const data = { dataUrl: photo.dataUrl, width: photo.width || 0, height: photo.height || 0 };
  return ops.put(HEADER, data, existing ? { id: existing.id } : {});
}

/** Remove the operation's header photo, going back to the bundled default. */
export async function clearHeader(ops) {
  const existing = await getHeader(ops);
  if (existing) await ops.remove(HEADER, existing.id);
  return !!existing;
}

/**
 * Shrink a chosen picture to at most MAX_HEADER_WIDTH wide, as a JPEG, for the header.
 * Browser-only (needs canvas). Returns { dataUrl, width, height }. Rejects a file that is too big or
 * is not an image the device can open.
 */
export function resizeHeaderPhoto(file, maxWidth = MAX_HEADER_WIDTH) {
  return new Promise((resolve, reject) => {
    if (file && file.size > MAX_HEADER_BYTES) {
      reject(new Error(`That picture is too big (${Math.round(file.size / 1024 / 1024)} MB). Please use one under 15 MB.`));
      return;
    }
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      URL.revokeObjectURL(url);
      const scale = Math.min(1, maxWidth / Math.max(1, img.naturalWidth));
      const c = document.createElement('canvas');
      c.width = Math.max(1, Math.round(img.naturalWidth * scale));
      c.height = Math.max(1, Math.round(img.naturalHeight * scale));
      c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
      resolve({ dataUrl: c.toDataURL('image/jpeg', 0.82), width: c.width, height: c.height });
    };
    img.onerror = () => { URL.revokeObjectURL(url); reject(new Error('That file is not a picture this phone can open. Try a JPG or PNG.')); };
    img.src = url;
  });
}
