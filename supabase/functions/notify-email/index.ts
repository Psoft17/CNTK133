import { createClient } from 'https://esm.sh/@supabase/supabase-js@2'

const EMAILJS_SERVICE_ID = Deno.env.get('EMAILJS_SERVICE_ID') || ''
const EMAILJS_TEMPLATE_ID = Deno.env.get('EMAILJS_TEMPLATE_ID') || ''
const EMAILJS_PUBLIC_KEY = Deno.env.get('EMAILJS_PUBLIC_KEY') || ''
const EMAILJS_PRIVATE_KEY = Deno.env.get('EMAILJS_PRIVATE_KEY') || ''
const FROM_NAME = Deno.env.get('MAIL_FROM_NAME') || 'Cong No 133'
const APP_NAME = Deno.env.get('APP_NAME') || 'Công Nợ 133TK'
const APP_URL = Deno.env.get('APP_URL') || 'https://cn133tko.vercel.app'

const WATCHED_TABLES = new Set([
  'nhan_vien',
  'phieu_chi',
  'thanh_toan',
  'quy_nop',
  'quy_chi',
  'lich_su_xoa',
])

type DbEvent = 'INSERT' | 'UPDATE' | 'DELETE'

type HookPayload = {
  type?: DbEvent
  eventType?: DbEvent
  table?: string
  record?: Record<string, unknown> | null
  old_record?: Record<string, unknown> | null
}

type Employee = {
  id: string
  ho_ten: string
  email: string | null
  avatar_url: string | null
  trang_thai?: string | null
}

type Notice = {
  table: string
  event: DbEvent
  record: Record<string, unknown>
  oldRecord: Record<string, unknown>
  relatedEmployeeIds: string[]
  title: string
  subject: string
  summary: string
  actionLabel: string
  tableLabel: string
  recordId: string
  primaryName: string
  primaryAvatarUrl: string
  primaryInitials: string
  secondaryName: string
  primaryTime: string
  secondaryTime: string
  amountText: string
  descriptionText: string
  paymentText: string
  participantsText: string
  participantCount: string
  participantAvatars: Array<{ initials: string; avatarUrl: string; color: string }>
  payerId: string
  payerAmount: number
  sharesByEmployeeId: Record<string, number>
  rows: Array<{ label: string; value: string; value2?: string }>
}

Deno.serve(async (req) => {
  try {
    if (req.method !== 'POST') return ok('ok')

    const payload = await req.json() as HookPayload
    const table = payload.table || ''
    const event = (payload.type || payload.eventType || 'INSERT') as DbEvent
    const record = payload.record || {}
    const oldRecord = payload.old_record || {}
    const activeRecord = event === 'DELETE' ? oldRecord : record

    console.log('[notify] event:', event, '| table:', table)

    if (!WATCHED_TABLES.has(table)) return ok('ignored table')
    if (!['INSERT', 'UPDATE', 'DELETE'].includes(event)) return ok('ignored event')
    if (!EMAILJS_SERVICE_ID || !EMAILJS_TEMPLATE_ID || !EMAILJS_PUBLIC_KEY) {
      return ok('missing emailjs secrets')
    }

    const sb = createClient(
      Deno.env.get('SUPABASE_URL') || '',
      Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') || '',
    )

    const { data: employees, error: empError } = await sb
      .from('nhan_vien')
      .select('id, ho_ten, email, avatar_url, trang_thai')

    if (empError) throw empError

    // Giữ nguyên `employees` để tra tên trong nội dung mail,
    // chỉ loại người đã nghỉ khỏi danh sách NHẬN mail.
    const recipients = (employees || [])
      .filter((nv: Employee) => nv.trang_thai !== 'da_nghi')
      .filter((nv: Employee) => isEmail(nv.email))
      .map((nv: Employee) => ({
        id: nv.id,
        name: nv.ho_ten,
        email: nv.email as string,
        avatarUrl: avatarUrl(nv),
        initial: initialOf(nv.ho_ten),
      }))

    if (!recipients.length) return ok('no recipients')

    const notice = await buildNotice(sb, table, event, activeRecord, oldRecord, employees || [])
    const targetIds = new Set(notice.relatedEmployeeIds)
    const targetRecipients = recipients.filter((recipient) => targetIds.has(recipient.id))

    console.log('[notify] related:', notice.relatedEmployeeIds, '| recipients:', targetRecipients.map((r) => r.email))
    if (!targetRecipients.length) return ok('no related recipients')

    let sent = 0
    for (const recipient of targetRecipients) {
      const res = await sendEmailJS(notice, recipient)
      if (!res.ok) {
        console.error('[notify] emailjs error:', res.status, res.text.slice(0, 500))
        return new Response(res.text, { status: 500 })
      }
      sent++
      if (targetRecipients.length > 1) await delay(1100)
    }

    console.log('[notify] mail sent:', sent)
    return ok('sent')
  } catch (err) {
    console.error('[notify] exception:', String(err))
    return new Response(String(err), { status: 500 })
  }
})

