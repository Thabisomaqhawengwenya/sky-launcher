import { useEffect, useState } from 'react'
import type { ArtSearchItem, GameEntry } from '../../../preload/index.d'

type ArtworkPickerModalProps = {
  game: GameEntry
  onUpdated: (gameId: string) => Promise<void>
  onClose: () => void
}

type ArtTab = 'cover' | 'hero' | 'logo'

export function ArtworkPickerModal({
  game,
  onUpdated,
  onClose
}: ArtworkPickerModalProps): React.JSX.Element {
  const [tab, setTab] = useState<ArtTab>('cover')
  const [items, setItems] = useState<ArtSearchItem[]>([])
  const [loading, setLoading] = useState(true)
  const [applyingUrl, setApplyingUrl] = useState('')
  const [error, setError] = useState('')

  useEffect(() => {
    let active = true
    if (!window.api) {
      Promise.resolve().then(() => {
        if (active) setLoading(false)
      })
      return () => {
        active = false
      }
    }
    window.api
      .searchArt(game.id, tab)
      .then((res) => {
        if (!active) return
        if (!res.ok) {
          setItems([])
          setError(res.error ?? 'Could not load SteamGridDB artwork.')
        } else {
          setError('')
          setItems(res.items)
        }
      })
      .catch(() => {
        if (active) {
          setItems([])
          setError('Could not load SteamGridDB artwork.')
        }
      })
      .finally(() => {
        if (active) setLoading(false)
      })
    return () => {
      active = false
    }
  }, [game.id, tab])

  const switchTab = (nextTab: ArtTab): void => {
    setTab(nextTab)
    setLoading(true)
    setError('')
  }

  const handleApplyRemote = async (url: string): Promise<void> => {
    if (!window.api || applyingUrl) return
    setApplyingUrl(url)
    setError('')
    try {
      const res = await window.api.applyArt(game.id, tab, url)
      if (!res.ok) {
        setError(res.error ?? 'Failed to apply selected artwork.')
        return
      }
      await onUpdated(game.id)
      onClose()
    } catch {
      setError('Failed to apply selected artwork.')
    } finally {
      setApplyingUrl('')
    }
  }

  const handlePickLocal = async (): Promise<void> => {
    if (!window.api) return
    setError('')
    const picked = await window.api.pickCover()
    if (!picked) return
    const res = await window.api.editGame(game.id, { cover: picked })
    if (!res.ok) {
      setError(res.error ?? 'Could not save selected image.')
      return
    }
    await onUpdated(game.id)
    onClose()
  }

  return (
    <div
      className="modal-backdrop"
      role="dialog"
      aria-modal="true"
      aria-label={`Choose artwork for ${game.name}`}
      onClick={onClose}
    >
      <div className="modal-card modal-wide" onClick={(e) => e.stopPropagation()}>
        <div className="modal-header">
          <h2>Artwork &amp; logo — {game.name}</h2>
          <button type="button" className="close-btn" onClick={onClose} aria-label="Close">
            Esc / B
          </button>
        </div>

        <div className="art-picker-toolbar">
          <div className="segmented">
            {(
              [
                ['cover', 'Cover'],
                ['hero', 'Wide Hero'],
                ['logo', 'Transparent Logo']
              ] as [ArtTab, string][]
            ).map(([key, label]) => (
              <button
                key={key}
                type="button"
                className={`seg-btn ${tab === key ? 'active' : ''}`}
                onClick={() => switchTab(key)}
              >
                {label}
              </button>
            ))}
          </div>
          <button
            type="button"
            className="btn btn-secondary"
            onClick={() => void handlePickLocal()}
          >
            Choose local image...
          </button>
        </div>

        {error && (
          <div className="error-banner" role="alert">
            <span>{error}</span>
          </div>
        )}

        {loading ? (
          <div className="art-picker-grid" aria-busy="true">
            <div className="skeleton-box art-thumb-skeleton" />
            <div className="skeleton-box art-thumb-skeleton" />
            <div className="skeleton-box art-thumb-skeleton" />
            <div className="skeleton-box art-thumb-skeleton" />
          </div>
        ) : items.length === 0 ? (
          <p className="state-copy">
            {error
              ? 'You can still choose any image from your PC using "Choose local image..." above.'
              : 'No SteamGridDB options found for this category. Try another tab or choose a local image from your PC.'}
          </p>
        ) : (
          <div className={`art-picker-grid ${tab}`}>
            {items.map((item) => (
              <button
                key={item.url}
                type="button"
                className="art-thumb-btn"
                disabled={Boolean(applyingUrl)}
                onClick={() => void handleApplyRemote(item.url)}
              >
                <img src={item.thumb} alt="" loading="lazy" />
                {item.width > 0 && item.height > 0 && (
                  <span className="art-dim-badge">
                    {applyingUrl === item.url ? 'Saving...' : `${item.width}×${item.height}`}
                  </span>
                )}
              </button>
            ))}
          </div>
        )}
      </div>
    </div>
  )
}
