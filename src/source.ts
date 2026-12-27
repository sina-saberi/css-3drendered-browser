import { bspMapCrcs, mapCrcMatches } from '@gdrjs/core'
import { createRegistry, openFolder, openZip, TextureLibrary,
  type Archive, type Model, type VFile } from '@gmvjs/core'
import { source1Engine } from '@gmvjs/source1'
import type { RequestAssets, Surface, World } from './assets'
import { mapName } from './replay.ts'
import { sourcePropPose } from './source-prop-pose.ts'

const registry = createRegistry([source1Engine])

const message = (e: unknown) => e instanceof Error ? e.message : String(e)

function find(archives: Archive[], path: string) {
  for (const archive of archives) {
    const entry = archive.lookup(path.toLowerCase())
    if (entry) return archive.fileOf(entry)
  }
}

async function mount(files: File[], notes: string[], status: Report) {
  const loose = files.filter(f => !/\.vpk$/i.test(f.name))
  const archives = [openFolder(loose)]
  // Numbered VPK chunks are read through their directory index.
  const vpks = files.filter(f => /\.vpk$/i.test(f.name))
  const plugin = source1Engine.archives!.find(a => a.id === 'vpk')!
  const indexes = vpks.filter(f => !/_\d{3}\.vpk$/i.test(f.name))
  indexes.sort((a, b) => Number(/^cstrike/i.test(b.name)) - Number(/^cstrike/i.test(a.name)))
  for (const file of indexes) {
    status('Indexing ' + file.name)
    try {
      const archive = await plugin.open(file, vpks)
      if (archive) archives.push(archive)
    } catch (e) {
      notes.push(file.name + ': ' + message(e))
    }
  }
  if (vpks.length && archives.length === 1) notes.push('No readable VPK index. Include the _dir.vpk files.')
  return archives
}

// GMV reads embedded material definitions internally. Mount the same ZIP for VTF resolution.
async function mountPak(buffer: ArrayBuffer, archives: Archive[], notes: string[]) {
  const header = new DataView(buffer)
  if (header.byteLength < 1036 || header.getUint32(0, true) !== 0x50534256) {
    throw new Error('Invalid Source BSP header. Use an unpacked .bsp file.')
  }
  const version = header.getInt32(4, true)
  if (version < 19 || version > 21) throw new Error('Unsupported CS:S map version ' + version + '. Expected VBSP 19–21.')
  for (const index of [3, 6, 7, 12, 13]) {
    const start = header.getUint32(8 + 16 * index, true)
    if (start && start + 4 <= buffer.byteLength && header.getUint32(start, true) === 0x414d5a4c) {
      throw new Error('Compressed BSP geometry. Supply a locally decompressed copy of the map.')
    }
  }
  const lump = 8 + 40 * 16 // Source LUMP_PAKFILE
  const offset = header.getUint32(lump, true)
  const size = header.getUint32(lump + 4, true)
  if (!size || offset + size > buffer.byteLength) return
  try {
    archives.unshift(await openZip(new File([new Uint8Array(buffer, offset, size)], 'pakfile.zip')))
  } catch {
    notes.push('Embedded BSP materials could not be mounted.')
  }
}

type Report = (status: string) => void