async function buildNotice(
  sb: any,
  table: string,
  event: DbEvent,
  record: Record<string, unknown>,
  oldRecord: Record<string, unknown>,
  employees: Employee[],
): Promise<Notice> {
  const employeeName = (id: unknown) =>
    employees.find((nv) => nv.id === String(id))?.ho_ten || String(id || '-')
  const employeeById = (id: unknown) =>
    employees.find((nv) => nv.id === String(id)) || null

  const label = tableLabel(table)
  const action = eventLabel(event)
  const id = val(record.id || oldRecord.id)
  let primaryName = ''
  let primaryAvatarUrl = ''
  let primaryInitials = ''
  let secondaryName = ''
  let primaryTime = ''
  let secondaryTime = ''
  let amountText = ''
  let descriptionText = ''
  let paymentText = ''
  let participantsText = ''
  let participantCount = ''
  let participantAvatars: Array<{ initials: string; avatarUrl: string; color: string }> = []
  let payerId = ''
  let payerAmount = 0
  const sharesByEmployeeId: Record<string, number> = {}
  const relatedEmployeeIds = new Set<string>()
  const addRelated = (id: unknown) => {
    if (id) relatedEmployeeIds.add(String(id))
  }

  const rows: Array<{ label: string; value: string; value2?: string }> = [
    { label: 'Hành động', value: action },
    { label: 'Bảng', value: label },
    { label: 'Mã', value: id },
  ]

  if (table === 'nhan_vien') {
    rows.push({ label: 'Nhân viên', value: val(record.ho_ten || oldRecord.ho_ten) })
    addRelated(record.id || oldRecord.id)
    primaryName = val(record.ho_ten || oldRecord.ho_ten)
    descriptionText = 'Cập nhật thông tin nhân viên'
  }

  if (table === 'phieu_chi') {
    payerId = String(record.nguoi_ung_id || oldRecord.nguoi_ung_id || '')
    payerAmount = Number(record.so_tien_tong || oldRecord.so_tien_tong || 0)
    addRelated(payerId)
    const pcId = record.id || oldRecord.id
    let participantNames: string[] = []
    const participantEmployeeIds: string[] = []
    if (pcId) {
      const chiTiet = await waitForPhieuChiParticipants(sb, String(pcId))
      ;(chiTiet || []).forEach((ct: { nhan_vien_id: string; so_tien_chia: number }) => {
        addRelated(ct.nhan_vien_id)
        sharesByEmployeeId[ct.nhan_vien_id] = Number(ct.so_tien_chia || 0)
        if (ct.nhan_vien_id !== payerId) {
          participantEmployeeIds.push(ct.nhan_vien_id)
          participantNames.push(employeeName(ct.nhan_vien_id))
        }
      })
    }
    const payer = employeeById(payerId)
    rows.push(
      { label: 'Mô tả', value: val(record.mo_ta || oldRecord.mo_ta) },
      { label: 'Người ứng', value: employeeName(record.nguoi_ung_id || oldRecord.nguoi_ung_id) },
      { label: 'Ngày', value: val(record.ngay_tao || oldRecord.ngay_tao) },
      { label: 'Số người tham gia', value: String(participantNames.length) },
    )
    primaryName = employeeName(record.nguoi_ung_id || oldRecord.nguoi_ung_id)
    primaryAvatarUrl = payer ? avatarUrl(payer) : ''
    primaryInitials = initialsOfName(primaryName)
    secondaryName = participantNames.length ? participantNames.join(', ') : 'Danh sách đang cập nhật'
    primaryTime = val(record.ngay_tao || oldRecord.ngay_tao)
    secondaryTime = `${participantNames.length} người tham gia`
    amountText = money(record.so_tien_tong || oldRecord.so_tien_tong)
    descriptionText = val(record.mo_ta || oldRecord.mo_ta)
    paymentText = 'Công nợ nội bộ'
    participantsText = participantNames.length ? participantNames.join(' · ') : 'Danh sách đang cập nhật'
    participantCount = String(participantNames.length)
    participantAvatars = participantEmployeeIds
      .map((employeeId) => employeeById(employeeId))
      .filter((employee): employee is Employee => !!employee)
      .slice(0, 6)
      .map((employee) => ({
        initials: initialsOfName(employee.ho_ten),
        avatarUrl: avatarUrl(employee),
        color: colorForId(employee.id),
      }))
  }

  if (table === 'thanh_toan') {
    addRelated(record.nguoi_tra_id || oldRecord.nguoi_tra_id)
    addRelated(record.nguoi_nhan_id || oldRecord.nguoi_nhan_id)
    rows.push(
      { label: 'Người trả', value: employeeName(record.nguoi_tra_id || oldRecord.nguoi_tra_id) },
      { label: 'Người nhận', value: employeeName(record.nguoi_nhan_id || oldRecord.nguoi_nhan_id) },
      { label: 'Số tiền', value: money(record.so_tien || oldRecord.so_tien) },
      { label: 'Ngày', value: val(record.ngay_tao || oldRecord.ngay_tao) },
      { label: 'Mã người trả', value: val(record.nguoi_tra_id || oldRecord.nguoi_tra_id) },
      { label: 'Mã người nhận', value: val(record.nguoi_nhan_id || oldRecord.nguoi_nhan_id) },
    )
    primaryName = employeeName(record.nguoi_tra_id || oldRecord.nguoi_tra_id)
    secondaryName = employeeName(record.nguoi_nhan_id || oldRecord.nguoi_nhan_id)
    primaryTime = val(record.ngay_tao || oldRecord.ngay_tao)
    secondaryTime = 'Người nhận thanh toán'
    amountText = money(record.so_tien || oldRecord.so_tien)
    descriptionText = `${primaryName} thanh toán cho ${secondaryName}`
    paymentText = 'Ghi nhận đã chuyển'
    participantsText = `${primaryName} · ${secondaryName}`
    participantCount = '2'
    sharesByEmployeeId[String(record.nguoi_tra_id || oldRecord.nguoi_tra_id)] = Number(record.so_tien || oldRecord.so_tien || 0)
    sharesByEmployeeId[String(record.nguoi_nhan_id || oldRecord.nguoi_nhan_id)] = Number(record.so_tien || oldRecord.so_tien || 0)
  }

  if (table === 'quy_nop') {
    addRelated(record.nhan_vien_id || oldRecord.nhan_vien_id)
    rows.push(
      { label: 'Nhân viên', value: employeeName(record.nhan_vien_id || oldRecord.nhan_vien_id) },
      { label: 'Số tiền', value: money(record.so_tien || oldRecord.so_tien) },
      { label: 'Ghi chú', value: val(record.mo_ta || oldRecord.mo_ta) },
      { label: 'Ngày', value: val(record.ngay_nop || oldRecord.ngay_nop) },
      { label: 'Mã nhân viên', value: val(record.nhan_vien_id || oldRecord.nhan_vien_id) },
    )
    primaryName = employeeName(record.nhan_vien_id || oldRecord.nhan_vien_id)
    primaryTime = val(record.ngay_nop || oldRecord.ngay_nop)
    amountText = money(record.so_tien || oldRecord.so_tien)
    descriptionText = val(record.mo_ta || oldRecord.mo_ta)
    paymentText = 'Nộp quỹ chung'
    participantsText = primaryName
    participantCount = '1'
    sharesByEmployeeId[String(record.nhan_vien_id || oldRecord.nhan_vien_id)] = Number(record.so_tien || oldRecord.so_tien || 0)
  }

  if (table === 'quy_chi') {
    employees.forEach((nv) => addRelated(nv.id))
    rows.push(
      { label: 'Nội dung', value: val(record.mo_ta || oldRecord.mo_ta) },
      { label: 'Số tiền', value: money(record.so_tien || oldRecord.so_tien) },
      { label: 'Ngày', value: val(record.ngay_tao || oldRecord.ngay_tao) },
      { label: 'Phạm vi', value: 'Quỹ chung toàn nhóm' },
      { label: 'Số người nhận', value: String(relatedEmployeeIds.size) },
    )
    primaryName = 'Quỹ chung'
    secondaryName = 'Toàn bộ nhóm'
    primaryTime = val(record.ngay_tao || oldRecord.ngay_tao)
    secondaryTime = `${relatedEmployeeIds.size} người liên quan`
    amountText = money(record.so_tien || oldRecord.so_tien)
    descriptionText = val(record.mo_ta || oldRecord.mo_ta)
    paymentText = 'Chi quỹ chung'
    participantsText = 'Toàn bộ nhóm'
    participantCount = String(relatedEmployeeIds.size)
  }

  if (table === 'lich_su_xoa') {
    const dataJson = (record.data_json || oldRecord.data_json) as any
    if (dataJson?.nguoi_ung_id) addRelated(dataJson.nguoi_ung_id)
    if (dataJson?.nguoi_tra_id) addRelated(dataJson.nguoi_tra_id)
    if (dataJson?.nguoi_nhan_id) addRelated(dataJson.nguoi_nhan_id)
    if (dataJson?.nhan_vien_id) addRelated(dataJson.nhan_vien_id)
    ;(dataJson?.chi_tiet || []).forEach((ct: { nhan_vien_id: string }) => addRelated(ct.nhan_vien_id))
    rows.push(
      { label: 'Loại đã xóa', value: val(record.ten_loai || oldRecord.ten_loai) },
      { label: 'Mã gốc', value: val(record.record_id || oldRecord.record_id) },
      { label: 'Mô tả', value: val(record.mo_ta || oldRecord.mo_ta) },
      { label: 'Người liên quan', value: val(record.nguoi_lien_quan || oldRecord.nguoi_lien_quan) },
      { label: 'Số tiền', value: money(record.so_tien || oldRecord.so_tien) },
    )
    primaryName = val(record.ten_loai || oldRecord.ten_loai)
    secondaryName = val(record.nguoi_lien_quan || oldRecord.nguoi_lien_quan)
    primaryTime = val(record.xoa_luc || oldRecord.xoa_luc)
    amountText = money(record.so_tien || oldRecord.so_tien)
    descriptionText = val(record.mo_ta || oldRecord.mo_ta)
    paymentText = 'Dữ liệu đã xóa'
    participantsText = secondaryName
    participantCount = String(relatedEmployeeIds.size)
  }

  const changedRows = event === 'UPDATE' ? diffRows(record, oldRecord) : []
  rows.push(...changedRows)

  return {
    table,
    event,
    record,
    oldRecord,
    relatedEmployeeIds: [...relatedEmployeeIds],
    title: `${action} ${label}`,
    subject: `[${APP_NAME}] ${action} ${label}${id !== '-' ? ` - ${id}` : ''}`,
    summary: `${action} ${label}${id !== '-' ? ` mã ${id}` : ''}.`,
    actionLabel: action,
    tableLabel: label,
    recordId: id,
    primaryName,
    primaryAvatarUrl,
    primaryInitials,
    secondaryName,
    primaryTime,
    secondaryTime,
    amountText,
    descriptionText,
    paymentText,
    participantsText,
    participantCount,
    participantAvatars,
    payerId,
    payerAmount,
    sharesByEmployeeId,
    rows,
  }
}

