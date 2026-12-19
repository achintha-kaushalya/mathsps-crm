'use client'

import { useState, useEffect, useMemo } from 'react'
import {
  X,
  RefreshCw,
  Search,
  Play,
  ExternalLink,
  Copy,
  Check,
  Radio,
  Video,
  Clock,
  Eye,
  AlertCircle,
  Lock,
  Globe,
  EyeOff,
  Link2,
} from 'lucide-react'

export interface YouTubeVideo {
  id: string
  title: string
  description: string
  thumbnail: string
  publishedAt: string
  url: string
  duration: string
  viewCount: number
  liveBroadcastContent: 'live' | 'upcoming' | 'none'
  isLiveRecording: boolean
  privacyStatus?: 'public' | 'unlisted' | 'private'
}

interface YouTubeLiveModalProps {
  isOpen: boolean
  onClose: () => void
  onLiveCountChange?: (count: number) => void
}

export default function YouTubeLiveModal({ isOpen, onClose, onLiveCountChange }: YouTubeLiveModalProps) {
  const [videos, setVideos] = useState<YouTubeVideo[]>([])
  const [channelTitle, setChannelTitle] = useState('Prabuddha Sampath')
  const [loading, setLoading] = useState(false)
  const [loadingMore, setLoadingMore] = useState(false)
  const [error, setError] = useState('')
  const [nextPageToken, setNextPageToken] = useState<string | null>(null)
  const [filterMode, setFilterMode] = useState<'live_recordings' | 'all'>('live_recordings')
  const [privacyFilter, setPrivacyFilter] = useState<'all' | 'public' | 'unlisted' | 'private'>('all')
  const [oauthConnected, setOauthConnected] = useState(false)
  const [oauthConfigured, setOauthConfigured] = useState(false)
  const [isAdmin, setIsAdmin] = useState(false)
  const [disconnecting, setDisconnecting] = useState(false)
  const [searchQuery, setSearchQuery] = useState('')
  const [selectedVideo, setSelectedVideo] = useState<YouTubeVideo | null>(null)
  const [copiedId, setCopiedId] = useState<string | null>(null)

  async function fetchRecordings(opts?: { refresh?: boolean; pageToken?: string }) {
    const isMore = Boolean(opts?.pageToken)
    if (isMore) setLoadingMore(true)
    else setLoading(true)
    setError('')

    try {
      const params = new URLSearchParams()
      if (opts?.refresh) params.set('refresh', '1')
      if (opts?.pageToken) params.set('pageToken', opts.pageToken)

      const res = await fetch(`/api/youtube/recordings?${params.toString()}`, { cache: 'no-store' })
      const json = await res.json()

      if (!res.ok) {
        throw new Error(json.error || 'Failed to fetch YouTube recordings')
      }

      const data = json.data || {}
      const incoming: YouTubeVideo[] = data.videos || []

      if (data.channelTitle) setChannelTitle(data.channelTitle)
      setNextPageToken(data.nextPageToken || null)
      setOauthConnected(Boolean(data.oauthConnected))
      setOauthConfigured(Boolean(data.oauthConfigured))
      setIsAdmin(Boolean(data.isAdmin))

      if (isMore) {
        setVideos((prev) => {
          const seen = new Set(prev.map((v) => v.id))
          return [...prev, ...incoming.filter((v) => !seen.has(v.id))]
        })
      } else {
        setVideos(incoming)
        if (onLiveCountChange) {
          onLiveCountChange(data.liveCount || 0)
        }
        // If no live recordings exist in the fetched batch, automatically fall back to 'all' so user sees videos
        const hasLiveOrRecordings = incoming.some((v) => v.isLiveRecording)
        if (!hasLiveOrRecordings && incoming.length > 0) {
          setFilterMode('all')
        }
      }
    } catch (err: any) {
      setError(err.message || 'Unable to load YouTube recordings')
    } finally {
      setLoading(false)
      setLoadingMore(false)
    }
  }

  useEffect(() => {
    if (isOpen) {
      fetchRecordings()
    } else {
      setSelectedVideo(null)
    }
  }, [isOpen])

  useEffect(() => {
    if (!isOpen) return
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [isOpen, onClose])

  async function handleDisconnectOAuth() {
    setDisconnecting(true)
    try {
      const res = await fetch('/api/youtube/oauth/disconnect', { method: 'POST' })
      if (res.ok) {
        await fetchRecordings({ refresh: true })
      }
    } finally {
      setDisconnecting(false)
    }
  }

  const filteredVideos = useMemo(() => {
    let list = videos
    if (filterMode === 'live_recordings') {
      list = list.filter((v) => v.isLiveRecording)
    }
    if (privacyFilter !== 'all') {
      list = list.filter((v) => (v.privacyStatus || 'public') === privacyFilter)
    }
    const q = searchQuery.trim().toLowerCase()
    if (q) {
      list = list.filter(
        (v) => v.title.toLowerCase().includes(q) || v.description.toLowerCase().includes(q)
      )
    }
    return list
  }, [videos, filterMode, privacyFilter, searchQuery])

  const liveRecordingsCount = useMemo(() => videos.filter((v) => v.isLiveRecording).length, [videos])

  function handleCopyLink(video: YouTubeVideo) {
    navigator.clipboard.writeText(video.url)
    setCopiedId(video.id)
    setTimeout(() => setCopiedId((curr) => (curr === video.id ? null : curr)), 2000)
  }

  if (!isOpen) return null

  return (
    <div
      style={{
        position: 'fixed',
        inset: 0,
        background: 'rgba(0, 0, 0, 0.78)',
        backdropFilter: 'blur(8px)',
        WebkitBackdropFilter: 'blur(8px)',
        zIndex: 100000,
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        padding: 16,
      }}
      onClick={onClose}
    >
      <div
        className="glass-card"
        style={{
          width: '100%',
          maxWidth: 960,
          maxHeight: '90vh',
          display: 'flex',
          flexDirection: 'column',
          borderRadius: 16,
          background: 'var(--bg-card)',
          border: '1px solid var(--border)',
          boxShadow: '0 25px 60px -12px rgba(0, 0, 0, 0.55)',
          overflow: 'hidden',
          padding: 0,
        }}
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div
          style={{
            padding: '16px 20px',
            borderBottom: '1px solid var(--border)',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: 12,
            background: 'linear-gradient(90deg, rgba(220, 38, 38, 0.1) 0%, transparent 60%)',
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
            <div
              style={{
                width: 38,
                height: 38,
                borderRadius: 10,
                background: 'linear-gradient(135deg, #dc2626 0%, #ef4444 100%)',
                color: '#ffffff',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                boxShadow: '0 4px 12px rgba(220, 38, 38, 0.35)',
              }}
            >
              <Radio size={20} />
            </div>
            <div>
              <h2 style={{ margin: 0, fontSize: 16.5, fontWeight: 800, color: 'var(--text-primary)' }}>
                YouTube Live &amp; Recordings
              </h2>
              <div style={{ fontSize: 12, color: 'var(--text-muted)' }}>
                Channel: <b style={{ color: 'var(--text-secondary)' }}>{channelTitle}</b> &bull;{' '}
                {liveRecordingsCount} live recording{liveRecordingsCount === 1 ? '' : 's'} / {videos.length} total loaded
              </div>
            </div>
          </div>

          <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <button
              type="button"
              onClick={() => fetchRecordings({ refresh: true })}
              disabled={loading}
              className="btn-secondary"
              style={{ padding: '6px 12px', fontSize: 12, display: 'flex', alignItems: 'center', gap: 6 }}
            >
              <RefreshCw size={13} className={loading ? 'animate-spin' : ''} /> Refresh
            </button>
            <button
              type="button"
              onClick={onClose}
              style={{
                background: 'transparent',
                border: 'none',
                color: 'var(--text-muted)',
                cursor: 'pointer',
                padding: 6,
                borderRadius: 8,
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
              }}
              aria-label="Close YouTube modal"
            >
              <X size={20} />
            </button>
          </div>
        </div>

        {/* Embedded Player (when a video is selected) */}
        {selectedVideo && (
          <div
            style={{
              padding: '16px 20px',
              borderBottom: '1px solid var(--border)',
              background: 'rgba(0, 0, 0, 0.25)',
            }}
          >
            <div
              style={{
                position: 'relative',
                width: '100%',
                paddingTop: '45%',
                borderRadius: 12,
                overflow: 'hidden',
                background: '#000',
                border: '1px solid var(--border)',
              }}
            >
              <iframe
                src={`https://www.youtube-nocookie.com/embed/${selectedVideo.id}?autoplay=1&rel=0`}
                title={selectedVideo.title}
                allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture; web-share"
                allowFullScreen
                style={{
                  position: 'absolute',
                  inset: 0,
                  width: '100%',
                  height: '100%',
                  border: 0,
                }}
              />
            </div>
            <div
              style={{
                marginTop: 12,
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
                flexWrap: 'wrap',
                gap: 10,
              }}
            >
              <div style={{ flex: 1, minWidth: 220 }}>
                <div style={{ fontSize: 14.5, fontWeight: 700, color: 'var(--text-primary)' }}>
                  {selectedVideo.title}
                </div>
                <div style={{ fontSize: 11.5, color: 'var(--text-muted)', marginTop: 2 }}>
                  {selectedVideo.publishedAt
                    ? new Date(selectedVideo.publishedAt).toLocaleString('en-US', {
                        dateStyle: 'medium',
                        timeStyle: 'short',
                      })
                    : ''}
                  {selectedVideo.duration ? ` • ${selectedVideo.duration}` : ''}
                  {selectedVideo.viewCount ? ` • ${selectedVideo.viewCount.toLocaleString()} views` : ''}
                </div>
              </div>
              <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                <button
                  type="button"
                  onClick={() => handleCopyLink(selectedVideo)}
                  className="btn-secondary"
                  style={{ padding: '6px 12px', fontSize: 12, display: 'flex', alignItems: 'center', gap: 5 }}
                >
                  {copiedId === selectedVideo.id ? <Check size={13} color="#34d399" /> : <Copy size={13} />}
                  {copiedId === selectedVideo.id ? 'Copied!' : 'Copy Link'}
                </button>
                <a
                  href={selectedVideo.url}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="btn-secondary"
                  style={{
                    padding: '6px 12px',
                    fontSize: 12,
                    display: 'flex',
                    alignItems: 'center',
                    gap: 5,
                    textDecoration: 'none',
                  }}
                >
                  <ExternalLink size={13} /> Open on YouTube
                </a>
                <button
                  type="button"
                  onClick={() => setSelectedVideo(null)}
                  className="btn-secondary"
                  style={{ padding: '6px 10px', fontSize: 12 }}
                >
                  Hide Player
                </button>
              </div>
            </div>
            {selectedVideo.privacyStatus === 'private' && (
              <div
                style={{
                  marginTop: 10,
                  padding: '8px 12px',
                  borderRadius: 8,
                  background: 'rgba(245, 158, 11, 0.12)',
                  border: '1px solid rgba(245, 158, 11, 0.35)',
                  color: '#fbbf24',
                  fontSize: 11.5,
                  display: 'flex',
                  alignItems: 'center',
                  gap: 6,
                }}
              >
                <Lock size={13} />
                <span>
                  This video is <b>Private</b> on YouTube. To play it in the embed, this browser must be signed into the authorized YouTube Google account (or click <b>Open on YouTube</b>).
                </span>
              </div>
            )}
          </div>
        )}

        {/* OAuth Status & Unlisted/Private Access Bar */}
        <div
          style={{
            padding: '8px 20px',
            borderBottom: '1px solid var(--border)',
            background: oauthConnected ? 'rgba(16, 185, 129, 0.06)' : 'rgba(245, 158, 11, 0.06)',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            flexWrap: 'wrap',
            gap: 8,
            fontSize: 12,
          }}
        >
          {oauthConnected ? (
            <>
              <div style={{ display: 'flex', alignItems: 'center', gap: 6, color: '#34d399', fontWeight: 600 }}>
                <Check size={14} />
                <span>YouTube OAuth Connected — Showing Public, Unlisted &amp; Private videos</span>
              </div>
              {isAdmin && (
                <button
                  type="button"
                  onClick={handleDisconnectOAuth}
                  disabled={disconnecting}
                  className="btn-secondary"
                  style={{ padding: '3px 10px', fontSize: 11 }}
                >
                  {disconnecting ? 'Disconnecting...' : 'Disconnect OAuth'}
                </button>
              )}
            </>
          ) : (
            <>
              <div style={{ display: 'flex', alignItems: 'center', gap: 6, color: 'var(--text-secondary)' }}>
                <Globe size={14} style={{ color: '#f59e0b' }} />
                <span>
                  Currently showing <b>Public</b> videos only. Connect YouTube OAuth to view <b>Unlisted &amp; Private</b> live recordings.
                </span>
              </div>
              {isAdmin && (
                oauthConfigured ? (
                  <a
                    href="/api/youtube/oauth/start"
                    style={{
                      padding: '4px 12px',
                      borderRadius: 7,
                      background: 'linear-gradient(135deg, #dc2626 0%, #ef4444 100%)',
                      color: '#ffffff',
                      fontSize: 11.5,
                      fontWeight: 700,
                      textDecoration: 'none',
                      display: 'inline-flex',
                      alignItems: 'center',
                      gap: 5,
                    }}
                  >
                    <Link2 size={12} /> Connect YouTube (Unlisted &amp; Private)
                  </a>
                ) : (
                  <span style={{ fontSize: 11, color: '#fbbf24', fontWeight: 600 }}>
                    Add GOOGLE_CLIENT_ID &amp; GOOGLE_CLIENT_SECRET in Vercel to enable OAuth
                  </span>
                )
              )}
            </>
          )}
        </div>

        {/* Filter & Search Bar */}
        <div
          style={{
            padding: '12px 20px',
            borderBottom: '1px solid var(--border)',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            flexWrap: 'wrap',
            gap: 10,
          }}
        >
          <div style={{ display: 'flex', gap: 8 }}>
            <button
              type="button"
              onClick={() => setFilterMode('live_recordings')}
              style={{
                padding: '6px 12px',
                borderRadius: 8,
                fontSize: 12,
                fontWeight: 700,
                cursor: 'pointer',
                display: 'flex',
                alignItems: 'center',
                gap: 6,
                border:
                  filterMode === 'live_recordings'
                    ? '1px solid rgba(239, 68, 68, 0.5)'
                    : '1px solid var(--border)',
                background:
                  filterMode === 'live_recordings' ? 'rgba(220, 38, 38, 0.14)' : 'var(--bg-base)',
                color: filterMode === 'live_recordings' ? '#f87171' : 'var(--text-secondary)',
              }}
            >
              <Radio size={13} /> Live Recordings ({liveRecordingsCount})
            </button>
            <button
              type="button"
              onClick={() => setFilterMode('all')}
              style={{
                padding: '6px 12px',
                borderRadius: 8,
                fontSize: 12,
                fontWeight: 700,
                cursor: 'pointer',
                display: 'flex',
                alignItems: 'center',
                gap: 6,
                border:
                  filterMode === 'all' ? '1px solid rgba(59, 130, 246, 0.5)' : '1px solid var(--border)',
                background: filterMode === 'all' ? 'rgba(59, 130, 246, 0.14)' : 'var(--bg-base)',
                color: filterMode === 'all' ? 'var(--accent-blue)' : 'var(--text-secondary)',
              }}
            >
              <Video size={13} /> All Channel Videos ({videos.length})
            </button>

            {oauthConnected && (
              <select
                value={privacyFilter}
                onChange={(e) => setPrivacyFilter(e.target.value as any)}
                className="input-field"
                style={{ height: 32, fontSize: 12, padding: '0 10px', borderRadius: 8 }}
                aria-label="Filter by privacy"
              >
                <option value="all">All Privacy</option>
                <option value="public">Public</option>
                <option value="unlisted">Unlisted</option>
                <option value="private">Private</option>
              </select>
            )}
          </div>

          <div style={{ position: 'relative', minWidth: 220, flex: '1 1 240px', maxWidth: 320 }}>
            <Search
              size={14}
              style={{
                position: 'absolute',
                left: 10,
                top: '50%',
                transform: 'translateY(-50%)',
                color: 'var(--text-muted)',
              }}
            />
            <input
              type="text"
              className="input-field"
              placeholder="Search recording title..."
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              style={{ paddingLeft: 32, height: 34, fontSize: 12.5, width: '100%' }}
            />
          </div>
        </div>

        {/* Video List */}
        <div style={{ flex: 1, overflowY: 'auto', padding: 20 }}>
          {error && (
            <div
              style={{
                padding: '12px 14px',
                borderRadius: 10,
                background: 'rgba(239, 68, 68, 0.12)',
                border: '1px solid rgba(239, 68, 68, 0.35)',
                color: '#f87171',
                fontSize: 12.5,
                marginBottom: 14,
                display: 'flex',
                alignItems: 'center',
                gap: 8,
              }}
            >
              <AlertCircle size={16} />
              <span>{error}</span>
            </div>
          )}

          {loading ? (
            <div style={{ padding: 50, textAlign: 'center', color: 'var(--text-muted)' }}>
              <RefreshCw size={26} className="animate-spin" style={{ color: '#ef4444', margin: '0 auto 10px' }} />
              <div style={{ fontSize: 13 }}>Loading YouTube recordings...</div>
            </div>
          ) : filteredVideos.length === 0 ? (
            <div style={{ padding: 44, textAlign: 'center', color: 'var(--text-muted)' }}>
              <Video size={30} style={{ margin: '0 auto 8px', opacity: 0.4 }} />
              <div style={{ fontSize: 13.5, fontWeight: 600 }}>
                {filterMode === 'live_recordings'
                  ? 'No public live recordings found in this batch.'
                  : 'No matching videos found.'}
              </div>
              {filterMode === 'live_recordings' && videos.length > 0 && (
                <button
                  type="button"
                  onClick={() => setFilterMode('all')}
                  className="btn-secondary"
                  style={{ marginTop: 12, fontSize: 12, padding: '6px 14px' }}
                >
                  View All Channel Videos ({videos.length})
                </button>
              )}
            </div>
          ) : (
            <div
              style={{
                display: 'grid',
                gridTemplateColumns: 'repeat(auto-fill, minmax(260px, 1fr))',
                gap: 14,
              }}
            >
              {filteredVideos.map((video) => {
                const isSelected = selectedVideo?.id === video.id
                const isLive = video.liveBroadcastContent === 'live'
                const isUpcoming = video.liveBroadcastContent === 'upcoming'

                return (
                  <div
                    key={video.id}
                    style={{
                      borderRadius: 12,
                      border: isSelected ? '1px solid #ef4444' : '1px solid var(--border)',
                      background: isSelected ? 'rgba(220, 38, 38, 0.08)' : 'var(--bg-card-hover)',
                      overflow: 'hidden',
                      display: 'flex',
                      flexDirection: 'column',
                      transition: 'transform 0.15s ease, border-color 0.15s ease',
                    }}
                  >
                    {/* Thumbnail */}
                    <div
                      onClick={() => setSelectedVideo(video)}
                      style={{
                        position: 'relative',
                        paddingTop: '56.25%',
                        background: '#0f172a',
                        cursor: 'pointer',
                        overflow: 'hidden',
                      }}
                    >
                      <img
                        src={video.thumbnail}
                        alt={video.title}
                        style={{
                          position: 'absolute',
                          inset: 0,
                          width: '100%',
                          height: '100%',
                          objectFit: 'cover',
                        }}
                      />

                      {/* Status Badge */}
                      {isLive ? (
                        <span
                          style={{
                            position: 'absolute',
                            top: 8,
                            left: 8,
                            background: '#dc2626',
                            color: '#ffffff',
                            fontSize: 10,
                            fontWeight: 800,
                            padding: '2px 7px',
                            borderRadius: 5,
                            letterSpacing: '0.04em',
                          }}
                        >
                          ● LIVE NOW
                        </span>
                      ) : isUpcoming ? (
                        <span
                          style={{
                            position: 'absolute',
                            top: 8,
                            left: 8,
                            background: '#d97706',
                            color: '#ffffff',
                            fontSize: 10,
                            fontWeight: 800,
                            padding: '2px 7px',
                            borderRadius: 5,
                          }}
                        >
                          UPCOMING
                        </span>
                      ) : video.isLiveRecording ? (
                        <span
                          style={{
                            position: 'absolute',
                            top: 8,
                            left: 8,
                            background: 'rgba(220, 38, 38, 0.88)',
                            color: '#ffffff',
                            fontSize: 10,
                            fontWeight: 700,
                            padding: '2px 7px',
                            borderRadius: 5,
                          }}
                        >
                          LIVE REC
                        </span>
                      ) : null}

                      {/* Privacy Badge (top right) */}
                      {video.privacyStatus && video.privacyStatus !== 'public' && (
                        <span
                          style={{
                            position: 'absolute',
                            top: 8,
                            right: 8,
                            background:
                              video.privacyStatus === 'private'
                                ? 'rgba(15, 23, 42, 0.88)'
                                : 'rgba(59, 130, 246, 0.88)',
                            color: '#ffffff',
                            fontSize: 10,
                            fontWeight: 700,
                            padding: '2px 7px',
                            borderRadius: 5,
                            display: 'inline-flex',
                            alignItems: 'center',
                            gap: 4,
                            textTransform: 'uppercase',
                          }}
                        >
                          {video.privacyStatus === 'private' ? <Lock size={10} /> : <EyeOff size={10} />}
                          {video.privacyStatus}
                        </span>
                      )}

                      {/* Duration */}
                      {video.duration && !isLive && (
                        <span
                          style={{
                            position: 'absolute',
                            bottom: 8,
                            right: 8,
                            background: 'rgba(0, 0, 0, 0.8)',
                            color: '#ffffff',
                            fontSize: 10.5,
                            fontWeight: 700,
                            padding: '2px 6px',
                            borderRadius: 4,
                          }}
                        >
                          {video.duration}
                        </span>
                      )}

                      {/* Play overlay */}
                      <div
                        style={{
                          position: 'absolute',
                          inset: 0,
                          display: 'flex',
                          alignItems: 'center',
                          justifyContent: 'center',
                          background: 'rgba(0, 0, 0, 0.2)',
                        }}
                      >
                        <div
                          style={{
                            width: 40,
                            height: 40,
                            borderRadius: '50%',
                            background: 'rgba(220, 38, 38, 0.92)',
                            color: '#ffffff',
                            display: 'flex',
                            alignItems: 'center',
                            justifyContent: 'center',
                            boxShadow: '0 4px 12px rgba(0,0,0,0.4)',
                          }}
                        >
                          <Play size={18} fill="#ffffff" style={{ marginLeft: 2 }} />
                        </div>
                      </div>
                    </div>

                    {/* Metadata & Actions */}
                    <div style={{ padding: 12, flex: 1, display: 'flex', flexDirection: 'column', gap: 8 }}>
                      <div
                        onClick={() => setSelectedVideo(video)}
                        style={{
                          fontSize: 13,
                          fontWeight: 700,
                          color: 'var(--text-primary)',
                          lineHeight: 1.35,
                          cursor: 'pointer',
                          display: '-webkit-box',
                          WebkitLineClamp: 2,
                          WebkitBoxOrient: 'vertical',
                          overflow: 'hidden',
                        }}
                        title={video.title}
                      >
                        {video.title}
                      </div>

                      <div
                        style={{
                          fontSize: 11,
                          color: 'var(--text-muted)',
                          display: 'flex',
                          alignItems: 'center',
                          gap: 10,
                          marginTop: 'auto',
                        }}
                      >
                        <span style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}>
                          <Clock size={11} />
                          {video.publishedAt
                            ? new Date(video.publishedAt).toLocaleDateString('en-US', {
                                month: 'short',
                                day: 'numeric',
                                year: 'numeric',
                              })
                            : '—'}
                        </span>
                        {video.viewCount > 0 && (
                          <span style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}>
                            <Eye size={11} />
                            {video.viewCount.toLocaleString()}
                          </span>
                        )}
                      </div>

                      <div
                        style={{
                          display: 'flex',
                          gap: 6,
                          paddingTop: 8,
                          borderTop: '1px solid var(--border)',
                        }}
                      >
                        <button
                          type="button"
                          onClick={() => setSelectedVideo(video)}
                          style={{
                            flex: 1,
                            padding: '5px 8px',
                            borderRadius: 6,
                            border: 'none',
                            background: '#dc2626',
                            color: '#ffffff',
                            fontSize: 11.5,
                            fontWeight: 700,
                            cursor: 'pointer',
                            display: 'flex',
                            alignItems: 'center',
                            justifyContent: 'center',
                            gap: 4,
                          }}
                        >
                          <Play size={11} fill="#ffffff" /> Watch
                        </button>
                        <button
                          type="button"
                          onClick={() => handleCopyLink(video)}
                          className="btn-secondary"
                          style={{
                            padding: '5px 8px',
                            fontSize: 11.5,
                            display: 'flex',
                            alignItems: 'center',
                            gap: 4,
                          }}
                          title="Copy YouTube link"
                        >
                          {copiedId === video.id ? <Check size={12} color="#34d399" /> : <Copy size={12} />}
                        </button>
                        <a
                          href={video.url}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="btn-secondary"
                          style={{
                            padding: '5px 8px',
                            fontSize: 11.5,
                            display: 'flex',
                            alignItems: 'center',
                            textDecoration: 'none',
                          }}
                          title="Open on YouTube"
                        >
                          <ExternalLink size={12} />
                        </a>
                      </div>
                    </div>
                  </div>
                )
              })}
            </div>
          )}

          {/* Load More */}
          {nextPageToken && !loading && (
            <div style={{ marginTop: 18, textAlign: 'center' }}>
              <button
                type="button"
                onClick={() => fetchRecordings({ pageToken: nextPageToken })}
                disabled={loadingMore}
                className="btn-secondary"
                style={{ padding: '8px 18px', fontSize: 12.5, fontWeight: 600 }}
              >
                {loadingMore ? 'Loading more...' : 'Load Older Recordings'}
              </button>
            </div>
          )}
        </div>
      </div>
    </div>
  )
}
