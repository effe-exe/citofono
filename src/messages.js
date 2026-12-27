// Tutti i testi che le persone leggono. Cambiali come vuoi: ogni DM deve restare sotto i 1.000 byte (limite di Instagram).
// Every text people see. Keep each DM under 1,000 bytes.
export const FOLLOW_BUTTON = 'Ti seguo';

const STOP = '(Messaggio automatico. Scrivi STOP e non ti scrivo più.)';

// FOLLOW_CHECK=on: the first DM. Instagram says who follows only after the person has answered, so this step can't be skipped.
export const first = (c) =>
  `Ciao! Hai chiesto "${c.title}" nei commenti.\n\nRispondi SÌ qui sotto e ti mando il link.\n\n${STOP}`;

// FOLLOW_CHECK=off: the link goes out in the first message, and following is only an invitation.
export const direct = (c, me) =>
  `Ciao! Ecco il link per "${c.title}":\n${c.url}\n\nSe ti torna utile segui @${me}.\n\n${STOP}`;

export const askFollow = (c, me) =>
  `Ci siamo quasi. "${c.title}" è gratis per chi segue @${me}.\n\nSegui il profilo, poi tocca "${FOLLOW_BUTTON}" e ti mando subito il link.`;

export const stillNot = (me) =>
  `Non vedo ancora il follow a @${me}. A volte Instagram ci mette un minuto: riprova tra poco.`;

export const deliver = (c) =>
  `Ecco il link per "${c.title}":\n${c.url}\n\nSe ti torna utile dimmi com'è andata, leggo le risposte.`;

export const stopped = () => 'Ok, non riceverai altri messaggi automatici.';
export const erased = () => 'Fatto. Ho cancellato i dati che questo servizio aveva su di te.';

// The public answers under the comment, in turn, so they aren't all identical.
const PUBLIC = [
  'Ti ho scritto in DM: rispondi SÌ e ti mando il link. Se non lo vedi, guarda nelle richieste di messaggi.',
  'Fatto, ti ho scritto in DM. Rispondi SÌ e ti arriva il link. Se non lo trovi, è nelle richieste di messaggi.',
  'Guarda i DM, anche nelle richieste di messaggi: rispondi SÌ e ti mando il link.',
];
const PUBLIC_DIRECT = [
  'Ti ho mandato il link in DM. Se non lo vedi, guarda nelle richieste di messaggi.',
  'Fatto, il link è nei tuoi DM. Se non lo trovi, è nelle richieste di messaggi.',
];
export const publicReply = (id, direct) => {
  const list = direct ? PUBLIC_DIRECT : PUBLIC;
  return list[[...id].reduce((n, ch) => n + ch.charCodeAt(0), 0) % list.length];
};

// The page at /privacy. A starting point: check that it is true for how you use it. It is not legal advice.
export const privacy = (me) => {
  const who = String(me).replace(/[^\w.]/g, '') || 'questo profilo';
  return `<!doctype html><html lang="it"><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>Privacy dei messaggi automatici</title>
<style>body{background:#fff;color:#111;font:17px/1.6 system-ui,sans-serif;max-width:640px;margin:0 auto;padding:48px 20px}h1{font-size:28px;line-height:1.2}h2{font-size:19px;margin-top:32px}</style>
<h1>Privacy dei messaggi automatici</h1>
<p>Quando commenti un post di ${who} con una parola chiave, o la scrivi in DM o rispondendo a una storia, un servizio automatico ti scrive su Instagram per mandarti la risorsa che hai chiesto.</p>
<h2>Quali dati usa</h2><p>Il tuo nome utente e identificativo Instagram, il testo del commento o del messaggio con cui chiedi la risorsa e, se il profilo lo richiede, se lo segui.</p>
<h2>A cosa servono</h2><p>Solo a mandarti la risorsa richiesta. I dati non vengono venduti. Sono conservati su Cloudflare. Per sapere se segui il profilo può essere usato il servizio Zernio. Commenti e messaggi vengono cancellati dopo 30 giorni. Dei link che mandiamo contiamo quante volte vengono aperti, senza segnare chi li apre.</p>
<h2 id="cancella">Come cancellarli</h2><p>Scrivi CANCELLA nella conversazione Instagram: i tuoi dati vengono eliminati subito. Scrivi STOP per non ricevere altri messaggi. Per qualsiasi domanda, scrivi un messaggio al profilo.</p></html>`;
};
