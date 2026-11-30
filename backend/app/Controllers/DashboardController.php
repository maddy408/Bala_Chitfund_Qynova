<?php

namespace App\Controllers;

use App\Core\Controller;
use App\Core\Request;
use App\Core\Response;
use App\Services\DashboardService;

class DashboardController extends Controller
{
    public function summary(Request $request): void
    {
        Response::success((new DashboardService())->summary());
    }
}
