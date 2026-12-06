import { app, nativeImage } from 'electron'
import { existsSync, readFileSync, writeFileSync } from 'fs'
import { basename, dirname, extname, isAbsolute, join } from 'path'

export type AchievementItem = {
  id: string
  title: string
  description: string
  points: number
  unlocked: boolean
  unlockedAt?: string
  category: 'game' | 'milestone' | 'custom'
  gameId?: string
  gameName?: string
  icon?: string
  progress?: number
  progressLabel?: string
}

export type AchievementsSummary = {
  totalPoints: number
  earnedPoints: number
  unlockedCount: number
  totalCount: number
  items: AchievementItem[]
}

export type CustomAchievementInput = {
  title: string
  description?: string
  gameId?: string
  gameName?: string
  points?: number
}

export type AchievementGameInput = {
  id: string
  name: string
  exe?: string
  notes?: string
  tags?: string[]
}

export type AchievementPlayRecord = {
  id: string
  lastPlayed: string
  totalMs: number
  sessions?: number
  firstPlayed?: string
}

export type AchievementPlaytimeMap = Record<string, AchievementPlayRecord>

export type AchievementProfileInput = {
  gamertag: string
  bio: string
  socialLinks: unknown[]
}

type StoredCustomAchievement = {
  id: string
  title: string
  description: string
  points: number
  unlocked: boolean
  unlockedAt?: string
  gameId?: string
  gameName?: string
}

const BIN_SUBDIRS = new Set([
  'bin',
  'bin32',
  'bin64',
  'win32',
  'win64',
  'x64',
  'x86',
  'binaries',
  'release',
  'retail',
  'system',
  'support'
])

const MAX_ACHIEVEMENTS_PER_GAME = 40
const iconDataCache = new Map<string, string>()

function stripBom(raw: string): string {
  return raw.charCodeAt(0) === 0xfeff ? raw.slice(1) : raw
}

function customAchievementsFile(): string {
  return join(app.getPath('userData'), 'custom-achievements.json')
}

function seenAchievementsFile(): string {
  return join(app.getPath('userData'), 'achievements-seen.json')
}

function resolveGameRoot(exe: string): string {
  let root = dirname(exe)
  for (let i = 0; i < 2; i++) {
    const folder = basename(root).toLowerCase()
    if (!BIN_SUBDIRS.has(folder)) break
    const parent = dirname(root)
    if (!parent || parent === root || dirname(parent) === parent) break
    root = parent
  }
  return root
}

function loadJsonFile<T>(filePath: string, fallback: T): T {
  if (!existsSync(filePath)) return fallback
  try {
    return JSON.parse(stripBom(readFileSync(filePath, 'utf-8'))) as T
  } catch {
    return fallback
  }
}

function loadCustomAchievements(): StoredCustomAchievement[] {
  const raw = loadJsonFile<unknown>(customAchievementsFile(), [])
  if (!Array.isArray(raw)) return []
  const list: StoredCustomAchievement[] = []
  for (const item of raw) {
    if (typeof item !== 'object' || item === null) continue
    const r = item as Record<string, unknown>
    if (typeof r.id !== 'string' || typeof r.title !== 'string' || !r.title.trim()) continue
    list.push({
      id: r.id,
      title: r.title.trim().slice(0, 80),
      description: typeof r.description === 'string' ? r.description.trim().slice(0, 200) : '',
      points:
        typeof r.points === 'number' && Number.isFinite(r.points)
          ? Math.max(5, Math.min(200, Math.round(r.points)))
          : 15,
      unlocked: Boolean(r.unlocked),
      ...(typeof r.unlockedAt === 'string' ? { unlockedAt: r.unlockedAt } : {}),
      ...(typeof r.gameId === 'string' ? { gameId: r.gameId } : {}),
      ...(typeof r.gameName === 'string' ? { gameName: r.gameName } : {})
    })
  }
  return list
}

