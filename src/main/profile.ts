import { app, nativeImage } from 'electron'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'fs'
import { join } from 'path'

export type SocialPlatform = 'steam' | 'twitch' | 'discord' | 'reddit' | 'youtube' | 'xbox' | 'epic'

export type SocialLink = {
  platform: SocialPlatform
  label: string
  url: string
}

export type PlayerProfile = {
  gamertag: string
  tagNumber: string
  handle: string
  presence: 'online' | 'offline'
  bio: string
  clubs: string[]
  avatarDataUrl?: string
  bannerDataUrl?: string
  socialLinks: SocialLink[]
}

export type PlayerProfilePatch = Partial<Omit<PlayerProfile, 'avatarDataUrl' | 'bannerDataUrl'>>

const VALID_PLATFORMS = new Set<SocialPlatform>([
  'steam',
  'twitch',
  'discord',
  'reddit',
  'youtube',
  'xbox',
  'epic'
])

function stripBom(raw: string): string {
  return raw.charCodeAt(0) === 0xfeff ? raw.slice(1) : raw
}

function profileFile(): string {
  return join(app.getPath('userData'), 'profile.json')
}

function profileMediaDir(): string {
  const dir = join(app.getPath('userData'), 'profile')
  if (!existsSync(dir)) mkdirSync(dir, { recursive: true })
  return dir
}

function imageDataUrl(filePath: string): string | undefined {
  if (!existsSync(filePath)) return undefined
  try {
    return `data:image/png;base64,${readFileSync(filePath).toString('base64')}`
  } catch {
    return undefined
  }
}

type StoredProfile = Omit<PlayerProfile, 'avatarDataUrl' | 'bannerDataUrl'>

const DEFAULT_STORED_PROFILE: StoredProfile = {
  gamertag: 'Player',
  tagNumber: '800',
  handle: '',
  presence: 'online',
  bio: '',
  clubs: [],
  socialLinks: []
}

function sanitizeStored(raw: unknown): StoredProfile {
  if (typeof raw !== 'object' || raw === null) return { ...DEFAULT_STORED_PROFILE }
  const r = raw as Record<string, unknown>

  const gamertag =
    typeof r.gamertag === 'string' && r.gamertag.trim()
      ? r.gamertag.trim().slice(0, 32)
      : DEFAULT_STORED_PROFILE.gamertag

  const rawTag =
    typeof r.tagNumber === 'string'
      ? r.tagNumber.replace(/^#/, '').trim().slice(0, 6)
      : DEFAULT_STORED_PROFILE.tagNumber
  const tagNumber = rawTag || DEFAULT_STORED_PROFILE.tagNumber

  const handle = typeof r.handle === 'string' ? r.handle.trim().slice(0, 40) : ''
  const presence: 'online' | 'offline' = r.presence === 'offline' ? 'offline' : 'online'
  const bio = typeof r.bio === 'string' ? r.bio.slice(0, 600) : ''

  const clubs: string[] = Array.isArray(r.clubs)
    ? r.clubs
        .filter((c): c is string => typeof c === 'string')
        .map((c) => c.trim().slice(0, 80))
        .filter(Boolean)
        .slice(0, 10)
    : []

  const socialLinks: SocialLink[] = []
  if (Array.isArray(r.socialLinks)) {
    for (const item of r.socialLinks) {
      if (typeof item !== 'object' || item === null) continue
      const s = item as Record<string, unknown>
      if (typeof s.platform !== 'string' || !VALID_PLATFORMS.has(s.platform as SocialPlatform)) {
        continue
      }
      if (typeof s.url !== 'string' || !/^https:\/\//i.test(s.url.trim())) continue
      const url = s.url.trim().slice(0, 240)
      const label =
        typeof s.label === 'string' && s.label.trim()
          ? s.label.trim().slice(0, 30)
          : s.platform[0].toUpperCase() + s.platform.slice(1)
      socialLinks.push({ platform: s.platform as SocialPlatform, label, url })
      if (socialLinks.length >= 7) break
    }
  }

  return { gamertag, tagNumber, handle, presence, bio, clubs, socialLinks }
}

function attachMedia(stored: StoredProfile): PlayerProfile {
  const dir = profileMediaDir()
  const avatarDataUrl = imageDataUrl(join(dir, 'avatar.png'))
  const bannerDataUrl = imageDataUrl(join(dir, 'banner.png'))
  return {
    ...stored,
    ...(avatarDataUrl ? { avatarDataUrl } : {}),
    ...(bannerDataUrl ? { bannerDataUrl } : {})
  }
}

export function loadPlayerProfile(): PlayerProfile {
  const file = profileFile()
  if (!existsSync(file)) return attachMedia({ ...DEFAULT_STORED_PROFILE })
  try {
    const parsed: unknown = JSON.parse(stripBom(readFileSync(file, 'utf-8')))
    return attachMedia(sanitizeStored(parsed))
  } catch {
    return attachMedia({ ...DEFAULT_STORED_PROFILE })
  }
}

export function updatePlayerProfile(patch: PlayerProfilePatch): PlayerProfile {
  const current = loadPlayerProfile()
  const merged = sanitizeStored({
    gamertag: patch.gamertag ?? current.gamertag,
    tagNumber: patch.tagNumber ?? current.tagNumber,
    handle: patch.handle ?? current.handle,
    presence: patch.presence ?? current.presence,
    bio: patch.bio ?? current.bio,
    clubs: patch.clubs ?? current.clubs,
    socialLinks: patch.socialLinks ?? current.socialLinks
  })
  writeFileSync(profileFile(), JSON.stringify(merged, null, 2), 'utf-8')
  return attachMedia(merged)
}

export function saveProfileImage(kind: 'avatar' | 'banner', sourcePath: string): PlayerProfile {
  if (!existsSync(sourcePath)) {
    throw new Error('Selected image file could not be found.')
  }
  let img = nativeImage.createFromPath(sourcePath)
  if (img.isEmpty()) {
    throw new Error('Selected file could not be decoded as an image.')
  }
  const { width, height } = img.getSize()
  const maxWidth = kind === 'avatar' ? 384 : 1600
  const maxHeight = kind === 'avatar' ? 384 : 900
  if (width > maxWidth || height > maxHeight) {
    const scale = Math.min(maxWidth / width, maxHeight / height)
    img = img.resize({
      width: Math.max(1, Math.round(width * scale)),
      height: Math.max(1, Math.round(height * scale)),
      quality: 'best'
    })
  }
  const dest = join(profileMediaDir(), `${kind}.png`)
  writeFileSync(dest, img.toPNG())
  return loadPlayerProfile()
}
