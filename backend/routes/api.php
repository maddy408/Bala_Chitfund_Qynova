<?php

use App\Controllers\AuthController;
use App\Controllers\DashboardController;
use App\Controllers\MemberController;
use App\Controllers\ChitGroupController;
use App\Controllers\GroupTicketController;
use App\Controllers\InstallmentController;
use App\Controllers\PaymentController;
use App\Controllers\AuctionController;
use App\Controllers\PrizePaymentController;
use App\Controllers\ReportController;
use App\Controllers\SettingsController;
use App\Controllers\MessageTemplateController;
use App\Controllers\UserController;
use App\Controllers\BackupController;
use App\Controllers\LicenseController;
use App\Controllers\SetupController;
use App\Core\Router;
use App\Middleware\AuthMiddleware;
use App\Middleware\RoleMiddleware;
use App\Middleware\LicenseMiddleware;

$router = new Router();

$auth = new AuthMiddleware();
$ownerOnly = new RoleMiddleware(['owner']);
$license = new LicenseMiddleware();

// ---- License activation & first-run owner setup (no auth token exists yet) ----
// Deliberately NOT behind $license or $auth — these ARE the pre-activation flow.
$router->get('/api/license/device-id', [LicenseController::class, 'deviceId']);
$router->get('/api/license/status', [LicenseController::class, 'status']);
$router->post('/api/license/import', [LicenseController::class, 'import']);
$router->put('/api/license/device-name', [LicenseController::class, 'setDeviceName']);
$router->get('/api/setup/status', [SetupController::class, 'status']);
$router->post('/api/setup/create-owner', [SetupController::class, 'createOwner']);

// ---- Auth ----
$router->post('/api/auth/login', [AuthController::class, 'login'], [$license]);
$router->get('/api/auth/me', [AuthController::class, 'me'], [$license, $auth]);

// ---- Dashboard ----
$router->get('/api/dashboard/summary', [DashboardController::class, 'summary'], [$license, $auth]);

// ---- Members ----
$router->get('/api/members', [MemberController::class, 'index'], [$license, $auth]);
$router->get('/api/members/{id}', [MemberController::class, 'show'], [$license, $auth]);
$router->post('/api/members', [MemberController::class, 'store'], [$license, $auth]);
$router->put('/api/members/{id}', [MemberController::class, 'update'], [$license, $auth]);
$router->delete('/api/members/{id}', [MemberController::class, 'destroy'], [$license, $auth]);
$router->get('/api/members/{id}/ledger', [MemberController::class, 'ledger'], [$license, $auth]);

// ---- Chit Groups ----
$router->get('/api/groups', [ChitGroupController::class, 'index'], [$license, $auth]);
$router->get('/api/groups/{id}', [ChitGroupController::class, 'show'], [$license, $auth]);
$router->post('/api/groups', [ChitGroupController::class, 'store'], [$license, $auth]);
$router->put('/api/groups/{id}', [ChitGroupController::class, 'update'], [$license, $auth]);

// ---- Tickets ----
$router->get('/api/groups/{groupId}/tickets', [GroupTicketController::class, 'index'], [$license, $auth]);
$router->post('/api/groups/{groupId}/tickets', [GroupTicketController::class, 'store'], [$license, $auth]);

// ---- Installments ----
$router->get('/api/groups/{groupId}/installments', [InstallmentController::class, 'index'], [$license, $auth]);
$router->get('/api/installments/due', [InstallmentController::class, 'due'], [$license, $auth]);

// ---- Payments / Collections ----
$router->get('/api/payments', [PaymentController::class, 'index'], [$license, $auth]);
$router->post('/api/payments', [PaymentController::class, 'store'], [$license, $auth]);
$router->get('/api/payments/{id}/receipt', [PaymentController::class, 'receipt'], [$license, $auth]);

// ---- Auctions ----
$router->get('/api/auctions', [AuctionController::class, 'index'], [$license, $auth]);
$router->get('/api/auctions/{id}', [AuctionController::class, 'show'], [$license, $auth]);
$router->post('/api/auctions', [AuctionController::class, 'store'], [$license, $auth]);
$router->post('/api/auctions/{id}/bids', [AuctionController::class, 'addBid'], [$license, $auth]);
$router->post('/api/auctions/{id}/finalize', [AuctionController::class, 'finalize'], [$license, $auth]);

// ---- Prize Payments ----
$router->get('/api/prize-payments', [PrizePaymentController::class, 'index'], [$license, $auth]);
$router->post('/api/prize-payments/{auctionId}/approve', [PrizePaymentController::class, 'approve'], [$license, $auth, $ownerOnly]);
$router->post('/api/prize-payments/{auctionId}/disburse', [PrizePaymentController::class, 'disburse'], [$license, $auth]);

// ---- Reports ----
$router->get('/api/reports/{type}', [ReportController::class, 'generate'], [$license, $auth]);

// ---- Message templates / WhatsApp ----
$router->get('/api/message-templates', [MessageTemplateController::class, 'index'], [$license, $auth]);
$router->put('/api/message-templates/{key}', [MessageTemplateController::class, 'update'], [$license, $auth, $ownerOnly]);
$router->post('/api/message-templates/preview', [MessageTemplateController::class, 'preview'], [$license, $auth]);
$router->post('/api/message-logs', [MessageTemplateController::class, 'logSent'], [$license, $auth]);

// ---- Settings & Users ----
$router->get('/api/settings', [SettingsController::class, 'index'], [$license, $auth]);
$router->put('/api/settings', [SettingsController::class, 'update'], [$license, $auth, $ownerOnly]);
$router->get('/api/users', [UserController::class, 'index'], [$license, $auth, $ownerOnly]);
$router->post('/api/users', [UserController::class, 'store'], [$license, $auth, $ownerOnly]);
$router->put('/api/users/{id}', [UserController::class, 'update'], [$license, $auth, $ownerOnly]);

// ---- Backup & Restore (owner only) ----
$router->get('/api/backups', [BackupController::class, 'index'], [$license, $auth, $ownerOnly]);
$router->post('/api/backups', [BackupController::class, 'store'], [$license, $auth, $ownerOnly]);
$router->get('/api/backups/{filename}/download', [BackupController::class, 'download'], [$license, $auth, $ownerOnly]);
$router->post('/api/backups/preview', [BackupController::class, 'preview'], [$license, $auth, $ownerOnly]);
$router->post('/api/backups/restore', [BackupController::class, 'restore'], [$license, $auth, $ownerOnly]);
