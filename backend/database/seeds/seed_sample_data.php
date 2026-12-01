<?php

/**
 * Idempotent development-only sample data seeder for Auction Chit Fund Manager.
 *
 * Run from project root or backend/:
 *   php backend/database/seeds/seed_sample_data.php
 *
 * Safety guarantees:
 * - Refuses to run if APP_ENV is 'production'.
 * - Never deletes or overwrites existing users, app_settings, or business records.
 * - Uses deterministic client_uuid / group_code / natural keys so re-running
 *   is idempotent and introduces zero duplicate rows.
 */

define('BASE_PATH', dirname(dirname(__DIR__)));

spl_autoload_register(function (string $class) {
    $prefix = 'App\\';
    if (!str_starts_with($class, $prefix)) {
        return;
    }
    $relative = substr($class, strlen($prefix));
    $file = BASE_PATH . '/app/' . str_replace('\\', '/', $relative) . '.php';
    if (is_file($file)) {
        require $file;
    }
});

use App\Config\Database;
use App\Config\Env;
use App\Helpers\Audit;
use App\Repositories\ChitGroupRepository;
use App\Services\AuctionService;
use App\Services\GroupTicketService;
use App\Services\MemberService;
use App\Services\PaymentService;
use App\Services\PrizePaymentService;

Env::load(BASE_PATH . '/.env');

$appEnv = strtolower((string) Env::get('APP_ENV', 'local'));
if ($appEnv === 'production') {
    fwrite(STDERR, "Refusing to run sample data seeder in production environment.\n");
    exit(1);
}

$pdo = Database::connection();

// Resolve an existing owner user for created_by / finalized_by / approval fields.
$ownerId = $pdo->query("SELECT id FROM users WHERE role = 'owner' AND is_active = 1 ORDER BY id ASC LIMIT 1")->fetchColumn();
$actorId = $ownerId ? (int) $ownerId : null;
if ($actorId === null) {
    $anyUser = $pdo->query('SELECT id FROM users ORDER BY id ASC LIMIT 1')->fetchColumn();
    $actorId = $anyUser ? (int) $anyUser : null;
}

if ($actorId === null) {
    fwrite(STDERR, "No users found in database. Please run seed_owner.php first.\n");
    exit(1);
}

$memberService = new MemberService();
$groupRepo = new ChitGroupRepository();
$ticketService = new GroupTicketService();
$paymentService = new PaymentService();
$auctionService = new AuctionService();
$prizeService = new PrizePaymentService();

$today = new DateTimeImmutable('today');
$todayStr = $today->format('Y-m-d');

$stats = [
    'members_created' => 0,
    'members_existing' => 0,
    'groups_created' => 0,
    'groups_existing' => 0,
    'tickets_created' => 0,
    'tickets_existing' => 0,
    'payments_created' => 0,
    'payments_existing' => 0,
    'auctions_created' => 0,
    'auctions_existing' => 0,
    'bids_created' => 0,
    'bids_existing' => 0,
    'auctions_finalized' => 0,
    'prizes_approved' => 0,
    'prizes_disbursed' => 0,
];

