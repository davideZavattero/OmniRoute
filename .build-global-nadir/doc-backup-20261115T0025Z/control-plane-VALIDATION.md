# Verifica del pacchetto MVP 0.1.0

## Normalizzazione degli alias OmniRoute — 14 novembre 2026

- Il secondo tentativo reale del fork `global-nadir` ha prodotto una decisione Nadir valida (`no-think/bai/claude-opus-5`), ma OmniRoute ha risposto HTTP 503 prima dell'inferenza: `no-think` era stato interpretato come provider e gli alias brevi non coincidevano con le coppie provider/modello del pool auto.
- Il rollback è già stato eseguito: `NADIR_ENABLED=false`, `GLOBAL_NADIR_SHADOW=true`, `shadow_mode=true` e `inference_execution=false`.
- `normalize_models()` ora rimuove `no-think/` e canonica gli alias tramite `owned_by` soltanto quando l'ID risultante è realmente pubblicato nel medesimo catalogo. Non vengono inventate route canoniche assenti.
- 35 test automatici superati in un container temporaneo con `--network none`, senza volumi di produzione; incluse regressioni per `no-think/bai/claude-opus-5`, `kc/anthropic/claude-opus-5` e alias senza equivalente canonico.
- Controllo offline su 14.771 ID realmente pubblicati: 10.531 route normalizzate e zero ID normalizzati assenti dal catalogo. `auto-local` è preservata.
- Backup dei file precedenti in `/home/davide/fase1-ai-stack/control-plane-backups/pre-alias-20261114T221302Z`.
- Sincronizzazione attivata con 10.531 route e `omniroute_writes=0`; due varianti attive condividono la coppia eseguibile `bai` / `bai/claude-opus-5`, nessuna route `no-think` attiva.
- Il controllo riguarda soltanto catalogo e matching. Il collaudo chat end-to-end non è ancora riuscito e richiede un nuovo consenso esplicito prima di un'ulteriore singola richiesta reale.

## Allowlist `auto-local` — 14 novembre 2026

- La definizione OmniRoute di `auto-local` è stata verificata in sola lettura: contiene esattamente i quattro modelli Optiplex.
- Aggiunta una allowlist esplicita per questa sola combo; `is_local=false` mantiene la precedenza e le altre combo non vengono classificate dal nome.
- 33 test automatici superati in container senza rete prima dell'attivazione.
- Backup precedente in `/home/davide/fase1-ai-stack/control-plane-backups/20261114T160957Z`, integrità SQLite `ok`; immagine `omniroute-control-plane:rollback-20261114T160957Z`.
- Sincronizzazione attivata con 14.784 route e `omniroute_writes=0` nella lettura effettuata.
- Decisione `local_only`: menu composto da `auto-local` e dai quattro modelli Optiplex, tutti locali; `executed=false`, Nadir nullo e prompt non inviato all'esterno.
- OpenWebUI e la Pipe di telemetria inattiva sono documentati nel piano OpenWebUI separato.

## Attivazione in modalità ombra del 14 novembre 2026

Dopo la validazione isolata, il candidato è stato attivato sul solo servizio `ai-control-plane`, senza modificare OmniRoute o OpenWebUI.

- backup del progetto e del database in `/home/davide/fase1-ai-stack/control-plane-backups/20261114T153535Z`;
- immagine precedente conservata come `omniroute-control-plane:rollback-20261114T153535Z`;
- avvio forzato con `NADIR_ENABLED=false` e salute successiva `shadow_mode=true`, `nadir_enabled=false`, `inference_execution=false`;
- sincronizzazione del catalogo in sola lettura con `omniroute_writes=0`;
- nella lettura attivata: 14.683 route attive, 14.683 chiavi uniche, 16 varianti endpoint e otto precedenti chiavi collidenti mantenute inattive;
- quattro modelli Optiplex locali e con strumenti supportati;
- decisione `local_only` con `use_nadir=true`: quattro soli modelli Optiplex nel menu, selezione simulata `optiplex/qwen3.5-4b`, `executed=false`, risposta Nadir nulla e motivo «Nadir bloccato da local_only: nessun prompt inviato all'esterno»;
- nessuna inferenza, nessun routing reale e nessuna modifica a OpenWebUI.

