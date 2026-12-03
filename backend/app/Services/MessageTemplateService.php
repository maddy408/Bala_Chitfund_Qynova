<?php

namespace App\Services;

use App\Config\Database;
use App\Helpers\Audit;
use App\Helpers\Paginator;
use App\Helpers\Validator;
use App\Repositories\AppSettingsRepository;
use App\Repositories\InstallmentRepository;
use InvalidArgumentException;

class MessageTemplateService
{
    private const SETTING_PREFIX = 'wa_template:';
    private const SETTING_TITLE_PREFIX = 'wa_template_title:';

    private const DEFAULTS = [
        'auction_upcoming' => [
            'label' => 'Upcoming Auction Reminder',
            'text' => "Dear {member_name},\n\nThis is a reminder that the auction for {group_name} (Ticket #{ticket_number}) is scheduled on {auction_date} {auction_time}.\n\nRegards,\n{company_name}",
        ],
        'auction_starting' => [
            'label' => 'Auction Starting Notification',
            'text' => "Dear {member_name},\n\nThe auction for {group_name} is starting now. Please be available for participation.\n\nRegards,\n{company_name}",
        ],
        'auction_winner' => [
            'label' => 'Auction Winner Announcement',
            'text' => "Dear {member_name},\n\nCongratulations! Your ticket #{ticket_number} in {group_name} has won the auction with a discount of {discount_amount}. Prize amount payable: {prize_amount}.\n\nRegards,\n{company_name}",
        ],
        'due_reminder' => [
            'label' => 'Monthly Due Reminder',
            'text' => "Dear {member_name},\n\nYour installment #{installment_number} of {amount} for {group_name} (Ticket #{ticket_number}) was due on {due_date}. Kindly make the payment at the earliest.\n\nRegards,\n{company_name}",
        ],
        'partial_payment_reminder' => [
            'label' => 'Partial Payment Outstanding Reminder',
            'text' => "Dear {member_name},\n\nWe have received a part payment towards installment #{installment_number} for {group_name} (Ticket #{ticket_number}). The remaining outstanding amount is {amount}. Kindly clear the balance at the earliest.\n\nRegards,\n{company_name}",
        ],
        'overdue_reminder' => [
            'label' => 'Overdue Payment Reminder',
            'text' => "Dear {member_name},\n\nYour installment #{installment_number} of {amount} for {group_name} (Ticket #{ticket_number}), due on {due_date}, is now overdue. Please clear this at the earliest to avoid inconvenience.\n\nRegards,\n{company_name}",
        ],
        'prize_partial_notification' => [
            'label' => 'Partial Prize Disbursement Notification',
            'text' => "Dear {member_name},\n\nA partial prize payment has been disbursed for {group_name} (Ticket #{ticket_number}).\n\nComputed Prize: {computed_prize}\nCurrent Payment: {amount}\nTotal Paid: {total_paid}\nRemaining Balance: {remaining_balance}\n\nRegards,\n{company_name}",
        ],
        'prize_notification' => [
            'label' => 'Full Prize Payment Completion Notification',
            'text' => "Dear {member_name},\n\nYour full prize payment for {group_name} (Ticket #{ticket_number}) has been completed.\n\nComputed Prize: {computed_prize}\nCurrent Payment: {amount}\nTotal Paid: {total_paid}\nRemaining Balance: {remaining_balance}\n\nRegards,\n{company_name}",
        ],
        'payment_confirmation' => [
            'label' => 'Payment Confirmation',
            'text' => "Dear {member_name},\n\nWe have received your payment of {amount} (Receipt #{receipt_number}) for {group_name} (Ticket #{ticket_number}, Installment #{installment_number}). Thank you!\n\nRegards,\n{company_name}",
        ],
    ];

    public function __construct(
        private AppSettingsRepository $settings = new AppSettingsRepository(),
        private InstallmentRepository $installments = new InstallmentRepository(),
    ) {
    }