async function sendEmailJS(
  notice: Notice,
  recipient: { id: string; name: string; email: string; avatarUrl: string; initial: string },
): Promise<{ ok: boolean; status: number; text: string }> {
  const detailRows = renderTemplateRows(notice)
  const theme = eventTheme(notice.event)
  const personalAmount = personalAmountText(notice, recipient.id)
  const avatarSlots = participantAvatarSlots(notice.participantAvatars)
  const res = await fetch('https://api.emailjs.com/api/v1.0/email/send', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      service_id: EMAILJS_SERVICE_ID,
      template_id: EMAILJS_TEMPLATE_ID,
      user_id: EMAILJS_PUBLIC_KEY,
      accessToken: EMAILJS_PRIVATE_KEY || undefined,
      template_params: {
        to_email: recipient.email,
        to_name: recipient.name,
        to_avatar_url: recipient.avatarUrl,
        to_initial: recipient.initial,
        to_email_display: recipient.email,
        subject: notice.subject,
        title: notice.title,
        summary: notice.summary,
        detail_1_label: detailRows[0]?.label || '',
        detail_1_value: detailRows[0]?.value || '',
        detail_1_value2: detailRows[0]?.value2 || '',
        detail_2_label: detailRows[1]?.label || '',
        detail_2_value: detailRows[1]?.value || '',
        detail_2_value2: detailRows[1]?.value2 || '',
        detail_3_label: detailRows[2]?.label || '',
        detail_3_value: detailRows[2]?.value || '',
        detail_3_value2: detailRows[2]?.value2 || '',
        detail_4_label: detailRows[3]?.label || '',
        detail_4_value: detailRows[3]?.value || '',
        detail_4_value2: detailRows[3]?.value2 || '',
        detail_5_label: detailRows[4]?.label || '',
        detail_5_value: detailRows[4]?.value || '',
        detail_5_value2: detailRows[4]?.value2 || '',
        detail_6_label: detailRows[5]?.label || '',
        detail_6_value: detailRows[5]?.value || '',
        detail_6_value2: detailRows[5]?.value2 || '',
        detail_7_label: detailRows[6]?.label || '',
        detail_7_value: detailRows[6]?.value || '',
        detail_7_value2: detailRows[6]?.value2 || '',
        detail_8_label: detailRows[7]?.label || '',
        detail_8_value: detailRows[7]?.value || '',
        detail_8_value2: detailRows[7]?.value2 || '',
        action_label: notice.actionLabel,
        table_label: notice.tableLabel,
        record_id: notice.recordId,
        primary_name: notice.primaryName,
        primary_avatar_url: notice.primaryAvatarUrl || recipient.avatarUrl,
        primary_initials: notice.primaryInitials || initialsOfName(notice.primaryName),
        secondary_name: notice.secondaryName,
        primary_time: notice.primaryTime,
        secondary_time: notice.secondaryTime,
        amount_text: notice.amountText,
        personal_amount_text: personalAmount,
        description_text: notice.descriptionText,
        payment_text: notice.paymentText,
        participants_text: notice.participantsText,
        participant_count: notice.participantCount,
        participant_1_initials: avatarSlots[0].initials,
        participant_1_avatar: avatarSlots[0].avatarUrl,
        participant_1_bg: avatarSlots[0].color,
        participant_2_initials: avatarSlots[1].initials,
        participant_2_avatar: avatarSlots[1].avatarUrl,
        participant_2_bg: avatarSlots[1].color,
        participant_3_initials: avatarSlots[2].initials,
        participant_3_avatar: avatarSlots[2].avatarUrl,
        participant_3_bg: avatarSlots[2].color,
        participant_4_initials: avatarSlots[3].initials,
        participant_4_avatar: avatarSlots[3].avatarUrl,
        participant_4_bg: avatarSlots[3].color,
        participant_5_initials: avatarSlots[4].initials,
        participant_5_avatar: avatarSlots[4].avatarUrl,
        participant_5_bg: avatarSlots[4].color,
        participant_6_initials: avatarSlots[5].initials,
        participant_6_avatar: avatarSlots[5].avatarUrl,
        participant_6_bg: avatarSlots[5].color,
        event_color: theme.color,
        event_bg: theme.bg,
        event_border: theme.border,
        app_name: APP_NAME,
        app_url: APP_URL,
        from_name: FROM_NAME,
      },
    }),
  })

  return { ok: res.ok, status: res.status, text: await res.text() }
}

