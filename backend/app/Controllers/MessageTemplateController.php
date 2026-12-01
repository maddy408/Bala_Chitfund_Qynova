<?php

namespace App\Controllers;

use App\Core\Controller;
use App\Core\Request;
use App\Core\Response;
use App\Helpers\Paginator;
use App\Services\MessageTemplateService;
use InvalidArgumentException;

class MessageTemplateController extends Controller
{
    private MessageTemplateService $service;

    public function __construct()
    {
        $this->service = new MessageTemplateService();
    }

    public function index(Request $request): void
    {
        Response::success($this->service->list());
    }

    public function update(Request $request): void
    {
        $data = $this->validate($request->body, [
            'text' => 'required',
            'label' => 'max:150',
        ]);

        try {
            $template = $this->service->update(
                (string) $request->params['key'],
                $data['text'],
                array_key_exists('label', $request->body) ? (string) $request->body['label'] : null
            );
        } catch (InvalidArgumentException $e) {
            $code = str_contains(strtolower($e->getMessage()), 'unknown') ? 404 : 422;
            Response::error($e->getMessage(), $code);
        }

        Response::success($template, 'Template updated');
    }

    public function destroyTemplate(Request $request): void
    {
        $reason = trim((string) $request->input('reason', ''));
        try {
            $template = $this->service->resetTemplate(
                (string) $request->params['key'],
                $request->user['user_id'] ?? null,
                $reason
            );
        } catch (InvalidArgumentException $e) {
            $code = str_contains(strtolower($e->getMessage()), 'unknown') ? 404 : 422;
            Response::error($e->getMessage(), $code);
        }

        Response::success($template, 'Template reset to default');
    }

    public function preview(Request $request): void
    {
        $data = $this->validate($request->body, ['template_key' => 'required']);

        try {
            $result = $this->service->preview($data['template_key'], $request->body);
        } catch (InvalidArgumentException $e) {
            Response::error($e->getMessage(), 422);
        }

        Response::success($result);
    }

    public function logs(Request $request): void
    {
        $p = Paginator::fromRequest($request, [
            'created_at' => 'ml.created_at',
            'member_name' => 'm.name',
            'template_key' => 'ml.template_key',
            'status' => 'ml.status',
        ], 'created_at', 'DESC');

        $filters = [
            'search' => $p['search'],
            'template_key' => trim((string) $request->input('template_key', '')),
            'status' => trim((string) $request->input('status', '')),
        ];

        $result = $this->service->paginateLogs(
            $filters,
            $p['page'],
            $p['limit'],
            $p['sort_expr'],
            $p['sort_dir']
        );

        Response::success(Paginator::format($result['data'], $result['total'], $p['page'], $p['limit']));
    }

    public function logSent(Request $request): void
    {
        $data = $this->validate($request->body, [
            'member_id' => 'required|integer',
            'template_key' => 'required',
            'message_text' => 'required',
            'phone' => 'required|phone',
        ]);

        $this->service->logSent($data, $request->user['user_id'] ?? null);
        Response::success(null, 'Logged');
    }

    public function destroyLog(Request $request): void
    {
        $reason = trim((string) $request->input('reason', ''));
        try {
            $this->service->deleteLog((int) $request->params['id'], $request->user['user_id'] ?? null, $reason);
        } catch (InvalidArgumentException $e) {
            $code = str_contains(strtolower($e->getMessage()), 'not found') ? 404 : 422;
            Response::error($e->getMessage(), $code);
        }

        Response::success(null, 'Notification deleted');
    }
}
