'use strict'

// Port of src/Watermark.swift. Only look for persistent, low-variance edges
// in corners when the surrounding picture is actually moving.
function detect(frames, w, h) {
  const n = w * h
  const count = Math.floor(frames.length / n)
  if (count < 4) return []
  const edges = new Uint16Array(n)
  const sums = new Float32Array(n)
  const squares = new Float32Array(n)
  let moving = 0
  for (let t = 0; t < count; t++) {
    let differences = 0
    for (let i = 0; i < n; i++) {
      const j = n * t + i, v = frames[j]
      if (t && Math.abs(v - frames[j - n]) > 20) differences++
      if (i < w || i >= n - w || i % w === 0 || i % w === w - 1) continue
      if (Math.abs(frames[j + 1] - frames[j - 1]) + Math.abs(frames[j + w] - frames[j - w]) > 40) edges[i]++
      sums[i] += v
      squares[i] += v * v
    }
    if (differences > n / 20) moving++
  }
  if (moving < count / 3) return []
  const mask = new Uint8Array(n), strong = new Uint8Array(n)
  for (let i = 0; i < n; i++) {
    const x = i % w, y = Math.floor(i / w)
    if ((x >= w * 0.4 && x <= w * 0.6) || (y >= h / 4 && y <= 3 * h / 4)) continue
    if (edges[i] < Math.max(2, Math.floor(0.45 * count)) ||
      squares[i] / count - (sums[i] / count) ** 2 >= 22 ** 2) continue
    strong[i] = 1
    for (let row = Math.max(0, y - 2); row <= Math.min(h - 1, y + 2); row++) {
      mask.fill(1, row * w + Math.max(0, x - 2), row * w + Math.min(w, x + 3))
    }
  }
  const boxes = []
  for (let seed = 0; seed < n; seed++) {
    if (!mask[seed]) continue
    mask[seed] = 0
    const stack = [seed], cols = new Uint16Array(w), rows = new Uint16Array(h)
    let score = 0
    while (stack.length) {
      const i = stack.pop(), x = i % w
      if (strong[i]) {
        cols[x]++
        rows[Math.floor(i / w)]++
        score++
      }
      for (const j of [i - w, i + w, x ? i - 1 : -1, x < w - 1 ? i + 1 : -1]) {
        if (mask[j]) { mask[j] = 0; stack.push(j) }
      }
    }
    if (score < 30) continue
    const thick = value => value >= 3
    const left = cols.findIndex(thick), right = cols.findLastIndex(thick)
    const top = rows.findIndex(thick), bottom = rows.findLastIndex(thick)
    if (right - left < 6 || right - left >= w * 0.45 || bottom - top < 4 || bottom - top >= h / 5) continue
    const x = Math.max(0, left - 2), y = Math.max(0, top - 2)
    boxes.push({ x, y, width: Math.min(w, right + 3) - x, height: Math.min(h, bottom + 3) - y, score })
  }
  return boxes.sort((a, b) => b.score - a.score).slice(0, 3)
}
module.exports = { detect }
