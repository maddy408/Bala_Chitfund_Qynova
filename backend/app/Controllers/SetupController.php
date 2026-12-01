<?php

namespace App\Controllers;

use App\Core\Controller;
use App\Core\Request;
use App\Core\Response;
use App\Repositories\UserRepository;
use App\Services\LicenseService;

/**
 * First-run only: creates the Owner account after a fresh activation, before
 * any login exists. Refuses once a single user already exists — after that,
 * account creation goes through the normal owner-only /api/users endpoint.
 */
class SetupController extends Controller
{
    public function status(Request $request): void
    {
        $hasUsers = !empty((new UserRepository())->all());
        $licenseOk = (new LicenseService())->validateForGate()['valid'];
        Response::success(['needs_owner_setup' => $licenseOk && !$hasUsers]);
    }

    public function createOwner(Request $request): void
    {
        if (!(new LicenseService())->validateForGate()['valid']) {
            Response::error('License must be activated before creating the owner account', 403);
        }

        if (!empty((new UserRepository())->all())) {
            Response::error('An owner account already exists. Use the normal login screen.', 422);
        }

        $data = $this->validate($request->body, [
            'name' => 'required|max:100',
            'username' => 'required|max:50',
            'email' => 'email|max:150',
            'phone' => 'phone',
            'password' => 'required|min:6',
        ]);

        $users = new UserRepository();
        $id = $users->create([
            'name' => $data['name'],
            'username' => $data['username'],
            'email' => $data['email'] ?? null,
            'phone' => $data['phone'] ?? null,
            'password' => $data['password'],
            'role' => 'owner',
        ]);

        Response::success($users->findPublicById($id), 'Owner account created', 201);
    }
}
