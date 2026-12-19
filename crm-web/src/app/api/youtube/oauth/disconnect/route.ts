import { requireAuth, apiSuccess, apiError } from '@/lib/api/guard'
import { saveYouTubeOAuth } from '@/lib/youtube/oauth'

export const dynamic = 'force-dynamic'

export async function POST(request: Request) {
  try {
    const authResult = await requireAuth(request, ['admin', 'owner'])
    if ('errorResponse' in authResult) return authResult.errorResponse
    const { auth } = authResult

    await saveYouTubeOAuth(auth.supabaseAdmin, null)
    return apiSuccess({ disconnected: true })
  } catch (err: any) {
    return apiError(err.message || 'Failed to disconnect YouTube OAuth', 500)
  }
}
