<?php
// Copia in config.local.php SUL SERVER (non va mai nel repository).
// Hash password:  php -r "echo password_hash('LA_TUA_PASSWORD', PASSWORD_DEFAULT);"
return [
  'users' => [
    'mindly' => '$2y$10$SOSTITUISCI_CON_HASH',
  ],
  // Facoltativo: cartella del database (default: ../data, fuori da public_html)
  // 'data_dir' => '/home/utente/www/gestionale.mindly.it/data',
];
