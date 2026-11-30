<?php

namespace App\Controllers;

use App\Core\Controller;
use App\Core\Request;
use App\Core\Response;
use App\Repositories\UserRepository;
use App\Services\AuthService;

class AuthController extends Controller
{
    public function login(Request $request): void
    {
        $data = $this->validate($request->body, [
            'username' => 'required',
            'password' => 'required',
        ]);

        $result = (new AuthService())->login($data['username'], $data['password']);

        if (!$result) {
            Response::error('Invalid username or password', 401);
        }

        Response::success($result, 'Login successful');
    }

    public function me(Request $request): void
    {
        $user = (new UserRepository())->findById((int) $request->user['user_id']);

        if (!$user) {
            Response::error('User not found', 404);
        }

        Response::success((new AuthService())->publicUser($user));
    }
}
