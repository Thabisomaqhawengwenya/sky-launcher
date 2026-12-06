import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type {
  AchievementItem,
  AchievementsSummary,
  ArtProgressEvent,
  AuthUser,
  GameEntry,
  LibraryStatus,
  PlayStats,
  PlayerProfile,
  PlaytimeMap,
  ScanCandidate
} from '../../preload/index.d'
import { ArtworkPickerModal } from './components/ArtworkPickerModal'
import { GameFormModal } from './components/GameFormModal'
import { GameHubView } from './components/GameHubView'
import { LegalModal } from './components/LegalModal'
import { OnboardingView } from './components/OnboardingView'
import { PlayerProfileView } from './components/PlayerProfileView'
import { ScanModal } from './components/ScanModal'
import { SettingsModal, type UiPreferences } from './components/SettingsModal'
import { StatsView } from './components/StatsView'

const ProfileModal = lazy(() =>
  import('./components/ProfileModal').then((m) => ({ default: m.ProfileModal }))
)

type ActivePage = 'home' | 'library' | 'stats' | 'hub' | 'profile'
type LibrarySort = 'az' | 'most-played' | 'recent'
type ActiveModal =
  'none' | 'settings' | 'profile' | 'game-options' | 'add' | 'edit' | 'scan' | 'artwork' | 'legal'
type LibraryFilter = 'all' | 'recent' | 'favorites'
type GameCollection = {
  id: string
  name: string
  gameIds: string[]
}

const FILTER_ORDER: LibraryFilter[] = ['all', 'recent', 'favorites']
const PAGE_ORDER: ActivePage[] = ['home', 'library', 'stats', 'profile']
const FAV_STORAGE_KEY = 'sky_launcher_favorites_v1'
const PREFS_STORAGE_KEY = 'sky_launcher_prefs_v1'
const COLLECTION_STORAGE_KEY = 'sky_launcher_collections_v1'

const DEFAULT_PREFS: UiPreferences = {
  layout: 'ps5',
  tileScale: 'standard',
  backdropBlur: 'medium',
  showLegend: true,
  soundEnabled: true
}

function loadPrefs(): UiPreferences {
  try {
    const raw = localStorage.getItem(PREFS_STORAGE_KEY)
    if (!raw) return DEFAULT_PREFS
    return { ...DEFAULT_PREFS, ...JSON.parse(raw) }
  } catch {
    return DEFAULT_PREFS
  }
}

function moveModalFocus(dir: 1 | -1): void {
  const modal = document.querySelector('.modal-backdrop')
  if (!modal) return
  const focusables = Array.from(
    modal.querySelectorAll<HTMLElement>(
      'button:not(:disabled), input:not(:disabled), textarea:not(:disabled), select:not(:disabled), [tabindex]:not([tabindex="-1"])'
    )
  ).filter((el) => el.offsetParent !== null)
  if (focusables.length === 0) return
  const current = document.activeElement as HTMLElement | null
  const idx = current ? focusables.indexOf(current) : -1
  const next = (idx + dir + focusables.length) % focusables.length
  focusables[next]?.focus()
}

function movePageFocus(dir: 1 | -1): void {
  const root = document.querySelector('main')
  if (!root) return
  const focusables = Array.from(
    root.querySelectorAll<HTMLElement>(
      'button:not(:disabled), input:not(:disabled), textarea:not(:disabled), select:not(:disabled), [tabindex]:not([tabindex="-1"])'
    )
  ).filter((el) => el.offsetParent !== null)
  if (focusables.length === 0) return
  const current = document.activeElement as HTMLElement | null
  const idx = current ? focusables.indexOf(current) : -1
  const next = (idx + dir + focusables.length) % focusables.length
  focusables[next]?.focus()
}

function formatElapsedSession(sessionStart?: string, nowMs = Date.now()): string {
  if (!sessionStart) return ''
  const started = Date.parse(sessionStart)
  if (Number.isNaN(started)) return 'Running'
  const diffMs = Math.max(0, nowMs - started)
  const mins = Math.floor(diffMs / 60_000)
  if (mins < 1) return 'Playing · <1m'
  if (mins < 60) return `Playing · ${mins}m`
  const hrs = Math.floor(mins / 60)
  const rem = mins % 60
  return `Playing · ${hrs}h ${rem}m`
}

function loadCollections(): GameCollection[] {
  try {
    const raw = localStorage.getItem(COLLECTION_STORAGE_KEY)
    const parsed = raw ? JSON.parse(raw) : []
    if (!Array.isArray(parsed)) return []
    return parsed
      .filter((c) => c && typeof c.id === 'string' && typeof c.name === 'string')
      .map((c) => ({
        id: c.id,
        name: c.name,
        gameIds: Array.isArray(c.gameIds)
          ? c.gameIds.filter((id: unknown): id is string => typeof id === 'string')
          : []
      }))
  } catch {
    return []
  }
}

function getRibbonMetrics(width: number): {
  activeTile: number
  idleTile: number
  gap: number
} {
  if (width >= 1600) return { activeTile: 132, idleTile: 96, gap: 14 }
  if (width >= 1200) return { activeTile: 110, idleTile: 80, gap: 12 }
  return { activeTile: 96, idleTile: 72, gap: 10 }
}

function formatDuration(totalMs: number): string {
  const mins = Math.floor(totalMs / 60_000)
  if (mins < 1) return 'Less than 1 min'
  if (mins < 60) return `${mins} min`
  const hrs = totalMs / 3_600_000
  return `${hrs.toFixed(1)} hrs`
}

function formatLastPlayed(iso: string): string {
  const date = new Date(iso)
  if (Number.isNaN(date.getTime())) return ''
  const now = new Date()
  const diffDays = Math.floor((now.getTime() - date.getTime()) / 86_400_000)
  if (diffDays <= 0) return 'Today'
  if (diffDays === 1) return 'Yesterday'
  if (diffDays < 7) return `${diffDays} days ago`
  return date.toLocaleDateString()
}

function playUiSound(type: 'move' | 'confirm', enabled: boolean): void {
  if (!enabled || typeof window === 'undefined') return
  if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return
  try {
    const AudioCtx = window.AudioContext
    if (!AudioCtx) return
    const ctx = new AudioCtx()
    const osc = ctx.createOscillator()
    const gain = ctx.createGain()
    osc.type = 'sine'
    const now = ctx.currentTime
    if (type === 'move') {
      osc.frequency.setValueAtTime(520, now)
      osc.frequency.exponentialRampToValueAtTime(340, now + 0.045)
      gain.gain.setValueAtTime(0.035, now)
      gain.gain.exponentialRampToValueAtTime(0.001, now + 0.05)
      osc.connect(gain)
      gain.connect(ctx.destination)
      osc.start(now)
      osc.stop(now + 0.055)
    } else {
      osc.frequency.setValueAtTime(480, now)
      osc.frequency.exponentialRampToValueAtTime(760, now + 0.09)
      gain.gain.setValueAtTime(0.05, now)
      gain.gain.exponentialRampToValueAtTime(0.001, now + 0.11)
      osc.connect(gain)
      gain.connect(ctx.destination)
      osc.start(now)
      osc.stop(now + 0.12)
    }
    osc.onended = () => {
      void ctx.close()
    }
  } catch {
    // Ignore audio errors when autoplay is blocked
  }
}

function loadFavorites(): string[] {
  try {
    const raw = localStorage.getItem(FAV_STORAGE_KEY)
    const parsed = raw ? JSON.parse(raw) : []
    return Array.isArray(parsed) ? parsed.filter((x) => typeof x === 'string') : []
  } catch {
    return []
  }
}