function saveCustomAchievements(items: StoredCustomAchievement[]): void {
  writeFileSync(customAchievementsFile(), JSON.stringify(items, null, 2), 'utf-8')
}

export function addCustomAchievement(input: CustomAchievementInput): void {
  const title = input.title.trim().slice(0, 80)
  if (!title) throw new Error('Enter an achievement title.')
  const list = loadCustomAchievements()
  const points =
    typeof input.points === 'number' && Number.isFinite(input.points)
      ? Math.max(5, Math.min(200, Math.round(input.points)))
      : 15
  list.unshift({
    id: `custom-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
    title,
    description: (input.description ?? '').trim().slice(0, 200),
    points,
    unlocked: false,
    ...(input.gameId ? { gameId: input.gameId } : {}),
    ...(input.gameName ? { gameName: input.gameName } : {})
  })
  saveCustomAchievements(list.slice(0, 100))
}

export function toggleCustomAchievement(id: string): boolean {
  const list = loadCustomAchievements()
  const target = list.find((a) => a.id === id)
  if (!target) return false
  target.unlocked = !target.unlocked
  if (target.unlocked) {
    target.unlockedAt = new Date().toISOString()
  } else {
    delete target.unlockedAt
  }
  saveCustomAchievements(list)
  return true
}

export function removeCustomAchievement(id: string): boolean {
  const list = loadCustomAchievements()
  const filtered = list.filter((a) => a.id !== id)
  if (filtered.length === list.length) return false
  saveCustomAchievements(filtered)
  return true
}

function loadSeenMap(): Record<string, string> {
  const raw = loadJsonFile<unknown>(seenAchievementsFile(), {})
  if (typeof raw !== 'object' || raw === null) return {}
  const out: Record<string, string> = {}
  for (const [k, v] of Object.entries(raw as Record<string, unknown>)) {
    if (typeof v === 'string') out[k] = v
  }
  return out
}

function saveSeenMap(map: Record<string, string>): void {
  try {
    writeFileSync(seenAchievementsFile(), JSON.stringify(map, null, 2), 'utf-8')
  } catch {
    // ignore non-critical seen write errors
  }
}

function readLocalizedText(val: unknown): string {
  if (typeof val === 'string') return val.trim()
  if (typeof val === 'object' && val !== null) {
    const obj = val as Record<string, unknown>
    if (typeof obj.english === 'string') return obj.english.trim()
    for (const v of Object.values(obj)) {
      if (typeof v === 'string' && v.trim()) return v.trim()
    }
  }
  return ''
}

function loadLocalIconDataUrl(steamSettingsDir: string, iconRel: unknown): string | undefined {
  if (typeof iconRel !== 'string' || !iconRel.trim()) return undefined
  const cleanRel = iconRel.trim().replace(/^[/\\]+/, '')
  const candidates = [join(steamSettingsDir, cleanRel), join(steamSettingsDir, 'img', cleanRel)]
  for (const full of candidates) {
    if (!existsSync(full)) continue
    const key = full.toLowerCase()
    const cached = iconDataCache.get(key)
    if (cached) return cached
    const ext = extname(full).toLowerCase()
    try {
      if (ext === '.png' || ext === '.jpg' || ext === '.jpeg' || ext === '.webp') {
        const mime = ext === '.png' ? 'image/png' : ext === '.webp' ? 'image/webp' : 'image/jpeg'
        const data = `data:${mime};base64,${readFileSync(full).toString('base64')}`
        iconDataCache.set(key, data)
        return data
      }
      const img = nativeImage.createFromPath(full)
      if (!img.isEmpty()) {
        const data = img.toDataURL()
        iconDataCache.set(key, data)
        return data
      }
    } catch {
      // skip unreadable icon
    }
  }
  return undefined
}

type UnlockState = Map<string, { unlocked: boolean; unlockedAt?: string }>

function readLocalUnlockState(appId: string): UnlockState {
  const map: UnlockState = new Map()
  if (!appId || !/^\d+$/.test(appId)) return map

  const appData = app.getPath('appData')
  const publicDocs = join(process.env['PUBLIC'] ?? 'C:\\Users\\Public', 'Documents')

  const jsonUnlockPaths = [
    join(appData, 'Goldberg SteamEmu Saves', appId, 'achievements.json'),
    join(appData, 'GSE Saves', appId, 'achievements.json')
  ]

  for (const p of jsonUnlockPaths) {
    if (!existsSync(p)) continue
    const parsed = loadJsonFile<unknown>(p, null)
    if (typeof parsed !== 'object' || parsed === null) continue
    for (const [key, val] of Object.entries(parsed as Record<string, unknown>)) {
      if (typeof val !== 'object' || val === null) continue
      const entry = val as Record<string, unknown>
      if (entry.earned === true) {
        const ts =
          typeof entry.earned_time === 'number' && entry.earned_time > 0
            ? new Date(entry.earned_time * 1000).toISOString()
            : undefined
        map.set(key, { unlocked: true, unlockedAt: ts })
      }
    }
  }

  const iniUnlockPaths = [
    join(publicDocs, 'Steam', 'CODEX', appId, 'achievements.ini'),
    join(publicDocs, 'Steam', 'RUNE', appId, 'achievements.ini'),
    join(appData, 'Steam', 'CODEX', appId, 'achievements.ini')
  ]

  for (const p of iniUnlockPaths) {
    if (!existsSync(p)) continue
    try {
      const lines = stripBom(readFileSync(p, 'utf-8')).split(/\r?\n/)
      let section = ''
      let achieved = false
      let unlockTime: string | undefined
      const flush = (): void => {
        if (section && achieved) {
          map.set(section, { unlocked: true, unlockedAt: unlockTime })
        }
      }
      for (const line of lines) {
        const trimmed = line.trim()
        if (!trimmed) continue
        if (trimmed.startsWith('[') && trimmed.endsWith(']')) {
          flush()
          section = trimmed.slice(1, -1).trim()
          achieved = false
          unlockTime = undefined
          continue
        }
        const eq = trimmed.indexOf('=')
        if (eq === -1) continue
        const k = trimmed.slice(0, eq).trim().toLowerCase()
        const v = trimmed.slice(eq + 1).trim()
        if (k === 'achieved' && (v === '1' || v.toLowerCase() === 'true')) achieved = true
        if (k === 'unlocktime' && /^\d+$/.test(v) && Number(v) > 0) {
          unlockTime = new Date(Number(v) * 1000).toISOString()
        }
      }
      flush()
    } catch {
      // skip unreadable ini
    }
  }

  return map
}

function readLocalGameAchievements(game: AchievementGameInput): AchievementItem[] {
  if (!game.exe || !isAbsolute(game.exe) || !existsSync(game.exe)) return []
  const root = resolveGameRoot(game.exe)
  const settingsDir = join(root, 'steam_settings')
  const achSchemaPath = join(settingsDir, 'achievements.json')
  if (!existsSync(achSchemaPath)) return []

  const rawSchema = loadJsonFile<unknown>(achSchemaPath, null)
  if (!Array.isArray(rawSchema)) return []

  const appIdPath = join(settingsDir, 'steam_appid.txt')
  let appId = ''
  if (existsSync(appIdPath)) {
    try {
      appId = stripBom(readFileSync(appIdPath, 'utf-8')).trim().split(/\s+/)[0] ?? ''
    } catch {
      appId = ''
    }
  }

  const unlockState = appId ? readLocalUnlockState(appId) : new Map()
  const items: AchievementItem[] = []

  for (const raw of rawSchema) {
    if (items.length >= MAX_ACHIEVEMENTS_PER_GAME) break
    if (typeof raw !== 'object' || raw === null) continue
    const r = raw as Record<string, unknown>
    const keyName = typeof r.name === 'string' ? r.name.trim() : ''
    if (!keyName) continue

    const title = readLocalizedText(r.displayName) || keyName
    const description = readLocalizedText(r.description) || (r.hidden ? 'Hidden achievement' : '')
    const state = unlockState.get(keyName)
    const unlocked = Boolean(state?.unlocked)
    const icon = loadLocalIconDataUrl(settingsDir, unlocked ? r.icon : (r.icongray ?? r.icon))

    items.push({
      id: `game:${game.id}:${keyName}`,
      title,
      description,
      points: 20,
      unlocked,
      ...(state?.unlockedAt ? { unlockedAt: state.unlockedAt } : {}),
      category: 'game',
      gameId: game.id,
      gameName: game.name,
      ...(icon ? { icon } : {})
    })
  }

  return items
}

function buildMilestoneAchievements(
  games: AchievementGameInput[],
  playtime: AchievementPlaytimeMap,
  profile: AchievementProfileInput,
  signedIn: boolean
): AchievementItem[] {
  const totalMs = games.reduce((sum, g) => sum + (playtime[g.id]?.totalMs ?? 0), 0)
  const playedGames = games.filter((g) => (playtime[g.id]?.totalMs ?? 0) > 0)
  const totalSessions = games.reduce((sum, g) => sum + (playtime[g.id]?.sessions ?? 0), 0)
  const validExeCount = games.filter((g) => g.exe && isAbsolute(g.exe) && existsSync(g.exe)).length
  const curatedCount = games.filter(
    (g) => Boolean(g.notes?.trim()) || Boolean(g.tags && g.tags.length > 0)
  ).length

  const pct = (cur: number, target: number): number =>
    Math.max(0, Math.min(100, Math.round((cur / target) * 100)))

  const hours = totalMs / 3_600_000
  const mins = Math.floor(totalMs / 60_000)

  return [
    {
      id: 'ms:first-boot',
      title: 'First Boot',
      description: 'Add at least 1 game and launch it from Sky Launcher.',
      points: 10,
      unlocked: playedGames.length >= 1 || totalSessions >= 1,
      category: 'milestone',
      progress: playedGames.length >= 1 ? 100 : 0,
      progressLabel: `${Math.min(playedGames.length, 1)} / 1 launched`
    },
    {
      id: 'ms:library-builder',
      title: 'Library Builder',
      description: 'Build a desktop vault with 5 or more games.',
      points: 20,
      unlocked: games.length >= 5,
      category: 'milestone',
      progress: pct(games.length, 5),
      progressLabel: `${Math.min(games.length, 5)} / 5 games`
    },
    {
      id: 'ms:vault-collector',
      title: 'Vault Collector',
      description: 'Curate a library of 10 or more installed games.',
      points: 40,
      unlocked: games.length >= 10,
      category: 'milestone',
      progress: pct(games.length, 10),
      progressLabel: `${Math.min(games.length, 10)} / 10 games`
    },
    {
      id: 'ms:warm-up',
      title: 'Warm-Up Session',
      description: 'Log 30 minutes of verified playtime in Sky Launcher.',
      points: 15,
      unlocked: mins >= 30,
      category: 'milestone',
      progress: pct(mins, 30),
      progressLabel: `${Math.min(mins, 30)} / 30 min`
    },
    {
      id: 'ms:dedicated-player',
      title: 'Dedicated Player',
      description: 'Reach 5 hours of total tracked playtime.',
      points: 50,
      unlocked: hours >= 5,
      category: 'milestone',
      progress: pct(hours, 5),
      progressLabel: `${Math.min(hours, 5).toFixed(1)} / 5.0 hrs`
    },
    {
      id: 'ms:marathon-legend',
      title: 'Marathon Legend',
      description: 'Reach 25 hours of total tracked playtime.',
      points: 100,
      unlocked: hours >= 25,
      category: 'milestone',
      progress: pct(hours, 25),
      progressLabel: `${Math.min(hours, 25).toFixed(1)} / 25.0 hrs`
    },
    {
      id: 'ms:multi-title',
      title: 'Multi-Title Explorer',
      description: 'Launch at least 3 different games from your library.',
      points: 25,
      unlocked: playedGames.length >= 3,
      category: 'milestone',
      progress: pct(playedGames.length, 3),
      progressLabel: `${Math.min(playedGames.length, 3)} / 3 games`
    },
    {
      id: 'ms:personal-identity',
      title: 'Personal Identity',
      description: 'Customize your Gamertag and write a profile bio.',
      points: 15,
      unlocked:
        profile.gamertag.trim().length > 0 &&
        profile.gamertag.trim().toLowerCase() !== 'player' &&
        profile.bio.trim().length > 0,
      category: 'milestone'
    },
    {
      id: 'ms:social-circle',
      title: 'Social Circle',
      description: 'Link at least 1 gaming profile or community account.',
      points: 15,
      unlocked: profile.socialLinks.length >= 1,
      category: 'milestone',
      progress: pct(profile.socialLinks.length, 1),
      progressLabel: `${Math.min(profile.socialLinks.length, 1)} / 1 link`
    },
    {
      id: 'ms:clean-vault',
      title: 'Clean Vault',
      description: 'Have at least 3 games with verified executable paths on disk.',
      points: 20,
      unlocked: validExeCount >= 3,
      category: 'milestone',
      progress: pct(validExeCount, 3),
      progressLabel: `${Math.min(validExeCount, 3)} / 3 verified`
    },
    {
      id: 'ms:curators-notes',
      title: "Curator's Notes",
      description: 'Add tags or personal notes to at least 1 game.',
      points: 20,
      unlocked: curatedCount >= 1,
      category: 'milestone'
    },
    {
      id: 'ms:cloud-connected',
      title: 'Cloud Connected',
      description: 'Sign in with Google or Email to connect Firebase Cloud Saves.',
      points: 25,
      unlocked: signedIn,
      category: 'milestone'
    }
  ]
}

export function computeAchievements(
  games: AchievementGameInput[],
  playtime: AchievementPlaytimeMap,
  profile: AchievementProfileInput,
  signedIn: boolean
): { summary: AchievementsSummary; newlyUnlocked: AchievementItem[] } {
  const milestones = buildMilestoneAchievements(games, playtime, profile, signedIn)
  const gameItems = games.flatMap((g) => readLocalGameAchievements(g))
  const customItems: AchievementItem[] = loadCustomAchievements().map((c) => ({
    ...c,
    category: 'custom' as const
  }))

  const seenMap = loadSeenMap()
  let seenChanged = false
  const newlyUnlocked: AchievementItem[] = []
  const nowIso = new Date().toISOString()

  const allItems = [...gameItems, ...milestones, ...customItems].map((item) => {
    if (item.unlocked) {
      if (!seenMap[item.id]) {
        const ts = item.unlockedAt ?? nowIso
        seenMap[item.id] = ts
        seenChanged = true
        const hydrated = { ...item, unlockedAt: ts }
        newlyUnlocked.push(hydrated)
        return hydrated
      }
      if (!item.unlockedAt) {
        return { ...item, unlockedAt: seenMap[item.id] }
      }
    }
    return item
  })

  if (seenChanged) saveSeenMap(seenMap)

  const totalPoints = allItems.reduce((s, a) => s + a.points, 0)
  const earnedPoints = allItems.reduce((s, a) => (a.unlocked ? s + a.points : s), 0)
  const unlockedCount = allItems.filter((a) => a.unlocked).length

  return {
    summary: {
      totalPoints,
      earnedPoints,
      unlockedCount,
      totalCount: allItems.length,
      items: allItems
    },
    newlyUnlocked
  }
}
