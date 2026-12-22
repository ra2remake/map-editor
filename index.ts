import { validateLobby } from '@ra2remake/engine/apps/lobby.js'
import type { MapEntry } from '@ra2remake/engine/apps/bridge.js'
import type { Atlases } from '@ra2remake/view/apps/import/battlefield.js'
import {
  digestBytes,
  check,
  identifier,
  integer,
  record,
} from '@ra2remake/engine/packages/contracts/data.js'
import { emptyPack, validateContent } from '@ra2remake/view/apps/editor.js'
import type {
  MapData,
  MapTools,
  Project,
  Point,
  Palette,
  Fields,
  Json,
} from '@ra2remake/view/apps/editor.js'
import { readLighting } from '@ra2remake/view/apps/import/lighting.js'
import type { Preview } from '@ra2remake/view/apps/bridge.js'
import { key, dimensions, cells, project, locate, replace, offsets } from './grid.js'
import { remapEvents, retainStarts, pruneInstances } from './transform.js'
export { project, locate, boxCells } from './grid.js'
export { expand } from './transform.js'
import { addDeck, removeDeck } from './objects.js'
export { objectChoices, placedAt, properties, updateItem, deleteItem } from './objects.js'

export function tilePalette(atlas: Atlases) {
  const palette: Palette = {},
    tiles: Record<string, [number, number, string, string][]> = {}
  for (const [id, t] of Object.entries(atlas)) {
    const colors: Record<string, number> = (palette[id] = { g: 0 })
    const choices: [number, number, string, string][] = (tiles[id] = [])
    const ranks: Record<string, number> = { g: 100 }
    t.tiles.forEach(({ files, land }, i) => {
      if (!files.length) return
      land.forEach((code, sub) => {
        const type =
          (
            {
              5: 'b',
              6: 'f',
              7: 'b',
              8: 'b',
              9: 'w',
              10: 'a',
              11: 'r',
              12: 'r',
              14: 's',
              15: 'b',
            } as Record<number, string>
          )[code] ?? 'g'
        choices.push([i, sub, type, files[0]!])
        // Standalone flat tiles make complete brush stamps. The blank
        // diagnostic tile has the rough-land code but no usable texture.
        if (sub || /^blank/i.test(files[0]!)) return
        const score =
          (land.length === 1 ? 4 : 0) +
          (!t.tiles[i]!.ramp[0] ? 2 : 0) +
          (/^(water|sandy|pave)/i.test(files[0]!) ? 1 : 0)
        if (score > (ranks[type] ?? -1)) {
          colors[type] = i
          ranks[type] = score
        }
      })
    })
    colors.j = colors.r ?? 0
  }
  return { palette, tiles }
}
// Only the distinct referenced tiles and decoration frames are needed to
// render an editable scene. Include automatic brush defaults up front.
export const groundRequest: MapTools['groundRequest'] = (doc, palette, ref) => {
  const { theater, surface, decorations } = doc.map!.landscape
  const tiles = new Map<string, [number, number]>()
  for (const id of Object.values(palette[theater] ?? {})) tiles.set(id + ':0', [id, 0])
  for (let i = 0; i < surface.length; i += 5) {
    const id = surface[i + 3]!,
      sub = surface[i + 4]!
    tiles.set(id + ':' + sub, [id, sub])
  }
  const items = new Map<string, [string, number]>()
  for (const name of ['tree01', 'tibtre01']) items.set(name + ':0', [name, 0])
  for (const { name, frame } of decorations) items.set(name + ':' + frame, [name, frame])
  const buildings: Fields = {}
  if (ref) {
    const f = doc.map!.field
    for (const { type } of [...f.structures, ...doc.map!.landscape.border]) {
      if (Object.hasOwn(buildings, type)) continue
      const variant = f.variants.find(([id]) => type === id)?.[1].image?.toLowerCase()
      const art = ref.presentation[type] ?? ref.presentation[variant ?? '']
      if (!record(art)) {
        if (/^[a-z][a-z0-9_.-]{0,95}$/.test(type))
          buildings[type] = { image: type, art: type, theater: true }
        continue
      }
      buildings[type] = { image: art.image ?? type, art: art.art ?? type, theater: !!art.theater }
      if (typeof art.resource === 'string') {
        const data = ref.presentation['resource:' + art.resource]
        if (record(data)) {
          buildings['resource:' + art.resource] = data
          ;(buildings[type] as Fields).resource = art.resource
        }
      }
    }
  }
  return {
    buildings,
    theater,
    tiles: [...tiles.values()],
    decorations: [...items.values()],
    include: Object.keys(doc.pack.requires ?? {}),
  }
}
export function publish(doc: Project) {
  validate(doc)
  const { pack } = doc,
    m = doc.map!,
    { field: f, landscape: l } = m
  const logic = { ...f, extension: pack }
  const scene = { landscape: l, preview: preview(m) }
  const source = JSON.stringify(logic)
  const hash = digestBytes(
    new TextEncoder().encode(JSON.stringify([source, scene, m.name, m.title, m.modes, m.modeTags ?? []])),
  )
  const entry: MapEntry = {
    hash,
    origin: 'multi',
    path: hash + '.json.gz',
    sourcePack: 'user',
    mapMod: 'user',
    name: m.name,
    title: m.title,
    width: l.width,
    height: l.height,
    theater: l.theater,
    players: f.starts.length,
    ...(f.lobby ? { lobby: f.lobby } : {}),
    ore: f.fields.length,
    structures: f.structures.length,
    modes: m.modes,
    modeTags: m.modeTags ?? [],
    warnings: f.warnings,
    status: 'custom',
    triggerCount: Object.keys(f.triggers).length,
    ...(pack.definitions?.controllers ? { controllers: pack.definitions.controllers } : {}),
  }
  return { entry, logic, scene }
}

