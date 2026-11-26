// Clean an image before it is uploaded: only real image types, at most 10 MB, and the
// picture is redrawn on a canvas so hidden data in the file (GPS location, camera details)
// is dropped. GIFs are kept as they are so they still move.
const TYPES = { 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp', 'image/gif': 'gif' }
const MAX_BYTES = 10 * 1024 * 1024
const MAX_SIDE = 3400 // keeps retina TradingView snapshots at full sharpness

export async function cleanImage(file) {
  if (!file || !TYPES[file.type]) throw new Error('Please choose a PNG, JPG, WEBP or GIF image')
  if (file.size > MAX_BYTES) throw new Error('Images can be up to 10 MB')
  if (file.type === 'image/gif') return { blob: file, type: file.type, ext: 'gif' }
  let bmp
  try { bmp = await createImageBitmap(file, { imageOrientation: 'from-image' }) } catch { bmp = null }
  if (!bmp) {
    // very old browsers: fall back to an <img>
    bmp = await new Promise((res, rej) => { const i = new Image(); i.onload = () => res(i); i.onerror = () => rej(new Error('That image could not be read')); i.src = URL.createObjectURL(file) })
  }
  const w0 = bmp.width, h0 = bmp.height
  const k = Math.min(1, MAX_SIDE / Math.max(w0, h0))
  const w = Math.max(1, Math.round(w0 * k)), h = Math.max(1, Math.round(h0 * k))
  const c = document.createElement('canvas'); c.width = w; c.height = h
  c.getContext('2d').drawImage(bmp, 0, 0, w, h)
  if (bmp.close) bmp.close()
  const type = file.type === 'image/png' ? 'image/png' : file.type === 'image/webp' ? 'image/webp' : 'image/jpeg'
  const blob = await new Promise((res) => c.toBlob(res, type, 0.95))
  if (!blob) return { blob: file, type: file.type, ext: TYPES[file.type] }
  return { blob, type, ext: TYPES[type] }
}
