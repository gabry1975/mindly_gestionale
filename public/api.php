<?php
// API del gestionale Mindly (SiteGround / PHP 7.4+).
// I dati sono salvati online sul server, in un database SQLite FUORI dalla cartella pubblica (../data/gestionale.db).
// Utenti e password: config.local.php (non versionato).
declare(strict_types=1);

session_set_cookie_params(['lifetime' => 0, 'path' => '/', 'httponly' => true, 'samesite' => 'Strict', 'secure' => !empty($_SERVER['HTTPS'])]);
session_start();
header('Content-Type: application/json; charset=utf-8');
header('Cache-Control: no-store');

function out($data, int $code = 200): void { http_response_code($code); echo json_encode($data, JSON_UNESCAPED_UNICODE | JSON_PARTIAL_OUTPUT_ON_ERROR); exit; }

$cfgFile = __DIR__ . '/config.local.php';
$cfg = is_file($cfgFile) ? (require $cfgFile) : [];
$dataDir = $cfg['data_dir'] ?? (dirname(__DIR__) . '/data');

$action = $_GET['action'] ?? '';
$isPost = $_SERVER['REQUEST_METHOD'] === 'POST';
if ($isPost && ($_SERVER['HTTP_X_REQUESTED_WITH'] ?? '') !== 'fetch') { out(['error' => 'richiesta non valida'], 400); }
$in = $isPost ? (json_decode((string)file_get_contents('php://input'), true) ?: []) : [];

// ---------- autenticazione ----------
if ($action === 'login') {
    $u = (string)($in['user'] ?? ''); $p = (string)($in['password'] ?? '');
    if (($_SESSION['fails'] ?? 0) >= 5) { sleep(3); }
    $hash = $cfg['users'][$u] ?? null;
    if ($hash && password_verify($p, $hash)) { session_regenerate_id(true); $_SESSION['user'] = $u; $_SESSION['fails'] = 0; out(['user' => $u]); }
    $_SESSION['fails'] = ($_SESSION['fails'] ?? 0) + 1; sleep(1);
    out(['error' => 'Credenziali errate'], 401);
}
if ($action === 'logout') { session_destroy(); out(['ok' => true]); }
if (empty($_SESSION['user'])) { out(['error' => 'non autenticato'], 401); }
if ($action === 'me') { out(['user' => $_SESSION['user']]); }

// ---------- schema ----------
$T = [
    'clients'      => ['cols' => ['name', 'piva', 'cf', 'address', 'civ', 'cap', 'city', 'prov', 'country', 'sdi', 'pec', 'email', 'phone', 'notes'], 'req' => ['name'], 'num' => []],
    'projects'     => ['cols' => ['code', 'name', 'client_id', 'status', 'start_date', 'end_date', 'budget', 'hourly_rate', 'cost_rate', 'manager', 'notes'], 'req' => ['name'], 'num' => ['client_id', 'budget', 'hourly_rate', 'cost_rate']],
    'tasks'        => ['cols' => ['project_id', 'title', 'status', 'priority', 'assignee', 'due_date', 'est_hours', 'notes'], 'req' => ['project_id', 'title'], 'num' => ['project_id', 'est_hours']],
    'time_entries' => ['cols' => ['project_id', 'task_id', 'date', 'person', 'hours', 'note'], 'req' => ['project_id', 'date', 'hours'], 'num' => ['project_id', 'task_id', 'hours']],
    'costs'        => ['cols' => ['project_id', 'date', 'description', 'supplier', 'amount'], 'req' => ['project_id', 'date', 'amount'], 'num' => ['project_id', 'amount']],
    'proformas'    => ['cols' => ['number', 'date', 'due_date', 'client_id', 'project_id', 'status', 'status_date', 'imponibile', 'iva', 'totale', 'doc'], 'req' => ['number'], 'num' => ['client_id', 'project_id', 'imponibile', 'iva', 'totale']],
];


// ---------- database ----------
if (!is_dir($dataDir)) { @mkdir($dataDir, 0750, true); }
if (!is_file($dataDir . '/.htaccess')) { @file_put_contents($dataDir . '/.htaccess', "Require all denied\nDeny from all\n"); }
try {
    $pdo = new PDO('sqlite:' . $dataDir . '/gestionale.db');
    $pdo->setAttribute(PDO::ATTR_ERRMODE, PDO::ERRMODE_EXCEPTION);
    $pdo->exec('PRAGMA foreign_keys = ON; PRAGMA busy_timeout = 5000;');
} catch (Throwable $e) { out(['error' => 'Database non disponibile: ' . $e->getMessage()], 500); }

$REFS = ['projects' => ['client_id' => ['clients', 'SET NULL']], 'tasks' => ['project_id' => ['projects', 'CASCADE']],
    'time_entries' => ['project_id' => ['projects', 'CASCADE'], 'task_id' => ['tasks', 'SET NULL']], 'costs' => ['project_id' => ['projects', 'CASCADE']],
    'proformas' => ['client_id' => ['clients', 'SET NULL'], 'project_id' => ['projects', 'SET NULL']]];
