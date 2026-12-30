# Come si installa

Ci vuole circa un'ora la prima volta, quasi tutta sulle pagine di Meta. Se usi Claude Code (o un altro agente), apri questa cartella e scrivigli: **"Leggi AGENTS.md e aiutami a installare Citofono"**. Fa lui la parte tecnica, tu fai i login.

## Cosa ti serve
- Un profilo Instagram **professionale** (creator o business). Il cambio è gratis, nelle impostazioni di Instagram.
- Un account Facebook, per entrare nel sito sviluppatori di Meta.
- Un account [Cloudflare](https://dash.cloudflare.com/sign-up). Basta il piano gratis.
- [Node.js](https://nodejs.org) 22 o più recente.
- Un secondo profilo Instagram per provare, tuo o di un amico.
- Solo se vuoi dare il link a chi ti segue: un account [Zernio](https://zernio.com). I primi due profili collegati sono gratis.

## 1. Metti Citofono sul tuo Cloudflare
```
npm install
npx wrangler login
npx wrangler d1 create citofono
```
L'ultimo comando scrive un `database_id`: copialo in `wrangler.jsonc` al posto di `INCOLLA_QUI_L_ID`. Nello stesso file metti il tuo nome utente in `IG_USERNAME`, senza @. Poi:
```
npm run db
npm run deploy
```
Alla fine vedi un indirizzo tipo `https://citofono.tuonome.workers.dev`. Mettilo in `LINKS`, dentro `wrangler.jsonc`, e rifai `npm run deploy`: così conta quanti link vengono aperti. Citofono è acceso ma muto: con `MODE` su `off` non scrive a nessuno.

## 2. Crea la tua app su Meta
È un'app che usi solo tu, per il tuo profilo. Le scritte possono cambiare un po', Meta le sposta spesso.

1. Vai su [developers.facebook.com/apps](https://developers.facebook.com/apps) e crea un'app. Nel nome non mettere "Instagram", "Insta" o "IG".
2. Come caso d'uso scegli quello per gestire messaggi e contenuti su Instagram, e basta quello.
3. Collega un portfolio business. Se non ne hai uno, lo crei da lì.
4. Apri il caso d'uso, "Personalizza", e aggiungi questi permessi: `instagram_basic`, `instagram_manage_comments`, `instagram_manage_messages`.
5. In "Ruoli dell'app" aggiungi il tuo profilo come tester di Instagram, poi accetta l'invito su Instagram, in [App e siti web](https://www.instagram.com/accounts/manage_access/).
6. Nella pagina "Unified login", al punto "Genera i token d'accesso", aggiungi il profilo e premi **Genera token**. Meta può mostrarlo una volta sola: lascia aperta la finestra fino al passo 3.
7. Nelle impostazioni di base dell'app metti come informativa privacy `https://IL-TUO-INDIRIZZO/privacy`, poi pubblica l'app.

**Serve la revisione di Meta?** Per usarlo solo sul tuo profilo no: [Meta scrive](https://developers.facebook.com/documentation/instagram-platform/overview) che basta lo Standard Access. Se vuoi farlo usare ad altri, invece, servono la revisione e un'azienda verificata.

## 3. Salva la chiave
```
npx wrangler secret put IG_TOKEN
```
Incolla il token quando te lo chiede. **Non scriverlo in un file, in una chat o in uno screenshot**, nemmeno in quella con Claude: chi ce l'ha può leggere e scrivere dal tuo profilo.

Dopo un minuto prova `npm run citofono stato`. Deve dire "tutto bene".

## 4. Provalo con un solo profilo
1. In `wrangler.jsonc` metti `"MODE": "test"` e in `TEST_USERS` il nome del secondo profilo, poi `npm run deploy`.
2. Accendi una parola:
```
npm run citofono parola GUIDA "La mia guida" https://iltuosito.it/guida
```
3. Dal secondo profilo commenta GUIDA sotto un tuo post. Entro un minuto circa arriva il DM. Se non lo vedi, guarda nelle richieste di messaggi.
4. Tutto bene? `"MODE": "live"`, `npm run deploy`, e risponde a tutti.

I commenti scritti prima di accendere la parola non contano: accendila prima di pubblicare il post.

Citofono risponde solo se il resto del commento sembra una richiesta ("ciao", "mi mandi", "grazie"). La lista di queste parole è `ASK`, in `src/match.js`, ed è quasi tutta in italiano: se chi ti segue scrive in un'altra lingua, aggiungi le sue. Scegli comunque una parola che la gente non scriverebbe per caso.

## 5. Il link solo a chi ti segue (se vuoi)
Meta dice chi ti segue solo alle app con l'accesso avanzato. Zernio ce l'ha, e Citofono lo chiede a lui.

Prima di accenderlo, sappi che le [regole di Meta sullo spam](https://transparency.meta.com/policies/community-standards/spam/) sono contrarie a chiedere un follow in cambio di un contenuto. Decidi tu: di base è spento.

1. Crea un account su [zernio.com](https://zernio.com), poi una chiave API, e salvala: `npx wrangler secret put ZERNIO_KEY`
2. `npm run citofono zernio`, aspetta un minuto e rilancialo: ti dà il link per collegare il profilo.
3. Quando dice "collegato", metti `"FOLLOW_CHECK": "on"` e fai `npm run deploy`.
4. Prova con un profilo che ti segue e uno che non ti segue.

Non accendere anche le automazioni di Zernio: le persone riceverebbero due risposte.

Prima di accenderlo per tutti sistema i testi in `src/messages.js` e rileggi la pagina `/privacy`: è un punto di partenza, non una consulenza legale.

## Se qualcosa non va
Parti sempre da `npm run citofono stato`.

| Cosa vedi | Cosa fare |
|---|---|
| "Non è ancora mai partito" | Manca `IG_TOKEN`, o non è passato un minuto |
| `code 190` | Il token non vale più: rifai il punto 6 del passo 2 e salvalo di nuovo |
| `cannot pick the account` | `IG_USERNAME` è scritto male, o quel profilo non è collegato all'app |
| `code 4`, `17`, `613`, `80002` | Hai fatto troppe richieste a Meta. Aspetta: riprende da solo |
| `code 10` o `200` | Manca un permesso. Se prima funzionava aspetta mezz'ora, a noi è tornato da solo |
| `zernio 401` | La chiave di Zernio è sbagliata |
| Non segue, ma dice di sì | Instagram ci mette un po'. Citofono riguarda dopo 10 minuti, 1 ora e 6 ore |

## Le notifiche di Meta (puoi saltarle)
Citofono guarda Instagram da solo ogni minuto, e ogni pochi secondi quando qualcuno sta scrivendo. Se la tua app riceve i webhook veri puoi aggiungerli: salva i segreti `IG_APP_SECRET` e `VERIFY_TOKEN` (una parola lunga inventata da te), metti `APP_ID` tra le `vars`, e su Meta usa `https://IL-TUO-INDIRIZZO/webhook` con `comments` e `messages`. Con la nostra app, senza revisione, le notifiche dei commenti veri non arrivavano.