    public function list(): array
    {
        $result = [];
        foreach (self::DEFAULTS as $key => $def) {
            $override = $this->settings->get(self::SETTING_PREFIX . $key);
            $titleOverride = $this->settings->get(self::SETTING_TITLE_PREFIX . $key);
            $result[] = [
                'key' => $key,
                'label' => ($titleOverride !== null && trim($titleOverride) !== '') ? $titleOverride : $def['label'],
                'text' => $override ?? $def['text'],
                'is_customized' => $override !== null || $titleOverride !== null,
            ];
        }
        return $result;
    }

    public function update(string $key, string $text, ?string $label = null): array
    {
        if (!isset(self::DEFAULTS[$key])) {
            throw new InvalidArgumentException('Unknown template key');
        }
        $this->settings->set(self::SETTING_PREFIX . $key, $text);
        if ($label !== null) {
            $trimmedLabel = trim($label);
            if ($trimmedLabel === '') {
                throw new InvalidArgumentException('Message title cannot be empty');
            }
            $this->settings->set(self::SETTING_TITLE_PREFIX . $key, $trimmedLabel);
        }
        foreach ($this->list() as $row) {
            if ($row['key'] === $key) {
                return $row;
            }
        }
        throw new InvalidArgumentException('Template not found');
    }

    public function resetTemplate(string $key, ?int $userId, string $reason = ''): array
    {
        if (!isset(self::DEFAULTS[$key])) {
            throw new InvalidArgumentException('Unknown template key');
        }
        $override = $this->settings->get(self::SETTING_PREFIX . $key);
        $titleOverride = $this->settings->get(self::SETTING_TITLE_PREFIX . $key);
        if ($override === null && $titleOverride === null) {
            throw new InvalidArgumentException('This template is already using the default text');
        }

        if ($override !== null) {
            $this->settings->delete(self::SETTING_PREFIX . $key);
        }
        if ($titleOverride !== null) {
            $this->settings->delete(self::SETTING_TITLE_PREFIX . $key);
        }
        Audit::log($userId, 'reset_template', 'app_settings', null, [
            'template_key' => $key,
            'reason' => trim($reason) !== '' ? trim($reason) : 'Reset template to default',
        ]);

        foreach ($this->list() as $row) {
            if ($row['key'] === $key) {
                return $row;
            }
        }
        throw new InvalidArgumentException('Template not found');
    }

