import { loadSource } from './source'
import { mapName } from './replay'
import type { AssetMessage, RequestAssets, World } from './assets'

const status = (status: string) => self.postMessage({ status } satisfies AssetMessage)
const message = (e: unknown) => e instanceof Error ? e.message : String(e)

// Vite serves the project's ignored assets directory locally. Only request the
// named GLBs needed by the recording, never an arbitrary path from a demo.
async function localGlb(stem: string) {
  if (!/^[\w-]+$/.test(stem)) return
  const base = new URL(import.meta.env.BASE_URL, self.location.origin)
  const response = await fetch(new URL('assets/' + stem + '.glb', base))
  // Development servers can return the SPA entry point for missing files.
  if (response.status === 404 || response.headers.get('content-type')?.includes('text/html')) return
  if (!response.ok) throw new Error('Could not read ' + stem + '.glb · HTTP ' + response.status)
  return response.arrayBuffer()
}

async function load({ files, info }: RequestAssets): Promise<World> {
  const name = mapName(info.map)
  const get = (stem: string) => files.find(f => f.name.toLowerCase() === stem + '.glb')
  const hasSource = files.some(f => /\.(bsp|vpk)$/i.test(f.name))
  const map = get(name)
  status('Loading ' + name + '.glb')
  const mapGlb = map ? await map.arrayBuffer() : hasSource ? undefined : await localGlb(name)
  if (!mapGlb && !hasSource) {
    throw new Error('Add ' + name + '.glb to the project assets folder or select the matching BSP and game content.')
  }

  const teams = new Map<number, ArrayBuffer>()
  for (const [team, skin] of [[2, 't'], [3, 'ct']] as const) {
    const file = get(skin)
    const bytes = file ? await file.arrayBuffer() : await localGlb(skin)
    if (bytes) teams.set(team, bytes)
  }
  const gearGlb = teams.size ? await (get('gear')?.arrayBuffer() ?? localGlb('gear')) : undefined
  if (mapGlb) {
    const notes = teams.size < 2 ? ['Include t.glb and ct.glb for both team models.'] : []
    return { surfaces: [], models: new Map(), notes, mapGlb, gearGlb, teamGlbs: teams }
  }
  const world = await loadSource({ files, info }, status, teams.size < 2)
  for (const id of teams.keys()) world.models.delete(id)
  if (world.models.size + teams.size < 2) world.notes.push('Missing team models use colored markers. Add t.glb and ct.glb.')
  world.gearGlb = gearGlb
  world.teamGlbs = teams
  return world
}

self.onmessage = async ({ data }: MessageEvent<RequestAssets>) => {
  try {
    const world = await load(data)
    const buffers = new Set<ArrayBuffer>(world.teamGlbs?.values())
    if (world.mapGlb) buffers.add(world.mapGlb)
    if (world.gearGlb) buffers.add(world.gearGlb)
    function collect(object: object) {
      for (const value of Object.values(object)) {
        if (ArrayBuffer.isView(value) && value.buffer instanceof ArrayBuffer) buffers.add(value.buffer)
      }
    }
    for (const parts of [world.surfaces, ...world.models.values()]) {
      for (const surface of parts) {
        collect(surface)
        if (surface.image) collect(surface.image)
      }
    }
    if (world.lightmap) {
      delete world.lightmap.bump
      collect(world.lightmap)
    }
    self.postMessage({ world } satisfies AssetMessage, { transfer: [...buffers] })
  } catch (error) {
    self.postMessage({ error: message(error) } satisfies AssetMessage)
  }
}
