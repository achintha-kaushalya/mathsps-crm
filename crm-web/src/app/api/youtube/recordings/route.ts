import { requireAuth, apiSuccess, apiError } from '@/lib/api/guard'
import { getValidYouTubeAccessToken } from '@/lib/youtube/oauth'

export const dynamic = 'force-dynamic'

interface YouTubeVideoItem {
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
  privacyStatus: 'public' | 'unlisted' | 'private'
  actualStartTime?: string | null
  actualEndTime?: string | null
  scheduledStartTime?: string | null
}

// Simple 60s server-side cache per mode+pageToken to protect YouTube API quota
const cacheMap = new Map<string, { timestamp: number; payload: any }>()
const CACHE_TTL_MS = 60 * 1000

function formatIsoDuration(iso?: string): string {
  if (!iso) return ''
  const match = iso.match(/PT(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?/)
  if (!match) return ''
  const h = parseInt(match[1] || '0', 10)
  const m = parseInt(match[2] || '0', 10)
  const s = parseInt(match[3] || '0', 10)
  if (h > 0) {
    return `${h}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`
  }
  return `${m}:${String(s).padStart(2, '0')}`
}

export async function GET(request: Request) {
  try {
    const authResult = await requireAuth(request)
    if ('errorResponse' in authResult) return authResult.errorResponse
    const { auth } = authResult

    const apiKey = process.env.YOUTUBE_API_KEY
    const channelId = process.env.YOUTUBE_CHANNEL_ID
    const oauthConfigured = Boolean(process.env.GOOGLE_CLIENT_ID && process.env.GOOGLE_CLIENT_SECRET)
    const isAdmin = auth.isAdmin || auth.role === 'owner'

    // Check if YouTube OAuth is connected (required for Unlisted & Private live recordings)
    const accessToken = await getValidYouTubeAccessToken(auth.supabaseAdmin)
    const oauthConnected = Boolean(accessToken)

    if (!oauthConnected && (!apiKey || !channelId)) {
      return apiError(
        'YouTube integration is not configured on the server. Please set YOUTUBE_API_KEY and YOUTUBE_CHANNEL_ID in environment variables.',
        500
      )
    }

    const url = new URL(request.url)
    const pageToken = url.searchParams.get('pageToken') || ''
    const forceRefresh = url.searchParams.get('refresh') === '1'
    const cacheKey = `${oauthConnected ? 'oauth' : 'key'}:${channelId || 'mine'}:${pageToken || 'first'}`

    if (!forceRefresh) {
      const cached = cacheMap.get(cacheKey)
      if (cached && Date.now() - cached.timestamp < CACHE_TTL_MS) {
        return apiSuccess({ ...cached.payload, oauthConnected, oauthConfigured, isAdmin, cached: true })
      }
    }

    const authHeaders: Record<string, string> = accessToken
      ? { Authorization: `Bearer ${accessToken}` }
      : {}

    // 1. Resolve Uploads Playlist ID
    let uploadsPlaylistId = !oauthConnected && channelId?.startsWith('UC') ? `UU${channelId.slice(2)}` : ''
    let channelTitle = 'Prabuddha Sampath'

    if (!uploadsPlaylistId) {
      const chParams = new URLSearchParams({ part: 'contentDetails,snippet' })
      if (oauthConnected) {
        chParams.set('mine', 'true')
      } else if (channelId) {
        chParams.set('id', channelId)
        if (apiKey) chParams.set('key', apiKey)
      }

      const chRes = await fetch(
        `https://www.googleapis.com/youtube/v3/channels?${chParams.toString()}`,
        { headers: authHeaders, cache: 'no-store' }
      )
      const chData = await chRes.json()
      if (!chRes.ok || !chData.items?.length) {
        return apiError(chData?.error?.message || 'Failed to resolve YouTube channel.', 502)
      }
      uploadsPlaylistId = chData.items[0]?.contentDetails?.relatedPlaylists?.uploads
      channelTitle = chData.items[0]?.snippet?.title || channelTitle
    }

    // 2. Fetch up to 50 recent items from the channel's uploads playlist (1 quota unit)
    const plParams = new URLSearchParams({
      part: 'snippet,contentDetails,status',
      playlistId: uploadsPlaylistId,
      maxResults: '50',
    })
    if (!oauthConnected && apiKey) plParams.set('key', apiKey)
    if (pageToken) plParams.set('pageToken', pageToken)

    const plRes = await fetch(
      `https://www.googleapis.com/youtube/v3/playlistItems?${plParams.toString()}`,
      { headers: authHeaders, cache: 'no-store' }
    )
    const plData = await plRes.json()

    if (!plRes.ok) {
      return apiError(plData?.error?.message || 'Failed to fetch YouTube playlist items.', 502)
    }

    const playlistItems = plData.items || []
    if (playlistItems.length > 0 && playlistItems[0]?.snippet?.channelTitle) {
      channelTitle = playlistItems[0].snippet.channelTitle
    }

    const videoIdSet = new Set<string>()
    for (const item of playlistItems) {
      const id = item.contentDetails?.videoId || item.snippet?.resourceId?.videoId
      if (id) videoIdSet.add(id)
    }

    // 2b. If OAuth is connected, also query liveBroadcasts?mine=true on page 1 so active/unlisted/private streams never get missed
    if (oauthConnected && !pageToken) {
      try {
        const lbRes = await fetch(
          'https://www.googleapis.com/youtube/v3/liveBroadcasts?part=id,snippet,status&mine=true&maxResults=50',
          { headers: authHeaders, cache: 'no-store' }
        )
        if (lbRes.ok) {
          const lbData = await lbRes.json()
          for (const b of lbData.items || []) {
            if (b.id) videoIdSet.add(b.id)
          }
        }
      } catch (e) {
        console.warn('liveBroadcasts fetch warning:', e)
      }
    }

    const allVideoIds = Array.from(videoIdSet)

    // 3. Hydrate full video metadata (duration, liveStreamingDetails, statistics, status) in chunks of 50
    const videoDetailsMap = new Map<string, any>()
    for (let i = 0; i < allVideoIds.length; i += 50) {
      const chunk = allVideoIds.slice(i, i + 50)
      const vidParams = new URLSearchParams({
        part: 'snippet,contentDetails,liveStreamingDetails,statistics,status',
        id: chunk.join(','),
      })
      if (!oauthConnected && apiKey) vidParams.set('key', apiKey)

      const vidRes = await fetch(
        `https://www.googleapis.com/youtube/v3/videos?${vidParams.toString()}`,
        { headers: authHeaders, cache: 'no-store' }
      )
      const vidData = await vidRes.json()
      if (vidRes.ok && Array.isArray(vidData.items)) {
        for (const v of vidData.items) {
          videoDetailsMap.set(v.id, v)
        }
      }
    }

    const videos: YouTubeVideoItem[] = allVideoIds
      .map((videoId) => {
        const full = videoDetailsMap.get(videoId)
        if (!full) return null

        const snippet = full.snippet || {}
        const liveDetails = full.liveStreamingDetails || null
        const broadcastStatus = (snippet.liveBroadcastContent || 'none') as 'live' | 'upcoming' | 'none'
        const privacyStatus = (full.status?.privacyStatus || 'public') as 'public' | 'unlisted' | 'private'
        const thumbs = snippet.thumbnails || {}
        const thumbnail =
          thumbs.medium?.url || thumbs.high?.url || thumbs.default?.url || `https://i.ytimg.com/vi/${videoId}/mqdefault.jpg`

        return {
          id: videoId,
          title: snippet.title || 'Untitled Video',
          description: snippet.description || '',
          thumbnail,
          publishedAt: liveDetails?.actualStartTime || snippet.publishedAt || '',
          url: `https://www.youtube.com/watch?v=${videoId}`,
          duration: formatIsoDuration(full?.contentDetails?.duration),
          viewCount: parseInt(full?.statistics?.viewCount || '0', 10) || 0,
          liveBroadcastContent: broadcastStatus,
          isLiveRecording: Boolean(liveDetails) || broadcastStatus === 'live' || broadcastStatus === 'upcoming',
          privacyStatus,
          actualStartTime: liveDetails?.actualStartTime || null,
          actualEndTime: liveDetails?.actualEndTime || null,
          scheduledStartTime: liveDetails?.scheduledStartTime || null,
        } satisfies YouTubeVideoItem
      })
      .filter(Boolean) as YouTubeVideoItem[]

    // Sort: Currently Live first, then Upcoming, then newest recordings/uploads
    videos.sort((a, b) => {
      const rank = (v: YouTubeVideoItem) =>
        v.liveBroadcastContent === 'live' ? 0 : v.liveBroadcastContent === 'upcoming' ? 1 : 2
      const diff = rank(a) - rank(b)
      if (diff !== 0) return diff
      return new Date(b.publishedAt).getTime() - new Date(a.publishedAt).getTime()
    })

    const payload = {
      channelId: channelId || 'mine',
      channelTitle,
      videos,
      nextPageToken: plData.nextPageToken || null,
      liveCount: videos.filter((v) => v.liveBroadcastContent === 'live').length,
      recordingCount: videos.filter((v) => v.isLiveRecording).length,
    }

    cacheMap.set(cacheKey, { timestamp: Date.now(), payload })

    return apiSuccess({ ...payload, oauthConnected, oauthConfigured, isAdmin, cached: false })
  } catch (err: any) {
    console.error('YouTube recordings API error:', err)
    return apiError(err.message || 'Internal server error fetching YouTube recordings', 500)
  }
}