    /**
     * Builds the final message text + wa.me link for one template + context.
     * Always computes the REAL remaining balance server-side — never trusts
     * a client-supplied amount — and refuses to generate a reminder for an
     * installment that is already fully paid.
     */
    public function preview(string $key, array $context): array
    {
        if (!isset(self::DEFAULTS[$key])) {
            throw new InvalidArgumentException('Unknown template key');
        }

        $companyName = $this->settings->getCompanyName();
        $params = ['company_name' => $companyName];
        $phone = null;

        if (in_array($key, ['due_reminder', 'partial_payment_reminder', 'overdue_reminder'], true)) {
            if (empty($context['installment_id'])) {
                throw new InvalidArgumentException('installment_id is required for this template');
            }
            $installment = $this->installments->findWithContext((int) $context['installment_id']);
            if (!$installment) {
                throw new InvalidArgumentException('Installment not found');
            }
            if ($installment['status'] === 'paid') {
                throw new InvalidArgumentException('This installment is already fully paid — no reminder needed');
            }

            $remaining = round((float) $installment['due_amount'] - (float) $installment['paid_amount'], 2);

            $params['member_name'] = $installment['member_name'];
            $params['group_name'] = $installment['group_name'];
            $params['ticket_number'] = $installment['ticket_number'];
            $params['installment_number'] = $installment['installment_number'];
            $params['due_date'] = $installment['due_date'];
            $params['amount'] = '₹' . number_format($remaining, 2);
            $phone = $installment['member_phone'];
        } elseif (in_array($key, ['auction_upcoming', 'auction_starting', 'auction_winner'], true)) {
            if (empty($context['auction_id'])) {
                throw new InvalidArgumentException('auction_id is required for this template');
            }
            $auction = $this->findAuctionWithContext((int) $context['auction_id']);
            if (!$auction) {
                throw new InvalidArgumentException('Auction not found');
            }

            if ($key === 'auction_winner') {
                if (!$auction['winning_member_name']) {
                    throw new InvalidArgumentException('This auction has not been finalized yet');
                }
                $params['member_name'] = $auction['winning_member_name'];
                $params['ticket_number'] = $auction['winning_ticket_number'];
                $params['discount_amount'] = '₹' . number_format((float) $auction['discount_amount'], 2);
                $params['prize_amount'] = '₹' . number_format((float) $auction['prize_amount'], 2);
                $phone = $auction['winning_member_phone'];
            } else {
                if (empty($context['member_id'])) {
                    throw new InvalidArgumentException('member_id is required for this template');
                }
                $member = $this->findMember((int) $context['member_id']);
                if (!$member) {
                    throw new InvalidArgumentException('Member not found');
                }
                $params['member_name'] = $member['name'];
                $params['ticket_number'] = $context['ticket_number'] ?? '-';
                $phone = $member['phone'];
            }

            $params['group_name'] = $auction['group_name'];
            $params['auction_date'] = $auction['auction_date'];
            $params['auction_time'] = $auction['auction_time'] ?? '';
        } elseif (in_array($key, ['prize_notification', 'prize_partial_notification'], true)) {
            if (empty($context['auction_id'])) {
                throw new InvalidArgumentException('auction_id is required for this template');
            }
            $auctionId = (int) $context['auction_id'];
            $auction = $this->findAuctionWithContext($auctionId);
            if (!$auction || !$auction['winning_member_name']) {
                throw new InvalidArgumentException('Auction not found or not finalized');
            }

            $pdo = Database::connection();
            if (!empty($context['payment_id'])) {
                $pStmt = $pdo->prepare(
                    "SELECT id, amount, payment_date, payment_mode, receipt_number
                     FROM payments
                     WHERE id = :pid AND auction_id = :aid AND payment_type = 'prize' AND status = 'completed'
                     LIMIT 1"
                );
                $pStmt->execute(['pid' => (int) $context['payment_id'], 'aid' => $auctionId]);
            } else {
                $pStmt = $pdo->prepare(
                    "SELECT id, amount, payment_date, payment_mode, receipt_number
                     FROM payments
                     WHERE auction_id = :aid AND payment_type = 'prize' AND status = 'completed'
                     ORDER BY id DESC
                     LIMIT 1"
                );
                $pStmt->execute(['aid' => $auctionId]);
            }
            $payment = $pStmt->fetch();
            if (!$payment) {
                throw new InvalidArgumentException('No completed prize disbursement found for this auction');
            }

            $sumStmt = $pdo->prepare(
                "SELECT COALESCE(SUM(amount), 0)
                 FROM payments
                 WHERE auction_id = :aid AND payment_type = 'prize' AND status = 'completed' AND id <= :pid"
            );
            $sumStmt->execute(['aid' => $auctionId, 'pid' => (int) $payment['id']]);

            $computedPrize = round((float) $auction['prize_amount'], 2);
            $currentPayment = round((float) $payment['amount'], 2);
            $totalPaid = round((float) $sumStmt->fetchColumn(), 2);
            $remainingBalance = round(max(0, $computedPrize - $totalPaid), 2);

            if ($key === 'prize_notification' && $remainingBalance > 0 && $this->settings->get(self::SETTING_PREFIX . 'prize_notification') === null) {
                $key = 'prize_partial_notification';
            }

            $params['member_name'] = $auction['winning_member_name'];
            $params['group_name'] = $auction['group_name'];
            $params['ticket_number'] = $auction['winning_ticket_number'];
            $params['amount'] = '₹' . number_format($currentPayment, 2);
            $params['current_payment'] = '₹' . number_format($currentPayment, 2);
            $params['computed_prize'] = '₹' . number_format($computedPrize, 2);
            $params['prize_amount'] = '₹' . number_format($computedPrize, 2);
            $params['total_paid'] = '₹' . number_format($totalPaid, 2);
            $params['remaining_balance'] = '₹' . number_format($remainingBalance, 2);
            $params['receipt_number'] = $payment['receipt_number'] ?? ('#' . $payment['id']);
            $phone = $auction['winning_member_phone'];
        } elseif ($key === 'payment_confirmation') {
            if (empty($context['payment_id'])) {
                throw new InvalidArgumentException('payment_id is required for this template');
            }
            $payment = $this->findPaymentWithContext((int) $context['payment_id']);
            if (!$payment) {
                throw new InvalidArgumentException('Payment not found');
            }
            if ($payment['status'] !== 'completed') {
                throw new InvalidArgumentException('Cannot send confirmation for a cancelled or reversed payment');
            }

            $batchItems = $this->findCompletedBatchItems($payment);
            $isMulti = count($batchItems) > 1;

            if ($isMulti) {
                $totalAmount = round(array_sum(array_map(fn ($it) => (float) $it['amount'], $batchItems)), 2);
                $formattedTotal = '₹' . number_format($totalAmount, 2);
                $instNumbers = array_map(fn ($it) => (string) ($it['installment_number'] ?? '-'), $batchItems);
                $lines = [];
                foreach ($batchItems as $item) {
                    $instNum = $item['installment_number'] ?? '-';
                    $instAmt = '₹' . number_format((float) $item['amount'], 2);
                    $lines[] = "- Installment #{$instNum} – {$instAmt}";
                }
                $lines[] = "- Total received – {$formattedTotal}";

                $params['installment_number'] = implode(', #', $instNumbers);
                $params['amount'] = $formattedTotal;
                $params['installment_breakdown'] = implode("\n", $lines);
            } else {
                $params['installment_number'] = $payment['installment_number'] ?? '-';
                $params['amount'] = '₹' . number_format((float) $payment['amount'], 2);
                $params['installment_breakdown'] = '';
            }

            $params['member_name'] = $payment['member_name'];
            $params['group_name'] = $payment['group_name'] ?? '-';
            $params['ticket_number'] = $payment['ticket_number'] ?? '-';
            $params['receipt_number'] = $payment['receipt_number'] ?? ('#' . $payment['id']);
            $phone = $payment['member_phone'];
        }

        $customTemplate = $this->settings->get(self::SETTING_PREFIX . $key);
        if ($key === 'payment_confirmation' && !empty($isMulti) && $customTemplate === null) {
            $template = "Dear {member_name},\n\nWe have received your payment of {amount} (Receipt #{receipt_number}) for {group_name} (Ticket #{ticket_number}).\n\n{installment_breakdown}\n\nThank you!\n\nRegards,\n{company_name}";
        } else {
            $template = $customTemplate ?? self::DEFAULTS[$key]['text'];
        }
        $title = $this->settings->get(self::SETTING_TITLE_PREFIX . $key);
        $resolvedTitle = ($title !== null && trim($title) !== '') ? $title : self::DEFAULTS[$key]['label'];
        $text = $this->render($template, $params);
        if ($key === 'payment_confirmation' && !empty($isMulti) && $customTemplate !== null && !str_contains($template, '{installment_breakdown}')) {
            $text .= "\n\n" . $params['installment_breakdown'];
        }
        $waLink = ($phone !== null && Validator::validatePhone($phone, true) === null)
            ? $this->buildWaLink($phone, $text)
            : null;

        return [
            'title' => $resolvedTitle,
            'text' => $text,
            'phone' => $phone,
            'wa_link' => $waLink,
        ];
    }

