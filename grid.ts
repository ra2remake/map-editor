import { check, integer } from '@ra2remake/engine/packages/contracts/data.js'
import type { Point, MapData } from '@ra2remake/view/apps/editor.js'

export const key = ({ x, y }: Point) => x + 512 * y
export function project(width: number, { x, y }: Point) {
  return { x: x - y + width - 1, y: x + y - width - 1 }
}
export function locate(width: number, { x, y }: Point) {
  return { x: 1 + Math.round((x + y) / 2), y: width + Math.round((y - x) / 2) }
}
// A marquee follows screen axes. The map's logical x/y axes are diagonal,
// so test the projected center of each actual cell, including staggered rows.
export function boxCells(map: MapData, from: Point, to: Point): Point[] {
  const { width, surface } = map.landscape
  const a = project(width, from),
    b = project(width, to)
  const left = Math.min(a.x, b.x),
    right = Math.max(a.x, b.x)
  const top = Math.min(a.y, b.y),
    bottom = Math.max(a.y, b.y)
  const points: Point[] = []
  for (let i = 0; i < surface.length; i += 5) {
    const p = { x: surface[i]!, y: surface[i + 1]! }
    const { x, y } = project(width, p)
    if (x >= left && x <= right && y >= top && y <= bottom) points.push(p)
  }
  return points
}
export function dimensions(w: number, h: number) {
  integer(w, 'width', 4, 400)
  integer(h, 'height', 4, 400)
  check(w + h < 512, '地图宽高之和必须小于 512')
}
export function* cells(width: number, height: number) {
  for (let row = 0; row < height; row++)
    for (let x = 0; x < width * 2 - 1; x++) yield locate(width, { x, y: row * 2 + (x & 1) })
}
export function replace(lines: string[], { x, y }: Point, value: string) {
  const line = lines[y]!
  lines[y] = line.slice(0, x) + value + line.slice(x + 1)
}
export function offsets(data: MapData) {
  const s = data.landscape.surface,
    result = new Map<number, number>()
  for (let i = 0; i < s.length; i += 5) result.set(s[i]! + 512 * s[i + 1]!, i)
  return result
}