const elevation = '0123456789abcdefghijklmnopqrstuv'
const timeOfDay = (time: string) => readLighting(new Map([['map', { timeofday: time }]]))
export function create(width = 64, height = 64, theater = 'temperate'): Project {
  const doc: Project = {
    name: 'untitled',
    pack: emptyPack('editor:map'),
    maps: [],
    map: {
      name: 'untitled',
      title: '新战场',
      modes: ['standard'],
      field: {
        tiles: [],
        levels: [],
        starts: [],
        fields: [],
        mines: [],
        obstacles: [],
        structures: [],
        variants: [],
        civilians: [],
        triggers: {},
        grants: {},
        warnings: [],
        grow: true,
      },
      landscape: {
        lighting: timeOfDay('day'),
        theater,
        width: 0,
        height: 0,
        bounds: [],
        surface: [],
        decorations: [],
        border: [],
        ambience: [],
      },
    },
  }
  resize(doc, width, height)
  const point = (fraction: number) =>
    locate(width, {
      x: Math.floor((width - 1) * fraction) * 2,
      y: Math.floor((height - 1) * fraction) * 2,
    })
  doc.map!.field.starts = [point(0.2), point(0.8)]
  return doc
}
// A symmetric two-player starter field. It uses only terrain keys and
// deposits; no unit, faction or specific MOD is required.
export function generate(doc: Project, palette: Palette) {
  const m = doc.map!,
    { landscape: l, field: f } = m
  check(!f.fields.length && !f.structures.length && !f.civilians.length, '仅可在新建地图时使用模板')
  check(l.width >= 32 && l.height >= 32, '双人模板的宽高至少为 32')
  const art = palette[l.theater] ?? {},
    a = l.surface
  for (let i = 0; i < a.length; i += 5) {
    const p = { x: a[i]!, y: a[i + 1]! },
      q = project(l.width, p)
    const x = (q.x - l.width + 1) / (l.width - 1),
      y = (q.y - l.height + 1) / (l.height - 1)
    const bank = Math.abs(x - 0.11 * Math.sin(5 * y) - 0.04 * Math.sin(11 * y)) - 0.15
    const pass = Math.abs(y) < 0.115 || Math.abs(y) > 0.83
    const road = Math.abs(y - 0.07 * Math.sin(6 * x)) < 0.03
    const river = !pass && bank < 0
    let code = river ? 'w' : !pass && bank < 0.036 ? 'a' : road ? 'r' : 'g'
    if (!river && (Math.abs(y) > 0.91 || Math.abs(x) > 0.93)) code = 's'
    if (code !== 'g' && art[code] !== undefined) {
      replace(f.tiles, p, code)
      a[i + 3] = art[code]!
    }
    if (code !== 'g') continue
    const u = x * (x < 0 ? -1 : 1),
      v = y * (x < 0 ? -1 : 1)
    const ore = (u - 0.72) ** 2 + (v - 0.29) ** 2,
      second = (u - 0.45) ** 2 + (v + 0.69) ** 2,
      gem = (u - 0.34) ** 2 + (v - 0.49) ** 2
    if (ore < 0.016 || second < 0.013 || gem < 0.0045)
      f.fields.push({ ...p, amount: 10, kind: gem < 0.0045 ? 'gem' : 'ore' })
    else if ((u - 0.72) ** 2 + (v + 0.32) ** 2 < 0.031 && (p.x * 17 + p.y * 23) % 7 < 3) {
      f.obstacles.push({ ...p, type: 'terrain:tree' })
      l.decorations.push({ ...p, name: 'tree01', frame: 0 })
    }
  }
}
export function clippedStarts(doc: Project, width: number, height: number) {
  dimensions(width, height)
  return doc.map!.field.starts.flatMap((p, i) => {
    const q = project(width, p)
    return q.x < 0 || q.x >= 2 * width - 1 || q.y < 0 || q.y >= 2 * height ? [i + 1] : []
  })
}
export function resize(doc: Project, width: number, height: number, crop = false) {
  dimensions(width, height)
  const m = doc.map!,
    { landscape: l, field: f } = m
  if (width === l.width && height === l.height) return
  const index = offsets(m),
    surface: number[] = [],
    n = width + height + 1
  const tiles = Array.from({ length: n }, () => 'x'.repeat(n)),
    levels = Array.from({ length: n }, () => '0'.repeat(n))
  const keep = new Set<number>(),
    underDeck: Record<number, string> = {}
  for (const p of cells(width, height)) {
    const i = index.get(key(p)),
      { x, y } = p
    keep.add(key(p))
    if (i === undefined) {
      surface.push(x, y, 0, 0, 0)
      replace(tiles, p, 'g')
      continue
    }
    surface.push(...l.surface.slice(i, i + 5))
    replace(tiles, p, f.tiles[y]![x]!)
    replace(levels, p, f.levels[y]![x]!)
    const under = f.underDeck?.[x + f.tiles.length * y]
    if (under) underDeck[x + n * y] = under
  }
  const inside = (p: Point) => keep.has(key(p))
  check(crop || f.starts.every(inside), '请确认移除被裁掉的出生点')
  retainStarts(m, f.starts.map(inside))
  remapEvents(m, n, (p) => p)
  const previous = [...f.structures, ...f.civilians]
  Object.assign(f, {
    tiles,
    levels,
    underDeck,
    fields: f.fields.filter(inside),
    mines: f.mines.filter(inside),
    obstacles: f.obstacles.filter(inside),
    structures: f.structures.filter(inside),
    civilians: f.civilians.filter(inside),
  })
  Object.assign(l, {
    width,
    height,
    bounds: [0, 0, width, height],
    surface,
    decorations: l.decorations.filter(inside),
    border: l.border.filter(inside),
    ambience: l.ambience.filter(inside),
  })
  pruneInstances(m, previous)
  if (f.zones)
    for (const [id, v] of Object.entries(f.zones))
      if (record(v) && !inside({ x: Number(v.x), y: Number(v.y) })) delete f.zones[id]
}
export function climate(doc: Project, palette: Palette, theater: string, time: string) {
  const { landscape: l, field: f } = doc.map!
  const values = palette[theater]
  check(values, 'UNKNOWN_THEATER')
  if (l.theater !== theater) {
    const a = l.surface
    for (let i = 0; i < a.length; i += 5) {
      a[i + 3] = values[f.tiles[a[i + 1]!]![a[i]!]!] ?? 0
      a[i + 4] = 0
    }
    l.theater = theater
  }
  if (time) l.lighting = timeOfDay(time)
}
export const paint: MapTools['paint'] = (doc, ref, palette, points, brush) => {
  const m = doc.map!,
    { field: f, landscape: l } = m,
    index = offsets(m),
    { kind, value } = brush
  const radius = ['unit', 'start', 'remove-start', 'zone', 'decor', 'mine', 'tree', 'bridge'].includes(
    kind,
  )
    ? 0
    : integer(brush.size, 'size', 1, 16) - 1
  const picked = new Map<number, Point>()
  const unit = kind === 'unit' ? ref.tables.units?.[value] : undefined
  for (const point of points) {
    for (let y = point.y - radius; y <= point.y + radius; y++)
      for (let x = point.x - radius; x <= point.x + radius; x++) {
        const k = key({ x, y })
        if (x < 0 || y < 0 || x >= f.tiles.length || y >= f.tiles.length || !index.has(k)) continue
        if (kind !== 'terrain' && f.tiles[y]![x] === 'x') continue
        // A mixed-area unit placement skips incompatible ground without
        // erasing existing objects there. Single clicks keep the usual error.
        if (points.length > 1 && record(unit)) {
          const terrain = ref.tables.terrain?.[f.tiles[y]![x]!]
          if (!record(terrain) || !terrain[String(unit.movement)]) continue
        }
        picked.set(k, { x, y })
      }
  }
  if (kind === 'remove-start') {
    // Removal must proceed from the last slot down, independent of drag direction.
    for (const p of [...f.starts].reverse()) if (picked.delete(key(p))) picked.set(key(p), p)
  }
  const previous = [...f.structures, ...f.civilians]
  const outside = (p: Point) => !picked.has(key(p))
  if (['erase', 'ore', 'gem'].includes(kind)) f.fields = f.fields.filter(outside)
  if (['erase', 'tree', 'mine', 'decor', 'bridge'].includes(kind)) {
    for (const d of l.decorations) if (!outside(d)) removeDeck(m, d, d.name)
    for (const p of picked.values()) {
      const k = p.x + p.y * f.tiles.length,
        base = f.underDeck?.[k]
      if (base && kind !== 'bridge') {
        replace(f.tiles, p, base[0]!)
        replace(f.levels, p, base[1]!)
        delete f.underDeck![k]
      }
    }
    l.decorations = l.decorations.filter(outside)
    f.mines = f.mines.filter(outside)
    f.obstacles = f.obstacles.filter(outside)
  }
  if (['erase', 'unit'].includes(kind)) {
    f.civilians = f.civilians.filter(outside)
    f.structures = f.structures.filter(outside)
    l.border = l.border.filter(outside)
    pruneInstances(m, previous)
  }
  if (kind === 'erase') {
    for (const [id, p] of Object.entries(f.zones ?? {}))
      if (record(p) && !outside({ x: Number(p.x), y: Number(p.y) })) delete f.zones![id]
    l.ambience = l.ambience.filter(outside)
  }
  for (const [k, p] of picked) {
    const i = index.get(k)!
    switch (kind) {
      case 'terrain': {
        check(value.length === 1 && (ref.tables.terrain?.[value] || value === 'x'), 'UNKNOWN_TERRAIN')
        replace(f.tiles, p, value)
        l.surface[i + 3] = brush.tile ?? palette[l.theater]?.[value] ?? 0
        l.surface[i + 4] = brush.sub ?? 0
        if (f.underDeck) delete f.underDeck[p.y * f.tiles.length + p.x]
        break
      }
      case 'level':
        replace(f.levels, p, elevation[integer(brush.level, 'level', 0, 31)]!)
        l.surface[i + 2] = brush.level
        break
      case 'ore':
      case 'gem':
        // Published map packages keep the one-based Westwood overlay frame.
        f.fields.push({ ...p, kind, amount: integer(brush.amount, 'amount', 1, 11) + 1 })
        break
      case 'bridge':
      case 'mine':
      case 'tree':
      case 'decor':
        if (kind === 'bridge') addDeck(m, p, brush.decoration ?? value)
        if (kind === 'mine') f.mines.push(p)
        if (kind === 'tree') f.obstacles.push({ ...p, type: 'terrain:tree' })
        l.decorations.push({
          ...p,
          name: identifier(
            brush.decoration ?? (kind === 'tree' ? 'tree01' : kind === 'mine' ? 'tibtre01' : value),
          ),
          frame: 0,
        })
        break
      case 'start': {
        const slot = integer(brush.slot, 'slot', 1, 16) - 1
        check(slot <= f.starts.length, '请按连续编号添加出生点')
        check(!f.starts.some((s, j) => key(s) === k && j !== slot), '出生点重叠')
        f.starts[slot] = p
        break
      }
      case 'remove-start': {
        const slot = f.starts.findIndex((s) => key(s) === k)
        if (slot < 0) break
        check(slot === f.starts.length - 1, '请从最大编号开始移除出生点')
        check(![...f.structures, ...f.civilians].some((o) => o.slot === slot), '该位置仍有单位')
        retainStarts(
          m,
          f.starts.map((_, i) => i !== slot),
        )
        break
      }
      case 'zone':
        ;(f.zones ??= {})[identifier(value)] = { ...p }
        break
      case 'unit': {
        const d = ref.tables.products?.[value],
          u = ref.tables.units?.[value]
        check(record(d) && record(u), 'UNKNOWN_UNIT ' + value)
        const terrain = ref.tables.terrain?.[f.tiles[p.y]![p.x]!]
        check(record(terrain) && terrain[String(u.movement)], '单位无法放置在此地形')
        const slot = integer(brush.slot, 'slot', 0, f.starts.length)
        const objects = ['structure', 'civilian', 'defense'].includes(String(d.group))
          ? f.structures
          : f.civilians
        objects.push({
          ...p,
          type: value,
          hp: integer(brush.hp, 'hp', 1, 256),
          ...(slot ? { slot: slot - 1 } : {}),
        })
        break
      }
      case 'erase':
        break
      default:
        throw Error('UNKNOWN_TOOL')
    }
  }
}
const colors: Record<string, number> = {
  g: 0x788a53,
  w: 0x245a86,
  s: 0x9d894e,
  r: 0xaba690,
  f: 0x756459,
  b: 0x453f35,
  x: 0x121b21,
  a: 0xc3b37e,
  j: 0xb68642,
}
export function preview(m: MapData): Preview {
  const { field: f, landscape: l } = m,
    [left, top, w, h] = l.bounds as [number, number, number, number]
  const width = w * 2,
    height = h * 2
  const pixels = new Uint8Array(width * height * 3)
  function plot(p: Point, c: number) {
    const pos = project(l.width, p)
    for (let i = 0; i < 2; i++) {
      const x = pos.x - left * 2 + i,
        y = pos.y - top * 2
      if (x < 0 || x >= width || y < 0 || y >= height) continue
      pixels.set([c >> 16, c >> 8, c], (x + y * width) * 3)
    }
  }
  for (const p of cells(l.width, l.height)) {
    const code = f.tiles[p.y]![p.x]!
    plot(p, code === 'g' && l.theater === 'snow' ? 0xc3d6df : (colors[code] ?? 0x56724b))
  }
  for (const p of f.fields) plot(p, p.kind === 'ore' ? 0xffcf42 : 0xfe7dd6)
  for (const p of f.structures) plot(p, 0xd56333)
  let raw = ''
  for (let i = 0; i < pixels.length; i += 8192)
    raw += String.fromCharCode(...pixels.subarray(i, i + 8192))
  const markers = f.starts.map((p) => {
    const pos = project(l.width, p)
    return { x: (pos.x + 1 - left * 2) / width, y: (pos.y + 1 - top * 2) / height }
  })
  return { width, height, aspect: w / h, rgb: btoa(raw), markers, lighting: l.lighting }
}
// Keep native IDs, trigger tags and other imported attributes when editing
// the objects of a cell. Coordinates are supplied by the selected cell.
export function objects(m: MapData, p: Point) {
  const rows: Fields = {}
  for (const [name, items] of Object.entries({
    structures: m.field.structures,
    civilians: m.field.civilians,
    obstacles: m.field.obstacles,
    fields: m.field.fields,
    mines: m.field.mines,
    decorations: m.landscape.decorations,
    ambience: m.landscape.ambience,
  })) {
    rows[name] = items.filter((o) => key(o) === key(p)).map(({ x: _, y: __, ...v }) => v as Json)
  }
  return rows
}
export function editObjects(doc: Project, p: Point, data: Fields) {
  const m = doc.map!
  check(
    p.x >= 0 &&
      p.y >= 0 &&
      p.x < m.field.tiles.length &&
      p.y < m.field.tiles.length &&
      offsets(m).has(key(p)),
    'INVALID_CELL',
  )
  const previous = [...m.field.structures, ...m.field.civilians]
  const updated: Record<string, Point[]> = {}
  for (const name of Object.keys(objects(m, p))) {
    const values = data[name]
    check(Array.isArray(values) && values.length <= 128, 'INVALID_CELL_OBJECTS ' + name)
    updated[name] = values.map((v) => {
      check(record(v), 'INVALID_OBJECT')
      if (name === 'structures' || name === 'civilians') {
        identifier(v.type)
        integer(v.hp, 'hp', 1, 256)
        if (v.slot !== undefined) integer(v.slot, 'slot', 0, m.field.starts.length - 1)
      }
      return { ...v, x: p.x, y: p.y }
    })
  }
  for (const name of ['structures', 'civilians', 'fields', 'mines', 'obstacles'] as const)
    Object.assign(m.field, {
      [name]: [...m.field[name].filter((o) => key(o) !== key(p)), ...updated[name]!],
    })
  for (const name of ['decorations', 'ambience'] as const)
    Object.assign(m.landscape, {
      [name]: [...m.landscape[name].filter((o) => key(o) !== key(p)), ...updated[name]!],
    })
  pruneInstances(m, previous)
}
export function validate(doc: Project) {
  check(doc.map && doc.pack.id === 'editor:map' && !doc.pack.viewOnly, 'INVALID_MAP_PROJECT')
  validateContent(doc.pack)
  const m = doc.map,
    { field: f, landscape: l } = m
  dimensions(l.width, l.height)
  check(
    m.name.trim() && m.name.length <= 160 && m.title.trim() && m.title.length <= 160,
    'INVALID_MAP_NAME',
  )
  check(Array.isArray(m.modes) && m.modes.length > 0, 'MISSING_MODE')
  for (const mode of m.modes) identifier(mode)
  const n = l.width + l.height + 1
  check(
    f.tiles.length === n &&
      f.levels.length === n &&
      [...f.tiles, ...f.levels].every((row) => typeof row === 'string' && row.length === n),
    'BAD_GRID',
  )
  if (f.lobby) validateLobby(f.lobby, f.starts.length)
  check(
    f.starts.length >= 1 && f.starts.length <= 16 && new Set(f.starts.map(key)).size === f.starts.length,
    'INVALID_STARTS',
  )
  const surface = offsets(m)
  check(
    l.surface.length === (l.width * 2 - 1) * l.height * 5 && surface.size * 5 === l.surface.length,
    'BAD_SURFACE',
  )
  check(
    l.bounds.length === 4 &&
      l.bounds.every(Number.isSafeInteger) &&
      l.bounds[2]! > 0 &&
      l.bounds[3]! > 0 &&
      l.bounds[2]! <= 512 &&
      l.bounds[3]! <= 512,
    'BAD_BOUNDS',
  )
  for (const p of [
    ...f.starts,
    ...f.fields,
    ...f.mines,
    ...f.structures,
    ...f.civilians,
    ...f.obstacles,
    ...l.decorations,
    ...l.ambience,
  ]) {
    integer(p.x, 'x', 0, n - 1)
    integer(p.y, 'y', 0, n - 1)
  }
  // Imported waypoints can lie in the cropped margin. Keep their original
  // coordinates. The host test-starts every seat before accepting a save.
  if (!doc.source)
    for (const p of f.starts) check(surface.has(key(p)) && f.tiles[p.y]![p.x] !== 'x', '出生点位于地图外')
  for (const o of [...f.structures, ...f.civilians])
    if (o.slot !== undefined) integer(o.slot, 'slot', 0, f.starts.length - 1)
  for (const [id, t] of Object.entries(f.triggers)) {
    identifier(id)
    check(record(t), 'INVALID_TRIGGER')
  }
}
