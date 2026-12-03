import { existsSync, readFileSync, readdirSync, statSync } from 'fs'
import { basename, extname, isAbsolute, join } from 'path'

export type RawScanCandidate = {
  name: string
  exe?: string
  uri?: string
  exeName?: string
  engine?: string
  source: 'steam' | 'epic' | 'gog' | 'xbox' | 'pc' | 'folder'
}

export type RegQueryFn = (key: string, value: string) => Promise<string | null>
export type RegQuerySubkeysFn = (key: string) => Promise<string[]>

const LAUNCHER_EXE_BLOCKLIST = new Set([
  'sky-launcher.exe',
  'sky launcher.exe',
  'steam.exe',
  'epicgameslauncher.exe',
  'galaxyclient.exe',
  'upc.exe',
  'ubisoftconnect.exe',
  'eadesktop.exe',
  'origin.exe',
  'battle.net.exe',
  'gog.exe',
  'playnite.exe',
  'launchbox.exe',
  'heroic.exe',
  'retroarch.exe',
  'unins000.exe',
  'unins001.exe',
  'uninstall.exe',
  'setup.exe',
  'dxsetup.exe',
  'vcredist_x64.exe',
  'vcredist_x86.exe',
  'vc_redist.x64.exe',
  'vc_redist.x86.exe',
  'ue4prereqsetup_x64.exe',
  'ueprereqsetup_x64.exe',
  'crashreportclient.exe',
  'unitycrashhandler64.exe',
  'unitycrashhandler32.exe',
  'easyanticheat_setup.exe',
  'easyanticheat_eos_setup.exe',
  'beservice.exe',
  'beservice_x64.exe',
  'quicksfv.exe',
  'md5.exe',
  'verify.exe',
  'installer.exe',
  'unarc.exe',
  'creativeengine.exe'
])

const SKIP_DIRS = new Set([
  '_commonredist',
  'redist',
  'redistributables',
  'directx',
  'dxsetup',
  'support',
  'easyanticheat',
  'easyanticheat_eos',
  'battleye',
  'vanguard',
  'prerequisites',
  'prereq',
  'tools',
  'sdk',
  'modtools',
  'modding',
  'bonus',
  'soundtrack',
  'ost',
  'artbook',
  'wallpaper',
  'webview',
  'webview2',
  'crashreport',
  'crashhandler',
  'crashpad',
  'thirdparty',
  'extras',
  'docs',
  'documentation',
  'manual',
  'installers',
  'setup',
  'windows',
  'system32',
  'programdata',
  'appdata',
  'node_modules',
  '.git',
  '$recycle.bin',
  'system volume information'
])

const JUNK_EXE_RE =
  /^(?:unins\d*|uninstall.*|setup.*|install.*|redist.*|vcredist.*|dxsetup.*|dotnet.*|ue4?prereq.*|physx.*|openal.*|ndp.*|crash.*|unitycrashhandler.*|unrealcefsubprocess.*|cefprocess.*|qtwebengineprocess.*|webview.*|updater.*|patcher.*|helper.*|service.*|daemon.*|bootstrap.*|benchmark.*|config.*|settings.*|diagnostics.*|activation.*|eac_.*|easyanticheat.*|beservice.*|beclient.*|battleye.*|eaanticheat.*|epicwebhelper.*|steamwebhelper.*|zfgamebrowser.*|python.*|node.*|git.*|7z.*|rar.*|curl.*|ffmpeg.*|ffprobe.*|dedicatedserver.*|server.*|editor.*|modmanager.*)$/i

const STEAM_NON_GAME_RE =
  /\b(?:steamworks common redistributables|proton|steam linux runtime|soundtrack|ost|dedicated server|sdk|benchmark|wallpaper engine|lossless scaling|blender|aseprite|3dmark)\b/i

const GAME_MARKER_FILES = new Set([
  'steam_api.dll',
  'steam_api64.dll',
  'eossdk-win64-shipping.dll',
  'eossdk-win32-shipping.dll',
  'galaxy64.dll',
  'galaxy.dll',
  'd3d9.dll',
  'd3d11.dll',
  'd3d12.dll',
  'dxgi.dll',
  'vulkan-1.dll',
  'xinput1_3.dll',
  'xinput1_4.dll',
  'xinput9_1_0.dll',
  'fmod.dll',
  'fmodstudio.dll',
  'bink2w64.dll',
  'nvngx_dlss.dll',
  'openal32.dll',
  'sdl2.dll',
  'sdl3.dll',
  'gameassembly.dll',
  'unityplayer.dll',
  'nw.dll',
  'data.win'
])