// ---------------------------------------------------------------------------
// 1. Sample Members (25 clearly marked TEST DATA members)
// ---------------------------------------------------------------------------
$memberDefs = [
    ['Arun Kumar',    '9000010101', 'arun.kumar.test@example.invalid',    'Aadhaar', 'XXXX-XXXX-0101', 'Kavya Arun',     'Spouse',  '9000020101', 'Suresh Babu',   '9000030101', '12, Sample Anna Nagar, Chennai - 600040'],
    ['Priya',         '9000010102', 'priya.n.test@example.invalid',       'PAN',     'TESTP0102A',     'Natrajan R',     'Father',  '9000020102', 'Meena Devi',    '9000030102', '45, Test Velachery Main Rd, Chennai - 600042'],
    ['Suresh',        '9000010103', 'suresh.r.test@example.invalid',      'Aadhaar', 'XXXX-XXXX-0103', 'Anitha Suresh',  'Spouse',  '9000020103', 'Arun Kumar',    '9000030103', '8, Sample Adyar 2nd Cross, Chennai - 600020'],
    ['Meena',         '9000010104', 'meena.s.test@example.invalid',       'Aadhaar', 'XXXX-XXXX-0104', 'Sundar Raj',     'Spouse',  '9000020104', 'Priya N',       '9000030104', '19, Test T Nagar North, Chennai - 600017'],
    ['Karthik',       '9000010105', 'karthik.v.test@example.invalid',     'PAN',     'TESTP0105K',     'Revathi K',      'Mother',  '9000020105', 'Rajesh M',      '9000030105', '33, Sample Mylapore Tank Rd, Chennai - 600004'],
    ['Divya',         '9000010106', 'divya.p.test@example.invalid',       'Aadhaar', 'XXXX-XXXX-0106', 'Prakash P',      'Father',  '9000020106', 'Lakshmi K',     '9000030106', '71, Test Tambaram West, Chennai - 600045'],
    ['Rajesh',        '9000010107', 'rajesh.m.test@example.invalid',      'PAN',     'TESTP0107R',     'Shanthi R',      'Spouse',  '9000020107', 'Vignesh S',     '9000030107', '24, Sample Chromepet St, Chennai - 600044'],
    ['Lakshmi',       '9000010108', 'lakshmi.k.test@example.invalid',     'Aadhaar', 'XXXX-XXXX-0108', 'Krishnan V',     'Spouse',  '9000020108', 'Divya P',       '9000030108', '5, Test Porur Bypass, Chennai - 600116'],
    ['Vignesh',       '9000010109', 'vignesh.s.test@example.invalid',     'Aadhaar', 'XXXX-XXXX-0109', 'Subramanian S',  'Father',  '9000020109', 'Karthik V',     '9000030109', '88, Sample Guindy Ind Est, Chennai - 600032'],
    ['Anitha',        '9000010110', 'anitha.b.test@example.invalid',      'PAN',     'TESTP0110N',     'Balaji M',       'Brother', '9000020110', 'Harini T',      '9000030110', '14, Test Besant Nagar, Chennai - 600090'],
    ['Balaji',        '9000010111', 'balaji.m.test@example.invalid',      'Aadhaar', 'XXXX-XXXX-0111', 'Nandhini B',     'Spouse',  '9000020111', 'Manoj G',       '9000030111', '62, Sample RS Puram, Coimbatore - 641002'],
    ['Chitra',        '9000010112', 'chitra.d.test@example.invalid',      'Aadhaar', 'XXXX-XXXX-0112', 'Dinesh Kumar',   'Spouse',  '9000020112', 'Janaki R',      '9000030112', '9, Test Race Course, Coimbatore - 641018'],
    ['Deepak',        '9000010113', 'deepak.n.test@example.invalid',      'PAN',     'TESTP0113D',     'Nagaraj V',      'Father',  '9000020113', 'Ganesh P',      '9000030113', '37, Sample Peelamedu, Coimbatore - 641004'],
    ['Eswari',        '9000010114', 'eswari.p.test@example.invalid',      'Aadhaar', 'XXXX-XXXX-0114', 'Palanisamy K',   'Spouse',  '9000020114', 'Kavitha S',     '9000030114', '11, Test Gandhipuram, Coimbatore - 641012'],
    ['Ganesh',        '9000010115', 'ganesh.p.test@example.invalid',      'Aadhaar', 'XXXX-XXXX-0115', 'Uma Ganesh',     'Spouse',  '9000020115', 'Deepak N',      '9000030115', '53, Sample KK Nagar, Madurai - 625020'],
    ['Harini',        '9000010116', 'harini.t.test@example.invalid',      'PAN',     'TESTP0116H',     'Thiagarajan R',  'Father',  '9000020116', 'Anitha B',      '9000030116', '27, Test Anna Nagar, Madurai - 625020'],
    ['Ilango',        '9000010117', 'ilango.c.test@example.invalid',      'Aadhaar', 'XXXX-XXXX-0117', 'Selvi Ilango',   'Spouse',  '9000020117', 'Prakash L',     '9000030117', '41, Sample Thillai Nagar, Trichy - 620018'],
    ['Janaki',        '9000010118', 'janaki.r.test@example.invalid',      'Aadhaar', 'XXXX-XXXX-0118', 'Ramesh K',       'Spouse',  '9000020118', 'Chitra D',      '9000030118', '6, Test Cantonment, Trichy - 620001'],
    ['Kavitha',       '9000010119', 'kavitha.s.test@example.invalid',     'PAN',     'TESTP0119K',     'Senthil Nathan', 'Spouse',  '9000020119', 'Eswari P',      '9000030119', '92, Sample Fairlands, Salem - 636016'],
    ['Manoj',         '9000010120', 'manoj.g.test@example.invalid',       'Aadhaar', 'XXXX-XXXX-0120', 'Geetha Manoj',   'Spouse',  '9000020120', 'Balaji M',      '9000030120', '15, Test Hasthampatti, Salem - 636007'],
    ['Nandhini',      '9000010121', 'nandhini.v.test@example.invalid',    'Aadhaar', 'XXXX-XXXX-0121', 'Venkatesh R',    'Father',  '9000020121', 'Revathi M',     '9000030121', '78, Sample Katpadi Rd, Vellore - 632007'],
    ['Prakash',       '9000010122', 'prakash.l.test@example.invalid',     'PAN',     'TESTP0122P',     'Latha Prakash',  'Spouse',  '9000020122', 'Ilango C',      '9000030122', '30, Test OMR Perungudi, Chennai - 600096'],
    ['Revathi',       '9000010123', 'revathi.m.test@example.invalid',     'Aadhaar', 'XXXX-XXXX-0123', 'Mohan Babu',     'Spouse',  '9000020123', 'Nandhini V',    '9000030123', '64, Sample Nungambakkam, Chennai - 600034'],
    ['Saravanan',     '9000010124', 'saravanan.k.test@example.invalid',   'Aadhaar', 'XXXX-XXXX-0124', 'Deepa S',        'Spouse',  '9000020124', 'Yamuna R',      '9000030124', '21, Sample Mogappair, Chennai - 600037'],
    ['Yamuna',        '9000010125', 'yamuna.r.test@example.invalid',      'PAN',     'TESTP0125Y',     'Raghavan P',     'Father',  '9000020125', 'Saravanan K',   '9000030125', '83, Sample Thiruvanmiyur, Chennai - 600041'],
];

