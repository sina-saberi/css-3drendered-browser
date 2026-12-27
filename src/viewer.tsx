import { useEffect, useRef, useState } from 'react'
import type { World } from './assets'
import { Spectator, type Mode } from './camera'
import { clock, Playback } from './playback'
import { sample, visible, type Match } from './replay'
import { MatchHud } from './match-hud'
import { Stage } from './scene'
import { prepare, disposeTree, type PreparedWorld } from './glb'

function initialView(match: Match) {
  for (const [i, time] of match.frames.time.entries()) {
    const id = match.tracks.findIndex(p => visible(p, i))
    if (id >= 0) return { id, time }
  }
  return { id: -1, time: 0 }
}

export default function Viewer({ match, world }: { match: Match, world: World }) {
  const [ready, setReady] = useState<PreparedWorld>()
  const [failure, setFailure] = useState('')
  useEffect(() => {
    let cancelled = false
    setReady(undefined)
    setFailure('')
    prepare(world, match.info).then(data => {
      if (!cancelled) return setReady(data)
      if (data.mapScene) disposeTree(data.mapScene)
      if (data.gear) disposeTree(data.gear)
      for (const model of data.teams.values()) disposeTree(model.scene)
    }).catch(e => {
      if (!cancelled) setFailure('GLB import failed. ' + String(e))
    })
    return () => { cancelled = true }
  }, [world, match])
  if (failure) return <p className="error" role="alert">{failure}</p>
  if (!ready) return <p role="status">Decoding embedded textures and team rigs…</p>
  return <ReplayView world={ready} match={match} />
}

