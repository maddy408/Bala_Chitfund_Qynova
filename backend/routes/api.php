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
use App\Controllers\BankAccountController;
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
$router->get('/api/members/options', [MemberController::class, 'options'], [$license, $auth]);
$router->get('/api/members/{id}', [MemberController::class, 'show'], [$license, $auth]);
$router->post('/api/members', [MemberController::class, 'store'], [$license, $auth]);
$router->put('/api/members/{id}', [MemberController::class, 'update'], [$license, $auth]);
$router->delete('/api/members/{id}', [MemberController::class, 'destroy'], [$license, $auth, $ownerOnly]);
$router->post('/api/members/{id}/deactivate', [MemberController::class, 'deactivate'], [$license, $auth, $ownerOnly]);
$router->post('/api/members/{id}/activate', [MemberController::class, 'activate'], [$license, $auth, $ownerOnly]);
$router->get('/api/members/{id}/ledger', [MemberController::class, 'ledger'], [$license, $auth]);

// ---- Chit Groups ----
$router->get('/api/groups', [ChitGroupController::class, 'index'], [$license, $auth]);
$router->get('/api/groups/options', [ChitGroupController::class, 'options'], [$license, $auth]);
$router->get('/api/groups/{id}', [ChitGroupController::class, 'show'], [$license, $auth]);
$router->post('/api/groups', [ChitGroupController::class, 'store'], [$license, $auth]);
$router->put('/api/groups/{id}', [ChitGroupController::class, 'update'], [$license, $auth]);
$router->delete('/api/groups/{id}', [ChitGroupController::class, 'destroy'], [$license, $auth, $ownerOnly]);
$router->post('/api/groups/{id}/cancel', [ChitGroupController::class, 'cancel'], [$license, $auth, $ownerOnly]);
$router->post('/api/groups/{id}/restore', [ChitGroupController::class, 'restore'], [$license, $auth, $ownerOnly]);

// ---- Tickets ----
$router->get('/api/groups/{groupId}/tickets', [GroupTicketController::class, 'index'], [$license, $auth]);
$router->get('/api/groups/{groupId}/tickets/all', [GroupTicketController::class, 'all'], [$license, $auth]);
$router->post('/api/groups/{groupId}/tickets', [GroupTicketController::class, 'store'], [$license, $auth]);
$router->post('/api/groups/{groupId}/tickets/bulk', [GroupTicketController::class, 'storeBulk'], [$license, $auth]);
$router->post('/api/groups/{groupId}/tickets/{ticketId}/replace', [GroupTicketController::class, 'replace'], [$license, $auth]);
$router->get('/api/groups/{groupId}/tickets/{ticketId}/replace-preview', [GroupTicketController::class, 'replacePreview'], [$license, $auth]);
$router->get('/api/groups/{groupId}/transfers', [GroupTicketController::class, 'transfers'], [$license, $auth]);
$router->delete('/api/groups/{groupId}/tickets/{ticketId}', [GroupTicketController::class, 'destroy'], [$license, $auth]);

// ---- Installments ----
$router->get('/api/groups/{groupId}/installments', [InstallmentController::class, 'index'], [$license, $auth]);
$router->get('/api/tickets/{ticketId}/installments', [InstallmentController::class, 'forTicket'], [$license, $auth]);
$router->get('/api/installments/due', [InstallmentController::class, 'due'], [$license, $auth]);
$router->get('/api/installments/{id}/history', [InstallmentController::class, 'history'], [$license, $auth]);
$router->post('/api/installments/{id}/refund', [PaymentController::class, 'refundInstallment'], [$license, $auth]);

// ---- Payments / Collections ----
$router->get('/api/payments', [PaymentController::class, 'index'], [$license, $auth]);
$router->post('/api/payments', [PaymentController::class, 'store'], [$license, $auth]);
$router->post('/api/payments/bulk', [PaymentController::class, 'storeBulk'], [$license, $auth]);
$router->put('/api/payments/{id}', [PaymentController::class, 'update'], [$license, $auth]);
$router->get('/api/payments/{id}/receipt', [PaymentController::class, 'receipt'], [$license, $auth]);
$router->post('/api/payments/{id}/reverse', [PaymentController::class, 'reverse'], [$license, $auth, $ownerOnly]);
$router->delete('/api/payments/{id}', [PaymentController::class, 'destroy'], [$license, $auth, $ownerOnly]);

