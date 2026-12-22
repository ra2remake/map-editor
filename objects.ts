import { check, identifier, integer, record } from '@ra2remake/engine/packages/contracts/data.js'
import type {
  MapData,
  MapTools,
  Fields,
  Point,
  PlacedItem,
  SimpleProperty,
  ObjectChoice,
} from '@ra2remake/view/apps/editor.js'
import { key, offsets, replace } from './grid.js'
import { retainStarts, pruneInstances } from './transform.js'

const tree = (name: string) => /^(tree|post|lamp)/.test(name)
const mine = (name: string) => /^tibtre/.test(name)
const bridge = (name: string) => /^(bridge|lobrd|railbrdg)/.test(name)
export const objectChoices: MapTools['objectChoices'] = (m, ref, scenery = []) => {
  const entries: ObjectChoice[] = []
  for (const id of Object.keys(ref.tables.units ?? {})) {
    const product = ref.tables.products?.[id]
    if (record(product)) entries.push({ id, group: String(product.group), kind: 'unit' })
  }
  for (const kind of ['ore', 'gem', 'start', 'zone'])
    entries.push({ id: kind, kind, group: kind === 'ore' || kind === 'gem' ? 'resources' : 'markers' })
  const names = new Set(['tree01', 'tibtre01', ...scenery, ...m.landscape.decorations.map((o) => o.name)])
  for (const id of names) {
    if (/^(tib(?:[23]_)?|gem)\d+$/.test(id)) {
      entries.push({ id, kind: id.startsWith('gem') ? 'gem' : 'ore', group: 'resources' })
      continue
    }
    const kind = tree(id) ? 'tree' : mine(id) ? 'mine' : bridge(id) ? 'bridge' : 'decor'
    entries.push({ id, kind, decoration: id, group: kind === 'mine' ? 'resources' : kind })
  }
  return entries
}

function layers(m: MapData) {
  const f = m.field,
    l = m.landscape
  return {
    structures: f.structures,
    civilians: f.civilians,
    fields: f.fields,
    mines: f.mines,
    obstacles: f.obstacles,
    decorations: l.decorations,
    ambience: l.ambience,
    starts: f.starts,
  }
}
export const placedAt: MapTools['placedAt'] = (m, ref, p) => {
  const result: PlacedItem[] = []
  for (const [layer, rows] of Object.entries(layers(m))) {
    rows.forEach((o, index) => {
      const { x, y } = o
      if (x !== p.x || y !== p.y) {
        if (layer !== 'structures' || !('type' in o)) return
        const product = ref.tables.products?.[String(o.type)]
        if (
          !record(product) ||
          p.x < x ||
          p.y < y ||
          p.x >= x + Number(product.width ?? 1) ||
          p.y >= y + Number(product.height ?? 1)
        )
          return
      }
      const id =
        'type' in o
          ? o.type
          : 'name' in o
            ? o.name
            : 'kind' in o
              ? o.kind
              : 'clip' in o
                ? o.clip
                : layer === 'starts'
                  ? String(index + 1)
                  : 'mine'
      result.push({ layer: layer as PlacedItem['layer'], index, id: String(id), point: { x, y } })
    })
  }
  for (const [id, o] of Object.entries(m.field.zones ?? {}))
    if (record(o) && o.x === p.x && o.y === p.y)
      result.push({ layer: 'zones', index: id, id, point: { ...p } })
  return result
}
function target(m: MapData, item: PlacedItem) {
  const o =
    item.layer === 'zones' ? m.field.zones?.[item.index] : layers(m)[item.layer][Number(item.index)]
  check(record(o) && o.x === item.point.x && o.y === item.point.y, 'INVALID_OBJECT')
  return o as Fields
}
function buildingOrUnit(item: PlacedItem) {
  return item.layer === 'structures' || item.layer === 'civilians'
}

