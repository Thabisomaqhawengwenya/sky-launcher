import { useMemo, useState } from 'react'
import type {
  AchievementsSummary,
  AuthUser,
  GameEntry,
  PlayerProfile,
  PlaytimeMap,
  SocialLink,
  SocialPlatform
} from '../../../preload/index.d'

type PlayerProfileViewProps = {
  profile: PlayerProfile
  user: AuthUser | null
  games: GameEntry[]
  playtime: PlaytimeMap
  achievements: AchievementsSummary | null
  onBack: () => void
  onOpenSettings: () => void
  onOpenAccountModal: () => void
  onSelectGame: (gameId: string) => void
  onProfileUpdated: (next: PlayerProfile) => void
  onRefreshAchievements: () => Promise<void>
  onReloadLibrary?: () => Promise<void>
}

type ProfileTab = 'about' | 'achievements' | 'account'
type AchFilter = 'all' | 'unlocked' | 'locked' | 'game' | 'milestone' | 'custom'

const PLATFORM_LABELS: Record<SocialPlatform, string> = {
  steam: 'Steam',
  twitch: 'Twitch',
  discord: 'Discord',
  reddit: 'Reddit',
  youtube: 'YouTube',
  xbox: 'Xbox',
  epic: 'Epic'
}

function SocialGlyph({ platform }: { platform: SocialPlatform }): React.JSX.Element {
  switch (platform) {
    case 'steam':
      return (
        <svg width="16" height="16" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
          <path d="M12 2a10 10 0 0 0-9.8 8.04l5.26 2.18a2.84 2.84 0 0 1 1.6-.5l2.37-3.44v-.05a3.75 3.75 0 1 1 3.75 3.75h-.09l-3.39 2.42a2.84 2.84 0 0 1-5.58.78L2.6 13.7A10 10 0 1 0 12 2Z" />
        </svg>
      )
    case 'twitch':
      return (
        <svg width="16" height="16" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
          <path d="M4 2 2 6v14h5v2h3l2-2h4l6-6V2H4Zm16 11-3 3h-5l-2.5 2.5V16H6V4h14v9Zm-4-6h-2v5h2V7Zm-5 0H9v5h2V7Z" />
        </svg>
      )
    case 'discord':
      return (
        <svg width="16" height="16" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
          <path d="M19.3 5.3A16 16 0 0 0 15.2 4l-.2.4a14 14 0 0 1 3.5 1.8 11.4 11.4 0 0 0-13 0A14 14 0 0 1 9 4.4L8.8 4A16 16 0 0 0 4.7 5.3C2.1 9.2 1.4 13 1.8 16.7a16.4 16.4 0 0 0 5 2.5l1-1.6a10.4 10.4 0 0 1-1.6-.8l.4-.3a11.7 11.7 0 0 0 10.8 0l.4.3a10.4 10.4 0 0 1-1.6.8l1 1.6a16.4 16.4 0 0 0 5-2.5c.4-4.2-.7-8-2.9-11.4ZM8.7 14.3c-1 0-1.8-.9-1.8-2s.8-2 1.8-2 1.8.9 1.8 2-.8 2-1.8 2Zm6.6 0c-1 0-1.8-.9-1.8-2s.8-2 1.8-2 1.8.9 1.8 2-.8 2-1.8 2Z" />
        </svg>
      )
    case 'reddit':
      return (
        <svg width="16" height="16" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
          <path d="M22 12a2.2 2.2 0 0 0-3.7-1.6A10.7 10.7 0 0 0 12.6 9l1-4.6 3.2.7a1.5 1.5 0 1 0 .2-1l-4-.8a.6.6 0 0 0-.7.5L11.2 9a10.7 10.7 0 0 0-5.6 1.4A2.2 2.2 0 0 0 2.5 13.7c0 .2 0 .4.1.5 0 3 4.2 5.4 9.4 5.4s9.4-2.4 9.4-5.4c.4-.4.6-.9.6-1.5Zm-13 1.2a1.3 1.3 0 1 1 0 2.6 1.3 1.3 0 0 1 0-2.6Zm6 4.4c-1 .8-2.5 1-3 1s-2-.2-3-1a.5.5 0 1 1 .6-.8c.7.6 1.9.7 2.4.7s1.7-.1 2.4-.7a.5.5 0 1 1 .6.8Zm-.2-1.8a1.3 1.3 0 1 1 0-2.6 1.3 1.3 0 0 1 0 2.6Z" />
        </svg>
      )
    case 'youtube':
      return (
        <svg width="16" height="16" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
          <path d="M21.6 7.2a2.6 2.6 0 0 0-1.8-1.8C18.2 5 12 5 12 5s-6.2 0-7.8.4a2.6 2.6 0 0 0-1.8 1.8A27.2 27.2 0 0 0 2 12a27.2 27.2 0 0 0 .4 4.8 2.6 2.6 0 0 0 1.8 1.8c1.6.4 7.8.4 7.8.4s6.2 0 7.8-.4a2.6 2.6 0 0 0 1.8-1.8A27.2 27.2 0 0 0 22 12a27.2 27.2 0 0 0-.4-4.8ZM10 15V9l5.2 3L10 15Z" />
        </svg>
      )
    case 'xbox':
      return (
        <svg width="16" height="16" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
          <path d="M12 2a10 10 0 1 0 10 10A10 10 0 0 0 12 2Zm5.9 3.7a7.8 7.8 0 0 1 2 5.3c-1.1-1.9-2.8-3.8-4.7-5.2 1-.4 1.9-.3 2.7-.1ZM12 4.1c1 0 2 .2 2.9.6-.9.4-1.9 1-2.9 1.7-1-.7-2-1.3-2.9-1.7.9-.4 1.9-.6 2.9-.6Zm-5.9 1.6c.8-.2 1.7-.3 2.7.1-1.9 1.4-3.6 3.3-4.7 5.2a7.8 7.8 0 0 1 2-5.3ZM12 10c2.9 2.4 5.6 5.6 5.8 8.1a7.9 7.9 0 0 1-11.6 0C6.4 15.6 9.1 12.4 12 10Z" />
        </svg>
      )
    case 'epic':
      return (
        <svg width="16" height="16" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
          <path d="M4 2h16v14.8L12 22l-8-5.2V2Zm4 3v9.2l4 2.6 4-2.6V5H8Z" />
        </svg>
      )
  }
}