$members = []; // 1-indexed [1..25] => member row
foreach ($memberDefs as $idx => $def) {
    $num = $idx + 1;
    $uuid = sprintf('seed-test-v1-member-%02d', $num);

    $stmt = $pdo->prepare('SELECT * FROM members WHERE client_uuid = :u');
    $stmt->execute(['u' => $uuid]);
    $existing = $stmt->fetch();

    if ($existing) {
        $members[$num] = $existing;
        $stats['members_existing']++;
        continue;
    }

    $created = $memberService->create([
        'name' => $def[0],
        'phone' => $def[1],
        'alt_phone' => $def[8],
        'email' => $def[2],
        'address' => $def[10],
        'id_proof_type' => $def[3],
        'id_proof_number' => $def[4],
        'nominee_name' => $def[5],
        'nominee_relation' => $def[6],
        'nominee_phone' => $def[7],
        'guarantor_name' => $def[8],
        'guarantor_phone' => $def[9],
        'guarantor_address' => 'TEST DATA Address, Tamil Nadu',
        'notes' => 'TEST DATA: Fictional sample member for development testing.',
        'client_uuid' => $uuid,
    ], $actorId);

    $members[$num] = $created;
    $stats['members_created']++;
}

// ---------------------------------------------------------------------------
// 2. Chit Groups
// ---------------------------------------------------------------------------
$start500k = $today->modify('first day of -4 months')->modify('+4 days'); // 5th of 4 months ago
$start100k = $today->modify('first day of -3 months')->modify('+4 days'); // 5th of 3 months ago

$groupDefs = [
    'CHIT-500K-01' => [
        'group_code' => 'CHIT-500K-01',
        'name' => 'Gold 5L Monthly Chit [TEST DATA]',
        'chit_value' => 500000.00,
        'ticket_count' => 25,
        'duration_months' => 20,
        'monthly_installment' => 25000.00,
        'start_date' => $start500k->format('Y-m-d'),
        'auction_day_of_month' => 10,
        'commission_percent' => 0.00,
        'notes' => 'TEST DATA: 5 Lakh standard group (25 tickets, 20 months, ₹25,000/mo, auction day 10).',
    ],
    'CHIT-100K-01' => [
        'group_code' => 'CHIT-100K-01',
        'name' => 'Silver 1L Mini Chit [TEST DATA]',
        'chit_value' => 100000.00,
        'ticket_count' => 10,
        'duration_months' => 10,
        'monthly_installment' => 10000.00,
        'start_date' => $start100k->format('Y-m-d'),
        'auction_day_of_month' => 15,
        'commission_percent' => 0.00,
        'notes' => 'TEST DATA: 1 Lakh sample group (10 tickets, 10 months, ₹10,000/mo, auction day 15).',
    ],
];

$groups = [];
foreach ($groupDefs as $code => $gDef) {
    $stmt = $pdo->prepare('SELECT * FROM chit_groups WHERE group_code = :code');
    $stmt->execute(['code' => $code]);
    $existing = $stmt->fetch();

    if ($existing) {
        $groups[$code] = $existing;
        $stats['groups_existing']++;
        continue;
    }

    $id = $groupRepo->create($gDef, $actorId);
    Audit::log($actorId, 'create', 'chit_group', $id, ['group_code' => $code, 'seed' => 'TEST DATA']);
    $groups[$code] = $groupRepo->find($id);
    $stats['groups_created']++;
}