function App(): React.JSX.Element {
  const isElectron = typeof window !== 'undefined' && Boolean(window.api)
  const [status, setStatus] = useState<LibraryStatus | null>(null)
  const [playtime, setPlaytime] = useState<PlaytimeMap>({})
  const [filter, setFilter] = useState<LibraryFilter>('all')
  const [searchOpen, setSearchOpen] = useState(false)
  const [searchQuery, setSearchQuery] = useState('')
  const [favorites, setFavorites] = useState<string[]>(() => loadFavorites())
  const [prefs, setPrefs] = useState<UiPreferences>(() => loadPrefs())
  const [user, setUser] = useState<AuthUser | null>(null)
  const [saveBusy, setSaveBusy] = useState(false)
  const soundEnabled = prefs.soundEnabled

  const [index, setIndex] = useState(0)
  const [launchError, setLaunchError] = useState('')
  const [fetchingArt, setFetchingArt] = useState(false)
  const [launching, setLaunching] = useState(false)
  const [artProgress, setArtProgress] = useState<ArtProgressEvent | null>(null)
  const [updateNotice, setUpdateNotice] = useState<{ version: string; downloaded: boolean } | null>(
    null
  )
  const [gameStats, setGameStats] = useState<PlayStats | null>(null)
  const [activePage, setActivePage] = useState<ActivePage>('home')
  const [playerProfile, setPlayerProfile] = useState<PlayerProfile>({
    gamertag: 'Player',
    tagNumber: '800',
    handle: '',
    presence: 'online',
    bio: '',
    clubs: [],
    socialLinks: []
  })
  const [achievements, setAchievements] = useState<AchievementsSummary | null>(null)
  const [unlockedToast, setUnlockedToast] = useState<AchievementItem | null>(null)
  const [selectedTag, setSelectedTag] = useState('all')
  const [librarySort, setLibrarySort] = useState<LibrarySort>('az')
  const [missingOnly, setMissingOnly] = useState(false)
  const [collections, setCollections] = useState<GameCollection[]>(() => loadCollections())
  const [activeCollection, setActiveCollection] = useState('all')
  const [creatingCollection, setCreatingCollection] = useState(false)
  const [newCollectionName, setNewCollectionName] = useState('')
  const [watchedCandidates, setWatchedCandidates] = useState<ScanCandidate[]>([])
  const [nowMs, setNowMs] = useState(() => Date.now())
  const [onboardingSkipped, setOnboardingSkipped] = useState(false)
  const [smallIcons, setSmallIcons] = useState<Record<string, boolean>>({})
  const [showcaseSmall, setShowcaseSmall] = useState<Record<string, boolean>>({})
  const [activeModal, setActiveModal] = useState<ActiveModal>('none')
  const [confirmRemove, setConfirmRemove] = useState(false)
  const [modalActionIndex, setModalActionIndex] = useState(0)
  const [gamepadConnected, setGamepadConnected] = useState(false)
  const [time, setTime] = useState(() => new Date())
  const [metrics, setMetrics] = useState(() => getRibbonMetrics(window.innerWidth))

  const searchInputRef = useRef<HTMLInputElement>(null)
  const gridRef = useRef<HTMLDivElement>(null)
  const toastTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)

  const allGames = useMemo(() => status?.games ?? [], [status])
  const warnings = status?.warnings ?? []

  const allTags = useMemo(() => {
    const tagSet = new Set<string>()
    for (const g of allGames) {
      for (const tag of g.tags ?? []) tagSet.add(tag)
    }
    return Array.from(tagSet).sort((a, b) => a.localeCompare(b))
  }, [allGames])

  const visibleGames = useMemo(() => {
    let list = allGames
    if (filter === 'favorites') {
      const favSet = new Set(favorites)
      list = list.filter((g) => favSet.has(g.id))
    } else if (filter === 'recent') {
      list = [...list]
        .filter((g) => Boolean(playtime[g.id]?.lastPlayed))
        .sort((a, b) => {
          const ta = Date.parse(playtime[a.id]?.lastPlayed ?? '') || 0
          const tb = Date.parse(playtime[b.id]?.lastPlayed ?? '') || 0
          return tb - ta
        })
    }

    const q = searchQuery.trim().toLowerCase()
    if (q) {
      list = list.filter(
        (g) =>
          g.name.toLowerCase().includes(q) || g.tags?.some((tag) => tag.toLowerCase().includes(q))
      )
    }
    return list
  }, [allGames, filter, favorites, playtime, searchQuery])

  const libraryGames = useMemo(() => {
    let list = visibleGames
    if (selectedTag !== 'all') {
      list = list.filter((g) => g.tags?.includes(selectedTag))
    }
    if (activeCollection !== 'all') {
      const col = collections.find((c) => c.id === activeCollection)
      if (col) {
        list = list.filter((g) => col.gameIds.includes(g.id))
      }
    }
    if (missingOnly) {
      list = list.filter((g) => g.missingTarget)
    }
    if (librarySort === 'az') {
      return [...list].sort((a, b) => a.name.localeCompare(b.name))
    }
    if (librarySort === 'most-played') {
      return [...list].sort(
        (a, b) => (playtime[b.id]?.totalMs ?? 0) - (playtime[a.id]?.totalMs ?? 0)
      )
    }
    return [...list].sort((a, b) => {
      const ta = Date.parse(playtime[a.id]?.lastPlayed ?? '') || 0
      const tb = Date.parse(playtime[b.id]?.lastPlayed ?? '') || 0
      return tb - ta
    })
  }, [visibleGames, selectedTag, activeCollection, collections, missingOnly, librarySort, playtime])

  const clampedIndex = Math.min(index, Math.max(visibleGames.length - 1, 0))

  const latest = useRef({
    games: visibleGames,
    index: clampedIndex,
    activePage,
    activeModal,
    modalActionIndex,
    launchError,
    statusOk: status?.ok ?? true,
    soundEnabled,
    searchOpen,
    layout: prefs.layout
  })
  useEffect(() => {
    latest.current = {
      games: visibleGames,
      index: clampedIndex,
      activePage,
      activeModal,
      modalActionIndex,
      launchError,
      statusOk: status?.ok ?? true,
      soundEnabled,
      searchOpen,
      layout: prefs.layout
    }
  }, [
    visibleGames,
    clampedIndex,
    activePage,
    activeModal,
    modalActionIndex,
    launchError,
    status?.ok,
    soundEnabled,
    searchOpen,
    prefs.layout
  ])

  const getGridColumns = useCallback((): number => {
    const grid = gridRef.current
    if (!grid) return 1
    const cards = Array.from(grid.children) as HTMLElement[]
    if (cards.length < 2) return 1
    const firstTop = cards[0].offsetTop
    let cols = 0
    for (const card of cards) {
      if (card.offsetTop === firstTop) cols += 1
      else break
    }
    return Math.max(cols, 1)
  }, [])

  const busy = useRef(false)

  const refreshPlaytime = useCallback(async () => {
    if (!window.api) return
    try {
      const pt = await window.api.getAllPlaytime()
      setPlaytime(pt)
    } catch {
      // Ignore playtime read errors
    }
  }, [])

  const loadLibrary = useCallback(async (focusGameId?: string) => {
    if (!window.api) {
      setStatus({
        ok: false,
        games: [],
        error:
          'You are viewing the Vite web preview in a browser. Switch to the Sky Launcher Electron desktop window to scan your laptop, open games.json, and launch games.',
        warnings: []
      })
      return
    }
    try {
      const [next, pt] = await Promise.all([
        window.api.getStatus(),
        window.api.getAllPlaytime().catch(() => ({}))
      ])
      setStatus(next)
      setPlaytime(pt)
      if (focusGameId) {
        const found = next.games.findIndex((g) => g.id === focusGameId)
        if (found >= 0) {
          setFilter('all')
          setSearchQuery('')
          setIndex(found)
          return
        }
      }
      setIndex((i) => Math.min(i, Math.max(next.games.length - 1, 0)))
    } catch {
      setStatus({
        ok: false,
        games: [],
        error: 'Could not read your game library. Try reloading or opening games.json.',
        warnings: []
      })
    }
  }, [])

  useEffect(() => {
    let active = true
    let unsub: (() => void) | undefined
    void Promise.all([import('firebase/auth'), import('@lib/firebase')])
      .then(([{ onAuthStateChanged }, { auth }]) => {
        if (!active) return
        unsub = onAuthStateChanged(auth, (fbUser) => {
          setUser(fbUser ? { uid: fbUser.uid, email: fbUser.email ?? '' } : null)
        })
      })
      .catch(() => {
        // Firebase is optional if not configured
      })
    return () => {
      active = false
      unsub?.()
    }
  }, [])

  const refreshAchievements = useCallback(async () => {
    if (!window.api) return
    try {
      const summary = await window.api.getAchievements({ signedIn: Boolean(user) })
      setAchievements(summary)
    } catch {
      // Ignore non-critical achievement errors
    }
  }, [user])

  useEffect(() => {
    if (!window.api) return
    let active = true
    window.api
      .getProfile()
      .then((p) => {
        if (active) setPlayerProfile(p)
      })
      .catch(() => {})
    return () => {
      active = false
    }
  }, [])

  useEffect(() => {
    if (!window.api) return
    let active = true
    window.api
      .getAchievements({ signedIn: Boolean(user) })
      .then((summary) => {
        if (active) setAchievements(summary)
      })
      .catch(() => {})
    return () => {
      active = false
    }
  }, [user, allGames.length, playtime])

  useEffect(() => {
    if (!window.api) return
    const cleanups = [
      window.api.onLibraryChanged(() => {
        void loadLibrary()
      }),
      window.api.onArtProgress((ev) => {
        setArtProgress(ev)
      }),
      window.api.onArtDone(() => {
        setArtProgress(null)
        void loadLibrary()
      }),
      window.api.onPlaytimeUpdated(() => {
        void refreshPlaytime()
      }),
      window.api.onGameCrashed((id) => {
        const crashed = latest.current.games.find((g) => g.id === id)
        setLaunchError(`${crashed ? crashed.name : 'Game'} closed unexpectedly.`)
      }),
      window.api.onUpdateAvailable((info) => {
        setUpdateNotice({ version: info.version, downloaded: false })
      }),
      window.api.onUpdateDownloaded((info) => {
        setUpdateNotice({ version: info.version, downloaded: true })
      }),
      window.api.onAchievementUnlocked((item) => {
        setUnlockedToast(item)
        playUiSound('confirm', latest.current.soundEnabled)
        if (toastTimerRef.current) clearTimeout(toastTimerRef.current)
        toastTimerRef.current = setTimeout(() => setUnlockedToast(null), 5500)
      })
    ]
    return () => {
      for (const unsub of cleanups) unsub()
      if (toastTimerRef.current) clearTimeout(toastTimerRef.current)
    }
  }, [loadLibrary, refreshPlaytime])

  const selectedGameId = visibleGames[clampedIndex]?.id

  useEffect(() => {
    if (
      (activeModal !== 'game-options' && activePage !== 'hub') ||
      !selectedGameId ||
      !window.api
    ) {
      return
    }
    let active = true
    window.api
      .getPlayStats(selectedGameId)
      .then((stats) => {
        if (active) setGameStats(stats)
      })
      .catch(() => {
        if (active) setGameStats(null)
      })
    return () => {
      active = false
    }
  }, [activeModal, activePage, selectedGameId])

  useEffect(() => {
    let active = true
    const fetchInitial = window.api
      ? Promise.all([
          window.api.getStatus(),
          window.api.getAllPlaytime().catch(() => ({}) as PlaytimeMap)
        ])
      : Promise.resolve<[LibraryStatus, PlaytimeMap]>([
          {
            ok: false,
            games: [],
            error:
              'You are viewing the Vite web preview in a browser. Switch to the Sky Launcher Electron desktop window to scan your laptop, open games.json, and launch games.',
            warnings: []
          },
          {}
        ])

    fetchInitial
      .then(([next, pt]) => {
        if (!active) return
        setStatus(next)
        setPlaytime(pt)
        setIndex((i) => Math.min(i, Math.max(next.games.length - 1, 0)))
        if (window.api && next.ok) {
          void window.api
            .scanWatchedFolders()
            .then((found) => {
              if (!active || found.length === 0) return
              setWatchedCandidates(found)
            })
            .catch(() => {})
        }
      })
      .catch(() => {
        if (!active) return
        setStatus({
          ok: false,
          games: [],
          error: 'Could not read your game library. Try reloading or opening games.json.',
          warnings: []
        })
      })

    const onFocus = (): void => {
      void refreshPlaytime()
    }
    const timer = setInterval(() => {
      setTime(new Date())
      setNowMs(Date.now())
    }, 15_000)
    const onResize = (): void => setMetrics(getRibbonMetrics(window.innerWidth))
    window.addEventListener('focus', onFocus)
    window.addEventListener('resize', onResize)
    return () => {
      active = false
      clearInterval(timer)
      window.removeEventListener('focus', onFocus)
      window.removeEventListener('resize', onResize)
    }
  }, [refreshPlaytime, loadLibrary])

  useEffect(() => {
    const syncPads = (): void => {
      const hasPad = navigator.getGamepads().some((p) => Boolean(p))
      setGamepadConnected(hasPad)
    }
    syncPads()
    window.addEventListener('gamepadconnected', syncPads)
    window.addEventListener('gamepaddisconnected', syncPads)
    return () => {
      window.removeEventListener('gamepadconnected', syncPads)
      window.removeEventListener('gamepaddisconnected', syncPads)
    }
  }, [])

  const closeModal = useCallback(() => {
    setActiveModal('none')
    setConfirmRemove(false)
    setGameStats(null)
    setModalActionIndex(0)
  }, [])

  const toggleFavorite = useCallback((id: string) => {
    setFavorites((prev) => {
      const exists = prev.includes(id)
      const next = exists ? prev.filter((item) => item !== id) : [...prev, id]
      try {
        localStorage.setItem(FAV_STORAGE_KEY, JSON.stringify(next))
      } catch {
        // Ignore storage errors
      }
      return next
    })
  }, [])

  const handleBackupSave = useCallback(async () => {
    const game = latest.current.games[latest.current.index]
    if (!game || !window.api) return
    setSaveBusy(true)
    setLaunchError('')
    try {
      const { auth } = await import('@lib/firebase')
      if (!auth.currentUser) {
        setLaunchError('Sign in to back up saves to Firebase Storage.')
        closeModal()
        return
      }
      const idToken = await auth.currentUser.getIdToken()
      const res = await window.api.backupGameSave(game.id, idToken)
      if (!res.ok) setLaunchError(res.error ?? 'Could not back up game save.')
    } catch {
      setLaunchError('Could not back up game save.')
    } finally {
      setSaveBusy(false)
      closeModal()
    }
  }, [closeModal])

  const handleRestoreSave = useCallback(async () => {
    const game = latest.current.games[latest.current.index]
    if (!game || !window.api) return
    setSaveBusy(true)
    setLaunchError('')
    try {
      const { auth } = await import('@lib/firebase')
      if (!auth.currentUser) {
        setLaunchError('Sign in to restore saves from Firebase Storage.')
        closeModal()
        return
      }
      const idToken = await auth.currentUser.getIdToken()
      const res = await window.api.restoreGameSave(game.id, idToken)
      if (!res.ok) setLaunchError(res.error ?? 'Could not restore game save.')
    } catch {
      setLaunchError('Could not restore game save.')
    } finally {
      setSaveBusy(false)
      closeModal()
    }
  }, [closeModal])

  const handleUpdatePrefs = useCallback((patch: Partial<UiPreferences>) => {
    setPrefs((prev) => {
      const next = { ...prev, ...patch }
      try {
        localStorage.setItem(PREFS_STORAGE_KEY, JSON.stringify(next))
      } catch {
        // Ignore storage errors
      }
      return next
    })
  }, [])

  const cycleFilter = useCallback((dir: 1 | -1) => {
    setFilter((prev) => {
      const idx = FILTER_ORDER.indexOf(prev)
      const next = FILTER_ORDER[(idx + dir + FILTER_ORDER.length) % FILTER_ORDER.length]
      return next
    })
    setIndex(0)
    playUiSound('move', latest.current.soundEnabled)
  }, [])

  const cyclePage = useCallback((dir: 1 | -1) => {
    setActivePage((prev) => {
      const currentIdx = PAGE_ORDER.indexOf(prev)
      const baseIdx = currentIdx >= 0 ? currentIdx : 0
      return PAGE_ORDER[(baseIdx + dir + PAGE_ORDER.length) % PAGE_ORDER.length]
    })
    playUiSound('move', latest.current.soundEnabled)
  }, [])

  const saveCollections = useCallback((updater: (prev: GameCollection[]) => GameCollection[]) => {
    setCollections((prev) => {
      const next = updater(prev)
      try {
        localStorage.setItem(COLLECTION_STORAGE_KEY, JSON.stringify(next))
      } catch {
        // Ignore storage errors
      }
      return next
    })
  }, [])

  const handleCreateCollection = useCallback((): void => {
    const trimmed = newCollectionName.trim()
    if (!trimmed) return
    const id = `col-${Date.now()}`
    saveCollections((prev) => [...prev, { id, name: trimmed, gameIds: [] }])
    setActiveCollection(id)
    setNewCollectionName('')
    setCreatingCollection(false)
  }, [newCollectionName, saveCollections])

  const toggleGameInCollection = useCallback(
    (collectionId: string, gameId: string): void => {
      saveCollections((prev) =>
        prev.map((col) => {
          if (col.id !== collectionId) return col
          const has = col.gameIds.includes(gameId)
          return {
            ...col,
            gameIds: has ? col.gameIds.filter((id) => id !== gameId) : [...col.gameIds, gameId]
          }
        })
      )
    },
    [saveCollections]
  )

  const deleteCollection = useCallback(
    (collectionId: string): void => {
      saveCollections((prev) => prev.filter((col) => col.id !== collectionId))
      setActiveCollection((prev) => (prev === collectionId ? 'all' : prev))
    },
    [saveCollections]
  )

  const stopGameById = useCallback(
    async (gameId: string): Promise<void> => {
      if (!window.api) return
      const res = await window.api.stopGame(gameId)
      if (!res.ok) {
        setLaunchError(res.error ?? 'Could not stop running game.')
        return
      }
      setLaunchError('')
      await refreshPlaytime()
    },
    [refreshPlaytime]
  )

  const move = useCallback((dir: number) => {
    const { activeModal: modal, games: list, statusOk, soundEnabled: sfx } = latest.current
    if (modal !== 'none') {
      moveModalFocus(dir > 0 ? 1 : -1)
      return
    }
    if (!statusOk || list.length === 0) {
      setModalActionIndex((prev) => (prev + dir + 2) % 2)
      return
    }
    const last = Math.max(list.length - 1, 0)
    setLaunchError('')
    setIndex((i) => {
      const next = Math.min(Math.max(i + dir, 0), last)
      if (next !== i) playUiSound('move', sfx)
      return next
    })
  }, [])

  const launch = useCallback(async () => {
    const game = latest.current.games[latest.current.index]
    if (!game || busy.current) return
    if (!window.api) {
      setLaunchError('Launching games requires the Sky Launcher Electron desktop window.')
      return
    }
    busy.current = true
    setLaunching(true)
    setLaunchError('')
    playUiSound('confirm', latest.current.soundEnabled)
    try {
      const res = await window.api.launchGame(game.id)
      if (!res.ok) {
        setLaunchError(
          res.error ?? 'Could not start this game. Check its path or URI in games.json.'
        )
      } else {
        void refreshPlaytime()
      }
    } catch {
      setLaunchError('Could not start this game. Check its path or URI in games.json.')
    } finally {
      setTimeout(() => {
        busy.current = false
        setLaunching(false)
      }, 1200)
    }
  }, [refreshPlaytime])

  const fetchSelectedArt = useCallback(async () => {
    const game = latest.current.games[latest.current.index]
    if (!game) return
    if (!window.api) {
      setLaunchError('Fetching SteamGridDB artwork requires the Electron desktop window.')
      closeModal()
      return
    }
    setFetchingArt(true)
    setLaunchError('')
    try {
      const res = await window.api.fetchArt(game.id)
      if (!res.ok) {
        setLaunchError(
          res.error ?? 'Could not fetch artwork. Add a SteamGridDB API key in Settings.'
        )
      } else {
        await loadLibrary(game.id)
      }
    } catch {
      setLaunchError('Could not fetch artwork from SteamGridDB.')
    } finally {
      setFetchingArt(false)
      closeModal()
    }
  }, [closeModal, loadLibrary])

  const revealSelectedGame = useCallback(async () => {
    const game = latest.current.games[latest.current.index]
    if (!game) return
    if (!window.api) {
      setLaunchError('Opening Explorer requires the Sky Launcher Electron desktop window.')
      closeModal()
      return
    }
    setLaunchError('')
    const res = await window.api.revealGame(game.id)
    if (!res.ok) {
      setLaunchError(res.error ?? 'Could not open this game’s folder.')
    }
    closeModal()
  }, [closeModal])

  const removeSelectedGame = useCallback(async () => {
    const game = latest.current.games[latest.current.index]
    if (!game) return
    if (!window.api) {
      setStatus((prev) =>
        prev ? { ...prev, games: prev.games.filter((g) => g.id !== game.id) } : prev
      )
      setIndex((i) => Math.max(0, i - 1))
      closeModal()
      return
    }
    const res = await window.api.removeGame(game.id)
    if (!res.ok) {
      setLaunchError(res.error ?? 'Could not remove this game.')
      closeModal()
      return
    }
    closeModal()
    await loadLibrary()
  }, [closeModal, loadLibrary])

  const openGamesFile = useCallback(async () => {
    if (!window.api) {
      setLaunchError('Opening games.json requires the Sky Launcher Electron desktop window.')
      return
    }
    await window.api.openGamesFile()
  }, [])

  const launchGameById = useCallback(
    async (id: string) => {
      if (busy.current) return
      if (!window.api) {
        setLaunchError('Launching games requires the Sky Launcher Electron desktop window.')
        return
      }
      busy.current = true
      setLaunching(true)
      setLaunchError('')
      playUiSound('confirm', latest.current.soundEnabled)
      try {
        const res = await window.api.launchGame(id)
        if (!res.ok) {
          setLaunchError(
            res.error ?? 'Could not start this game. Check its path or URI in games.json.'
          )
        } else {
          void refreshPlaytime()
        }
      } catch {
        setLaunchError('Could not start this game. Check its path or URI in games.json.')
      } finally {
        setTimeout(() => {
          busy.current = false
          setLaunching(false)
        }, 1200)
      }
    },
    [refreshPlaytime]
  )

  const openGameHub = useCallback(
    (gameId: string) => {
      const idxInAll = allGames.findIndex((g) => g.id === gameId)
      if (idxInAll >= 0) {
        setFilter('all')
        setSearchQuery('')
        setIndex(idxInAll)
      }
      setConfirmRemove(false)
      setActiveModal('none')
      setActivePage('hub')
      playUiSound('confirm', latest.current.soundEnabled)
    },
    [allGames]
  )

  const relocateGameExe = useCallback(
    async (gameId: string) => {
      if (!window.api) return
      const picked = await window.api.pickExe()
      if (!picked) return
      const res = await window.api.editGame(gameId, { exe: picked })
      if (!res.ok) {
        setLaunchError(res.error ?? 'Could not update executable path.')
        return
      }
      setLaunchError('')
      await loadLibrary(gameId)
    },
    [loadLibrary]
  )

  const saveGameNotes = useCallback(
    async (gameId: string, notes: string) => {
      if (!window.api) return
      const res = await window.api.editGame(gameId, { notes })
      if (!res.ok) {
        setLaunchError(res.error ?? 'Could not save notes.')
        return
      }
      await loadLibrary(gameId)
    },
    [loadLibrary]
  )

  const activateModalAction = useCallback(() => {
    if (latest.current.modalActionIndex === 0) {
      void openGamesFile()
    } else {
      void loadLibrary()
    }
  }, [openGamesFile, loadLibrary])

  const handleConfirm = useCallback(() => {
    const { activeModal: modal, activePage: page, statusOk, games: list } = latest.current
    if (modal !== 'none') {
      const active = document.activeElement as HTMLElement | null
      if (active && active.closest('.modal-backdrop')) {
        active.click()
      }
      return
    }
    if (page !== 'home') {
      const active = document.activeElement as HTMLElement | null
      if (active && active.closest('main')) {
        active.click()
      }
      return
    }
    if (!statusOk || list.length === 0) {
      activateModalAction()
      return
    }
    void launch()
  }, [activateModalAction, launch])

  const handleBack = useCallback(() => {
    if (latest.current.activeModal !== 'none') {
      closeModal()
      return
    }
    if (latest.current.searchOpen) {
      setSearchOpen(false)
      setSearchQuery('')
      return
    }
    if (latest.current.launchError) {
      setLaunchError('')
      return
    }
    if (latest.current.activePage !== 'home') {
      setActivePage('home')
    }
  }, [closeModal])

  const toggleOptions = useCallback(() => {
    setConfirmRemove(false)
    setModalActionIndex(0)
    setActiveModal((prev) => {
      if (prev !== 'none') return 'none'
      return latest.current.games.length > 0 ? 'game-options' : 'settings'
    })
  }, [])

  // Keyboard navigation
  useEffect(() => {
    const onKey = (e: KeyboardEvent): void => {
      const target = e.target as HTMLElement | null
      const inInput = target instanceof HTMLInputElement || target instanceof HTMLTextAreaElement

      if (e.key === 'Escape') {
        if (
          latest.current.activeModal !== 'none' ||
          latest.current.searchOpen ||
          latest.current.launchError ||
          latest.current.activePage !== 'home'
        ) {
          e.preventDefault()
          handleBack()
        }
        return
      }

      if (inInput) return

      if (e.key === '/') {
        e.preventDefault()
        setSearchOpen(true)
        setTimeout(() => searchInputRef.current?.focus(), 0)
      } else if (e.key === '[') {
        if (latest.current.activeModal === 'none') {
          e.preventDefault()
          cyclePage(-1)
        }
      } else if (e.key === ']') {
        if (latest.current.activeModal === 'none') {
          e.preventDefault()
          cyclePage(1)
        }
      } else if (e.key === 'ArrowRight') {
        e.preventDefault()
        if (latest.current.activeModal === 'none' && latest.current.activePage !== 'home') {
          movePageFocus(1)
        } else {
          move(1)
        }
      } else if (e.key === 'ArrowLeft') {
        e.preventDefault()
        if (latest.current.activeModal === 'none' && latest.current.activePage !== 'home') {
          movePageFocus(-1)
        } else {
          move(-1)
        }
      } else if (e.key === 'ArrowDown') {
        if (latest.current.activeModal !== 'none') {
          e.preventDefault()
          moveModalFocus(1)
        } else if (latest.current.activePage !== 'home') {
          e.preventDefault()
          movePageFocus(1)
        } else if (latest.current.layout === 'grid') {
          e.preventDefault()
          move(getGridColumns())
        }
      } else if (e.key === 'ArrowUp') {
        if (latest.current.activeModal !== 'none') {
          e.preventDefault()
          moveModalFocus(-1)
        } else if (latest.current.activePage !== 'home') {
          e.preventDefault()
          movePageFocus(-1)
        } else if (latest.current.layout === 'grid') {
          e.preventDefault()
          move(-getGridColumns())
        }
      } else if (e.key === 'q' || e.key === 'Q') {
        if (latest.current.activeModal === 'none') {
          e.preventDefault()
          if (latest.current.activePage === 'home') cycleFilter(-1)
          else cyclePage(-1)
        }
      } else if (e.key === 'e' || e.key === 'E') {
        if (latest.current.activeModal === 'none') {
          e.preventDefault()
          if (latest.current.activePage === 'home') cycleFilter(1)
          else cyclePage(1)
        }
      } else if (e.key === 'Enter') {
        const activeTag = document.activeElement?.tagName
        if (activeTag === 'BUTTON') return
        e.preventDefault()
        handleConfirm()
      } else if (e.key === 'Backspace') {
        handleBack()
      } else if (e.key === 'y' || e.key === 'Y') {
        e.preventDefault()
        toggleOptions()
      } else if (e.key === 'r' || e.key === 'R') {
        e.preventDefault()
        void loadLibrary()
      } else if (e.key === 'f' || e.key === 'F') {
        const g = latest.current.games[latest.current.index]
        if (g) toggleFavorite(g.id)
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [
    move,
    getGridColumns,
    cycleFilter,
    cyclePage,
    handleConfirm,
    handleBack,
    toggleOptions,
    loadLibrary,
    toggleFavorite
  ])

  // Gamepad navigation: D-pad/left stick move, LB/RB switch tabs, A (0) select, B (1) back, Y (3) options
  useEffect(() => {
    let raf = 0
    let lastMove = 0
    let aWasDown = false
    let bWasDown = false
    let yWasDown = false
    let lbWasDown = false
    let rbWasDown = false

    const tick = (now: number): void => {
      const pad = navigator.getGamepads().find((p) => p)
      if (pad) {
        const x = pad.axes[0] ?? 0
        const yAxis = pad.axes[1] ?? 0
        const left = pad.buttons[14]?.pressed || x < -0.5
        const right = pad.buttons[15]?.pressed || x > 0.5
        const up = pad.buttons[12]?.pressed || yAxis < -0.5
        const down = pad.buttons[13]?.pressed || yAxis > 0.5

        if (latest.current.activeModal !== 'none') {
          if ((up || down || left || right) && now - lastMove > 180) {
            moveModalFocus(up || left ? -1 : 1)
            lastMove = now
          }
        } else if (latest.current.activePage !== 'home') {
          if ((up || down || left || right) && now - lastMove > 180) {
            movePageFocus(up || left ? -1 : 1)
            lastMove = now
          }
        } else if ((left || right) && now - lastMove > 180) {
          move(left ? -1 : 1)
          lastMove = now
        } else if ((up || down) && latest.current.layout === 'grid' && now - lastMove > 180) {
          move(up ? -getGridColumns() : getGridColumns())
          lastMove = now
        }

        const lb = pad.buttons[4]?.pressed ?? false
        if (lb && !lbWasDown && latest.current.activeModal === 'none') {
          if (latest.current.activePage === 'home') cycleFilter(-1)
          else cyclePage(-1)
        }
        lbWasDown = lb

        const rb = pad.buttons[5]?.pressed ?? false
        if (rb && !rbWasDown && latest.current.activeModal === 'none') {
          if (latest.current.activePage === 'home') cycleFilter(1)
          else cyclePage(1)
        }
        rbWasDown = rb

        const a = pad.buttons[0]?.pressed ?? false
        if (a && !aWasDown) handleConfirm()
        aWasDown = a

        const b = pad.buttons[1]?.pressed ?? false
        if (b && !bWasDown) handleBack()
        bWasDown = b

        const y = pad.buttons[3]?.pressed ?? false
        if (y && !yWasDown) toggleOptions()
        yWasDown = y
      }
      raf = requestAnimationFrame(tick)
    }

    raf = requestAnimationFrame(tick)
    return () => cancelAnimationFrame(raf)
  }, [move, getGridColumns, cycleFilter, cyclePage, handleConfirm, handleBack, toggleOptions])

  const game = visibleGames[clampedIndex]
  const backdropArt = game?.hero ?? game?.cover
  const gamePlayRecord = game ? playtime[game.id] : undefined
  const isFavorite = game ? favorites.includes(game.id) : false
  const accent = game?.color ?? game?.autoColor ?? '#2f6bff'
  const clock = time.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', hour12: false })
  const isErrorState = status !== null && !status.ok
  const isEmptyLibrary = status !== null && status.ok && allGames.length === 0
  const isEmptyFiltered =
    status !== null && status.ok && allGames.length > 0 && visibleGames.length === 0
  const scaleMultiplier =
    prefs.tileScale === 'compact' ? 0.86 : prefs.tileScale === 'large' ? 1.15 : 1
  const scaledActive = Math.round(metrics.activeTile * scaleMultiplier)
  const scaledIdle = Math.round(metrics.idleTile * scaleMultiplier)
  const blurPx =
    prefs.backdropBlur === 'low' ? '24px' : prefs.backdropBlur === 'high' ? '84px' : '56px'
  const ribbonShift = clampedIndex * (scaledIdle + metrics.gap)

  return (
    <div
      className="app"
      style={{
        ['--accent' as string]: accent,
        ['--tile-active' as string]: `${scaledActive}px`,
        ['--tile-idle' as string]: `${scaledIdle}px`,
        ['--tile-gap' as string]: `${metrics.gap}px`,
        ['--cover-blur' as string]: blurPx
      }}
    >
      {/* Full-bleed atmospheric backdrop (prefers wide hero art) */}
      <div
        key={game?.id ?? 'none'}
        className={`backdrop ${backdropArt ? (game?.hero ? 'has-hero' : 'has-cover') : ''}`}
        style={backdropArt ? { backgroundImage: `url("${backdropArt}")` } : undefined}
      />
      <div className="backdrop-vignette" />
      <div className="accent-glow" />

      {/* PS5-style Top Bar */}
      <header className="topbar">
        <nav className="nav-tabs" aria-label="Main navigation">
          <button
            type="button"
            className={`nav-tab-btn ${activePage === 'home' || activePage === 'hub' ? 'active' : ''}`}
            onClick={() => setActivePage('home')}
          >
            Home
          </button>
          <button
            type="button"
            className={`nav-tab-btn ${activePage === 'library' ? 'active' : ''}`}
            onClick={() => setActivePage('library')}
          >
            Library
          </button>
          <button
            type="button"
            className={`nav-tab-btn ${activePage === 'stats' ? 'active' : ''}`}
            onClick={() => setActivePage('stats')}
          >
            Activity
          </button>
          <span className="nav-count">
            {allGames.length} {allGames.length === 1 ? 'title' : 'titles'}
          </span>
        </nav>

        <div className="status-group">
          {searchOpen ? (
            <div className="search-bar">
              <input
                ref={searchInputRef}
                type="text"
                className="search-input"
                value={searchQuery}
                onChange={(e) => {
                  setSearchQuery(e.target.value)
                  setIndex(0)
                }}
                placeholder="Search games..."
                aria-label="Search games"
              />
              <button
                type="button"
                className="inline-link"
                onClick={() => {
                  setSearchOpen(false)
                  setSearchQuery('')
                }}
              >
                Clear
              </button>
            </div>
          ) : (
            <button
              type="button"
              className="icon-btn"
              onClick={() => {
                setSearchOpen(true)
                setTimeout(() => searchInputRef.current?.focus(), 0)
              }}
              title="Search games (/)"
              aria-label="Search games"
            >
              <svg width="17" height="17" viewBox="0 0 24 24" fill="none" aria-hidden="true">
                <circle cx="11" cy="11" r="7" stroke="currentColor" strokeWidth="1.9" />
                <path
                  d="m20 20-3.5-3.5"
                  stroke="currentColor"
                  strokeWidth="1.9"
                  strokeLinecap="round"
                />
              </svg>
            </button>
          )}

          {artProgress && artProgress.total > 0 && (
            <span className="art-progress-pill" title="Downloading SteamGridDB artwork">
              Art {artProgress.done}/{artProgress.total}
            </span>
          )}

          {watchedCandidates.length > 0 && (
            <button
              type="button"
              className="new-games-pill"
              onClick={() => {
                void (async () => {
                  if (!window.api) return
                  const toAdd = [...watchedCandidates]
                  setWatchedCandidates([])
                  for (const c of toAdd) {
                    await window.api.addGame({ name: c.name, exe: c.exe, uri: c.uri })
                  }
                  await loadLibrary()
                  setActivePage('library')
                })()
              }}
              title="Click to import games found in your watched folders"
            >
              +{watchedCandidates.length} new
            </button>
          )}

          {updateNotice &&
            (updateNotice.downloaded ? (
              <button
                type="button"
                className="update-pill ready"
                onClick={() => void window.api?.installUpdate()}
                title="Install downloaded update and restart"
              >
                Restart to update v{updateNotice.version}
              </button>
            ) : (
              <span className="update-pill" title="Downloading application update">
                Updating v{updateNotice.version}...
              </span>
            ))}

          {warnings.length > 0 && (
            <button
              type="button"
              className="warning-chip"
              onClick={() => setActiveModal('settings')}
              title="View skipped entries from games.json"
            >
              <span className="warning-dot" />
              {warnings.length} {warnings.length === 1 ? 'warning' : 'warnings'}
            </button>
          )}

          <button type="button" className="top-action-btn" onClick={() => setActiveModal('scan')}>
            Scan PC
          </button>

          <button type="button" className="top-action-btn" onClick={() => setActiveModal('add')}>
            + Add game
          </button>

          {gamepadConnected && (
            <span className="icon-pill" title="Controller connected" aria-label="Controller ready">
              <svg width="18" height="18" viewBox="0 0 24 24" fill="none" aria-hidden="true">
                <path
                  d="M6.5 8.5h11a3.5 3.5 0 0 1 3.4 4.3l-.9 3.8a2.3 2.3 0 0 1-4.1.8l-1.5-2h-4.8l-1.5 2a2.3 2.3 0 0 1-4.1-.8l-.9-3.8A3.5 3.5 0 0 1 6.5 8.5Z"
                  stroke="currentColor"
                  strokeWidth="1.8"
                />
                <path
                  d="M8 11.5v3M6.5 13h3M15.5 12h.01M17.5 13.5h.01"
                  stroke="currentColor"
                  strokeWidth="1.8"
                  strokeLinecap="round"
                />
              </svg>
            </span>
          )}

          <button
            type="button"
            className="icon-btn"
            onClick={() => void loadLibrary()}
            title="Reload library (R)"
            aria-label="Reload library"
          >
            <svg width="18" height="18" viewBox="0 0 24 24" fill="none" aria-hidden="true">
              <path
                d="M20 12a8 8 0 1 1-2.34-5.66M20 4v5h-5"
                stroke="currentColor"
                strokeWidth="1.8"
                strokeLinecap="round"
                strokeLinejoin="round"
              />
            </svg>
          </button>

          <button
            type="button"
            className="icon-btn"
            onClick={() => setActiveModal('settings')}
            title="Settings & Library"
            aria-label="Settings and library"
          >
            <svg width="18" height="18" viewBox="0 0 24 24" fill="none" aria-hidden="true">
              <circle cx="12" cy="12" r="3" stroke="currentColor" strokeWidth="1.8" />
              <path
                d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 1 1-4 0v-.09a1.65 1.65 0 0 0-1-1.51 1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 1 1 0-4h.09a1.65 1.65 0 0 0 1.51-1 1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 1 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 1 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1Z"
                stroke="currentColor"
                strokeWidth="1.6"
              />
            </svg>
          </button>

          <button
            type="button"
            className={`profile-pill ${user ? 'signed-in' : ''} ${activePage === 'profile' ? 'is-active' : ''}`}
            onClick={() => setActivePage((prev) => (prev === 'profile' ? 'home' : 'profile'))}
            title={`${playerProfile.gamertag} #${playerProfile.tagNumber}${user ? ` — ${user.email}` : ''}`}
            aria-label="Player profile and achievements"
          >
            <span className="profile-pill-avatar-wrap">
              {playerProfile.avatarDataUrl ? (
                <img src={playerProfile.avatarDataUrl} alt="" className="profile-pill-avatar" />
              ) : (
                <span className="profile-pill-avatar-fallback" aria-hidden="true">
                  {(playerProfile.gamertag.trim()[0] || 'P').toUpperCase()}
                </span>
              )}
              <span
                className={`profile-pill-dot ${playerProfile.presence === 'offline' ? 'offline' : ''}`}
              />
            </span>
            <span className="profile-pill-name">{playerProfile.gamertag}</span>
          </button>

          <span className="topbar-divider" aria-hidden="true" />

          <span className="clock">{clock}</span>
        </div>
      </header>

      {status === null ? (
        <main className="ps5-stage skeleton-stage" aria-busy="true" aria-label="Loading library">
          <section className="ribbon-section">
            <div className="ribbon-track">
              <div className="skeleton-tile active" />
              <div className="skeleton-tile" />
              <div className="skeleton-tile" />
              <div className="skeleton-tile" />
              <div className="skeleton-tile" />
            </div>
            <div className="ribbon-caption">
              <div className="skeleton-line skeleton-caption" />
            </div>
          </section>

          <section className="hero-hub">
            <div className="skeleton-line skeleton-title" />
            <div className="skeleton-line skeleton-subtitle" />
            <div className="hero-actions">
              <div className="skeleton-pill" />
              <div className="skeleton-circle" />
            </div>
          </section>
        </main>
      ) : status.isFirstRun && !onboardingSkipped && !isErrorState ? (
        <OnboardingView
          onDone={async () => {
            setOnboardingSkipped(true)
            await loadLibrary()
          }}
          onOpenManualAdd={() => {
            setOnboardingSkipped(true)
            setActiveModal('add')
          }}
        />
      ) : activePage === 'profile' ? (
        <PlayerProfileView
          profile={playerProfile}
          user={user}
          games={allGames}
          playtime={playtime}
          achievements={achievements}
          onBack={() => setActivePage('home')}
          onOpenSettings={() => setActiveModal('settings')}
          onOpenAccountModal={() => setActiveModal('profile')}
          onSelectGame={openGameHub}
          onProfileUpdated={(next) => setPlayerProfile(next)}
          onRefreshAchievements={refreshAchievements}
          onReloadLibrary={() => loadLibrary()}
        />
      ) : activePage === 'hub' && game ? (
        <GameHubView
          key={game.id}
          game={game}
          playRecord={gamePlayRecord}
          stats={gameStats}
          liveSessionLabel={formatElapsedSession(gamePlayRecord?.sessionStart, nowMs)}
          isFavorite={isFavorite}
          launching={launching}
          fetchingArt={fetchingArt}
          saveBusy={saveBusy}
          onBack={() => setActivePage('home')}
          onLaunch={() => launch()}
          onStopGame={() => stopGameById(game.id)}
          onToggleFavorite={() => toggleFavorite(game.id)}
          onFetchArt={() => fetchSelectedArt()}
          onOpenArtworkPicker={() => setActiveModal('artwork')}
          onRevealGame={() => revealSelectedGame()}
          onEditGame={() => setActiveModal('edit')}
          onRelocateExe={() => relocateGameExe(game.id)}
          onSaveNotes={(nextNotes) => saveGameNotes(game.id, nextNotes)}
          onBackupSave={() => handleBackupSave()}
          onRestoreSave={() => handleRestoreSave()}
          onRemoveGame={async () => {
            await removeSelectedGame()
            setActivePage('home')
          }}
        />
      ) : activePage === 'stats' ? (
        <StatsView
          games={allGames}
          playtime={playtime}
          onSelectGame={openGameHub}
          onRelocateExe={relocateGameExe}
          onOpenScan={() => setActiveModal('scan')}
          onFetchMissingArt={async () => {
            if (window.api) await window.api.fetchArtAll()
          }}
          onLibraryChanged={() => loadLibrary()}
        />
      ) : activePage === 'library' ? (
        <main className="library-stage" aria-label="Full game library">
          <div className="library-controls">
            <div className="library-filter-pills">
              {(['all', 'recent', 'favorites'] as LibraryFilter[]).map((f) => (
                <button
                  key={f}
                  type="button"
                  className={`seg-btn ${filter === f ? 'active' : ''}`}
                  onClick={() => {
                    setFilter(f)
                    setIndex(0)
                  }}
                >
                  {f === 'all' ? 'All games' : f === 'recent' ? 'Recent' : 'Favourites'}
                </button>
              ))}
              {allGames.some((g) => g.missingTarget) && (
                <button
                  type="button"
                  className={`seg-btn ${missingOnly ? 'active' : ''}`}
                  onClick={() => setMissingOnly((prev) => !prev)}
                >
                  Missing .exe
                </button>
              )}
            </div>

            <div className="library-selects">
              {allTags.length > 0 && (
                <select
                  className="library-select"
                  aria-label="Filter by tag"
                  value={selectedTag}
                  onChange={(e) => setSelectedTag(e.target.value)}
                >
                  <option value="all">All tags</option>
                  {allTags.map((t) => (
                    <option key={t} value={t}>
                      {t}
                    </option>
                  ))}
                </select>
              )}
              <select
                className="library-select"
                aria-label="Sort games"
                value={librarySort}
                onChange={(e) => setLibrarySort(e.target.value as LibrarySort)}
              >
                <option value="az">Sort: A–Z</option>
                <option value="most-played">Sort: Most played</option>
                <option value="recent">Sort: Recently played</option>
              </select>
            </div>
          </div>

          <div className="collection-bar">
            <button
              type="button"
              className={`seg-btn ${activeCollection === 'all' ? 'active' : ''}`}
              onClick={() => setActiveCollection('all')}
            >
              All collections
            </button>
            {collections.map((col) => (
              <div key={col.id} className="collection-chip-wrap">
                <button
                  type="button"
                  className={`seg-btn ${activeCollection === col.id ? 'active' : ''}`}
                  onClick={() => setActiveCollection(col.id)}
                >
                  {col.name} ({col.gameIds.length})
                </button>
                <button
                  type="button"
                  className="collection-del-btn"
                  aria-label={`Delete collection ${col.name}`}
                  onClick={() => deleteCollection(col.id)}
                >
                  ×
                </button>
              </div>
            ))}
            {creatingCollection ? (
              <form
                className="collection-new-form"
                onSubmit={(e) => {
                  e.preventDefault()
                  handleCreateCollection()
                }}
              >
                <input
                  type="text"
                  className="search-input"
                  value={newCollectionName}
                  onChange={(e) => setNewCollectionName(e.target.value)}
                  placeholder="Collection name..."
                  maxLength={32}
                  autoFocus
                />
                <button type="submit" className="btn btn-primary btn-sm">
                  Add
                </button>
                <button
                  type="button"
                  className="btn btn-secondary btn-sm"
                  onClick={() => {
                    setCreatingCollection(false)
                    setNewCollectionName('')
                  }}
                >
                  Cancel
                </button>
              </form>
            ) : (
              <button type="button" className="seg-btn" onClick={() => setCreatingCollection(true)}>
                + New collection
              </button>
            )}
          </div>

          {libraryGames.length === 0 ? (
            <div className="state-card library-empty-card">
              <span className="state-badge">No matches</span>
              <h1>No games match these filters</h1>
              <p className="state-copy">
                Reset the active filter or search query to see your full library.
              </p>
              <div className="action-row">
                <button
                  type="button"
                  className="btn btn-primary"
                  onClick={() => {
                    setFilter('all')
                    setSelectedTag('all')
                    setMissingOnly(false)
                    setSearchQuery('')
                    setSearchOpen(false)
                  }}
                >
                  Reset filters
                </button>
              </div>
            </div>
          ) : (
            <div className="library-grid">
              {libraryGames.map((g) => {
                const rec = playtime[g.id]
                return (
                  <article key={g.id} className="library-card">
                    <button
                      type="button"
                      className="library-card-hit"
                      onClick={() => openGameHub(g.id)}
                    >
                      <div
                        className={`library-card-art ${smallIcons[g.id] ? 'is-small-icon' : ''}`}
                        style={{ ['--tile-accent' as string]: g.color ?? g.autoColor ?? '#2f6bff' }}
                      >
                        {g.cover ? (
                          <img src={g.cover} alt={g.name} draggable={false} />
                        ) : (
                          <div
                            className="tile-fallback"
                            style={{ ['--tile-accent' as string]: g.color ?? '#2f6bff' }}
                          >
                            <svg
                              width="34"
                              height="34"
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
                      <div className="library-card-info">
                        <h3 className="library-card-title">{g.name}</h3>
                        <p className="library-card-sub">
                          {rec ? `${formatDuration(rec.totalMs)} played` : 'Not played yet'}
                        </p>
                      </div>
                    </button>
                    <div className="library-card-foot">
                      {g.missingTarget ? (
                        <button
                          type="button"
                          className="btn btn-secondary library-mini-btn"
                          onClick={() => void relocateGameExe(g.id)}
                        >
                          Relocate .exe
                        </button>
                      ) : (
                        <button
                          type="button"
                          className="btn btn-primary library-mini-btn"
                          disabled={launching}
                          onClick={() => void launchGameById(g.id)}
                        >
                          Play
                        </button>
                      )}
                      {favorites.includes(g.id) && <span className="tag-chip">Fav</span>}
                      {collections.length > 0 && (
                        <select
                          className="library-select collection-card-select"
                          aria-label={`Add ${g.name} to collection`}
                          value=""
                          onChange={(e) => {
                            if (e.target.value) toggleGameInCollection(e.target.value, g.id)
                          }}
                        >
                          <option value="">+ Collection</option>
                          {collections.map((col) => {
                            const member = col.gameIds.includes(g.id)
                            return (
                              <option key={col.id} value={col.id}>
                                {member ? `✓ ${col.name}` : col.name}
                              </option>
                            )
                          })}
                        </select>
                      )}
                    </div>
                  </article>
                )
              })}
            </div>
          )}
        </main>
      ) : isErrorState ? (
        <main className="center-panel" role="alert">
          <div className={`state-card ${isElectron ? 'state-card-error' : ''}`}>
            <span className="state-badge">
              {isElectron ? 'games.json could not be read' : 'Browser preview mode'}
            </span>
            <h1>
              {isElectron
                ? 'Your library file has a syntax error'
                : 'Open the Electron desktop window for full features'}
            </h1>
            <p className="state-copy">
              {status.error ?? 'Open games.json to fix the formatting, then reload your library.'}
            </p>
            <div className="action-row">
              {isElectron && (
                <>
                  <button
                    type="button"
                    className={`btn btn-primary ${modalActionIndex === 0 ? 'focused' : ''}`}
                    onClick={() => void openGamesFile()}
                  >
                    Open games.json
                  </button>
                  <button
                    type="button"
                    className={`btn btn-secondary ${modalActionIndex === 1 ? 'focused' : ''}`}
                    onClick={() => void loadLibrary()}
                  >
                    Reload library
                  </button>
                </>
              )}
            </div>
          </div>
        </main>
      ) : isEmptyLibrary ? (
        <main className="center-panel">
          <div className="state-card">
            <span className="state-badge">Empty library</span>
            <h1>No playable games yet</h1>
            <p className="state-copy">
              {warnings.length > 0
                ? 'All entries in games.json were skipped because of invalid paths or URIs. Scan your PC, add a game, or open games.json.'
                : 'Scan your PC for installed games or add a game executable directly.'}
            </p>
            <div className="action-row">
              <button
                type="button"
                className="btn btn-primary"
                onClick={() => setActiveModal('scan')}
              >
                Scan PC for games
              </button>
              <button
                type="button"
                className="btn btn-secondary"
                onClick={() => setActiveModal('add')}
              >
                + Add game
              </button>
              <button
                type="button"
                className="btn btn-secondary"
                onClick={() => void openGamesFile()}
              >
                Open games.json
              </button>
            </div>
          </div>
        </main>
      ) : isEmptyFiltered ? (
        <main className="center-panel">
          <div className="state-card">
            <span className="state-badge">No matches</span>
            <h1>No games match this filter</h1>
            <p className="state-copy">
              {filter === 'favorites'
                ? 'Press F or open Game Options to mark a game as a favourite.'
                : filter === 'recent'
                  ? 'Launch a game to see it in your Recently Played list.'
                  : 'Clear your search query to see all games in your library.'}
            </p>
            <div className="action-row">
              <button
                type="button"
                className="btn btn-primary"
                onClick={() => {
                  setFilter('all')
                  setSearchQuery('')
                  setSearchOpen(false)
                }}
              >
                Show all games
              </button>
            </div>
          </div>
        </main>
      ) : prefs.layout === 'grid' ? (
        <main className="grid-stage">
          <div ref={gridRef} className="grid-cards">
            {visibleGames.map((g, i) => {
              const isActive = i === clampedIndex
              return (
                <button
                  key={g.id}
                  type="button"
                  className={`grid-card ${isActive ? 'active' : ''}`}
                  onClick={() => {
                    if (isActive) {
                      void launch()
                    } else {
                      playUiSound('move', soundEnabled)
                      setIndex(i)
                    }
                  }}
                  aria-label={g.name}
                  aria-pressed={isActive}
                >
                  <div
                    className={`ribbon-tile-inner ${smallIcons[g.id] ? 'is-small-icon' : ''}`}
                    style={{ ['--tile-accent' as string]: g.color ?? '#2f6bff' }}
                  >
                    {g.cover ? (
                      <img
                        src={g.cover}
                        alt={g.name}
                        draggable={false}
                        onLoad={(e) => {
                          const img = e.currentTarget
                          const isSmall =
                            img.naturalWidth > 0 &&
                            img.naturalWidth <= 96 &&
                            img.naturalHeight <= 96
                          setSmallIcons((prev) =>
                            prev[g.id] === isSmall ? prev : { ...prev, [g.id]: isSmall }
                          )
                        }}
                      />
                    ) : (
                      <div
                        className="tile-fallback"
                        style={{ ['--tile-accent' as string]: g.color ?? '#2f6bff' }}
                      >
                        <svg
                          width="34"
                          height="34"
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
                  <span className="grid-card-title">{g.name}</span>
                </button>
              )
            })}
          </div>

          <section className="grid-footer-bar">
            <div className="grid-footer-info">
              <div className="hero-status-row">
                {gamePlayRecord?.sessionStart && (
                  <span className="running-pill">
                    <span className="running-dot" />
                    Running
                  </span>
                )}
                {game?.missingTarget && (
                  <button
                    type="button"
                    className="missing-badge"
                    onClick={() => game && void relocateGameExe(game.id)}
                  >
                    Missing .exe · Relocate
                  </button>
                )}
                {filter !== 'all' && (
                  <button
                    type="button"
                    className="filter-active-chip"
                    onClick={() => {
                      setFilter('all')
                      setIndex(0)
                    }}
                    title="Click to show all games"
                  >
                    Filter: {filter === 'recent' ? 'Recent' : 'Favourites'} ×
                  </button>
                )}
              </div>
              <h1 className="grid-hero-title">{game?.name}</h1>
              {launchError ? (
                <div className="error-banner" role="alert">
                  <span>{launchError}</span>
                </div>
              ) : (
                <p className="hero-subtitle">
                  {gamePlayRecord
                    ? `${formatDuration(gamePlayRecord.totalMs)} played · Last played ${formatLastPlayed(gamePlayRecord.lastPlayed)}`
                    : 'Press Enter or A to start'}
                </p>
              )}
              {game?.tags && game.tags.length > 0 && (
                <div className="hero-tags">
                  {game.tags.map((tag) => (
                    <span key={tag} className="tag-chip">
                      {tag}
                    </span>
                  ))}
                </div>
              )}
            </div>
            <div className="hero-actions">
              <button
                type="button"
                className="play-pill"
                onClick={() => void launch()}
                disabled={launching}
              >
                {launching ? 'Starting...' : 'Play'}
              </button>
              <button
                type="button"
                className="btn btn-secondary"
                onClick={() => {
                  if (game) openGameHub(game.id)
                }}
              >
                Details
              </button>
              <button
                type="button"
                className="more-circle"
                onClick={() => {
                  setConfirmRemove(false)
                  setActiveModal('game-options')
                }}
                title="Game options (Y)"
                aria-label="Game options"
              >
                •••
              </button>
            </div>
          </section>
        </main>
      ) : (
        <main className="ps5-stage">
          {/* Upper-Left PS5 Game Ribbon */}
          <section className="ribbon-section" aria-label="Game library">
            <div className="ribbon-viewport">
              <div className="ribbon-track" style={{ transform: `translateX(-${ribbonShift}px)` }}>
                {visibleGames.map((g, i) => {
                  const isActive = i === clampedIndex
                  return (
                    <button
                      key={g.id}
                      type="button"
                      className={`ribbon-tile ${isActive ? 'active' : ''}`}
                      onClick={() => {
                        if (isActive) {
                          void launch()
                        } else {
                          playUiSound('move', soundEnabled)
                          setIndex(i)
                        }
                      }}
                      aria-label={g.name}
                      aria-pressed={isActive}
                    >
                      <div
                        className={`ribbon-tile-inner ${smallIcons[g.id] ? 'is-small-icon' : ''}`}
                        style={{ ['--tile-accent' as string]: g.color ?? '#2f6bff' }}
                      >
                        {g.cover ? (
                          <img
                            src={g.cover}
                            alt={g.name}
                            draggable={false}
                            onLoad={(e) => {
                              const img = e.currentTarget
                              const isSmall =
                                img.naturalWidth > 0 &&
                                img.naturalWidth <= 96 &&
                                img.naturalHeight <= 96
                              setSmallIcons((prev) =>
                                prev[g.id] === isSmall ? prev : { ...prev, [g.id]: isSmall }
                              )
                            }}
                          />
                        ) : (
                          <div
                            className="tile-fallback"
                            style={{ ['--tile-accent' as string]: g.color ?? '#2f6bff' }}
                          >
                            <svg
                              width="34"
                              height="34"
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
                    </button>
                  )
                })}

                <button
                  type="button"
                  className="ribbon-tile library-tile"
                  onClick={() => setActiveModal('scan')}
                  title="Scan laptop for games"
                  aria-label="Scan laptop for games"
                >
                  <div className="ribbon-tile-inner library-tile-inner">
                    <svg width="32" height="32" viewBox="0 0 24 24" fill="none" aria-hidden="true">
                      <rect x="3" y="3" width="6" height="6" rx="1.5" fill="currentColor" />
                      <rect x="11" y="3" width="6" height="6" rx="1.5" fill="currentColor" />
                      <rect x="3" y="11" width="6" height="6" rx="1.5" fill="currentColor" />
                      <path
                        d="M12.5 14.5h6a2 2 0 0 1 1.9 2.5l-.4 1.6a1.4 1.4 0 0 1-2.5.4l-.8-1h-2.4l-.8 1a1.4 1.4 0 0 1-2.5-.4l-.4-1.6a2 2 0 0 1 1.9-2.5Z"
                        fill="currentColor"
                      />
                    </svg>
                  </div>
                </button>
              </div>
            </div>

            <div className="ribbon-caption">
              <span className="ribbon-game-name">{game?.name}</span>
            </div>
          </section>

          {/* Lower-Left Hero Title & Play Hub + Right-Side Artwork Showcase */}
          <div className="hero-stage-row">
            <section className="hero-hub">
              <div className="hero-status-row">
                {gamePlayRecord?.sessionStart && (
                  <span className="running-pill">
                    <span className="running-dot" />
                    {formatElapsedSession(gamePlayRecord.sessionStart, nowMs)}
                  </span>
                )}
                {game?.missingTarget && (
                  <button
                    type="button"
                    className="missing-badge"
                    onClick={() => game && void relocateGameExe(game.id)}
                  >
                    Missing .exe · Relocate
                  </button>
                )}
                {filter !== 'all' && (
                  <button
                    type="button"
                    className="filter-active-chip"
                    onClick={() => {
                      setFilter('all')
                      setIndex(0)
                    }}
                    title="Click to show all games"
                  >
                    Filter: {filter === 'recent' ? 'Recent' : 'Favourites'} ×
                  </button>
                )}
              </div>
              {game?.logo ? (
                <>
                  <img
                    src={game.logo}
                    alt={game.name}
                    className="hero-logo-img"
                    draggable={false}
                  />
                  <h1 className="sr-only">{game.name}</h1>
                </>
              ) : (
                <h1 className="hero-title">{game?.name}</h1>
              )}

              {launchError ? (
                <div className="error-banner" role="alert">
                  <span>{launchError}</span>
                  <button
                    type="button"
                    className="inline-link"
                    onClick={() => void openGamesFile()}
                  >
                    Open games.json
                  </button>
                </div>
              ) : (
                <p className="hero-subtitle">
                  {gamePlayRecord
                    ? `${formatDuration(gamePlayRecord.totalMs)} played · Last played ${formatLastPlayed(gamePlayRecord.lastPlayed)}`
                    : 'Press Enter or A to start'}
                  {isFavorite ? ' · Favourite' : ''}
                </p>
              )}

              {game?.tags && game.tags.length > 0 && (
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
                  onClick={() => void launch()}
                  disabled={launching}
                >
                  {launching ? 'Starting...' : gamePlayRecord?.sessionStart ? 'Launch' : 'Play'}
                </button>
                {gamePlayRecord?.sessionStart && game && (
                  <button
                    type="button"
                    className="stop-pill"
                    onClick={() => void stopGameById(game.id)}
                  >
                    Stop
                  </button>
                )}
                <button
                  type="button"
                  className="btn btn-secondary"
                  onClick={() => {
                    if (game) openGameHub(game.id)
                  }}
                >
                  Details
                </button>
                <button
                  type="button"
                  className="more-circle"
                  onClick={() => {
                    setConfirmRemove(false)
                    setActiveModal('game-options')
                  }}
                  title="Game options (Y)"
                  aria-label="Game options"
                >
                  •••
                </button>
              </div>
            </section>

            {game && (
              <aside
                className={`hero-art-showcase ${
                  backdropArt && showcaseSmall[game.id] ? 'is-emblem' : ''
                } ${!backdropArt ? 'is-empty' : ''}`}
                aria-label={`${game.name} artwork showcase`}
              >
                {backdropArt ? (
                  <img
                    key={game.id}
                    src={backdropArt}
                    alt={`${game.name} artwork`}
                    draggable={false}
                    onLoad={(e) => {
                      const img = e.currentTarget
                      const isSmall =
                        img.naturalWidth > 0 && img.naturalWidth <= 280 && img.naturalHeight <= 280
                      setShowcaseSmall((prev) =>
                        prev[game.id] === isSmall ? prev : { ...prev, [game.id]: isSmall }
                      )
                    }}
                  />
                ) : (
                  <div className="showcase-fallback">
                    <svg
                      width="52"
                      height="52"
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

                <button
                  type="button"
                  className="showcase-edit-btn"
                  onClick={() => setActiveModal('artwork')}
                  title="Browse covers, heroes & logos or pick an image from PC"
                >
                  {backdropArt ? 'Change art' : 'Choose art'}
                </button>
              </aside>
            )}
          </div>
        </main>
      )}

      {/* Subtle Bottom Controls Legend */}
      {prefs.showLegend && (
        <footer className="legend">
          <span>
            <kbd>←</kbd> <kbd>→</kbd> / D-pad Move
          </span>
          <span>
            <kbd>Enter</kbd> / <kbd>A</kbd> Play
          </span>
          <span>
            <kbd>Y</kbd> Options
          </span>
          <span>
            <kbd>F</kbd> Favourite
          </span>
          <span>
            <kbd>/</kbd> Search
          </span>
          <span>
            <kbd>Q</kbd> / <kbd>E</kbd> · LB / RB Tabs
          </span>
          <span>
            <kbd>F11</kbd> Fullscreen
          </span>
        </footer>
      )}

      {/* Game Options Modal (Y / •••) */}
      {activeModal === 'game-options' && game && (
        <div
          className="modal-backdrop"
          role="dialog"
          aria-modal="true"
          aria-label={`${game.name} options`}
          onClick={closeModal}
        >
          <div className="modal-card" onClick={(e) => e.stopPropagation()}>
            <div className="modal-header">
              <h2>{game.name}</h2>
              <button type="button" className="close-btn" onClick={closeModal} aria-label="Close">
                Esc / B
              </button>
            </div>

            <p className="modal-subtitle">
              {gamePlayRecord
                ? `${formatDuration(gamePlayRecord.totalMs)} played · Last played ${formatLastPlayed(gamePlayRecord.lastPlayed)}`
                : 'Manage this game, artwork, or install folder.'}
            </p>

            {gameStats && gameStats.sessions > 0 && (
              <div className="game-stats-strip">
                <div className="game-stat-cell">
                  <span className="game-stat-label">Sessions</span>
                  <span className="game-stat-val">{gameStats.sessions}</span>
                </div>
                <div className="game-stat-cell">
                  <span className="game-stat-label">Avg session</span>
                  <span className="game-stat-val">{formatDuration(gameStats.avgSessionMs)}</span>
                </div>
                <div className="game-stat-cell">
                  <span className="game-stat-label">Longest</span>
                  <span className="game-stat-val">
                    {formatDuration(gameStats.longestSessionMs)}
                  </span>
                </div>
              </div>
            )}

            {game.notes && <p className="game-notes-box">{game.notes}</p>}

            {game.tags && game.tags.length > 0 && (
              <div className="tag-chips" style={{ marginBottom: 12 }}>
                {game.tags.map((tag) => (
                  <span key={tag} className="tag-chip">
                    {tag}
                  </span>
                ))}
              </div>
            )}

            <div className="options-stack">
              <button type="button" className="option-row-btn" onClick={() => openGameHub(game.id)}>
                <span>Open full Game Hub</span>
                <span className="option-hint">Stats, notes &amp; media</span>
              </button>

              {game.missingTarget && (
                <button
                  type="button"
                  className="option-row-btn"
                  onClick={() => {
                    closeModal()
                    void relocateGameExe(game.id)
                  }}
                >
                  <span>Relocate missing .exe</span>
                  <span className="option-hint">Pick new path</span>
                </button>
              )}

              <button
                type="button"
                className="option-row-btn"
                onClick={() => void revealSelectedGame()}
              >
                <span>Open file location in Explorer</span>
                <span className="option-hint">Shows .exe folder</span>
              </button>

              <button
                type="button"
                className="option-row-btn"
                onClick={() => void fetchSelectedArt()}
                disabled={fetchingArt}
              >
                <span>{fetchingArt ? 'Fetching artwork...' : 'Auto-fetch cover, hero & logo'}</span>
                <span className="option-hint">SteamGridDB</span>
              </button>

              <button
                type="button"
                className="option-row-btn"
                onClick={() => setActiveModal('artwork')}
              >
                <span>Browse &amp; choose artwork</span>
                <span className="option-hint">Cover, hero &amp; logo</span>
              </button>

              {gamePlayRecord?.sessionStart && (
                <button
                  type="button"
                  className="option-row-btn danger"
                  onClick={() => {
                    void stopGameById(game.id)
                    closeModal()
                  }}
                >
                  <span>Stop running game</span>
                  <span className="option-hint">
                    {formatElapsedSession(gamePlayRecord.sessionStart, nowMs)}
                  </span>
                </button>
              )}

              <button
                type="button"
                className="option-row-btn"
                onClick={() => toggleFavorite(game.id)}
              >
                <span>{isFavorite ? 'Remove from Favourites' : 'Add to Favourites'}</span>
                <span className="option-hint">Shortcut: F</span>
              </button>

              <button
                type="button"
                className="option-row-btn"
                onClick={() => setActiveModal('edit')}
              >
                <span>Edit game details</span>
                <span className="option-hint">Title, target, save folder, cover</span>
              </button>

              {game.hasSavePath && (
                <>
                  <button
                    type="button"
                    className="option-row-btn"
                    onClick={() => void handleBackupSave()}
                    disabled={saveBusy}
                  >
                    <span>{saveBusy ? 'Working...' : 'Back up save to cloud'}</span>
                    <span className="option-hint">Firebase Storage</span>
                  </button>
                  <button
                    type="button"
                    className="option-row-btn"
                    onClick={() => void handleRestoreSave()}
                    disabled={saveBusy}
                  >
                    <span>Restore save from cloud</span>
                    <span className="option-hint">Overwrites local save folder</span>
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
                      onClick={() => void removeSelectedGame()}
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
          </div>
        </div>
      )}

      {/* Settings & Library Modal */}
      {activeModal === 'settings' && (
        <SettingsModal
          warnings={warnings}
          prefs={prefs}
          user={user}
          onUpdatePrefs={handleUpdatePrefs}
          onOpenProfile={() => setActiveModal('profile')}
          onOpenLegal={() => setActiveModal('legal')}
          onOpenGamesFile={openGamesFile}
          onReloadLibrary={loadLibrary}
          onClose={closeModal}
        />
      )}

      {/* Profile / Sign-in / Sign-up Modal */}
      {activeModal === 'profile' && (
        <Suspense fallback={null}>
          <ProfileModal user={user} onSynced={loadLibrary} onClose={closeModal} />
        </Suspense>
      )}

      {/* Add / Edit Game Modal */}
      {(activeModal === 'add' || activeModal === 'edit') && (
        <GameFormModal
          mode={activeModal}
          initialGame={activeModal === 'edit' ? game : undefined}
          onClose={closeModal}
          onSaved={async (savedGame: GameEntry | undefined) => {
            if (status?.isFirstRun) {
              await window.api?.setSettings({ onboardingCompleted: true }).catch(() => {})
            }
            closeModal()
            await loadLibrary(savedGame?.id)
          }}
        />
      )}

      {/* Scan PC Modal */}
      {activeModal === 'scan' && (
        <ScanModal
          existingNames={allGames.map((g) => g.name)}
          onClose={closeModal}
          onImported={async () => {
            if (status?.isFirstRun) {
              await window.api?.setSettings({ onboardingCompleted: true }).catch(() => {})
            }
            await loadLibrary()
          }}
        />
      )}

      {/* Artwork & Logo Browser Modal */}
      {activeModal === 'artwork' && game && (
        <ArtworkPickerModal
          game={game}
          onClose={closeModal}
          onUpdated={(gameId) => loadLibrary(gameId)}
        />
      )}

      {/* Terms, Anti-Piracy & Privacy Policies Modal */}
      {activeModal === 'legal' && <LegalModal onClose={closeModal} />}

      {unlockedToast && (
        <button
          type="button"
          className="ach-toast"
          onClick={() => {
            setUnlockedToast(null)
            setActivePage('profile')
          }}
        >
          <span className="gamerscore-badge">G</span>
          <span className="ach-toast-text">
            <strong>Achievement unlocked · +{unlockedToast.points}G</strong>
            <span>{unlockedToast.title}</span>
          </span>
        </button>
      )}
    </div>
  )
}

export default App
