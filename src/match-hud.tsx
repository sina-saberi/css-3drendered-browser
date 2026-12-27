import { useMemo } from 'react'
import { clock } from './playback'
import type { Match } from './replay'

type Event = Match['events'][number]
const team = (id: number) => id === 2 ? 'T' : id === 3 ? 'CT' : undefined
const bombActions = {
  begin_plant: 'Plant started', planted: 'Planted', dropped: 'Dropped', pickup: 'Picked up',
  begin_defuse: 'Defuse started', defused: 'Defused', exploded: 'Exploded',
}

function describe(match: Match, event: Event) {
  function name(id?: number) {
    return id === undefined ? undefined : match.players[id]?.name
  }
  switch (event.type) {
    case 'kill':
      return [name(event.killer), '→', name(event.victim) ?? 'Unknown', '·', event.weapon, event.headshot && '· HS']
        .filter(Boolean).join(' ')
    case 'bomb':
      return ['Bomb', bombActions[event.action], event.site, name(event.player)].filter(Boolean).join(' · ')
    case 'round_start': return 'Round ' + event.round + ' started'
    case 'freeze_end': return 'Freeze ended'
    case 'round_end': {
      const winner = team(event.winner)
      return [winner ? winner + ' won' : 'Round ended', event.reason].filter(Boolean).join(' · ')
    }
    case 'grenade': return [event.kind, name(event.player)].filter(Boolean).join(' · ')
    default: return ''
  }
}

// Upper bound makes every HUD element seekable, including simultaneous events.
function through(events: Event[], time: number) {
  let lo = 0, hi = events.length
  while (lo < hi) {
    const mid = (lo + hi) >>> 1
    if (events[mid].t <= time) lo = mid + 1
    else hi = mid
  }
  return lo
}

export function MatchHud({ match, time, onSeek }: { match: Match, time: number, onSeek: (t: number) => void }) {
  const events = match.events
  const { snapshots, options } = useMemo(() => {
    let phase: Event | undefined
    let bomb: Event | undefined
    let start = 0
    const snapshots = events.map((e, i) => {
      if (e.type === 'round_start') {
        bomb = undefined
        start = i
      }
      if (e.type === 'round_start' || e.type === 'freeze_end' || e.type === 'round_end') phase = e
      if (e.type === 'bomb') bomb = e
      return { phase, bomb, start }
    })
    const options = events.map((event, i) =>
      <option key={i} value={i}>{clock(event.t)} · {describe(match, event)}</option>)
    return { snapshots, options }
  }, [match, events])
  if (!events.length) return null
  const end = through(events, time)
  const { phase, bomb, start } = snapshots[end - 1] ?? { start: 0 }
  const recent = events.slice(Math.max(start, end - 12), end)
    .filter(e => time - e.t <= 6 && (e.type === 'kill' || e.type === 'grenade' || e.type === 'bomb'))
    .slice(-5)
  const round = phase && 'round' in phase ? phase.round : undefined

  return <>
    <div className="round-hud">
      {round !== undefined && <strong>Round {round}</strong>}
      {phase && <span>{phase.type === 'round_start' ? 'Started' : describe(match, phase)}</span>}
      {bomb?.type === 'bomb' && <span className="objective">Last bomb event · {bombActions[bomb.action]} · {clock(bomb.t)}</span>}
    </div>
    <div className="feed" aria-label="Recent recorded events">
      {recent.map((e, i) => <div data-event={e.type} key={i}>{describe(match, e)}</div>)}
    </div>
    <select className="jump" aria-label="Seek to recorded event" value="" onChange={e => onSeek(events[Number(e.target.value)].t)}>
      <option value="" disabled>Match events ({events.length})</option>
      {options}
    </select>
  </>
}