import { MathUtils, PerspectiveCamera, Vector3 } from 'three'
import type { Pose } from './replay'

export type Mode = 'Eyes' | 'Chase' | 'Free'

export class Spectator {
  readonly camera = new PerspectiveCamera(76, 1, 1, 40000)
  private keys = new Set<string>()
  private yaw = 0
  private pitch = 0
  private dragging = false

  constructor(private canvas: HTMLCanvasElement) {
    this.camera.up.set(0, 0, 1)
    canvas.addEventListener('pointerdown', this.down)
    canvas.addEventListener('pointermove', this.move)
    canvas.addEventListener('lostpointercapture', this.up)
    window.addEventListener('keydown', this.keyDown)
    window.addEventListener('keyup', this.keyUp)
    window.addEventListener('blur', this.clear)
  }

  private keyDown = (e: KeyboardEvent) => {
    if (!(e.target instanceof HTMLSelectElement) && !e.ctrlKey && !e.altKey) this.keys.add(e.code)
  }
  private keyUp = (e: KeyboardEvent) => this.keys.delete(e.code)
  private clear = () => this.keys.clear()
  private down = (e: PointerEvent) => {
    this.canvas.focus()
    this.canvas.setPointerCapture(e.pointerId)
    this.dragging = true
  }
  private up = () => { this.dragging = false }
  private move = (e: PointerEvent) => {
    if (!this.dragging) return
    this.yaw -= e.movementX * 0.22
    this.pitch = MathUtils.clamp(this.pitch + e.movementY * 0.22, -89, 89)
  }

  reset() {
    this.yaw = 0
    this.pitch = 0
    this.camera.position.set(0, 0, 128)
  }

  update(mode: Mode, pose: Pose | undefined, seconds: number) {
    const { camera } = this
    if (mode !== 'Free') {
      if (!pose) return
      this.yaw = pose.yaw
      this.pitch = pose.pitch
      camera.position.set(pose.x, pose.y, pose.z + (pose.crouched ? 47 : 64))
    }
    const yaw = MathUtils.degToRad(this.yaw)
    const pitch = MathUtils.degToRad(MathUtils.clamp(this.pitch, -89, 89))
    const forward = new Vector3(Math.cos(yaw) * Math.cos(pitch), Math.sin(yaw) * Math.cos(pitch), -Math.sin(pitch))
    if (mode === 'Chase') {
      const eye = camera.position.clone()
      camera.position.addScaledVector(forward, -112)
      camera.position.z += 28
      camera.lookAt(eye.addScaledVector(forward, 40))
      return
    }
    if (mode === 'Free') {
      const axis = (pos: string, neg: string) => Number(this.keys.has(pos)) - Number(this.keys.has(neg))
      const speed = seconds * (this.keys.has('ShiftLeft') ? 1100 : 320)
      camera.position.addScaledVector(forward, speed * axis('KeyW', 'KeyS'))
      camera.position.addScaledVector(new Vector3(Math.sin(yaw), -Math.cos(yaw), 0), speed * axis('KeyD', 'KeyA'))
      camera.position.z += speed * axis('KeyE', 'KeyQ')
    }
    camera.lookAt(forward.add(camera.position))
  }

  dispose() {
    this.canvas.removeEventListener('pointerdown', this.down)
    this.canvas.removeEventListener('pointermove', this.move)
    this.canvas.removeEventListener('lostpointercapture', this.up)
    window.removeEventListener('keydown', this.keyDown)
    window.removeEventListener('keyup', this.keyUp)
    window.removeEventListener('blur', this.clear)
  }
}