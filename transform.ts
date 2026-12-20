import { check, integer, record } from '@ra2remake/engine/packages/contracts/data.js'
import type { Decor } from '@ra2remake/view/apps/bridge.js'
import type { MapObject } from '@ra2remake/engine/apps/bridge.js'
import { footprint } from '@ra2remake/engine/modules/tactics/foundation.js'
import type { MapData, Point, Project, Reference } from '@ra2remake/view/apps/editor.js'
import { cells, dimensions, key, locate, offsets, project, replace } from './grid.js'

export function pruneInstances(m: MapData, previous: MapObject[]) {
  const f = m.field
  if (!f.edits?.length) return
  const removed = new Set(previous.map((o) => o.sourceId))
  for (const o of [...f.structures, ...f.civilians]) removed.delete(o.sourceId)
  f.edits = f.edits.filter((e) => e.instance === undefined || !removed.has(e.instance))
}

// A player number is the index in starts, not a stable ID. Never let a
// surviving unit change hands just because an earlier start was removed.
export function retainStarts(m: MapData, keep: boolean[]) {
  if (keep.every(Boolean)) return
  const f = m.field,
    slots = new Map<number, number>()
  f.starts = f.starts.filter((_, i) => {
    if (!keep[i]) return false
    slots.set(i, slots.size)
    return true
  })
  for (const o of new Set([...f.structures, ...f.civilians, ...m.landscape.border])) {
    if (o.slot === undefined) continue
    const slot = slots.get(o.slot)
    if (slot === undefined) {
      delete o.slot
      if (o.tag && f.grants['tag-' + o.tag] !== undefined) o.ignoreGrant = true
    } else o.slot = slot
  }
  for (const [tag, old] of Object.entries(f.grants)) {
    const slot = slots.get(old)
    if (slot === undefined) delete f.grants[tag]
    else f.grants[tag] = slot
  }
  for (const t of Object.values(f.triggers)) {
    if (!record(t) || !Array.isArray(t.actions)) continue
    for (const a of t.actions)
      if (record(a) && a.type === 'field:transfer' && typeof a.slot === 'number') {
        const slot = slots.get(a.slot)
        if (slot === undefined) delete a.slot
        else a.slot = slot
      }
  }
}

export function remapEvents(m: MapData, stride: number, move: (p: Point) => Point) {
  const f = m.field,
    old = f.tiles.length
  for (const t of Object.values(f.triggers)) {
    if (!record(t)) continue
    for (const row of [t.on, ...(Array.isArray(t.actions) ? t.actions : [])]) {
      if (!record(row)) continue
      if (typeof row.x === 'number' && typeof row.y === 'number')
        Object.assign(row, move({ x: row.x, y: row.y }))
      if (typeof row.tx === 'number' && typeof row.ty === 'number') {
        const p = move({ x: row.tx, y: row.ty })
        row.tx = p.x
        row.ty = p.y
      }
      if (Array.isArray(row.sites))
        row.sites = row.sites.map((k) => {
          if (typeof k !== 'number') return k
          const p = move({ x: k % old, y: Math.floor(k / old) })
          return p.x + p.y * stride
        })
    }
  }
}

