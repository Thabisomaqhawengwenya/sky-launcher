import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { cleanGameName, detectGameInFolder, isJunkExeName } from '../src/main/gameScanner.ts'

function withTempDir(fn: (dir: string) => void): void {
  const dir = mkdtempSync(join(tmpdir(), 'sky-launcher-scanner-'))
  try {
    fn(dir)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
}

test('cleanGameName strips repack, architecture, and scene tags', () => {
  assert.equal(cleanGameName('Hades [FitGirl Repack]'), 'Hades')
  assert.equal(cleanGameName('MyGame-Win64-Shipping'), 'MyGame')
  assert.equal(cleanGameName('Cyberpunk_2077_(Win64)'), 'Cyberpunk 2077')
  assert.equal(cleanGameName('Hollow.Knight-CODEX'), 'Hollow Knight')
})

test('isJunkExeName filters installers and helpers while keeping game executables', () => {
  assert.equal(isJunkExeName('unins000.exe'), true)
  assert.equal(isJunkExeName('UnityCrashHandler64.exe'), true)
  assert.equal(isJunkExeName('vcredist_x64.exe'), true)
  assert.equal(isJunkExeName('CrashReportClient.exe'), true)
  assert.equal(isJunkExeName('Cyberpunk2077.exe'), false)
  assert.equal(isJunkExeName('Hades.exe'), false)
})

test('detectGameInFolder identifies Unity builds by UnityPlayer.dll and *_Data', () => {
  withTempDir((dir) => {
    const gameDir = join(dir, 'Hollow Knight')
    mkdirSync(join(gameDir, 'HollowKnight_Data'), { recursive: true })
    writeFileSync(join(gameDir, 'UnityPlayer.dll'), 'unity-runtime')
    writeFileSync(join(gameDir, 'HollowKnight.exe'), Buffer.alloc(64 * 1024))
    writeFileSync(join(gameDir, 'UnityCrashHandler64.exe'), Buffer.alloc(32 * 1024))

    const detected = detectGameInFolder(gameDir)
    assert.ok(detected)
    assert.equal(detected.engine, 'Unity')
    assert.equal(detected.exeName, 'HollowKnight.exe')
    assert.equal(detected.name, 'HollowKnight')
  })
})

test('detectGameInFolder identifies Unreal builds by Engine and Shipping binary', () => {
  withTempDir((dir) => {
    const gameDir = join(dir, 'MyGame [DODI Repack]')
    mkdirSync(join(gameDir, 'Engine'), { recursive: true })
    const win64 = join(gameDir, 'MyGame', 'Binaries', 'Win64')
    mkdirSync(win64, { recursive: true })
    writeFileSync(join(win64, 'MyGame-Win64-Shipping.exe'), Buffer.alloc(128 * 1024))

    const detected = detectGameInFolder(gameDir)
    assert.ok(detected)
    assert.equal(detected.engine, 'Unreal')
    assert.equal(detected.exeName, 'MyGame-Win64-Shipping.exe')
    assert.equal(detected.name, 'MyGame')
  })
})

test('detectGameInFolder picks main game exe with DLL signal and rejects non-game folders', () => {
  withTempDir((dir) => {
    const gameDir = join(dir, 'CoolGame')
    mkdirSync(gameDir, { recursive: true })
    writeFileSync(join(gameDir, 'steam_api64.dll'), 'steam')
    writeFileSync(join(gameDir, 'CoolGame.exe'), Buffer.alloc(600 * 1024))
    writeFileSync(join(gameDir, 'GameLauncher.exe'), Buffer.alloc(64 * 1024))

    const detected = detectGameInFolder(gameDir, { requireGameSignal: true })
    assert.ok(detected)
    assert.equal(detected.exeName, 'CoolGame.exe')

    const nonGameDir = join(dir, 'NotesApp')
    mkdirSync(nonGameDir, { recursive: true })
    writeFileSync(join(nonGameDir, 'NotesTool.exe'), Buffer.alloc(600 * 1024))

    const rejected = detectGameInFolder(nonGameDir, { requireGameSignal: true })
    assert.equal(rejected, null)
  })
})
