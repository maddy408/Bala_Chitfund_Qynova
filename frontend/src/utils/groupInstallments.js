function round2(n) {
  return Math.round((Number(n) + Number.EPSILON) * 100) / 100;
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

    for (const t of tickets) {
      sumDue += Number(t.due_amount || 0);
      sumExtra += Number(t.winner_extra_amount || 0);
      sumPaid += Number(t.paid_amount || 0);
      if (t.due_date && (!minDueDate || t.due_date < minDueDate)) {
        minDueDate = t.due_date;
      }
      if (t.status === 'overdue') hasOverdue = true;
      if (t.has_pending_sync || t.is_offline) hasPendingSync = true;
    }

    sumDue = round2(sumDue);
    sumExtra = round2(sumExtra);
    sumPaid = round2(sumPaid);
    const balance = Math.max(0, round2(sumDue - sumPaid));

    let status;
    if (balance <= 0.009) {
      status = 'paid';
    } else if (sumPaid > 0.009) {
      status = 'partial';
    } else if (hasOverdue) {
      status = 'overdue';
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
