Come lo sto sviluppando
Sì, il lato server è in PHP, come il tuo vecchio progetto delle proforma:

Server: un solo file api.php, con PHP 8.2 su SiteGround, che fa login, ruoli e permessi e salva i dati. I permessi li controlla il server, non solo l'interfaccia.
Dati: un database SQLite sul server, fuori dalla cartella pubblica. Non c'è nulla sul tuo PC e GitHub contiene solo il codice.
Interfaccia: HTML, CSS e JavaScript semplici, senza framework né librerie. È una sola pagina che parla con api.php.
Proforma: anteprima A4 e XML Aruba sono il codice del vecchio progetto portato nel nuovo.
Come lo controllo
Il server lo provo in cartelle temporanee sul tuo hosting, con login e permessi. L'interfaccia la provo in Chrome senza finestra: clicca, scrive, controlla i testi e segnala errori JavaScript. Non uso il sito vero per le prove, così i tuoi dati restano intatti.