    public function paginateLogs(
        array $filters,
        int $page,
        int $limit,
        string $sortExpr = 'ml.created_at',
        string $sortDir = 'DESC'
    ): array {
        $pdo = Database::connection();
        $offset = ($page - 1) * $limit;

        $where = [];
        $params = [];

        if (!empty($filters['template_key']) && $filters['template_key'] !== 'all') {
            $where[] = 'ml.template_key = :template_key';
            $params['template_key'] = $filters['template_key'];
        }
        if (!empty($filters['status']) && $filters['status'] !== 'all') {
            $where[] = 'ml.status = :status';
            $params['status'] = $filters['status'];
        }

        $search = trim((string) ($filters['search'] ?? ''));
        $needsJoinsForCount = false;
        if ($search !== '') {
            $like = "%$search%";
            $where[] = '(m.name LIKE :s1 OR m.member_code LIKE :s2 OR ml.phone LIKE :s3 OR ml.message_text LIKE :s4 OR ml.template_key LIKE :s5 OR g.name LIKE :s6)';
            $params['s1'] = $like;
            $params['s2'] = $like;
            $params['s3'] = $like;
            $params['s4'] = $like;
            $params['s5'] = $like;
            $params['s6'] = $like;
            $needsJoinsForCount = true;
        }

        $whereSql = $where ? ('WHERE ' . implode(' AND ', $where)) : '';
        $countJoins = $needsJoinsForCount
            ? 'JOIN members m ON m.id = ml.member_id LEFT JOIN group_tickets gt ON gt.id = ml.group_ticket_id LEFT JOIN chit_groups g ON g.id = gt.group_id'
            : '';

        $countStmt = $pdo->prepare("SELECT COUNT(*) FROM message_logs ml $countJoins $whereSql");
        $countStmt->execute($params);
        $total = (int) $countStmt->fetchColumn();

        if ($total === 0) {
            return ['data' => [], 'total' => 0];
        }

        $sql = "SELECT ml.id, ml.member_id, ml.group_ticket_id, ml.template_key, ml.message_text,
                       ml.phone, ml.status, ml.created_at,
                       m.name AS member_name, m.member_code,
                       gt.ticket_number, g.name AS group_name, g.group_code,
                       u.name AS sent_by_name
                FROM message_logs ml
                JOIN members m ON m.id = ml.member_id
                LEFT JOIN group_tickets gt ON gt.id = ml.group_ticket_id
                LEFT JOIN chit_groups g ON g.id = gt.group_id
                LEFT JOIN users u ON u.id = ml.created_by
                $whereSql
                ORDER BY $sortExpr $sortDir, ml.id DESC
                LIMIT :limit OFFSET :offset";

        $stmt = $pdo->prepare($sql);
        Paginator::bindAndExecute($stmt, $params, $limit, $offset);

        $rows = $stmt->fetchAll();
        foreach ($rows as &$row) {
            $row['template_label'] = self::DEFAULTS[$row['template_key']]['label'] ?? $row['template_key'];
        }

        return ['data' => $rows, 'total' => $total];
    }

