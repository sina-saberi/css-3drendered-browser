import { createRoot } from 'react-dom/client'
import { lazy, Suspense, useEffect, useRef, useState } from 'react'
import { clock } from './playback'
import { mapName, type Match, type ParseMessage } from './replay'
import type { AssetMessage, World } from './assets'
import './style.css'

const Viewer = lazy(() => import('./viewer'))

function App() {
  const [match, setMatch] = useState<Match>()
  const [world, setWorld] = useState<World>()
  const [files, setFiles] = useState<File[]>([])
  const [progress, setProgress] = useState<number>()
  const [status, setStatus] = useState('')
  const [error, setError] = useState('')
  const [drag, setDrag] = useState(false)
  const parser = useRef<Worker | null>(null)
  const demo = useRef<HTMLInputElement>(null)
  const folder = useRef<HTMLInputElement>(null)
  const extra = useRef<HTMLInputElement>(null)

  function open(file: File) {
    parser.current?.terminate()
    setMatch(undefined)
    setWorld(undefined)
    setError('')
    setStatus('')
    if (!/\.dem$/i.test(file.name)) {
      setProgress(undefined)
      setError('Select an uncompressed CS:S .dem file.')
      return
    }
    setProgress(0)
    const worker = new Worker(new URL('./demo.worker.ts', import.meta.url), { type: 'module' })
    parser.current = worker
    function finish() {
      worker.terminate()
      setProgress(undefined)
    }
    worker.onmessage = ({ data }: MessageEvent<ParseMessage>) => {
      if (worker !== parser.current) return
      if ('progress' in data) return setProgress(data.progress)
      finish()
      if ('error' in data) setError('Demo parse failed · ' + data.error)
      else setMatch(data.match)
    }
    worker.onerror = e => {
      finish()
      setError(e.message || 'The demo worker stopped. Try a smaller recording.')
    }
    worker.postMessage(file)
  }

  useEffect(() => () => parser.current?.terminate(), [])
  useEffect(() => {
    if (!match) return
    setWorld(undefined)
    setError('')
    setStatus('Indexing assets')
    const worker = new Worker(new URL('./assets.worker.ts', import.meta.url), { type: 'module' })
    worker.onmessage = ({ data }: MessageEvent<AssetMessage>) => {
      if ('status' in data) return setStatus(data.status)
      setStatus('')
      worker.terminate()
      if ('error' in data) setError('Map load failed · ' + data.error)
      else setWorld(data.world)
    }
    worker.onerror = e => {
      setStatus('')
      setError(e.message || 'The asset worker stopped. Check available memory and the BSP version.')
      worker.terminate()
    }
    worker.postMessage({ files, info: match.info })
    return () => worker.terminate()
  }, [match, files])

  const notes = [...(match?.warnings ?? []), ...(world?.notes ?? [])]
  const name = match && mapName(match.info.map)
  return <main className={drag ? 'drag' : undefined}
    onDragOver={e => { e.preventDefault(); setDrag(true) }}
    onDragLeave={e => { if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setDrag(false) }}
    onDrop={e => {
      e.preventDefault()
      setDrag(false)
      const incoming = Array.from(e.dataTransfer.files)
      if (!incoming.length) return
      const recording = incoming.find(f => /\.dem$/i.test(f.name))
      const packs = incoming.filter(f => /\.(glb|bsp|vpk)$/i.test(f.name))
      if (packs.length) setFiles(old => [...packs, ...old])
      if (recording) open(recording)
      else if (!packs.length) setError('Drop a .dem recording or local GLB, VPK or BSP files.')
    }}>
    <input hidden ref={demo} type="file" accept=".dem" onChange={e => {
      if (e.target.files?.[0]) open(e.target.files[0])
      e.target.value = ''
    }} />
    <input hidden ref={folder} type="file" multiple webkitdirectory="" onChange={e => {
      const assets = Array.from(e.target.files ?? []).filter(f => /\.(glb|bsp|vpk|vmt|vtf|mdl|vtx|vvd)$/i.test(f.name))
      if (assets.length) setFiles(assets)
      else setError('No game files found. Choose the folder containing cstrike and hl2.')
      e.target.value = ''
    }} />
    <input hidden ref={extra} type="file" multiple accept=".glb,.bsp,.vpk" onChange={e => {
      const added = Array.from(e.target.files ?? [])
      if (added.length) setFiles(old => [...added, ...old])
      e.target.value = ''
    }} />
    <header>
      <div className="brand"><i />Relay</div>
      <span className="sub">CS:S &nbsp;/&nbsp; Replay viewer</span>
      <div className="space" />
      {match && <strong>{name}</strong>}
      {match && <button onClick={() => demo.current?.click()}>Open demo</button>}
      {files.length > 0 && <button onClick={() => setFiles([])}>Use default assets</button>}
      <button onClick={() => folder.current?.click()}>{files.length ? 'Change folder' : 'Asset folder'}</button>
      {match && <button onClick={() => extra.current?.click()}>Add files</button>}
    </header>
    {match && <div className="meta">
      <span>{match.info.server || 'Local server'}</span>
      <span>{match.players.length} players</span><span>{match.rounds.length} rounds</span>
      <span>{clock(match.info.duration)} recorded</span><span>{match.info.ticks} ticks</span>
      {world?.mapGlb && <span>GLB · {world.teamGlbs?.size ?? 0} / 2 team models</span>}
      {world && !world.mapGlb && <span>{world.surfaces.filter(s => s.image?.rgba).length} / {world.surfaces.length} textured batches</span>}
      {notes.length > 0 && <details><summary>{notes.length} notices</summary>
        <div>{notes.map((n, i) => <p key={i}>{n}</p>)}</div></details>}
    </div>}
    {error && <div role="alert" className="error">{error}</div>}
    {match && world ? <Suspense fallback={<p role="status">Loading 3D renderer…</p>}>
      <Viewer match={match} world={world} />
    </Suspense> :
      <section className="landing">
        <div className="panel">
          <div className="eyebrow"><b /> Local playback</div>
          <h1>{match ? name : 'Open a replay'}</h1>
          {progress !== undefined ? <>
            <p role="status">{progress ? 'Decoding frames' : 'Reading demo'} · {progress}%</p>
            <progress value={progress} max="100" />
          </> : match ? <>
            <p>{match.info.server} · Recorded by {match.info.client}</p>
            {status ? <p role="status" className="busy">{status}</p> : <>
              <p>Place <code>{name}.glb</code> in <code>assets/</code> and retry, or select a folder with the matching game content.</p>
              <button onClick={() => setFiles([])}>Retry default assets</button>
              <button className="primary" onClick={() => folder.current?.click()}>Choose asset folder</button>
              <button onClick={() => extra.current?.click()}>Add files</button>
            </>}
          </> : <>
            <p>Drop a Counter-Strike: Source <code>.dem</code> file here or choose a recording from your computer.</p>
            <button className="primary" onClick={() => demo.current?.click()}>Open demo <span>↗</span></button>
            <small>{files.length ? files.length + ' local files selected' : 'Maps and team models load automatically from assets/.'}</small>
          </>}
        </div>
      </section>}
    {drag && <div className="drop">Drop replay or assets</div>}
  </main>
}

createRoot(document.getElementById('root')!).render(<App />)
