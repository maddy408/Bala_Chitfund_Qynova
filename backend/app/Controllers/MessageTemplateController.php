<?php

namespace App\Controllers;

use App\Core\Controller;
use App\Core\Request;
use App\Core\Response;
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
        $data = $this->validate($request->body, ['text' => 'required']);

        try {
            $template = $this->service->update((string) $request->params['key'], $data['text']);
        } catch (InvalidArgumentException $e) {
            Response::error($e->getMessage(), 404);
        }

        Response::success($template, 'Template updated');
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

    public function logSent(Request $request): void
    {
        $data = $this->validate($request->body, [
            'member_id' => 'required|integer',
            'template_key' => 'required',
            'message_text' => 'required',
            'phone' => 'required',
        ]);

        $this->service->logSent($data, $request->user['user_id'] ?? null);
        Response::success(null, 'Logged');
    }
}
