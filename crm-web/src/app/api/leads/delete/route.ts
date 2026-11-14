import { requireAuth, apiSuccess, apiError } from '@/lib/api/guard'
import { logServerAudit } from '@/lib/api/audit'

export async function POST(request: Request) {
  try {
    const authResult = await requireAuth(request)
    if ('errorResponse' in authResult) return authResult.errorResponse
    const { auth } = authResult

    const body = await request.json().catch(() => ({}))
    const { id } = body
    if (!id) return apiError('Lead ID required', 400)

    const { data: existingLead, error: findError } = await auth.supabaseAdmin
      .from('leads')
      .select('*')
      .eq('id', id)
      .single()

    if (findError || !existingLead) {
      return apiError('Lead not found', 404)
    }

    // Role & Ownership Verification:
    // 1. Admins and Owners can delete any lead.
    // 2. Staff / Call Center members can delete leads that are assigned to them.
    const isSuperAdmin = auth.isAdmin || auth.role === 'owner'
    if (!isSuperAdmin) {
      const callerName = (auth.member?.name || '').trim().toLowerCase()
      const callerEmail = (auth.user?.email || '').trim().toLowerCase()
      const assigned = (existingLead.assigned_member || '').trim().toLowerCase()

      const isOwnLead = Boolean(
        (callerName && assigned === callerName) ||
        (callerEmail && assigned === callerEmail)
      )

      if (!isOwnLead) {
        return apiError('Forbidden: You can only delete leads that are assigned to you', 403)
      }

      // Financial safeguard: prevent deleting already-paid leads by non-admins
      if (existingLead.paid) {
        return apiError('Cannot delete a lead marked as Paid. Please contact an admin.', 400)
      }
    }

    const { error } = await auth.supabaseAdmin.from('leads').delete().eq('id', id)
    if (error) {
      console.error('Delete DB error:', error)
      return apiError(error.message, 400)
    }

    if (existingLead) {
      await logServerAudit({
        supabaseAdmin: auth.supabaseAdmin,
        action: 'LEAD_DELETE',
        entityType: 'lead',
        entityId: id,
        oldData: existingLead,
        userName: auth.member?.name || auth.user.email,
        userEmail: auth.user.email,
        userId: auth.user.id
      })
    }

    return apiSuccess({ deleted: true, id })
  } catch (err: any) {
    return apiError(err.message || 'Delete operation failed', 500)
  }
}

