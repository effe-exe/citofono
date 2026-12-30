![Citofono: commenti una parola, ti risponde lui](img/banner.png)

# Citofono

Qualcuno commenta una parola sotto un tuo post di Instagram, e Citofono gli manda in DM il link che avevi promesso. È il sistema che usiamo ogni giorno su [@effe.exe](https://www.instagram.com/effe.exe), ripulito e pronto da installare sul tuo profilo.

Usa l'API ufficiale di Meta e gira sul tuo Cloudflare, con le tue chiavi. In mezzo non c'è nessun nostro server.

## Cosa fa
- **Commenti.** Riconosce la parola, risponde sotto al commento e scrive in DM.
- **DM e storie.** La stessa parola funziona anche scritta in chat o in risposta a una storia.
- **Errori di battitura.** "gost", "#GHÒST" e "ghosttt!!" vanno bene per GHOST. "host" no.
- **Chi chiede, non chi chiacchiera.** "Mi mandi ANIMAZIONE?" vale, "che bella animazione" no.
- **Follow, se lo vuoi.** Il link va solo a chi ti segue. Agli altri chiede di seguirti e poi ricontrolla da solo. Se Instagram non sa dirlo, il link aspetta. Attenzione: le [regole di Meta sullo spam](https://transparency.meta.com/policies/community-standards/spam/) sono contrarie a chiedere un follow in cambio di un contenuto, quindi decidi tu.
- **Link aperti.** Conta quanti link vengono aperti per ogni parola, senza sapere da chi.
- **STOP e CANCELLA.** Chi scrive STOP non riceve più niente, chi scrive CANCELLA fa sparire i propri dati.
- **Chat private.** I messaggi che non c'entrano restano a te: il testo non viene conservato.

## Come si installa
Metti in conto un'ora o due la prima volta, quasi tutte sulle pagine di Meta. I passi sono in **[SETUP.md](SETUP.md)**.

Se hai Claude Code, apri la cartella e scrivigli:
```
Leggi AGENTS.md e aiutami a installare Citofono
```
Poi, per ogni post, basta una riga:
```
npm run citofono parola GUIDA "La mia guida" https://iltuosito.it/guida
npm run citofono stato
```

## Quanto costa
| | |
|---|---|
| Cloudflare | piano gratis |
| App su Meta | gratis, e senza revisione se la usi solo sul tuo profilo |
| Zernio, solo per il controllo del follow | i primi due profili sono gratis |

Prezzi controllati il 27 dicembre 2026.

## Cosa sapere prima
- **Non è istantaneo.** Guarda Instagram una volta al minuto, e ogni 5-20 secondi quando c'è movimento. Le notifiche di Meta alla nostra app, senza revisione, non arrivavano.
- **Le regole di Instagram restano.** Un solo DM per commento, entro 7 giorni. Poi puoi scrivere solo entro 24 ore dall'ultimo messaggio della persona, quindi niente newsletter in DM.
- **Con il controllo del follow c'è un passaggio in più.** Instagram dice chi ti segue solo dopo che la persona ti ha scritto, per questo il primo DM chiede di rispondere SÌ.
- **Un link inoltrato conta** come aperto anche se lo apre un altro.
- **Il testo privacy è un punto di partenza**, non una consulenza legale. Se raccogli dati di altre persone, il responsabile sei tu.

### Cosa abbiamo provato davvero
Commento, DM, controllo del follow e invio del link girano sul nostro profilo dal 24 dicembre 2026. Le risposte alle storie e il conto dei link sono nuovi: passano i test automatici, ma non li abbiamo ancora visti con una persona vera. Questa versione ripulita passa i test su un Instagram finto e non è ancora stata installata da zero su un altro profilo. Se ti blocchi, apri una issue.

## In English
Comment-to-DM for your own Instagram account, on Meta's official API and your own free Cloudflare account: keyword matching with typos, optional follower check, anonymous link counts. Point your coding agent at [AGENTS.md](AGENTS.md). Texts people receive are in Italian, all in `src/messages.js`.

## Licenza
[MIT](LICENSE). Fatto da [effe.exe](https://effedotexe.com) con Claude. Non è un prodotto di Meta o Instagram.
