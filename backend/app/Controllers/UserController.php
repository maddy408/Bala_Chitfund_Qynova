<?php

namespace App\Controllers;

use App\Core\Controller;
use App\Core\Request;
use App\Core\Response;
use App\Helpers\Audit;
use App\Helpers\Paginator;
use App\Repositories\UserRepository;

class UserController extends Controller
{
    private UserRepository $users;

    public function __construct()
    {
        $this->users = new UserRepository();
    }

    public function index(Request $request): void
    {
        $p = Paginator::fromRequest($request, [
            'name' => 'name',
            'username' => 'username',
            'role' => 'role',
            'is_active' => 'is_active',
            'created_at' => 'created_at',
        ], 'name', 'ASC');

        $role = trim((string) $request->input('role', ''));
        if ($role !== '' && !in_array($role, ['owner', 'staff', 'all'], true)) {
            $role = '';
        }

        $statusParam = trim((string) $request->input('status', $request->input('is_active', '')));
        $isActive = match ($statusParam) {
            'active', '1' => 1,
            'inactive', '0' => 0,
            default => null,
        };

        $result = $this->users->paginate(
            [
                'search' => $p['search'],
                'role' => $role,
                'is_active' => $isActive,
            ],
            $p['page'],
            $p['limit'],
            $p['sort_expr'],
            $p['sort_dir']
        );

        Response::success(Paginator::format($result['data'], $result['total'], $p['page'], $p['limit']));
    }

    public function store(Request $request): void
    {
        $data = $this->validate($request->body, [
            'name' => 'required|max:100',
            'username' => 'required|max:50',
            'email' => 'email|max:150',
            'phone' => 'phone',
            'password' => 'required|min:6',
            'role' => 'required|in:owner,staff',
        ]);

        if ($this->users->findByUsername($data['username'])) {
            Response::error('Username is already taken', 422, ['username' => ['Username is already taken']]);
        }

        if (!empty($data['email']) && $this->users->findByEmail($data['email'])) {
            Response::error('Email is already in use', 422, ['email' => ['Email is already in use']]);
        }

        $id = $this->users->create($data);
        Audit::log($request->user['user_id'] ?? null, 'create', 'user', $id);

        Response::success($this->users->findPublicById($id), 'Staff account created', 201);
    }

    public function update(Request $request): void
    {
        $id = (int) $request->params['id'];
        $existing = $this->users->findById($id);
        if (!$existing) {
            Response::error('User not found', 404);
        }

        $data = $this->validate($request->body, [
            'name' => 'required|max:100',
            'email' => 'email|max:150',
            'phone' => 'phone',
            'role' => 'required|in:owner,staff',
            'is_active' => 'in:0,1',
        ]);

        if (!empty($data['email'])) {
            $existingByEmail = $this->users->findByEmail($data['email']);
            if ($existingByEmail && (int) $existingByEmail['id'] !== $id) {
                Response::error('Email is already in use', 422, ['email' => ['Email is already in use']]);
            }
        }

        if (isset($data['password']) && $data['password'] !== '' && strlen((string) $data['password']) < 6) {
            Response::error('Validation failed', 422, ['password' => ['password must be at least 6 characters']]);
        }

        if ($id === (int) ($request->user['user_id'] ?? 0) && array_key_exists('is_active', $data) && !(int) $data['is_active']) {
            Response::error('You cannot deactivate your own account', 422);
        }

        $isCurrentlyActiveOwner = $existing['role'] === 'owner' && (int) $existing['is_active'] === 1;
        $willRemainActiveOwner = ($data['role'] === 'owner') && (!array_key_exists('is_active', $data) || (int) $data['is_active'] === 1);
        if ($isCurrentlyActiveOwner && !$willRemainActiveOwner && $this->users->activeOwnerCount() <= 1) {
            Response::error('Cannot deactivate or demote the last active owner account', 422);
        }

        $this->users->update($id, $data);
        Audit::log($request->user['user_id'] ?? null, 'update', 'user', $id, [
            'reason' => trim((string) $request->input('reason', '')) ?: null,
        ]);

        Response::success($this->users->findPublicById($id), 'Staff account updated');
    }

    public function deactivate(Request $request): void
    {
        $id = (int) $request->params['id'];
        $existing = $this->users->findById($id);
        if (!$existing) {
            Response::error('User not found', 404);
        }
        if ($id === (int) ($request->user['user_id'] ?? 0)) {
            Response::error('You cannot deactivate your own account', 422);
        }
        if (!(int) $existing['is_active']) {
            Response::error('User account is already inactive', 422);
        }
        if ($existing['role'] === 'owner' && $this->users->activeOwnerCount() <= 1) {
            Response::error('Cannot deactivate the last active owner account', 422);
        }

        $reason = trim((string) $request->input('reason', ''));
        $this->users->update($id, ['is_active' => 0]);
        Audit::log($request->user['user_id'] ?? null, 'deactivate', 'user', $id, [
            'username' => $existing['username'],
            'name' => $existing['name'],
            'reason' => $reason !== '' ? $reason : 'Deactivated by owner',
        ]);

        Response::success($this->users->findPublicById($id), 'User account deactivated');
    }

    public function activate(Request $request): void
    {
        $id = (int) $request->params['id'];
        $existing = $this->users->findById($id);
        if (!$existing) {
            Response::error('User not found', 404);
        }
        if ((int) $existing['is_active']) {
            Response::error('User account is already active', 422);
        }

        $reason = trim((string) $request->input('reason', ''));
        $this->users->update($id, ['is_active' => 1]);
        Audit::log($request->user['user_id'] ?? null, 'activate', 'user', $id, [
            'username' => $existing['username'],
            'name' => $existing['name'],
            'reason' => $reason !== '' ? $reason : 'Reactivated by owner',
        ]);

        Response::success($this->users->findPublicById($id), 'User account activated');
    }

    public function destroy(Request $request): void
    {
        $id = (int) $request->params['id'];
        $existing = $this->users->findById($id);
        if (!$existing) {
            Response::error('User not found', 404);
        }
        if ($id === (int) ($request->user['user_id'] ?? 0)) {
            Response::error('You cannot delete your own account', 422);
        }
        if ($existing['role'] === 'owner' && (int) $existing['is_active'] === 1 && $this->users->activeOwnerCount() <= 1) {
            Response::error('Cannot delete the last active owner account', 422);
        }
        if ($this->users->hasActivity($id)) {
            Response::error('Cannot permanently delete this user because they have existing activity or transaction history. Deactivate the account instead.', 422);
        }

        $reason = trim((string) $request->input('reason', ''));
        $this->users->delete($id);
        Audit::log($request->user['user_id'] ?? null, 'delete', 'user', $id, [
            'username' => $existing['username'],
            'name' => $existing['name'],
            'role' => $existing['role'],
            'reason' => $reason !== '' ? $reason : 'Removed unused user account',
        ]);

        Response::success(null, 'User account deleted');
    }
}
