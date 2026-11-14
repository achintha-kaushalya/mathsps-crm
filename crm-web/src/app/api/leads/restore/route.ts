import { NextResponse } from 'next/server'
import { requireAuth, apiSuccess, apiError } from '@/lib/api/guard'
import { logServerAudit } from '@/lib/api/audit'

export const dynamic = 'force-dynamic'

export async function POST(request: Request) {
  try {
    const authResult = await requireAuth(request)
    if ('errorResponse' in authResult) return authResult.errorResponse
    const { auth } = authResult

    const body = await request.json().catch(() => ({}))
    const { auditId } = body
    if (!auditId) return apiError('Audit Log ID is required to restore lead', 400)

    // 1. Fetch deletion audit record
    const { data: logRecord, error: findError } = await auth.supabaseAdmin
      .from('audit_logs')
      .select('*')
      .eq('id', auditId)
      .eq('action', 'LEAD_DELETE')
      .single()

    if (findError || !logRecord) {
      return apiError('Deleted lead record not found or already restored', 404)
    }

    const leadData = logRecord.old_data
    if (!leadData || typeof leadData !== 'object') {
      return apiError('Lead historical snapshot is corrupt or missing', 422)
    }

    // 2. Ownership verification for staff
    const isSuperAdmin = auth.isAdmin || auth.role === 'owner'
    if (!isSuperAdmin) {
      const callerName = (auth.member?.name || '').trim().toLowerCase()
      const callerEmail = (auth.user?.email || '').trim().toLowerCase()
      const assigned = (leadData.assigned_member || '').trim().toLowerCase()
      const deletedByEmail = (logRecord.user_email || '').trim().toLowerCase()

      const hasPermission = Boolean(
        (callerName && assigned === callerName) ||
        (callerEmail && assigned === callerEmail) ||
        (callerEmail && deletedByEmail === callerEmail)
      )

      if (!hasPermission) {
        return apiError('Forbidden: You can only restore your own deleted leads', 403)
      }
    }

    // 3. Insert lead back into leads table
    // Reconstruct valid payload
    const restorePayload: any = { ...leadData }
    // Clean up any temporary or conflicting properties if any
    delete restorePayload.score
    delete restorePayload.repeat_count

    const { data: restored, error: insErr } = await auth.supabaseAdmin
      .from('leads')
      .upsert(restorePayload, { onConflict: 'id' })
      .select()
      .single()

    if (insErr) {
      console.error('Lead restore insert error:', insErr)
      return apiError(`Failed to restore lead: ${insErr.message}`, 500)
    }

    // 4. Remove the LEAD_DELETE log or update action to mark it restored so it leaves the bin
    await auth.supabaseAdmin
      .from('audit_logs')
      .update({
        action: 'LEAD_RESTORED',
        metadata: {
          restored_at: new Date().toISOString(),
          restored_by: auth.member?.name || auth.user.email
        }
      })
      .eq('id', auditId)

    // 5. Audit log the restoration
    await logServerAudit({
      supabaseAdmin: auth.supabaseAdmin,
      action: 'LEAD_EDIT',
      entityType: 'lead',
      entityId: String(restored.id || leadData.id),
      metadata: {
        action_type: 'LEAD_RESTORE',
        audit_log_id: auditId,
        fcode: restored.fcode || leadData.fcode
      },
      userName: auth.member?.name || auth.user.email,
      userEmail: auth.user.email,
      userId: auth.user.id
    })

    return apiSuccess({
      success: true,
      restoredLead: restored,
      message: `Lead ${restored.fcode || restored.phone} successfully restored!`
    })
  } catch (err: any) {
    console.error('Lead restore error:', err)
    return apiError(err.message || 'Internal server error restoring lead', 500)
  }
}
