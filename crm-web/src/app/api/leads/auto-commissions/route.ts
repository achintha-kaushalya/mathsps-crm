import { requireAuth, apiSuccess, apiError } from '@/lib/api/guard'

export const dynamic = 'force-dynamic'

function normalizePhone9(raw?: string | null): string {
  if (!raw) return ''
  const digits = String(raw).replace(/\D/g, '')
  if (digits.length < 9) return ''
  return digits.slice(-9)
}

function extractGradeFromPayment(classType?: string | null, studentGrade?: number | null): string {
  if (classType) {
    const m = String(classType).match(/GR(\d+)/i)
    if (m && m[1]) return m[1]
  }
  if (studentGrade && studentGrade >= 5 && studentGrade <= 13) {
    return String(studentGrade)
  }
  return 'Other'
}

export async function GET(request: Request) {
  try {
    const authResult = await requireAuth(request)
    if ('errorResponse' in authResult) return authResult.errorResponse
    const { auth } = authResult
    const supabase = auth.supabaseAdmin

    const url = new URL(request.url)
    const windowDays = Math.max(1, parseInt(url.searchParams.get('windowDays') || '30', 10) || 30)
    const includeSettled = url.searchParams.get('includeSettled') === '1'
    const windowMs = windowDays * 24 * 60 * 60 * 1000
    const clockToleranceMs = 36 * 60 * 60 * 1000 // allow same-day timezone differences

    // 1. Fetch all payments with student + household phone (paginated)
    const PAGE_SIZE = 1000
    const allPayments: any[] = []
    let pFrom = 0
    while (true) {
      const { data, error } = await supabase
        .from('payments')
        .select(`
          id, student_id, class_type, month, year, amount_paid, payment_type, date_paid, notes, created_at,
          students!inner(
            id, ps_code, full_name, grade, created_by, created_at,
            households(id, parent_phone, parent_name)
          )
        `)
        .order('created_at', { ascending: true })
        .range(pFrom, pFrom + PAGE_SIZE - 1)

      if (error) throw error
      if (data && data.length > 0) allPayments.push(...data)
      if (!data || data.length < PAGE_SIZE) break
      pFrom += PAGE_SIZE
    }

    // 2. Determine each student's FIRST paid month (only valid non-free payments > 0)
    const validPaidPayments = allPayments.filter((p) => {
      const amt = Number(p.amount_paid || 0)
      const pType = (p.payment_type || '').toUpperCase()
      const createdBy = (p.students?.created_by || '').toLowerCase()
      if (createdBy.includes('auto-pre-generated')) return false
      if (amt <= 0) return false
      if (pType === 'FREE' || pType === 'IMS') return false
      return true
    })

    const studentFirstPeriodMap = new Map<string, number>()
    for (const p of validPaidPayments) {
      const period = Number(p.year) * 12 + Number(p.month)
      const existing = studentFirstPeriodMap.get(p.student_id)
      if (existing === undefined || period < existing) {
        studentFirstPeriodMap.set(p.student_id, period)
      }
    }

    // Keep only payments in the student's FIRST paid month (1 commission per paid class in first month)
    const firstMonthPayments = validPaidPayments.filter((p) => {
      const period = Number(p.year) * 12 + Number(p.month)
      return studentFirstPeriodMap.get(p.student_id) === period
    })

    // 3. Fetch all leads (paginated) for phone matching & First-Call attribution
    const allLeads: any[] = []
    let lFrom = 0
    while (true) {
      const { data, error } = await supabase
        .from('leads')
        .select('id, fcode, normalized_phone, raw_phone, assigned_member, grade, status, date_added, created_at')
        .order('created_at', { ascending: true })
        .range(lFrom, lFrom + PAGE_SIZE - 1)

      if (error) throw error
      if (data && data.length > 0) allLeads.push(...data)
      if (!data || data.length < PAGE_SIZE) break
      lFrom += PAGE_SIZE
    }

    // Index leads by normalized 9-digit phone, sorted chronologically ascending
    const phoneLeadsMap = new Map<string, any[]>()
    for (const l of allLeads) {
      const p9 = normalizePhone9(l.normalized_phone || l.raw_phone)
      if (!p9) continue
      const list = phoneLeadsMap.get(p9) || []
      list.push(l)
      phoneLeadsMap.set(p9, list)
    }

    for (const list of phoneLeadsMap.values()) {
      list.sort((a, b) => {
        const ta = new Date(a.date_added || a.created_at || 0).getTime()
        const tb = new Date(b.date_added || b.created_at || 0).getTime()
        return ta - tb
      })
    }

    // 4. Match each first-month paid class to its First-Call member within 30 days
    const matchedItems: any[] = []

    for (const p of firstMonthPayments) {
      const hh = p.students?.households
      const phoneRaw = hh?.parent_phone || ''
      const p9 = normalizePhone9(phoneRaw)
      if (!p9) continue

      const candidates = phoneLeadsMap.get(p9)
      if (!candidates || candidates.length === 0) continue

      const payDateStr = p.date_paid || p.created_at
      const payTime = new Date(payDateStr).getTime()
      if (isNaN(payTime)) continue

      // Filter leads added on/before payment (+tolerance) and within 30 days prior
      const eligibleLeads = candidates.filter((l) => {
        const leadTime = new Date(l.date_added || l.created_at || 0).getTime()
        if (isNaN(leadTime)) return false
        const diff = payTime - leadTime
        return diff >= -clockToleranceMs && diff <= windowMs
      })

      if (eligibleLeads.length === 0) continue

      // Rule 1: First Call Member gets the credit (earliest eligible lead)
      const firstLead = eligibleLeads[0]
      const memberName = (firstLead.assigned_member || 'Unassigned').trim()

      // Check RBAC if non-admin staff
      if (!auth.canViewAll) {
        const allowed = new Set(
          [auth.member?.name || '', ...auth.allowedMembers].map((s) => s.trim().toLowerCase()).filter(Boolean)
        )
        if (!allowed.has(memberName.toLowerCase())) continue
      }

      // Check settlement tag in payment.notes
      const settleMatch = (p.notes || '').match(/\[COMM_SETTLED:\s*([^\]]+)\]/)
      const settledBatchId = settleMatch ? settleMatch[1].trim() : null

      if (!includeSettled && settledBatchId) continue

      const distinctCallers = Array.from(
        new Set(eligibleLeads.map((l) => (l.assigned_member || 'Unassigned').trim()))
      )
      const otherCallers = distinctCallers.filter((c) => c.toLowerCase() !== memberName.toLowerCase())

      const leadTime = new Date(firstLead.date_added || firstLead.created_at).getTime()
      const daysToConvert = Math.max(0, Math.round((payTime - leadTime) / (24 * 60 * 60 * 1000)))
      const grade = extractGradeFromPayment(p.class_type, p.students?.grade)

      matchedItems.push({
        paymentId: p.id,
        studentId: p.student_id,
        psCode: p.students?.ps_code || '—',
        studentName: p.students?.full_name || 'Student',
        phone: phoneRaw,
        classType: p.class_type,
        grade,
        amountPaid: Number(p.amount_paid || 0),
        paymentDate: payDateStr,
        paymentMonth: Number(p.month || 0),
        paymentYear: Number(p.year || 0),
        memberName,
        leadId: firstLead.id,
        leadFcode: firstLead.fcode || '—',
        leadDate: firstLead.date_added || firstLead.created_at,
        leadStatus: firstLead.status || 'New',
        daysToConvert,
        hasDuplicateCallers: otherCallers.length > 0,
        otherCallers,
        settledBatchId,
      })
    }

    // Sort newest payments first
    matchedItems.sort((a, b) => new Date(b.paymentDate).getTime() - new Date(a.paymentDate).getTime())

    return apiSuccess({
      items: matchedItems,
      totalMatchedClasses: matchedItems.length,
      windowDays,
    })
  } catch (err: any) {
    console.error('Auto commissions API error:', err)
    return apiError(err.message || 'Failed to compute auto-verified commissions', 500)
  }
}