foreach (['clients', 'projects', 'tasks', 'time_entries', 'costs', 'proformas'] as $t) {
    $cols = ['id INTEGER PRIMARY KEY AUTOINCREMENT'];
    foreach ($T[$t]['cols'] as $c) {
        $ty = in_array($c, $T[$t]['num'], true) ? (substr($c, -3) === '_id' ? 'INTEGER' : 'REAL') : 'TEXT';
        $ref = isset($REFS[$t][$c]) ? " REFERENCES {$REFS[$t][$c][0]}(id) ON DELETE {$REFS[$t][$c][1]}" : '';
        $cols[] = "$c $ty$ref";
    }
    $cols[] = 'created_at TEXT'; $cols[] = 'updated_at TEXT';
    if ($t === 'proformas') $cols[] = 'UNIQUE(number)';
    $pdo->exec("CREATE TABLE IF NOT EXISTS $t (" . implode(', ', $cols) . ')');
}

function cleanRec(array $spec, array $rec): array {
    $o = [];
    foreach ($spec['cols'] as $c) {
        if (!array_key_exists($c, $rec)) continue;
        $v = $rec[$c];
        if ($v === '') $v = null;
        if ($v !== null && in_array($c, $spec['num'], true)) {
            if (!is_numeric(str_replace(',', '.', (string)$v))) out(['error' => "Valore non valido: $c"], 400);
            $v = (float)str_replace(',', '.', (string)$v);
            if (substr($c, -3) === '_id') $v = (int)$v;
        }
        if ($c === 'doc' && is_array($v)) $v = json_encode($v, JSON_UNESCAPED_UNICODE);
        elseif (is_string($v)) $v = mb_substr($v, 0, 5000);
        $o[$c] = $v;
    }
    return $o;
}
function fetchRow(PDO $pdo, string $t, int $id): ?array {
    $st = $pdo->prepare("SELECT * FROM $t WHERE id = ?"); $st->execute([$id]); $r = $st->fetch(PDO::FETCH_ASSOC);
    return $r ? decodeRow($t, $r) : null;
}
function decodeRow(string $t, array $r): array {
    if ($t === 'proformas' && isset($r['doc'])) $r['doc'] = json_decode((string)$r['doc'], true);
    return $r;
}

try {
switch ($action) {
    case 'all':
        $o = [];
        foreach (array_keys($T) as $t) $o[$t] = array_map(fn($r) => decodeRow($t, $r), $pdo->query("SELECT * FROM $t ORDER BY id")->fetchAll(PDO::FETCH_ASSOC));
        out($o);

    case 'save': {
        $t = (string)($in['table'] ?? ''); if (!isset($T[$t])) out(['error' => 'tabella sconosciuta'], 400);
        $rec = $in['record'] ?? []; $spec = $T[$t]; $d = cleanRec($spec, $rec); $id = (int)($rec['id'] ?? 0); $now = date('c');
        if ($id) {
            $cur = fetchRow($pdo, $t, $id); if (!$cur) out(['error' => 'non trovato'], 404);
            $merged = array_merge($cur, $d);
        } else $merged = $d;
        foreach ($spec['req'] as $r) if (($merged[$r] ?? null) === null) out(['error' => "Campo obbligatorio: $r"], 400);
        if ($id) {
            if (!$d) out(['error' => 'Nulla da aggiornare'], 400);
            $d['updated_at'] = $now; $set = implode(',', array_map(fn($k) => "$k = :$k", array_keys($d)));
            $pdo->prepare("UPDATE $t SET $set WHERE id = :_id")->execute(array_merge($d, ['_id' => $id]));
        } else {
            $defaults = ['projects' => ['status' => 'in_corso'], 'tasks' => ['status' => 'da_fare', 'priority' => 'media'], 'proformas' => ['status' => 'emessa'], 'clients' => ['country' => 'IT']];
            foreach ($defaults[$t] ?? [] as $k0 => $v0) if (($d[$k0] ?? null) === null) $d[$k0] = $v0;
            $d['created_at'] = $now; $d['updated_at'] = $now; $k = array_keys($d);
            $pdo->prepare("INSERT INTO $t (" . implode(',', $k) . ') VALUES (:' . implode(',:', $k) . ')')->execute($d);
            $id = (int)$pdo->lastInsertId();
        }
        out(fetchRow($pdo, $t, $id));
    }

    case 'delete': {
        $t = (string)($in['table'] ?? ''); if (!isset($T[$t])) out(['error' => 'tabella sconosciuta'], 400);
        $pdo->prepare("DELETE FROM $t WHERE id = ?")->execute([(int)($in['id'] ?? 0)]);
        out(['ok' => true]);
    }

    default: out(['error' => 'azione sconosciuta'], 400);
}
} catch (PDOException $e) {
    if (strpos($e->getMessage(), 'UNIQUE') !== false) out(['error' => 'Numero proforma già esistente'], 409);
    out(['error' => 'Errore database: ' . $e->getMessage()], 500);
}