// ---------------------------------------------------------------------------
// 3. Ticket Allocations (members holding multiple tickets within & across groups)
// ---------------------------------------------------------------------------
// CHIT-500K-01: 25 tickets
// - Member 1 (Arun Kumar): tickets #1 and #25 (2 tickets in same group)
// - Member 2 (Priya): tickets #2 and #24 (2 tickets in same group)
// - Members 3..23: tickets #3..#23 (1 ticket each)
$alloc500k = [
    1 => 1,
    2 => 2,
];
for ($t = 3; $t <= 23; $t++) {
    $alloc500k[$t] = $t;
}
$alloc500k[24] = 2; // Priya's 2nd ticket in CHIT-500K-01
$alloc500k[25] = 1; // Arun Kumar's 2nd ticket in CHIT-500K-01

// CHIT-100K-01: 10 tickets
// - Member 24 (Saravanan): #1
// - Member 25 (Yamuna): #2 and #10 (2 tickets in same group)
// - Members 1, 3, 4, 5, 6, 7, 8: #3..#9 (cross-group holders)
$alloc100k = [
    1 => 24,
    2 => 25,
    3 => 1,
    4 => 3,
    5 => 4,
    6 => 5,
    7 => 6,
    8 => 7,
    9 => 8,
    10 => 25,
];

$allocateGroupTickets = function (string $groupCode, array $ticketToMemberMap, string $allocatedAt) use (
    $pdo,
    $groups,
    $members,
    $ticketService,
    &$stats
): array {
    $groupId = (int) $groups[$groupCode]['id'];
    $map = []; // ticket_number => group_ticket row

    foreach ($ticketToMemberMap as $ticketNo => $memberIdx) {
        $uuid = sprintf('seed-test-v1-ticket-%s-%02d', $groupCode, $ticketNo);
        $stmt = $pdo->prepare('SELECT * FROM group_tickets WHERE client_uuid = :u OR (group_id = :g AND ticket_number = :t)');
        $stmt->execute(['u' => $uuid, 'g' => $groupId, 't' => $ticketNo]);
        $existing = $stmt->fetch();

        if ($existing) {
            $map[$ticketNo] = $existing;
            $stats['tickets_existing']++;
            continue;
        }

        $ticket = $ticketService->allocate($groupId, [
            'member_id' => (int) $members[$memberIdx]['id'],
            'ticket_number' => $ticketNo,
            'allocated_at' => $allocatedAt,
            'client_uuid' => $uuid,
        ], $GLOBALS['actorId']);

        $map[$ticketNo] = $ticket;
        $stats['tickets_created']++;
    }

    return $map;
};

$tickets500k = $allocateGroupTickets('CHIT-500K-01', $alloc500k, $start500k->format('Y-m-d'));
$tickets100k = $allocateGroupTickets('CHIT-100K-01', $alloc100k, $start100k->format('Y-m-d'));

// ---------------------------------------------------------------------------
// 4. Collections (Payments: Cash, UPI, Bank Transfer; Paid, Partial, Overdue, Pending)
// ---------------------------------------------------------------------------
$findInstallment = function (int $ticketId, int $instNumber) use ($pdo): ?array {
    $stmt = $pdo->prepare('SELECT * FROM installments WHERE group_ticket_id = :t AND installment_number = :n');
    $stmt->execute(['t' => $ticketId, 'n' => $instNumber]);
    $row = $stmt->fetch();
    return $row ?: null;
};

$recordCollection = function (
    string $uuid,
    int $ticketId,
    int $instNumber,
    float $amount,
    string $mode,
    string $paymentDate,
    ?string $ref
) use ($pdo, $paymentService, $findInstallment, $actorId, &$stats): void {
    $stmt = $pdo->prepare('SELECT id FROM payments WHERE client_uuid = :u');
    $stmt->execute(['u' => $uuid]);
    if ($stmt->fetchColumn()) {
        $stats['payments_existing']++;
        return;
    }

    $inst = $findInstallment($ticketId, $instNumber);
    if (!$inst) {
        return;
    }
    $remaining = round((float) $inst['due_amount'] - (float) $inst['paid_amount'], 2);
    if ($remaining <= 0 || $amount > $remaining) {
        $stats['payments_existing']++;
        return;
    }

    $paymentService->collect([
        'installment_id' => (int) $inst['id'],
        'amount' => $amount,
        'payment_mode' => $mode,
        'payment_date' => $paymentDate,
        'transaction_reference' => $ref,
        'client_uuid' => $uuid,
    ], $actorId);
    $stats['payments_created']++;
};

