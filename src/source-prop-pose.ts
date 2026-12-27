import { DataUtils, Matrix3, Matrix4, Quaternion, Vector3 } from 'three'

// GMV's Source MDL reader exposes VVD bind vertices but does not skin Source
// animation bones. Bake only a self-contained, constant sequence-zero pose;
// leave blended, streamed and animated sequences to a future replay decoder.
export function sourcePropPose(mdl: Uint8Array, vvd: Uint8Array): Uint8Array {
  try {
    const m = new DataView(mdl.buffer, mdl.byteOffset, mdl.byteLength)
    const v = new DataView(vvd.buffer, vvd.byteOffset, vvd.byteLength)
    const i = (at: number) => m.getInt32(at, true)
    const f = (at: number) => m.getFloat32(at, true)
    if (i(0) !== 0x54534449 || i(4) < 44 || i(4) > 49 || v.getInt32(0, true) !== 0x56534449 ||
        i(8) !== v.getInt32(8, true)) return vvd
    const count = i(156), boneStart = i(160), sequence = i(192)
    if (count < 1 || count > 256 || boneStart < 0 || boneStart + count * 216 > mdl.length ||
        i(188) < 1 || sequence < 0 || sequence + 212 > mdl.length || i(sequence + 56) !== 1 ||
        i(sequence + 68) !== 1 || i(sequence + 72) !== 1) return vvd
    const animationIndex = m.getInt16(sequence + i(sequence + 60), true)
    if (animationIndex < 0 || animationIndex >= i(180)) return vvd
    const animation = i(184) + animationIndex * 100
    if (i(animation + 16) !== 1 || i(animation + 52) !== 0 || i(animation + 56) <= 0 ||
        (i(animation + 12) & 16) !== 0) return vvd
    const local: Matrix4[] = [], inverseBind: Matrix4[] = [], parents: number[] = []
    const positions: Vector3[] = [], rotations: Quaternion[] = []
    for (let bone = 0; bone < count; bone++) {
      const at = boneStart + bone * 216
      parents.push(i(at + 4))
      if (parents[bone] >= bone || parents[bone] < -1) return vvd
      positions.push(new Vector3(f(at + 32), f(at + 36), f(at + 40)))
      rotations.push(new Quaternion(f(at + 44), f(at + 48), f(at + 52), f(at + 56)))
      inverseBind.push(new Matrix4().set(
        f(at + 96), f(at + 100), f(at + 104), f(at + 108),
        f(at + 112), f(at + 116), f(at + 120), f(at + 124),
        f(at + 128), f(at + 132), f(at + 136), f(at + 140), 0, 0, 0, 1))
    }
    let record = animation + i(animation + 56)
    const seen = new Set<number>()
    while (true) {
      const bone = m.getUint8(record), flags = m.getUint8(record + 1), next = m.getUint16(record + 2, true)
      if (bone === 255) break
      // Only raw constant channels. Never approximate RLE/delta/section data.
      if (bone >= count || seen.has(bone) || (flags & ~3) !== 0) return vvd
      seen.add(bone)
      let payload = record + 4
      if (flags & 2) {
        const x = (m.getUint16(payload, true) - 32768) / 32768
        const y = (m.getUint16(payload + 2, true) - 32768) / 32768
        const rawZ = m.getUint16(payload + 4, true)
        const z = ((rawZ & 32767) - 16384) / 16384
        const squared = 1 - x * x - y * y - z * z
        if (squared < -0.001) return vvd
        rotations[bone].set(x, y, z, Math.sqrt(Math.max(0, squared)) * (rawZ & 32768 ? -1 : 1)).normalize()
        payload += 6
      }
      if (flags & 1) {
        positions[bone].set(...[0, 2, 4].map(offset =>
          DataUtils.fromHalfFloat(m.getUint16(payload + offset, true))) as [number, number, number])
        payload += 6
      }
      if (!next) break
      if (next < payload - record || record + next >= mdl.length) return vvd
      record += next
    }
    if (!seen.size) return vvd
    const skin: Matrix4[] = [], normals: Matrix3[] = []
    for (let bone = 0; bone < count; bone++) {
      const transform = new Matrix4().compose(positions[bone], rotations[bone], new Vector3(1, 1, 1))
      local.push(parents[bone] < 0 ? transform : local[parents[bone]].clone().multiply(transform))
      skin.push(local[bone].clone().multiply(inverseBind[bone]))
      normals.push(new Matrix3().getNormalMatrix(skin[bone]))
    }
    const start = v.getInt32(56, true), tangent = v.getInt32(60, true)
    if (start < 64 || tangent < start || tangent > vvd.length || (tangent - start) % 48 !== 0) return vvd
    const output = vvd.slice(), out = new DataView(output.buffer)
    const position = new Vector3(), normal = new Vector3(), p = new Vector3(), n = new Vector3()
    for (let at = start; at < tangent; at += 48) {
      const influences = v.getUint8(at + 15)
      if (influences < 1 || influences > 3) return vvd
      p.set(v.getFloat32(at + 16, true), v.getFloat32(at + 20, true), v.getFloat32(at + 24, true))
      n.set(v.getFloat32(at + 28, true), v.getFloat32(at + 32, true), v.getFloat32(at + 36, true))
      position.set(0, 0, 0); normal.set(0, 0, 0)
      let total = 0
      for (let influence = 0; influence < influences; influence++) {
        const weight = v.getFloat32(at + influence * 4, true), bone = v.getUint8(at + 12 + influence)
        if (!Number.isFinite(weight) || weight < 0 || weight > 1 || bone >= count) return vvd
        total += weight
        position.addScaledVector(p.clone().applyMatrix4(skin[bone]), weight)
        normal.addScaledVector(n.clone().applyMatrix3(normals[bone]), weight)
      }
      if (Math.abs(total - 1) > 0.001 || ![...position, ...normal].every(Number.isFinite) || normal.lengthSq() < 0.001) return vvd
      normal.normalize()
      for (let axis = 0; axis < 3; axis++) {
        out.setFloat32(at + 16 + axis * 4, position.getComponent(axis), true)
        out.setFloat32(at + 28 + axis * 4, normal.getComponent(axis), true)
      }
    }
    return output
  } catch {
    // Bounds/layout failures retain the decoder's existing bind-pose fallback.
    return vvd
  }
}
