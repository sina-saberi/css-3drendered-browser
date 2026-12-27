// Offline packaging only. Browser and Node share the same GMV decoder and coordinates.
import { openAsBlob } from 'node:fs'
import { mkdir, readdir, readFile } from 'node:fs/promises'
import { basename, join } from 'node:path'
import { Document, NodeIO } from '@gltf-transform/core'
import { PNG } from 'pngjs'
import { loadSource } from '../src/source.ts'
import { bspMapCrcs } from '@gdrjs/core'

const [root, map, output = 'assets'] = process.argv.slice(2)
if (!root || !/^[\w-]+$/.test(map)) throw new Error('npm run map -- "<game root>" de_dust2 [output]')
const files = []
async function mount(path, relative) {
  // Keep large VPK shards on disk. GMV requests byte ranges with Blob.slice().
  const blob = await openAsBlob(path)
  Object.defineProperties(blob, { name: { value: basename(path) }, webkitRelativePath: { value: relative } })
  files.push(blob)
}

for (const game of ['cstrike', 'hl2']) {
  const dir = join(root, game)
  for (const name of await readdir(dir)) {
    if (/\.vpk$/i.test(name) && !/sound|voice|english/i.test(name)) await mount(join(dir, name), game + '/' + name)
  }
  for (const tree of ['materials', 'models']) {
    const folder = join(dir, tree)
    const paths = await readdir(folder, { recursive: true }).catch(e => {
      if (e.code !== 'ENOENT') throw e
      return []
    })
    for (const name of paths) {
      if (/\.(vmt|vtf|mdl|vtx|vvd)$/i.test(name)) await mount(join(folder, name), tree + '/' + name)
    }
  }
}
const bsp = join(root, 'cstrike', 'maps', map + '.bsp')
await mount(bsp, 'maps/' + map + '.bsp')
const world = await loadSource({ files, info: { map } }, console.log, false)
const doc = new Document()
const buffer = doc.createBuffer()
const scene = doc.createScene(map)
const mesh = doc.createMesh(map)
const crcs = bspMapCrcs(await readFile(bsp))
// glTF uses Y up. A single wrapper keeps every vertex in native Source coordinates.
scene.addChild(doc.createNode(map).setMesh(mesh).setRotation([-Math.SQRT1_2, 0, 0, Math.SQRT1_2])
  .setExtras({ sourceMap: map, crcs, notes: world.notes }))
const attr = (type, array) => doc.createAccessor().setType(type).setArray(array).setBuffer(buffer)

function png(name, width, height, data) {
  const image = PNG.sync.write({ width, height, data }, { deflateLevel: 3 })
  return doc.createTexture(name).setImage(image).setMimeType('image/png')
}

let atlas
if (world.lightmap?.rgb) {
  const { width, height, data } = world.lightmap
  const pixels = Buffer.alloc(width * height * 4, 255)
  for (let i = 0, j = 0; i < data.length; i += 3, j += 4) pixels.set(data.subarray(i, i + 3), j)
  atlas = png('Source lightmap', width, height, pixels)
}
const textures = new Map()
let textured = 0
for (const part of world.surfaces) {
  const material = doc.createMaterial(part.name).setMetallicFactor(0).setRoughnessFactor(1)
    .setDoubleSided(true).setExtras({ sky: part.sky, sourceLight: !!(atlas && part.uv2 && !part.sky) })
  const primitive = doc.createPrimitive().setMaterial(material)
    .setAttribute('POSITION', attr('VEC3', part.pos))
    .setAttribute('NORMAL', attr('VEC3', part.nor))
    .setAttribute('TEXCOORD_0', attr('VEC2', part.uv))
    .setIndices(attr('SCALAR', part.indices))
  if (part.image?.rgba) {
    const image = part.image
    if (!textures.has(image)) textures.set(image, png(part.name, image.width, image.height, image.rgba))
    material.setBaseColorTexture(textures.get(image))
    textured++
  } else material.setBaseColorFactor([0.38, 0.39, 0.4, 1])
  if (part.alphaTest) material.setAlphaMode('MASK').setAlphaCutoff(0.42)
  if (part.vertexAlpha) {
    const colors = new Uint8Array(part.vertexAlpha.length * 4).fill(255)
    part.vertexAlpha.forEach((v, i) => { colors[4 * i + 3] = Math.round(v * 255) })
    primitive.setAttribute('COLOR_0', attr('VEC4', colors).setNormalized(true))
    material.setAlphaMode('BLEND')
  }
  if (atlas && part.uv2 && !part.sky) {
    primitive.setAttribute('TEXCOORD_1', attr('VEC2', part.uv2))
    // Carry the RGB atlas through a standard secondary UV slot, disabled in generic viewers.
    material.setOcclusionTexture(atlas).setOcclusionStrength(0)
    material.getOcclusionTextureInfo().setTexCoord(1)
  }
  mesh.addPrimitive(primitive)
}
if (!textured) throw new Error('No diffuse textures decoded. Supply the complete local game folder. ' + world.notes.join(' '))
await mkdir(output, { recursive: true })
const destination = join(output, map + '.glb')
await new NodeIO().write(destination, doc)
console.log('Built', destination, { textured, batches: world.surfaces.length, textures: textures.size,
  skyFaces: world.surfaces.filter(p => p.sky).length, lightmap: !!atlas, notes: world.notes })