$modes = ['upi', 'bank_transfer', 'cash'];
$makeRef = function (string $mode, string $tag): ?string {
    return match ($mode) {
        'upi' => "UPI-TEST-$tag",
        'bank_transfer' => "NEFT-TEST-$tag",
        default => null,
    };
};

// CHIT-500K-01 has 5 due dates up to today (months 1..5: -4m, -3m, -2m, -1m, 0m on day 5)
// and months 6..20 in the future (pending).
foreach ($tickets500k as $ticketNo => $ticket) {
    $ticketId = (int) $ticket['id'];

    // Month 1 & 2: All 25 tickets fully paid (some in 2 split installments to test partial->paid history)
    for ($m = 1; $m <= 2; $m++) {
        $instDate = $start500k->modify('+' . ($m - 1) . ' months');
        $payDate = $instDate->modify('+' . (($ticketNo % 7) + 1) . ' days')->format('Y-m-d');
        $mode = $modes[($ticketNo + $m) % 3];
        $tag = sprintf('500K-M%d-T%02d', $m, $ticketNo);
        $recordCollection("seed-test-v1-pay-$tag", $ticketId, $m, 25000.00, $mode, $payDate, $makeRef($mode, $tag));
    }

    // Month 3: Tickets 1..20 paid; Tickets 21..23 partial (15,000 paid, 10,000 due); Tickets 24..25 overdue (0 paid)
    $m3Date = $start500k->modify('+2 months');
    if ($ticketNo <= 20) {
        $mode = $modes[$ticketNo % 3];
        $tag = sprintf('500K-M3-T%02d', $ticketNo);
        $payDate = $m3Date->modify('+' . (($ticketNo % 5) + 2) . ' days')->format('Y-m-d');
        $recordCollection("seed-test-v1-pay-$tag", $ticketId, 3, 25000.00, $mode, $payDate, $makeRef($mode, $tag));
    } elseif ($ticketNo <= 23) {
        $mode = 'upi';
        $tag = sprintf('500K-M3-T%02d-P1', $ticketNo);
        $payDate = $m3Date->modify('+4 days')->format('Y-m-d');
        $recordCollection("seed-test-v1-pay-$tag", $ticketId, 3, 15000.00, $mode, $payDate, $makeRef($mode, $tag));
    }

    // Month 4: Tickets 1..15 paid; Tickets 16..18 partial (10,000 paid); Tickets 19..25 overdue (0 paid)
    $m4Date = $start500k->modify('+3 months');
    if ($ticketNo <= 15) {
        $mode = $modes[($ticketNo + 1) % 3];
        $tag = sprintf('500K-M4-T%02d', $ticketNo);
        $payDate = $m4Date->modify('+' . (($ticketNo % 6) + 1) . ' days')->format('Y-m-d');
        $recordCollection("seed-test-v1-pay-$tag", $ticketId, 4, 25000.00, $mode, $payDate, $makeRef($mode, $tag));
    } elseif ($ticketNo <= 18) {
        $mode = 'cash';
        $tag = sprintf('500K-M4-T%02d-P1', $ticketNo);
        $payDate = $m4Date->modify('+9 days')->format('Y-m-d');
        $recordCollection("seed-test-v1-pay-$tag", $ticketId, 4, 10000.00, $mode, $payDate, null);
    }

    // Month 5 (current month):
    // - Tickets 1..8 fully paid earlier this month
    // - Tickets 9..10 paid TODAY (UPI & Bank Transfer) so "Collected Today" is populated
    // - Tickets 11..12 partially paid TODAY (₹12,500 cash & ₹18,000 UPI)
    // - Tickets 13..25 unpaid (overdue)
    $m5Date = $start500k->modify('+4 months');
    if ($ticketNo <= 8) {
        $mode = $modes[$ticketNo % 3];
        $tag = sprintf('500K-M5-T%02d', $ticketNo);
        $payDate = $m5Date->modify('+' . ($ticketNo + 1) . ' days')->format('Y-m-d');
        if ($payDate > $todayStr) {
            $payDate = $todayStr;
        }
        $recordCollection("seed-test-v1-pay-$tag", $ticketId, 5, 25000.00, $mode, $payDate, $makeRef($mode, $tag));
    } elseif ($ticketNo === 9 || $ticketNo === 10) {
        $mode = $ticketNo === 9 ? 'upi' : 'bank_transfer';
        $tag = sprintf('500K-M5-T%02d-TODAY', $ticketNo);
        $recordCollection("seed-test-v1-pay-$tag", $ticketId, 5, 25000.00, $mode, $todayStr, $makeRef($mode, $tag));
    } elseif ($ticketNo === 11) {
        $recordCollection('seed-test-v1-pay-500K-M5-T11-TODAY', $ticketId, 5, 12500.00, 'cash', $todayStr, null);
    } elseif ($ticketNo === 12) {
        $recordCollection('seed-test-v1-pay-500K-M5-T12-TODAY', $ticketId, 5, 18000.00, 'upi', $todayStr, 'UPI-TEST-500K-M5-T12');
    }
}

