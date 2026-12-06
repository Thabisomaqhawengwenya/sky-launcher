import { useEffect, useState } from 'react'
import type { DuplicateGroup, GameEntry, PlaytimeMap } from '../../../preload/index.d'

type StatsViewProps = {
  games: GameEntry[]
  playtime: PlaytimeMap
  onSelectGame: (gameId: string) => void
  onRelocateExe: (gameId: string) => Promise<void>
  onOpenScan: () => void
  onFetchMissingArt: () => Promise<void>
  onLibraryChanged: () => Promise<void>
}

function formatTotalHours(totalMs: number): string {
  const mins = Math.floor(totalMs / 60_000)
  if (mins < 60) return `${mins}m`
  const hrs = totalMs / 3_600_000
  return `${hrs.toFixed(1)}h`
}

function formatLastPlayed(iso: string): string {
  const date = new Date(iso)
  if (Number.isNaN(date.getTime())) return 'Never'
  const diffDays = Math.floor((Date.now() - date.getTime()) / 86_400_000)
  if (diffDays <= 0) return 'Today'
  if (diffDays === 1) return 'Yesterday'
  if (diffDays < 7) return `${diffDays} days ago`
  return date.toLocaleDateString()
}

export function StatsView({
  games,
  playtime,
  onSelectGame,
  onRelocateExe,
  onOpenScan,
  onFetchMissingArt,
  onLibraryChanged
}: StatsViewProps): React.JSX.Element {
  const [duplicates, setDuplicates] = useState<DuplicateGroup[]>([])
  const [mergingId, setMergingId] = useState('')

  useEffect(() => {
    let active = true
    if (!window.api?.findDuplicates) return
    window.api
      .findDuplicates()
      .then((res) => {
        if (active) setDuplicates(res.groups)
      })
      .catch(() => {})
    return () => {
      active = false
    }
  }, [games.length])

  const handleMergeGroup = async (group: DuplicateGroup): Promise<void> => {
    if (!window.api?.mergeDuplicate || group.games.length < 2) return
    const keep = group.games[0]
    setMergingId(keep.id)
    try {
      for (let i = 1; i < group.games.length; i++) {
        await window.api.mergeDuplicate(keep.id, group.games[i].id)
      }
      await onLibraryChanged()
    } finally {
      setMergingId('')
    }
  }
  const totalMs = games.reduce((sum, g) => sum + (playtime[g.id]?.totalMs ?? 0), 0)
  const playedGames = games.filter((g) => (playtime[g.id]?.totalMs ?? 0) > 0)
  const missingGames = games.filter((g) => g.missingTarget)

  const mostPlayed = [...games]
    .map((g) => ({ game: g, record: playtime[g.id], ms: playtime[g.id]?.totalMs ?? 0 }))
    .sort((a, b) => b.ms - a.ms)
    .slice(0, 8)
  const maxMs = Math.max(mostPlayed[0]?.ms ?? 0, 1)

  const recentlyPlayed = [...games]
    .filter((g) => Boolean(playtime[g.id]?.lastPlayed))
    .sort((a, b) => {
      const ta = Date.parse(playtime[a.id]?.lastPlayed ?? '') || 0
      const tb = Date.parse(playtime[b.id]?.lastPlayed ?? '') || 0
      return tb - ta
    })
    .slice(0, 6)

  return (
    <main className="stats-stage" aria-label="Activity and library health">
      <div className="stats-header">
        <div>
          <h1>Activity &amp; library health</h1>
          <p className="state-copy">
            Real playtime recorded by Sky Launcher and verified local executable status.
          </p>
        </div>
        <div className="action-row">
          <button type="button" className="btn btn-secondary" onClick={onOpenScan}>
            Scan PC for games
          </button>
          <button
            type="button"
            className="btn btn-secondary"
            onClick={() => void onFetchMissingArt()}
          >
            Fetch missing art
          </button>
        </div>
      </div>

      <section className="stats-kpi-grid">
        <div className="stats-kpi-card">
          <span className="game-stat-label">Library titles</span>
          <strong className="stats-kpi-val">{games.length}</strong>
        </div>
        <div className="stats-kpi-card">
          <span className="game-stat-label">Total time played</span>
          <strong className="stats-kpi-val">{formatTotalHours(totalMs)}</strong>
        </div>
        <div className="stats-kpi-card">
          <span className="game-stat-label">Games played</span>
          <strong className="stats-kpi-val">
            {playedGames.length} / {games.length}
          </strong>
        </div>
        <div className={`stats-kpi-card ${missingGames.length > 0 ? 'warn' : ''}`}>
          <span className="game-stat-label">Executable health</span>
          <strong className="stats-kpi-val">
            {missingGames.length === 0 ? 'All paths OK' : `${missingGames.length} missing .exe`}
          </strong>
        </div>
      </section>

      {missingGames.length > 0 && (
        <section className="hub-card stats-missing-card">
          <h2 className="hub-card-title">Missing executables ({missingGames.length})</h2>
          <div className="stats-missing-list">
            {missingGames.map((g) => (
              <div key={g.id} className="stats-missing-row">
                <span>{g.name}</span>
                <button
                  type="button"
                  className="btn btn-primary"
                  onClick={() => void onRelocateExe(g.id)}
                >
                  Relocate .exe
                </button>
              </div>
            ))}
          </div>
        </section>
      )}

      {duplicates.length > 0 && (
        <section className="hub-card danger-card" style={{ marginBottom: 16 }}>
          <div className="hub-head">
            <h3>Duplicate entries ({duplicates.length})</h3>
            <span className="pill warn">Merge & keep stats</span>
          </div>
          <p className="muted-sm">
            Multiple entries share the same title or install folder. Merging combines their
            playtime, notes, tags, and custom artwork into the primary entry.
          </p>
          <div className="duplicate-list">
            {duplicates.map((group) => {
              const keep = group.games[0]
              if (!keep) return null
              const extras = group.games.slice(1)
              return (
                <div key={`${group.reason}-${keep.id}`} className="duplicate-row">
                  <div>
                    <strong>{keep.name}</strong>
                    <span className="muted-sm">
                      {extras.length} duplicate{extras.length === 1 ? '' : 's'} ({group.reason})
                    </span>
                  </div>
                  <button
                    type="button"
                    className="btn btn-secondary btn-sm"
                    disabled={mergingId === keep.id}
                    onClick={() => void handleMergeGroup(group)}
                  >
                    {mergingId === keep.id ? 'Merging...' : `Merge into ${keep.name}`}
                  </button>
                </div>
              )
            })}
          </div>
        </section>
      )}

      <div className="hub-grid">
        <section className="hub-card">
          <h2 className="hub-card-title">Most played</h2>
          {playedGames.length === 0 ? (
            <p className="state-copy">
              Launch a game from Sky Launcher to begin tracking session time and play history.
            </p>
          ) : (
            <div className="stats-rank-list">
              {mostPlayed
                .filter((item) => item.ms > 0)
                .map(({ game, record, ms }) => (
                  <button
                    key={game.id}
                    type="button"
                    className="stats-rank-row"
                    onClick={() => onSelectGame(game.id)}
                  >
                    <div className="stats-rank-meta">
                      <span className="stats-rank-name">{game.name}</span>
                      <span className="option-hint">
                        {formatTotalHours(ms)}
                        {record?.sessions ? ` · ${record.sessions} sessions` : ''}
                      </span>
                    </div>
                    <div className="stats-bar-track">
                      <div
                        className="stats-bar-fill"
                        style={{
                          width: `${Math.max(4, Math.round((ms / maxMs) * 100))}%`,
                          background: game.color ?? game.autoColor ?? '#2f6bff'
                        }}
                      />
                    </div>
                  </button>
                ))}
            </div>
          )}
        </section>

        <section className="hub-card">
          <h2 className="hub-card-title">Recently played</h2>
          {recentlyPlayed.length === 0 ? (
            <p className="state-copy">No play sessions recorded yet.</p>
          ) : (
            <div className="options-stack">
              {recentlyPlayed.map((g) => {
                const rec = playtime[g.id]
                return (
                  <button
                    key={g.id}
                    type="button"
                    className="option-row-btn"
                    onClick={() => onSelectGame(g.id)}
                  >
                    <span>{g.name}</span>
                    <span className="option-hint">
                      {rec?.lastPlayed ? formatLastPlayed(rec.lastPlayed) : 'Never'}
                    </span>
                  </button>
                )
              })}
            </div>
          )}
        </section>
      </div>
    </main>
  )
}
