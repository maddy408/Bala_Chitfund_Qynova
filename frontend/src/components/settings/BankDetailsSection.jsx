import { useEffect, useState, useCallback, useRef } from 'react';
import { api } from '../../services/api';
import { useLanguage } from '../../context/LanguageContext';
import { BankIcon } from '../ThemeIcons';
import { EyeIcon, PencilIcon, UserCheckIcon, UserXIcon } from '../ActionIcons';
import SectionCard from './SectionCard';
import ConfirmDialog from '../ConfirmDialog';
import Pagination from '../Pagination';
import SortableTh from '../SortableTh';
import CachedDataBanner from '../CachedDataBanner';
import { usePaginatedParams } from '../../hooks/usePaginatedParams';
import { getFieldErrorMessage } from '../../utils/validation';

const EMPTY_FORM = {
  account_holder_name: '',
  bank_name: '',
  account_number: '',
  ifsc_code: '',
  branch: '',
  account_type: 'current',
  upi_id: '',
  is_default: false,
  is_active: true,
};

function accountToForm(account) {
  if (!account) return { ...EMPTY_FORM };
  return {
    account_holder_name: account.account_holder_name || '',
    bank_name: account.bank_name || '',
    account_number: account.account_number || '',
    ifsc_code: account.ifsc_code || '',
    branch: account.branch || '',
    account_type: account.account_type || 'current',
    upi_id: account.upi_id || '',
    is_default: Boolean(Number(account.is_default)),
    is_active: Boolean(Number(account.is_active)),
  };
}