// CHIT-100K-01 has 4 due dates up to today (months 1..4) and months 5..10 in the future (pending).
foreach ($tickets100k as $ticketNo => $ticket) {
    $ticketId = (int) $ticket['id'];

    // Month 1 & 2: All 10 tickets paid
    for ($m = 1; $m <= 2; $m++) {
        $instDate = $start100k->modify('+' . ($m - 1) . ' months');
        $payDate = $instDate->modify('+' . (($ticketNo % 6) + 1) . ' days')->format('Y-m-d');
        $mode = $modes[($ticketNo + $m) % 3];
        $tag = sprintf('100K-M%d-T%02d', $m, $ticketNo);
        $recordCollection("seed-test-v1-pay-$tag", $ticketId, $m, 10000.00, $mode, $payDate, $makeRef($mode, $tag));
    }

    // Month 3: Tickets 1..7 paid, Ticket 8 partial (₹6,000), Tickets 9..10 overdue
    $m3Date = $start100k->modify('+2 months');
    if ($ticketNo <= 7) {
        $mode = $modes[$ticketNo % 3];
        $tag = sprintf('100K-M3-T%02d', $ticketNo);
        $payDate = $m3Date->modify('+' . ($ticketNo + 2) . ' days')->format('Y-m-d');
        $recordCollection("seed-test-v1-pay-$tag", $ticketId, 3, 10000.00, $mode, $payDate, $makeRef($mode, $tag));
    } elseif ($ticketNo === 8) {
        $recordCollection('seed-test-v1-pay-100K-M3-T08-P1', $ticketId, 3, 6000.00, 'upi', $m3Date->modify('+6 days')->format('Y-m-d'), 'UPI-TEST-100K-M3-T08');
    }

    // Month 4 (current month): Tickets 1..3 paid earlier this month, Ticket 4 paid TODAY, Ticket 5 partial TODAY (₹4,000), Tickets 6..10 overdue
    $m4Date = $start100k->modify('+3 months');
    if ($ticketNo <= 3) {
        $mode = $modes[($ticketNo + 2) % 3];
        $tag = sprintf('100K-M4-T%02d', $ticketNo);
        $payDate = $m4Date->modify('+' . ($ticketNo + 3) . ' days')->format('Y-m-d');
        if ($payDate > $todayStr) {
            $payDate = $todayStr;
        }
        $recordCollection("seed-test-v1-pay-$tag", $ticketId, 4, 10000.00, $mode, $payDate, $makeRef($mode, $tag));
    } elseif ($ticketNo === 4) {
        $recordCollection('seed-test-v1-pay-100K-M4-T04-TODAY', $ticketId, 4, 10000.00, 'bank_transfer', $todayStr, 'NEFT-TEST-100K-M4-T04');
    } elseif ($ticketNo === 5) {
        $recordCollection('seed-test-v1-pay-100K-M4-T05-TODAY', $ticketId, 4, 4000.00, 'cash', $todayStr, null);
    }
}

// ---------------------------------------------------------------------------
// 5. Auctions, Bids, Dividends & Prize Payments
// ---------------------------------------------------------------------------
$ensureAuction = function (string $groupCode, int $instNumber, string $date, string $time, string $type, string $notes) use (
    $pdo,
    $groups,
    $auctionService,
    $actorId,
    &$stats
): array {
    $groupId = (int) $groups[$groupCode]['id'];
    $stmt = $pdo->prepare('SELECT * FROM auctions WHERE group_id = :g AND installment_number = :n');
    $stmt->execute(['g' => $groupId, 'n' => $instNumber]);
    $existing = $stmt->fetch();

    if ($existing) {
        $stats['auctions_existing']++;
        return $auctionService->find((int) $existing['id']);
    }

    $chitValue = (float) $groups[$groupCode]['chit_value'];
    $created = $auctionService->schedule([
        'group_id' => $groupId,
        'installment_number' => $instNumber,
        'auction_date' => $date,
        'auction_time' => $time,
        'auction_type' => $type,
        'min_starting_amount' => round($chitValue * 0.05, 2),
        'max_starting_amount' => round($chitValue * 0.25, 2),
        'notes' => $notes,
    ], $actorId);
    $stats['auctions_created']++;
    return $auctionService->find((int) $created['id']);
};