const GAME_MARKER_EXTS = new Set(['.pak', '.vpk', '.rpf', '.bsa', '.ba2', '.pck', '.wad'])

export function isJunkExeName(fileName: string): boolean {
  const lower = fileName.toLowerCase()
  if (LAUNCHER_EXE_BLOCKLIST.has(lower)) return true
  const base = basename(lower, '.exe')
  return JUNK_EXE_RE.test(base)
}

export function cleanGameName(raw: string): string {
  const trimmed = raw.trim()
  if (!trimmed) return raw
  let cleaned = trimmed
    .replace(
      /\[[^\]]*(?:fitgirl|dodi|elamigos|repack|codex|rune|empress|tenoke|razor|flt|skidrow|v\d)[^\]]*\]/gi,
      ''
    )
    .replace(/\([^)]*(?:repack|win64|win32|x64|x86|v\d+(?:\.\d+)+)[^)]*\)/gi, '')
    .replace(
      /(?:[-_\s]+(?:Win64-Shipping|Win32-Shipping|Win64|Win32|Shipping|CODEX|RUNE|EMPRESS|TENOKE|REPACK|FitGirl|DODI))+$/gi,
      ''
    )
    .replace(/[_]+/g, ' ')
    .replace(/\.(?=[A-Za-z0-9])/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
  cleaned = cleaned.replace(/^[-:.\s]+|[-:.\s]+$/g, '').trim()
  return cleaned || trimmed
}

function normalizeToken(value: string): string {
  return value.toLowerCase().replace(/[^a-z0-9]/g, '')
}

function dirHasGameSignals(dirPath: string): boolean {
  let entries: string[]
  try {
    entries = readdirSync(dirPath)
  } catch {
    return false
  }
  for (const entry of entries) {
    const lower = entry.toLowerCase()
    if (GAME_MARKER_FILES.has(lower)) return true
    if (lower.startsWith('steam_api') || lower.startsWith('eossdk') || lower.startsWith('physx')) {
      return true
    }
    if (lower.startsWith('fmod') || lower.startsWith('xinput')) return true
    const ext = extname(lower)
    if (GAME_MARKER_EXTS.has(ext)) return true
  }
  return false
}

function detectUnityInDir(
  gameDir: string
): { name: string; exe: string; exeName: string; engine: string } | null {
  let entries: string[]
  try {
    entries = readdirSync(gameDir)
  } catch {
    return null
  }
  const lowerSet = new Set(entries.map((e) => e.toLowerCase()))
  const hasUnityDll = lowerSet.has('unityplayer.dll') || lowerSet.has('gameassembly.dll')
  const dataDirs = entries.filter((e) => e.toLowerCase().endsWith('_data'))
  if (!hasUnityDll && dataDirs.length === 0) return null

  for (const dataDir of dataDirs) {
    const fullData = join(gameDir, dataDir)
    try {
      if (!statSync(fullData).isDirectory()) continue
    } catch {
      continue
    }
    const prefix = dataDir.slice(0, -5)
    const exactExe = entries.find((e) => e.toLowerCase() === `${prefix.toLowerCase()}.exe`)
    if (exactExe && !isJunkExeName(exactExe)) {
      const exePath = join(gameDir, exactExe)
      return {
        name: cleanGameName(prefix || basename(gameDir)),
        exe: exePath,
        exeName: exactExe,
        engine: 'Unity'
      }
    }
  }

  if (hasUnityDll) {
    const rootExes = entries.filter((e) => extname(e).toLowerCase() === '.exe' && !isJunkExeName(e))
    if (rootExes.length > 0) {
      rootExes.sort((a, b) => {
        try {
          return statSync(join(gameDir, b)).size - statSync(join(gameDir, a)).size
        } catch {
          return 0
        }
      })
      const winner = rootExes[0]
      return {
        name: cleanGameName(basename(gameDir)),
        exe: join(gameDir, winner),
        exeName: winner,
        engine: 'Unity'
      }
    }
  }
  return null
}

