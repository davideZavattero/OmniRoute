---
title: Integrazione global-nadir
---

# Integrazione `global-nadir`

Stato: il fork `3.8.53` è installato nel container OmniRoute con `GLOBAL_NADIR_ENABLED=true` e `GLOBAL_NADIR_SHADOW=true`. La combo `auto-intelligente` è creata e visibile in `/v1/models`; la selezione effettiva resta alle regole OmniRoute. Nadir è disabilitato e la Pipe OpenWebUI aggiornata è preparata ma non installata. Il primo tentativo controllato è terminato con HTTP 400 prima dell'inferenza a causa della risoluzione della combo dinamica. Il secondo ha ottenuto una decisione Nadir valida, ma è terminato con HTTP 503 prima dell'inferenza perché gli alias del catalogo non coincidevano con le route eseguibili. Il rollback è stato completato e la normalizzazione è stata corretta e validata offline; il collaudo end-to-end non è ancora riuscito.

Base upstream: tag `v3.8.53`, commit `191dce8d534ceb56c28a08e71381284a9a87838f`.

## Scopo

La strategia usa il catalogo logico del control plane senza serializzare migliaia di modelli dentro una combo. Una combo `auto` senza modelli o `candidatePool` espliciti continua a usare l'espansione dinamica upstream; il control plane valuta il catalogo e restituisce una shortlist limitata a 100 candidati.

OmniRoute conserva credenziali, scelta della connessione, quote, cooldown, breaker, traduzione ed esecuzione. Questa integrazione non esegue inferenza e non chiama direttamente Nadir hosted.

## Flag

```text
GLOBAL_NADIR_ENABLED=true
GLOBAL_NADIR_SHADOW=true
CONTROL_PLANE_URL=http://ai-control-plane:8890
CONTROL_PLANE_API_KEY=[iniettata a runtime, mai salvata nel repository]
```

- `GLOBAL_NADIR_ENABLED=false`: nessuna chiamata HTTP e decisione lasciata a `rules`.
- `GLOBAL_NADIR_SHADOW=true`: la decisione viene osservata, ma la selezione effettiva resta quella di `rules` e il pool originale non viene ristretto.
- Modalità non ombra: soltanto la shortlist autorizzata alimenta selezione e fallback. Se il control plane fallisce o nessun candidato resta disponibile, la strategia fallisce in modo chiuso invece di usare l'intero catalogo come fallback.

La disattivazione non richiede modifiche al database o alle combo.

## Contratto

Unica chiamata implementata:

```text
POST ${CONTROL_PLANE_URL}/api/v1/decision
X-Control-Plane-Key: [segreto]
Content-Type: application/json
```

Il body contiene:

- `scenario`, derivato da `taskType`;
- soltanto il testo dell'ultimo messaggio utente, limitato a 16.000 caratteri;
- `context_tokens`, `requires_tools`, `requires_vision`;
- `local_only`, proveniente da `autoConfig.globalNadir.localOnly`;
- `max_candidates`, predefinito 60 e limitato a 100;
- `rotation_seed`, hash SHA-256 troncato dell'identificatore opaco di sessione, se presente.

`use_nadir` viene deliberatamente omesso: resta autorevole l'impostazione del control plane, inclusa `NADIR_ENABLED=false`. Non vengono inviati menu, system prompt, cronologia, contenuto degli strumenti o chiavi provider.

La risposta deve avere `shadow_mode=true` ed `executed=false`. Sono rifiutati menu non validi, modello selezionato fuori menu, fallback fuori menu, risposte malformate e candidati che non coincidono con una coppia provider/modello realmente disponibile in OmniRoute. La connessione non viene imposta dal control plane: resta scelta dal router upstream.

Con `local_only=true`, soltanto i candidati con `is_local=true` possono entrare nel pool autorizzato. Il control plane impedisce inoltre Nadir quando `local_only` è attivo.

Errori, parser e timeout vengono registrati soltanto con cause sanificate. Prompt, chiavi, header e testo grezzo delle risposte non vengono registrati.

## Configurazione applicata

La combo `auto-intelligente` è stata creata tramite API con questa configurazione:

```json
{
  "name": "auto-intelligente",
  "strategy": "auto",
  "models": [],
  "config": {
    "routerStrategy": "global-nadir",
    "globalNadir": {
      "localOnly": false,
      "maxCandidates": 60,
      "timeoutMs": 2000
    }
  }
}
```

L'array `models` vuoto è consentito soltanto a una combo `auto` con `routerStrategy: "global-nadir"`; le altre combo vuote continuano a essere rifiutate. Non impostare `candidatePool` per il routing globale: un pool esplicito resta intenzionalmente autorevole e non viene ampliato.

