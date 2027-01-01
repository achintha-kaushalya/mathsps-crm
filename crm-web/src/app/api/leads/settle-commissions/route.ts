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
    const { leadIds = [], paymentIds = [], batchId, settlementRecord, adminPassword } = body

    const hasLeads = Array.isArray(leadIds) && leadIds.length > 0
    const hasPayments = Array.isArray(paymentIds) && paymentIds.length > 0

    if (!hasLeads && !hasPayments) {
      return apiError('At least one lead ID or payment ID is required to settle commissions.', 400)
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
    const CHUNK_SIZE = 200
    let updatedCount = 0

    if (hasLeads) {
      for (let i = 0; i < leadIds.length; i += CHUNK_SIZE) {
        const chunkIds = leadIds.slice(i, i + CHUNK_SIZE)
        const { data: leadsChunk, error: fetchErr } = await auth.supabaseAdmin
          .from('leads')
          .select('id, comments')
          .in('id', chunkIds)

        if (fetchErr) throw fetchErr

        if (leadsChunk && leadsChunk.length > 0) {
          const PARALLEL_SIZE = 15
          for (let j = 0; j < leadsChunk.length; j += PARALLEL_SIZE) {
            const slice = leadsChunk.slice(j, j + PARALLEL_SIZE)
            await Promise.all(
              slice.map(async (lead) => {
                const oldComments = (lead.comments || '').trim()
                if (oldComments.includes(`[SETTLED:${batchId}]`)) {
                  updatedCount++
                  return
                }
                const newComments = oldComments ? `${oldComments} [SETTLED:${batchId}]` : `[SETTLED:${batchId}]`
                const { error: updErr } = await auth.supabaseAdmin
                  .from('leads')
                  .update({ comments: newComments })
                  .eq('id', lead.id)

                if (updErr) {
                  console.error(`Failed to mark lead ${lead.id} as settled:`, updErr)
                  throw updErr
                }
                updatedCount++
              })
            )
          }
        }
      }
    }

    // 3b. Update all target auto-verified payments with [COMM_SETTLED:batchId] tag in notes
    if (hasPayments) {
      for (let i = 0; i < paymentIds.length; i += CHUNK_SIZE) {
        const chunkIds = paymentIds.slice(i, i + CHUNK_SIZE)
        const { data: pmtsChunk, error: fetchErr } = await auth.supabaseAdmin
          .from('payments')
          .select('id, notes')
          .in('id', chunkIds)

        if (fetchErr) throw fetchErr

        if (pmtsChunk && pmtsChunk.length > 0) {
          const PARALLEL_SIZE = 15
          for (let j = 0; j < pmtsChunk.length; j += PARALLEL_SIZE) {
            const slice = pmtsChunk.slice(j, j + PARALLEL_SIZE)
            await Promise.all(
              slice.map(async (pmt) => {
                const oldNotes = (pmt.notes || '').trim()
                if (oldNotes.includes(`[COMM_SETTLED:${batchId}]`)) {
                  updatedCount++
                  return
                }
                const newNotes = oldNotes ? `${oldNotes} [COMM_SETTLED:${batchId}]` : `[COMM_SETTLED:${batchId}]`
                const { error: updErr } = await auth.supabaseAdmin
                  .from('payments')
                  .update({ notes: newNotes })
                  .eq('id', pmt.id)

                if (updErr) {
                  console.error(`Failed to mark payment ${pmt.id} as commission-settled:`, updErr)
                  throw updErr
                }
                updatedCount++
              })
            )
          }
        }
      }
    }

    // 4. Archive settlement record in Admin User notes
    if (settlementRecord) {
      let { data: adminRecord } = await auth.supabaseAdmin
        .from('members')
        .select('id, notes')
        .eq('name', 'Admin User')
        .maybeSingle()

      if (!adminRecord) {
        const res = await auth.supabaseAdmin
          .from('members')
          .select('id, notes')
          .eq('email', 'admin@mathsps.com')
          .maybeSingle()
        adminRecord = res.data
      }

      if (!adminRecord) {
        const res = await auth.supabaseAdmin
          .from('members')
          .select('id, notes')
          .in('role', ['admin', 'owner'])
          .limit(1)
          .maybeSingle()
        adminRecord = res.data
      }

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

export async function GET(request: Request) {
  try {
    const authResult = await requireAuth(request)
    if ('errorResponse' in authResult) return authResult.errorResponse
    const { auth } = authResult

    let { data: adminRecord } = await auth.supabaseAdmin
      .from('members')
      .select('id, notes')
      .eq('name', 'Admin User')
      .maybeSingle()

    if (!adminRecord) {
      const res = await auth.supabaseAdmin
        .from('members')
        .select('id, notes')
        .eq('email', 'admin@mathsps.com')
        .maybeSingle()
      adminRecord = res.data
    }

    if (!adminRecord) {
      const res = await auth.supabaseAdmin
        .from('members')
        .select('id, notes')
        .in('role', ['admin', 'owner'])
        .limit(1)
        .maybeSingle()
      adminRecord = res.data
    }

    let history: any[] = []
    if (adminRecord?.notes) {
      try {
        const parsed = JSON.parse(adminRecord.notes)
        history = parsed.commission_settlements || []
      } catch {}
    }

    // If caller is non-admin staff, filter only records where their name appears
    if (!auth.isAdmin && auth.role !== 'owner' && auth.member?.name) {
      const myName = auth.member.name.toLowerCase()
      history = history.filter(b => 
        (b.target_member || '').toLowerCase() === 'all_members' ||
        (b.target_member || '').toLowerCase() === myName ||
        (b.member_breakdown || []).some((m: any) => (m.member_name || '').toLowerCase() === myName)
      )
    }

    return apiSuccess({ history })
  } catch (err: any) {
    return apiError(err.message || 'Failed to fetch settlement history', 500)
  }
}