function detectUnrealInDir(
  gameDir: string
): { name: string; exe: string; exeName: string; engine: string } | null {
  const engineDir = join(gameDir, 'Engine')
  if (!existsSync(engineDir)) return null

  let entries: string[]
  try {
    entries = readdirSync(gameDir)
  } catch {
    return null
  }

  const shippingCandidates: { path: string; size: number }[] = []
  const searchBins = (binBase: string): void => {
    for (const arch of ['Win64', 'Win32']) {
      const archDir = join(binBase, arch)
      if (!existsSync(archDir)) continue
      try {
        for (const f of readdirSync(archDir)) {
          const lower = f.toLowerCase()
          if (
            (lower.endsWith('-win64-shipping.exe') || lower.endsWith('-win32-shipping.exe')) &&
            !isJunkExeName(f)
          ) {
            const full = join(archDir, f)
            const st = statSync(full)
            if (st.isFile()) shippingCandidates.push({ path: full, size: st.size })
          }
        }
      } catch {
        // ignore unreadable dir
      }
    }
  }

  searchBins(join(gameDir, 'Binaries'))
  for (const sub of entries) {
    if (sub.toLowerCase() === 'engine' || SKIP_DIRS.has(sub.toLowerCase())) continue
    const fullSub = join(gameDir, sub)
    try {
      if (statSync(fullSub).isDirectory()) {
        searchBins(join(fullSub, 'Binaries'))
      }
    } catch {
      // ignore
    }
  }

  if (shippingCandidates.length === 0) return null
  shippingCandidates.sort((a, b) => b.size - a.size)
  const winner = shippingCandidates[0]
  return {
    name: cleanGameName(basename(gameDir)),
    exe: winner.path,
    exeName: basename(winner.path),
    engine: 'Unreal'
  }
}

type ExeCandidate = {
  full: string
  fileName: string
  nameNoExt: string
  dir: string
  size: number
  depth: number
}

export function detectGameInFolder(
  gameDir: string,
  options: { requireGameSignal?: boolean } = {}
): { name: string; exe: string; exeName: string; engine?: string } | null {
  if (!existsSync(gameDir)) return null
  try {
    if (!statSync(gameDir).isDirectory()) return null
  } catch {
    return null
  }

  const unity = detectUnityInDir(gameDir)
  if (unity) return unity

  const unreal = detectUnrealInDir(gameDir)
  if (unreal) return unreal

  const candidates: ExeCandidate[] = []
  const visitedDirs: string[] = [gameDir]

  function walk(dir: string, depth: number): void {
    if (depth > 3) return
    let entries: string[]
    try {
      entries = readdirSync(dir)
    } catch {
      return
    }
    for (const entry of entries) {
      const full = join(dir, entry)
      try {
        const st = statSync(full)
        if (st.isDirectory()) {
          if (!SKIP_DIRS.has(entry.toLowerCase())) {
            visitedDirs.push(full)
            walk(full, depth + 1)
          }
        } else if (
          st.isFile() &&
          extname(entry).toLowerCase() === '.exe' &&
          !isJunkExeName(entry)
        ) {
          candidates.push({
            full,
            fileName: entry,
            nameNoExt: basename(entry, extname(entry)),
            dir,
            size: st.size,
            depth
          })
        }
      } catch {
        // skip inaccessible
      }
    }
  }

  walk(gameDir, 0)
  if (candidates.length === 0) return null

  const maxSize = Math.max(...candidates.map((c) => c.size))
  const hasNonLauncher = candidates.some((c) => !/launcher/i.test(c.nameNoExt))
  const has64Bit = candidates.some((c) => /64|win64/i.test(c.full))
  const folderNorm = normalizeToken(cleanGameName(basename(gameDir)))

  let hasSignal = dirHasGameSignals(gameDir)
  if (!hasSignal) {
    for (const d of visitedDirs) {
      if (dirHasGameSignals(d)) {
        hasSignal = true
        break
      }
    }
  }

  if (options.requireGameSignal && (!hasSignal || maxSize < 500 * 1024)) {
    return null
  }

  let best: ExeCandidate | null = null
  let bestScore = -Infinity

  for (const c of candidates) {
    let score = 0
    const exeNorm = normalizeToken(c.nameNoExt)
    if (
      folderNorm &&
      exeNorm &&
      (exeNorm === folderNorm || folderNorm.includes(exeNorm) || exeNorm.includes(folderNorm))
    ) {
      score += 45
    }
    if (c.size === maxSize) score += 35
    if (c.size >= 5 * 1024 * 1024) score += 20
    else if (c.size >= 1024 * 1024) score += 10
    else if (c.size < 250 * 1024) score -= 25

    const lowerDir = c.dir.toLowerCase()
    if (
      c.depth === 0 ||
      lowerDir.includes('binaries\\win64') ||
      lowerDir.endsWith('\\x64') ||
      lowerDir.endsWith('\\bin') ||
      lowerDir.endsWith('\\win64')
    ) {
      score += 25
    }
    if (/launcher/i.test(c.nameNoExt) && hasNonLauncher) score -= 20
    if (has64Bit && /(?:^|[^0-9])(x86|win32|32)(?:[^0-9]|$)/i.test(c.nameNoExt)) score -= 40

    if (score > bestScore) {
      bestScore = score
      best = c
    }
  }

  if (!best) return null
  return {
    name: cleanGameName(basename(gameDir)),
    exe: best.full,
    exeName: best.fileName
  }
}

