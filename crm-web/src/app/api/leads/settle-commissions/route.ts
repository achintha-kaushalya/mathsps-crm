import { NextResponse } from 'next/server'
import { createClient } from '@supabase/supabase-js'
import { requireAuth, apiSuccess, apiError } from '@/lib/api/guard'
import { logServerAudit } from '@/lib/api/audit'

export const dynamic = 'force-dynamic'

export async function POST(request: Request) {
  try {
    // 1. Authorize: Admin or Owner only
    const authResult = await requireAuth(request, ['admin', 'owner'])
    if ('errorResponse' in authResult) return authResult.errorResponse
    const { auth } = authResult

    const body = await request.json()
    const { leadIds, batchId, settlementRecord, adminPassword } = body

    if (!Array.isArray(leadIds) || leadIds.length === 0) {
      return apiError('At least one lead ID is required to settle commissions.', 400)
    }

    if (!batchId) {
      return apiError('Batch ID is required for settlement.', 400)
    }

    if (!adminPassword) {
      return apiError('Admin password is required to authorize commission settlement.', 400)
    }

    // 2. Verify admin password against auth
    const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL!
    const anonKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!
    const authClient = createClient(supabaseUrl, anonKey)
    const { error: authError } = await authClient.auth.signInWithPassword({
      email: auth.user.email,
      password: adminPassword
    })

    if (authError) {
      return apiError('Incorrect Admin Password. Commission settlement authorization denied.', 403)
    }

    // 3. Update all target leads with [SETTLED: batchId] tag in comments
    // Fetch current comments for target leads in chunks of 200
    const CHUNK_SIZE = 200
    let updatedCount = 0

    for (let i = 0; i < leadIds.length; i += CHUNK_SIZE) {
      const chunkIds = leadIds.slice(i, i + CHUNK_SIZE)
      const { data: leadsChunk, error: fetchErr } = await auth.supabaseAdmin
        .from('leads')
        .select('id, comments')
        .in('id', chunkIds)

      if (fetchErr) throw fetchErr

      if (leadsChunk && leadsChunk.length > 0) {
        for (const lead of leadsChunk) {
          const oldComments = (lead.comments || '').trim()
          const newComments = oldComments ? `${oldComments} [SETTLED:${batchId}]` : `[SETTLED:${batchId}]`
          const { error: updErr } = await auth.supabaseAdmin
            .from('leads')
            .update({ comments: newComments })
            .eq('id', lead.id)

          if (updErr) {
            console.error(`Failed to mark lead ${lead.id} as settled:`, updErr)
          } else {
            updatedCount++
          }
        }
      }
    }

    // 4. Archive settlement record in Admin User notes
    if (settlementRecord) {
      const { data: adminRecord } = await auth.supabaseAdmin
        .from('members')
        .select('id, notes')
        .eq('name', 'Admin User')
        .maybeSingle()

      if (adminRecord) {
        let existingNotes: any = {}
        try {
          if (adminRecord.notes) existingNotes = JSON.parse(adminRecord.notes)
        } catch {}

        const existingHistory = existingNotes.commission_settlements || []
        const updatedNotes = {
          ...existingNotes,
          commission_settlements: [settlementRecord, ...existingHistory]
        }

        await auth.supabaseAdmin
          .from('members')
          .update({ notes: JSON.stringify(updatedNotes) })
          .eq('id', adminRecord.id)
      }
    }

    // 5. Audit Log
    await logServerAudit({
      supabaseAdmin: auth.supabaseAdmin,
      action: 'LEAD_EDIT',
      entityType: 'lead',
      entityId: batchId,
      metadata: {
        action_type: 'COMMISSION_SETTLEMENT',
        batchId,
        leadCount: updatedCount,
        settlementRecord
      },
      userName: auth.member?.name || auth.user.email,
      userEmail: auth.user.email,
      userId: auth.user.id
    })

    return apiSuccess({
      success: true,
      batchId,
      settledLeadCount: updatedCount,
      message: `Successfully settled ${updatedCount} leads in batch ${batchId}.`
    })
  } catch (err: any) {
    console.error('Commission settlement error:', err)
    return apiError(err.message || 'Internal server error settling commissions', 500)
  }
}