export async function loadSource({ files, info }: RequestAssets, status: Report, includePlayers = true): Promise<World> {
  const notes: string[] = []
  const archives = await mount(files, notes, status)
  const name = mapName(info.map)
  const bsp = files.find(f => !f.webkitRelativePath && f.name.toLowerCase() === name + '.bsp')
    ?? find(archives, 'maps/' + name + '.bsp') ?? find(archives, name + '.bsp')
  if (!bsp) throw new Error('Missing ' + name + '.bsp. Choose the installation root or add the matching map.')
  status('Reading ' + bsp.name)
  const buffer = await bsp.arrayBuffer()
  await mountPak(buffer, archives, notes)
  if (info.mapCrc !== undefined && !bspMapCrcs(new Uint8Array(buffer)).some(crc => mapCrcMatches(info, crc))) {
    notes.push('Map CRC differs from the recording. Positions may be misaligned. Add the original BSP.')
  }
  const library = new TextureLibrary(registry, archives)
  const textures = new Map<string, NonNullable<Surface['image']>>()
  let missing = 0
  let firstFailure = ''
  const posedProps = new Map<string, Uint8Array>()

  async function decode(main: VFile, id: 'source-bsp' | 'source-mdl') {
    const format = source1Engine.formats!.find(f => f.id === id)!
    const dir = id === 'source-mdl' ? 'models/player/' : ''
    const model = await format.load(main, {
      archives, files: [main],
      async sibling(file) {
        return find(archives, dir + file)?.arrayBuffer() ?? null
      },
      async readPath(path) {
        if (id === 'source-bsp' && path.toLowerCase().endsWith('.vvd')) {
          const cached = posedProps.get(path)
          if (cached) return cached
          const vertices = find(archives, path), header = find(archives, path.replace(/\.vvd$/i, '.mdl'))
          if (vertices && header) {
            const posed = sourcePropPose(new Uint8Array(await header.arrayBuffer()), new Uint8Array(await vertices.arrayBuffer()))
            posedProps.set(path, posed)
            return posed
          }
        }
        const file = find(archives, path)
        return file ? new Uint8Array(await file.arrayBuffer()) : null
      },
    })
    return model
  }

  async function surfaces(model: Model, id: string) {
    const format = source1Engine.formats!.find(f => f.id === id)!
    const result: Surface[] = []
    for (const mesh of model.meshes) {
      const sky = mesh.texture.startsWith('skybox/')
      if ((mesh.defaultHidden && !sky) || !mesh.indices.length) continue
      const { pos, nor, uv, uv2, indices, alphaTest } = mesh
      const surface: Surface = { pos, nor, uv, uv2, indices, alphaTest, sky, name: mesh.texture, vertexAlpha: mesh.vertexAlpha }
      result.push(surface)
      try {
        const resolved = await format.resolveTexture?.(mesh, model, library)
        // Props can lose their CD material path when merged. Some maps ship VTF only.
        const stem = mesh.texture.replaceAll('\\', '/').toLowerCase().replace(/^materials\//, '')
        const short = stem.replace(/^maps\/[^/]+\//, '').replace(/(_-?\d+){3}$/, '')
        const file = resolved ?? find(archives, 'materials/' + stem + '.vtf')
          ?? find(archives, 'materials/' + short + '.vtf')
          ?? (id === 'source-mdl' ? mesh.materialPaths?.map(path =>
            find(archives, path.replace(/\.vmt$/i, '.vtf'))).find(Boolean) : undefined)
        if (file) {
          const key = file.path ?? file.name
          surface.image = textures.get(key) ?? await library.decode(file)
          textures.set(key, surface.image)
        }
      } catch (error) {
        if (!firstFailure) firstFailure = 'Texture read failed for ' + mesh.texture + ': ' + message(error)
      }
      if (!surface.image?.rgba) {
        missing++
        if (sky) result.pop()
      }
      if (result.length % 50 === 0) status('Resolving materials · ' + result.length)
    }
    return result
  }

  status('Building geometry and props')
  const level = await decode({ name: bsp.name, arrayBuffer: async () => buffer }, 'source-bsp')
  const staticProps = level.instances?.placements.filter(p => p.group === 'prop_static').length ?? 0
  status('Loaded ' + staticProps + ' static props')
  const geometry = await surfaces(level, 'source-bsp')
  if (!geometry.length) throw new Error('No visible BSP geometry. Try an uncompressed copy of the map.')
  const models = new Map<number, Surface[]>()
  const skins = [[2, ['t_phoenix', 't_leet', 't_arctic']], [3, ['ct_urban', 'ct_sas', 'ct_gign']]] as const
  for (const [team, names] of includePlayers ? skins : []) {
    for (const skin of names) {
      const file = find(archives, 'models/player/' + skin + '.mdl')
      if (!file) continue
      status('Loading ' + skin)
      try {
        const parts = await surfaces(await decode(file, 'source-mdl'), 'source-mdl')
        if (parts.length) {
          models.set(team, parts)
          break
        }
      } catch (e) {
        notes.push(skin + ': ' + message(e))
      }
    }
  }
  if (!geometry.some(part => part.sky)) notes.push('Sky textures unavailable. Using daylight background.')
  if (firstFailure) notes.push(firstFailure)
  if (missing) notes.push(missing + ' mesh batches lack a diffuse texture. Include all game and hl2 VPK parts.')
  return { surfaces: geometry, models, notes, lightmap: level.lightmap }
}