$ensureBid = function (int $auctionId, int $ticketId, float $bidAmount, string $uuid) use ($pdo, $auctionService, $actorId, &$stats): array {
    $stmt = $pdo->prepare('SELECT * FROM auction_bids WHERE client_uuid = :u');
    $stmt->execute(['u' => $uuid]);
    $existing = $stmt->fetch();
    if ($existing) {
        $stats['bids_existing']++;
        return $existing;
    }

    $bid = $auctionService->addBid($auctionId, [
        'group_ticket_id' => $ticketId,
        'bid_amount' => $bidAmount,
        'client_uuid' => $uuid,
    ], $actorId);
    $stats['bids_created']++;
    return $bid;
};

$runCompletedAuction = function (
    string $groupCode,
    int $instNumber,
    string $auctionDate,
    string $auctionTime,
    string $auctionType,
    string $notes,
    array $ticketMap,
    array $bidSpecs, // [ [ticketNo, amount, isWinner], ... ]
    string $prizeStage, // 'pending_approval' | 'approved' | 'disbursed'
    ?array $disburseData = null
) use ($ensureAuction, $ensureBid, $auctionService, $prizeService, $pdo, $actorId, &$stats): void {
    $auction = $ensureAuction($groupCode, $instNumber, $auctionDate, $auctionTime, $auctionType, $notes);
    $auctionId = (int) $auction['id'];

    if ($auction['status'] === 'scheduled') {
        $winningBidId = null;
        foreach ($bidSpecs as [$ticketNo, $amount, $isWinner]) {
            $uuid = sprintf('seed-test-v1-bid-%s-M%d-T%02d', $groupCode, $instNumber, $ticketNo);
            $bid = $ensureBid($auctionId, (int) $ticketMap[$ticketNo]['id'], $amount, $uuid);
            if ($isWinner) {
                $winningBidId = (int) $bid['id'];
            }
        }
        if ($winningBidId !== null) {
            $auction = $auctionService->finalize($auctionId, $winningBidId, $actorId);
            $stats['auctions_finalized']++;
        }
    }

    // Refresh auction row for prize status
    $auction = $auctionService->find($auctionId);

    if ($prizeStage === 'approved' || $prizeStage === 'disbursed') {
        if ($auction['prize_approved_at'] === null) {
            $prizeService->approve($auctionId, $actorId);
            $stats['prizes_approved']++;
        }
    }

    if ($prizeStage === 'disbursed' && $disburseData !== null) {
        $uuid = $disburseData['client_uuid'];
        $stmt = $pdo->prepare('SELECT id FROM payments WHERE client_uuid = :u');
        $stmt->execute(['u' => $uuid]);
        if (!$stmt->fetchColumn()) {
            $existingPrize = $pdo->prepare("SELECT id FROM payments WHERE auction_id = :a AND payment_type = 'prize'");
            $existingPrize->execute(['a' => $auctionId]);
            if (!$existingPrize->fetchColumn()) {
                $prizeService->disburse($auctionId, $disburseData, $actorId);
                $stats['prizes_disbursed']++;
            }
        }
    }
};

// --- CHIT-500K-01 Completed Auctions (Months 1..4) ---
$runCompletedAuction(
    'CHIT-500K-01',
    1,
    $start500k->modify('+5 days')->format('Y-m-d'),
    '11:00:00',
    'physical',
    'TEST DATA: Inaugural monthly physical auction. Prize verified and disbursed.',
    $tickets500k,
    [[4, 60000.00, false], [5, 75000.00, true], [9, 68000.00, false], [12, 55000.00, false]],
    'disbursed',
    [
        'payment_mode' => 'bank_transfer',
        'transaction_reference' => 'NEFT-PRZ-TEST-500K-01',
        'payment_date' => $start500k->modify('+9 days')->format('Y-m-d'),
        'verification_notes' => 'TEST DATA: KYC, guarantor & bank passbook verified; settled via NEFT.',
        'client_uuid' => 'seed-test-v1-prize-500K-M1',
    ]
);

$runCompletedAuction(
    'CHIT-500K-01',
    2,
    $start500k->modify('+1 month')->modify('+5 days')->format('Y-m-d'),
    '15:00:00',
    'online',
    'TEST DATA: Online video auction. Prize verified and disbursed.',
    $tickets500k,
    [[1, 52000.00, false], [6, 58000.00, false], [10, 62500.00, true], [14, 49000.00, false]],
    'disbursed',
    [
        'payment_mode' => 'bank_transfer',
        'transaction_reference' => 'RTGS-PRZ-TEST-500K-02',
        'payment_date' => $start500k->modify('+1 month')->modify('+10 days')->format('Y-m-d'),
        'verification_notes' => 'TEST DATA: PAN & nominee verified; RTGS transfer completed.',
        'client_uuid' => 'seed-test-v1-prize-500K-M2',
    ]
);

