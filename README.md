# Mindly Gestionale

Gestionale per clienti, progetti, attività (kanban), ore, costi, dashboard e fatture proforma (PDF + XML Aruba).
App statica + `api.php` (PHP) su **gestionale.mindly.it**.

## Dati
Tutti i dati sono salvati online, in un database SQLite sul server (`~/www/gestionale.mindly.it/data/gestionale.db`, fuori dalla cartella pubblica).
Sul PC non viene salvato nulla. Git/GitHub contiene solo il codice, e si fa il push solo su richiesta.

## Setup
1. Sul server crea `~/www/gestionale.mindly.it/public_html/config.local.php` da `public/config.local.example.php` (utenti con password hash).
2. `./deploy.sh` per pubblicare.

## Dati fornitore / IBAN
`public/config.js`.