// Resolve the effective value after map-wide rules, then the selected
// instance. Only opt-in scalar attributes are offered by the simple form.
export const properties: MapTools['properties'] = (m, ref, item) => {
  const obj = target(m, item),
    actor = buildingOrUnit(item),
    f = m.field
  const values: Record<string, Fields> = {}
  if (actor) {
    values.object = obj
    for (const table of ['units', 'products']) {
      const base = ref.tables[table]?.[item.id]
      if (!record(base)) continue
      const row = (values[table] = { ...base })
      if (table === 'products') Object.assign(row, f.overrides?.[item.id])
      const edits = (f.edits ?? []).filter((e) => e.table === table && !e.when)
      for (const e of edits) if (e.id === item.id && e.instance === undefined) Object.assign(row, e.value)
      if (obj.sourceId !== undefined)
        for (const e of edits) if (e.instance === obj.sourceId) Object.assign(row, e.value)
    }
  } else if (item.layer === 'fields') values.fields = { ...obj, amount: Number(obj.amount) - 1 }
  else values[item.layer] = obj
  const result: SimpleProperty[] = []
  for (const [id, attribute] of Object.entries(ref.tables.attributes ?? {})) {
    if (!record(attribute) || !record(attribute.simple)) continue
    const [table, field] = id.split('.'),
      { control, groups, min, max, choices } = attribute.simple
    if (
      !table ||
      !field ||
      id !== table + '.' + field ||
      !Object.hasOwn(values, table) ||
      Object.hasOwn(Object.prototype, field) ||
      field === 'prototype'
    )
      continue
    if (Array.isArray(groups) && !groups.includes(String(values.products?.group))) continue
    const value = values[table]![field] ?? attribute.simple.default
    if (control !== 'number' && control !== 'boolean' && control !== 'select' && control !== 'text')
      continue
    if (typeof value !== 'string' && typeof value !== 'number' && typeof value !== 'boolean') continue
    if (typeof value !== (control === 'text' || control === 'select' ? 'string' : control)) continue
    result.push({
      key: id,
      label: attribute.label ?? field,
      value,
      control,
      ...(typeof min === 'number' ? { min } : {}),
      ...(typeof max === 'number' ? { max } : {}),
      ...(Array.isArray(choices) ? { choices: choices.map(String) } : {}),
    })
  }
  return result
}

function instance(m: MapData, o: Fields) {
  if (typeof o.sourceId === 'string') return o.sourceId
  const f = m.field,
    used = new Set([...f.structures, ...f.civilians].map((v) => v.sourceId))
  for (const e of f.edits ?? []) used.add(e.instance)
  let i = 1
  while (used.has('editor-' + i)) i++
  return (o.sourceId = 'editor-' + i)
}

function related(m: MapData, item: PlacedItem) {
  const same = (o: Point) => key(o) === key(item.point)
  if (item.layer === 'mines' || item.layer === 'obstacles')
    return m.landscape.decorations.filter(
      (o) =>
        same(o) &&
        (item.layer === 'mines'
          ? mine(o.name)
          : item.id === 'terrain:tree'
            ? tree(o.name)
            : item.id === o.name),
    )
  if (item.layer === 'decorations') {
    if (mine(item.id)) return m.field.mines.filter(same)
    return m.field.obstacles.filter(
      (o) => same(o) && (tree(item.id) ? o.type === 'terrain:tree' : item.id === o.type),
    )
  }
  return []
}
function deckCells(p: Point, name: string) {
  if (!/^bridgeb?[12]$/.test(name)) return [p]
  const dx = name.endsWith('2') ? 1 : 0,
    dy = 1 - dx
  return [-1, 0, 1].map((i) => ({ x: p.x + i * dx, y: p.y + i * dy }))
}

export function removeDeck(m: MapData, point: Point, name: string) {
  if (!bridge(name)) return
  const f = m.field
  for (const p of deckCells(point, name)) {
    const k = p.x + p.y * f.tiles.length,
      base = f.underDeck?.[k]
    if (!base) continue
    replace(f.tiles, p, base[0]!)
    replace(f.levels, p, base[1]!)
    delete f.underDeck![k]
  }
}
export const deleteItem: MapTools['deleteItem'] = (doc, item) => {
  const m = doc.map!,
    f = m.field
  target(m, item)
  if (item.layer === 'starts') {
    retainStarts(
      m,
      f.starts.map((_, i) => i !== item.index),
    )
    return
  }
  if (item.layer === 'zones') {
    delete f.zones![item.index]
    return
  }
  const others = new Set<Point>(related(m, item))
  if (item.layer === 'decorations') removeDeck(m, item.point, item.id)
  const removed =
    item.layer === 'structures' || item.layer === 'civilians'
      ? f[item.layer][Number(item.index)]
      : undefined
  layers(m)[item.layer].splice(Number(item.index), 1)
  if (others.size) {
    m.landscape.decorations = m.landscape.decorations.filter((v) => !others.has(v))
    f.mines = f.mines.filter((v) => !others.has(v))
    f.obstacles = f.obstacles.filter((v) => !others.has(v))
  }
  if (buildingOrUnit(item)) {
    if (removed) pruneInstances(m, [removed])
    m.landscape.border = m.landscape.border.filter(
      (b) => !(key(b) === key(item.point) && b.type === item.id),
    )
  }
}