// Ticket #1 (Arun Kumar's 1st ticket) wins Month 3; his 2nd ticket #25 remains eligible!
$runCompletedAuction(
    'CHIT-500K-01',
    3,
    $start500k->modify('+2 months')->modify('+5 days')->format('Y-m-d'),
    '11:00:00',
    'physical',
    'TEST DATA: Winner Arun Kumar (#1). Owner approved; awaiting disbursement.',
    $tickets500k,
    [[1, 50000.00, true], [7, 45000.00, false], [15, 42000.00, false], [25, 38000.00, false]],
    'approved'
);

// Month 4: Ticket #25 (Arun Kumar's 2nd ticket) bids cleanly while #1, #5, #10 are excluded!
$runCompletedAuction(
    'CHIT-500K-01',
    4,
    $start500k->modify('+3 months')->modify('+5 days')->format('Y-m-d'),
    '16:00:00',
    'online',
    'TEST DATA: Winner Lakshmi (#8). Documents pending verification & awaiting owner approval.',
    $tickets500k,
    [[2, 35000.00, false], [8, 40000.00, true], [16, 32000.00, false], [25, 36000.00, false]],
    'pending_approval'
);

// --- CHIT-100K-01 Completed Auctions (Months 1..3) ---
$runCompletedAuction(
    'CHIT-100K-01',
    1,
    $start100k->modify('+10 days')->format('Y-m-d'),
    '11:30:00',
    'physical',
    'TEST DATA: Mini chit first auction. Prize disbursed via UPI.',
    $tickets100k,
    [[1, 12000.00, false], [3, 13500.00, false], [5, 15000.00, true]],
    'disbursed',
    [
        'payment_mode' => 'upi',
        'transaction_reference' => 'UPI-PRZ-TEST-100K-01',
        'payment_date' => $start100k->modify('+14 days')->format('Y-m-d'),
        'verification_notes' => 'TEST DATA: Aadhaar verified; prize sent via UPI.',
        'client_uuid' => 'seed-test-v1-prize-100K-M1',
    ]
);

$runCompletedAuction(
    'CHIT-100K-01',
    2,
    $start100k->modify('+1 month')->modify('+10 days')->format('Y-m-d'),
    '15:30:00',
    'online',
    'TEST DATA: Pending verification of guarantor signature; awaiting owner approval.',
    $tickets100k,
    [[2, 10500.00, false], [4, 12000.00, true], [7, 9500.00, false]],
    'pending_approval'
);

$runCompletedAuction(
    'CHIT-100K-01',
    3,
    $start100k->modify('+2 months')->modify('+10 days')->format('Y-m-d'),
    '11:30:00',
    'physical',
    'TEST DATA: Owner approved; ready for disbursement.',
    $tickets100k,
    [[1, 10000.00, true], [6, 9000.00, false], [8, 8500.00, false], [10, 8000.00, false]],
    'approved'
);

// --- Upcoming Scheduled Auctions ---
// Ensure future dates >= today so Dashboard "Upcoming Auctions" displays them.
$upcoming500kDate = $today->modify('first day of +1 month')->modify('+9 days')->format('Y-m-d'); // 10th of next month
$upcoming100kDate = $today->modify('first day of +1 month')->modify('+14 days')->format('Y-m-d'); // 15th of next month

$ensureAuction(
    'CHIT-500K-01',
    6,
    $upcoming500kDate,
    '11:00:00',
    'physical',
    'TEST DATA: Upcoming scheduled auction for Month #6 (21 eligible tickets).'
);

$upcoming100k = $ensureAuction(
    'CHIT-100K-01',
    5,
    $upcoming100kDate,
    '16:00:00',
    'online',
    'TEST DATA: Upcoming online auction for Month #5 with pre-recorded sample bids.'
);
if ($upcoming100k['status'] === 'scheduled') {
    // Arun Kumar's ticket #3 in CHIT-100K-01 is eligible even though his ticket #1 won in CHIT-500K-01!
    $ensureBid((int) $upcoming100k['id'], (int) $tickets100k[3]['id'], 8500.00, 'seed-test-v1-bid-100K-M5-T03');
    $ensureBid((int) $upcoming100k['id'], (int) $tickets100k[9]['id'], 9200.00, 'seed-test-v1-bid-100K-M5-T09');
}

echo "Sample data seeding complete:\n";
foreach ($stats as $k => $v) {
    echo "  $k: $v\n";
}