La combo è pubblicata in `/v1/models` con metadati predefiniti `context_length=128000` e `max_output_tokens=8192`: questi valori descrivono il modello logico esposto, non la capacità verificata di ogni route selezionata. `auto-local` è rimasta disponibile e invariata.

## File della modifica

- `open-sse/services/autoCombo/globalNadirStrategy.ts`: nuova strategia, transport, validazione e privacy.
- `open-sse/services/autoCombo/routerStrategy.ts`: contesto e registrazione della nuova strategia.
- `open-sse/services/combo/autoConfig.ts`: configurazione `globalNadir`.
- `open-sse/services/combo/resolveAutoStrategy.ts`: decisione anticipata e perimetro dei fallback.
- `src/shared/constants/routingStrategies.ts`: valore `global-nadir` fra gli auto-router.
- `src/shared/validation/schemas/combo.ts`: validazione della combo globale dinamica.
- `src/lib/combos/globalNadir.ts`: riconoscimento condiviso delle combo globali dinamiche e dei target instradabili.
- `src/sse/services/model.ts`: risoluzione di combo dinamiche, mapping e fallback case-insensitive senza escludere `models: []`.
- `src/app/api/v1/models/catalog.ts`: pubblicazione della combo globale nel catalogo OpenAI-compatibile tramite il medesimo helper.
- `tests/unit/router-strategy-global-nadir.test.ts`: contratto, errori, duplicati, privacy e catalogo sintetico da 1.000 route.
- `tests/unit/combo/resolve-global-nadir.test.ts`: integrazione con il pool e i fallback.
- `tests/unit/combo/global-nadir-schema.test.ts`: vincoli di creazione e aggiornamento delle combo vuote.
- `tests/unit/combo/global-nadir-combo-resolution.test.ts`: sette regressioni per risoluzione della combo dinamica, combo statiche e combo vuote non autorizzate.
- `scripts/build/build-next-isolated.mjs`, `Dockerfile`: build Next suddivisa in compile/generate, workaround per la doppia rinomina del proxy e runtime Next completo.
- `.env.example`, `docs/reference/ENVIRONMENT.md`, `open-sse/services/AGENTS.md`: documentazione.

La strategia `nadir` upstream non è stata modificata.

## Verifica effettuata

- 42 test passati: 13 test di contratto/privacy `global-nadir`, 3 test di integrazione, 6 test dello schema combo, 7 test di risoluzione combo e 13 test upstream `nadir`.
- Typecheck `tsconfig.typecheck-core.json` passato.
- ESLint con le suppressions del progetto, Prettier e `git diff --check` passati sul codice finale.
- Controllo di coerenza `.env.example` / `ENVIRONMENT.md` passato.
- Smoke test dell'immagine finale senza rete, volume e segreti sintetici usa-e-getta passato: healthcheck e runtime Next verificati, container e volume eliminati.
- 35 test del control plane passati in container temporaneo senza rete e senza volumi di produzione, comprese le regressioni per gli alias `no-think` e i prefissi brevi.
- Controllo offline del catalogo reale: 14.771 ID pubblicati, 10.531 route normalizzate e zero ID normalizzati inesistenti. La sincronizzazione finale ha riportato `omniroute_writes=0`; `auto-local` è preservata.
- Container di produzione healthy con versione `3.8.53`; `auto-intelligente` e `auto-local` presenti in `/v1/models`.

Tutti i test di routing hanno usato risposte simulate e database temporanei nei container usa-e-getta. Nessun test ha chiamato `/v1/bucket` o usato i volumi di produzione. Il primo tentativo reale autorizzato è terminato con HTTP 400 prima della selezione del provider. Il secondo ha chiamato Nadir e ottenuto una decisione valida, ma è terminato con HTTP 503 prima della selezione del provider. Nessuno dei due tentativi ha eseguito inferenza o restituito token.

La validazione ombra iniziale del control plane aveva sincronizzato 14.775 route senza scritture verso OmniRoute e restituito 12 candidati con `shadow_mode=true`, `executed=false` e `nadir_used=false`. I controlli successivi verificano catalogo e matching, non il comportamento di una chat reale.

## Build e stato operativo

Il primo tentativo con `max_tokens=8` ha restituito HTTP 400: `getCombo()` escludeva la combo dinamica perché il suo array `models` era vuoto e OmniRoute non riusciva a determinare il provider. Non è stato selezionato alcun modello e non è stata eseguita inferenza. La correzione condivisa fra risoluzione e catalogo è ora installata.