function renderTemplateRows(notice: Notice): Array<{ label: string; value: string; value2: string }> {
  const rows = notice.rows
    .filter((row) => !['Hành động', 'Bảng', 'Mã'].includes(row.label))
    .slice(0, 8)
    .map((row) => ({
      label: row.label,
      value: row.value,
      value2: row.value2 || '',
    }))

  while (rows.length < 8) rows.push({ label: '', value: '', value2: '' })
  return rows
}

function diffRows(
  record: Record<string, unknown>,
  oldRecord: Record<string, unknown>,
): Array<{ label: string; value: string; value2?: string }> {
  const ignored = new Set(['created_at', 'updated_at'])
  return Object.keys(record)
    .filter((key) => !ignored.has(key) && JSON.stringify(record[key]) !== JSON.stringify(oldRecord[key]))
    .slice(0, 8)
    .map((key) => ({
      label: `Thay đổi: ${key}`,
      value: val(oldRecord[key]),
      value2: val(record[key]),
    }))
}

function tableLabel(table: string): string {
  const labels: Record<string, string> = {
    nhan_vien: 'Nhân viên',
    phieu_chi: 'Phiếu chi',
    thanh_toan: 'Thanh toán',
    quy_nop: 'Nộp quỹ',
    quy_chi: 'Chi quỹ',
    lich_su_xoa: 'Lịch sử xóa',
  }
  return labels[table] || table
}

