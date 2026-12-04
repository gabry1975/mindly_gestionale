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

// ---------- schema ----------
$T = [
    'clients'      => ['cols' => ['name', 'piva', 'cf', 'address', 'civ', 'cap', 'city', 'prov', 'country', 'sdi', 'pec', 'email', 'phone', 'notes'], 'req' => ['name'], 'num' => []],
    'projects'     => ['cols' => ['code', 'name', 'client_id', 'status', 'start_date', 'end_date', 'budget', 'vat_rate', 'hourly_rate', 'cost_rate', 'manager', 'team', 'ext_costs', 'notes', 'kind'], 'req' => ['name'], 'num' => ['client_id', 'budget', 'vat_rate', 'hourly_rate', 'cost_rate']],
    'tasks'        => ['cols' => ['project_id', 'title', 'status', 'priority', 'assignee', 'due_date', 'est_hours', 'notes'], 'req' => ['project_id', 'title'], 'num' => ['project_id', 'est_hours']],
    'time_entries' => ['cols' => ['project_id', 'task_id', 'date', 'person', 'hours', 'note'], 'req' => ['project_id', 'date', 'hours'], 'num' => ['project_id', 'task_id', 'hours']],
    'costs'        => ['cols' => ['project_id', 'date', 'description', 'supplier', 'amount'], 'req' => ['project_id', 'date', 'amount'], 'num' => ['project_id', 'amount']],
    'categories'   => ['cols' => ['name'], 'req' => ['name'], 'num' => []],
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
$catIsNew = !$pdo->query("SELECT 1 FROM sqlite_master WHERE type='table' AND name='categories'")->fetchColumn();
foreach (['clients', 'projects', 'tasks', 'time_entries', 'costs', 'proformas', 'categories'] as $t) {
    $cols = ['id INTEGER PRIMARY KEY AUTOINCREMENT'];
    foreach ($T[$t]['cols'] as $c) {
        $ty = in_array($c, $T[$t]['num'], true) ? (substr($c, -3) === '_id' ? 'INTEGER' : 'REAL') : 'TEXT';
        $ref = isset($REFS[$t][$c]) ? " REFERENCES {$REFS[$t][$c][0]}(id) ON DELETE {$REFS[$t][$c][1]}" : '';
        $cols[] = "$c $ty$ref";
    }
    $cols[] = 'created_at TEXT'; $cols[] = 'updated_at TEXT';
    if ($t === 'proformas') $cols[] = 'UNIQUE(number)';
    if ($t === 'categories') $cols[] = 'UNIQUE(name COLLATE NOCASE)';
    $pdo->exec("CREATE TABLE IF NOT EXISTS $t (" . implode(', ', $cols) . ')');
}

// Categorie dei progetti: elenco gestibile; alla prima creazione parte dalle categorie di base + quelle già usate nei progetti.
if ($catIsNew) {
    $seed = array_merge(['Sviluppo sito web - portale', 'Sviluppo ad hoc', 'Maintenance', 'Prodotti'], array_column($pdo->query("SELECT DISTINCT kind FROM projects WHERE kind IS NOT NULL AND trim(kind) <> ''")->fetchAll(PDO::FETCH_ASSOC), 'kind'));
    $ins = $pdo->prepare('INSERT OR IGNORE INTO categories (name, created_at, updated_at) VALUES (?, ?, ?)');
    foreach ($seed as $nm0) $ins->execute([$nm0, date('c'), date('c')]);
}

// ---------- utenti e permessi ----------
// Ruoli: admin (tutto + gestione utenti), manager (tutto tranne utenti), collab (attività assegnate + proprie ore, niente dati economici).
$ROLES = ['admin', 'manager', 'collab'];
$pdo->exec("CREATE TABLE IF NOT EXISTS users (id INTEGER PRIMARY KEY AUTOINCREMENT, username TEXT NOT NULL UNIQUE COLLATE NOCASE, name TEXT NOT NULL,
    role TEXT NOT NULL DEFAULT 'collab', password_hash TEXT NOT NULL, active INTEGER NOT NULL DEFAULT 1, created_at TEXT, updated_at TEXT)");
function addCol(PDO $pdo, string $t, string $c, string $ty): void { foreach ($pdo->query("PRAGMA table_info($t)") as $r) if ($r['name'] === $c) return; $pdo->exec("ALTER TABLE $t ADD COLUMN $c $ty"); }
addCol($pdo, 'users', 'cost_rate', 'REAL');          // costo orario interno della persona (€/h)
addCol($pdo, 'projects', 'vat_rate', 'REAL');         // IVA % applicata al totale esposto al cliente (default 22)
addCol($pdo, 'projects', 'team', 'TEXT');             // persone assegnate con ore ipotizzate: [{person, hours}]
addCol($pdo, 'projects', 'ext_costs', 'TEXT');        // costi esterni previsti: [{desc, amount}]
addCol($pdo, 'projects', 'kind', 'TEXT');             // tipologia del progetto (testo libero con suggerimenti)
addCol($pdo, 'users', 'email', 'TEXT');
addCol($pdo, 'users', 'must_change', 'INTEGER DEFAULT 0');   // 1 = deve scegliere una nuova password al prossimo accesso
addCol($pdo, 'time_entries', 'cost_rate', 'REAL');   // tariffa applicata a quella registrazione (fotografata al momento dell'inserimento)
// un progetto "in attesa di conferma" (stato preventivo) non accetta ancora ore né costi: va prima avviato
function assertProjectStarted(PDO $pdo, $pid): void {
    $st = $pdo->prepare('SELECT status FROM projects WHERE id = ?'); $st->execute([(int)$pid]);
    if ($st->fetchColumn() === 'preventivo') out(['error' => 'Il progetto è in attesa di conferma: avvialo prima di registrare ore o costi'], 409);
}
function rateFor(PDO $pdo, ?string $name): ?float {
    if ($name === null || trim($name) === '') return null;
    $st = $pdo->prepare('SELECT cost_rate FROM users WHERE lower(name) = lower(?) AND cost_rate IS NOT NULL'); $st->execute([trim($name)]); $v = $st->fetchColumn();
    return $v === false ? null : (float)$v;
}
if ((int)$pdo->query('SELECT count(*) FROM users')->fetchColumn() === 0) {   // primo avvio: porta gli utenti di config.local.php come admin
    foreach (($cfg['users'] ?? []) as $u => $h) {
        $pdo->prepare('INSERT INTO users (username,name,role,password_hash,active,created_at,updated_at) VALUES (?,?,?,?,1,?,?)')->execute([$u, ucfirst($u), 'admin', $h, date('c'), date('c')]);
    }
}
function forbid(): void { out(['error' => 'Non hai i permessi per questa operazione'], 403); }
function userRow(PDO $pdo, int $id): ?array { $st = $pdo->prepare('SELECT * FROM users WHERE id = ?'); $st->execute([$id]); return $st->fetch(PDO::FETCH_ASSOC) ?: null; }
function publicUser(array $u): array { return ['id' => (int)$u['id'], 'username' => $u['username'], 'name' => $u['name'], 'role' => $u['role'], 'active' => (int)$u['active'], 'cost_rate' => $u['cost_rate'] === null ? null : (float)$u['cost_rate'], 'email' => $u['email'], 'must_change' => (int)($u['must_change'] ?? 0)]; }
function me(array $u): array { return ['user' => $u['username'], 'name' => $u['name'], 'role' => $u['role'], 'must_change' => (int)($u['must_change'] ?? 0)]; }

if ($action === 'login') {
    $uName = trim((string)($in['user'] ?? '')); $p = (string)($in['password'] ?? '');
    if (($_SESSION['fails'] ?? 0) >= 5) { sleep(3); }
    $st = $pdo->prepare('SELECT * FROM users WHERE username = ? AND active = 1'); $st->execute([$uName]); $u = $st->fetch(PDO::FETCH_ASSOC);
    if ($u && password_verify($p, $u['password_hash'])) { session_regenerate_id(true); $_SESSION['uid'] = (int)$u['id']; $_SESSION['fails'] = 0; out(me($u)); }
    $_SESSION['fails'] = ($_SESSION['fails'] ?? 0) + 1; sleep(1);
    out(['error' => 'Credenziali errate'], 401);
}
if ($action === 'logout') { session_destroy(); out(['ok' => true]); }
$ME = !empty($_SESSION['uid']) ? userRow($pdo, (int)$_SESSION['uid']) : null;
if (!$ME || !(int)$ME['active']) { out(['error' => 'non autenticato'], 401); }   // ruolo/stato riletti a ogni richiesta: le modifiche valgono subito
$role = $ME['role']; $isAdmin = $role === 'admin'; $isCollab = $role === 'collab'; $myName = $ME['name'];
// password temporanea: finché non viene cambiata si può solo cambiarla (o uscire)
if ((int)($ME['must_change'] ?? 0) && !in_array($action, ['me', 'change_password'], true)) out(['error' => 'Devi prima scegliere una nuova password', 'must_change' => true], 403);
if ($action === 'me') { out(me($ME)); }

function sendMail(string $to, string $subject, string $body): bool {
    global $cfg;
    if (!empty($cfg['mail_dry_run'])) return true;   // solo per i test: non invia nulla
    $from = $cfg['mail_from'] ?? 'info@mindly.it';
    $headers = "From: Mindly Gestionale <$from>\r\nReply-To: $from\r\nMIME-Version: 1.0\r\nContent-Type: text/plain; charset=UTF-8\r\n";
    return @mail($to, '=?UTF-8?B?' . base64_encode($subject) . '?=', $body, $headers, '-f' . $from);
}
function tempPassword(): string { $a = 'abcdefghjkmnpqrstuvwxyzABCDEFGHJKLMNPQRSTUVWXYZ23456789'; $p = ''; for ($i = 0; $i < 12; $i++) $p .= $a[random_int(0, strlen($a) - 1)]; return $p; }

function strongPw(string $p): void { if (mb_strlen($p) < 8) out(['error' => 'La password deve avere almeno 8 caratteri'], 400); }
function adminsLeft(PDO $pdo, int $exceptId): int { $st = $pdo->prepare("SELECT count(*) FROM users WHERE role='admin' AND active=1 AND id <> ?"); $st->execute([$exceptId]); return (int)$st->fetchColumn(); }

if ($action === 'change_password') {
    if (!password_verify((string)($in['current'] ?? ''), $ME['password_hash'])) out(['error' => 'Password attuale errata'], 400);
    strongPw((string)($in['new'] ?? ''));
    if ((string)$in['new'] === (string)($in['current'] ?? '')) out(['error' => 'La nuova password deve essere diversa da quella attuale'], 400);
    $pdo->prepare('UPDATE users SET password_hash=?, must_change=0, updated_at=? WHERE id=?')->execute([password_hash((string)$in['new'], PASSWORD_DEFAULT), date('c'), $ME['id']]);
    out(['ok' => true]);
}
if (in_array($action, ['users', 'save_user', 'delete_user', 'send_credentials'], true)) {
    if (!$isAdmin) forbid();
    if ($action === 'users') out(array_map('publicUser', $pdo->query('SELECT * FROM users ORDER BY name COLLATE NOCASE')->fetchAll(PDO::FETCH_ASSOC)));
    if ($action === 'save_user') {
        $id = (int)($in['id'] ?? 0); $un = trim((string)($in['username'] ?? '')); $nm = trim((string)($in['name'] ?? ''));
        $em = trim((string)($in['email'] ?? ''));
        $cr = ($in['cost_rate'] ?? '') === '' ? null : (float)str_replace(',', '.', (string)$in['cost_rate']); $applyPast = !empty($in['apply_past']) && $in['apply_past'] !== '0';
        $rl = (string)($in['role'] ?? 'collab'); $act = !empty($in['active']) && $in['active'] !== '0' ? 1 : 0; $pw = (string)($in['password'] ?? '');
        if (!preg_match('/^[a-z0-9._-]{3,30}$/i', $un)) out(['error' => 'Nome utente: 3-30 caratteri (lettere, numeri, . _ -)'], 400);
        if ($nm === '') out(['error' => 'Nome e cognome obbligatorio'], 400);
        if (!in_array($rl, $ROLES, true)) out(['error' => 'Ruolo non valido'], 400);
        if ($em !== '' && !filter_var($em, FILTER_VALIDATE_EMAIL)) out(['error' => 'Indirizzo email non valido'], 400);
        if ($em === '') $em = null;
        if ($cr !== null && ($cr < 0 || $cr > 10000)) out(['error' => 'Costo orario non valido'], 400);
        if (!$id && $pw === '') out(['error' => 'Password obbligatoria per un nuovo utente'], 400);
        if ($pw !== '') strongPw($pw);
        if ($id) {
            $cur = userRow($pdo, $id); if (!$cur) out(['error' => 'Utente non trovato'], 404);
            if (($rl !== 'admin' || !$act) && $cur['role'] === 'admin' && (int)$cur['active'] && adminsLeft($pdo, $id) < 1) out(['error' => 'Deve restare almeno un amministratore attivo'], 400);
            if ($id === (int)$ME['id'] && !$act) out(['error' => 'Non puoi disattivare te stesso'], 400);
        }
        try {
            if ($id) {
                $pdo->prepare('UPDATE users SET username=?, name=?, role=?, active=?, cost_rate=?, email=?, updated_at=? WHERE id=?')->execute([$un, $nm, $rl, $act, $cr, $em, date('c'), $id]);
                if ($pw !== '') $pdo->prepare('UPDATE users SET password_hash=?, must_change=? WHERE id=?')->execute([password_hash($pw, PASSWORD_DEFAULT), $id === (int)$ME['id'] ? 0 : 1, $id]);   // password impostata dall'admin per un altro: va cambiata al primo accesso
            } else {
                $pdo->prepare('INSERT INTO users (username,name,role,password_hash,active,cost_rate,email,must_change,created_at,updated_at) VALUES (?,?,?,?,?,?,?,1,?,?)')->execute([$un, $nm, $rl, password_hash($pw, PASSWORD_DEFAULT), $act, $cr, $em, date('c'), date('c')]);
                $id = (int)$pdo->lastInsertId();
            }
        } catch (PDOException $e) { if (strpos($e->getMessage(), 'UNIQUE') !== false) out(['error' => 'Nome utente già in uso'], 409); throw $e; }
        // le ore già registrate senza tariffa prendono quella della persona; con "applica anche alle passate" vengono ricalcolate tutte
        if ($cr !== null || $applyPast) $pdo->prepare('UPDATE time_entries SET cost_rate = ? WHERE lower(person) = lower(?)' . ($applyPast ? '' : ' AND cost_rate IS NULL'))->execute([$cr, $nm]);
        out(publicUser(userRow($pdo, $id)));
    }
    if ($action === 'send_credentials') {
        $id = (int)($in['id'] ?? 0); $u = userRow($pdo, $id); if (!$u) out(['error' => 'Utente non trovato'], 404);
        if ($id === (int)$ME['id']) out(['error' => 'Per la tua password usa il link "Password" in alto'], 400);
        if (!(int)$u['active']) out(['error' => 'L\'utente è disattivato'], 400);
        if (!filter_var((string)$u['email'], FILTER_VALIDATE_EMAIL)) out(['error' => 'Questo utente non ha un indirizzo email valido: inseriscilo e salva'], 400);
        $temp = tempPassword(); $url = $cfg['base_url'] ?? 'https://gestionale.mindly.it/';
        $body = "Ciao {$u['name']},\n\nQuesti sono i tuoi dati di accesso al gestionale Mindly:\n\nIndirizzo: $url\nNome utente: {$u['username']}\nPassword temporanea: $temp\n\nAl primo accesso ti verrà chiesto di scegliere una nuova password personale.\nSe non ti aspettavi questa email, ignorala e avvisa Mindly.\n\nMindly Consulting";
        if (!sendMail($u['email'], 'Dati di accesso al gestionale Mindly', $body)) out(['error' => 'Invio email non riuscito: la password non è stata modificata'], 502);
        $pdo->prepare('UPDATE users SET password_hash=?, must_change=1, updated_at=? WHERE id=?')->execute([password_hash($temp, PASSWORD_DEFAULT), date('c'), $id]);
        out(['ok' => true, 'sent_to' => $u['email']]);
    }
    if ($action === 'delete_user') {
        $id = (int)($in['id'] ?? 0); $cur = userRow($pdo, $id); if (!$cur) out(['error' => 'Utente non trovato'], 404);
        if ($id === (int)$ME['id']) out(['error' => 'Non puoi eliminare te stesso'], 400);
        if ($cur['role'] === 'admin' && (int)$cur['active'] && adminsLeft($pdo, $id) < 1) out(['error' => 'Deve restare almeno un amministratore attivo'], 400);
        $pdo->prepare('DELETE FROM users WHERE id=?')->execute([$id]); out(['ok' => true]);
    }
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
        if ($c === 'team' && is_array($v)) {   // team: solo righe valide, ore 0..10000
            $v = array_values(array_filter(array_map(fn($x) => ['person' => mb_substr(trim((string)($x['person'] ?? '')), 0, 100), 'hours' => round((float)str_replace(',', '.', (string)($x['hours'] ?? 0)), 2)], $v), fn($x) => $x['person'] !== '' && $x['hours'] >= 0 && $x['hours'] <= 10000));
            $v = json_encode($v, JSON_UNESCAPED_UNICODE);
        }
        elseif ($c === 'ext_costs' && is_array($v)) {   // costi esterni previsti: solo righe valide
            $v = array_values(array_filter(array_map(fn($x) => ['desc' => mb_substr(trim((string)($x['desc'] ?? '')), 0, 200), 'amount' => round((float)str_replace(',', '.', (string)($x['amount'] ?? 0)), 2)], $v), fn($x) => $x['desc'] !== '' && $x['amount'] >= 0 && $x['amount'] <= 100000000));
            $v = json_encode($v, JSON_UNESCAPED_UNICODE);
        }
        elseif ($c === 'doc' && is_array($v)) $v = json_encode($v, JSON_UNESCAPED_UNICODE);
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
    if ($t === 'projects' && isset($r['team'])) $r['team'] = json_decode((string)$r['team'], true) ?: [];
    if ($t === 'projects' && array_key_exists('ext_costs', $r)) $r['ext_costs'] = json_decode((string)$r['ext_costs'], true) ?: [];
    return $r;
}

try {
switch ($action) {
    case 'all':
        $o = [];
        foreach (array_keys($T) as $t) $o[$t] = array_map(fn($r) => decodeRow($t, $r), $pdo->query("SELECT * FROM $t ORDER BY id")->fetchAll(PDO::FETCH_ASSOC));
        if ($isCollab) {   // il collaboratore non riceve MAI dati economici (filtrati qui, non solo nascosti nell'interfaccia)
            $o['clients'] = array_map(fn($c) => ['id' => $c['id'], 'name' => $c['name']], $o['clients']);
            $o['projects'] = array_map(function ($pr) { foreach (['budget', 'vat_rate', 'hourly_rate', 'cost_rate', 'ext_costs'] as $k) unset($pr[$k]);
                if (is_array($pr['team'] ?? null)) $pr['team'] = array_map(fn($x) => ['person' => $x['person']], $pr['team']);   // il collaboratore vede chi è assegnato, non le ore ipotizzate
                return $pr; }, $o['projects']);
            $o['time_entries'] = array_values(array_filter($o['time_entries'], fn($t) => $t['person'] === $myName));
            $o['costs'] = []; $o['proformas'] = [];
            $o['time_entries'] = array_map(function ($t) { unset($t['cost_rate']); return $t; }, $o['time_entries']);
        } else {
            $o['rates'] = [];
            foreach ($pdo->query('SELECT name, cost_rate FROM users WHERE cost_rate IS NOT NULL') as $r) $o['rates'][mb_strtolower($r['name'])] = (float)$r['cost_rate'];
        }
        $o['people'] = array_column($pdo->query('SELECT name FROM users WHERE active = 1 ORDER BY name COLLATE NOCASE')->fetchAll(PDO::FETCH_ASSOC), 'name');
        $o['me'] = me($ME);
        out($o);

    case 'save': {
        $t = (string)($in['table'] ?? ''); if (!isset($T[$t])) out(['error' => 'tabella sconosciuta'], 400);
        $rec = $in['record'] ?? [];
        if ($isCollab) {
            $rid = (int)($rec['id'] ?? 0); $curR = $rid ? fetchRow($pdo, $t, $rid) : null;
            if ($t === 'tasks') {            // solo cambio stato, e solo sulle proprie attività (o non assegnate)
                if (!$curR) forbid();
                if (trim((string)($curR['assignee'] ?? '')) !== '' && mb_strtolower(trim($curR['assignee'])) !== mb_strtolower($myName)) forbid();
                $rec = ['id' => $rid, 'status' => $rec['status'] ?? ''];
            } elseif ($t === 'time_entries') {  // solo le proprie ore
                if ($rid && (!$curR || $curR['person'] !== $myName)) forbid();
                $rec['person'] = $myName;
            } else forbid();
        }
        $spec = $T[$t]; $d = cleanRec($spec, $rec);
        if ($t === 'time_entries') {   // tariffa oraria della persona applicata in automatico
            $idT = (int)($rec['id'] ?? 0);
            $c1 = $idT ? fetchRow($pdo, $t, $idT) : null;
            $personNow = array_key_exists('person', $d) ? $d['person'] : ($c1['person'] ?? null);
            if (!$c1 || ($c1['person'] ?? null) !== $personNow || $c1['cost_rate'] === null) $d['cost_rate'] = rateFor($pdo, $personNow);
        }
        $ENUM = ['tasks' => ['status' => ['da_fare', 'in_corso', 'fatto'], 'priority' => ['bassa', 'media', 'alta']], 'projects' => ['status' => ['preventivo', 'in_corso', 'sospeso', 'completato', 'annullato']], 'proformas' => ['status' => ['emessa', 'pagata', 'fatturata', 'rifiutata']]];
        if (isset($d['vat_rate']) && ($d['vat_rate'] < 0 || $d['vat_rate'] > 100)) out(['error' => 'IVA non valida'], 400);
        foreach ($ENUM[$t] ?? [] as $k0 => $vals0) if (isset($d[$k0]) && !in_array($d[$k0], $vals0, true)) out(['error' => "Valore non valido: $k0"], 400);
        if ($isCollab && $t === 'tasks' && empty($d['status'])) out(['error' => 'Stato non valido'], 400); $id = (int)($rec['id'] ?? 0); $now = date('c');
        if (in_array($t, ['time_entries', 'costs'], true) && isset($d['project_id'])) {   // controllo solo su nuovi inserimenti o cambio progetto
            $before = $id ? fetchRow($pdo, $t, $id) : null;
            if (!$before || (int)$before['project_id'] !== (int)$d['project_id']) assertProjectStarted($pdo, $d['project_id']);
        }
        if ($t === 'projects' && !empty($d['kind'])) {   // la categoria digitata entra nell'elenco (se non c'è già)
            $d['kind'] = mb_substr(trim($d['kind']), 0, 100);
            $ex0 = $pdo->prepare('SELECT name FROM categories WHERE name = ? COLLATE NOCASE'); $ex0->execute([$d['kind']]); $nm1 = $ex0->fetchColumn();
            if ($nm1 !== false) $d['kind'] = $nm1; else $pdo->prepare('INSERT INTO categories (name, created_at, updated_at) VALUES (?, ?, ?)')->execute([$d['kind'], date('c'), date('c')]);
        }
        if ($t === 'categories') {
            $d['name'] = mb_substr(trim((string)($d['name'] ?? '')), 0, 100); if ($d['name'] === '') out(['error' => 'Nome categoria obbligatorio'], 400);
            $dup = $pdo->prepare('SELECT id FROM categories WHERE name = ? COLLATE NOCASE AND id <> ?'); $dup->execute([$d['name'], $id]);
            if ($dup->fetchColumn()) out(['error' => 'Esiste già una categoria con questo nome'], 400);
            if ($id) { $old = fetchRow($pdo, 'categories', $id); if ($old && $old['name'] !== $d['name']) $pdo->prepare('UPDATE projects SET kind = ? WHERE kind = ?')->execute([$d['name'], $old['name']]); }
        }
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
        $outRow = fetchRow($pdo, $t, $id);
        if ($isCollab && $t === 'time_entries') unset($outRow['cost_rate']);
        out($outRow);
    }

    case 'delete': {
        $t = (string)($in['table'] ?? ''); if (!isset($T[$t])) out(['error' => 'tabella sconosciuta'], 400);
        $did = (int)($in['id'] ?? 0);
        if ($isCollab) { $curD = $t === 'time_entries' ? fetchRow($pdo, $t, $did) : null; if (!$curD || $curD['person'] !== $myName) forbid(); }
        if ($t === 'categories' && ($c0 = fetchRow($pdo, 'categories', $did))) $pdo->prepare('UPDATE projects SET kind = NULL WHERE kind = ?')->execute([$c0['name']]);
        $pdo->prepare("DELETE FROM $t WHERE id = ?")->execute([$did]);
        out(['ok' => true]);
    }

    case 'bulk_time': {   // ore su più giorni in un colpo solo (tutto o niente)
        $pid = (int)($in['project_id'] ?? 0); $tid = ($in['task_id'] ?? '') === '' ? null : (int)$in['task_id']; $note = mb_substr(trim((string)($in['note'] ?? '')), 0, 500);
        $person = $isCollab ? $myName : trim((string)($in['person'] ?? '')); $days = $in['days'] ?? [];
        if (!$pid || !is_array($days) || !$days) out(['error' => 'Seleziona almeno un giorno'], 400);
        assertProjectStarted($pdo, $pid);
        if (count($days) > 400) out(['error' => 'Troppi giorni in un solo inserimento'], 400);
        $now = date('c'); $made = []; $rate = rateFor($pdo, $person);
        $pdo->beginTransaction();
        try {
            $ins = $pdo->prepare('INSERT INTO time_entries (project_id,task_id,date,person,hours,note,cost_rate,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?,?)');
            foreach ($days as $dd) {
                $dt = (string)($dd['date'] ?? ''); $h = (float)str_replace(',', '.', (string)($dd['hours'] ?? 0));
                if (!preg_match('/^\d{4}-\d{2}-\d{2}$/', $dt) || $h <= 0 || $h > 24) out(['error' => "Giorno o ore non validi ($dt)"], 400);
                $ins->execute([$pid, $tid, $dt, $person ?: null, round($h, 2), $note ?: null, $rate, $now, $now]); $made[] = fetchRow($pdo, 'time_entries', (int)$pdo->lastInsertId());
            }
            $pdo->commit();
        } catch (Throwable $e) { if ($pdo->inTransaction()) $pdo->rollBack(); throw $e; }
        if ($isCollab) $made = array_map(function ($t) { unset($t['cost_rate']); return $t; }, $made);
        out($made);
    }

    default: out(['error' => 'azione sconosciuta'], 400);
}
} catch (PDOException $e) {
    if (strpos($e->getMessage(), 'UNIQUE') !== false) out(['error' => 'Numero proforma già esistente'], 409);
    out(['error' => 'Errore database: ' . $e->getMessage()], 500);
}
