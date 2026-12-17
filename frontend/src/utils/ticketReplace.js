export function getTicketReplaceEligibility(ticket, groupStatus = null, viewerMemberId = null) {
  if (!ticket) {
    return { eligible: false, reason: 'Ticket not found.' };
  }
  const effectiveGroupStatus = groupStatus ?? ticket.group_status ?? 'active';
  if (effectiveGroupStatus !== 'active') {
    return {
      eligible: false,
      reason: `Cannot replace: chit group is ${effectiveGroupStatus}.`,
    };
  }
  if (viewerMemberId !== null && viewerMemberId !== undefined && ticket.member_id !== undefined && ticket.member_id !== null) {
    if (String(ticket.member_id) !== String(viewerMemberId)) {
      return {
        eligible: false,
        reason: 'This ticket has already been transferred to another member.',
      };
    }
  }
  if (ticket.status === 'completed') {
    return {
      eligible: false,
      reason: 'Cannot replace: ticket is already completed.',
    };
  }
  if (ticket.status && ticket.status !== 'active' && ticket.status !== 'won') {
    return {
      eligible: false,
      reason: `Cannot replace: ticket status is ${ticket.status}.`,
    };
  }
  if (ticket.can_replace === false) {
    return {
      eligible: false,
      reason: 'This ticket is not eligible for replacement.',
    };
  }
  return { eligible: true, reason: 'Replace member / transfer ticket' };
}
