import { app, shell, BrowserWindow, ipcMain, dialog, net, screen } from 'electron'
import { join, dirname, extname, isAbsolute } from 'path'
import { spawn, execFile, type ChildProcess } from 'child_process'
import { existsSync, readFileSync, writeFileSync, mkdirSync, watch } from 'fs'
import { electronApp, optimizer, is } from '@electron-toolkit/utils'
import { autoUpdater } from 'electron-updater'
import { scanPcGames, scanSmartFolder, type RawScanCandidate } from './gameScanner'
import { signInWithGoogleDesktop } from './googleAuth'
import { clearLocalArtCache, findLocalFolderArt } from './localArt'
import {
  loadPlayerProfile,
  saveProfileImage,
  updatePlayerProfile,
  type PlayerProfile
} from './profile'
import {
  addCustomAchievement,
  computeAchievements,
  removeCustomAchievement,
  toggleCustomAchievement,
  type AchievementItem,
  type AchievementsSummary
} from './achievements'

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

type RawGame = {
  id?: unknown
  name?: unknown
  exe?: unknown
  args?: unknown
  uri?: unknown
  cover?: unknown
  color?: unknown
  notes?: unknown
  tags?: unknown
  savePath?: unknown
}

type Game = {
  id: string
  name: string
  exe?: string
  args?: string[]
  uri?: string
  cover?: string
  color?: string
  notes?: string
  tags?: string[]
  savePath?: string
}

type GameEntry = {
  id: string
  name: string
  cover?: string
  hero?: string
  logo?: string
  color?: string
  autoColor?: string
  notes?: string
  tags?: string[]
  hasSavePath: boolean
  missingTarget?: boolean
  hasExe?: boolean
}

type LaunchResult = { ok: boolean; error?: string }

type LibraryStatus = {
  ok: boolean
  games: GameEntry[]
  error?: string
  warnings: string[]
  isFirstRun?: boolean
}

type ScanCandidate = RawScanCandidate & {
  alreadyInLibrary: boolean
}

type WriteResult = { ok: boolean; error?: string; game?: GameEntry }

type PlayRecord = {
  id: string
  lastPlayed: string
  totalMs: number
  sessionStart?: string
  sessions?: number
  firstPlayed?: string
}

type PlaytimeMap = Record<string, PlayRecord>

type PlayStats = {
  sessions: number
  totalMs: number
  avgSessionMs: number
  longestSessionMs: number
  firstPlayed: string
  lastPlayed: string
}

type FirebaseConfig = {
  apiKey: string
  projectId: string
  storageBucket: string
  authDomain: string
}

type Settings = {
  steamGridDbApiKey?: string
  minimizeOnLaunch?: boolean
  gamesJsonPath?: string
  autoBackupSaves?: boolean
  onboardingCompleted?: boolean
  watchedFolders?: string[]
  /** Firebase project config — stored here so main can use it for Storage REST calls. */
  firebase?: FirebaseConfig
}

type ArtProgressEvent = {
  id: string
  name: string
  done: number
  total: number
  ok: boolean
}

// ---------------------------------------------------------------------------
// Constants
// ---------------------------------------------------------------------------

const ALLOWED_URI = /^(steam|com\.epicgames\.launcher|goggalaxy):\/\//

const MIME: Record<string, string> = {
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp'
}

function stripBom(raw: string): string {
  return raw.charCodeAt(0) === 0xfeff ? raw.slice(1) : raw
}

const ART_CACHE_MAX_AGE_MS = 30 * 24 * 60 * 60 * 1000

// ---------------------------------------------------------------------------
// File path helpers
// ---------------------------------------------------------------------------

function gamesFile(): string {
  const s = loadSettings()
  if (s.gamesJsonPath && isAbsolute(s.gamesJsonPath)) return s.gamesJsonPath
  return join(app.getPath('userData'), 'games.json')
}

function settingsFile(): string {
  return join(app.getPath('userData'), 'settings.json')
}

function playtimeFile(): string {
  return join(app.getPath('userData'), 'playtime.json')
}

function artCacheDir(): string {
  const dir = join(app.getPath('userData'), 'art-cache')
  if (!existsSync(dir)) mkdirSync(dir, { recursive: true })
  return dir
}

function savesDir(): string {
  const dir = join(app.getPath('userData'), 'saves')
  if (!existsSync(dir)) mkdirSync(dir, { recursive: true })
  return dir
}

// ---------------------------------------------------------------------------
// Settings helpers
// ---------------------------------------------------------------------------

function loadSettings(): Settings {
  try {
    if (!existsSync(settingsFile())) return {}
    const raw: unknown = JSON.parse(stripBom(readFileSync(settingsFile(), 'utf-8')))
    if (typeof raw !== 'object' || raw === null) return {}
    const s = raw as Record<string, unknown>
    const out: Settings = {}
    if (typeof s.steamGridDbApiKey === 'string') out.steamGridDbApiKey = s.steamGridDbApiKey
    if (typeof s.minimizeOnLaunch === 'boolean') out.minimizeOnLaunch = s.minimizeOnLaunch
    if (typeof s.autoBackupSaves === 'boolean') out.autoBackupSaves = s.autoBackupSaves
    if (typeof s.onboardingCompleted === 'boolean') out.onboardingCompleted = s.onboardingCompleted
    if (typeof s.gamesJsonPath === 'string' && isAbsolute(s.gamesJsonPath)) {
      out.gamesJsonPath = s.gamesJsonPath
    }
    if (Array.isArray(s.watchedFolders)) {
      const cleanFolders = s.watchedFolders
        .filter((f): f is string => typeof f === 'string')
        .map((f) => f.trim())
        .filter((f) => f.length > 0 && isAbsolute(f))
        .slice(0, 10)
      if (cleanFolders.length > 0) out.watchedFolders = cleanFolders
    }
    if (typeof s.firebase === 'object' && s.firebase !== null) {
      const fb = s.firebase as Record<string, unknown>
      if (
        typeof fb.apiKey === 'string' &&
        typeof fb.projectId === 'string' &&
        typeof fb.storageBucket === 'string'
      ) {
        out.firebase = {
          apiKey: fb.apiKey,
          projectId: fb.projectId,
          storageBucket: fb.storageBucket,
          authDomain: typeof fb.authDomain === 'string' ? fb.authDomain : ''
        }
      }
    }
    return out
  } catch {
    return {}
  }
}

function saveSettings(patch: Partial<Settings>): void {
  const current = loadSettings()
  writeFileSync(settingsFile(), JSON.stringify({ ...current, ...patch }, null, 2), 'utf-8')
}

// ---------------------------------------------------------------------------
// Playtime helpers
// ---------------------------------------------------------------------------

function loadPlaytime(): PlaytimeMap {
  try {
    if (!existsSync(playtimeFile())) return {}
    const raw: unknown = JSON.parse(stripBom(readFileSync(playtimeFile(), 'utf-8')))
    return typeof raw === 'object' && raw !== null ? (raw as PlaytimeMap) : {}
  } catch {
    return {}
  }
}

function savePlaytime(map: PlaytimeMap): void {
  writeFileSync(playtimeFile(), JSON.stringify(map, null, 2), 'utf-8')
}

function recordLaunch(id: string): void {
  try {
    const map = loadPlaytime()
    const existing = map[id] ?? { id, lastPlayed: '', totalMs: 0 }
    const now = new Date().toISOString()
    map[id] = {
      ...existing,
      lastPlayed: now,
      sessionStart: now,
      sessions: (existing.sessions ?? 0) + 1,
      firstPlayed: existing.firstPlayed ?? now
    }
    savePlaytime(map)
  } catch {
    // Non-critical.
  }
}

function recordSessionEnd(id: string): void {
  try {
    const map = loadPlaytime()
    const rec = map[id]
    if (!rec?.sessionStart) return
    const elapsed = Date.now() - new Date(rec.sessionStart).getTime()
    map[id] = {
      ...rec,
      totalMs: (rec.totalMs ?? 0) + Math.max(0, elapsed),
      sessionStart: undefined
    }
    savePlaytime(map)
  } catch {
    // Non-critical.
  }
}

function computePlayStats(id: string): PlayStats {
  const map = loadPlaytime()
  const rec = map[id]
  if (!rec || rec.totalMs === 0) {
    return {
      sessions: 0,
      totalMs: 0,
      avgSessionMs: 0,
      longestSessionMs: 0,
      firstPlayed: '',
      lastPlayed: ''
    }
  }
  const sessions = rec.sessions ?? Math.max(1, Math.round(rec.totalMs / 3_600_000))
  return {
    sessions,
    totalMs: rec.totalMs,
    avgSessionMs: sessions > 0 ? rec.totalMs / sessions : 0,
    longestSessionMs: rec.totalMs,
    firstPlayed: rec.firstPlayed ?? '',
    lastPlayed: rec.lastPlayed
  }
}

// ---------------------------------------------------------------------------
// games.json helpers
// ---------------------------------------------------------------------------

function saveGames(games: Game[]): void {
  writeFileSync(gamesFile(), JSON.stringify(games, null, 2), 'utf-8')
}

function validateEntry(raw: RawGame, index: number): Game | string {
  const label = typeof raw.id === 'string' && raw.id ? `"${raw.id}"` : `entry #${index + 1}`

  if (typeof raw.id !== 'string' || !raw.id.trim()) return `${label}: missing or empty "id" field`
  if (typeof raw.name !== 'string' || !raw.name.trim())
    return `${label}: missing or empty "name" field`

  const id = raw.id.trim()
  const name = raw.name.trim()

  if (raw.exe !== undefined) {
    if (typeof raw.exe !== 'string') return `${label}: "exe" must be a string`
    if (!isAbsolute(raw.exe)) return `${label}: "exe" must be an absolute path (got "${raw.exe}")`
  }

  if (raw.uri !== undefined) {
    if (typeof raw.uri !== 'string') return `${label}: "uri" must be a string`
    if (!ALLOWED_URI.test(raw.uri))
      return `${label}: "uri" must start with steam://, com.epicgames.launcher://, or goggalaxy:// (got "${raw.uri}")`
  }

  if (!raw.exe && !raw.uri) return `${label}: must have at least one of "exe" or "uri"`

  const args =
    Array.isArray(raw.args) && raw.args.every((a) => typeof a === 'string')
      ? (raw.args as string[])
      : undefined

  const cover = typeof raw.cover === 'string' && raw.cover ? raw.cover : undefined
  const color = typeof raw.color === 'string' && raw.color ? raw.color : undefined
  const notes =
    typeof raw.notes === 'string' && raw.notes.trim() ? raw.notes.trim().slice(0, 500) : undefined

  let tags: string[] | undefined
  if (Array.isArray(raw.tags)) {
    const filtered = (raw.tags as unknown[])
      .filter((t): t is string => typeof t === 'string')
      .map((t) => t.trim())
      .filter((t) => t.length > 0)
      .map((t) => t.slice(0, 30))
      .slice(0, 20)
    if (filtered.length > 0) tags = filtered
  }

  // savePath: optional absolute path to the game's save-data folder
  let savePath: string | undefined
  if (raw.savePath !== undefined) {
    if (typeof raw.savePath !== 'string') return `${label}: "savePath" must be a string`
    if (!isAbsolute(raw.savePath))
      return `${label}: "savePath" must be an absolute path (got "${raw.savePath}")`
    savePath = raw.savePath
  }

  return {
    id,
    name,
    exe: typeof raw.exe === 'string' ? raw.exe : undefined,
    args,
    uri: typeof raw.uri === 'string' ? raw.uri : undefined,
    cover,
    color,
    notes,
    tags,
    savePath
  }
}

