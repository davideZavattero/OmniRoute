---
title: Routing globale OmniRoute e integrazione global-nadir
---

# Routing globale OmniRoute e integrazione `global-nadir`

## Stato operativo

Il fork basato su OmniRoute `3.8.53` è attivo su `aidocker`. La chat generale di OpenWebUI usa la Pipe **OmniRoute Auto + telemetria**, che instrada ogni richiesta verso la combo nativa `auto`.

La selezione effettiva usa il router nativo `score`: il pool viene valutato a ogni richiesta e i fallback restano gestiti da OmniRoute. Nadir non è necessario per questo percorso. L'integrazione `global-nadir` resta facoltativa e in modalità ombra:

```text
GLOBAL_NADIR_ENABLED=true
GLOBAL_NADIR_SHADOW=true
NADIR_ENABLED=false
```

`auto-local` è invariata e conserva esclusivamente i quattro modelli locali.

Base upstream: tag `v3.8.53`, commit `191dce8d534ceb56c28a08e71381284a9a87838f`.

## Pool globale `auto`

La configurazione attiva comprende:

```text
65 provider
4.363 modelli
routerStrategy=score
explorationRate=0
meta-router=0
excludeTosAvoid=false
```

Il pool considera tutti i provider e gli account chat realmente utilizzabili, senza preferire un solo gateway e senza limitarsi ai modelli locali. Dei provider con account attivi, 82 provider per 114 account sono stati esaminati: 62 sono inclusi nel pool e 20 esclusi con motivazione.

I provider sintetici senza autenticazione inclusi sono `duckduckgo-web`, `cloudflare-playground` e `uncloseai`.

Sono esclusi:

- endpoint non-chat o di ricerca: `cartesia`, `inworld`, `jina-ai`, `runwayml`, `stability-ai`, `voyage-ai`, `exa-search`, `firecrawl`, `jina-reader`, `serper-search`, `tavily-search`;
- credenziali mancanti/non utilizzabili o runtime assente: `claude-web`, `cline`, `gemini-web`, `huggingchat`, `huggingface`, `kimi`, `lmarena`, `opencode-zen`;
- `github-models`, perché il servizio è stato ritirato.

`deepseek-web`, `kimi-web`, `nscale`, `oneminai` e `reka` possono comparire nel pool statico, ma il credential gate li salta quando l'autenticazione non è valida. Questi controlli non devono essere indeboliti.

Un alias persistente `auto → openrouter/openrouter/auto` deviava inizialmente il routing verso OpenRouter. È stato eliminato e il database non contiene più quell'alias. Il nome `auto` identifica ora il router virtuale globale.

## Correzione del catalogo Arcee

Sono stati aggiornati:

- `open-sse/config/providers/registry/arcee-ai/index.ts`;
- `tests/unit/combo/arcee-models-discovery.test.ts`.

Entrambi gli account Arcee espongono ora sei modelli ciascuno; nel pool `auto` risultano sei modelli Arcee e dodici coppie account/modello raggiungibili.

Verifiche: 46 test su 46 superati, ESLint e typecheck core superati, smoke test isolato con `--network none` superato.

Immagine attiva:

```text
omniroute-global-nadir:3.8.53-full-pool
sha256:87726a8603fadf0e06e7959f037bd9f99fd5a723025c276950a4244b1d800b17
```

Rollback conservato:

```text
omniroute-global-nadir:3.8.53-full-pool-pre-arcee
```

## Test di routing effettuati

Sono state eseguite richieste controllate con `max_tokens=8`:

- richiesta semplice: modello Cohere North Mini Code tramite Kilo Gateway, strategia `score`, 578 token in ingresso e 8 in uscita, costo 0, con un fallback riuscito;
- coding: modello NVIDIA Nemotron 3 Ultra tramite Kilo Gateway, intento `code` e task `coding`, 1.190 / 8 token, costo 0;
- reasoning: modello NVIDIA Nemotron 3 Nano Omni Reasoning tramite Kilo Gateway, 1.203 / 8 token, costo 0;
- distribuzione: escludendo temporaneamente le sole connessioni Kilo per una chiave di test usa-e-getta, sono avvenuti 17 fallback e la risposta finale è arrivata da Baidu ERNIE 5.5 Flash Preview tramite OpenRouter, 802 / 8 token, costo 0.

Prima del test di distribuzione, tutte le 1.285 candidature Kilo erano state escluse tramite `auto_candidate_overrides`. Le cinque esclusioni temporanee e la chiave di test sono state eliminate; non risultano override orfani. La chiave reale di OpenWebUI non è stata modificata.

Questi test dimostrano selezione per richiesta e fallback oltre un singolo provider. Non costituiscono una classifica di qualità assoluta dei modelli.

## OpenWebUI

La Pipe `omniroute_control_plane_provenance` versione `0.3.2` è attiva e globale con:

