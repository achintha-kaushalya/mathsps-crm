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
    const { batchId, adminPassword } = body

    if (!batchId) {
      return apiError('Batch ID is required to revert settlement.', 400)
    }

    if (!adminPassword) {
      return apiError('Admin password is required to authorize settlement reversal.', 400)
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
      return apiError('Incorrect Admin Password. Settlement reversal authorization denied.', 403)
    }

    // 3. Find all leads carrying the [SETTLED: batchId] tag
    const targetTag = `[SETTLED:${batchId}]`
    const { data: settledLeads, error: fetchErr } = await auth.supabaseAdmin
      .from('leads')
      .select('id, comments')
      .ilike('comments', `%${targetTag}%`)

    if (fetchErr) throw fetchErr

    let revertedCount = 0
    if (settledLeads && settledLeads.length > 0) {
      const PARALLEL_SIZE = 15
      for (let i = 0; i < settledLeads.length; i += PARALLEL_SIZE) {
        const slice = settledLeads.slice(i, i + PARALLEL_SIZE)
        await Promise.all(
          slice.map(async (lead) => {
            const rawComments = lead.comments || ''
            // Cleanly remove the settlement tag and trim excess spaces
            const cleaned = rawComments
              .replace(targetTag, '')
              .replace(/\s{2,}/g, ' ')
              .trim()

            const { error: updErr } = await auth.supabaseAdmin
              .from('leads')
              .update({ comments: cleaned || null })
              .eq('id', lead.id)

            if (updErr) {
              console.error(`Failed to revert lead ${lead.id}:`, updErr)
              throw updErr
            }
            revertedCount++
          })
        )
      }
    }

    // 3b. Also find all auto-verified payments carrying the [COMM_SETTLED:batchId] tag
    const paymentTag = `[COMM_SETTLED:${batchId}]`
    const { data: settledPayments, error: pmtFetchErr } = await auth.supabaseAdmin
      .from('payments')
      .select('id, notes')
      .ilike('notes', `%${paymentTag}%`)

    if (pmtFetchErr) throw pmtFetchErr

    if (settledPayments && settledPayments.length > 0) {
      const PARALLEL_SIZE = 15
      for (let i = 0; i < settledPayments.length; i += PARALLEL_SIZE) {
        const slice = settledPayments.slice(i, i + PARALLEL_SIZE)
        await Promise.all(
          slice.map(async (pmt) => {
            const rawNotes = pmt.notes || ''
            const cleaned = rawNotes
              .replace(paymentTag, '')
              .replace(/\s{2,}/g, ' ')
              .trim()

            const { error: updErr } = await auth.supabaseAdmin
              .from('payments')
              .update({ notes: cleaned || null })
              .eq('id', pmt.id)

            if (updErr) {
              console.error(`Failed to revert payment ${pmt.id}:`, updErr)
              throw updErr
            }
            revertedCount++
          })
        )
      }
    }

    // 4. Update the settlement record in Admin User notes to 'REVERTED'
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

    if (adminRecord?.notes) {
      try {
        const parsed = JSON.parse(adminRecord.notes)
        const history = parsed.commission_settlements || []
        const updatedHistory = history.map((b: any) => {
          if (b.batch_id === batchId) {
            return {
              ...b,
              status: 'REVERTED',
              reverted_at: new Date().toISOString(),
              reverted_by: auth.member?.name || auth.user.email
            }
          }
          return b
        })
        parsed.commission_settlements = updatedHistory

        await auth.supabaseAdmin
          .from('members')
          .update({ notes: JSON.stringify(parsed) })
          .eq('id', adminRecord.id)
      } catch (e) {
        console.error('Failed to update settlement history notes on revert:', e)
      }
    }

    // 5. Server audit log
    await logServerAudit({
      supabaseAdmin: auth.supabaseAdmin,
      action: 'LEAD_EDIT',
      entityType: 'lead',
      entityId: batchId,
      metadata: {
        action_type: 'COMMISSION_REVERT',
        batchId,
        revertedLeadCount: revertedCount
      },
      userName: auth.member?.name || auth.user.email,
      userEmail: auth.user.email,
      userId: auth.user.id
    })

    return apiSuccess({
      success: true,
      batchId,
      revertedLeadCount: revertedCount,
      message: `Successfully reverted ${revertedCount} leads from settlement batch ${batchId}. Leads are now restored to active ledger.`
    })
  } catch (err: any) {
    console.error('Revert settlement error:', err)
    return apiError(err.message || 'Internal server error reverting settlement', 500)
  }
}