    public function logSent(array $data, ?int $userId): void
    {
        $stmt = Database::connection()->prepare(
            'INSERT INTO message_logs (member_id, group_ticket_id, template_key, message_text, phone, status, created_by, created_at)
             VALUES (:member_id, :group_ticket_id, :template_key, :message_text, :phone, :status, :created_by, NOW())'
        );
        $stmt->execute([
            'member_id' => $data['member_id'],
            'group_ticket_id' => $data['group_ticket_id'] ?? null,
            'template_key' => $data['template_key'],
            'message_text' => $data['message_text'],
            'phone' => $data['phone'],
            'status' => 'sent_manually',
            'created_by' => $userId,
        ]);
        Audit::log($userId, 'whatsapp_send', 'message_log', null, ['template_key' => $data['template_key']]);
    }

    public function deleteLog(int $id, ?int $userId, string $reason = ''): void
    {
        $pdo = Database::connection();
        $stmt = $pdo->prepare('SELECT * FROM message_logs WHERE id = :id');
        $stmt->execute(['id' => $id]);
        $row = $stmt->fetch();
        if (!$row) {
            throw new InvalidArgumentException('Notification log not found');
        }

        $pdo->prepare('DELETE FROM message_logs WHERE id = :id')->execute(['id' => $id]);
        Audit::log($userId, 'delete', 'message_log', $id, [
            'member_id' => (int) $row['member_id'],
            'template_key' => $row['template_key'],
            'phone' => $row['phone'],
            'reason' => trim($reason) !== '' ? trim($reason) : 'Deleted notification log',
        ]);
    }

