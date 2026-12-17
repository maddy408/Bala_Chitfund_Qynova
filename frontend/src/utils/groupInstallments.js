function round2(n) {
  return Math.round((Number(n) + Number.EPSILON) * 100) / 100;
}

export function getLocalTodayStr() {
  const now = new Date();
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
}

export function addMonthsToDateStr(dateStr, monthsToAdd) {
  const match = String(dateStr || '').trim().match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (!match) return String(dateStr || '');
  const year = Number(match[1]);
  const monthIndex = Number(match[2]) - 1;
  const day = Number(match[3]);
  const totalMonths = year * 12 + monthIndex + Number(monthsToAdd || 0);
  const targetYear = Math.floor(totalMonths / 12);
  const targetMonthIndex = ((totalMonths % 12) + 12) % 12;
  const daysInTargetMonth = new Date(Date.UTC(targetYear, targetMonthIndex + 1, 0)).getUTCDate();
  const targetDay = Math.min(day, daysInTargetMonth);
  return `${targetYear}-${String(targetMonthIndex + 1).padStart(2, '0')}-${String(targetDay).padStart(2, '0')}`;
}

export function getEffectiveInstallmentStatus(inst, todayStr = getLocalTodayStr()) {
  const dueAmt = Number(inst?.due_amount || 0);
  const paidAmt = Number(inst?.paid_amount || 0);
  const rem = Math.max(0, round2(dueAmt - paidAmt));
  if (inst?.is_paid || inst?.status === 'paid' || rem <= 0.009) {
    return 'paid';
  }
  if (inst?.due_date ? String(inst.due_date) < todayStr : inst?.status === 'overdue') {
    return 'overdue';
  }
  if (paidAmt > 0.009 || inst?.status === 'partial') {
    return 'partial';
  }
  return 'pending';
}

export function matchesInstallmentStatusFilter(inst, statusFilter, todayStr = getLocalTodayStr()) {
  if (!statusFilter) return true;
  const dueAmt = Number(inst?.due_amount || 0);
  const paidAmt = Number(inst?.paid_amount || 0);
  const rem = Math.max(0, round2(dueAmt - paidAmt));
  const isPaid = Boolean(inst?.is_paid || inst?.status === 'paid' || rem <= 0.009);
  const isOverdue = !isPaid && (inst?.due_date ? String(inst.due_date) < todayStr : inst?.status === 'overdue');

  if (statusFilter === 'paid') return isPaid;
  if (statusFilter === 'unpaid') return !isPaid;
  if (statusFilter === 'collected') return isPaid || paidAmt > 0.009;
  if (statusFilter === 'pending') return !isPaid && !isOverdue;
  if (statusFilter === 'overdue') return isOverdue;
  if (statusFilter === 'partial') return !isPaid && paidAmt > 0.009;
  return inst?.status === statusFilter;
}

function compareTickets(a, b) {
  return String(a?.ticket_number ?? '').localeCompare(String(b?.ticket_number ?? ''), undefined, {
    numeric: true,
    sensitivity: 'base',
  });
}

export function unwrapInstallmentRows(items) {
  const out = [];
  for (const item of items || []) {
    if (!item) continue;
    if (Array.isArray(item.tickets) && item.tickets.length > 0) {
      out.push(...item.tickets);
    } else {
      out.push(item);
    }
  }
  return out;
}

export function groupInstallmentRows(items) {
  const buckets = new Map();
  for (const raw of unwrapInstallmentRows(items)) {
    const memberId = raw.member_id ?? '';
    const groupId = raw.group_id ?? '';
    const instNum = raw.installment_number ?? '';
    const key = `${memberId}:${groupId}:${instNum}`;
    if (!buckets.has(key)) {
      buckets.set(key, []);
    }
    buckets.get(key).push(raw);
  }

  const grouped = [];
  for (const [, rawTickets] of buckets.entries()) {
    const tickets = [...rawTickets].sort(compareTickets);
    const first = tickets[0];
    let sumDue = 0;
    let sumExtra = 0;
    let sumPaid = 0;
    let minDueDate = first.due_date;
    let hasOverdue = false;
    let hasPendingSync = false;

    const todayStr = getLocalTodayStr();
    for (const t of tickets) {
      const tDue = Number(t.due_amount || 0);
      const tPaid = Number(t.paid_amount || 0);
      sumDue += tDue;
      sumExtra += Number(t.winner_extra_amount || 0);
      sumPaid += tPaid;
      if (t.due_date && (!minDueDate || t.due_date < minDueDate)) {
        minDueDate = t.due_date;
      }
      const tRem = round2(tDue - tPaid);
      if (t.status !== 'paid' && tRem > 0.009 && (t.status === 'overdue' || (t.due_date && String(t.due_date) < todayStr))) {
        hasOverdue = true;
      }
      if (t.has_pending_sync || t.is_offline) hasPendingSync = true;
    }

    sumDue = round2(sumDue);
    sumExtra = round2(sumExtra);
    sumPaid = round2(sumPaid);
    const balance = Math.max(0, round2(sumDue - sumPaid));

    let status;
    if (balance <= 0.009) {
      status = 'paid';
    } else if (hasOverdue) {
      status = 'overdue';
    } else if (sumPaid > 0.009) {
      status = 'partial';
    } else {
      status = 'pending';
    }

    grouped.push({
      id: `grp-${first.member_id}-${first.group_id}-${first.installment_number}`,
      is_grouped: true,
      member_id: first.member_id,
      member_name: first.member_name,
      member_code: first.member_code,
      member_phone: first.member_phone,
      group_id: first.group_id,
      group_name: first.group_name,
      group_code: first.group_code,
      group_status: first.group_status,
      base_monthly_installment: first.base_monthly_installment,
      installment_number: first.installment_number,
      due_date: minDueDate,
      due_amount: sumDue,
      winner_extra_amount: sumExtra,
      paid_amount: sumPaid,
      balance,
      status,
      is_paid: status === 'paid',
      has_pending_sync: hasPendingSync,
      ticket_count: tickets.length,
      ticket_numbers: tickets.map((t) => t.ticket_number),
      tickets,
      installment_id: tickets.length === 1 ? first.id : null,
      group_ticket_id: tickets.length === 1 ? first.group_ticket_id : null,
      ticket_number: tickets.length === 1 ? first.ticket_number : null,
    });
  }

  return grouped;
}

export function allocateAmountAcrossTickets(tickets, totalAmount) {
  const sorted = [...(tickets || [])].sort(compareTickets);
  let remainingToAllocate = Math.max(0, round2(Number(totalAmount) || 0));

  return sorted.map((ticket) => {
    const due = Number(ticket.due_amount || 0);
    const paid = Number(ticket.paid_amount || 0);
    const remaining = Math.max(0, round2(due - paid));
    if (remaining <= 0 || remainingToAllocate <= 0) {
      return {
        ticket,
        remaining,
        amount: 0,
        remainingAfter: remaining,
      };
    }
    const alloc = round2(Math.min(remaining, remainingToAllocate));
    remainingToAllocate = round2(remainingToAllocate - alloc);
    return {
      ticket,
      remaining,
      amount: alloc,
      remainingAfter: Math.max(0, round2(remaining - alloc)),
    };
  });
}
