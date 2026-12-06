import { useState } from 'react'
import type { GameEntry, PlayRecord, PlayStats } from '../../../preload/index.d'

type GameHubViewProps = {
  game: GameEntry
  playRecord?: PlayRecord
  stats: PlayStats | null
  liveSessionLabel: string
  isFavorite: boolean
  launching: boolean
  fetchingArt: boolean
  saveBusy: boolean
  onBack: () => void
  onLaunch: () => Promise<void>
  onStopGame: () => Promise<void>
  onToggleFavorite: () => void
  onFetchArt: () => Promise<void>
  onOpenArtworkPicker: () => void
  onRevealGame: () => Promise<void>
  onEditGame: () => void
  onRelocateExe: () => Promise<void>
  onSaveNotes: (notes: string) => Promise<void>
  onBackupSave: () => Promise<void>
  onRestoreSave: () => Promise<void>
  onRemoveGame: () => Promise<void>
}

function formatDuration(totalMs: number): string {
  const mins = Math.floor(totalMs / 60_000)
  if (mins < 1) return 'Less than 1 min'
  if (mins < 60) return `${mins} min`
  const hrs = totalMs / 3_600_000
  return `${hrs.toFixed(1)} hrs`
}

function formatDateLabel(iso: string): string {
  if (!iso) return 'Never'
  const date = new Date(iso)
  if (Number.isNaN(date.getTime())) return 'Never'
  return date.toLocaleDateString(undefined, { year: 'numeric', month: 'short', day: 'numeric' })
}