// Scale in projected axes. Each destination diamond samples the nearest
// original diamond. With different parities, bias the even axis by half a
// pixel so the two staggered rows get equal shares of the source cells.
export function expand(doc: Project, horizontal: number, vertical: number, ref?: Reference) {
  const sx = integer(horizontal, 'width', 1, 100),
    sy = integer(vertical, 'height', 1, 100)
  const m = doc.map!,
    { field: f, landscape: l } = m
  const w = l.width * sx,
    h = l.height * sy
  dimensions(w, h)
  if (sx === 1 && sy === 1) return
  const n = w + h + 1,
    stride = f.tiles.length
  const surface: number[] = [],
    tiles = Array<string>(n).fill('x'.repeat(n)),
    levels = Array<string>(n).fill('0'.repeat(n))
  const underDeck: Record<number, string> = {}
  const indices = offsets(m),
    anchors = new Map<number, Point>(),
    distances = new Map<number, number>()
  const copies = new Map<number, Point[]>()
  const drills = new Set(f.mines.map(key))
  const bridges = new Map<number, Point>()
  const clamp = (v: number, max: number) => Math.max(0, Math.min(max, v))
  for (const p of cells(w, h)) {
    const q = project(w, p)
    const u = (2 * (q.x + 1 - sx) + (sx % 2 === 0 ? sy % 2 : 0)) * sy
    const v = (2 * (q.y + 1 - sy) + (sy % 2 === 0 ? sx % 2 : 0)) * sx
    const round = (z: number) => Math.floor((z + 2 * sx * sy) / (4 * sx * sy))
    let src = { x: 1 + round(u + v), y: l.width + round(v - u) }
    if (!indices.has(key(src))) {
      const x = clamp(Math.round(u / (2 * sx * sy)), 2 * l.width - 2)
      src = locate(l.width, {
        x,
        y: 2 * clamp(Math.round((v / (2 * sx * sy) - (x & 1)) / 2), l.height - 1) + (x & 1),
      })
    }
    const k = key(src),
      i = indices.get(k)
    check(i !== undefined, 'BAD_SURFACE')
    const old = project(l.width, src)
    const distance = (q.x + 1 - (old.x + 1) * sx) ** 2 + (q.y + 1 - (old.y + 1) * sy) ** 2
    if (distance < (distances.get(k) ?? Infinity)) {
      distances.set(k, distance)
      anchors.set(k, p)
    }
    if (!copies.has(k)) copies.set(k, [])
    copies.get(k)!.push(p)
    surface.push(p.x, p.y, l.surface[i + 2]!, l.surface[i + 3]!, l.surface[i + 4]!)
    const terrain = f.tiles[src.y]![src.x]!
    replace(tiles, p, terrain)
    replace(levels, p, f.levels[src.y]![src.x]!)
    const base = f.underDeck?.[src.x + stride * src.y]
    if (base) underDeck[p.x + n * p.y] = base
    if (terrain === 'j') bridges.set(k, src)
  }
  const move = (p: Point): Point => anchors.get(key(p)) ?? { x: clamp(p.x, n - 1), y: clamp(p.y, n - 1) }
  const once = <T extends Point>(o: T): T => ({ ...o, ...move(o) })
  const repeat = <T extends Point>(o: T): T[] => (copies.get(key(o)) ?? []).map((p) => ({ ...o, ...p }))
  // A drill imported as blocked terrain must not leave a whole block of
  // invisible, impassable drill foundations behind.
  for (const mine of f.mines)
    for (const p of copies.get(key(mine)) ?? [])
      if (p !== move(mine) && tiles[p.y]![p.x] === 'b') replace(tiles, p, 'g')

  const high = new Map<number, Decor>()
  const decorations: Decor[] = []
  const deckArt = new Map<number, Decor>()
  const raised = (o: Decor) => /^bridgeb?[12]$/.test(o.name)
  for (const o of l.decorations) {
    const k = key(o)
    if (bridges.has(k) && raised(o)) {
      // High bridge art spans three cells across. Associate the full
      // footprint with its source, then lay non-overlapping strips below.
      const step = o.name.endsWith('1') ? 512 : 1
      for (const id of [k - step, k, k + step]) {
        if (!bridges.has(id)) continue
        deckArt.set(id, o)
        for (const p of copies.get(id)!) high.set(key(p), { ...o, ...p })
      }
    } else {
      if (bridges.has(k)) deckArt.set(k, o)
      if (drills.has(k) || /^tibtre/i.test(o.name)) decorations.push(once(o))
      else decorations.push(...repeat(o))
    }
  }
  // The engine groups bridge sections by four-way connectivity. Narrow
  // spans can otherwise break into diagonally touching cells when only
  // one axis grows. Fill just the missing steps and keep the water below.
  function join(from: Point, to: Point, source: Point) {
    let { x, y } = from
    const dx = Math.abs(to.x - x),
      dy = Math.abs(to.y - y)
    while (x !== to.x || y !== to.y) {
      const stepX = x + Math.sign(to.x - x),
        stepY = y + Math.sign(to.y - y)
      if (
        y === to.y ||
        (x !== to.x &&
          (tiles[y]![stepX] === 'j' ||
            (tiles[stepY]![x] !== 'j' && Math.abs(to.x - x) * dy >= Math.abs(to.y - y) * dx)))
      )
        x = stepX
      else y = stepY
      const p = { x, y },
        tile = tiles[y]![x]!
      if (tile === 'j' || tile === 'x') continue
      underDeck[x + n * y] = tile + levels[y]![x]!
      replace(tiles, p, 'j')
      replace(levels, p, f.levels[source.y]![source.x]!)
      const art = deckArt.get(key(source))
      if (art) {
        if (raised(art)) high.set(key(p), { ...art, x, y })
        else decorations.push({ ...art, x, y })
      }
    }
  }
  for (const [k, src] of bridges) {
    const center = move(src)
    for (const p of copies.get(k)!) join(center, p, src)
    for (const id of [k + 1, k + 512]) {
      const next = bridges.get(id)
      if (next) join(center, move(next), src)
    }
  }
  for (const [k, o] of high) {
    const step = o.name.endsWith('1') ? 512 : 1
    if (high.get(k - step)?.name === o.name) continue
    let end = k
    while (high.get(end + step)?.name === o.name) end += step
    const last = end - k >= 2 * step ? end - step : end
    for (let i = Math.min(last, k + step); ; i = Math.min(last, i + 3 * step)) {
      decorations.push(high.get(i)!)
      if (i === last) break
    }
  }
  // Only the ground scales. Buildings still use their original rectangular
  // foundations. On a single-axis stretch a fence copy can now cross one.
  const structures = f.structures.map(once),
    foundations = new Set<number>()
  for (const o of structures) {
    const d = ref?.tables.products?.[o.type]
    if (!record(d)) continue
    const width = Math.min(n, Number(d.width ?? 1)),
      height = Math.min(n, Number(d.height ?? 1))
    for (const p of footprint(o, { width, height })) foundations.add(key(p))
  }
  const fences = new Map<number, string>()
  const obstacles = f.obstacles.flatMap(repeat).filter((o) => {
    if (o.type === 'terrain:tree' || !foundations.has(key(o))) return true
    fences.set(key(o), o.type)
    return false
  })
  decorations.sort((a, b) => a.x + a.y - b.x - b.y)
  if (bridges.size) f.bridgeScale = { x: (f.bridgeScale?.x ?? 1) * sx, y: (f.bridgeScale?.y ?? 1) * sy }
  remapEvents(m, n, move)
  for (const v of Object.values(f.zones ?? {}))
    if (record(v) && typeof v.x === 'number' && typeof v.y === 'number')
      Object.assign(v, move({ x: v.x, y: v.y }))
  Object.assign(f, {
    tiles,
    levels,
    underDeck,
    starts: f.starts.map(once),
    fields: f.fields.flatMap(repeat),
    mines: f.mines.map(once),
    obstacles,
    structures,
    civilians: f.civilians.map(once),
  })
  Object.assign(l, {
    surface,
    width: w,
    height: h,
    bounds: l.bounds.map((x, i) => x * (i % 2 ? sy : sx)),
    decorations: decorations.filter((o) => fences.get(key(o)) !== o.name),
    border: l.border.map(once),
    ambience: l.ambience.map(once),
  })
}
