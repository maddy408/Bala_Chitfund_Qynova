<?php

namespace App\Controllers;

use App\Core\Controller;
use App\Core\Request;
use App\Core\Response;
use App\Repositories\InstallmentRepository;

class InstallmentController extends Controller
{
    private InstallmentRepository $repository;

    public function __construct()
    {
        $this->repository = new InstallmentRepository();
    }

    public function index(Request $request): void
    {
        Response::success($this->repository->forGroup((int) $request->params['groupId']));
    }

    public function due(Request $request): void
    {
        $groupId = $request->input('group_id') ? (int) $request->input('group_id') : null;
        $status = (string) $request->input('status', '');
        Response::success($this->repository->dueList($groupId, $status));
    }
}