export function scanSmartFolder(rootDir: string): RawScanCandidate[] {
  if (!existsSync(rootDir)) return []
  try {
    if (!statSync(rootDir).isDirectory()) return []
  } catch {
    return []
  }

  let entries: string[]
  try {
    entries = readdirSync(rootDir)
  } catch {
    return []
  }

  const subdirs: string[] = []
  let hasRootExe = false
  for (const entry of entries) {
    const full = join(rootDir, entry)
    try {
      const st = statSync(full)
      if (st.isDirectory()) {
        if (!SKIP_DIRS.has(entry.toLowerCase())) subdirs.push(full)
      } else if (st.isFile() && extname(entry).toLowerCase() === '.exe' && !isJunkExeName(entry)) {
        hasRootExe = true
      }
    } catch {
      // ignore
    }
  }

  const unityOrUnrealSelf = detectUnityInDir(rootDir) ?? detectUnrealInDir(rootDir)
  if (unityOrUnrealSelf) {
    return [
      {
        name: unityOrUnrealSelf.name,
        exe: unityOrUnrealSelf.exe,
        exeName: unityOrUnrealSelf.exeName,
        engine: unityOrUnrealSelf.engine,
        source: 'folder'
      }
    ]
  }

  if (hasRootExe && dirHasGameSignals(rootDir)) {
    const single = detectGameInFolder(rootDir, { requireGameSignal: false })
    if (single) {
      return [
        {
          name: single.name,
          exe: single.exe,
          exeName: single.exeName,
          engine: single.engine,
          source: 'folder'
        }
      ]
    }
  }

  const results: RawScanCandidate[] = []
  const seenExe = new Set<string>()
  for (const sub of subdirs) {
    const detected = detectGameInFolder(sub, { requireGameSignal: false })
    if (!detected) continue
    const key = detected.exe.toLowerCase()
    if (seenExe.has(key)) continue
    seenExe.add(key)
    results.push({
      name: detected.name,
      exe: detected.exe,
      exeName: detected.exeName,
      engine: detected.engine,
      source: 'folder'
    })
  }
  return results
}

function parseVdfFlat(text: string): Map<string, string> {
  const map = new Map<string, string>()
  const re = /"([^"]+)"\s+"([^"]*)"/g
  let m: RegExpExecArray | null
  while ((m = re.exec(text)) !== null) map.set(m[1].toLowerCase(), m[2])
  return map
}

function steamLibraryRoots(steamInstall: string): string[] {
  const vdfPath = join(steamInstall, 'steamapps', 'libraryfolders.vdf')
  if (!existsSync(vdfPath)) return [steamInstall]
  try {
    const text = readFileSync(vdfPath, 'utf-8')
    const roots: string[] = [steamInstall]
    const re = /"path"\s+"([^"]+)"/gi
    let m: RegExpExecArray | null
    while ((m = re.exec(text)) !== null) {
      const p = m[1].replace(/\\\\/g, '\\')
      if (!roots.includes(p)) roots.push(p)
    }
    return roots
  } catch {
    return [steamInstall]
  }
}

