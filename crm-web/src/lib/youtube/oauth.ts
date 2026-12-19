import { SupabaseClient } from '@supabase/supabase-js'

export interface YouTubeOAuthTokens {
  access_token: string
  refresh_token: string
  expiry_date: number // ms timestamp
  connected_at: string
  connected_by?: string
}

async function getAdminMemberRecord(supabaseAdmin: SupabaseClient) {
  let { data: adminRecord } = await supabaseAdmin
    .from('members')
    .select('id, notes')
    .eq('name', 'Admin User')
    .maybeSingle()

  if (!adminRecord) {
    const res = await supabaseAdmin
      .from('members')
      .select('id, notes')
      .eq('email', 'admin@mathsps.com')
      .maybeSingle()
    adminRecord = res.data
  }

  if (!adminRecord) {
    const res = await supabaseAdmin
      .from('members')
      .select('id, notes')
      .in('role', ['admin', 'owner'])
      .limit(1)
      .maybeSingle()
    adminRecord = res.data
  }

  return adminRecord
}

export async function getStoredYouTubeOAuth(
  supabaseAdmin: SupabaseClient
): Promise<YouTubeOAuthTokens | null> {
  const adminRecord = await getAdminMemberRecord(supabaseAdmin)
  if (!adminRecord?.notes) return null
  try {
    const parsed = JSON.parse(adminRecord.notes)
    return parsed.youtube_oauth || null
  } catch {
    return null
  }
}

export async function saveYouTubeOAuth(
  supabaseAdmin: SupabaseClient,
  tokens: YouTubeOAuthTokens | null
): Promise<void> {
  const adminRecord = await getAdminMemberRecord(supabaseAdmin)
  if (!adminRecord) throw new Error('Admin member record not found to store YouTube OAuth tokens.')

  let existingNotes: Record<string, any> = {}
  try {
    if (adminRecord.notes) existingNotes = JSON.parse(adminRecord.notes)
  } catch {}

  if (tokens) {
    existingNotes.youtube_oauth = tokens
  } else {
    delete existingNotes.youtube_oauth
  }

  const { error } = await supabaseAdmin
    .from('members')
    .update({ notes: JSON.stringify(existingNotes) })
    .eq('id', adminRecord.id)

  if (error) throw error
}

export async function getValidYouTubeAccessToken(
  supabaseAdmin: SupabaseClient
): Promise<string | null> {
  const clientId = process.env.GOOGLE_CLIENT_ID
  const clientSecret = process.env.GOOGLE_CLIENT_SECRET
  if (!clientId || !clientSecret) return null

  const stored = await getStoredYouTubeOAuth(supabaseAdmin)
  if (!stored?.refresh_token) return null

  // If access token is still valid for at least 2 minutes, reuse it
  if (stored.access_token && stored.expiry_date && Date.now() < stored.expiry_date - 120_000) {
    return stored.access_token
  }

  // Refresh the access token
  const res = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      client_id: clientId,
      client_secret: clientSecret,
      refresh_token: stored.refresh_token,
      grant_type: 'refresh_token',
    }),
    cache: 'no-store',
  })

  const data = await res.json()
  if (!res.ok || !data.access_token) {
    console.error('Failed to refresh YouTube OAuth access token:', data)
    return null
  }

  const updated: YouTubeOAuthTokens = {
    ...stored,
    access_token: data.access_token,
    expiry_date: Date.now() + (data.expires_in || 3600) * 1000,
  }
  await saveYouTubeOAuth(supabaseAdmin, updated)
  return updated.access_token
}