```text
name=OmniRoute Auto + telemetria
DEFAULT_MODEL=auto
```

Non chiama il control plane o Nadir e non forza `local_only`. Inoltra la richiesta a OmniRoute e aggiunge un footer con:

- modello effettivo;
- provider upstream, quando esposto nei metadati;
- token in ingresso, in uscita e totali;
- costo, quando disponibile.

Il provider visualizzato è quello upstream presente nel campo `provider` dello chunk di streaming, per esempio `Nvidia`; non è il nome del gateway OmniRoute. Non viene inventata una mappatura modello → gateway quando il gateway non è esposto.

Il test minimo finale ha restituito un modello NVIDIA Nemotron 3 Nano Omni Reasoning, provider `Nvidia`, 23 token in ingresso, 8 in uscita e costo 0. Modello, provider, token e costo sono stati verificati nel footer.

Per usare il percorso configurato, selezionare in OpenWebUI **OmniRoute Auto + telemetria**, non il vecchio endpoint o una combo locale.

Il modello ha anche una configurazione persistente che preseleziona nelle nuove chat i cinque server MCP (`OmniRoute`, `net-probe`, `Home assistant`, `Hassio assistant`, `Esphome`) e la Skill `reverse-engineer-anything`. Il vecchio Tool `Network Probe` e la Skill `OmniRoute Footer Pipe` non sono preselezionati perché duplicano funzioni già coperte. Ricerca web e interprete codice sono attivi per impostazione predefinita; gli strumenti integrati, caricamento file, memoria e permessi strumento completi sono abilitati.

La verifica in una nuova chat mostra `Strumenti 6 — 5 selezionati`, `Skill 2 — 1 selezionata`, ricerca web e interprete codice attivi. Questo conferma la selezione iniziale, non l'esecuzione di ogni singolo MCP. Un terminale OpenWebUI per shell generale e accesso diretto al file system di `aidocker` non è ancora configurato.

## Riconciliazione periodica dei cataloghi

Il timer utente `omniroute-reconcile.timer` esegue ogni sei ore, al minuto 17 (`00:17`, `06:17`, `12:17`, `18:17`), lo script:

```text
/home/davide/fase1-ai-stack/omniroute-reconciler/reconcile.py
```

Il meccanismo usa le API ufficiali di OmniRoute per sincronizzare i cataloghi delle connessioni attive non escluse. Nuovi provider e account vengono quindi inclusi automaticamente; errori di autenticazione, quota e indisponibilità vengono ricontrollati per rilevare eventuali recuperi. Non riscrive combo o connessioni e non modifica la strategia di routing. `auto-local` viene confrontata prima e dopo ogni esecuzione; la sincronizzazione viene rifiutata se la potatura automatica dei passaggi delle combo risulta abilitata.

L'analisi testuale usa esclusivamente il modello locale `optiplex/gemma4-e4b`, senza crediti Kimi o inferenza cloud. Gemma riceve soltanto dati aggregati per provider, senza chiavi, nomi account o identificatori di connessione, e non può applicare modifiche. Se l'analisi locale fallisce, viene conservato un report deterministico.

I report privati, con permessi `600`, sono disponibili in:

```text
/home/davide/fase1-ai-stack/omniroute-reconciler/state/latest.md
/home/davide/fase1-ai-stack/omniroute-reconciler/state/latest.json
```

La pianificazione `systemd --user` è persistente anche dopo il logout tramite `linger`. Nadir resta disabilitato e in modalità ombra.

## Confini di `global-nadir`

La strategia opzionale usa il catalogo logico del control plane senza serializzare migliaia di modelli dentro una combo. Una richiesta in ombra contiene scenario, ultimo messaggio utente limitato a 16.000 caratteri, requisiti tecnici e un seed opaco; non invia credenziali provider, menu, cronologia o contenuto degli strumenti.

OmniRoute conserva credenziali, scelta della connessione, quote, cooldown, breaker, traduzione ed esecuzione. Con `GLOBAL_NADIR_SHADOW=true`, una decisione osservata non modifica il pool o la selezione effettiva. Il percorso `auto` corrente non dipende da Nadir né dalla sua chiave API.

## Snapshot, backup e rollback

Gli snapshot sanitizzati del pool e dei candidati si trovano in:

```text
/home/davide/fase1-ai-stack/omniroute-global-nadir/.build-global-nadir/
```

I backup delle versioni precedenti della Pipe si trovano in:

```text
/app/backend/data/function-backups/
```

I backup OmniRoute e OpenWebUI iniziali restano rispettivamente in:

```text
/home/davide/fase1-ai-stack/omniroute-backups/20261114T174105Z
/home/davide/fase1-ai-stack/openwebui-backups/20261114T180122Z
```

Il file Compose originale non è stato modificato; il fork usa `/home/davide/fase1-ai-stack/docker-compose.global-nadir.yml`.