async function scanSteamGames(regQuery: RegQueryFn): Promise<RawScanCandidate[]> {
  const candidates: RawScanCandidate[] = []
  const installPath = await regQuery('HKLM\\SOFTWARE\\WOW6432Node\\Valve\\Steam', 'InstallPath')
  if (!installPath) return candidates

  const roots = steamLibraryRoots(installPath)
  for (const root of roots) {
    const appsDir = join(root, 'steamapps')
    if (!existsSync(appsDir)) continue
    let manifests: string[]
    try {
      manifests = readdirSync(appsDir).filter(
        (f) => f.startsWith('appmanifest_') && f.endsWith('.acf')
      )
    } catch {
      continue
    }
    for (const mf of manifests) {
      try {
        const kv = parseVdfFlat(readFileSync(join(appsDir, mf), 'utf-8'))
        const appid = kv.get('appid')
        const name = kv.get('name')
        const installdir = kv.get('installdir')
        if (!appid || !name || !installdir) continue
        if (STEAM_NON_GAME_RE.test(name)) continue
        const gameDir = join(appsDir, 'common', installdir)
        const detected = existsSync(gameDir)
          ? detectGameInFolder(gameDir, { requireGameSignal: false })
          : null
        candidates.push({
          name: cleanGameName(name),
          uri: `steam://rungameid/${appid}`,
          ...(detected
            ? { exe: detected.exe, exeName: detected.exeName, engine: detected.engine }
            : {}),
          source: 'steam'
        })
      } catch {
        continue
      }
    }
  }
  return candidates
}

function scanEpicGames(): RawScanCandidate[] {
  const candidates: RawScanCandidate[] = []
  const manifestDir = join(
    process.env['ProgramData'] ?? 'C:\\ProgramData',
    'Epic',
    'EpicGamesLauncher',
    'Data',
    'Manifests'
  )
  if (!existsSync(manifestDir)) return candidates
  let files: string[]
  try {
    files = readdirSync(manifestDir).filter((f) => f.endsWith('.item'))
  } catch {
    return candidates
  }
  for (const file of files) {
    try {
      const raw = JSON.parse(readFileSync(join(manifestDir, file), 'utf-8'))
      const name: unknown = raw.DisplayName
      const location: unknown = raw.InstallLocation
      const launchExe: unknown = raw.LaunchExecutable
      const catalogItemId: unknown = raw.CatalogItemId
      const namespaceProp: unknown = raw.CatalogNamespace
      const appName: unknown = raw.AppName
      if (typeof name !== 'string' || !name) continue
      if (typeof location !== 'string' || !location) continue
      if (typeof launchExe !== 'string' || !launchExe) continue

      const exeAbs = join(location, launchExe)
      if (existsSync(exeAbs) && !isJunkExeName(basename(exeAbs))) {
        const detected = detectGameInFolder(location, { requireGameSignal: false })
        candidates.push({
          name: cleanGameName(name),
          exe: exeAbs,
          exeName: basename(exeAbs),
          ...(detected?.engine ? { engine: detected.engine } : {}),
          source: 'epic'
        })
      } else if (
        typeof catalogItemId === 'string' &&
        typeof namespaceProp === 'string' &&
        typeof appName === 'string'
      ) {
        candidates.push({
          name: cleanGameName(name),
          uri: `com.epicgames.launcher://apps/${namespaceProp}%3A${catalogItemId}%3A${appName}?action=launch&silent=true`,
          source: 'epic'
        })
      }
    } catch {
      continue
    }
  }
  return candidates
}

async function scanGogGames(
  regQuery: RegQueryFn,
  regQuerySubkeys: RegQuerySubkeysFn
): Promise<RawScanCandidate[]> {
  const candidates: RawScanCandidate[] = []
  const subkeys = await regQuerySubkeys('HKLM\\SOFTWARE\\WOW6432Node\\GOG.com\\Games')
  for (const subkey of subkeys) {
    const [name, exe, gameId] = await Promise.all([
      regQuery(subkey, 'gameName'),
      regQuery(subkey, 'exe'),
      regQuery(subkey, 'gameID')
    ])
    if (!name) continue
    if (exe && isAbsolute(exe) && existsSync(exe) && !isJunkExeName(basename(exe))) {
      candidates.push({
        name: cleanGameName(name),
        exe,
        exeName: basename(exe),
        source: 'gog'
      })
    } else if (gameId) {
      candidates.push({
        name: cleanGameName(name),
        uri: `goggalaxy://openGame/${gameId}`,
        source: 'gog'
      })
    }
  }
  return candidates
}