function eventLabel(event: DbEvent): string {
  return event === 'INSERT' ? 'Thêm mới' : event === 'UPDATE' ? 'Chỉnh sửa' : 'Xóa'
}

function eventTheme(event: DbEvent): { color: string; bg: string; border: string } {
  if (event === 'INSERT') return { color: '#059669', bg: '#ecfdf5', border: '#a7f3d0' }
  if (event === 'UPDATE') return { color: '#b45309', bg: '#fffbeb', border: '#fde68a' }
  return { color: '#dc2626', bg: '#fef2f2', border: '#fecaca' }
}

async function waitForPhieuChiParticipants(
  sb: any,
  phieuChiId: string,
): Promise<Array<{ nhan_vien_id: string; so_tien_chia: number }>> {
  for (let attempt = 0; attempt < 8; attempt++) {
    const { data, error } = await sb
      .from('chi_tiet_phieu_chi')
      .select('nhan_vien_id, so_tien_chia')
      .eq('phieu_chi_id', phieuChiId)

    if (error) {
      console.error('[notify] chi_tiet_phieu_chi error:', error.message)
      return []
    }

    if (data?.length) return data
    await delay(500)
  }

  return []
}

function personalAmountText(notice: Notice, employeeId: string): string {
  if (notice.table === 'phieu_chi' && employeeId === notice.payerId) return money(notice.payerAmount)
  const amount = notice.sharesByEmployeeId[employeeId]
  if (amount === undefined) return notice.event === 'DELETE' ? '-' : 'Không phát sinh'
  return money(amount)
}