type LoadResult = { games: Game[]; warnings: string[]; parseError?: string }

function loadGames(): LoadResult {
  const file = gamesFile()

  if (!existsSync(file)) {
    try {
      writeFileSync(file, '[]', 'utf-8')
    } catch {
      // Proceed with empty library in memory.
    }
    return { games: [], warnings: [] }
  }

  let raw: unknown
  try {
    raw = JSON.parse(stripBom(readFileSync(file, 'utf-8')))
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err)
    return {
      games: [],
      warnings: [],
      parseError: `games.json could not be parsed: ${msg}. Open games.json and fix the syntax.`
    }
  }

  if (!Array.isArray(raw)) {
    return {
      games: [],
      warnings: [],
      parseError:
        'games.json must contain a JSON array ([ ... ]). Open games.json and check the top-level structure.'
    }
  }

  const games: Game[] = []
  const warnings: string[] = []
  ;(raw as RawGame[]).forEach((entry, i) => {
    const result = validateEntry(entry, i)
    if (typeof result === 'string') warnings.push(result)
    else games.push(result)
  })

  return { games, warnings }
}

// ---------------------------------------------------------------------------
// Dominant colour extraction
// ---------------------------------------------------------------------------

function rgbToHsl(r: number, g: number, b: number): { h: number; s: number; l: number } {
  const rn = r / 255,
    gn = g / 255,
    bn = b / 255
  const max = Math.max(rn, gn, bn),
    min = Math.min(rn, gn, bn)
  const l = (max + min) / 2
  if (max === min) return { h: 0, s: 0, l }
  const d = max - min
  const s = l > 0.5 ? d / (2 - max - min) : d / (max + min)
  let h: number
  if (max === rn) h = (gn - bn) / d + (gn < bn ? 6 : 0)
  else if (max === gn) h = (bn - rn) / d + 2
  else h = (rn - gn) / d + 4
  return { h: h / 6, s, l }
}

function extractDominantColor(buf: Buffer): string {
  const MAX_SAMPLES = 200
  const step = Math.max(3, Math.floor(buf.length / MAX_SAMPLES))
  let bestR = 47,
    bestG = 107,
    bestB = 255,
    bestSat = -1

  for (let offset = 0; offset + 2 < buf.length; offset += step) {
    const r = Math.max(0, Math.min(255, buf[offset]))
    const g = Math.max(0, Math.min(255, buf[offset + 1]))
    const b = Math.max(0, Math.min(255, buf[offset + 2]))
    const { s } = rgbToHsl(r, g, b)
    if (s > bestSat) {
      bestSat = s
      bestR = r
      bestG = g
      bestB = b
    }
  }

  if (bestSat < 0) return '#2f6bff'
  return `#${Math.round(bestR).toString(16).padStart(2, '0')}${Math.round(bestG).toString(16).padStart(2, '0')}${Math.round(bestB).toString(16).padStart(2, '0')}`
}

// ---------------------------------------------------------------------------
// Art helpers
// ---------------------------------------------------------------------------

function artMetaPath(imagePath: string): string {
  return `${imagePath}.meta.json`
}

function isCacheStale(imagePath: string): boolean {
  const metaPath = artMetaPath(imagePath)
  if (!existsSync(metaPath)) return false
  try {
    const raw: unknown = JSON.parse(readFileSync(metaPath, 'utf-8'))
    if (typeof raw !== 'object' || raw === null) return false
    const meta = raw as Record<string, unknown>
    if (typeof meta.fetchedAt !== 'string') return false
    const fetchedAt = new Date(meta.fetchedAt).getTime()
    if (Number.isNaN(fetchedAt)) return false
    return Date.now() - fetchedAt > ART_CACHE_MAX_AGE_MS
  } catch {
    return false
  }
}

function toDataUrl(file?: string): string | undefined {
  if (!file) return undefined
  const mime = MIME[extname(file).toLowerCase()]
  if (!mime) return undefined
  try {
    if (!existsSync(file)) return undefined
    return `data:${mime};base64,${readFileSync(file).toString('base64')}`
  } catch {
    return undefined
  }
}

async function exeIconDataUrl(exe: string): Promise<string | undefined> {
  try {
    const img = await app.getFileIcon(exe, { size: 'large' })
    return img.toDataURL()
  } catch {
    return undefined
  }
}

function cachedArtPaths(id: string): { cover?: string; hero?: string; logo?: string } {
  const dir = artCacheDir()
  const coverPath = join(dir, `${id}-cover.png`)
  const heroPath = join(dir, `${id}-hero.png`)
  const logoPath = join(dir, `${id}-logo.png`)
  return {
    cover: existsSync(coverPath) && !isCacheStale(coverPath) ? coverPath : undefined,
    hero: existsSync(heroPath) && !isCacheStale(heroPath) ? heroPath : undefined,
    logo: existsSync(logoPath) && !isCacheStale(logoPath) ? logoPath : undefined
  }
}

async function toEntry(g: Game): Promise<GameEntry> {
  const cached = cachedArtPaths(g.id)
  const userCover = toDataUrl(g.cover)
  const localArt = findLocalFolderArt(g.exe)
  const cover: string | undefined =
    userCover ??
    toDataUrl(cached.cover) ??
    localArt.cover ??
    (g.exe ? await exeIconDataUrl(g.exe) : undefined)
  const hero: string | undefined = userCover ?? toDataUrl(cached.hero) ?? localArt.hero
  const logo: string | undefined = toDataUrl(cached.logo)

  let autoColor: string | undefined
  if (!g.color && cover && cover.startsWith('data:')) {
    try {
      const commaIdx = cover.indexOf(',')
      if (commaIdx !== -1) {
        autoColor = extractDominantColor(Buffer.from(cover.slice(commaIdx + 1), 'base64'))
      }
    } catch {
      // Non-critical.
    }
  }

  return {
    id: g.id,
    name: g.name,
    color: g.color,
    autoColor,
    cover,
    hero,
    logo,
    notes: g.notes,
    tags: g.tags,
    hasSavePath: Boolean(g.savePath),
    hasExe: Boolean(g.exe),
    missingTarget: Boolean(g.exe && !existsSync(g.exe))
  }
}

// ---------------------------------------------------------------------------
// SteamGridDB
// ---------------------------------------------------------------------------

const SGDB_BASE = 'https://www.steamgriddb.com/api/v2'

function netFetchJson(
  url: string,
  options: { headers?: Record<string, string> } = {}
): Promise<unknown> {
  return new Promise((resolve, reject) => {
    const req = net.request({ url, method: 'GET' })
    for (const [k, v] of Object.entries(options.headers ?? {})) req.setHeader(k, v)
    req.setHeader('Accept', 'application/json')
    const chunks: Buffer[] = []
    req.on('response', (res) => {
      res.on('data', (chunk) => chunks.push(Buffer.from(chunk)))
      res.on('end', () => {
        try {
          resolve(JSON.parse(Buffer.concat(chunks).toString('utf-8')))
        } catch {
          reject(new Error('JSON parse failed'))
        }
      })
      res.on('error', reject)
    })
    req.on('error', reject)
    req.end()
  })
}

function netFetchBinary(
  url: string,
  options: { headers?: Record<string, string>; method?: string; body?: string } = {}
): Promise<{ status: number; body: Buffer }> {
  return new Promise((resolve, reject) => {
    const req = net.request({ url, method: options.method ?? 'GET' })
    for (const [k, v] of Object.entries(options.headers ?? {})) req.setHeader(k, v)
    const chunks: Buffer[] = []
    req.on('response', (res) => {
      const status = res.statusCode ?? 0
      res.on('data', (chunk) => chunks.push(Buffer.from(chunk)))
      res.on('end', () => resolve({ status, body: Buffer.concat(chunks) }))
      res.on('error', reject)
    })
    req.on('error', reject)
    if (options.body) req.write(options.body)
    req.end()
  })
}

function steamAppIdFromUri(uri?: string): string | null {
  if (!uri) return null
  const m = uri.match(/^steam:\/\/rungameid\/(\d+)$/)
  return m ? m[1] : null
}

type SgdbArtResult = { coverUrl?: string; heroUrl?: string; logoUrl?: string }

type ArtSearchItem = { url: string; thumb: string; width: number; height: number }

async function resolveSgdbGameId(
  gameName: string,
  uri: string | undefined,
  apiKey: string
): Promise<number | null> {
  const headers = { Authorization: `Bearer ${apiKey}` }
  const steamAppId = steamAppIdFromUri(uri)
  if (steamAppId) {
    const res = (await netFetchJson(`${SGDB_BASE}/games/steam/${steamAppId}`, { headers })) as {
      success?: boolean
      data?: { id?: number }
    }
    if (res.success && typeof res.data?.id === 'number') return res.data.id
  }

  const q = encodeURIComponent(gameName)
  const res = (await netFetchJson(`${SGDB_BASE}/search/autocomplete/${q}`, { headers })) as {
    success?: boolean
    data?: Array<{ id?: number }>
  }
  if (res.success && Array.isArray(res.data) && res.data.length > 0) {
    const first = res.data[0]
    if (typeof first?.id === 'number') return first.id
  }
  return null
}

