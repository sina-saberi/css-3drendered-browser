import * as T from 'three'
import { GLTFLoader, type GLTF } from 'three/examples/jsm/loaders/GLTFLoader.js'
import { mapCrcMatches } from '@gdrjs/core'
import type { World } from './assets'
import type { Match } from './replay'
import { mapName } from './replay'

export interface PreparedWorld extends World {
  mapScene?: T.Group
  gear?: T.Group
  teams: Map<number, GLTF>
}

export async function prepare(world: World, info: Match['info']): Promise<PreparedWorld> {
  const result: PreparedWorld = { ...world, teams: new Map(), notes: [] }
  const manager = new T.LoadingManager()
  manager.setURLModifier(url => {
    if (!/^(blob:|data:)/i.test(url)) throw new Error('Use a self-contained GLB with embedded images.')
    return url
  })
  const loader = new GLTFLoader(manager)
  if (world.mapGlb) {
    const { scene } = await loader.parseAsync(world.mapGlb, '')
    const root = scene.children.find(node => node.userData.sourceMap)
    if (!root || root.userData.sourceMap !== mapName(info.map)) {
      throw new Error('Expected the matching map GLB produced by npm run map.')
    }
    const { crcs, notes } = root.userData
    if (info.mapCrc !== undefined && Array.isArray(crcs) && !crcs.some(c => mapCrcMatches(info, c))) {
      result.notes.push('Map CRC differs from the demo. Check the original map revision.')
    }
    if (Array.isArray(notes)) result.notes.push(...notes.filter(n => typeof n === 'string'))
    scene.rotation.x = Math.PI / 2
    result.mapScene = scene
  }
  for (const [team, bytes] of world.teamGlbs ?? []) {
    const gltf = await loader.parseAsync(bytes, '')
    if (!gltf.scene.getObjectByProperty('isMesh', true)) throw new Error('Team GLB contains no visible geometry.')
    const wrapper = new T.Group()
    // Blender exports glTF Y-up. MDL and demo coordinates share the same Source units.
    gltf.scene.rotation.x = Math.PI / 2
    gltf.scene.traverse(node => {
      if (node instanceof T.SkinnedMesh) node.frustumCulled = false
    })
    if (!gltf.animations.some(c => c.name === 'death')) {
      result.notes.push('Legacy team GLB. Run tools/players.py to enable shared clips.')
    }
    wrapper.add(gltf.scene)
    result.teams.set(team, { ...gltf, scene: wrapper })
  }
  if (world.gearGlb) {
    try {
      const { scene } = await loader.parseAsync(world.gearGlb, '')
      // Blender already exported the children in glTF joint space.
      if (scene.children.some(child => child.userData.asset)) result.gear = scene
      else disposeTree(scene)
    } catch (error) {
      result.notes.push('Optional model pack could not be decoded. ' + String(error))
    }
  }
  if (!result.gear && result.teams.size) {
    result.notes.push('Add gear.glb for held game models.')
  }
  return result
}

export function disposeTree(root: T.Object3D) {
  const materials = new Set<T.Material>()
  const textures = new Set<T.Texture>()
  const geometry = new Set<T.BufferGeometry>()
  root.traverse(node => {
    if (node instanceof T.SkinnedMesh) node.skeleton.dispose()
    if (!(node instanceof T.Mesh)) return
    geometry.add(node.geometry)
    for (const mat of [node.material].flat()) materials.add(mat)
  })
  for (const mat of materials) {
    for (const value of Object.values(mat)) if (value instanceof T.Texture) textures.add(value)
    mat.dispose()
  }
  for (const geo of geometry) geo.dispose()
  for (const texture of textures) {
    if (texture.image instanceof ImageBitmap) texture.image.close()
    texture.dispose()
  }
}
