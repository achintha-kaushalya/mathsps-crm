import { NextResponse } from 'next/server'
import { requireAuth } from '@/lib/api/guard'
import { saveYouTubeOAuth } from '@/lib/youtube/oauth'

export const dynamic = 'force-dynamic'

export async function GET(request: Request) {
  const url = new URL(request.url)
  const origin = url.origin
  const code = url.searchParams.get('code')
  const oauthError = url.searchParams.get('error')

  if (oauthError) {
    return NextResponse.redirect(`${origin}/dashboard?youtube_error=${encodeURIComponent(oauthError)}`)
  }

  if (!code) {
    return NextResponse.redirect(`${origin}/dashboard?youtube_error=missing_code`)
  }

  const authResult = await requireAuth(request, ['admin', 'owner'])
  if ('errorResponse' in authResult) {
    return NextResponse.redirect(`${origin}/login`)
  }
  const { auth } = authResult

  const clientId = process.env.GOOGLE_CLIENT_ID
  const clientSecret = process.env.GOOGLE_CLIENT_SECRET
  if (!clientId || !clientSecret) {
    return NextResponse.redirect(`${origin}/dashboard?youtube_error=missing_oauth_env`)
  }

  try {
    const redirectUri = `${origin}/api/youtube/oauth/callback`
    const tokenRes = await fetch('https://oauth2.googleapis.com/token', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        code,
        client_id: clientId,
        client_secret: clientSecret,
        redirect_uri: redirectUri,
        grant_type: 'authorization_code',
      }),
      cache: 'no-store',
    })

    const tokenData = await tokenRes.json()
    if (!tokenRes.ok || !tokenData.access_token || !tokenData.refresh_token) {
      const msg = tokenData.error_description || tokenData.error || 'token_exchange_failed'
      return NextResponse.redirect(`${origin}/dashboard?youtube_error=${encodeURIComponent(msg)}`)
    }

    await saveYouTubeOAuth(auth.supabaseAdmin, {
      access_token: tokenData.access_token,
      refresh_token: tokenData.refresh_token,
      expiry_date: Date.now() + (tokenData.expires_in || 3600) * 1000,
      connected_at: new Date().toISOString(),
      connected_by: auth.user.email,
    })

    return NextResponse.redirect(`${origin}/dashboard?youtube=connected`)
  } catch (err: any) {
    console.error('YouTube OAuth callback error:', err)
    return NextResponse.redirect(
      `${origin}/dashboard?youtube_error=${encodeURIComponent(err.message || 'oauth_failed')}`
    )
  }
}
