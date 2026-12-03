import { randomBytes, timingSafeEqual } from 'crypto'
import { createServer, type Server } from 'http'
import { shell, type BrowserWindow } from 'electron'

export type GoogleAuthDesktopResult = {
  ok: boolean
  idToken?: string
  accessToken?: string
  error?: string
}

const AUTH_RELAY_URL = 'https://sky-launcher-q847.web.app/auth.html'
const AUTH_TIMEOUT_MS = 180_000
const MAX_BODY_BYTES = 32 * 1024

let activeCancel: (() => void) | null = null

function resultHtml(title: string, message: string, success: boolean): string {
  const badgeColor = success ? '#34d399' : '#f87171'
  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <title>${title} — Sky Launcher</title>
  <style>
    :root { color-scheme: dark; }
    body {
      margin: 0;
      min-height: 100vh;
      display: grid;
      place-items: center;
      padding: 20px;
      background: radial-gradient(circle at 25% 18%, #162447 0%, #070a12 72%);
      color: #f4f6fb;
      font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif;
    }
    .card {
      max-width: 440px;
      padding: 32px;
      border-radius: 20px;
      background: rgba(14, 20, 38, 0.88);
      border: 1px solid rgba(255, 255, 255, 0.12);
      box-shadow: 0 24px 60px rgba(0, 0, 0, 0.6);
      text-align: center;
    }
    .dot {
      width: 12px;
      height: 12px;
      border-radius: 50%;
      background: ${badgeColor};
      display: inline-block;
      margin-bottom: 12px;
    }
    h1 { margin: 0 0 8px; font-size: 22px; }
    p { margin: 0; color: #9aa6c1; font-size: 14px; line-height: 1.5; }
  </style>
</head>
<body>
  <div class="card">
    <span class="dot"></span>
    <h1>${title}</h1>
    <p>${message}</p>
  </div>
</body>
</html>`
}

function safeStateMatch(expected: string, received: string): boolean {
  const a = Buffer.from(expected, 'utf8')
  const b = Buffer.from(received, 'utf8')
  if (a.length === 0 || a.length !== b.length) return false
  return timingSafeEqual(a, b)
}

export function signInWithGoogleDesktop(
  mainWin?: BrowserWindow | null
): Promise<GoogleAuthDesktopResult> {
  if (activeCancel) {
    activeCancel()
    activeCancel = null
  }

  return new Promise((resolve) => {
    const state = randomBytes(24).toString('hex')
    let settled = false
    let server: Server | null = null
    let timer: ReturnType<typeof setTimeout> | null = null

    const finish = (res: GoogleAuthDesktopResult): void => {
      if (settled) return
      settled = true
      if (timer) clearTimeout(timer)
      activeCancel = null
      try {
        server?.close()
      } catch {
        // ignore close errors
      }
      if (res.ok && mainWin && !mainWin.isDestroyed()) {
        if (mainWin.isMinimized()) mainWin.restore()
        mainWin.focus()
        if (process.platform === 'win32') mainWin.moveTop()
      }
      resolve(res)
    }

    activeCancel = () => {
      finish({ ok: false, error: 'Google sign-in was cancelled.' })
    }

    server = createServer((req, res) => {
      const reqUrl = req.url ?? '/'
      if (req.method !== 'POST' || !reqUrl.startsWith('/callback')) {
        res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' })
        res.end('Not found')
        return
      }

      const chunks: Buffer[] = []
      let total = 0
      req.on('data', (chunk: Buffer) => {
        total += chunk.length
        if (total <= MAX_BODY_BYTES) chunks.push(chunk)
      })

      req.on('end', () => {
        if (total > MAX_BODY_BYTES) {
          res.writeHead(413, { 'Content-Type': 'text/plain; charset=utf-8' })
          res.end('Payload too large')
          return
        }

        const rawBody = Buffer.concat(chunks).toString('utf8')
        const contentType = String(req.headers['content-type'] ?? '')
        let recvState = ''
        let idToken = ''
        let accessToken = ''

        if (contentType.includes('application/json')) {
          try {
            const parsed = JSON.parse(rawBody) as Record<string, unknown>
            if (typeof parsed.state === 'string') recvState = parsed.state
            if (typeof parsed.idToken === 'string') idToken = parsed.idToken
            if (typeof parsed.accessToken === 'string') accessToken = parsed.accessToken
          } catch {
            // handled below
          }
        } else {
          const form = new URLSearchParams(rawBody)
          recvState = form.get('state') ?? ''
          idToken = form.get('idToken') ?? ''
          accessToken = form.get('accessToken') ?? ''
        }

        if (!safeStateMatch(state, recvState)) {
          res.writeHead(400, { 'Content-Type': 'text/html; charset=utf-8' })
          res.end(
            resultHtml(
              'Verification failed',
              'Session state mismatch. Close this tab and try again from Sky Launcher.',
              false
            )
          )
          finish({ ok: false, error: 'Google sign-in session mismatch.' })
          return
        }

        if (!idToken && !accessToken) {
          res.writeHead(400, { 'Content-Type': 'text/html; charset=utf-8' })
          res.end(
            resultHtml(
              'Sign-in incomplete',
              'No Google credential token was received. Close this tab and try again.',
              false
            )
          )
          finish({ ok: false, error: 'Google sign-in returned no credential token.' })
          return
        }

        res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' })
        res.end(
          resultHtml(
            'Signed in to Sky Launcher',
            'You can close this browser tab and return to Sky Launcher.',
            true
          )
        )
        finish({
          ok: true,
          ...(idToken ? { idToken } : {}),
          ...(accessToken ? { accessToken } : {})
        })
      })
    })

    server.on('error', (err) => {
      finish({ ok: false, error: err.message || 'Could not start local auth listener.' })
    })

    server.listen(0, '127.0.0.1', () => {
      const addr = server?.address()
      if (!addr || typeof addr === 'string') {
        finish({ ok: false, error: 'Could not bind local auth port.' })
        return
      }
      const authUrl = `${AUTH_RELAY_URL}?port=${addr.port}&state=${state}`
      timer = setTimeout(() => {
        finish({ ok: false, error: 'Google sign-in timed out. Please try again.' })
      }, AUTH_TIMEOUT_MS)

      shell.openExternal(authUrl).catch((err) => {
        finish({
          ok: false,
          error: err instanceof Error ? err.message : 'Could not open system browser.'
        })
      })
    })
  })
}