async function fetchSgdbArt(
  gameName: string,
  uri: string | undefined,
  apiKey: string
): Promise<SgdbArtResult> {
  try {
    const headers = { Authorization: `Bearer ${apiKey}` }
    const sgdbId = await resolveSgdbGameId(gameName, uri, apiKey)
    if (sgdbId === null) return {}

    let coverUrl: string | undefined
    const gridRes = (await netFetchJson(`${SGDB_BASE}/grids/game/${sgdbId}?dimensions=600x900`, {
      headers
    })) as { success?: boolean; data?: Array<{ url?: string }> }
    if (gridRes.success && Array.isArray(gridRes.data) && gridRes.data.length > 0) {
      coverUrl = gridRes.data[0].url
    }

    let heroUrl: string | undefined
    const heroRes = (await netFetchJson(`${SGDB_BASE}/heroes/game/${sgdbId}`, { headers })) as {
      success?: boolean
      data?: Array<{ url?: string }>
    }
    if (heroRes.success && Array.isArray(heroRes.data) && heroRes.data.length > 0) {
      heroUrl = heroRes.data[0].url
    }

    let logoUrl: string | undefined
    const logoRes = (await netFetchJson(`${SGDB_BASE}/logos/game/${sgdbId}`, { headers })) as {
      success?: boolean
      data?: Array<{ url?: string }>
    }
    if (logoRes.success && Array.isArray(logoRes.data) && logoRes.data.length > 0) {
      logoUrl = logoRes.data[0].url
    }

    return { coverUrl, heroUrl, logoUrl }
  } catch {
    return {}
  }
}

async function searchSgdbArtOptions(
  gameName: string,
  uri: string | undefined,
  kind: 'cover' | 'hero' | 'logo',
  apiKey: string
): Promise<ArtSearchItem[]> {
  const headers = { Authorization: `Bearer ${apiKey}` }
  const sgdbId = await resolveSgdbGameId(gameName, uri, apiKey)
  if (sgdbId === null) return []

  const endpoint =
    kind === 'cover'
      ? `${SGDB_BASE}/grids/game/${sgdbId}?dimensions=600x900,512x512,920x430`
      : kind === 'hero'
        ? `${SGDB_BASE}/heroes/game/${sgdbId}`
        : `${SGDB_BASE}/logos/game/${sgdbId}`

  const res = (await netFetchJson(endpoint, { headers })) as {
    success?: boolean
    data?: Array<{ url?: string; thumb?: string; width?: number; height?: number }>
  }
  if (!res.success || !Array.isArray(res.data)) return []
  return res.data
    .filter(
      (d): d is { url: string; thumb?: string; width?: number; height?: number } =>
        typeof d?.url === 'string' && /^https:\/\/cdn2?\.steamgriddb\.com\//i.test(d.url)
    )
    .slice(0, 12)
    .map((d) => ({
      url: d.url,
      thumb: typeof d.thumb === 'string' ? d.thumb : d.url,
      width: typeof d.width === 'number' ? d.width : 0,
      height: typeof d.height === 'number' ? d.height : 0
    }))
}

async function downloadAndCache(url: string, destPath: string): Promise<string | undefined> {
  try {
    const { body } = await netFetchBinary(url)
    writeFileSync(destPath, body)
    writeFileSync(
      artMetaPath(destPath),
      JSON.stringify({ fetchedAt: new Date().toISOString() }),
      'utf-8'
    )
    return destPath
  } catch {
    return undefined
  }
}

// ---------------------------------------------------------------------------
// Firestore REST helpers
// ---------------------------------------------------------------------------

function firestoreUrl(projectId: string, path: string): string {
  return `https://firestore.googleapis.com/v1/projects/${projectId}/databases/(default)/documents/${path}`
}

/** Convert a plain JS object into a Firestore fields map. Only handles string/number/bool/null/object/array. */
function toFirestoreFields(obj: Record<string, unknown>): Record<string, unknown> {
  const convert = (val: unknown): unknown => {
    if (val === null || val === undefined) return { nullValue: null }
    if (typeof val === 'boolean') return { booleanValue: val }
    if (typeof val === 'number')
      return Number.isInteger(val) ? { integerValue: String(val) } : { doubleValue: val }
    if (typeof val === 'string') return { stringValue: val }
    if (Array.isArray(val)) return { arrayValue: { values: val.map(convert) } }
    if (typeof val === 'object') {
      const fields: Record<string, unknown> = {}
      for (const [k, v] of Object.entries(val as Record<string, unknown>)) {
        fields[k] = convert(v)
      }
      return { mapValue: { fields } }
    }
    return { stringValue: String(val) }
  }

  const fields: Record<string, unknown> = {}
  for (const [k, v] of Object.entries(obj)) {
    fields[k] = convert(v)
  }
  return fields
}

/** Write a Firestore document (PATCH/create-or-replace). */
async function firestoreWrite(
  projectId: string,
  path: string,
  data: Record<string, unknown>,
  idToken: string
): Promise<boolean> {
  try {
    const url = firestoreUrl(projectId, path)
    const body = JSON.stringify({ fields: toFirestoreFields(data) })
    const { status } = await netFetchBinary(url, {
      method: 'PATCH',
      headers: {
        Authorization: `Bearer ${idToken}`,
        'Content-Type': 'application/json'
      },
      body
    })
    return status >= 200 && status < 300
  } catch {
    return false
  }
}

function fromFirestoreFields(fields: Record<string, unknown>): Record<string, unknown> {
  const decode = (val: unknown): unknown => {
    if (typeof val !== 'object' || val === null) return undefined
    const v = val as Record<string, unknown>
    if ('nullValue' in v) return null
    if ('booleanValue' in v) return Boolean(v.booleanValue)
    if ('integerValue' in v) return Number(v.integerValue)
    if ('doubleValue' in v) return Number(v.doubleValue)
    if ('stringValue' in v) return String(v.stringValue)
    if ('arrayValue' in v) {
      const arr = (v.arrayValue as { values?: unknown[] })?.values
      return Array.isArray(arr) ? arr.map(decode) : []
    }
    if ('mapValue' in v) {
      const inner = (v.mapValue as { fields?: Record<string, unknown> })?.fields
      return inner ? fromFirestoreFields(inner) : {}
    }
    return undefined
  }
  const out: Record<string, unknown> = {}
  for (const [k, rawVal] of Object.entries(fields)) {
    out[k] = decode(rawVal)
  }
  return out
}

async function firestoreRead(
  projectId: string,
  path: string,
  idToken: string
): Promise<Record<string, unknown> | null> {
  try {
    const url = firestoreUrl(projectId, path)
    const { status, body } = await netFetchBinary(url, {
      method: 'GET',
      headers: { Authorization: `Bearer ${idToken}` }
    })
    if (status < 200 || status >= 300) return null
    const parsed = JSON.parse(body.toString('utf-8')) as { fields?: Record<string, unknown> }
    return parsed.fields ? fromFirestoreFields(parsed.fields) : null
  } catch {
    return null
  }
}

const runningProcesses = new Map<string, ChildProcess>()

// ---------------------------------------------------------------------------
// Save folder zip / unzip (PowerShell — no npm dependency, Windows-only)
// ---------------------------------------------------------------------------

function psExec(command: string): Promise<{ ok: boolean; error?: string }> {
  return new Promise((resolve) => {
    execFile(
      'powershell',
      ['-NoProfile', '-NonInteractive', '-Command', command],
      { timeout: 30_000 },
      (err, _stdout, stderr) => {
        if (err) resolve({ ok: false, error: stderr.trim() || err.message })
        else resolve({ ok: true })
      }
    )
  })
}