function formatUnlockDate(iso: string | undefined): string {
  if (!iso) return ''
  const date = new Date(iso)
  if (Number.isNaN(date.getTime())) return ''
  return date.toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' })
}

export function PlayerProfileView({
  profile,
  user,
  games,
  playtime,
  achievements,
  onBack,
  onOpenSettings,
  onOpenAccountModal,
  onSelectGame,
  onProfileUpdated,
  onRefreshAchievements,
  onReloadLibrary
}: PlayerProfileViewProps): React.JSX.Element {
  const [tab, setTab] = useState<ProfileTab>('about')
  const [editing, setEditing] = useState(false)
  const [gamertag, setGamertag] = useState(profile.gamertag)
  const [tagNumber, setTagNumber] = useState(profile.tagNumber)
  const [handle, setHandle] = useState(profile.handle)
  const [bio, setBio] = useState(profile.bio)
  const [clubsText, setClubsText] = useState(profile.clubs.join('\n'))
  const [socialLinks, setSocialLinks] = useState<SocialLink[]>(profile.socialLinks)
  const [newPlatform, setNewPlatform] = useState<SocialPlatform>('steam')
  const [newSocialUrl, setNewSocialUrl] = useState('')
  const [saving, setSaving] = useState(false)
  const [syncing, setSyncing] = useState(false)
  const [statusMsg, setStatusMsg] = useState('')
  const [errorMsg, setErrorMsg] = useState('')

  const [achFilter, setAchFilter] = useState<AchFilter>('all')
  const [showGoalForm, setShowGoalForm] = useState(false)
  const [goalTitle, setGoalTitle] = useState('')
  const [goalDesc, setGoalDesc] = useState('')
  const [goalGameId, setGoalGameId] = useState('')
  const [goalPoints, setGoalPoints] = useState('25')

  const runningGame = useMemo(
    () => games.find((g) => Boolean(playtime[g.id]?.sessionStart)),
    [games, playtime]
  )

  const recentGames = useMemo(() => {
    const played = [...games]
      .filter((g) => Boolean(playtime[g.id]?.lastPlayed))
      .sort((a, b) => {
        const ta = Date.parse(playtime[a.id]?.lastPlayed ?? '') || 0
        const tb = Date.parse(playtime[b.id]?.lastPlayed ?? '') || 0
        return tb - ta
      })
    return (played.length > 0 ? played : games).slice(0, 6)
  }, [games, playtime])

  const fallbackBanner = useMemo(() => {
    const heroMatch = games.find((g) => Boolean(g.hero))
    return heroMatch?.hero ?? games.find((g) => Boolean(g.cover))?.cover
  }, [games])

  const bannerArt = profile.bannerDataUrl ?? fallbackBanner

  const filteredAchievements = useMemo(() => {
    const list = achievements?.items ?? []
    switch (achFilter) {
      case 'unlocked':
        return list.filter((a) => a.unlocked)
      case 'locked':
        return list.filter((a) => !a.unlocked)
      case 'game':
      case 'milestone':
      case 'custom':
        return list.filter((a) => a.category === achFilter)
      default:
        return list
    }
  }, [achievements, achFilter])

  const handleTogglePresence = async (): Promise<void> => {
    if (!window.api) return
    const nextPresence = profile.presence === 'offline' ? 'online' : 'offline'
    const res = await window.api.updateProfile({ presence: nextPresence })
    if (res.ok && res.profile) {
      onProfileUpdated(res.profile)
    }
  }

  const handlePickAvatar = async (): Promise<void> => {
    if (!window.api) return
    setErrorMsg('')
    const res = await window.api.pickProfileAvatar()
    if (res.ok && res.profile) {
      onProfileUpdated(res.profile)
      setStatusMsg('Profile picture updated.')
    } else if (!res.canceled && res.error) {
      setErrorMsg(res.error)
    }
  }

  const handlePickBanner = async (): Promise<void> => {
    if (!window.api) return
    setErrorMsg('')
    const res = await window.api.pickProfileBanner()
    if (res.ok && res.profile) {
      onProfileUpdated(res.profile)
      setStatusMsg('Profile banner updated.')
    } else if (!res.canceled && res.error) {
      setErrorMsg(res.error)
    }
  }

  const handleAddSocialLink = (): void => {
    const trimmed = newSocialUrl.trim()
    if (!/^https:\/\//i.test(trimmed)) {
      setErrorMsg('Social profile links must start with https://')
      return
    }
    setErrorMsg('')
    const label = PLATFORM_LABELS[newPlatform]
    setSocialLinks((prev) => [
      ...prev.filter((item) => item.platform !== newPlatform),
      { platform: newPlatform, label, url: trimmed }
    ])
    setNewSocialUrl('')
  }

  const handleSaveProfile = async (e: React.FormEvent): Promise<void> => {
    e.preventDefault()
    if (!window.api) return
    setSaving(true)
    setErrorMsg('')
    setStatusMsg('')
    try {
      const clubs = clubsText
        .split(/\r?\n/)
        .map((line) => line.trim())
        .filter(Boolean)
      const res = await window.api.updateProfile({
        gamertag: gamertag.trim() || 'Player',
        tagNumber: tagNumber.replace(/^#/, '').trim() || '800',
        handle: handle.trim(),
        bio,
        clubs,
        socialLinks
      })
      if (!res.ok || !res.profile) {
        setErrorMsg(res.error ?? 'Could not save profile.')
        return
      }
      onProfileUpdated(res.profile)
      setEditing(false)
      setStatusMsg('Profile updated.')
      await onRefreshAchievements()
    } catch {
      setErrorMsg('Could not save profile.')
    } finally {
      setSaving(false)
    }
  }

  const handleSyncCloud = async (): Promise<void> => {
    if (!window.api) return
    setSyncing(true)
    setErrorMsg('')
    setStatusMsg('')
    try {
      const { auth } = await import('@lib/firebase')
      if (!auth.currentUser) {
        onOpenAccountModal()
        return
      }
      const idToken = await auth.currentUser.getIdToken()
      const res = await window.api.syncProfile(idToken, auth.currentUser.uid)
      if (!res.ok) {
        setErrorMsg(res.error ?? 'Cloud sync failed.')
        return
      }
      setStatusMsg('Profile, library, and Gamerscore synced to Firestore.')
      await onRefreshAchievements()
    } catch {
      setErrorMsg('Cloud sync failed.')
    } finally {
      setSyncing(false)
    }
  }

  const handleRestoreCloud = async (): Promise<void> => {
    if (!window.api) return
    setSyncing(true)
    setErrorMsg('')
    setStatusMsg('')
    try {
      const { auth } = await import('@lib/firebase')
      if (!auth.currentUser) {
        onOpenAccountModal()
        return
      }
      const idToken = await auth.currentUser.getIdToken()
      const res = await window.api.restoreProfileFromCloud(idToken, auth.currentUser.uid)
      if (!res.ok) {
        setErrorMsg(res.error ?? 'Cloud restore failed.')
        return
      }
      const freshProfile = await window.api.getProfile()
      onProfileUpdated(freshProfile)
      if (onReloadLibrary) await onReloadLibrary()
      await onRefreshAchievements()
      setStatusMsg('Profile, playtime, and personal metadata restored from Firestore.')
    } catch {
      setErrorMsg('Cloud restore failed.')
    } finally {
      setSyncing(false)
    }
  }

  const handleCreateGoal = async (e: React.FormEvent): Promise<void> => {
    e.preventDefault()
    if (!window.api) return
    const trimmed = goalTitle.trim()
    if (!trimmed) {
      setErrorMsg('Enter an achievement title.')
      return
    }
    const targetGame = games.find((g) => g.id === goalGameId)
    const pts = Math.max(5, Math.min(200, Number(goalPoints) || 25))
    const res = await window.api.addCustomAchievement({
      title: trimmed,
      description: goalDesc.trim(),
      ...(targetGame ? { gameId: targetGame.id, gameName: targetGame.name } : {}),
      points: pts
    })
    if (!res.ok) {
      setErrorMsg(res.error ?? 'Could not add personal goal.')
      return
    }
    setGoalTitle('')
    setGoalDesc('')
    setGoalGameId('')
    setGoalPoints('25')
    setShowGoalForm(false)
    setErrorMsg('')
    await onRefreshAchievements()
  }

  const handleToggleGoal = async (id: string): Promise<void> => {
    if (!window.api) return
    await window.api.toggleCustomAchievement(id)
    await onRefreshAchievements()
  }

  const handleDeleteGoal = async (id: string): Promise<void> => {
    if (!window.api) return
    await window.api.removeCustomAchievement(id)
    await onRefreshAchievements()
  }

  const avatarInitials = (profile.gamertag || 'P').slice(0, 2).toUpperCase()
  const achPct =
    achievements && achievements.totalPoints > 0
      ? Math.round((achievements.earnedPoints / achievements.totalPoints) * 100)
      : 0

  return (
    <main className="profile-page" aria-label="Player profile and achievements">
      <div
        className="profile-banner"
        style={bannerArt ? { backgroundImage: `url("${bannerArt}")` } : undefined}
      >
        <div className="profile-banner-overlay" />
        <div className="profile-banner-top">
          <button type="button" className="btn btn-secondary" onClick={onBack}>
            Back (Esc)
          </button>
          <div className="profile-banner-actions">
            <button
              type="button"
              className="btn btn-secondary"
              onClick={() => void handlePickBanner()}
            >
              Change banner
            </button>
            <button
              type="button"
              className="icon-btn"
              onClick={onOpenSettings}
              aria-label="Open settings"
              title="Settings"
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
          </div>
        </div>
      </div>

      <div className="profile-content">
        <section className="profile-identity">
          <div className="profile-avatar-wrap">
            {profile.avatarDataUrl ? (
              <img
                src={profile.avatarDataUrl}
                alt={profile.gamertag}
                className="profile-avatar-img"
              />
            ) : (
              <div className="profile-avatar-fallback">{avatarInitials}</div>
            )}
            <button
              type="button"
              className="profile-avatar-edit"
              onClick={() => void handlePickAvatar()}
              aria-label="Change avatar picture"
              title="Change avatar picture"
            >
              <svg width="14" height="14" viewBox="0 0 24 24" fill="none" aria-hidden="true">
                <path
                  d="M12 20h9M16.5 3.5a2.1 2.1 0 1 1 3 3L7 19l-4 1 1-4 12.5-12.5Z"
                  stroke="currentColor"
                  strokeWidth="2"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                />
              </svg>
            </button>
            <span
              className={`profile-presence-dot ${profile.presence === 'offline' ? 'offline' : 'online'}`}
              title={profile.presence === 'offline' ? 'Appear offline' : 'Online'}
            />
          </div>

          <div className="profile-id-meta">
            <div className="profile-name-row">
              <h1 className="profile-gamertag">{profile.gamertag}</h1>
              <span className="profile-tag-num">#{profile.tagNumber}</span>
            </div>
            <p className="profile-handle-line">
              {profile.handle || user?.email || 'Local profile'}
              {' · '}
              {profile.presence === 'offline'
                ? 'Appear offline'
                : runningGame
                  ? `Playing ${runningGame.name}`
                  : 'Home'}
            </p>
            <div className="social-links-row">
              {profile.socialLinks.map((link) => (
                <button
                  key={link.platform}
                  type="button"
                  className="social-icon-btn"
                  onClick={() => void window.api?.openSocialUrl(link.url)}
                  title={`${link.label}: ${link.url}`}
                  aria-label={`Open ${link.label}`}
                >
                  <SocialGlyph platform={link.platform} />
                </button>
              ))}
              <button
                type="button"
                className="social-icon-btn add"
                onClick={() => setEditing(true)}
                title="Add or edit linked gaming accounts"
                aria-label="Edit linked accounts"
              >
                +
              </button>
            </div>
          </div>

          <div className="profile-gamerscore-box">
            <span className="gamerscore-badge">G</span>
            <div>
              <strong className="gamerscore-val">{achievements?.earnedPoints ?? 0}</strong>
              <span className="gamerscore-sub">
                / {achievements?.totalPoints ?? 0}G · {achievements?.unlockedCount ?? 0}/
                {achievements?.totalCount ?? 0}
              </span>
            </div>
          </div>
        </section>

        <div className="profile-action-row">
          <button
            type="button"
            className={`presence-pill-btn ${profile.presence === 'offline' ? 'is-offline' : ''}`}
            onClick={() => void handleTogglePresence()}
          >
            {profile.presence === 'offline' ? 'APPEAR ONLINE' : 'APPEAR OFFLINE'}
          </button>
          <button
            type="button"
            className="btn btn-secondary"
            onClick={() => {
              setGamertag(profile.gamertag)
              setTagNumber(profile.tagNumber)
              setHandle(profile.handle)
              setBio(profile.bio)
              setClubsText(profile.clubs.join('\n'))
              setSocialLinks(profile.socialLinks)
              setEditing((prev) => !prev)
            }}
          >
            {editing ? 'Close editor' : 'Edit profile'}
          </button>
          <button
            type="button"
            className="btn btn-secondary"
            disabled={syncing}
            onClick={() => void (user ? handleSyncCloud() : onOpenAccountModal())}
          >
            {user ? (syncing ? 'Syncing...' : 'Sync cloud') : 'Sign in / Google'}
          </button>
        </div>

        {errorMsg && (
          <div className="error-banner" role="alert">
            <span>{errorMsg}</span>
          </div>
        )}
        {statusMsg && <div className="ok-box">{statusMsg}</div>}

        {editing && (
          <form className="hub-card profile-edit-card" onSubmit={(e) => void handleSaveProfile(e)}>
            <h2 className="hub-card-title">Edit profile &amp; linked accounts</h2>
            <div className="profile-edit-grid">
              <label className="sheet-row">
                <span className="sheet-label">Gamertag</span>
                <input
                  type="text"
                  className="sheet-input"
                  maxLength={32}
                  value={gamertag}
                  onChange={(e) => setGamertag(e.target.value)}
                />
              </label>
              <label className="sheet-row">
                <span className="sheet-label">Tag number</span>
                <input
                  type="text"
                  className="sheet-input"
                  maxLength={6}
                  value={tagNumber}
                  onChange={(e) => setTagNumber(e.target.value)}
                />
              </label>
              <label className="sheet-row">
                <span className="sheet-label">Sub-handle</span>
                <input
                  type="text"
                  className="sheet-input"
                  maxLength={40}
                  value={handle}
                  onChange={(e) => setHandle(e.target.value)}
                  placeholder="Optional display handle"
                />
              </label>
            </div>

            <div className="hub-grid" style={{ marginTop: 12 }}>
              <label className="sheet-row">
                <span className="sheet-label">Bio (max 600 chars)</span>
                <textarea
                  className="sheet-input sheet-textarea"
                  rows={4}
                  maxLength={600}
                  value={bio}
                  onChange={(e) => setBio(e.target.value)}
                  placeholder="Share what you play, favorite genres, or invite friends..."
                />
              </label>
              <label className="sheet-row">
                <span className="sheet-label">Clubs, clans &amp; groups (one per line)</span>
                <textarea
                  className="sheet-input sheet-textarea"
                  rows={4}
                  value={clubsText}
                  onChange={(e) => setClubsText(e.target.value)}
                  placeholder={'Xbox Club: ...\nSquad: ...'}
                />
              </label>
            </div>

            <div className="sheet-row" style={{ marginTop: 12 }}>
              <span className="sheet-label">Linked gaming accounts</span>
              <div className="social-builder-row">
                <select
                  className="library-select"
                  value={newPlatform}
                  onChange={(e) => setNewPlatform(e.target.value as SocialPlatform)}
                >
                  {Object.entries(PLATFORM_LABELS).map(([val, label]) => (
                    <option key={val} value={val}>
                      {label}
                    </option>
                  ))}
                </select>
                <input
                  type="url"
                  className="sheet-input"
                  value={newSocialUrl}
                  onChange={(e) => setNewSocialUrl(e.target.value)}
                  placeholder="https://steamcommunity.com/id/..."
                />
                <button type="button" className="btn btn-secondary" onClick={handleAddSocialLink}>
                  Add link
                </button>
              </div>
              {socialLinks.length > 0 && (
                <div className="tag-chips" style={{ marginTop: 8 }}>
                  {socialLinks.map((item) => (
                    <span key={item.platform} className="tag-chip">
                      {item.label}
                      <button
                        type="button"
                        className="chip-remove-btn"
                        aria-label={`Remove ${item.label}`}
                        onClick={() =>
                          setSocialLinks((prev) => prev.filter((x) => x.platform !== item.platform))
                        }
                      >
                        ×
                      </button>
                    </span>
                  ))}
                </div>
              )}
            </div>

            <div className="action-row" style={{ marginTop: 14 }}>
              <button type="submit" className="btn btn-primary" disabled={saving}>
                {saving ? 'Saving...' : 'Save profile'}
              </button>
              <button type="button" className="btn btn-secondary" onClick={() => setEditing(false)}>
                Cancel
              </button>
            </div>
          </form>
        )}

        <nav className="profile-tabs" aria-label="Profile sections">
          <button
            type="button"
            className={`profile-tab-btn ${tab === 'about' ? 'active' : ''}`}
            onClick={() => setTab('about')}
          >
            ABOUT
          </button>
          <button
            type="button"
            className={`profile-tab-btn ${tab === 'achievements' ? 'active' : ''}`}
            onClick={() => setTab('achievements')}
          >
            ACHIEVEMENTS ({achievements?.unlockedCount ?? 0}/{achievements?.totalCount ?? 0})
          </button>
          <button
            type="button"
            className={`profile-tab-btn ${tab === 'account' ? 'active' : ''}`}
            onClick={() => setTab('account')}
          >
            ACCOUNT &amp; CLOUD
          </button>
        </nav>

        {tab === 'about' ? (
          <div className="profile-about-stack">
            <section className="profile-section">
              <h2 className="profile-section-title">Recently playing</h2>
              {recentGames.length === 0 ? (
                <p className="state-copy">
                  Add games to your library to populate your recent showcase.
                </p>
              ) : (
                <div className="recent-strip">
                  {recentGames.map((g) => (
                    <button
                      key={g.id}
                      type="button"
                      className="recent-cover-card"
                      onClick={() => onSelectGame(g.id)}
                      title={g.name}
                    >
                      {g.cover ? (
                        <img src={g.cover} alt={g.name} draggable={false} />
                      ) : (
                        <div className="recent-cover-fallback">{g.name}</div>
                      )}
                      <span className="recent-cover-label">{g.name}</span>
                    </button>
                  ))}
                </div>
              )}
            </section>

            <section className="profile-section hub-card">
              <h2 className="profile-section-title">Bio</h2>
              {profile.bio.trim() ? (
                <p className="profile-bio-text">{profile.bio}</p>
              ) : (
                <p className="state-copy">
                  No bio yet — click Edit profile above to share what you play and link your
                  socials.
                </p>
              )}

              {profile.clubs.length > 0 && (
                <div className="profile-clubs-block">
                  <h3>Clubs &amp; Groups</h3>
                  <ul className="profile-clubs-list">
                    {profile.clubs.map((club, idx) => (
                      <li key={`${club}-${idx}`}>{club}</li>
                    ))}
                  </ul>
                </div>
              )}
            </section>
          </div>
        ) : tab === 'achievements' ? (
          <div className="profile-ach-stack">
            <section className="hub-card ach-progress-card">
              <div className="ach-progress-head">
                <div>
                  <span className="sheet-label">Total Gamerscore</span>
                  <div className="ach-score-headline">
                    <span className="gamerscore-badge">G</span>
                    <strong>{achievements?.earnedPoints ?? 0}</strong>
                    <span className="option-hint">
                      / {achievements?.totalPoints ?? 0}G ({achPct}%)
                    </span>
                  </div>
                </div>
                <button
                  type="button"
                  className="btn btn-primary"
                  onClick={() => setShowGoalForm((prev) => !prev)}
                >
                  {showGoalForm ? 'Cancel goal' : '+ Add personal goal'}
                </button>
              </div>
              <div className="stats-bar-track" style={{ marginTop: 10 }}>
                <div
                  className="stats-bar-fill"
                  style={{ width: `${achPct}%`, background: '#34d399' }}
                />
              </div>
            </section>

            {showGoalForm && (
              <form className="hub-card" onSubmit={(e) => void handleCreateGoal(e)}>
                <h3 className="hub-card-title">Create custom achievement / goal</h3>
                <div className="profile-edit-grid">
                  <label className="sheet-row">
                    <span className="sheet-label">Title</span>
                    <input
                      type="text"
                      className="sheet-input"
                      value={goalTitle}
                      onChange={(e) => setGoalTitle(e.target.value)}
                      placeholder="Finish Black Flag 100%"
                    />
                  </label>
                  <label className="sheet-row">
                    <span className="sheet-label">Game (optional)</span>
                    <select
                      className="library-select"
                      style={{ height: 42 }}
                      value={goalGameId}
                      onChange={(e) => setGoalGameId(e.target.value)}
                    >
                      <option value="">General goal</option>
                      {games.map((g) => (
                        <option key={g.id} value={g.id}>
                          {g.name}
                        </option>
                      ))}
                    </select>
                  </label>
                  <label className="sheet-row">
                    <span className="sheet-label">Gamerscore (5–200)</span>
                    <input
                      type="number"
                      min={5}
                      max={200}
                      step={5}
                      className="sheet-input"
                      value={goalPoints}
                      onChange={(e) => setGoalPoints(e.target.value)}
                    />
                  </label>
                </div>
                <label className="sheet-row" style={{ marginTop: 10 }}>
                  <span className="sheet-label">Description (optional)</span>
                  <input
                    type="text"
                    className="sheet-input"
                    value={goalDesc}
                    onChange={(e) => setGoalDesc(e.target.value)}
                    placeholder="Capture all legendary ships and complete main sequence"
                  />
                </label>
                <div className="action-row" style={{ marginTop: 12 }}>
                  <button type="submit" className="btn btn-primary">
                    Save goal
                  </button>
                </div>
              </form>
            )}

            <div className="library-filter-pills">
              {(
                [
                  ['all', 'All'],
                  ['unlocked', 'Unlocked'],
                  ['locked', 'Locked'],
                  ['game', 'Game'],
                  ['milestone', 'Milestones'],
                  ['custom', 'Custom']
                ] as [AchFilter, string][]
              ).map(([key, label]) => (
                <button
                  key={key}
                  type="button"
                  className={`seg-btn ${achFilter === key ? 'active' : ''}`}
                  onClick={() => setAchFilter(key)}
                >
                  {label}
                </button>
              ))}
            </div>

            {filteredAchievements.length === 0 ? (
              <div className="hub-card">
                <p className="state-copy">
                  {achFilter === 'game'
                    ? 'No local in-game achievement schema found yet. Add custom goals above or unlock Launcher Milestones as you play!'
                    : 'No achievements match this filter.'}
                </p>
              </div>
            ) : (
              <div className="ach-grid">
                {filteredAchievements.map((ach) => (
                  <article
                    key={ach.id}
                    className={`ach-card ${ach.unlocked ? 'unlocked' : 'locked'}`}
                  >
                    <div className="ach-icon-box">
                      {ach.icon ? (
                        <img src={ach.icon} alt="" draggable={false} />
                      ) : (
                        <span className="ach-trophy" aria-hidden="true">
                          G
                        </span>
                      )}
                    </div>
                    <div className="ach-body">
                      <div className="ach-top-row">
                        <h3 className="ach-title">{ach.title}</h3>
                        <span className="ach-points">+{ach.points}G</span>
                      </div>
                      {(ach.gameName || ach.category !== 'milestone') && (
                        <span className="ach-game-tag">
                          {ach.gameName ?? (ach.category === 'custom' ? 'Personal Goal' : 'Game')}
                        </span>
                      )}
                      {ach.description && <p className="ach-desc">{ach.description}</p>}
                      {typeof ach.progress === 'number' && !ach.unlocked && (
                        <div className="ach-mini-progress">
                          <div className="stats-bar-track">
                            <div
                              className="stats-bar-fill"
                              style={{ width: `${ach.progress}%`, background: '#3b82f6' }}
                            />
                          </div>
                          {ach.progressLabel && (
                            <span className="option-hint">{ach.progressLabel}</span>
                          )}
                        </div>
                      )}
                      <div className="ach-foot-row">
                        <span className="option-hint">
                          {ach.unlocked
                            ? `Unlocked ${formatUnlockDate(ach.unlockedAt) || ''}`.trim()
                            : 'Locked'}
                        </span>
                        {ach.category === 'custom' && (
                          <div className="ach-custom-actions">
                            <button
                              type="button"
                              className="inline-link"
                              onClick={() => void handleToggleGoal(ach.id)}
                            >
                              {ach.unlocked ? 'Undo' : 'Complete'}
                            </button>
                            <button
                              type="button"
                              className="inline-link"
                              onClick={() => void handleDeleteGoal(ach.id)}
                            >
                              Delete
                            </button>
                          </div>
                        )}
                      </div>
                    </div>
                  </article>
                ))}
              </div>
            )}
          </div>
        ) : (
          <section className="hub-card">
            <h2 className="hub-card-title">Cloud &amp; Account</h2>
            <div className="profile-info-card">
              <div className="profile-info-row">
                <span className="sheet-label">Status</span>
                <span>{user ? `Signed in as ${user.email}` : 'Not signed in'}</span>
              </div>
              <div className="profile-info-row">
                <span className="sheet-label">Firebase project</span>
                <span className="option-hint">sky-launcher-q847</span>
              </div>
            </div>
            <div className="action-row" style={{ marginTop: 14 }}>
              {user ? (
                <>
                  <button
                    type="button"
                    className="btn btn-primary"
                    disabled={syncing}
                    onClick={() => void handleSyncCloud()}
                  >
                    {syncing ? 'Syncing...' : 'Sync profile & Gamerscore now'}
                  </button>
                  <button
                    type="button"
                    className="btn btn-secondary"
                    disabled={syncing}
                    onClick={() => void handleRestoreCloud()}
                  >
                    Restore from cloud
                  </button>
                  <button type="button" className="btn btn-secondary" onClick={onOpenAccountModal}>
                    Manage account
                  </button>
                </>
              ) : (
                <button type="button" className="btn btn-primary" onClick={onOpenAccountModal}>
                  Sign in / Continue with Google
                </button>
              )}
            </div>
          </section>
        )}
      </div>
    </main>
  )
}
