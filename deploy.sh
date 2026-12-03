#!/bin/bash
# Pubblica su https://gestionale.mindly.it (alias SSH "mindly-staging" = account SiteGround).
# config.local.php (utenti + token GitHub) vive solo sul server e non viene mai toccato.
set -e
cd "$(dirname "$0")/public"
R=www/gestionale.mindly.it/public_html
V=$(date +%Y%m%d%H%M)
sed "s#href=\"style.css[^\"]*\"#href=\"style.css?v=$V\"#; s#src=\"config.js[^\"]*\"#src=\"config.js?v=$V\"#; s#src=\"app.js[^\"]*\"#src=\"app.js?v=$V\"#" index.html > /tmp/index.deploy.html
scp -q /tmp/index.deploy.html mindly-staging:$R/index.html
scp -q app.js style.css config.js api.php favicon.ico favicon.png apple-touch-icon.png mindly-staging:$R/
ssh -o BatchMode=yes mindly-staging "mkdir -p $R/assets"
scp -q assets/logo-mindly.png mindly-staging:$R/assets/
scp -q htaccess.gestionale mindly-staging:$R/.htaccess
echo "Pubblicato (versione $V)."
