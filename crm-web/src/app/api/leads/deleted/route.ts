import { NextResponse } from 'next/server'
import { requireAuth, apiSuccess, apiError } from '@/lib/api/guard'

export const dynamic = 'force-dynamic'

export async function GET(request: Request) {
  try {
    const authResult = await requireAuth(request)
    if ('errorResponse' in authResult) return authResult.errorResponse
    const { auth } = authResult

    const isSuperAdmin = auth.isAdmin || auth.role === 'owner'
    const callerName = (auth.member?.name || '').trim().toLowerCase()
    const callerEmail = (auth.user?.email || '').trim().toLowerCase()

    // Query recent lead deletions from audit_logs
    let query = auth.supabaseAdmin
      .from('audit_logs')
      .select('id, action, entity_id, entity_type, user_id, user_email, user_name, old_data, created_at')
      .eq('action', 'LEAD_DELETE')
      .order('created_at', { ascending: false })
      .limit(100)

    const { data: logs, error } = await query

    if (error) {
      console.error('Error fetching deleted leads from audit logs:', error)
      return apiError(error.message, 500)
    }

    let results = logs || []

    // If non-admin staff, filter only leads assigned to them or deleted by them
    if (!isSuperAdmin) {
      results = results.filter(log => {
        const deletedByMe = 
          (log.user_email && log.user_email.trim().toLowerCase() === callerEmail) ||
          (log.user_name && log.user_name.trim().toLowerCase() === callerName)

        const assigned = (log.old_data?.assigned_member || '').trim().toLowerCase()
        const assignedToMe = assigned === callerName || assigned === callerEmail

        return deletedByMe || assignedToMe
      })
    }

    const formatted = results.map(log => ({
      audit_id: log.id,
      lead_id: log.entity_id,
      deleted_by: log.user_name || log.user_email || 'Unknown User',
      deleted_at: log.created_at,
      lead_data: log.old_data || {}
    }))

    return apiSuccess({ deletedLeads: formatted, total: formatted.length })
  } catch (err: any) {
    console.error('Deleted leads retrieval error:', err)
    return apiError(err.message || 'Failed to retrieve deleted leads', 500)
  }
}