function ReplayView({ match, world }: { match: Match, world: PreparedWorld }) {
  const canvas = useRef<HTMLCanvasElement>(null)
  const [start] = useState(() => initialView(match))
  const [playback] = useState(() => {
    const controller = new Playback(match)
    controller.seek(start.time)
    return controller
  })
  const [time, setTime] = useState(playback.time)
  const [playing, setPlaying] = useState(false)
  const [selected, setSelected] = useState(start.id)
  const [mode, setMode] = useState<Mode>(start.id < 0 ? 'Free' : 'Chase')
  const [error, setError] = useState('')
  const view = useRef({ selected, mode })
  const spectator = useRef<Spectator | null>(null)
  useEffect(() => { view.current = { selected, mode } }, [selected, mode])

  useEffect(() => {
    const element = canvas.current!
    let stage: Stage
    try {
      stage = new Stage(element)
      stage.setWorld(world)
    } catch (e) {
      setError('WebGL scene creation failed. ' + String(e))
      return
    }
    const controller = new Spectator(element)
    spectator.current = controller
    const camera = controller.camera
    const resize = new ResizeObserver(() => {
      const w = element.clientWidth, h = element.clientHeight
      if (!w || !h) return
      stage.renderer.setSize(w, h, false)
      camera.aspect = w / h
      camera.updateProjectionMatrix()
    })
    resize.observe(element)
    let previous = performance.now()
    let lastHud = 0
    let frame = 0
    function render(now: number) {
      const seconds = Math.min(0.1, (now - previous) / 1000)
      previous = now
      playback.advance(seconds)
      const poses = sample(match, playback.time)
      const { mode, selected } = view.current
      const subject = poses.get(selected)
      controller.update(mode, subject?.death === undefined ? subject : undefined, seconds)
      try {
        stage.draw(camera, poses, selected, mode, playback.time)
      } catch (e) {
        setError('3D rendering failed. ' + String(e))
        return
      }
      if (now - lastHud >= 65) {
        setTime(playback.time)
        setPlaying(playback.playing)
        lastHud = now
      }
      frame = requestAnimationFrame(render)
    }
    frame = requestAnimationFrame(render)
    return () => {
      cancelAnimationFrame(frame)
      resize.disconnect()
      controller.dispose()
      stage.dispose()
    }
  }, [match, playback, world])

  function seek(t: number) {
    playback.seek(t)
    setTime(playback.time)
  }
  function toggle() {
    playback.toggle()
    setPlaying(playback.playing)
  }
  useEffect(() => {
    function shortcuts(event: KeyboardEvent) {
      if (event.target instanceof HTMLSelectElement || event.target instanceof HTMLInputElement ||
          event.target instanceof HTMLButtonElement) return
      if (event.code === 'Space') {
        event.preventDefault()
        if (!event.repeat) toggle()
      }
      if (event.code === 'ArrowLeft') seek(playback.time - 5)
      if (event.code === 'ArrowRight') seek(playback.time + 5)
    }
    window.addEventListener('keydown', shortcuts)
    return () => window.removeEventListener('keydown', shortcuts)
  }, [playback])

  const poses = sample(match, time)
  const target = poses.get(selected)
  const focus = target?.death === undefined ? target : undefined
  const live = [...poses].find(([, p]) => p.death === undefined)?.[0]
  const round = match.rounds.findLastIndex(r => r.start <= time)
  const current = match.rounds[round]
  return <section className="viewer">
    <div className="viewport">
      <canvas ref={canvas} tabIndex={0} aria-label="3D spectator view" />
      {error && <div className="overlay error">{error}</div>}
      <MatchHud match={match} time={time} onSeek={seek} />
      <div className="hud">
        <span className="reconstruction">{world.teams.size ? 'Reconstructed animation' : 'Static player stand-ins'}</span>
        {world.notes.map((note, i) => <span key={i}>{note}</span>)}
        {mode !== 'Free' && <span aria-label="Player status">
          {match.players[selected]?.name} · {focus
            ? [focus.team === 2 ? 'T' : 'CT', focus.hp + ' HP', focus.armor + ' AP', focus.item].filter(Boolean).join('  /  ')
            : target ? 'Eliminated' : 'No live position · camera held'}
        </span>}
        {mode === 'Free' && <span>Drag to look · WASD move · Q / E down / up · Shift boost</span>}
      </div>
      {mode === 'Eyes' && focus && <div className="reticle" aria-hidden="true">+</div>}
    </div>
    <div className="deck">
      <div className="timeline">
        <time>{clock(time)}</time>
        <input aria-label="Seek replay" type="range" min={0} max={playback.duration} step="any"
          value={time} onChange={e => seek(e.target.valueAsNumber)} />
        <time>{clock(playback.duration)}</time>
      </div>
      <div className="controls">
        <button title="Previous round" aria-label="Previous round" disabled={round < 0 || (round === 0 && time <= current.start)}
          onClick={() => seek(match.rounds[time > current.start + 1 ? round : round - 1]?.start ?? 0)}>❙◀</button>
        <button className="primary play" onClick={toggle} aria-label={playing ? 'Pause' : 'Play'}>{playing ? 'Ⅱ' : '▶'}</button>
        <button title="Next round" aria-label="Next round" disabled={round + 1 >= match.rounds.length}
          onClick={() => seek(match.rounds[round + 1].start)}>▶❙</button>
        <select aria-label="Speed" defaultValue="1" onChange={e => playback.speed = Number(e.target.value)}>
          {[0.25, 0.5, 1, 1.5, 2, 4].map(speed => <option key={speed} value={speed}>{speed}×</option>)}
        </select>
        <select aria-label="Jump to round" value={round} disabled={!match.rounds.length}
          onChange={e => seek(match.rounds[Number(e.target.value)].start)}>
          <option value={-1} disabled>{match.rounds.length ? 'Before rounds' : 'No rounds'}</option>
          {match.rounds.map((r, i) => <option key={i} value={i}>Round {r.num}</option>)}
        </select>
        <div className="space" />
        <select aria-label="Spectate player" value={selected} disabled={!match.players.length}
          onChange={e => {
            setSelected(Number(e.target.value))
            if (mode === 'Free') setMode('Chase')
          }}>
          {selected === -1 && <option value="-1">No target</option>}
          {match.players.map(p => <option key={p.id} value={p.id}>{p.name}{poses.has(p.id) && poses.get(p.id)?.death === undefined ? '' : ' · inactive'}</option>)}
        </select>
        {!focus && live !== undefined && mode !== 'Free' &&
          <button onClick={() => setSelected(live)}>Follow live player</button>}
        <div className="modes">
          {(['Eyes', 'Chase', 'Free'] as const).map(m => <button key={m} disabled={selected < 0 && m !== 'Free'}
            aria-pressed={mode === m} onClick={() => setMode(m)}>{m}</button>)}
        </div>
        {mode === 'Free' && <button onClick={() => spectator.current?.reset()}>Origin</button>}
      </div>
    </div>
  </section>
}
