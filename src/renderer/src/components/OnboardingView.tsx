import { useEffect, useState } from 'react'
import type { ScanCandidate } from '../../../preload/index.d'

type OnboardingViewProps = {
  onDone: () => Promise<void>
  onOpenManualAdd: () => void
}

const SOURCE_LABELS: Record<ScanCandidate['source'], string> = {
  steam: 'Steam',
  epic: 'Epic Games',
  gog: 'GOG',
  xbox: 'Xbox',
  pc: 'PC Games',
  folder: 'Folder'
}

export function OnboardingView({
  onDone,
  onOpenManualAdd
}: OnboardingViewProps): React.JSX.Element {
  const [candidates, setCandidates] = useState<ScanCandidate[]>([])
  const [selected, setSelected] = useState<Set<number>>(new Set())
  const [scanning, setScanning] = useState(true)
  const [importing, setImporting] = useState(false)
  const [error, setError] = useState('')

  useEffect(() => {
    let active = true
    if (!window.api) {
      Promise.resolve().then(() => {
        if (active) setScanning(false)
      })
      return () => {
        active = false
      }
    }

    window.api
      .scanStores()
      .then((items) => {
        if (!active) return
        setCandidates(items)
        setSelected(new Set(items.map((_, idx) => idx)))
      })
      .catch(() => {
        if (!active) return
        setError('Could not finish scanning installed game drives. Try choosing a folder manually.')
      })
      .finally(() => {
        if (active) setScanning(false)
      })

    return () => {
      active = false
    }
  }, [])

  const handleScanCustomFolder = async (): Promise<void> => {
    if (!window.api) return
    setError('')
    try {
      const folder = await window.api.pickFolder()
      if (!folder) return
      setScanning(true)
      const items = await window.api.scanFolder(folder)
      setCandidates((prev) => {
        const seenExes = new Set(prev.map((c) => c.exe?.toLowerCase()).filter(Boolean))
        const seenNames = new Set(prev.map((c) => c.name.trim().toLowerCase()))
        const merged = [...prev]
        const addedIndices: number[] = []
        for (const item of items) {
          const exeKey = item.exe?.toLowerCase()
          const nameKey = item.name.trim().toLowerCase()
          if ((exeKey && seenExes.has(exeKey)) || seenNames.has(nameKey)) continue
          const idx = merged.length
          merged.push(item)
          addedIndices.push(idx)
          if (exeKey) seenExes.add(exeKey)
          seenNames.add(nameKey)
        }
        setSelected((oldSel) => {
          const next = new Set(oldSel)
          for (const idx of addedIndices) next.add(idx)
          return next
        })
        return merged
      })
    } catch {
      setError('Could not scan that folder. Make sure it is accessible and try again.')
    } finally {
      setScanning(false)
    }
  }

  const toggleIndex = (idx: number): void => {
    setSelected((prev) => {
      const next = new Set(prev)
      if (next.has(idx)) next.delete(idx)
      else next.add(idx)
      return next
    })
  }

  const handleConfirmImport = async (): Promise<void> => {
    if (!window.api || selected.size === 0) return
    setImporting(true)
    setError('')
    let added = 0
    for (const idx of selected) {
      const item = candidates[idx]
      if (!item) continue
      const res = await window.api.addGame({
        name: item.name,
        ...(item.exe ? { exe: item.exe } : {}),
        ...(item.uri ? { uri: item.uri } : {})
      })
      if (res.ok) added += 1
    }
    if (added === 0) {
      setImporting(false)
      setError(
        'Could not add the selected games. Try scanning a specific folder or adding manually.'
      )
      return
    }
    await window.api.setSettings({ onboardingCompleted: true }).catch(() => {})
    void window.api.fetchArtAll().catch(() => {})
    await onDone()
  }

  const handleSkip = async (): Promise<void> => {
    if (window.api) {
      await window.api.setSettings({ onboardingCompleted: true }).catch(() => {})
    }
    await onDone()
  }

  return (
    <main className="onboarding-stage" aria-label="First-run PC game setup">
      <div className="onboarding-card">
        <div className="onboarding-head">
          <div>
            <h1>Find the games installed on your PC</h1>
            <p className="state-copy">
              {scanning
                ? 'Scanning drives, Steam, Epic, GOG, and Xbox folders for main game executables...'
                : candidates.length > 0
                  ? `Found ${candidates.length} ${candidates.length === 1 ? 'game' : 'games'}. Confirm the list below to build your library.`
                  : 'No installed games were detected automatically. Pick your games folder or add one manually.'}
            </p>
          </div>
          <button
            type="button"
            className="btn btn-secondary"
            disabled={scanning || importing}
            onClick={() => void handleSkip()}
          >
            Skip for now
          </button>
        </div>

        {error && (
          <div className="error-banner" role="alert">
            <span>{error}</span>
          </div>
        )}

        {scanning ? (
          <div className="onboarding-loading" aria-busy="true">
            <div className="skeleton-box onboarding-skeleton-row" />
            <div className="skeleton-box onboarding-skeleton-row" />
            <div className="skeleton-box onboarding-skeleton-row" />
          </div>
        ) : candidates.length > 0 ? (
          <div className="scan-results onboarding-results">
            <div className="scan-toolbar">
              <span>
                {selected.size} of {candidates.length} selected
              </span>
              <div className="scan-toolbar-actions">
                <button
                  type="button"
                  className="inline-link"
                  onClick={() => setSelected(new Set(candidates.map((_, i) => i)))}
                >
                  Select all
                </button>
                <button
                  type="button"
                  className="inline-link"
                  onClick={() => setSelected(new Set())}
                >
                  Clear
                </button>
              </div>
            </div>

            <ul className="candidate-list onboarding-list">
              {candidates.map((item, idx) => {
                const isChecked = selected.has(idx)
                return (
                  <li key={`${item.source}-${item.exe ?? item.uri ?? item.name}-${idx}`}>
                    <label className={`candidate-row ${isChecked ? 'checked' : ''}`}>
                      <input
                        type="checkbox"
                        checked={isChecked}
                        onChange={() => toggleIndex(idx)}
                      />
                      <div className="candidate-main">
                        <span className="candidate-name">{item.name}</span>
                        {item.exeName && <span className="candidate-exe">{item.exeName}</span>}
                      </div>
                      {item.engine && <span className="engine-badge">{item.engine}</span>}
                      <span className={`source-badge source-${item.source}`}>
                        {SOURCE_LABELS[item.source]}
                      </span>
                    </label>
                  </li>
                )
              })}
            </ul>
          </div>
        ) : null}

        <div className="onboarding-footer">
          <div className="action-row">
            {candidates.length > 0 && (
              <button
                type="button"
                className="btn btn-primary"
                disabled={selected.size === 0 || importing || scanning}
                onClick={() => void handleConfirmImport()}
              >
                {importing
                  ? 'Building your library...'
                  : `Add ${selected.size} ${selected.size === 1 ? 'game' : 'games'} to Sky Launcher`}
              </button>
            )}
            <button
              type="button"
              className="btn btn-secondary"
              disabled={scanning || importing}
              onClick={() => void handleScanCustomFolder()}
            >
              Scan custom folder
            </button>
            <button
              type="button"
              className="btn btn-secondary"
              disabled={importing}
              onClick={onOpenManualAdd}
            >
              + Add manually
            </button>
          </div>
        </div>
      </div>
    </main>
  )
}
