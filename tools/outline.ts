type Point = [number, number]
// Douglas-Peucker com tolerância de uma unidade na projeção equiretangular.
export function path(ring: Point[], project: (p: Point) => Point) {
  const pts = ring.map(project)
  const kept: Point[] = [pts[0]]
  function segment(start: number, end: number) {
    const [x, y] = pts[start]
    const dx = pts[end][0] - x,
      dy = pts[end][1] - y
    let split = -1,
      max = 1
    for (let i = start + 1; i < end; i++) {
      const u = pts[i][0] - x,
        v = pts[i][1] - y
      const k = Math.max(0, Math.min(1, (u * dx + v * dy) / (dx * dx + dy * dy || 1)))
      const d = (u - dx * k) ** 2 + (v - dy * k) ** 2
      if (d > max) {
        max = d
        split = i
      }
    }
    if (split === -1) return
    segment(start, split)
    kept.push(pts[split])
    segment(split, end)
  }
  segment(0, pts.length - 1)
  if (kept.length < 3) return ''
  const steps = kept
    .slice(1)
    .map(([x, y], i) => [x - kept[i][0], y - kept[i][1]].join(' '))
    .join(' ')
    .replaceAll(' -', '-')
  return 'M' + kept[0].join(' ') + 'l' + steps + 'Z'
}