L'immagine `omniroute-global-nadir:3.8.53-shadow` è stata completata con ID `sha256:e78de36b499c356d0a6eedef79f7a2a98e8a9caaae3ba958b58529cf14460bc9`. Il container usa l'override `/home/davide/fase1-ai-stack/docker-compose.global-nadir.yml`; il file `docker-compose.yml` originale non è stato modificato.

Il container `omniroute` esegue il fork con `GLOBAL_NADIR_ENABLED=true` e `GLOBAL_NADIR_SHADOW=true`. Il control plane resta in modalità ombra con `NADIR_ENABLED=false` e `inference_execution=false`. Selezione del provider, fallback, token e costi end-to-end non sono ancora collaudati: serve un nuovo consenso esplicito per una terza singola richiesta reale.

Il secondo tentativo, sempre con `max_tokens=8`, ha prodotto alle `2026-11-14T22:01:50Z` una decisione Nadir su 60 candidati: `no-think/bai/claude-opus-5`. La route esisteva nel catalogo pubblico, ma il control plane la rappresentava con provider `no-think` e modello completo `no-think/bai/claude-opus-5`, mentre il pool auto usa il provider reale e la route canonica. Il fail-closed ha correttamente rifiutato il fallback sull'intero catalogo con HTTP 503 e senza inferenza. Il backup precedente è `/home/davide/fase1-ai-stack/control-plane-backups/pre-nadir-20261114T220127Z`.

Dopo il 503 sono stati ripristinati `NADIR_ENABLED=false` e `GLOBAL_NADIR_SHADOW=true`; salute e catalogo sono stati riverificati. La normalizzazione del control plane ora usa `owned_by` e rimuove `no-think/` soltanto se l'ID canonico risultante è realmente pubblicato. Il backup dei file precedenti è `/home/davide/fase1-ai-stack/control-plane-backups/pre-alias-20261114T221302Z`. La route `bai` / `bai/claude-opus-5` risulta attiva e non vi sono route `no-think` attive. Questo non dimostra ancora il successo end-to-end.

## Backup e rollback

Il backup OmniRoute si trova in `/home/davide/fase1-ai-stack/omniroute-backups/20261114T174105Z`; l'integrità del database è stata verificata. L'immagine precedente è conservata come `omniroute:rollback-global-nadir-20261114T174105Z`.

Per ripristinare il servizio senza l'override del fork:

```bash
cd /home/davide/fase1-ai-stack
docker compose -f docker-compose.yml up -d --no-deps --force-recreate omniroute
```

Il backup OpenWebUI si trova in `/home/davide/fase1-ai-stack/openwebui-backups/20261114T180122Z` e il suo database ha superato il controllo di integrità. Non è stato necessario ripristinarlo perché la Pipe esistente non è ancora stata modificata.

## OpenWebUI

La nuova Pipe `omniroute_control_plane_provenance.py` versione `0.2.0` è preparata localmente, ma non installata. Usa `auto-intelligente` senza chiamare direttamente il control plane e senza forzare `local_only` o `use_nadir`; conserva proxy e footer con modello effettivo, provider, token e costo quando disponibili.

La Pipe attualmente attiva resta la versione precedente, globale e predefinita, che forza `local_only=true` e `use_nadir=false`. Durante l'installazione della nuova versione occorre aggiornare anche `valves.DEFAULT_MODEL=auto-intelligente` nel valore persistito, senza esporre le chiavi. L'ID della Pipe e `DEFAULT_MODELS=omniroute_control_plane_provenance` restano invariati.

## Prima del collaudo reale

- `NADIR_API_KEY` è configurata direttamente sul server nel file `.env` del control plane con permessi `600`; non è stata salvata nel repository né mostrata nei log. `NADIR_ENABLED` resta `false` fino al nuovo collaudo autorizzato.
- Verificare il file Compose o environment effettivamente usato dal control plane prima di modificare `NADIR_ENABLED`.
- Ottenere un'approvazione esplicita per una singola richiesta sintetica controllata, che può selezionare un modello cloud e comportare un costo minimo.
- Non trattare il ranking attuale come punteggio di qualità verificato: manca un `quality_score` attendibile.
- L'inoltro sanitizzato degli eventi recovery non è attivo in questa integrazione e va completato separatamente.

Soltanto dopo questi passaggi si potrà disattivare temporaneamente `GLOBAL_NADIR_SHADOW`, eseguire il collaudo controllato e, se riuscito, installare la nuova Pipe OpenWebUI.