I totali del catalogo sono dinamici e possono variare fra sincronizzazioni.

## Validazione isolata precedente all'attivazione

Le correzioni erano state validate in `/home/davide/fase1-ai-stack/omniroute-control-plane-candidate` e nell'immagine separata `omniroute-control-plane:candidate`.

- 32 test automatici superati con il codice candidato montato in un container temporaneo;
- 32 test automatici superati nuovamente dentro l'immagine candidata dopo la build;
- test eseguiti con `--network none`, filesystem in sola lettura, directory temporanea isolata e nessun volume di produzione;
- build Docker completata con esito positivo, senza avviare o sostituire servizi;
- lettura del solo catalogo OmniRoute esistente e normalizzazione nel container candidato senza rete: 14.775 route, 14.775 chiavi uniche e zero collisioni nella lettura effettuata;
- otto coppie reali identificate come varianti `speech`/`transcription` e conservate come route distinte;
- quattro modelli con owner `optiplex` riconosciuti come locali e con `tool_calling=true`;
- chiavi identiche invertendo l'ordine del payload e assenza di URL nelle chiavi generate;
- persistenza delle varianti e recovery selettivo verificati su SQLite temporaneo;
- nessuna chiamata a `/api/models/test`, nessuna inferenza, nessuna abilitazione di Nadir e nessuna modifica del routing reale.

Il control plane e OmniRoute attivi non sono stati riavviati o sostituiti. L'immagine candidata non è collegata alla porta o al database del servizio attivo.

## Controlli originali eseguiti nell’ambiente di sviluppo

- compilazione Python di `app/` e `tests/`;
- 27 test automatici completati con esito positivo;
- nessuna chiamata di rete reale durante i test;
- contratto Nadir verificato con client HTTP simulato;
- verifica che Nadir resti bloccato quando disabilitato;
- verifica che `local_only` blocchi Nadir anche con `use_nadir=true`;
- verifica API key del control plane, incluso il blocco fail-closed se non configurata;
- scansione statica dei sorgenti senza segreti reali; l’unica credenziale lunga rilevata è il valore sintetico `Bearer abcdefghijklmnop` nel test di oscuramento;
- verifica che le decisioni riportino `executed=false`.

## Casi coperti

- catalogo sintetico di 1.500 route e menu dinamico limitato a 60;
- presenza congiunta delle fasce `frontier`, `balanced`, `light` e `unknown`;
- variazione della shortlist con seed diversi e risultato identico a parità di seed;
- modelli locali e filtro `local_only`;
- strumenti/visione supportati, non supportati e sconosciuti;
- contesto insufficiente e contesto sconosciuto;
- deduplicazione dei modelli logici;
- `401`, `402`, `403`, `404`, `429`, `400`, `503`;
- `Retry-After`, epoch reset e backoff;
- oscuramento di credenziali nei messaggi;
- scadenza dei cooldown;
- assenza di esecuzione dell’inferenza.

## Verifiche non ancora possibili qui

- compatibilità con la versione OmniRoute installata su aidocker;
- struttura reale e completezza di `/v1/models/query`;
- disponibilità di tutte le connessioni provider nel catalogo API;
- importazione automatica dei cooldown reali;
- build Docker sull’host aidocker;
- comportamento con credenziali e provider reali;
- performance su 1.000+ route reali;
- integrazione del fork `global-nadir`;
- verifica ed escalation della qualità.

Queste verifiche sono demandate all’agente locale tramite `prompts/AGENTE_LOCALE.md`, senza modificare il routing di produzione.
