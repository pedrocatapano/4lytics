import { useEffect, useRef, useState, type CSSProperties, type PointerEvent, type ReactNode } from 'react'
import { Minus, Plus, Scan } from 'lucide-react'

type Point = { x: number; y: number }
type View = Point & { zoom: number }
type Props = { box: [number, number, number, number]; label: string; children: ReactNode; leave: () => void }
const limit = 16
const clamp = (n: number, low: number, high: number) => Math.min(high, Math.max(low, n))
const distance = (a: Point, b: Point) => Math.hypot(a.x - b.x, a.y - b.y)

export function MapCanvas({ box: [left, top, width, height], label, children, leave }: Props) {
  const svg = useRef<SVGSVGElement>(null)
  const [scale, setScale] = useState(1)
  const start = { x: left + width / 2, y: top + height / 2, zoom: 1 }
  const [view, setView] = useState<View>(start)
  const points = useRef(new Map<number, Point>())
  const moved = useRef(false)
  const zoom = view.zoom
  const unit = 1 / (zoom * scale)
  useEffect(() => {
    const el = svg.current!
    const observer = new ResizeObserver(() => {
      if (el.clientWidth && el.clientHeight)
        setScale(Math.min(el.clientWidth / width, el.clientHeight / height))
    })
    observer.observe(el)
    return () => observer.disconnect()
  }, [width, height])
  // Posições do ponteiro são relativas ao centro da tela. Mantém o ponto sob o cursor durante o zoom.
  const move = (from: Point, to: Point, factor: number) => {
    setView((old) => {
      const z = clamp(old.zoom * factor, 1, limit)
      const offset = (a: number, b: number) => (a / old.zoom - b / z) / scale
      return {
        zoom: z,
        x: clamp(old.x + offset(from.x, to.x), left + width / (2 * z), left + width - width / (2 * z)),
        y: clamp(old.y + offset(from.y, to.y), top + height / (2 * z), top + height - height / (2 * z)),
      }
    })
  }
  const center = { x: 0, y: 0 }
  function point(e: { clientX: number; clientY: number }) {
    const rect = svg.current!.getBoundingClientRect()
    return { x: e.clientX - rect.left - rect.width / 2, y: e.clientY - rect.top - rect.height / 2 }
  }
  function drag(e: PointerEvent<SVGSVGElement>) {
    const prev = points.current.get(e.pointerId)
    if (!prev) return
    const next = point(e)
    const other = [...points.current].find(([id]) => id !== e.pointerId)?.[1]
    if (!other && ((!moved.current && distance(prev, next) < 4) || zoom === 1)) return
    if (!moved.current) leave()
    moved.current = true
    e.currentTarget.setPointerCapture(e.pointerId)
    if (other) {
      const mid = (p: Point) => ({ x: (other.x + p.x) / 2, y: (other.y + p.y) / 2 })
      move(mid(prev), mid(next), distance(next, other) / Math.max(1, distance(prev, other)))
    } else move(prev, next, 1)
    points.current.set(e.pointerId, next)
  }
  function end(e: PointerEvent<SVGSVGElement>) {
    points.current.delete(e.pointerId)
  }
  useEffect(() => {
    const el = svg.current!
    const wheel = (e: WheelEvent) => {
      if (!e.ctrlKey && !e.metaKey) return
      e.preventDefault()
      const cursor = point(e)
      move(cursor, cursor, Math.exp(-clamp(e.deltaY, -150, 150) / 200))
    }
    el.addEventListener('wheel', wheel, { passive: false })
    return () => el.removeEventListener('wheel', wheel)
  }, [scale, width, height, left, top])
  return (
    <>
      <svg
        ref={svg}
        className="geoDrawing"
        data-zoom={zoom}
        viewBox={[
          view.x - width / (2 * zoom),
          view.y - height / (2 * zoom),
          width / zoom,
          height / zoom,
        ].join(' ')}
        preserveAspectRatio="xMidYMid meet"
        role="img"
        aria-label={label}
        style={{ '--unit': unit, touchAction: zoom === 1 ? 'pan-y' : 'none' } as CSSProperties}
        onMouseLeave={leave}
        onPointerDown={(e) => {
          if (e.button !== 0 || points.current.size >= 2) return
          if (!points.current.size) moved.current = false
          points.current.set(e.pointerId, point(e))
        }}
        onPointerLeave={(e) => {
          if (!e.currentTarget.hasPointerCapture(e.pointerId)) end(e)
        }}
        onPointerMove={drag}
        onPointerUp={end}
        onPointerCancel={end}
        onClickCapture={(e) => {
          if (moved.current) {
            e.preventDefault()
            e.stopPropagation()
          }
        }}
      >
        {children}
      </svg>
      <div className="geoZoom" role="group" aria-label="Zoom do mapa">
        <button
          type="button"
          title="Ampliar mapa"
          aria-label="Ampliar mapa"
          disabled={zoom >= limit}
          onClick={() => move(center, center, 2)}
        >
          <Plus size={16} />
        </button>
        <button
          type="button"
          title="Reduzir mapa"
          aria-label="Reduzir mapa"
          disabled={zoom <= 1}
          onClick={() => move(center, center, 0.5)}
        >
          <Minus size={16} />
        </button>
        <button
          type="button"
          title="Restaurar mapa"
          aria-label="Restaurar mapa"
          disabled={zoom === 1}
          onClick={() => setView(start)}
        >
          <Scan size={15} />
        </button>
      </div>
    </>
  )
}
