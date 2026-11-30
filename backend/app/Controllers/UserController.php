<?php

namespace App\Controllers;

use App\Core\Controller;
use App\Core\Request;
use App\Core\Response;
use App\Helpers\Audit;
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
        Response::success($this->users->all());
    }

    public function store(Request $request): void
    {
        $data = $this->validate($request->body, [
            'name' => 'required|max:100',
            'username' => 'required|max:50',
            'password' => 'required|min:6',
            'role' => 'required|in:owner,staff',
        ]);

        if ($this->users->findByUsername($data['username'])) {
            Response::error('Username is already taken', 422, ['username' => ['Username is already taken']]);
        }

        $id = $this->users->create($data);
        Audit::log($request->user['user_id'] ?? null, 'create', 'user', $id);

        Response::success($this->users->findById($id), 'Staff account created', 201);
    }

    public function update(Request $request): void
    {
        $id = (int) $request->params['id'];
        $data = $this->validate($request->body, [
            'name' => 'required|max:100',
            'role' => 'required|in:owner,staff',
        ]);

        $this->users->update($id, $data);
        Audit::log($request->user['user_id'] ?? null, 'update', 'user', $id);

        Response::success($this->users->findById($id), 'Staff account updated');
    }
}