export function GameHubView({
  game,
  playRecord,
  stats,
  liveSessionLabel,
  isFavorite,
  launching,
  fetchingArt,
  saveBusy,
  onBack,
  onLaunch,
  onStopGame,
  onToggleFavorite,
  onFetchArt,
  onOpenArtworkPicker,
  onRevealGame,
  onEditGame,
  onRelocateExe,
  onSaveNotes,
  onBackupSave,
  onRestoreSave,
  onRemoveGame
}: GameHubViewProps): React.JSX.Element {
  const [notesDraft, setNotesDraft] = useState(game.notes ?? '')
  const [savingNote, setSavingNote] = useState(false)
  const [noteSaved, setNoteSaved] = useState(false)
  const [confirmRemove, setConfirmRemove] = useState(false)

  const notesDirty = notesDraft !== (game.notes ?? '')

  const handleSaveNote = async (): Promise<void> => {
    setSavingNote(true)
    setNoteSaved(false)
    try {
      await onSaveNotes(notesDraft.trim())
      setNoteSaved(true)
    } finally {
      setSavingNote(false)
    }
  }

  return (
    <main className="hub-stage" aria-label={`${game.name} game details`}>
      <div className="hub-topbar">
        <button type="button" className="btn btn-secondary" onClick={onBack}>
          Back (Esc)
        </button>
        {game.missingTarget && (
          <div className="hub-missing-banner" role="alert">
            <span>Executable not found on disk</span>
            <button type="button" className="btn btn-primary" onClick={() => void onRelocateExe()}>
              Relocate .exe
            </button>
          </div>
        )}
      </div>

      <section className="hub-hero">
        <div
          className="hub-cover-tile"
          style={{ ['--tile-accent' as string]: game.color ?? game.autoColor ?? '#2f6bff' }}
        >
          {game.cover ? (
            <img src={game.cover} alt={game.name} draggable={false} />
          ) : (
            <div
              className="tile-fallback"
              style={{ ['--tile-accent' as string]: game.color ?? '#2f6bff' }}
            >
              <svg
                width="44"
                height="44"
                viewBox="0 0 24 24"
                fill="none"
                aria-hidden="true"
                className="tile-fallback-icon"
              >
                <path
                  d="M6.5 8.5h11a3.5 3.5 0 0 1 3.4 4.3l-.9 3.8a2.3 2.3 0 0 1-4.1.8l-1.5-2h-4.8l-1.5 2a2.3 2.3 0 0 1-4.1-.8l-.9-3.8A3.5 3.5 0 0 1 6.5 8.5Z"
                  stroke="currentColor"
                  strokeWidth="1.6"
                />
                <path
                  d="M8 11.5v3M6.5 13h3M15.5 12h.01M17.5 13.5h.01"
                  stroke="currentColor"
                  strokeWidth="1.6"
                  strokeLinecap="round"
                />
              </svg>
            </div>
          )}
        </div>

        <div className="hub-hero-meta">
          <div className="hub-title-row">
            <h1 className="hub-title">{game.name}</h1>
            {playRecord?.sessionStart && (
              <span className="running-pill">
                <span className="running-dot" />
                {liveSessionLabel || 'Running'}
              </span>
            )}
          </div>

          <p className="hero-subtitle">
            {playRecord
              ? `${formatDuration(playRecord.totalMs)} played · Last played ${formatDateLabel(playRecord.lastPlayed)}`
              : 'Ready to launch'}
          </p>

          {game.tags && game.tags.length > 0 && (
            <div className="hero-tags">
              {game.tags.map((tag) => (
                <span key={tag} className="tag-chip">
                  {tag}
                </span>
              ))}
            </div>
          )}

          <div className="hero-actions">
            <button
              type="button"
              className="play-pill"
              disabled={launching}
              onClick={() => void onLaunch()}
            >
              {launching ? 'Starting...' : playRecord?.sessionStart ? 'Resume / Launch' : 'Play'}
            </button>
            {playRecord?.sessionStart && (
              <button type="button" className="stop-pill" onClick={() => void onStopGame()}>
                Stop game
              </button>
            )}
            <button
              type="button"
              className={`btn ${isFavorite ? 'btn-primary' : 'btn-secondary'}`}
              onClick={onToggleFavorite}
            >
              {isFavorite ? 'Favourited' : 'Add to Favourites'}
            </button>
          </div>
        </div>
      </section>

      <div className="hub-grid">
        <section className="hub-card">
          <h2 className="hub-card-title">Playtime &amp; notes</h2>
          <div className="game-stats-strip hub-stats-strip">
            <div className="game-stat-cell">
              <span className="game-stat-label">Total time</span>
              <span className="game-stat-val">
                {stats
                  ? formatDuration(stats.totalMs)
                  : playRecord
                    ? formatDuration(playRecord.totalMs)
                    : '0 min'}
              </span>
            </div>
            <div className="game-stat-cell">
              <span className="game-stat-label">Sessions</span>
              <span className="game-stat-val">{stats?.sessions ?? playRecord?.sessions ?? 0}</span>
            </div>
            <div className="game-stat-cell">
              <span className="game-stat-label">Avg session</span>
              <span className="game-stat-val">
                {stats && stats.sessions > 0 ? formatDuration(stats.avgSessionMs) : '—'}
              </span>
            </div>
            <div className="game-stat-cell">
              <span className="game-stat-label">Longest</span>
              <span className="game-stat-val">
                {stats && stats.longestSessionMs > 0 ? formatDuration(stats.longestSessionMs) : '—'}
              </span>
            </div>
          </div>

          <label className="sheet-row">
            <div className="sheet-row-head">
              <span className="sheet-label">Personal notes</span>
              {noteSaved && !notesDirty && <span className="option-hint">Saved</span>}
            </div>
            <textarea
              className="sheet-input sheet-textarea"
              rows={3}
              maxLength={500}
              value={notesDraft}
              onChange={(e) => {
                setNotesDraft(e.target.value)
                setNoteSaved(false)
              }}
              placeholder="Mod order, controller layout, or campaign notes..."
            />
          </label>
          {notesDirty && (
            <div className="action-row" style={{ marginTop: 10 }}>
              <button
                type="button"
                className="btn btn-primary"
                disabled={savingNote}
                onClick={() => void handleSaveNote()}
              >
                {savingNote ? 'Saving...' : 'Save note'}
              </button>
            </div>
          )}
        </section>

        <section className="hub-card">
          <h2 className="hub-card-title">Manage game</h2>
          <div className="options-stack">
            <button
              type="button"
              className="option-row-btn"
              onClick={() => void onFetchArt()}
              disabled={fetchingArt}
            >
              <span>{fetchingArt ? 'Fetching artwork...' : 'Auto-fetch cover, hero & logo'}</span>
              <span className="option-hint">SteamGridDB</span>
            </button>

            <button type="button" className="option-row-btn" onClick={onOpenArtworkPicker}>
              <span>Choose cover, hero or logo</span>
              <span className="option-hint">Art browser</span>
            </button>

            {game.hasExe && (
              <button type="button" className="option-row-btn" onClick={() => void onRevealGame()}>
                <span>Open install folder</span>
                <span className="option-hint">Explorer</span>
              </button>
            )}

            <button type="button" className="option-row-btn" onClick={onEditGame}>
              <span>Edit title, executable, tags &amp; cover</span>
              <span className="option-hint">Details</span>
            </button>

            {game.hasSavePath && (
              <>
                <button
                  type="button"
                  className="option-row-btn"
                  disabled={saveBusy}
                  onClick={() => void onBackupSave()}
                >
                  <span>{saveBusy ? 'Working...' : 'Back up save to cloud'}</span>
                  <span className="option-hint">Firebase Storage</span>
                </button>
                <button
                  type="button"
                  className="option-row-btn"
                  disabled={saveBusy}
                  onClick={() => void onRestoreSave()}
                >
                  <span>Restore save from cloud</span>
                  <span className="option-hint">Overwrite local</span>
                </button>
              </>
            )}

            {!confirmRemove ? (
              <button
                type="button"
                className="option-row-btn danger"
                onClick={() => setConfirmRemove(true)}
              >
                <span>Remove from Sky Launcher</span>
                <span className="option-hint">Keeps game files on disk</span>
              </button>
            ) : (
              <div className="confirm-remove-box">
                <span>Remove {game.name} from Sky Launcher?</span>
                <div className="confirm-remove-actions">
                  <button
                    type="button"
                    className="btn btn-danger"
                    onClick={() => void onRemoveGame()}
                  >
                    Yes, remove
                  </button>
                  <button
                    type="button"
                    className="btn btn-secondary"
                    onClick={() => setConfirmRemove(false)}
                  >
                    Cancel
                  </button>
                </div>
              </div>
            )}
          </div>
        </section>
      </div>
    </main>
  )
}
