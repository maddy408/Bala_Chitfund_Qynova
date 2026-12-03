/**
 * Calculates default Monthly Installment = Chit Value / Duration (Months).
 * Ticket Count does not affect this formula.
 *
 * @param {string|number} chitValueRaw
 * @param {string|number} durationMonthsRaw
 * @returns {string}
 */
export function calculateMonthlyInstallment(chitValueRaw, durationMonthsRaw) {
  const chitStr = String(chitValueRaw ?? '').trim();
  const durationStr = String(durationMonthsRaw ?? '').trim();
  if (!chitStr || !durationStr) return '';

  const chitValue = Number(chitStr);
  const durationMonths = Number(durationStr);

  if (
    !Number.isFinite(chitValue) ||
    chitValue <= 0 ||
    !Number.isFinite(durationMonths) ||
    !Number.isInteger(durationMonths) ||
    durationMonths <= 0
  ) {
    return '';
  }

  const raw = chitValue / durationMonths;
  if (!Number.isFinite(raw) || raw <= 0) return '';

  const rounded = Math.round(raw * 100) / 100;
  return rounded > 0 ? String(rounded) : '';
}

/**
 * Validates Chit Group form fields.
 * Returns a field -> string[] map matching backend validation shape.
 */
export function validateGroupForm(form) {
  const errors = {};

  if (!String(form.name ?? '').trim()) {
    errors.name = ['Group name is required.'];
  }

  const chitStr = String(form.chit_value ?? '').trim();
  if (!chitStr) {
    errors.chit_value = ['Chit value is required.'];
  } else {
    const chitVal = Number(chitStr);
    if (!Number.isFinite(chitVal) || chitVal <= 0) {
      errors.chit_value = ['Chit value must be greater than zero.'];
    }
  }

  const ticketStr = String(form.ticket_count ?? '').trim();
  if (!ticketStr) {
    errors.ticket_count = ['Ticket count is required.'];
  } else {
    const ticketVal = Number(ticketStr);
    if (!Number.isFinite(ticketVal) || !Number.isInteger(ticketVal) || ticketVal < 1) {
      errors.ticket_count = ['Ticket count must be at least 1.'];
    }
  }

  const durationStr = String(form.duration_months ?? '').trim();
  if (!durationStr) {
    errors.duration_months = ['Duration is required.'];
  } else {
    const durationVal = Number(durationStr);
    if (!Number.isFinite(durationVal) || durationVal === 0) {
      errors.duration_months = ['Duration must be greater than zero.'];
    } else if (!Number.isInteger(durationVal) || durationVal < 1) {
      errors.duration_months = ['Duration must be a whole number of at least 1 month.'];
    }
  }

  if (!String(form.start_date ?? '').trim()) {
    errors.start_date = ['Start date is required.'];
  }

  const instStr = String(form.monthly_installment ?? '').trim();
  if (!instStr) {
    errors.monthly_installment = ['Monthly installment is required.'];
  } else {
    const instVal = Number(instStr);
    if (!Number.isFinite(instVal) || instVal <= 0) {
      errors.monthly_installment = ['Monthly installment must be greater than zero.'];
    }
  }

  const auctionDayStr = String(form.auction_day_of_month ?? '').trim();
  if (auctionDayStr !== '') {
    const dayVal = Number(auctionDayStr);
    if (!Number.isFinite(dayVal) || !Number.isInteger(dayVal) || dayVal < 1 || dayVal > 31) {
      errors.auction_day_of_month = ['Auction day of month must be between 1 and 31.'];
    }
  }

  const winnerExtraStr = String(form.winner_extra_monthly_amount ?? '').trim();
  if (winnerExtraStr !== '') {
    const extraVal = Number(winnerExtraStr);
    if (!Number.isFinite(extraVal) || extraVal < 0) {
      errors.winner_extra_monthly_amount = ['Extra monthly amount cannot be negative.'];
    }
  }

  return errors;
}
