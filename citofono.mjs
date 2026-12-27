#!/usr/bin/env node
// Little commands for your keywords. They talk to your database through wrangler, signed in as you.
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { near, words } from './src/match.js';

const [cmd = 'aiuto', ...args] = process.argv.slice(2);
const local = args.includes('--local');
const rest = args.filter((a) => a !== '--local');
const q = (v) => `'${String(v).replace(/'/g, "''")}'`;
const die = (t) => { console.error(t); process.exit(1); };
function sql(command) {
  const out = execFileSync(process.execPath, [fileURLToPath(new URL('node_modules/wrangler/bin/wrangler.js', import.meta.url)), 'd1', 'execute', 'citofono', local ? '--local' : '--remote', '--json', `--command=${command}`], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'inherit'] });
  return JSON.parse(out.slice(out.indexOf('[')))[0].results;
}
const kv = (k) => { const v = sql(`SELECT v FROM kv WHERE k=${q(k)}`)[0]?.v; return v && JSON.parse(v); };
const active = () => sql('SELECT id, keyword, title, url FROM campaigns WHERE active=1 ORDER BY id');
const RESERVED = ['stop', 'cancella', 'si', 'ok', 'grazie', 'seguo', 'ti'];

const commands = {
  parola() {
    const [keyword, title, url] = rest;
    if (!keyword || !title || !url) die('Uso: npm run citofono parola GUIDA "La mia guida" https://...');
    if (!/^[A-Za-z]{4,15}$/.test(keyword)) die('La parola deve avere da 4 a 15 lettere, senza spazi, numeri o accenti.');
    const [w] = words(keyword);
    if (RESERVED.includes(w)) die('Questa parola serve già per rispondere ai messaggi. Scegline un’altra.');
    if (!/^https:\/\/\S+$/.test(url) || !URL.canParse(url)) die('Il link deve iniziare con https:// e non avere spazi.');
    if (title.length > 60) die('Titolo troppo lungo: massimo 60 caratteri.');
    const clash = active().find((c) => { const [o] = words(c.keyword); return near(w, o) || near(o, w); });
    if (clash) die(`Troppo simile a ${clash.keyword}, che è attiva: le persone fanno errori di battitura.`);
    sql(`INSERT INTO campaigns (keyword,title,url,active,starts_at) VALUES (${q(keyword.toUpperCase())},${q(title)},${q(url)},1,unixepoch())`);
    console.log(`Fatto. Da adesso ${keyword.toUpperCase()} manda ${url}`);
  },
  lista() { console.table(active()); },
  togli() {
    if (!rest[0]) die('Uso: npm run citofono togli GUIDA');
    const n = sql(`UPDATE campaigns SET active=0 WHERE active=1 AND upper(keyword)=upper(${q(rest[0])}) RETURNING id`).length;
    console.log(n ? 'Spenta.' : 'Non c’è nessuna parola attiva con questo nome.');
  },
  zernio() {
    const z = kv('zernio');
    if (z?.status === 'connected') return console.log('Zernio è collegato: il controllo del follow funziona.');
    if (z?.authUrl && !(Date.parse(z.expiresAt) < Date.now()) && z.status === 'waiting') return console.log(`Apri questo link e accedi con il tuo profilo Instagram:\n${z.authUrl}\nPoi rilancia questo comando.`);
    sql(`INSERT INTO kv (k,v) VALUES ('zernio','{"status":"start"}') ON CONFLICT(k) DO UPDATE SET v=excluded.v`);
    console.log('Richiesta partita. Rilancia questo comando tra un minuto: troverai il link per accedere. Se non arriva, manca il segreto ZERNIO_KEY.');
  },
  stato() {
    const a = kv('alive');
    if (!a) return console.log('Non è ancora mai partito. Controlla di aver salvato il segreto IG_TOKEN e aspetta un minuto.');
    const min = Math.round((Date.now() / 1000 - a.at) / 60);
    console.log(`Ultimo giro: ${min < 1 ? 'meno di un minuto fa' : `${min} min fa`}, ${a.ok ? 'tutto bene' : 'con un problema'}.`);
    const errors = sql("SELECT k, v FROM kv WHERE k LIKE 'error:%'").filter((e) => Date.parse(e.v.split(' ')[0]) > Date.now() - 3600e3);
    for (const e of errors) console.log(`Errore nell’ultima ora, ${e.k.slice(6)}: ${e.v}`);
    console.table(sql(`SELECT c.keyword AS parola, count(DISTINCT s.username) AS persone, count(DISTINCT CASE WHEN s.key LIKE 'deliver:%' OR instr(s.text, c.url) > 0 THEN s.username END) AS link_mandati,
      (SELECT coalesce(sum(l.opens>0),0) FROM links l WHERE l.campaign_id=c.id AND l.test=0) AS link_aperti
      FROM campaigns c LEFT JOIN sends s ON s.campaign_id=c.id AND s.status='sent' WHERE c.active=1 GROUP BY c.id`));
  },
  aiuto() {
    console.log(`npm run citofono parola GUIDA "La mia guida" https://...   accende una parola
npm run citofono lista                                     le parole attive
npm run citofono togli GUIDA                               spegne una parola
npm run citofono stato                                     funziona? quante persone, quanti link aperti?
npm run citofono zernio                                    collega il controllo del follow`);
  },
};
(commands[cmd] ?? commands.aiuto)();