    private function render(string $template, array $params): string
    {
        $text = $template;
        foreach ($params as $key => $value) {
            $text = str_replace('{' . $key . '}', (string) $value, $text);
        }
        return $text;
    }

    private function buildWaLink(string $phone, string $text): string
    {
        $digits = preg_replace('/\D/', '', $phone);
        if (strlen($digits) === 10) {
            $configuredCode = preg_replace('/\D/', '', (string) $this->settings->get('default_country_code', '91'));
            $countryCode = $configuredCode !== '' ? $configuredCode : '91';
            $digits = $countryCode . $digits;
        }
        return 'https://wa.me/' . $digits . '?text=' . rawurlencode($text);
    }

    private function findAuctionWithContext(int $auctionId): ?array
    {
        $stmt = Database::connection()->prepare(
            'SELECT a.*, g.name AS group_name,
                    gt.ticket_number AS winning_ticket_number,
                    m.name AS winning_member_name, m.phone AS winning_member_phone
             FROM auctions a
             JOIN chit_groups g ON g.id = a.group_id
             LEFT JOIN group_tickets gt ON gt.id = a.winning_ticket_id
             LEFT JOIN members m ON m.id = gt.member_id
             WHERE a.id = :id'
        );
        $stmt->execute(['id' => $auctionId]);
        $row = $stmt->fetch();
        return $row ?: null;
    }

    private function findMember(int $memberId): ?array
    {
        $stmt = Database::connection()->prepare('SELECT * FROM members WHERE id = :id');
        $stmt->execute(['id' => $memberId]);
        $row = $stmt->fetch();
        return $row ?: null;
    }

    private function findPaymentWithContext(int $paymentId): ?array
    {
        $stmt = Database::connection()->prepare(
            'SELECT p.*, m.name AS member_name, m.phone AS member_phone,
                    g.name AS group_name, gt.ticket_number,
                    i.installment_number
             FROM payments p
             JOIN members m ON m.id = p.member_id
             LEFT JOIN group_tickets gt ON gt.id = p.group_ticket_id
             LEFT JOIN chit_groups g ON g.id = gt.group_id
             LEFT JOIN installments i ON i.id = p.installment_id
             WHERE p.id = :id'
        );
        $stmt->execute(['id' => $paymentId]);
        $row = $stmt->fetch();
        return $row ?: null;
    }

    /**
     * Returns all completed payment allocations sharing the same batch_id as $payment,
     * ordered by installment_number ASC, id ASC.
     */
    private function findCompletedBatchItems(array $payment): array
    {
        if (empty($payment['documents_json'])) {
            return [];
        }
        $meta = json_decode((string) $payment['documents_json'], true);
        if (!is_array($meta) || empty($meta['batch_id'])) {
            return [];
        }

        $stmt = Database::connection()->prepare(
            "SELECT p.id, p.receipt_number, p.installment_id, p.amount, p.status,
                    i.installment_number, i.due_date
             FROM payments p
             LEFT JOIN installments i ON i.id = p.installment_id
             WHERE p.documents_json = :dj AND p.status = 'completed'
             ORDER BY i.installment_number ASC, p.id ASC"
        );
        $stmt->execute(['dj' => $payment['documents_json']]);
        return $stmt->fetchAll();
    }
}