/** Zip a folder to a destination .zip file. Overwrites if it exists. */
async function zipFolder(
  folderPath: string,
  zipPath: string
): Promise<{ ok: boolean; error?: string }> {
  if (existsSync(zipPath)) {
    try {
      const { unlinkSync } = await import('fs')
      unlinkSync(zipPath)
    } catch {
      /* ignore */
    }
  }
  const src = folderPath.replace(/'/g, "''")
  const dst = zipPath.replace(/'/g, "''")
  return psExec(`Compress-Archive -Path '${src}' -DestinationPath '${dst}' -Force`)
}

/** Unzip a .zip file into a destination folder. */
async function unzipToFolder(
  zipPath: string,
  destFolder: string
): Promise<{ ok: boolean; error?: string }> {
  const src = zipPath.replace(/'/g, "''")
  const dst = destFolder.replace(/'/g, "''")
  return psExec(`Expand-Archive -Path '${src}' -DestinationPath '${dst}' -Force`)
}

/** Upload a local zip file to Firebase Storage. idToken comes from the renderer. */
async function uploadSaveZip(
  gameId: string,
  zipPath: string,
  idToken: string,
  firebase: FirebaseConfig
): Promise<boolean> {
  if (!existsSync(zipPath)) return false
  try {
    const zipData = readFileSync(zipPath)
    const storageName = encodeURIComponent(
      `saves/${firebase.storageBucket.split('.')[0]}/${gameId}/latest.zip`
    )
    const uploadUrl = `https://firebasestorage.googleapis.com/v0/b/${firebase.storageBucket}/o?uploadType=media&name=${storageName}`
    const { status } = await netFetchBinary(uploadUrl, {
      method: 'POST',
      headers: { Authorization: `Bearer ${idToken}`, 'Content-Type': 'application/zip' },
      body: zipData.toString('binary')
    })
    return status >= 200 && status < 300
  } catch {
    return false
  }
}

// ---------------------------------------------------------------------------
// Now Playing pill window
// ---------------------------------------------------------------------------

let pillWin: BrowserWindow | null = null

function escapeHtml(str: string): string {
  return str
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
}

function showPillWindow(gameName: string): void {
  if (pillWin && !pillWin.isDestroyed()) {
    pillWin.destroy()
    pillWin = null
  }

  const { width: screenW, height: screenH } = screen.getPrimaryDisplay().workAreaSize
  const win = new BrowserWindow({
    width: 220,
    height: 52,
    x: screenW - 240,
    y: screenH - 72,
    alwaysOnTop: true,
    frame: false,
    transparent: true,
    skipTaskbar: true,
    resizable: false,
    show: false,
    webPreferences: { sandbox: false, contextIsolation: true, nodeIntegration: false }
  })

  const safeName = escapeHtml(gameName)
  const html = `<!doctype html><html><head><meta charset="UTF-8"><style>*{margin:0;padding:0;box-sizing:border-box}html,body{height:100%;overflow:hidden;-webkit-app-region:drag;font-family:'Segoe UI',system-ui,sans-serif;background:rgba(10,15,28,0.92);backdrop-filter:blur(12px);border-radius:14px;border:1px solid rgba(255,255,255,0.12);color:#f4f6fb}body{display:flex;align-items:center;gap:12px;padding:0 16px}#dot{width:8px;height:8px;border-radius:50%;background:#22c55e;flex-shrink:0;animation:pulse 1.8s ease-in-out infinite}@keyframes pulse{0%,100%{opacity:1}50%{opacity:0.4}}#name{font-size:13px;font-weight:600;overflow:hidden;white-space:nowrap;text-overflow:ellipsis;flex:1}#close{-webkit-app-region:no-drag;width:22px;height:22px;border-radius:50%;border:1px solid rgba(255,255,255,0.18);background:rgba(255,255,255,0.08);color:#f4f6fb;font-size:13px;cursor:pointer;display:grid;place-items:center;flex-shrink:0}</style></head><body><div id="dot"></div><span id="name">${safeName}</span><button id="close" onclick="window.close()">&#x2715;</button></body></html>`

  win.loadURL(`data:text/html;charset=UTF-8,${encodeURIComponent(html)}`)
  win.once('ready-to-show', () => {
    if (!win.isDestroyed()) win.show()
  })
  pillWin = win
}

function hidePillWindow(): void {
  if (pillWin && !pillWin.isDestroyed()) pillWin.destroy()
  pillWin = null
}

// ---------------------------------------------------------------------------
// Launch helper
// ---------------------------------------------------------------------------

type LaunchExeResult = {
  result: LaunchResult
  child?: ChildProcess
  earlyExitPromise: Promise<boolean>
}

function launchExeProcess(exe: string, args: string[]): Promise<LaunchExeResult> {
  return new Promise((resolve) => {
    const child = spawn(exe, args, { cwd: dirname(exe), detached: true, stdio: 'ignore' })
    child.once('error', (err) => {
      resolve({
        result: { ok: false, error: err.message },
        earlyExitPromise: Promise.resolve(false)
      })
    })
    child.once('spawn', () => {
      const earlyExitPromise = new Promise<boolean>((resolveCrash) => {
        let settled = false
        const timer = setTimeout(() => {
          if (!settled) {
            settled = true
            resolveCrash(false)
          }
        }, 4000)
        child.once('exit', (code, signal) => {
          if (!settled) {
            settled = true
            clearTimeout(timer)
            resolveCrash(code !== 0 || signal !== null)
          }
        })
      })
      resolve({ result: { ok: true }, child, earlyExitPromise })
    })
  })
}

// ---------------------------------------------------------------------------
// Unique id generator
// ---------------------------------------------------------------------------

function makeId(name: string, existing: Game[]): string {
  const base = name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '')
    .slice(0, 40)
  const ids = new Set(existing.map((g) => g.id))
  if (!ids.has(base)) return base
  for (let i = 2; i < 1000; i++) {
    const candidate = `${base}-${i}`
    if (!ids.has(candidate)) return candidate
  }
  return `${base}-${Date.now()}`
}

// ---------------------------------------------------------------------------
// Registry helpers
// ---------------------------------------------------------------------------

function regQuery(key: string, value: string): Promise<string | null> {
  return new Promise((resolve) => {
    execFile('reg', ['query', key, '/v', value], { timeout: 5000 }, (err, stdout) => {
      if (err) return resolve(null)
      const match = stdout.match(/REG_(?:SZ|EXPAND_SZ|DWORD)\s+(.+)/)
      resolve(match ? match[1].trim() : null)
    })
  })
}

function regQuerySubkeys(key: string): Promise<string[]> {
  return new Promise((resolve) => {
    execFile('reg', ['query', key], { timeout: 5000 }, (err, stdout) => {
      if (err) return resolve([])
      const lines = stdout
        .split(/\r?\n/)
        .map((l) => l.trim())
        .filter((l) => l.startsWith('HKEY_'))
      resolve(lines)
    })
  })
}

// ---------------------------------------------------------------------------
// Store & PC scan deduplication
// ---------------------------------------------------------------------------

function markDuplicates(candidates: RawScanCandidate[], existing: Game[]): ScanCandidate[] {
  const existingUris = new Set(existing.map((g) => g.uri).filter(Boolean) as string[])
  const existingExes = new Set(
    existing.map((g) => g.exe?.toLowerCase()).filter(Boolean) as string[]
  )
  const existingNames = new Set(existing.map((g) => g.name.trim().toLowerCase()))
  return candidates.map((c) => ({
    ...c,
    alreadyInLibrary:
      (!!c.uri && existingUris.has(c.uri)) ||
      (!!c.exe && existingExes.has(c.exe.toLowerCase())) ||
      existingNames.has(c.name.trim().toLowerCase())
  }))
}

// ---------------------------------------------------------------------------
// games.json file watcher
// ---------------------------------------------------------------------------

let watcherDebounce: ReturnType<typeof setTimeout> | null = null

function startGamesFileWatcher(win: BrowserWindow): void {
  const file = gamesFile()
  if (!existsSync(file)) loadGames()
  try {
    watch(file, () => {
      if (watcherDebounce) clearTimeout(watcherDebounce)
      watcherDebounce = setTimeout(() => {
        if (!win.isDestroyed()) win.webContents.send('library:changed')
      }, 500)
    })
  } catch {
    // Skip if watch fails (network drive, permission, etc.)
  }
}

// ---------------------------------------------------------------------------
// Window
// ---------------------------------------------------------------------------

let pendingSessionEnd: string | null = null

function createWindow(): void {
  const win = new BrowserWindow({
    width: 1280,
    height: 720,
    show: false,
    autoHideMenuBar: true,
    backgroundColor: '#070a12',
    webPreferences: {
      preload: join(__dirname, '../preload/index.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false
    }
  })

  win.on('ready-to-show', () => {
    win.show()
    win.focus()
    if (process.platform === 'win32') win.moveTop()
  })

  win.on('focus', () => {
    if (pendingSessionEnd) {
      recordSessionEnd(pendingSessionEnd)
      pendingSessionEnd = null
    }
    hidePillWindow()
  })

  win.webContents.setWindowOpenHandler(({ url }) => {
    const allowed =
      url.startsWith('https://sky-launcher-q847.firebaseapp.com/') ||
      url.startsWith('https://accounts.google.com/')
    if (allowed) {
      return {
        action: 'allow',
        overrideBrowserWindowOptions: {
          width: 520,
          height: 640,
          autoHideMenuBar: true,
          webPreferences: {
            contextIsolation: true,
            nodeIntegration: false,
            sandbox: true
          }
        }
      }
    }
    return { action: 'deny' }
  })
  win.webContents.on('before-input-event', (_e, input) => {
    if (input.type === 'keyDown' && input.key === 'F11') win.setFullScreen(!win.isFullScreen())
  })

  if (is.dev && process.env['ELECTRON_RENDERER_URL']) {
    win.loadURL(process.env['ELECTRON_RENDERER_URL'])
  } else {
    win.loadFile(join(__dirname, '../renderer/index.html'))
  }

  win.webContents.once('did-finish-load', () => {
    startGamesFileWatcher(win)
    if (!is.dev) {
      autoUpdater.checkForUpdates().catch(() => {})
    }
  })
}

// ---------------------------------------------------------------------------
// App bootstrap + IPC handlers
// ---------------------------------------------------------------------------

app.whenReady().then(() => {
  electronApp.setAppUserModelId('com.skylauncher.app')
  app.on('browser-window-created', (_, window) => optimizer.watchWindowShortcuts(window))

  // ── Read ──────────────────────────────────────────────────────────────────

  ipcMain.handle('games:list', async (): Promise<GameEntry[]> => {
    try {
      return await Promise.all(loadGames().games.map(toEntry))
    } catch {
      return []
    }
  })

  ipcMain.handle('games:status', async (): Promise<LibraryStatus> => {
    try {
      const { games, warnings, parseError } = loadGames()
      return {
        ok: !parseError,
        games: await Promise.all(games.map(toEntry)),
        error: parseError,
        warnings,
        isFirstRun: !parseError && games.length === 0 && !loadSettings().onboardingCompleted
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err)
      return { ok: false, games: [], error: msg, warnings: [] }
    }
  })

  ipcMain.handle('app:version', (): string => app.getVersion())

  // ── Launch + reveal ────────────────────────────────────────────────────────

  ipcMain.handle('games:launch', async (_e, id: unknown): Promise<LaunchResult> => {
    if (typeof id !== 'string' || !id.trim()) return { ok: false, error: 'Invalid game id.' }

    let result: LaunchResult
    try {
      const { games } = loadGames()
      const game = games.find((g) => g.id === id)
      if (!game)
        return {
          ok: false,
          error: `"${id}" was not found in games.json. The file may have changed — try restarting the launcher.`
        }

      if (game.uri) {
        if (!ALLOWED_URI.test(game.uri))
          return { ok: false, error: 'Only steam://, Epic, and GOG Galaxy links are allowed.' }
        await shell.openExternal(game.uri)
        result = { ok: true }
        recordLaunch(id)
        pendingSessionEnd = id
        showPillWindow(game.name)
      } else if (game.exe) {
        if (!existsSync(game.exe))
          return { ok: false, error: `Can't find "${game.exe}". Check the exe path in games.json.` }
        const {
          result: launchRes,
          child,
          earlyExitPromise
        } = await launchExeProcess(game.exe, game.args ?? [])
        result = launchRes
        if (result.ok && child) {
          runningProcesses.set(id, child)
          recordLaunch(id)
          showPillWindow(game.name)
          child.once('exit', () => {
            runningProcesses.delete(id)
            recordSessionEnd(id)
            hidePillWindow()
            const mainWin = BrowserWindow.getAllWindows()[0]
            mainWin?.webContents.send('playtime:updated', id)
            try {
              const { newlyUnlocked } = computeAchievements(
                loadGames().games,
                loadPlaytime(),
                loadPlayerProfile(),
                false
              )
              for (const ach of newlyUnlocked) {
                if (mainWin && !mainWin.isDestroyed()) {
                  mainWin.webContents.send('achievement:unlocked', ach)
                }
              }
            } catch {
              // Ignore non-critical achievement broadcast errors
            }
          })
          void earlyExitPromise.then((crashed) => {
            if (crashed) {
              const mainWin = BrowserWindow.getAllWindows()[0]
              mainWin?.restore()
              mainWin?.webContents.send('game:crashed', id)
              hidePillWindow()
            }
          })
        }
      } else {
        return { ok: false, error: 'This game has no exe or uri in games.json.' }
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err)
      return { ok: false, error: `Unexpected error launching game: ${msg}` }
    }

    if (result.ok) {
      const settings = loadSettings()
      if (settings.minimizeOnLaunch !== false) BrowserWindow.getAllWindows()[0]?.minimize()
    }
    return result
  })

  ipcMain.handle('games:stop', async (_e, id: unknown): Promise<LaunchResult> => {
    if (typeof id !== 'string' || !id.trim()) return { ok: false, error: 'Invalid game id.' }
    const child = runningProcesses.get(id)
    if (child && !child.killed) {
      try {
        const killed = child.kill()
        if (!killed && process.platform === 'win32' && child.pid) {
          await new Promise<void>((resolve) => {
            execFile('taskkill', ['/PID', String(child.pid), '/T', '/F'], () => resolve())
          })
        }
      } catch {
        if (process.platform === 'win32' && child.pid) {
          await new Promise<void>((resolve) => {
            execFile('taskkill', ['/PID', String(child.pid), '/T', '/F'], () => resolve())
          })
        }
      }
      runningProcesses.delete(id)
    }
    recordSessionEnd(id)
    hidePillWindow()
    BrowserWindow.getAllWindows()[0]?.webContents.send('playtime:updated', id)
    return { ok: true }
  })

  ipcMain.handle('games:reveal', (): void => {
    try {
      loadGames()
      shell.showItemInFolder(gamesFile())
    } catch {
      /* silent */
    }
  })

  ipcMain.handle('games:reveal-game', (_e, id: unknown): LaunchResult => {
    if (typeof id !== 'string' || !id.trim()) return { ok: false, error: 'Invalid game id.' }
    try {
      const { games } = loadGames()
      const game = games.find((g) => g.id === id)
      if (!game) return { ok: false, error: `Game "${id}" not found in games.json.` }
      if (!game.exe) return { ok: false, error: `"${game.name}" has no exe path to reveal.` }
      shell.showItemInFolder(game.exe)
      return { ok: true }
    } catch (err) {
      return { ok: false, error: err instanceof Error ? err.message : String(err) }
    }
  })

  // ── File / folder pickers ─────────────────────────────────────────────────

  ipcMain.handle('games:pick-exe', async (): Promise<string | null> => {
    const win = BrowserWindow.getFocusedWindow() ?? BrowserWindow.getAllWindows()[0]
    const result = await dialog.showOpenDialog(win, {
      title: 'Select game executable',
      properties: ['openFile'],
      filters: [{ name: 'Executables', extensions: ['exe'] }]
    })
    return result.canceled || result.filePaths.length === 0 ? null : result.filePaths[0]
  })

  ipcMain.handle('games:pick-cover', async (): Promise<string | null> => {
    const win = BrowserWindow.getFocusedWindow() ?? BrowserWindow.getAllWindows()[0]
    const result = await dialog.showOpenDialog(win, {
      title: 'Select cover image',
      properties: ['openFile'],
      filters: [{ name: 'Images', extensions: ['png', 'jpg', 'jpeg', 'webp'] }]
    })
    return result.canceled || result.filePaths.length === 0 ? null : result.filePaths[0]
  })

  ipcMain.handle('games:pick-folder', async (): Promise<string | null> => {
    const win = BrowserWindow.getFocusedWindow() ?? BrowserWindow.getAllWindows()[0]
    const result = await dialog.showOpenDialog(win, {
      title: 'Select games folder to scan',
      properties: ['openDirectory']
    })
    return result.canceled || result.filePaths.length === 0 ? null : result.filePaths[0]
  })

  ipcMain.handle('games:pick-save-folder', async (): Promise<string | null> => {
    const win = BrowserWindow.getFocusedWindow() ?? BrowserWindow.getAllWindows()[0]
    const result = await dialog.showOpenDialog(win, {
      title: 'Select game save-data folder',
      properties: ['openDirectory']
    })
    return result.canceled || result.filePaths.length === 0 ? null : result.filePaths[0]
  })

  // ── CRUD ──────────────────────────────────────────────────────────────────

  ipcMain.handle('games:add', async (_e, input: unknown): Promise<WriteResult> => {
    try {
      if (typeof input !== 'object' || input === null) return { ok: false, error: 'Invalid input.' }
      const { games } = loadGames()
      const raw = input as RawGame
      const id = makeId(typeof raw.name === 'string' ? raw.name : 'game', games)
      const result = validateEntry({ ...raw, id }, games.length)
      if (typeof result === 'string') return { ok: false, error: result }
      games.push(result)
      saveGames(games)
      return { ok: true, game: await toEntry(result) }
    } catch (err) {
      return {
        ok: false,
        error: `Could not save game: ${err instanceof Error ? err.message : String(err)}`
      }
    }
  })

  ipcMain.handle('games:edit', async (_e, id: unknown, patch: unknown): Promise<WriteResult> => {
    if (typeof id !== 'string' || !id.trim()) return { ok: false, error: 'Invalid game id.' }
    if (typeof patch !== 'object' || patch === null) return { ok: false, error: 'Invalid patch.' }
    try {
      const { games, parseError } = loadGames()
      if (parseError) return { ok: false, error: parseError }
      const idx = games.findIndex((g) => g.id === id)
      if (idx === -1) return { ok: false, error: `Game "${id}" not found in games.json.` }
      const existing = games[idx]
      const p = patch as RawGame
      const merged: RawGame = {
        id: existing.id,
        name: p.name ?? existing.name,
        exe: p.exe ?? existing.exe,
        args: p.args ?? existing.args,
        uri: p.uri ?? existing.uri,
        cover: p.cover ?? existing.cover,
        color: p.color ?? existing.color,
        notes: p.notes ?? existing.notes,
        tags: p.tags ?? existing.tags,
        savePath: p.savePath ?? existing.savePath
      }
      const result = validateEntry(merged, idx)
      if (typeof result === 'string') return { ok: false, error: result }
      if (p.exe || p.cover) {
        clearLocalArtCache(existing.exe)
        if (typeof p.exe === 'string') clearLocalArtCache(p.exe)
      }
      games[idx] = result
      saveGames(games)
      return { ok: true, game: await toEntry(result) }
    } catch (err) {
      return {
        ok: false,
        error: `Could not update game: ${err instanceof Error ? err.message : String(err)}`
      }
    }
  })

  ipcMain.handle('games:remove', (_e, id: unknown): LaunchResult => {
    if (typeof id !== 'string' || !id.trim()) return { ok: false, error: 'Invalid game id.' }
    try {
      const { games, parseError } = loadGames()
      if (parseError) return { ok: false, error: parseError }
      const before = games.length
      const filtered = games.filter((g) => g.id !== id)
      if (filtered.length === before) return { ok: false, error: `Game "${id}" not found.` }
      saveGames(filtered)
      return { ok: true }
    } catch (err) {
      return {
        ok: false,
        error: `Could not remove game: ${err instanceof Error ? err.message : String(err)}`
      }
    }
  })

  // ── Store + PC folder scanning ────────────────────────────────────────────

  ipcMain.handle('games:scan', async (): Promise<ScanCandidate[]> => {
    try {
      const detected = await scanPcGames(regQuery, regQuerySubkeys)
      return markDuplicates(detected, loadGames().games)
    } catch (err) {
      console.error('games:scan error:', err instanceof Error ? err.message : String(err))
      return []
    }
  })

  ipcMain.handle('games:scan-folder', (_e, folderPath: unknown): ScanCandidate[] => {
    if (typeof folderPath !== 'string' || !folderPath.trim()) return []
    if (!isAbsolute(folderPath) || !existsSync(folderPath)) return []
    try {
      return markDuplicates(scanSmartFolder(folderPath), loadGames().games)
    } catch {
      return []
    }
  })

  ipcMain.handle('games:scan-watched', (): ScanCandidate[] => {
    const { watchedFolders } = loadSettings()
    if (!watchedFolders || watchedFolders.length === 0) return []
    const all: RawScanCandidate[] = []
    for (const folder of watchedFolders) {
      if (isAbsolute(folder) && existsSync(folder)) {
        try {
          all.push(...scanSmartFolder(folder))
        } catch {
          // ignore unreadable watched folder
        }
      }
    }
    const existing = loadGames().games
    const seen = new Set<string>()
    const deduped: RawScanCandidate[] = []
    for (const c of all) {
      const key = (c.exe ?? c.uri ?? c.name).toLowerCase()
      if (seen.has(key)) continue
      seen.add(key)
      deduped.push(c)
    }
    return markDuplicates(deduped, existing).filter((c) => !c.alreadyInLibrary)
  })

  ipcMain.handle(
    'games:find-duplicates',
    (): {
      groups: Array<{ reason: string; games: Array<{ id: string; name: string; totalMs: number }> }>
    } => {
      const { games } = loadGames()
      const playtime = loadPlaytime()
      const buckets = new Map<string, { reason: string; items: Game[] }>()

      const addToBucket = (key: string, reason: string, g: Game): void => {
        const entry = buckets.get(key)
        if (!entry) buckets.set(key, { reason, items: [g] })
        else if (!entry.items.some((x) => x.id === g.id)) entry.items.push(g)
      }

      for (const g of games) {
        if (g.exe) {
          addToBucket(`exe:${g.exe.toLowerCase()}`, 'Same executable path', g)
          addToBucket(`dir:${dirname(g.exe).toLowerCase()}`, 'Same install folder', g)
        }
        const normName = g.name.toLowerCase().replace(/[^a-z0-9]/g, '')
        if (normName.length >= 3) {
          addToBucket(`name:${normName}`, 'Similar game title', g)
        }
      }

      const seenPairs = new Set<string>()
      const groups: Array<{
        reason: string
        games: Array<{ id: string; name: string; totalMs: number }>
      }> = []

      for (const { reason, items } of buckets.values()) {
        if (items.length < 2) continue
        const pairKey = items
          .map((g) => g.id)
          .sort()
          .join('|')
        if (seenPairs.has(pairKey)) continue
        seenPairs.add(pairKey)
        const sorted = [...items].sort((a, b) => {
          const scoreA = (playtime[a.id]?.totalMs ?? 0) + (a.cover ? 1000 : 0)
          const scoreB = (playtime[b.id]?.totalMs ?? 0) + (b.cover ? 1000 : 0)
          return scoreB - scoreA
        })
        groups.push({
          reason,
          games: sorted.map((g) => ({
            id: g.id,
            name: g.name,
            totalMs: playtime[g.id]?.totalMs ?? 0
          }))
        })
      }

      return { groups }
    }
  )

  ipcMain.handle('games:merge-duplicate', (_e, payload: unknown): LaunchResult => {
    if (typeof payload !== 'object' || payload === null) {
      return { ok: false, error: 'Invalid merge payload.' }
    }
    const { keepId, removeId } = payload as Record<string, unknown>
    if (typeof keepId !== 'string' || typeof removeId !== 'string' || keepId === removeId) {
      return { ok: false, error: 'Invalid game ids for merge.' }
    }
    try {
      const { games, parseError } = loadGames()
      if (parseError) return { ok: false, error: parseError }
      const keepIdx = games.findIndex((g) => g.id === keepId)
      const remIdx = games.findIndex((g) => g.id === removeId)
      if (keepIdx === -1 || remIdx === -1) {
        return { ok: false, error: 'One or both games were not found.' }
      }
      const keep = games[keepIdx]
      const rem = games[remIdx]
      const mergedTags = Array.from(new Set([...(keep.tags ?? []), ...(rem.tags ?? [])])).slice(
        0,
        20
      )
      games[keepIdx] = {
        ...keep,
        exe: keep.exe ?? rem.exe,
        uri: keep.uri ?? rem.uri,
        cover: keep.cover ?? rem.cover,
        savePath: keep.savePath ?? rem.savePath,
        notes: keep.notes || rem.notes || undefined,
        tags: mergedTags.length > 0 ? mergedTags : undefined
      }
      const filtered = games.filter((g) => g.id !== removeId)
      saveGames(filtered)

      const pt = loadPlaytime()
      const ptKeep = pt[keepId]
      const ptRem = pt[removeId]
      if (ptRem) {
        const lastA = Date.parse(ptKeep?.lastPlayed ?? '') || 0
        const lastB = Date.parse(ptRem.lastPlayed ?? '') || 0
        const firstA = Date.parse(ptKeep?.firstPlayed ?? '') || Infinity
        const firstB = Date.parse(ptRem.firstPlayed ?? '') || Infinity
        pt[keepId] = {
          id: keepId,
          totalMs: (ptKeep?.totalMs ?? 0) + (ptRem.totalMs ?? 0),
          sessions: (ptKeep?.sessions ?? 0) + (ptRem.sessions ?? 0),
          lastPlayed: lastB > lastA ? ptRem.lastPlayed : (ptKeep?.lastPlayed ?? ''),
          firstPlayed:
            firstB < firstA
              ? (ptRem.firstPlayed ?? ptKeep?.firstPlayed ?? '')
              : (ptKeep?.firstPlayed ?? '')
        }
        delete pt[removeId]
        savePlaytime(pt)
      }
      return { ok: true }
    } catch (err) {
      return { ok: false, error: err instanceof Error ? err.message : String(err) }
    }
  })

  // ── Settings ──────────────────────────────────────────────────────────────

  ipcMain.handle('settings:get', (): Settings => {
    return loadSettings()
  })

  ipcMain.handle('settings:set', (_e, patch: unknown): LaunchResult => {
    if (typeof patch !== 'object' || patch === null) return { ok: false, error: 'Invalid patch.' }
    try {
      const p = patch as Record<string, unknown>
      const safe: Partial<Settings> = {}
      if (typeof p.steamGridDbApiKey === 'string') safe.steamGridDbApiKey = p.steamGridDbApiKey
      if (typeof p.minimizeOnLaunch === 'boolean') safe.minimizeOnLaunch = p.minimizeOnLaunch
      if (typeof p.autoBackupSaves === 'boolean') safe.autoBackupSaves = p.autoBackupSaves
      if (typeof p.onboardingCompleted === 'boolean')
        safe.onboardingCompleted = p.onboardingCompleted
      if (Array.isArray(p.watchedFolders)) {
        safe.watchedFolders = p.watchedFolders
          .filter((f): f is string => typeof f === 'string')
          .map((f) => f.trim())
          .filter((f) => f.length > 0 && isAbsolute(f))
          .slice(0, 10)
      }
      if (typeof p.gamesJsonPath === 'string')
        safe.gamesJsonPath = p.gamesJsonPath.trim() || undefined
      if (typeof p.firebase === 'object' && p.firebase !== null) {
        const fb = p.firebase as Record<string, unknown>
        if (
          typeof fb.apiKey === 'string' &&
          typeof fb.projectId === 'string' &&
          typeof fb.storageBucket === 'string'
        ) {
          safe.firebase = {
            apiKey: fb.apiKey,
            projectId: fb.projectId,
            storageBucket: fb.storageBucket,
            authDomain: typeof fb.authDomain === 'string' ? fb.authDomain : ''
          }
        }
      }
      saveSettings(safe)
      return { ok: true }
    } catch (err) {
      return {
        ok: false,
        error: `Could not save settings: ${err instanceof Error ? err.message : String(err)}`
      }
    }
  })

  ipcMain.handle('settings:get-login-item', (): { enabled: boolean } => ({
    enabled: app.getLoginItemSettings().openAtLogin
  }))

  ipcMain.handle('settings:set-login-item', (_e, payload: unknown): LaunchResult => {
    if (typeof payload !== 'object' || payload === null)
      return { ok: false, error: 'Invalid payload.' }
    const p = payload as Record<string, unknown>
    if (typeof p.enabled !== 'boolean') return { ok: false, error: '"enabled" must be a boolean.' }
    try {
      app.setLoginItemSettings({ openAtLogin: p.enabled })
      return { ok: true }
    } catch (err) {
      return {
        ok: false,
        error: `Could not update login item: ${err instanceof Error ? err.message : String(err)}`
      }
    }
  })

  // ── Pill ──────────────────────────────────────────────────────────────────

  ipcMain.handle('pill:hide', (): void => {
    hidePillWindow()
  })

  // ── Cover art (SteamGridDB) ───────────────────────────────────────────────

  ipcMain.handle('games:fetch-art', async (_e, id: unknown): Promise<WriteResult> => {
    if (typeof id !== 'string' || !id.trim()) return { ok: false, error: 'Invalid game id.' }
    const { steamGridDbApiKey } = loadSettings()
    if (!steamGridDbApiKey)
      return {
        ok: false,
        error: 'No SteamGridDB API key set. Add one in Settings to fetch cover art.'
      }
    const { games } = loadGames()
    const game = games.find((g) => g.id === id)
    if (!game) return { ok: false, error: `Game "${id}" not found.` }
    const { coverUrl, heroUrl, logoUrl } = await fetchSgdbArt(
      game.name,
      game.uri,
      steamGridDbApiKey
    )
    const dir = artCacheDir()
    if (coverUrl) await downloadAndCache(coverUrl, join(dir, `${game.id}-cover.png`))
    if (heroUrl) await downloadAndCache(heroUrl, join(dir, `${game.id}-hero.png`))
    if (logoUrl) await downloadAndCache(logoUrl, join(dir, `${game.id}-logo.png`))
    if (!coverUrl && !heroUrl && !logoUrl)
      return { ok: false, error: `No art found for "${game.name}" on SteamGridDB.` }
    return { ok: true, game: await toEntry(game) }
  })

  ipcMain.handle('games:fetch-art-all', async (): Promise<{ ok: boolean; queued: number }> => {
    const { steamGridDbApiKey } = loadSettings()
    if (!steamGridDbApiKey) return { ok: false, queued: 0 }
    const { games } = loadGames()
    const needsArt = games.filter((g) => {
      const { cover, hero, logo } = cachedArtPaths(g.id)
      return !g.cover && !cover && !hero && !logo
    })
    if (needsArt.length === 0) return { ok: true, queued: 0 }

    void (async () => {
      const dir = artCacheDir()
      let done = 0
      const total = needsArt.length
      for (const game of needsArt) {
        const { coverUrl, heroUrl, logoUrl } = await fetchSgdbArt(
          game.name,
          game.uri,
          steamGridDbApiKey
        )
        if (coverUrl) await downloadAndCache(coverUrl, join(dir, `${game.id}-cover.png`))
        if (heroUrl) await downloadAndCache(heroUrl, join(dir, `${game.id}-hero.png`))
        if (logoUrl) await downloadAndCache(logoUrl, join(dir, `${game.id}-logo.png`))
        done++
        const event: ArtProgressEvent = {
          id: game.id,
          name: game.name,
          done,
          total,
          ok: !!(coverUrl || heroUrl || logoUrl)
        }
        BrowserWindow.getAllWindows()[0]?.webContents.send('art:progress', event)
      }
      BrowserWindow.getAllWindows()[0]?.webContents.send('art:done')
    })()

    return { ok: true, queued: needsArt.length }
  })

  ipcMain.handle(
    'games:search-art',
    async (
      _e,
      id: unknown,
      kind: unknown
    ): Promise<{ ok: boolean; items: ArtSearchItem[]; error?: string }> => {
      if (typeof id !== 'string' || !id.trim())
        return { ok: false, items: [], error: 'Invalid game id.' }
      if (kind !== 'cover' && kind !== 'hero' && kind !== 'logo') {
        return { ok: false, items: [], error: 'Invalid artwork category.' }
      }
      const { steamGridDbApiKey } = loadSettings()
      if (!steamGridDbApiKey) {
        return {
          ok: false,
          items: [],
          error: 'Add a SteamGridDB API key in Settings to browse SteamGridDB artwork.'
        }
      }
      const game = loadGames().games.find((g) => g.id === id)
      if (!game) return { ok: false, items: [], error: 'Game not found.' }
      try {
        const items = await searchSgdbArtOptions(game.name, game.uri, kind, steamGridDbApiKey)
        return { ok: true, items }
      } catch {
        return { ok: false, items: [], error: 'Could not reach SteamGridDB.' }
      }
    }
  )

  ipcMain.handle(
    'games:apply-art',
    async (_e, id: unknown, kind: unknown, url: unknown): Promise<WriteResult> => {
      if (typeof id !== 'string' || !id.trim()) return { ok: false, error: 'Invalid game id.' }
      if (kind !== 'cover' && kind !== 'hero' && kind !== 'logo') {
        return { ok: false, error: 'Invalid artwork category.' }
      }
      if (typeof url !== 'string' || !/^https:\/\/cdn2?\.steamgriddb\.com\//i.test(url)) {
        return { ok: false, error: 'Invalid SteamGridDB image URL.' }
      }
      const game = loadGames().games.find((g) => g.id === id)
      if (!game) return { ok: false, error: 'Game not found.' }
      const dest = join(artCacheDir(), `${game.id}-${kind}.png`)
      const saved = await downloadAndCache(url, dest)
      if (!saved) return { ok: false, error: 'Failed to download selected artwork.' }
      return { ok: true, game: await toEntry(game) }
    }
  )

  // ── Play time ─────────────────────────────────────────────────────────────

  ipcMain.handle('playtime:get', (_e, id: unknown): PlayRecord | null => {
    if (typeof id !== 'string' || !id.trim()) return null
    return loadPlaytime()[id] ?? null
  })

  ipcMain.handle('playtime:get-all', (): PlaytimeMap => loadPlaytime())

  ipcMain.handle('playtime:stats', (_e, id: unknown): PlayStats => {
    if (typeof id !== 'string' || !id.trim())
      return {
        sessions: 0,
        totalMs: 0,
        avgSessionMs: 0,
        longestSessionMs: 0,
        firstPlayed: '',
        lastPlayed: ''
      }
    return computePlayStats(id)
  })

  // ── Library export / import ───────────────────────────────────────────────

  ipcMain.handle('games:export', async (): Promise<LaunchResult> => {
    const win = BrowserWindow.getFocusedWindow() ?? BrowserWindow.getAllWindows()[0]
    try {
      const result = await dialog.showSaveDialog(win, {
        title: 'Export library',
        defaultPath: 'sky-launcher-games.json',
        filters: [{ name: 'JSON', extensions: ['json'] }]
      })
      if (result.canceled || !result.filePath) return { ok: false, error: 'Cancelled.' }
      const content = readFileSync(gamesFile(), 'utf-8')
      writeFileSync(result.filePath, content, 'utf-8')
      return { ok: true }
    } catch (err) {
      return {
        ok: false,
        error: `Export failed: ${err instanceof Error ? err.message : String(err)}`
      }
    }
  })

  ipcMain.handle(
    'games:import',
    async (): Promise<{
      ok: boolean
      filePath?: string
      games?: GameEntry[]
      warnings?: string[]
      error?: string
    }> => {
      const win = BrowserWindow.getFocusedWindow() ?? BrowserWindow.getAllWindows()[0]
      try {
        const result = await dialog.showOpenDialog(win, {
          title: 'Import library',
          properties: ['openFile'],
          filters: [{ name: 'JSON', extensions: ['json'] }]
        })
        if (result.canceled || result.filePaths.length === 0)
          return { ok: false, error: 'Cancelled.' }
        const filePath = result.filePaths[0]
        let raw: unknown
        try {
          raw = JSON.parse(readFileSync(filePath, 'utf-8'))
        } catch (err) {
          return {
            ok: false,
            error: `Could not parse file: ${err instanceof Error ? err.message : String(err)}`
          }
        }
        if (!Array.isArray(raw)) return { ok: false, error: 'File must contain a JSON array.' }
        const games: Game[] = [],
          warnings: string[] = []
        ;(raw as RawGame[]).forEach((entry, i) => {
          const r = validateEntry(entry, i)
          if (typeof r === 'string') warnings.push(r)
          else games.push(r)
        })
        return { ok: true, filePath, games: await Promise.all(games.map(toEntry)), warnings }
      } catch (err) {
        return {
          ok: false,
          error: `Import failed: ${err instanceof Error ? err.message : String(err)}`
        }
      }
    }
  )

  ipcMain.handle('games:import-confirm', (_e, filePath: unknown): LaunchResult => {
    if (typeof filePath !== 'string' || !filePath.trim())
      return { ok: false, error: 'Invalid file path.' }
    if (!isAbsolute(filePath)) return { ok: false, error: 'File path must be absolute.' }
    if (!existsSync(filePath)) return { ok: false, error: 'File no longer exists.' }
    try {
      let raw: unknown
      try {
        raw = JSON.parse(readFileSync(filePath, 'utf-8'))
      } catch (err) {
        return {
          ok: false,
          error: `Could not parse file: ${err instanceof Error ? err.message : String(err)}`
        }
      }
      if (!Array.isArray(raw)) return { ok: false, error: 'File must contain a JSON array.' }
      const games: Game[] = [],
        warnings: string[] = []
      ;(raw as RawGame[]).forEach((entry, i) => {
        const r = validateEntry(entry, i)
        if (typeof r === 'string') warnings.push(r)
        else games.push(r)
      })
      void warnings
      saveGames(games)
      return { ok: true }
    } catch (err) {
      return {
        ok: false,
        error: `Could not import library: ${err instanceof Error ? err.message : String(err)}`
      }
    }
  })

  // ── Firebase Auth ─────────────────────────────────────────────────────────
  // Auth runs in the renderer via Firebase JS SDK (src/lib/firebase.ts).
  // The renderer calls authSignIn/authSignUp/authSignOut/getAuthUser directly
  // using the SDK, then passes the idToken here for cloud operations.

  // ── Cloud sync (Firestore) ─────────────────────────────────────────────────

  ipcMain.handle('cloud:sync-profile', async (_e, payload: unknown): Promise<LaunchResult> => {
    if (typeof payload !== 'object' || payload === null)
      return { ok: false, error: 'Invalid payload.' }
    const p = payload as Record<string, unknown>
    if (typeof p.idToken !== 'string' || !p.idToken)
      return { ok: false, error: 'No auth token provided. Sign in first.' }
    if (typeof p.uid !== 'string' || !p.uid) return { ok: false, error: 'No uid provided.' }

    const settings = loadSettings()
    const projectId = settings.firebase?.projectId || 'sky-launcher-q847'

    const { games } = loadGames()
    const playtime = loadPlaytime()
    const playerProfile = loadPlayerProfile()
    const { summary: achSummary } = computeAchievements(games, playtime, playerProfile, true)

    const profile: Record<string, unknown> = {
      updatedAt: new Date().toISOString(),
      gameCount: games.length,
      gameIds: games.map((g) => g.id),
      playtime: JSON.stringify(playtime),
      playerProfile: JSON.stringify({
        gamertag: playerProfile.gamertag,
        tagNumber: playerProfile.tagNumber,
        handle: playerProfile.handle,
        presence: playerProfile.presence,
        bio: playerProfile.bio,
        clubs: playerProfile.clubs,
        socialLinks: playerProfile.socialLinks
      }),
      gamerscore: JSON.stringify({
        earnedPoints: achSummary.earnedPoints,
        totalPoints: achSummary.totalPoints,
        unlockedCount: achSummary.unlockedCount,
        totalCount: achSummary.totalCount
      }),
      settings: JSON.stringify({
        minimizeOnLaunch: settings.minimizeOnLaunch,
        autoBackupSaves: settings.autoBackupSaves
      })
    }

    const gamesData: Record<string, unknown> = {}
    for (const g of games) {
      gamesData[g.id] = {
        name: g.name,
        color: g.color ?? '',
        tags: JSON.stringify(g.tags ?? []),
        notes: g.notes ?? '',
        uri: g.uri ?? ''
      }
    }
    profile.games = JSON.stringify(gamesData)

    const ok = await firestoreWrite(projectId, `users/${p.uid}/profile/data`, profile, p.idToken)
    return ok
      ? { ok: true }
      : { ok: false, error: 'Firestore write failed. Check your Firebase config.' }
  })

  ipcMain.handle(
    'cloud:restore-profile',
    async (
      _e,
      payload: unknown
    ): Promise<{ ok: boolean; restoredGames?: number; error?: string }> => {
      if (typeof payload !== 'object' || payload === null) {
        return { ok: false, error: 'Invalid payload.' }
      }
      const p = payload as Record<string, unknown>
      if (typeof p.idToken !== 'string' || !p.idToken) {
        return { ok: false, error: 'No auth token provided. Sign in first.' }
      }
      if (typeof p.uid !== 'string' || !p.uid) return { ok: false, error: 'No uid provided.' }

      const settings = loadSettings()
      const projectId = settings.firebase?.projectId || 'sky-launcher-q847'
      const doc = await firestoreRead(projectId, `users/${p.uid}/profile/data`, p.idToken)
      if (!doc) {
        return {
          ok: false,
          error: 'No cloud backup found yet for this account. Run Sync profile first.'
        }
      }

      if (typeof doc.playerProfile === 'string') {
        try {
          const parsedProfile = JSON.parse(doc.playerProfile) as Record<string, unknown>
          updatePlayerProfile(parsedProfile)
        } catch {
          // ignore malformed remote profile JSON
        }
      }

      if (typeof doc.playtime === 'string') {
        try {
          const remotePt = JSON.parse(doc.playtime) as Record<string, Partial<PlayRecord>>
          const localPt = loadPlaytime()
          for (const [gid, rec] of Object.entries(remotePt)) {
            if (!rec || typeof rec.totalMs !== 'number') continue
            const cur = localPt[gid]
            const remoteLast = Date.parse(rec.lastPlayed ?? '') || 0
            const localLast = Date.parse(cur?.lastPlayed ?? '') || 0
            localPt[gid] = {
              id: gid,
              totalMs: Math.max(cur?.totalMs ?? 0, rec.totalMs),
              sessions: Math.max(cur?.sessions ?? 0, rec.sessions ?? 0),
              lastPlayed: remoteLast > localLast ? (rec.lastPlayed ?? '') : (cur?.lastPlayed ?? ''),
              firstPlayed: cur?.firstPlayed || rec.firstPlayed || ''
            }
          }
          savePlaytime(localPt)
        } catch {
          // ignore malformed playtime JSON
        }
      }

      let restoredGames = 0
      if (typeof doc.games === 'string') {
        try {
          const remoteGames = JSON.parse(doc.games) as Record<
            string,
            { name?: string; color?: string; tags?: string; notes?: string }
          >
          const { games } = loadGames()
          let changed = false
          for (const g of games) {
            const match =
              remoteGames[g.id] ??
              Object.values(remoteGames).find(
                (rg) => rg.name?.trim().toLowerCase() === g.name.trim().toLowerCase()
              )
            if (!match) continue
            if (!g.notes && typeof match.notes === 'string' && match.notes.trim()) {
              g.notes = match.notes.trim().slice(0, 500)
              changed = true
            }
            if (
              !g.color &&
              typeof match.color === 'string' &&
              /^#[0-9a-f]{6}$/i.test(match.color)
            ) {
              g.color = match.color
              changed = true
            }
            if (typeof match.tags === 'string') {
              try {
                const parsedTags = JSON.parse(match.tags) as unknown
                if (Array.isArray(parsedTags)) {
                  const cleanTags = parsedTags.filter((t): t is string => typeof t === 'string')
                  const merged = Array.from(new Set([...(g.tags ?? []), ...cleanTags])).slice(0, 20)
                  if (merged.length > (g.tags?.length ?? 0)) {
                    g.tags = merged
                    changed = true
                  }
                }
              } catch {
                // ignore malformed tags
              }
            }
            restoredGames++
          }
          if (changed) saveGames(games)
        } catch {
          // ignore malformed games JSON
        }
      }

      if (typeof doc.settings === 'string') {
        try {
          const rs = JSON.parse(doc.settings) as Record<string, unknown>
          const patch: Partial<Settings> = {}
          if (typeof rs.minimizeOnLaunch === 'boolean') patch.minimizeOnLaunch = rs.minimizeOnLaunch
          if (typeof rs.autoBackupSaves === 'boolean') patch.autoBackupSaves = rs.autoBackupSaves
          if (Object.keys(patch).length > 0) saveSettings(patch)
        } catch {
          // ignore
        }
      }

      return { ok: true, restoredGames }
    }
  )

  // ── Save backup / restore ─────────────────────────────────────────────────

  ipcMain.handle(
    'save:backup',
    async (_e, id: unknown, payload: unknown): Promise<LaunchResult> => {
      if (typeof id !== 'string' || !id.trim()) return { ok: false, error: 'Invalid game id.' }
      if (typeof payload !== 'object' || payload === null)
        return { ok: false, error: 'Invalid payload.' }
      const p = payload as Record<string, unknown>
      if (typeof p.idToken !== 'string' || !p.idToken)
        return { ok: false, error: 'No auth token. Sign in first.' }

      const settings = loadSettings()
      if (!settings.firebase) return { ok: false, error: 'Firebase is not configured.' }

      const { games } = loadGames()
      const game = games.find((g) => g.id === id)
      if (!game) return { ok: false, error: `Game "${id}" not found.` }
      if (!game.savePath)
        return {
          ok: false,
          error: `"${game.name}" has no save folder set. Edit the game to add one.`
        }
      if (!existsSync(game.savePath))
        return {
          ok: false,
          error: `Save folder not found: "${game.savePath}". Check the path is correct.`
        }

      const zipPath = join(savesDir(), `${game.id}-backup.zip`)
      const zipped = await zipFolder(game.savePath, zipPath)
      if (!zipped.ok) return { ok: false, error: `Could not zip save folder: ${zipped.error}` }

      const uploaded = await uploadSaveZip(game.id, zipPath, p.idToken, settings.firebase)
      return uploaded
        ? { ok: true }
        : {
            ok: false,
            error: 'Upload to Firebase Storage failed. Check your connection and Firebase config.'
          }
    }
  )

  ipcMain.handle(
    'save:restore',
    async (_e, id: unknown, payload: unknown): Promise<LaunchResult> => {
      if (typeof id !== 'string' || !id.trim()) return { ok: false, error: 'Invalid game id.' }
      if (typeof payload !== 'object' || payload === null)
        return { ok: false, error: 'Invalid payload.' }
      const p = payload as Record<string, unknown>
      if (typeof p.idToken !== 'string' || !p.idToken)
        return { ok: false, error: 'No auth token. Sign in first.' }

      const settings = loadSettings()
      if (!settings.firebase) return { ok: false, error: 'Firebase is not configured.' }

      const { games } = loadGames()
      const game = games.find((g) => g.id === id)
      if (!game) return { ok: false, error: `Game "${id}" not found.` }
      if (!game.savePath) return { ok: false, error: `"${game.name}" has no save folder set.` }

      try {
        const encodedPath = encodeURIComponent(
          `saves/${settings.firebase.storageBucket.split('.')[0]}/${game.id}/latest.zip`
        )
        const downloadUrl = `https://firebasestorage.googleapis.com/v0/b/${settings.firebase.storageBucket}/o/${encodedPath}?alt=media`
        const { status, body } = await netFetchBinary(downloadUrl, {
          headers: { Authorization: `Bearer ${p.idToken}` }
        })
        if (status !== 200) return { ok: false, error: `No cloud backup found for "${game.name}".` }

        const zipPath = join(savesDir(), `${game.id}-restore.zip`)
        writeFileSync(zipPath, body)

        const extracted = await unzipToFolder(zipPath, game.savePath)
        return extracted.ok
          ? { ok: true }
          : { ok: false, error: `Could not extract save files: ${extracted.error}` }
      } catch (err) {
        return {
          ok: false,
          error: `Restore failed: ${err instanceof Error ? err.message : String(err)}`
        }
      }
    }
  )

  autoUpdater.autoDownload = true
  autoUpdater.autoInstallOnAppQuit = true

  const broadcastUpdate = (channel: string, version: string): void => {
    for (const w of BrowserWindow.getAllWindows()) {
      if (!w.isDestroyed()) w.webContents.send(channel, { version })
    }
  }

  autoUpdater.on('update-available', (info) => {
    broadcastUpdate('update:available', info.version)
  })

  autoUpdater.on('update-downloaded', (info) => {
    broadcastUpdate('update:downloaded', info.version)
  })

  autoUpdater.on('error', (err) => {
    console.warn('[autoUpdater]', err instanceof Error ? err.message : String(err))
  })

  ipcMain.handle('update:check', async () => {
    if (is.dev) {
      return { ok: false, error: 'Update checks are disabled in development mode.' }
    }
    try {
      const res = await autoUpdater.checkForUpdates()
      return { ok: true, version: res?.updateInfo?.version }
    } catch (err) {
      return { ok: false, error: err instanceof Error ? err.message : String(err) }
    }
  })

  ipcMain.handle('update:install', () => {
    if (is.dev) return { ok: false, error: 'Cannot install updates in development mode.' }
    autoUpdater.quitAndInstall()
    return { ok: true }
  })

  ipcMain.handle('auth:google-signin', async () => {
    const win = BrowserWindow.getFocusedWindow() ?? BrowserWindow.getAllWindows()[0]
    return signInWithGoogleDesktop(win)
  })

  // ── Player Profile & Achievements ─────────────────────────────────────────

  const broadcastNewAchievements = (items: AchievementItem[]): void => {
    if (items.length === 0) return
    for (const win of BrowserWindow.getAllWindows()) {
      if (!win.isDestroyed()) {
        for (const item of items) win.webContents.send('achievement:unlocked', item)
      }
    }
  }

  ipcMain.handle('profile:get', () => loadPlayerProfile())

  ipcMain.handle('profile:update', (_e, patch: unknown) => {
    if (typeof patch !== 'object' || patch === null) return { ok: false, error: 'Invalid patch.' }
    try {
      const profile = updatePlayerProfile(patch as Record<string, unknown>)
      return { ok: true, profile }
    } catch (err) {
      return { ok: false, error: err instanceof Error ? err.message : String(err) }
    }
  })

  const pickAndSaveProfileImg = async (
    kind: 'avatar' | 'banner'
  ): Promise<{ ok: boolean; profile?: PlayerProfile; canceled?: boolean; error?: string }> => {
    const win = BrowserWindow.getFocusedWindow() ?? BrowserWindow.getAllWindows()[0]
    const result = await dialog.showOpenDialog(win, {
      title: kind === 'avatar' ? 'Select profile picture' : 'Select profile banner',
      properties: ['openFile'],
      filters: [{ name: 'Images', extensions: ['png', 'jpg', 'jpeg', 'webp'] }]
    })
    if (result.canceled || result.filePaths.length === 0) return { ok: false, canceled: true }
    try {
      const profile = saveProfileImage(kind, result.filePaths[0])
      return { ok: true, profile }
    } catch (err) {
      return { ok: false, error: err instanceof Error ? err.message : String(err) }
    }
  }

  ipcMain.handle('profile:pick-avatar', () => pickAndSaveProfileImg('avatar'))
  ipcMain.handle('profile:pick-banner', () => pickAndSaveProfileImg('banner'))

  ipcMain.handle('profile:open-social', async (_e, url: unknown): Promise<LaunchResult> => {
    if (typeof url !== 'string' || !/^https:\/\//i.test(url.trim())) {
      return { ok: false, error: 'Only https:// links are allowed.' }
    }
    try {
      await shell.openExternal(url.trim())
      return { ok: true }
    } catch (err) {
      return { ok: false, error: err instanceof Error ? err.message : String(err) }
    }
  })

  ipcMain.handle('achievements:get', (_e, opts: unknown): AchievementsSummary => {
    const signedIn =
      typeof opts === 'object' &&
      opts !== null &&
      Boolean((opts as { signedIn?: unknown }).signedIn)
    const { summary, newlyUnlocked } = computeAchievements(
      loadGames().games,
      loadPlaytime(),
      loadPlayerProfile(),
      signedIn
    )
    broadcastNewAchievements(newlyUnlocked)
    return summary
  })

  ipcMain.handle('achievements:add-custom', (_e, input: unknown): LaunchResult => {
    if (typeof input !== 'object' || input === null) return { ok: false, error: 'Invalid input.' }
    const p = input as Record<string, unknown>
    if (typeof p.title !== 'string' || !p.title.trim()) {
      return { ok: false, error: 'Enter an achievement title.' }
    }
    try {
      addCustomAchievement({
        title: p.title,
        description: typeof p.description === 'string' ? p.description : undefined,
        gameId: typeof p.gameId === 'string' ? p.gameId : undefined,
        gameName: typeof p.gameName === 'string' ? p.gameName : undefined,
        points: typeof p.points === 'number' ? p.points : undefined
      })
      return { ok: true }
    } catch (err) {
      return { ok: false, error: err instanceof Error ? err.message : String(err) }
    }
  })

  ipcMain.handle('achievements:toggle-custom', (_e, id: unknown): LaunchResult => {
    if (typeof id !== 'string' || !id.trim()) return { ok: false, error: 'Invalid id.' }
    const ok = toggleCustomAchievement(id)
    return ok ? { ok: true } : { ok: false, error: 'Custom achievement not found.' }
  })

  ipcMain.handle('achievements:remove-custom', (_e, id: unknown): LaunchResult => {
    if (typeof id !== 'string' || !id.trim()) return { ok: false, error: 'Invalid id.' }
    const ok = removeCustomAchievement(id)
    return ok ? { ok: true } : { ok: false, error: 'Custom achievement not found.' }
  })

  createWindow()
  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow()
  })
})

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit()
})
