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
use App\Core\Router;
use App\Middleware\AuthMiddleware;
use App\Middleware\RoleMiddleware;

$router = new Router();

$auth = new AuthMiddleware();
$ownerOnly = new RoleMiddleware(['owner']);

// ---- Auth ----
$router->post('/api/auth/login', [AuthController::class, 'login']);
$router->get('/api/auth/me', [AuthController::class, 'me'], [$auth]);

// ---- Dashboard ----
$router->get('/api/dashboard/summary', [DashboardController::class, 'summary'], [$auth]);

// ---- Members ----
$router->get('/api/members', [MemberController::class, 'index'], [$auth]);
$router->get('/api/members/{id}', [MemberController::class, 'show'], [$auth]);
$router->post('/api/members', [MemberController::class, 'store'], [$auth]);
$router->put('/api/members/{id}', [MemberController::class, 'update'], [$auth]);
$router->delete('/api/members/{id}', [MemberController::class, 'destroy'], [$auth]);
$router->get('/api/members/{id}/ledger', [MemberController::class, 'ledger'], [$auth]);

// ---- Chit Groups ----
$router->get('/api/groups', [ChitGroupController::class, 'index'], [$auth]);
$router->get('/api/groups/{id}', [ChitGroupController::class, 'show'], [$auth]);
$router->post('/api/groups', [ChitGroupController::class, 'store'], [$auth]);
$router->put('/api/groups/{id}', [ChitGroupController::class, 'update'], [$auth]);

// ---- Tickets ----
$router->get('/api/groups/{groupId}/tickets', [GroupTicketController::class, 'index'], [$auth]);
$router->post('/api/groups/{groupId}/tickets', [GroupTicketController::class, 'store'], [$auth]);

// ---- Installments ----
$router->get('/api/groups/{groupId}/installments', [InstallmentController::class, 'index'], [$auth]);
$router->get('/api/installments/due', [InstallmentController::class, 'due'], [$auth]);

// ---- Payments / Collections ----
$router->get('/api/payments', [PaymentController::class, 'index'], [$auth]);
$router->post('/api/payments', [PaymentController::class, 'store'], [$auth]);
$router->get('/api/payments/{id}/receipt', [PaymentController::class, 'receipt'], [$auth]);

// ---- Auctions ----
$router->get('/api/auctions', [AuctionController::class, 'index'], [$auth]);
$router->get('/api/auctions/{id}', [AuctionController::class, 'show'], [$auth]);
$router->post('/api/auctions', [AuctionController::class, 'store'], [$auth]);
$router->post('/api/auctions/{id}/bids', [AuctionController::class, 'addBid'], [$auth]);
$router->post('/api/auctions/{id}/finalize', [AuctionController::class, 'finalize'], [$auth]);

// ---- Prize Payments ----
$router->get('/api/prize-payments', [PrizePaymentController::class, 'index'], [$auth]);
$router->post('/api/prize-payments/{auctionId}/approve', [PrizePaymentController::class, 'approve'], [$auth, $ownerOnly]);
$router->post('/api/prize-payments/{auctionId}/disburse', [PrizePaymentController::class, 'disburse'], [$auth]);

// ---- Reports ----
$router->get('/api/reports/{type}', [ReportController::class, 'generate'], [$auth]);

// ---- Message templates / WhatsApp ----
$router->get('/api/message-templates', [MessageTemplateController::class, 'index'], [$auth]);
$router->put('/api/message-templates/{key}', [MessageTemplateController::class, 'update'], [$auth, $ownerOnly]);
$router->post('/api/message-templates/preview', [MessageTemplateController::class, 'preview'], [$auth]);
$router->post('/api/message-logs', [MessageTemplateController::class, 'logSent'], [$auth]);

// ---- Settings & Users ----
$router->get('/api/settings', [SettingsController::class, 'index'], [$auth]);
$router->put('/api/settings', [SettingsController::class, 'update'], [$auth, $ownerOnly]);
$router->get('/api/users', [UserController::class, 'index'], [$auth, $ownerOnly]);
$router->post('/api/users', [UserController::class, 'store'], [$auth, $ownerOnly]);
$router->put('/api/users/{id}', [UserController::class, 'update'], [$auth, $ownerOnly]);

// ---- Backup & Restore (owner only) ----
$router->get('/api/backups', [BackupController::class, 'index'], [$auth, $ownerOnly]);
$router->post('/api/backups', [BackupController::class, 'store'], [$auth, $ownerOnly]);
$router->get('/api/backups/{filename}/download', [BackupController::class, 'download'], [$auth, $ownerOnly]);
$router->post('/api/backups/preview', [BackupController::class, 'preview'], [$auth, $ownerOnly]);
$router->post('/api/backups/restore', [BackupController::class, 'restore'], [$auth, $ownerOnly]);
