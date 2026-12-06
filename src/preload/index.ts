import { contextBridge, ipcRenderer } from 'electron'
import { electronAPI } from '@electron-toolkit/preload'

// Only these functions are visible to the UI.
const api = {
  // ── Read ──────────────────────────────────────────────────────────────────
  listGames: () => ipcRenderer.invoke('games:list'),
  getStatus: () => ipcRenderer.invoke('games:status'),
  getVersion: () => ipcRenderer.invoke('app:version'),

  // ── Launch + reveal ───────────────────────────────────────────────────────
  launchGame: (id: string) => ipcRenderer.invoke('games:launch', id),
  stopGame: (id: string) => ipcRenderer.invoke('games:stop', id),
  openGamesFile: () => ipcRenderer.invoke('games:reveal'),
  revealGame: (id: string) => ipcRenderer.invoke('games:reveal-game', id),

  // ── File / folder pickers ─────────────────────────────────────────────────
  pickExe: () => ipcRenderer.invoke('games:pick-exe'),
  pickCover: () => ipcRenderer.invoke('games:pick-cover'),
  pickFolder: () => ipcRenderer.invoke('games:pick-folder'),
  pickSaveFolder: () => ipcRenderer.invoke('games:pick-save-folder'),

  // ── CRUD ──────────────────────────────────────────────────────────────────
  addGame: (input: object) => ipcRenderer.invoke('games:add', input),
  editGame: (id: string, patch: object) => ipcRenderer.invoke('games:edit', id, patch),
  removeGame: (id: string) => ipcRenderer.invoke('games:remove', id),

  // ── Scanning ──────────────────────────────────────────────────────────────
  scanStores: () => ipcRenderer.invoke('games:scan'),
  scanFolder: (folderPath: string) => ipcRenderer.invoke('games:scan-folder', folderPath),
  scanWatchedFolders: () => ipcRenderer.invoke('games:scan-watched'),
  findDuplicates: () => ipcRenderer.invoke('games:find-duplicates'),
  mergeDuplicate: (keepId: string, removeId: string) =>
    ipcRenderer.invoke('games:merge-duplicate', { keepId, removeId }),

  // ── Settings ──────────────────────────────────────────────────────────────
  getSettings: () => ipcRenderer.invoke('settings:get'),
  setSettings: (patch: object) => ipcRenderer.invoke('settings:set', patch),
  getLoginItem: () => ipcRenderer.invoke('settings:get-login-item'),
  setLoginItem: (enabled: boolean) => ipcRenderer.invoke('settings:set-login-item', { enabled }),

  // ── Cover art ─────────────────────────────────────────────────────────────
  fetchArt: (id: string) => ipcRenderer.invoke('games:fetch-art', id),
  fetchArtAll: () => ipcRenderer.invoke('games:fetch-art-all'),
  searchArt: (id: string, kind: 'cover' | 'hero' | 'logo') =>
    ipcRenderer.invoke('games:search-art', id, kind),
  applyArt: (id: string, kind: 'cover' | 'hero' | 'logo', url: string) =>
    ipcRenderer.invoke('games:apply-art', id, kind, url),

  // ── Play time ─────────────────────────────────────────────────────────────
  getPlaytime: (id: string) => ipcRenderer.invoke('playtime:get', id),
  getAllPlaytime: () => ipcRenderer.invoke('playtime:get-all'),
  getPlayStats: (id: string) => ipcRenderer.invoke('playtime:stats', id),

  // ── Pill ──────────────────────────────────────────────────────────────────
  hidePill: () => ipcRenderer.invoke('pill:hide'),

  // ── Library export / import ───────────────────────────────────────────────
  exportLibrary: () => ipcRenderer.invoke('games:export'),
  importLibrary: () => ipcRenderer.invoke('games:import'),
  importLibraryConfirm: (filePath: string) => ipcRenderer.invoke('games:import-confirm', filePath),

  // ── Google Desktop Auth (system browser + loopback) ──────────────────────
  signInWithGoogle: () => ipcRenderer.invoke('auth:google-signin'),

  // ── Player Profile & Achievements ────────────────────────────────────────
  getProfile: () => ipcRenderer.invoke('profile:get'),
  updateProfile: (patch: unknown) => ipcRenderer.invoke('profile:update', patch),
  pickProfileAvatar: () => ipcRenderer.invoke('profile:pick-avatar'),
  pickProfileBanner: () => ipcRenderer.invoke('profile:pick-banner'),
  openSocialUrl: (url: string) => ipcRenderer.invoke('profile:open-social', url),
  getAchievements: (opts?: { signedIn?: boolean }) => ipcRenderer.invoke('achievements:get', opts),
  addCustomAchievement: (input: unknown) => ipcRenderer.invoke('achievements:add-custom', input),
  toggleCustomAchievement: (id: string) => ipcRenderer.invoke('achievements:toggle-custom', id),
  removeCustomAchievement: (id: string) => ipcRenderer.invoke('achievements:remove-custom', id),

  // ── Firebase Auth (renderer-side via SDK) ──────────────────────────────
  // authSignIn / authSignUp / authSignOut / getAuthUser are handled in the
  // renderer using the Firebase JS SDK directly — email/password needs no IPC.

  // ── Cloud sync ────────────────────────────────────────────────────────────
  syncProfile: (idToken: string, uid: string) =>
    ipcRenderer.invoke('cloud:sync-profile', { idToken, uid }),
  restoreProfileFromCloud: (idToken: string, uid: string) =>
    ipcRenderer.invoke('cloud:restore-profile', { idToken, uid }),
  backupGameSave: (id: string, idToken: string) =>
    ipcRenderer.invoke('save:backup', id, { idToken }),
  restoreGameSave: (id: string, idToken: string) =>
    ipcRenderer.invoke('save:restore', id, { idToken }),

  // ── Push event subscriptions ─────────────────────────────────────────────
  onLibraryChanged: (cb: () => void) => {
    const handler = (): void => cb()
    ipcRenderer.on('library:changed', handler)
    return () => ipcRenderer.removeListener('library:changed', handler)
  },

  onArtProgress: (
    cb: (event: { id: string; name: string; done: number; total: number; ok: boolean }) => void
  ) => {
    const handler = (
      _e: Electron.IpcRendererEvent,
      data: { id: string; name: string; done: number; total: number; ok: boolean }
    ): void => cb(data)
    ipcRenderer.on('art:progress', handler)
    return () => ipcRenderer.removeListener('art:progress', handler)
  },

  onArtDone: (cb: () => void) => {
    const handler = (): void => cb()
    ipcRenderer.on('art:done', handler)
    return () => ipcRenderer.removeListener('art:done', handler)
  },

  onPlaytimeUpdated: (cb: (id: string) => void) => {
    const handler = (_e: Electron.IpcRendererEvent, id: string): void => cb(id)
    ipcRenderer.on('playtime:updated', handler)
    return () => ipcRenderer.removeListener('playtime:updated', handler)
  },

  onGameCrashed: (cb: (id: string) => void) => {
    const handler = (_e: Electron.IpcRendererEvent, id: string): void => cb(id)
    ipcRenderer.on('game:crashed', handler)
    return () => ipcRenderer.removeListener('game:crashed', handler)
  },

  checkForUpdates: () => ipcRenderer.invoke('update:check'),
  installUpdate: () => ipcRenderer.invoke('update:install'),

  onUpdateAvailable: (cb: (info: { version: string }) => void) => {
    const handler = (_e: Electron.IpcRendererEvent, info: { version: string }): void => cb(info)
    ipcRenderer.on('update:available', handler)
    return () => ipcRenderer.removeListener('update:available', handler)
  },

  onUpdateDownloaded: (cb: (info: { version: string }) => void) => {
    const handler = (_e: Electron.IpcRendererEvent, info: { version: string }): void => cb(info)
    ipcRenderer.on('update:downloaded', handler)
    return () => ipcRenderer.removeListener('update:downloaded', handler)
  },

  onAchievementUnlocked: (cb: (item: unknown) => void) => {
    const handler = (_e: Electron.IpcRendererEvent, item: unknown): void => cb(item)
    ipcRenderer.on('achievement:unlocked', handler)
    return () => ipcRenderer.removeListener('achievement:unlocked', handler)
  }
}

contextBridge.exposeInMainWorld('electron', electronAPI)
contextBridge.exposeInMainWorld('api', api)
