import { nativeImage } from 'electron'
import { existsSync, readFileSync, readdirSync, statSync } from 'fs'
import { basename, dirname, extname, isAbsolute, join } from 'path'

export type LocalArtResult = {
  cover?: string
  hero?: string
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

const SKIP_ART_DIRS = new Set([
  'uplayfonts',
  'fonts',
  'font',
  'techhelp',
  'ea help',
  'help',
  'docs',
  'documentation',
  'manual',
  'steam_settings',
  'redist',
  '_commonredist',
  'directx',
  'uninstall',
  'shaders',
  'localization',
  'european help files',
  'easyanticheat',
  'battleye',
  'node_modules'
])

const JUNK_ART_RE =
  /^(?:arial|font|error|tempint|deletefiles|button|cursor|border|dark|light|bink_|uplaysplash|atvi|whestart|whstart|whrstart|image00\d)/i

const DIRECT_MIME: Record<string, string> = {
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp'
}

const ALL_ART_EXTS = new Set(['.png', '.jpg', '.jpeg', '.webp', '.bmp', '.ico'])
const MAX_IMAGE_BYTES = 8 * 1024 * 1024
const MAX_FILES_INSPECTED = 150

const localArtCache = new Map<string, LocalArtResult>()

export function clearLocalArtCache(exe?: string): void {
  if (exe) {
    localArtCache.delete(exe.toLowerCase())
  } else {
    localArtCache.clear()
  }
}

function normalizeToken(value: string): string {
  return value.toLowerCase().replace(/[^a-z0-9]/g, '')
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

function toArtDataUrl(
  filePath: string,
  ext: string,
  img: Electron.NativeImage
): string | undefined {
  const mime = DIRECT_MIME[ext]
  if (mime) {
    try {
      return `data:${mime};base64,${readFileSync(filePath).toString('base64')}`
    } catch {
      return undefined
    }
  }
  try {
    return img.toDataURL()
  } catch {
    return undefined
  }
}

type InspectedImage = {
  path: string
  ext: string
  baseName: string
  depth: number
  width: number
  height: number
  sizeBytes: number
  img: Electron.NativeImage
}

export function findLocalFolderArt(exe: string | undefined): LocalArtResult {
  if (!exe || !isAbsolute(exe) || !existsSync(exe)) return {}
  const cacheKey = exe.toLowerCase()
  const cached = localArtCache.get(cacheKey)
  if (cached) return cached

  const gameRoot = resolveGameRoot(exe)
  const exeNorm = normalizeToken(basename(exe, extname(exe)))
  const rootNorm = normalizeToken(basename(gameRoot))

  const inspected: InspectedImage[] = []

  function walk(dir: string, depth: number): void {
    if (depth > 3 || inspected.length >= MAX_FILES_INSPECTED) return
    let entries: string[]
    try {
      entries = readdirSync(dir)
    } catch {
      return
    }
    for (const entry of entries) {
      if (inspected.length >= MAX_FILES_INSPECTED) break
      const full = join(dir, entry)
      let st
      try {
        st = statSync(full)
      } catch {
        continue
      }
      if (st.isDirectory()) {
        if (!SKIP_ART_DIRS.has(entry.toLowerCase())) {
          walk(full, depth + 1)
        }
        continue
      }
      if (!st.isFile() || st.size === 0 || st.size > MAX_IMAGE_BYTES) continue
      const ext = extname(entry).toLowerCase()
      if (!ALL_ART_EXTS.has(ext)) continue
      const baseName = basename(entry, ext)
      if (JUNK_ART_RE.test(baseName)) continue

      try {
        const img = nativeImage.createFromPath(full)
        if (img.isEmpty()) continue
        const { width, height } = img.getSize()
        if (width < 64 || height < 64) continue
        inspected.push({
          path: full,
          ext,
          baseName,
          depth,
          width,
          height,
          sizeBytes: st.size,
          img
        })
      } catch {
        continue
      }
    }
  }

  walk(gameRoot, 0)

  let bestHero: InspectedImage | null = null
  let bestHeroScore = -Infinity

  let bestExplicitCover: InspectedImage | null = null
  let bestExplicitCoverScore = -Infinity

  let bestIco: InspectedImage | null = null
  let bestIcoScore = -Infinity

  for (const item of inspected) {
    if (item.ext === '.ico') {
      const icoScore =
        (item.width >= 128 ? 40 : 15) +
        Math.min(item.width, 512) / 10 -
        item.depth * 10 +
        (normalizeToken(item.baseName) === exeNorm || normalizeToken(item.baseName) === rootNorm
          ? 25
          : 0)
      if (icoScore > bestIcoScore) {
        bestIcoScore = icoScore
        bestIco = item
      }
      continue
    }

    const baseNorm = normalizeToken(item.baseName)
    const isExplicitCover = /^(?:cover|poster|boxart|folder|keyart)$/i.test(item.baseName)
    if (isExplicitCover && item.width >= 200 && item.height >= 200) {
      const coverScore = 80 - item.depth * 10 + item.sizeBytes / 100_000
      if (coverScore > bestExplicitCoverScore) {
        bestExplicitCoverScore = coverScore
        bestExplicitCover = item
      }
    }

    if (item.width < 300 || item.height < 200) continue

    let score = 0
    if (
      /hero|splash|banner|backdrop|wallpaper|keyart|cover|poster|boxart|bg|title|artwork/i.test(
        item.baseName
      )
    ) {
      score += 60
    }
    if (baseNorm && (baseNorm === rootNorm || baseNorm === exeNorm)) {
      score += 30
    }
    const aspect = item.width / item.height
    if (item.width > item.height && aspect >= 1.1 && aspect <= 2.6) {
      score += 25
    }
    if (item.width >= 600) score += 20
    if (item.width >= 1000) score += 10
    if (/logo/i.test(item.baseName)) score -= 30
    score -= item.depth * 5

    if (score > bestHeroScore) {
      bestHeroScore = score
      bestHero = item
    }
  }

  const heroData = bestHero ? toArtDataUrl(bestHero.path, bestHero.ext, bestHero.img) : undefined
  const coverSource = bestExplicitCover ?? bestHero ?? bestIco
  const coverData = coverSource
    ? coverSource === bestHero && heroData
      ? heroData
      : toArtDataUrl(coverSource.path, coverSource.ext, coverSource.img)
    : undefined

  const result: LocalArtResult = {
    ...(coverData ? { cover: coverData } : {}),
    ...(heroData ? { hero: heroData } : {})
  }
  localArtCache.set(cacheKey, result)
  return result
}