export default function BankDetailsSection() {
  const { t } = useLanguage();
  const {
    page,
    limit,
    searchInput,
    setSearchInput,
    sortBy,
    sortDir,
    filters,
    setPage,
    setLimit,
    setFilter,
    setSort,
    buildQuery,
  } = usePaginatedParams({
    defaultSortBy: 'bank_name',
    defaultSortDir: 'asc',
    defaultLimit: 10,
    defaultFilters: { status: '' },
  });

  const [accounts, setAccounts] = useState([]);
  const [pagination, setPagination] = useState({ page: 1, limit: 10, total_records: 0, total_pages: 0 });
  const [cacheInfo, setCacheInfo] = useState({ fromCache: false, cachedAt: null });
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [bannerSuccess, setBannerSuccess] = useState('');
  const [togglingId, setTogglingId] = useState(null);
  const [confirmAction, setConfirmAction] = useState(null);

  // Left-side permanent form state: mode is 'add' | 'edit' | 'view'
  const [formMode, setFormMode] = useState('add');
  const [selectedAccount, setSelectedAccount] = useState(null);
  const [form, setForm] = useState({ ...EMPTY_FORM });
  const [formErrors, setFormErrors] = useState({});
  const [formBannerError, setFormBannerError] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const formPanelRef = useRef(null);

  const queryStr = buildQuery();

  const load = useCallback(() => {
    setLoading(true);
    api
      .getWithMeta(`/bank-accounts?${queryStr}`)
      .then(({ data, fromCache, cachedAt }) => {
        if (data.pagination?.total_pages > 0 && page > data.pagination.total_pages) {
          setPage(data.pagination.total_pages);
          return;
        }
        setAccounts(data.items || []);
        setPagination(data.pagination || { page, limit, total_records: 0, total_pages: 0 });
        setCacheInfo({ fromCache, cachedAt });
        setError('');
      })
      .catch((err) => setError(err.message || t('bankDetails.loadFailed')))
      .finally(() => setLoading(false));
  }, [queryStr, page, limit, setPage, t]);

  useEffect(load, [load]);

  function resetToAddMode() {
    setFormMode('add');
    setSelectedAccount(null);
    setForm({ ...EMPTY_FORM });
    setFormErrors({});
    setFormBannerError('');
  }

  function openView(account) {
    setFormMode('view');
    setSelectedAccount(account);
    setForm(accountToForm(account));
    setFormErrors({});
    setFormBannerError('');
    formPanelRef.current?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
  }

  function openEdit(account) {
    setFormMode('edit');
    setSelectedAccount(account);
    setForm(accountToForm(account));
    setFormErrors({});
    setFormBannerError('');
    formPanelRef.current?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
  }

  function updateField(field, value) {
    setForm((prev) => {
      const next = { ...prev, [field]: value };
      if (field === 'is_active' && !value) {
        next.is_default = false;
      }
      return next;
    });
    if (formErrors[field]) {
      setFormErrors((prev) => {
        const next = { ...prev };
        delete next[field];
        return next;
      });
    }
  }

  function validateClient(next) {
    const nextErrors = {};
    if (!next.account_holder_name.trim()) nextErrors.account_holder_name = t('bankDetails.errHolderRequired');
    if (!next.bank_name.trim()) nextErrors.bank_name = t('bankDetails.errBankRequired');
    if (!next.account_number.trim()) nextErrors.account_number = t('bankDetails.errAccountNoRequired');
    if (!next.ifsc_code.trim()) nextErrors.ifsc_code = t('bankDetails.errIfscRequired');
    if (!next.branch.trim()) nextErrors.branch = t('bankDetails.errBranchRequired');
    return nextErrors;
  }

  async function handleSubmit(e) {
    e.preventDefault();
    if (formMode === 'view') return;

    setFormBannerError('');
    setBannerSuccess('');
    const clientErrors = validateClient(form);
    if (Object.keys(clientErrors).length > 0) {
      setFormErrors(clientErrors);
      return;
    }

    setFormErrors({});
    setSubmitting(true);
    const payload = {
      account_holder_name: form.account_holder_name.trim(),
      bank_name: form.bank_name.trim(),
      account_number: form.account_number.trim(),
      ifsc_code: form.ifsc_code.trim().toUpperCase(),
      branch: form.branch.trim(),
      account_type: form.account_type,
      upi_id: form.upi_id.trim() || null,
      is_default: form.is_active && form.is_default ? 1 : 0,
      is_active: form.is_active ? 1 : 0,
    };

    try {
      if (formMode === 'edit' && selectedAccount) {
        await api.put(`/bank-accounts/${selectedAccount.id}`, payload);
      } else {
        await api.post('/bank-accounts', payload);
      }
      resetToAddMode();
      setBannerSuccess(t('bankDetails.savedMsg'));
      load();
    } catch (err) {
      if (err.errors) setFormErrors(err.errors);
      setFormBannerError(err.message || t('bankDetails.saveFailed'));
    } finally {
      setSubmitting(false);
    }
  }

  async function executeStatusChange() {
    if (!confirmAction) return;
    const { type, account } = confirmAction;
    setError('');
    setTogglingId(account.id);
    try {
      await api.post(`/bank-accounts/${account.id}/${type}`, {});
      setBannerSuccess(
        type === 'deactivate'
          ? t('bankDetails.deactivatedMsg', { bank: account.bank_name })
          : t('bankDetails.activatedMsg', { bank: account.bank_name })
      );
      if (selectedAccount?.id === account.id) {
        const nextActive = type === 'activate';
        setSelectedAccount((prev) => (prev ? { ...prev, is_active: nextActive ? 1 : 0 } : prev));
        setForm((prev) => ({
          ...prev,
          is_active: nextActive,
          is_default: nextActive ? prev.is_default : false,
        }));
      }
      setConfirmAction(null);
      load();
    } catch (err) {
      setError(err.message || t('bankDetails.statusChangeFailed'));
    } finally {
      setTogglingId(null);
    }
  }

  function formatAccountType(type) {
    if (type === 'savings') return t('bankDetails.typeSavings');
    if (type === 'overdraft') return t('bankDetails.typeOverdraft');
    return t('bankDetails.typeCurrent');
  }

  const isView = formMode === 'view';
  const isEdit = formMode === 'edit';
  const formHeading = isView
    ? t('bankDetails.viewTitle')
    : isEdit
      ? t('bankDetails.editTitle')
      : t('bankDetails.addTitle');

  const holderError = getFieldErrorMessage(formErrors.account_holder_name);
  const bankError = getFieldErrorMessage(formErrors.bank_name);
  const accountNoError = getFieldErrorMessage(formErrors.account_number);
  const ifscError = getFieldErrorMessage(formErrors.ifsc_code);
  const branchError = getFieldErrorMessage(formErrors.branch);
  const upiError = getFieldErrorMessage(formErrors.upi_id);

  return (
    <SectionCard
      id="section-bank"
      title={t('bankDetails.title')}
      description={t('bankDetails.description')}
      icon={BankIcon}
    >
      <CachedDataBanner fromCache={cacheInfo.fromCache} cachedAt={cacheInfo.cachedAt} />
      {error && <div className="banner-error">{error}</div>}
      {bannerSuccess && <div className="banner-success">{bannerSuccess}</div>}

      <div className="bank-details-layout">
        <div ref={formPanelRef} className="bank-form-panel card-subtle">
          <div className="bank-form-panel-header">
            <h4>{formHeading}</h4>
            {(isEdit || isView) && (
              <button
                type="button"
                className="btn btn-secondary btn-sm"
                onClick={resetToAddMode}
                disabled={submitting}
              >
                {t('bankDetails.addBankAccount')}
              </button>
            )}
          </div>

          <form className="compact-form" onSubmit={handleSubmit} noValidate>
            {formBannerError && <div className="banner-error">{formBannerError}</div>}

            <div className="form-grid form-grid-2">
              <div className={`field${holderError ? ' has-error' : ''}`}>
                <label htmlFor="ba-holder">{t('bankDetails.accountHolderName')} *</label>
                <input
                  id="ba-holder"
                  value={form.account_holder_name}
                  onChange={(e) => updateField('account_holder_name', e.target.value)}
                  maxLength={120}
                  disabled={isView}
                />
                {holderError && <div className="error">{holderError}</div>}
              </div>

              <div className={`field${bankError ? ' has-error' : ''}`}>
                <label htmlFor="ba-bank">{t('bankDetails.bankName')} *</label>
                <input
                  id="ba-bank"
                  value={form.bank_name}
                  onChange={(e) => updateField('bank_name', e.target.value)}
                  maxLength={120}
                  disabled={isView}
                />
                {bankError && <div className="error">{bankError}</div>}
              </div>

              <div className={`field${accountNoError ? ' has-error' : ''}`}>
                <label htmlFor="ba-number">{t('bankDetails.accountNumber')} *</label>
                <input
                  id="ba-number"
                  value={form.account_number}
                  onChange={(e) => updateField('account_number', e.target.value)}
                  maxLength={50}
                  disabled={isView}
                />
                {accountNoError && <div className="error">{accountNoError}</div>}
              </div>

              <div className={`field${ifscError ? ' has-error' : ''}`}>
                <label htmlFor="ba-ifsc">{t('bankDetails.ifsc')} *</label>
                <input
                  id="ba-ifsc"
                  value={form.ifsc_code}
                  onChange={(e) => updateField('ifsc_code', e.target.value.toUpperCase())}
                  maxLength={20}
                  disabled={isView}
                />
                {ifscError && <div className="error">{ifscError}</div>}
              </div>

              <div className={`field${branchError ? ' has-error' : ''}`}>
                <label htmlFor="ba-branch">{t('bankDetails.branch')} *</label>
                <input
                  id="ba-branch"
                  value={form.branch}
                  onChange={(e) => updateField('branch', e.target.value)}
                  maxLength={120}
                  disabled={isView}
                />
                {branchError && <div className="error">{branchError}</div>}
              </div>

              <div className="field">
                <label htmlFor="ba-type">{t('bankDetails.accountType')} *</label>
                <select
                  id="ba-type"
                  value={form.account_type}
                  onChange={(e) => updateField('account_type', e.target.value)}
                  disabled={isView}
                >
                  <option value="current">{t('bankDetails.typeCurrent')}</option>
                  <option value="savings">{t('bankDetails.typeSavings')}</option>
                  <option value="overdraft">{t('bankDetails.typeOverdraft')}</option>
                </select>
              </div>
            </div>

            <div className={`field${upiError ? ' has-error' : ''}`} style={{ marginTop: 8 }}>
              <label htmlFor="ba-upi">{t('bankDetails.upiIdOptional')}</label>
              <input
                id="ba-upi"
                value={form.upi_id}
                onChange={(e) => updateField('upi_id', e.target.value)}
                placeholder="e.g. business@sbi"
                maxLength={120}
                disabled={isView}
              />
              {upiError && <div className="error">{upiError}</div>}
            </div>

            <div className="bank-form-checks">
              <label
                className="bank-check-label"
                style={{
                  cursor: !isView && form.is_active ? 'pointer' : 'not-allowed',
                  opacity: form.is_active ? 1 : 0.6,
                }}
              >
                <input
                  type="checkbox"
                  checked={form.is_default}
                  disabled={isView || !form.is_active}
                  onChange={(e) => updateField('is_default', e.target.checked)}
                />
                <span>{t('bankDetails.setDefault')}</span>
              </label>

              <label
                className="bank-check-label"
                style={{ cursor: isView ? 'not-allowed' : 'pointer' }}
              >
                <input
                  type="checkbox"
                  checked={form.is_active}
                  disabled={isView}
                  onChange={(e) => updateField('is_active', e.target.checked)}
                />
                <span>{t('bankDetails.activeAccount')}</span>
              </label>
            </div>

            <div className="form-actions">
              {isView ? (
                <>
                  <button
                    type="button"
                    className="btn btn-secondary btn-sm"
                    onClick={resetToAddMode}
                  >
                    {t('common.close')}
                  </button>
                  <button
                    type="button"
                    className="btn btn-sm"
                    onClick={() => openEdit(selectedAccount)}
                  >
                    <PencilIcon size={14} />
                    <span>{t('common.edit')}</span>
                  </button>
                </>
              ) : isEdit ? (
                <>
                  <button
                    type="button"
                    className="btn btn-secondary btn-sm"
                    onClick={resetToAddMode}
                    disabled={submitting}
                  >
                    {t('common.cancel')}
                  </button>
                  <button type="submit" className="btn btn-sm" disabled={submitting}>
                    {submitting ? t('common.saving') : t('common.save')}
                  </button>
                </>
              ) : (
                <>
                  <button
                    type="button"
                    className="btn btn-secondary btn-sm"
                    onClick={resetToAddMode}
                    disabled={submitting}
                  >
                    {t('common.clear')}
                  </button>
                  <button type="submit" className="btn btn-sm" disabled={submitting}>
                    {submitting ? t('common.saving') : t('bankDetails.addBankAccount')}
                  </button>
                </>
              )}
            </div>
          </form>
        </div>

        <div className="bank-table-panel">
          <div className="list-toolbar compact-form">
            <div className="field list-toolbar-search">
              <label>{t('common.search')}</label>
              <input
                placeholder={t('bankDetails.searchPlaceholder')}
                value={searchInput}
                onChange={(e) => setSearchInput(e.target.value)}
              />
            </div>
            <div className="field list-toolbar-filter">
              <label>{t('common.status')}</label>
              <select value={filters.status} onChange={(e) => setFilter('status', e.target.value)}>
                <option value="">{t('common.all')}</option>
                <option value="active">{t('common.active')}</option>
                <option value="inactive">{t('common.inactive')}</option>
              </select>
            </div>
          </div>

          {loading ? (
            <div className="empty-state">{t('common.loading')}</div>
          ) : accounts.length === 0 ? (
            <div className="empty-state">{t('bankDetails.noAccounts')}</div>
          ) : (
            <div className="table-wrap">
              <table>
                <thead>
                  <tr>
                    <th>{t('common.sno')}</th>
                    <SortableTh label={t('bankDetails.bankName')} column="bank_name" sortBy={sortBy} sortDir={sortDir} onSort={setSort} />
                    <SortableTh label={t('bankDetails.accountHolderName')} column="account_holder_name" sortBy={sortBy} sortDir={sortDir} onSort={setSort} />
                    <th>{t('bankDetails.accountNumber')}</th>
                    <th>{t('bankDetails.ifsc')}</th>
                    <th>{t('bankDetails.branch')}</th>
                    <SortableTh label={t('bankDetails.accountType')} column="account_type" sortBy={sortBy} sortDir={sortDir} onSort={setSort} />
                    <th>{t('bankDetails.upiId')}</th>
                    <SortableTh label={t('common.status')} column="is_active" sortBy={sortBy} sortDir={sortDir} onSort={setSort} />
                    <th>{t('common.actions')}</th>
                  </tr>
                </thead>
                <tbody>
                  {accounts.map((acc, idx) => {
                    const isActive = Boolean(Number(acc.is_active));
                    const isDefault = Boolean(Number(acc.is_default));
                    const isToggling = togglingId === acc.id;
                    const isSelected = selectedAccount?.id === acc.id;
                    return (
                      <tr
                        key={acc.id}
                        className={isSelected ? 'bank-row-selected' : undefined}
                        style={{ opacity: isActive ? 1 : 0.72 }}
                      >
                        <td>{(pagination.page - 1) * pagination.limit + idx + 1}</td>
                        <td>
                          <strong>{acc.bank_name}</strong>
                          {isDefault && (
                            <span className="badge badge-info" style={{ marginLeft: 6 }}>
                              {t('bankDetails.defaultBadge')}
                            </span>
                          )}
                        </td>
                        <td>{acc.account_holder_name}</td>
                        <td>{acc.account_number}</td>
                        <td>{acc.ifsc_code}</td>
                        <td>{acc.branch}</td>
                        <td>{formatAccountType(acc.account_type)}</td>
                        <td>{acc.upi_id || '-'}</td>
                        <td>
                          <span className={`badge ${isActive ? 'badge-success' : 'badge-neutral'}`}>
                            {isActive ? t('common.active') : t('common.inactive')}
                          </span>
                        </td>
                        <td>
                          <div className="action-group">
                            <button
                              type="button"
                              className="btn-icon"
                              title={t('common.view')}
                              aria-label={t('common.view')}
                              onClick={() => openView(acc)}
                            >
                              <EyeIcon size={14} />
                            </button>
                            <button
                              type="button"
                              className="btn-icon"
                              title={t('common.edit')}
                              aria-label={t('common.edit')}
                              onClick={() => openEdit(acc)}
                            >
                              <PencilIcon size={14} />
                            </button>
                            <button
                              type="button"
                              className={`btn-icon ${isActive ? 'btn-icon-danger' : 'btn-icon-success'}`}
                              title={isActive ? t('bankDetails.deactivate') : t('bankDetails.activate')}
                              aria-label={isActive ? t('bankDetails.deactivate') : t('bankDetails.activate')}
                              disabled={isToggling}
                              onClick={() =>
                                setConfirmAction({
                                  type: isActive ? 'deactivate' : 'activate',
                                  account: acc,
                                })
                              }
                            >
                              {isActive ? <UserXIcon size={14} /> : <UserCheckIcon size={14} />}
                            </button>
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}

          <Pagination
            page={pagination.page}
            limit={pagination.limit}
            totalRecords={pagination.total_records}
            totalPages={pagination.total_pages}
            onPageChange={setPage}
            onLimitChange={setLimit}
            disabled={loading}
          />
        </div>
      </div>

      {confirmAction && (
        <ConfirmDialog
          title={
            confirmAction.type === 'deactivate'
              ? t('bankDetails.deactivateTitle')
              : t('bankDetails.activateTitle')
          }
          message={
            confirmAction.type === 'deactivate'
              ? t('bankDetails.deactivateConfirm', {
                  bank: confirmAction.account.bank_name,
                  number: confirmAction.account.account_number,
                })
              : t('bankDetails.activateConfirm', {
                  bank: confirmAction.account.bank_name,
                  number: confirmAction.account.account_number,
                })
          }
          confirmLabel={
            confirmAction.type === 'deactivate'
              ? t('bankDetails.deactivate')
              : t('bankDetails.activate')
          }
          variant={confirmAction.type === 'deactivate' ? 'danger' : 'primary'}
          onConfirm={executeStatusChange}
          onCancel={() => setConfirmAction(null)}
        />
      )}
    </SectionCard>
  );
}
