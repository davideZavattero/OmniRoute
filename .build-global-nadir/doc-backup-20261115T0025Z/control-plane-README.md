# OmniRoute AI Control Plane — MVP 0.1.0

Primo nucleo **in modalità ombra** per aggiungere a OmniRoute un catalogo globale, stati di recupero comprensibili e shortlist dinamiche senza creare combo da migliaia di modelli.

## Stato delle correzioni

Le correzioni del 14 novembre 2026 sono state validate nel progetto separato `/home/davide/fase1-ai-stack/omniroute-control-plane-candidate` e poi attivate sul solo servizio `ai-control-plane`. Il servizio resta in modalità ombra: Nadir è disabilitato e il control plane non esegue inferenza. Le modifiche a OpenWebUI sono documentate nel piano di integrazione separato.

Il backup precedente all'attivazione si trova in `/home/davide/fase1-ai-stack/control-plane-backups/20261114T153535Z`; l'immagine di rollback è `omniroute-control-plane:rollback-20261114T153535Z`.

- `supports_tools` riconosce `capabilities.tool_calling`, mantiene il fallback `function_calling` e conserva la precedenza di `supports_tools`/`supportsTools`.
- La classificazione locale usa flag espliciti, provider locali riconosciuti e allowlist di owner e combo. `optiplex` è incluso perché verificato come owner dei quattro modelli locali su aidocker; `auto-local` è incluso perché la sua definizione contiene esattamente quei quattro modelli. Un URL privato o un generico provider OpenAI-compatible non rende locale una route; un flag `is_local=false` esplicito prevale sempre.
- Le route con la stessa chiave storica vengono deduplicate solo se equivalenti per variante API, contesto e capacità. Le varianti reali ricevono un suffisso SHA-256 di 16 caratteri calcolato su un descrittore sanitizzato composto da `type`, `subtype`, `api_format`, eventuali identificatori `supported_endpoints` non-URL e capacità normalizzate. URL, credenziali, header e prompt non entrano nell'hash.
- Le route non collidenti mantengono la chiave storica `provider:connection:model`. Le varianti persistono separatamente e il recovery si applica soltanto alla chiave interessata.

## Confini di questa versione

Implementato:

- lettura del catalogo da `/v1/models/query`, con fallback a `/v1/models`;
- normalizzazione di modelli, provider, route e capacità note;
- database SQLite indipendente da OmniRoute;
- classificazione di errori HTTP e stati di recupero;
- riepilogo degli interventi richiesti;
- filtro sull'intero catalogo per scenario, contesto, strumenti, visione e privacy;
- deduplicazione dei modelli logici;
- shortlist dinamica di massimo 100 modelli per Nadir;
- stratificazione `frontier`, `balanced`, `light` e `unknown`, con rotazione deterministica;
- adattatore opzionale per `POST /v1/bucket`;
- fallback locale contenuto se Nadir è disattivato, irraggiungibile o non sceglie un modello valido;
- hash SHA-256 del prompt nello storico, mai il testo;
- API di verifica e configurazione Docker.

Non ancora implementato:

- esecuzione dell'inferenza;
- modifica del routing reale;
- fork di OmniRoute;
- Recovery Center grafico;
- sincronizzazione automatica di tutti i cooldown interni;
- scrittura di stati nel database OmniRoute;
- reautenticazione OAuth;
- verifica della qualità ed escalation;
- gestione automatica di tutte le connessioni non esposte dall'API modelli.

**Nessun endpoint di questo MVP chiama un modello per generare testo.** La chiamata Nadir, se esplicitamente abilitata, chiede soltanto una decisione.

## Principio del catalogo illimitato

Il numero di route nel catalogo non è limitato a 100. Ogni richiesta valuta tutte le route presenti nel database. Il limite massimo di 100 riguarda soltanto il menu temporaneo inviato a Nadir.

La shortlist:

- non è una combo statica;
- cambia in base a richiesta, disponibilità, metadati e seed di rotazione;
- non elimina i modelli sconosciuti;
- conserva i modelli con capacità incerte, marcando l'assunzione da verificare;
- esclude soltanto incompatibilità esplicite o indisponibilità;
- deduplica lo stesso modello logico offerto da più route;
- riserva spazio a fasce di qualità diverse e ai modelli con qualità non ancora nota;
- usa un seed di rotazione per esplorare alternative senza rinunciare a un ordinamento deterministico;
- espone `quality_band` e `shortlist_band_counts` per rendere verificabile la composizione del menu.

Il punteggio di selezione finale resta distinto dal punteggio usato per variare la shortlist: il fallback locale continua quindi a partire dal candidato con il punteggio complessivo più alto fra quelli selezionati.

## Sicurezza predefinita

- `CONTROL_PLANE_SHADOW_MODE=true`.
- `NADIR_ENABLED=false`.
- porta pubblicata su `127.0.0.1`, non sulla LAN;
- chiave indipendente `CONTROL_PLANE_API_KEY`, obbligatoria per ogni API protetta;
- confronto della chiave a tempo costante e blocco delle API se non è configurata;
- `local_only` blocca anche Nadir, compresa una richiesta esplicita `use_nadir=true`;
- nessuna scrittura su OmniRoute;
- nessuna modifica a OpenWebUI, VSCode, Home Assistant o llama-swap;
- nessun prompt nel database;
- nessun segreto nei log applicativi;
- container non root con limite di 512 MB;
- database e volume separati.

Se Nadir viene abilitato con il servizio hosted, il prompt viene inviato al `NADIR_BASE_URL` configurato. Verificare privacy, conservazione dei prompt, costi e limiti prima di abilitarlo. Per dati sensibili usare un deployment compatibile self-hosted oppure lasciare Nadir disattivato.