const DEDICATED_ROOT_FOLDERS: {
  rel: string
  source: RawScanCandidate['source']
  requireSignal: boolean
}[] = [
  { rel: 'Games', source: 'pc', requireSignal: false },
  { rel: 'PC Games', source: 'pc', requireSignal: false },
  { rel: 'My Games', source: 'pc', requireSignal: false },
  { rel: 'XboxGames', source: 'xbox', requireSignal: false },
  { rel: 'Epic Games', source: 'epic', requireSignal: false },
  { rel: 'GOG Games', source: 'gog', requireSignal: false },
  { rel: 'Riot Games', source: 'pc', requireSignal: true },
  { rel: join('Program Files', 'EA Games'), source: 'pc', requireSignal: true },
  {
    rel: join('Program Files (x86)', 'Ubisoft', 'Ubisoft Game Launcher', 'games'),
    source: 'pc',
    requireSignal: true
  },
  { rel: join('Program Files', 'Epic Games'), source: 'epic', requireSignal: false },
  { rel: join('Program Files (x86)', 'GOG Galaxy', 'Games'), source: 'gog', requireSignal: false }
]

function scanDriveGameRoots(): RawScanCandidate[] {
  const results: RawScanCandidate[] = []
  for (let code = 67; code <= 90; code++) {
    const drive = `${String.fromCharCode(code)}:\\`
    if (!existsSync(drive)) continue
    for (const rootSpec of DEDICATED_ROOT_FOLDERS) {
      const rootDir = join(drive, rootSpec.rel)
      if (!existsSync(rootDir)) continue
      let subdirs: string[]
      try {
        subdirs = readdirSync(rootDir)
      } catch {
        continue
      }
      for (const sub of subdirs) {
        if (SKIP_DIRS.has(sub.toLowerCase())) continue
        const fullSub = join(rootDir, sub)
        const detected = detectGameInFolder(fullSub, {
          requireGameSignal: rootSpec.requireSignal
        })
        if (!detected) continue
        results.push({
          name: detected.name,
          exe: detected.exe,
          exeName: detected.exeName,
          engine: detected.engine,
          source: rootSpec.source
        })
      }
    }
  }
  return results
}

function dedupeCandidates(items: RawScanCandidate[]): RawScanCandidate[] {
  const result: RawScanCandidate[] = []
  const byExe = new Map<string, number>()
  const byUri = new Map<string, number>()
  const byName = new Map<string, number>()

  for (const item of items) {
    const exeKey = item.exe?.toLowerCase()
    const uriKey = item.uri?.toLowerCase()
    const nameKey = normalizeToken(item.name)

    const existingIdx =
      (exeKey !== undefined ? byExe.get(exeKey) : undefined) ??
      (uriKey !== undefined ? byUri.get(uriKey) : undefined) ??
      (nameKey ? byName.get(nameKey) : undefined)

    if (existingIdx !== undefined) {
      const prev = result[existingIdx]
      if (!prev.exe && item.exe) {
        result[existingIdx] = { ...prev, ...item, uri: prev.uri ?? item.uri }
        if (exeKey) byExe.set(exeKey, existingIdx)
      }
      continue
    }

    const idx = result.length
    result.push(item)
    if (exeKey) byExe.set(exeKey, idx)
    if (uriKey) byUri.set(uriKey, idx)
    if (nameKey) byName.set(nameKey, idx)
  }

  return result
}

export async function scanPcGames(
  regQuery: RegQueryFn,
  regQuerySubkeys: RegQuerySubkeysFn
): Promise<RawScanCandidate[]> {
  const [steam, gog] = await Promise.all([
    scanSteamGames(regQuery),
    scanGogGames(regQuery, regQuerySubkeys)
  ])
  const epic = scanEpicGames()
  const driveGames = scanDriveGameRoots()
  return dedupeCandidates([...steam, ...epic, ...gog, ...driveGames])
}
