import { NextResponse } from 'next/server'
import { requireAuth, apiError } from '@/lib/api/guard'

export const dynamic = 'force-dynamic'

export async function GET(request: Request) {
  const authResult = await requireAuth(request, ['admin', 'owner'])
  if ('errorResponse' in authResult) return authResult.errorResponse

  const clientId = process.env.GOOGLE_CLIENT_ID
  if (!clientId) {
    return apiError(
      'GOOGLE_CLIENT_ID is not configured in environment variables. Add GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET first.',
      500
    )
  }

  const origin = new URL(request.url).origin
  const redirectUri = `${origin}/api/youtube/oauth/callback`

  const params = new URLSearchParams({
    client_id: clientId,
    redirect_uri: redirectUri,
    response_type: 'code',
    scope: 'https://www.googleapis.com/auth/youtube.readonly',
    access_type: 'offline',
    prompt: 'consent',
    include_granted_scopes: 'true',
  })

  return NextResponse.redirect(`https://accounts.google.com/o/oauth2/v2/auth?${params.toString()}`)
}