## Avvio sul server aidocker

Requisiti:

- Docker e Docker Compose;
- rete Docker esistente `ai-stack_ai`;
- una chiave OmniRoute che possa leggere i modelli;
- pacchetto sorgente copiato sul server.

Non modificare il Compose esistente. Questo progetto usa un file Compose autonomo.

1. Copiare il progetto, per esempio in:

   ```text
   /home/davide/fase1-ai-stack/omniroute-control-plane
   ```

2. Entrare nella directory e preparare l'ambiente:

   ```bash
   cd /home/davide/fase1-ai-stack/omniroute-control-plane
   cp .env.example .env
   openssl rand -hex 32
   ```

   Inserire in `.env`:

   - il valore casuale generato come `CONTROL_PLANE_API_KEY`;
   - una chiave OmniRoute esistente come `OMNIROUTE_API_KEY`;
   - `NADIR_ENABLED=false`.

   Non stampare né condividere il file compilato.

3. Avviare soltanto il control plane:

   ```bash
   docker compose up -d --build
   docker compose ps
   ```

4. Verificare la salute:

   ```bash
   curl -sS http://127.0.0.1:8890/health
   ```

   Risultato atteso: `shadow_mode=true`, `nadir_enabled=false`, `inference_execution=false`.

5. Sincronizzare il catalogo in sola lettura:

   ```bash
   CONTROL_KEY='inserire-localmente-la-chiave-del-control-plane'
   curl -sS -X POST http://127.0.0.1:8890/api/v1/catalog/sync \
     -H "X-Control-Plane-Key: $CONTROL_KEY"
   ```

   Non salvare la chiave nella history se il terminale è condiviso. L'esempio è inteso per una sessione locale controllata.

6. Leggere il riepilogo:

   ```bash
   curl -sS http://127.0.0.1:8890/api/v1/recovery \
     -H "X-Control-Plane-Key: $CONTROL_KEY"
   ```

7. Provare una decisione locale, senza Nadir e senza inferenza:

   ```bash
   curl -sS -X POST http://127.0.0.1:8890/api/v1/decision \
     -H "X-Control-Plane-Key: $CONTROL_KEY" \
     -H "Content-Type: application/json" \
     -d '{"scenario":"general","prompt":"Spiegami la differenza fra due configurazioni","use_nadir":false}'
   ```

La risposta contiene `executed=false`, il modello che verrebbe scelto, i candidati valutati, le esclusioni e le alternative.

## API principali

| Metodo | Endpoint | Scopo |
|---|---|---|
| GET | `/health` | Salute pubblica, senza dati sensibili |
| GET | `/api/v1/status` | Configurazione non segreta e riepilogo |
| POST | `/api/v1/catalog/sync` | Lettura modelli e aggiornamento SQLite locale |
| GET | `/api/v1/catalog` | Catalogo paginato, filtri provider/disponibilità |
| GET | `/api/v1/recovery` | Stati e interventi richiesti |
| POST | `/api/v1/recovery/preview` | Classifica un errore senza salvarlo |
| POST | `/api/v1/recovery/events` | Classifica e salva lo stato di una route |
| POST | `/api/v1/decision` | Shortlist e scelta simulata, nessuna inferenza |
| POST | `/api/v1/nadir/test` | Test Nadir, bloccato se disabilitato |

La documentazione OpenAPI interattiva è disponibile su `/docs` dopo l'avvio.

## Esempi di stati recovery

- `auth_required`: credenziali non valide o login da rifare;
- `credits_exhausted`: crediti terminati, intervento necessario;
- `permission_required`: permessi o accesso al modello da verificare;
- `model_removed`: modello non trovato, revisione catalogo;
- `quota_wait`: quota esaurita fino al reset;
- `cooldown`: attesa temporanea;
- `degraded`: errore temporaneo con backoff;
- `request_incompatible`: incompatibilità limitata alla richiesta;
- `unknown`: errore da esaminare.

Le decisioni temporanee usano `Retry-After`, `Retry-After-Ms` e alcuni header standard di reset quando presenti. I valori predefiniti sono dichiarati nella fonte della decisione e non vanno confusi con un reset comunicato dal provider.

## Test

Il pacchetto include 33 test automatici, senza chiamate di rete reali:

```bash
python3 -m unittest discover -s tests -v
```

Per eseguirli fuori da Docker servono le dipendenze di `requirements.txt`. I test coprono un catalogo sintetico di 1.500 route, stratificazione e rotazione della shortlist, privacy locale, blocco Nadir in `local_only`, capacità incerte, deduplicazione, stati di recupero, autenticazione API e contratto Nadir simulato. I test di regressione aggiunti coprono `tool_calling`, i quattro modelli Optiplex, il mancato riconoscimento locale di un generico gateway privato, la stabilità delle chiavi delle varianti, la loro persistenza, il recovery selettivo e l'ammissione di `auto-local` al filtro `local_only`.

## Rollback

Il vecchio stack non viene modificato. Per fermare soltanto il nuovo servizio:

```bash
docker compose down
```

Il volume `control-plane-data` conserva il database. Non usare `down -v` se si vuole conservare lo storico.

## Prossimi passaggi

1. Validare la risposta reale delle API della versione installata di OmniRoute.
2. Mappare connessioni, cooldown e lockout non presenti nella risposta modelli.
3. Alimentare automaticamente gli eventi recovery dagli errori reali.
4. Realizzare la Recovery Center in sola lettura.
5. Aggiungere il fork minimo `global-nadir` descritto in `docs/OMNIROUTE_FORK.md`.
6. Attivare gradualmente routing e azioni amministrative con rollback.

Vedere anche `docs/RECOVERY_MODEL.md` e `prompts/AGENTE_LOCALE.md`.
