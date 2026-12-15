/**
 * Pure helpers for member search, quantity-based ticket assignment, and validation
 * in the New Chit Group workflow.
 */

export function filterMemberOptions(members, query) {
  const list = Array.isArray(members) ? members : [];
  const q = String(query || '').trim().toLowerCase();
  if (!q) return list;
  return list.filter(
    (m) =>
      (m.name || '').toLowerCase().includes(q) ||
      (m.phone || '').toLowerCase().includes(q) ||
      (m.member_code || '').toLowerCase().includes(q)
  );
}

export function getTotalAssignedTickets(selected) {
  return selected.reduce((sum, item) => sum + Math.max(0, Number(item.quantity) || 0), 0);
}

export function buildTicketAssignmentsPayload(selected) {
  let nextTicket = 1;
  const assignments = [];
  for (const item of selected) {
    const qty = Math.max(0, Number(item.quantity) || 0);
    const mid = typeof item.member.id === 'string' && item.member.id.startsWith('offline-')
      ? item.member.id
      : Number(item.member.id);
    for (let i = 0; i < qty; i++) {
      assignments.push({
        member_id: mid,
        ticket_number: nextTicket++,
      });
    }
  }
  return assignments;
}

export function validateGroupMemberAssignments(selected, totalTickets) {
  if (selected.length === 0) return null;
  const count = Number(totalTickets) || 0;
  if (count < 1) {
    return 'Please enter a valid Ticket Count before assigning members.';
  }

  const totalAssigned = getTotalAssignedTickets(selected);
  if (totalAssigned > count) {
    return `Assigned tickets (${totalAssigned}) cannot exceed Ticket Count (${count}).`;
  }

  const seenMembers = new Set();
  for (const item of selected) {
    const rawId = item.member?.id;
    const memberId = rawId !== undefined && rawId !== null ? String(rawId) : '';
    if (!memberId) {
      return 'Invalid member selection found.';
    }
    if (seenMembers.has(memberId)) {
      return `Member "${item.member.name}" is listed more than once.`;
    }
    seenMembers.add(memberId);

    const qty = Number(item.quantity);
    if (!Number.isInteger(qty) || qty < 1) {
      return `Ticket quantity for ${item.member.name} must be at least 1.`;
    }
  }

  return null;
}