// ---- Auctions ----
$router->get('/api/auctions', [AuctionController::class, 'index'], [$license, $auth]);
$router->get('/api/auctions/{id}', [AuctionController::class, 'show'], [$license, $auth]);
$router->get('/api/auctions/{id}/bids', [AuctionController::class, 'bids'], [$license, $auth]);
$router->get('/api/auctions/{id}/dividends', [AuctionController::class, 'dividends'], [$license, $auth]);
$router->post('/api/auctions', [AuctionController::class, 'store'], [$license, $auth]);
$router->put('/api/auctions/{id}', [AuctionController::class, 'update'], [$license, $auth]);
$router->delete('/api/auctions/{id}', [AuctionController::class, 'destroy'], [$license, $auth, $ownerOnly]);
$router->post('/api/auctions/{id}/cancel', [AuctionController::class, 'cancel'], [$license, $auth, $ownerOnly]);
$router->post('/api/auctions/{id}/bids', [AuctionController::class, 'addBid'], [$license, $auth]);
$router->delete('/api/auctions/{id}/bids/{bidId}', [AuctionController::class, 'destroyBid'], [$license, $auth, $ownerOnly]);
$router->post('/api/auctions/{id}/interested-members', [AuctionController::class, 'addInterestedMembers'], [$license, $auth]);
$router->delete('/api/auctions/{id}/interested-members/{ticketId}', [AuctionController::class, 'removeInterestedMember'], [$license, $auth]);
$router->post('/api/auctions/{id}/finalize', [AuctionController::class, 'finalize'], [$license, $auth]);

// ---- Prize Payments ----
$router->get('/api/prize-payments', [PrizePaymentController::class, 'index'], [$license, $auth]);
$router->post('/api/prize-payments/{auctionId}/approve', [PrizePaymentController::class, 'approve'], [$license, $auth, $ownerOnly]);
$router->post('/api/prize-payments/{auctionId}/revoke-approval', [PrizePaymentController::class, 'revokeApproval'], [$license, $auth, $ownerOnly]);
$router->post('/api/prize-payments/{auctionId}/disburse', [PrizePaymentController::class, 'disburse'], [$license, $auth]);

// ---- Reports ----
$router->get('/api/reports/{type}/records', [ReportController::class, 'records'], [$license, $auth]);
$router->get('/api/reports/{type}', [ReportController::class, 'generate'], [$license, $auth]);

// ---- Message templates / WhatsApp ----
$router->get('/api/message-templates', [MessageTemplateController::class, 'index'], [$license, $auth]);
$router->put('/api/message-templates/{key}', [MessageTemplateController::class, 'update'], [$license, $auth, $ownerOnly]);
$router->delete('/api/message-templates/{key}', [MessageTemplateController::class, 'destroyTemplate'], [$license, $auth, $ownerOnly]);
$router->post('/api/message-templates/preview', [MessageTemplateController::class, 'preview'], [$license, $auth]);
$router->get('/api/message-logs', [MessageTemplateController::class, 'logs'], [$license, $auth]);
$router->post('/api/message-logs', [MessageTemplateController::class, 'logSent'], [$license, $auth]);
$router->delete('/api/message-logs/{id}', [MessageTemplateController::class, 'destroyLog'], [$license, $auth, $ownerOnly]);

// ---- Settings & Users ----
$router->get('/api/settings/public', [SettingsController::class, 'publicBranding'], [$license]);
$router->get('/api/settings', [SettingsController::class, 'index'], [$license, $auth]);
$router->put('/api/settings', [SettingsController::class, 'update'], [$license, $auth, $ownerOnly]);
$router->get('/api/users', [UserController::class, 'index'], [$license, $auth, $ownerOnly]);
$router->post('/api/users', [UserController::class, 'store'], [$license, $auth, $ownerOnly]);
$router->put('/api/users/{id}', [UserController::class, 'update'], [$license, $auth, $ownerOnly]);
$router->post('/api/users/{id}/deactivate', [UserController::class, 'deactivate'], [$license, $auth, $ownerOnly]);
$router->post('/api/users/{id}/activate', [UserController::class, 'activate'], [$license, $auth, $ownerOnly]);
$router->delete('/api/users/{id}', [UserController::class, 'destroy'], [$license, $auth, $ownerOnly]);

// ---- Bank Accounts ----
$router->get('/api/bank-accounts', [BankAccountController::class, 'index'], [$license, $auth, $ownerOnly]);
$router->get('/api/bank-accounts/options', [BankAccountController::class, 'options'], [$license, $auth]);
$router->post('/api/bank-accounts', [BankAccountController::class, 'store'], [$license, $auth, $ownerOnly]);
$router->put('/api/bank-accounts/{id}', [BankAccountController::class, 'update'], [$license, $auth, $ownerOnly]);
$router->post('/api/bank-accounts/{id}/deactivate', [BankAccountController::class, 'deactivate'], [$license, $auth, $ownerOnly]);
$router->post('/api/bank-accounts/{id}/activate', [BankAccountController::class, 'activate'], [$license, $auth, $ownerOnly]);

// ---- Backup & Restore (owner only) ----
$router->get('/api/backups', [BackupController::class, 'index'], [$license, $auth, $ownerOnly]);
$router->post('/api/backups', [BackupController::class, 'store'], [$license, $auth, $ownerOnly]);
$router->get('/api/backups/{filename}/download', [BackupController::class, 'download'], [$license, $auth, $ownerOnly]);
$router->delete('/api/backups/{filename}', [BackupController::class, 'destroy'], [$license, $auth, $ownerOnly]);
$router->post('/api/backups/preview', [BackupController::class, 'preview'], [$license, $auth, $ownerOnly]);
$router->post('/api/backups/restore', [BackupController::class, 'restore'], [$license, $auth, $ownerOnly]);