function isEmail(value: unknown): boolean {
  return typeof value === 'string' && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value)
}

function money(value: unknown): string {
  const n = Number(value || 0)
  return new Intl.NumberFormat('vi-VN').format(Math.round(n)) + ' VND'
}

function val(value: unknown): string {
  if (value === null || value === undefined || value === '') return '-'
  if (typeof value === 'object') return JSON.stringify(value)
  return String(value)
}

function initialOf(name: string): string {
  return (name || '?').trim().split(/\s+/).pop()?.charAt(0).toUpperCase() || '?'
}

function initialsOfName(name: string): string {
  const parts = (name || '?').trim().split(/\s+/)
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase()
  return (parts[0].charAt(0) + parts[parts.length - 1].charAt(0)).toUpperCase()
}

function avatarUrl(employee: Employee): string {
  if (employee.avatar_url) return employee.avatar_url
  const name = encodeURIComponent(employee.ho_ten || employee.id)
  return `https://ui-avatars.com/api/?name=${name}&background=191325&color=ffffff&bold=true&size=96`
}

function colorForId(id: string): string {
  const colors = ['#8b5cf6', '#6366f1', '#14b8a6', '#f59e0b', '#ef4444', '#0ea5e9']
  let sum = 0
  for (const ch of id) sum += ch.charCodeAt(0)
  return colors[sum % colors.length]
}

function participantAvatarSlots(
  participants: Array<{ initials: string; avatarUrl: string; color: string }>,
): Array<{ initials: string; avatarUrl: string; color: string }> {
  const slots = participants.slice(0, 6)
  const blankAvatar = 'https://ui-avatars.com/api/?name=%20&background=ffffff&color=ffffff&size=96'
  while (slots.length < 6) slots.push({ initials: '', avatarUrl: blankAvatar, color: '#ffffff' })
  return slots
}

function esc(value: unknown): string {
  return val(value)
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#039;')
}

function ok(msg = 'ok') {
  return new Response(msg, { status: 200 })
}

function delay(ms: number) {
  return new Promise((resolve) => setTimeout(resolve, ms))
}
