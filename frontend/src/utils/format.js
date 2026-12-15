export function formatCurrency(value) {
  const num = Number(value || 0);
  return new Intl.NumberFormat('en-IN', {
    style: 'currency',
    currency: 'INR',
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  }).format(num);
}

export function formatDate(value) {
  if (!value) return '-';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value;
  return date.toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' });
}

export function formatPaymentMode(mode, t = null) {
  if (mode === 'cash') return t ? t('common.cash') : 'Cash';
  if (mode === 'upi') return t ? t('common.upi') : 'UPI';
  if (mode === 'bank_transfer') return t ? t('common.bankTransfer') : 'Bank Transfer';
  if (mode === 'cheque') return t ? t('common.cheque') : 'Cheque';
  return mode || '-';
}

export function formatChequeSummary(row) {
  if (!row || row.payment_mode !== 'cheque') return '';
  const parts = [];
  if (row.cheque_number) parts.push(`#${row.cheque_number}`);
  if (row.cheque_date) parts.push(formatDate(row.cheque_date));
  if (row.cheque_bank) parts.push(row.cheque_bank);
  return parts.join(' · ');
}
