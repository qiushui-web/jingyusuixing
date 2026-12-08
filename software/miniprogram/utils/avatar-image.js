function validateImage(info, bytes) {
  if (!['png', 'jpeg', 'jpg'].includes(String(info.type || '').toLowerCase())) throw new Error('UNSUPPORTED_IMAGE')
  if (!Number.isFinite(bytes) || bytes <= 0 || bytes > 10 * 1024 * 1024
    || !info.width || !info.height || info.width > 4096 || info.height > 4096 || info.width * info.height > 16000000) throw new Error('IMAGE_TOO_LARGE')
  return info
}
function checkPixels(data, width, height) {
  if (!Number.isInteger(width) || !Number.isInteger(height) || width < 1 || height < 1
    || width > 768 || height > 768 || data.length !== width * height * 4) throw new Error('INVALID_PIXELS')
}
function subjectBounds(data, width, height) {
  checkPixels(data, width, height)
  let left = width, top = height, right = -1, bottom = -1
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    if (data[(y * width + x) * 4 + 3] <= 16) continue
    left = Math.min(left, x); right = Math.max(right, x); top = Math.min(top, y); bottom = Math.max(bottom, y)
  }
  if (right < left) throw new Error('EMPTY_SUBJECT')
  return { x: left, y: top, width: right - left + 1, height: bottom - top + 1 }
}
// Only removes edge-connected pixels similar to the top-left background, not semantic matting.
function removeEdgeBackground(data, width, height, tolerance = 24, backgroundColor = Array.from(data.slice(0, 3))) {
  checkPixels(data, width, height)
  if (!Number.isFinite(tolerance) || tolerance < 0 || tolerance > 80) throw new Error('INVALID_TOLERANCE')
  const output = new Uint8ClampedArray(data)
  const queue = new Int32Array(width * height), seen = new Uint8Array(width * height)
  let head = 0, tail = 0
  function visit(index) {
    if (index < 0 || index >= width * height || seen[index]) return
    seen[index] = 1
    const i = index * 4
    if (data[i + 3] > 16 && Math.max(Math.abs(data[i] - backgroundColor[0]), Math.abs(data[i + 1] - backgroundColor[1]), Math.abs(data[i + 2] - backgroundColor[2])) > tolerance) return
    queue[tail++] = index
    output[i + 3] = 0
  }
  for (let x = 0; x < width; x++) { visit(x); visit((height - 1) * width + x) }
  for (let y = 0; y < height; y++) { visit(y * width); visit(y * width + width - 1) }
  while (head < tail) {
    const index = queue[head++]
    if (index % width) visit(index - 1)
    if (index % width < width - 1) visit(index + 1)
    if (index >= width) visit(index - width)
    if (index < width * (height - 1)) visit(index + width)
  }
  return output
}
module.exports = { validateImage, subjectBounds, removeEdgeBackground }