export const updateItem: MapTools['updateItem'] = (doc, ref, item, changes) => {
  const m = doc.map!,
    f = m.field,
    o = target(m, item)
  const rows = properties(m, ref, item)
  const p = {
    x: integer(changes.x ?? o.x, 'x', 0, f.tiles.length - 1),
    y: integer(changes.y ?? o.y, 'y', 0, f.tiles.length - 1),
  }
  const moved = key(p) !== key(item.point)
  if (moved) {
    check(offsets(m).has(key(p)) && f.tiles[p.y]![p.x] !== 'x', 'INVALID_CELL')
    if (item.layer === 'starts') check(!f.starts.some((v) => key(v) === key(p)), '出生点重叠')
    if (item.layer === 'fields' || item.layer === 'mines' || item.layer === 'obstacles')
      check(!f[item.layer].some((v) => key(v) === key(p)), '该格已有同类物件')
    if (buildingOrUnit(item)) {
      const u = ref.tables.units?.[item.id],
        terrain = ref.tables.terrain?.[f.tiles[p.y]![p.x]!]
      if (record(u)) check(record(terrain) && terrain[String(u.movement)], '单位无法放置在此地形')
    }
  }
  for (const [name, value] of Object.entries(changes)) {
    if (name === 'x' || name === 'y') continue
    if (name === 'slot' && buildingOrUnit(item)) {
      const slot = integer(value, 'slot', -1, f.starts.length - 1)
      if (slot >= 0) {
        o.slot = slot
        delete o.neutral
        delete o.ignoreGrant
      } else {
        delete o.slot
        o.neutral = 'neutral'
        if (o.tag && f.grants['tag-' + o.tag] !== undefined) o.ignoreGrant = true
      }
      continue
    }
    const prop = rows.find((v) => v.key === name)
    check(prop && typeof value === typeof prop.value, 'INVALID_OBJECT')
    if (prop.control === 'number') integer(value, name, prop.min ?? Number.MIN_SAFE_INTEGER, prop.max)
    if (prop.control === 'select') check(prop.choices?.includes(String(value)), 'INVALID_OBJECT')
    const [table, field] = name.split('.') as [string, string]
    if (table === 'units' && field === 'armor') identifier(value)
    if (table !== 'units' && table !== 'products') {
      o[field] = name === 'fields.amount' ? Number(value) + 1 : value
      continue
    }
    if (value === prop.value) continue
    const sourceId = instance(m, o),
      edits = (f.edits ??= [])
    let patch = edits.findLast((e) => e.instance === sourceId && e.table === table && !e.when)
    if (!patch) {
      patch = { table, instance: sourceId, value: {} }
      edits.push(patch)
    }
    patch.value[field] = value
  }
  if (moved) {
    for (const v of related(m, item)) Object.assign(v, p)
    if (item.layer === 'decorations' && bridge(item.id)) {
      removeDeck(m, item.point, item.id)
      addDeck(m, p, item.id)
    }
    Object.assign(o, p)
  }
  if (item.layer === 'structures')
    for (const b of m.landscape.border)
      if (b.type === item.id && key(b) === key(item.point)) Object.assign(b, o)
}

export function addDeck(m: MapData, point: Point, name: string) {
  const f = m.field,
    area = deckCells(point, name)
  const level = Math.min(31, parseInt(f.levels[point.y]![point.x]!, 32) + 4).toString(32)
  for (const p of area) {
    const k = p.x + p.y * f.tiles.length,
      tile = f.tiles[p.y]?.[p.x]
    if (!tile || tile === 'x' || tile === 'j') continue
    ;(f.underDeck ??= {})[k] = tile + f.levels[p.y]![p.x]!
    replace(f.tiles, p, 'j')
    if (area.length === 3) replace(f.levels, p, level)
  }
}
