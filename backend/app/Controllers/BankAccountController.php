<?php

namespace App\Controllers;

use App\Core\Controller;
use App\Core\Request;
use App\Core\Response;
use App\Helpers\Audit;
use App\Helpers\Paginator;
use App\Repositories\BankAccountRepository;

class BankAccountController extends Controller
{
    private BankAccountRepository $accounts;

    public function __construct()
    {
        $this->accounts = new BankAccountRepository();
    }

    public function index(Request $request): void
    {
        $p = Paginator::fromRequest($request, [
            'bank_name' => 'ba.bank_name',
            'account_holder_name' => 'ba.account_holder_name',
            'account_type' => 'ba.account_type',
            'is_active' => 'ba.is_active',
            'created_at' => 'ba.created_at',
        ], 'bank_name', 'ASC');

        $status = trim((string) $request->input('status', ''));
        $isActive = match ($status) {
            'active' => '1',
            'inactive' => '0',
            default => '',
        };

        $result = $this->accounts->paginate([
            'is_active' => $isActive,
            'search' => $p['search'],
        ], $p['page'], $p['limit'], $p['sort_expr'], $p['sort_dir']);

        Response::success(Paginator::format($result['data'], $result['total'], $p['page'], $p['limit']));
    }

    public function options(Request $request): void
    {
        $includeInactive = in_array(strtolower((string) $request->input('include_inactive', '0')), ['1', 'true', 'yes'], true);
        Response::success($this->accounts->options($includeInactive));
    }

    public function store(Request $request): void
    {
        $payload = $this->validatePayload($request->body);
        $created = $this->accounts->create($payload, $request->user['user_id'] ?? null);

        Audit::log($request->user['user_id'] ?? null, 'create_bank_account', 'bank_account', (int) $created['id'], [
            'bank_name' => $created['bank_name'],
            'account_number' => $created['account_number'],
        ]);

        Response::success($created, 'Bank account added', 201);
    }

    public function update(Request $request): void
    {
        $id = (int) $request->params['id'];
        $existing = $this->accounts->find($id);
        if (!$existing) {
            Response::error('Bank account not found', 404);
        }

        $payload = $this->validatePayload($request->body);
        $updated = $this->accounts->update($id, $payload);

        Audit::log($request->user['user_id'] ?? null, 'update_bank_account', 'bank_account', $id, [
            'bank_name' => $updated['bank_name'],
            'account_number' => $updated['account_number'],
            'is_active' => (int) $updated['is_active'],
            'is_default' => (int) $updated['is_default'],
        ]);

        Response::success($updated, 'Bank account updated');
    }

    public function deactivate(Request $request): void
    {
        $id = (int) $request->params['id'];
        $existing = $this->accounts->find($id);
        if (!$existing) {
            Response::error('Bank account not found', 404);
        }

        $updated = $this->accounts->setActive($id, false);
        Audit::log($request->user['user_id'] ?? null, 'deactivate_bank_account', 'bank_account', $id);
        Response::success($updated, 'Bank account deactivated');
    }

    public function activate(Request $request): void
    {
        $id = (int) $request->params['id'];
        $existing = $this->accounts->find($id);
        if (!$existing) {
            Response::error('Bank account not found', 404);
        }

        $updated = $this->accounts->setActive($id, true);
        Audit::log($request->user['user_id'] ?? null, 'activate_bank_account', 'bank_account', $id);
        Response::success($updated, 'Bank account activated');
    }

    private function validatePayload(array $body): array
    {
        $data = $this->validate($body, [
            'account_holder_name' => 'required',
            'bank_name' => 'required',
            'account_number' => 'required',
            'ifsc_code' => 'required',
            'branch' => 'required',
            'account_type' => 'required|in:savings,current,overdraft',
        ]);

        $holder = trim((string) $data['account_holder_name']);
        $bankName = trim((string) $data['bank_name']);
        $accountNo = trim((string) $data['account_number']);
        $ifsc = strtoupper(trim((string) $data['ifsc_code']));
        $branch = trim((string) $data['branch']);
        $upiId = isset($body['upi_id']) ? trim((string) $body['upi_id']) : '';

        $errors = [];
        if (mb_strlen($holder) > 120) {
            $errors['account_holder_name'] = ['Account holder name must be 120 characters or fewer.'];
        }
        if (mb_strlen($bankName) > 120) {
            $errors['bank_name'] = ['Bank name must be 120 characters or fewer.'];
        }
        if (!preg_match('/^[A-Za-z0-9\-\s]{4,35}$/', $accountNo)) {
            $errors['account_number'] = ['Enter a valid account number (4–35 alphanumeric characters).'];
        }
        if (!preg_match('/^[A-Z0-9]{4,20}$/', $ifsc)) {
            $errors['ifsc_code'] = ['Enter a valid IFSC code (e.g. SBIN0001234).'];
        }
        if (mb_strlen($branch) > 120) {
            $errors['branch'] = ['Branch must be 120 characters or fewer.'];
        }
        if ($upiId !== '' && !preg_match('/^[a-zA-Z0-9.\-_]{2,}@[a-zA-Z0-9.\-_]{2,}$/', $upiId)) {
            $errors['upi_id'] = ['Enter a valid UPI ID (e.g. name@bank).'];
        }

        if (!empty($errors)) {
            Response::error('Validation failed', 422, $errors);
        }

        return [
            'account_holder_name' => $holder,
            'bank_name' => $bankName,
            'account_number' => $accountNo,
            'ifsc_code' => $ifsc,
            'branch' => $branch,
            'account_type' => $data['account_type'],
            'upi_id' => $upiId !== '' ? $upiId : null,
            'is_default' => !empty($body['is_default']) ? 1 : 0,
            'is_active' => array_key_exists('is_active', $body) ? (!empty($body['is_active']) ? 1 : 0) : 1,
        ];
    }
}
