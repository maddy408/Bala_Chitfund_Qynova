/**
 * Pure helpers for member search, duplicate prevention, and ticket assignment
 * in the New Chit Group workflow.
 */

export function filterMemberOptions(members, query) {
  const q = String(query || '').trim().toLowerCase();
  if (!q) return members;
  return members.filter(
    (m) =>
      (m.name || '').toLowerCase().includes(q) ||
      (m.phone || '').toLowerCase().includes(q) ||
      (m.member_code || '').toLowerCase().includes(q)
  );
}

export function getUnassignedTicketNumbers(totalTickets, selected, takenNumbers = new Set()) {
  const count = Math.max(0, Number(totalTickets) || 0);
  const usedInDraft = new Set(
    selected
      .map((s) => Number(s.ticket_number))
      .filter((n) => Number.isInteger(n) && n >= 1 && n <= count)
  );
  const available = [];
  for (let n = 1; n <= count; n++) {
    if (!takenNumbers.has(n) && !usedInDraft.has(n)) {
      available.push(n);
    }
  }
  return available;
}

export function reconcileSelectedTickets(selected, nextTotalTickets) {
  const count = Math.max(0, Number(nextTotalTickets) || 0);
  const used = new Set();

  const kept = selected.map((item) => {
    const num = Number(item.ticket_number);
    if (Number.isInteger(num) && num >= 1 && num <= count && !used.has(num)) {
      used.add(num);
      return { ...item, ticket_number: num };
    }
    return { ...item, ticket_number: '' };
  });

  let nextNum = 1;
  return kept.map((item) => {
    if (item.ticket_number !== '') return item;
    while (nextNum <= count && used.has(nextNum)) {
      nextNum++;
    }
    if (nextNum <= count) {
      used.add(nextNum);
      return { ...item, ticket_number: nextNum };
    }
    return item;
  });
}

export function validateGroupMemberAssignments(selected, totalTickets) {
  if (selected.length === 0) return null;
  const count = Number(totalTickets) || 0;
  if (count < 1) {
    return 'Please enter a valid Ticket Count before assigning members.';
  }
  if (selected.length > count) {
    return `Selected members (${selected.length}) cannot exceed Ticket Count (${count}).`;
  }

  const seenMembers = new Set();
  const seenTickets = new Set();

  for (const item of selected) {
    const memberId = Number(item.member?.id);
    if (!memberId) {
      return 'Invalid member selection found.';
    }
    if (seenMembers.has(memberId)) {
      return `Member "${item.member.name}" is selected more than once.`;
    }
    seenMembers.add(memberId);

    const ticketNum = Number(item.ticket_number);
    if (!Number.isInteger(ticketNum) || ticketNum < 1 || ticketNum > count) {
      return `Please assign a valid ticket number (1-${count}) for ${item.member.name}.`;
    }
    if (seenTickets.has(ticketNum)) {
      return `Ticket #${ticketNum} is assigned to more than one member.`;
    }
    seenTickets.add(ticketNum);
  }

  return null;
}
