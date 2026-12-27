import assert from 'node:assert/strict'
import { test } from 'node:test'
import { sourcePropPose } from '../src/source-prop-pose.ts'

function fixture() {
  const mdl = new Uint8Array(1024), vvd = new Uint8Array(112)
  const m = new DataView(mdl.buffer), v = new DataView(vvd.buffer)
  const ints = { 0: 0x54534449, 4: 44, 8: 123, 156: 1, 160: 216, 180: 1, 184: 432, 188: 1, 192: 532,
    220: -1, 444: 1, 448: 1, 484: 0, 488: 400, 588: 1, 592: 212, 600: 1, 604: 1 }
  for (const [at, value] of Object.entries(ints)) m.setInt32(Number(at), value, true)
  m.setFloat32(216 + 56, 1, true) // Identity bind quaternion.
  for (const at of [312, 332, 352]) m.setFloat32(at, 1, true) // 3x4 inverse bind.
  m.setInt16(744, 0, true)
  m.setUint8(832, 0); m.setUint8(833, 2)
  m.setUint16(836, 32768, true); m.setUint16(838, 32768, true)
  m.setUint16(840, 16384 + Math.round(Math.SQRT1_2 * 16384), true)
  v.setInt32(0, 0x56534449, true); v.setInt32(8, 123, true)
  v.setInt32(56, 64, true); v.setInt32(60, 112, true)
  v.setFloat32(64, 1, true); v.setUint8(79, 1)
  v.setFloat32(80, 10, true); v.setFloat32(92, 1, true)
  return { mdl, vvd, m, v }
}

test('constant sequence pose skins positions and normals once without changing original data', () => {
  const { mdl, vvd, v } = fixture()
  const before = vvd.slice()
  const result = sourcePropPose(mdl, vvd), out = new DataView(result.buffer)
  assert.notEqual(result, vvd)
  assert.ok(Math.abs(out.getFloat32(80, true)) < 0.002)
  assert.ok(Math.abs(out.getFloat32(84, true) - 10) < 0.002)
  assert.ok(Math.abs(out.getFloat32(92, true)) < 0.002)
  assert.ok(Math.abs(out.getFloat32(96, true) - 1) < 0.002)
  assert.deepEqual(vvd, before)
  assert.equal(v.getFloat32(80, true), 10)
  assert.deepEqual(sourcePropPose(mdl, vvd), result)
})

for (const scenario of ['multiFrame', 'delta', 'unsupportedChannel', 'badWeight', 'checksum', 'truncated']) {
  test(`unsupported or invalid ${scenario} retains the existing fallback`, () => {
    let { mdl, vvd, m, v } = fixture()
    if (scenario === 'multiFrame') m.setInt32(448, 2, true)
    if (scenario === 'delta') m.setInt32(444, 16, true)
    if (scenario === 'unsupportedChannel') m.setUint8(833, 8)
    if (scenario === 'badWeight') v.setFloat32(64, 0.5, true)
    if (scenario === 'checksum') v.setInt32(8, 456, true)
    if (scenario === 'truncated') mdl = mdl.slice(0, 200)
    assert.equal(sourcePropPose(mdl, vvd), vvd)
  })
}
