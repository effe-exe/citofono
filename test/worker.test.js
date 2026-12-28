import { test, beforeEach, after } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { createHmac } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { Miniflare, convertV4MiniflareOptions } from 'miniflare';

// ---- a fake Instagram that enforces the documented rules ----
let ig;
const reset = () => { ig = { sent: [], replies: [], follows: {}, consent: new Set(), media: [], comments: {}, conversations: [], replied: new Set(), fail: [], subscribed: [], accounts: [{ id: '1', username: 'bottega' }] }; };
const user = (name) => `IG_${name}`;
const server = http.createServer(async (req, res) => {
  let raw = ''; for await (const c of req) raw += c;
  const body = raw ? JSON.parse(raw) : {};
  const u = new URL(req.url, 'http://x'); const p = u.pathname;
  const out = (o, s = 200) => { res.writeHead(s, { 'content-type': 'application/json' }); res.end(JSON.stringify(o)); };
  const err = (s, code, message) => out({ error: { code, message } }, s);
  if (p === '/debug_token' && !ig.scopes && req.headers.authorization === 'Bearer 4242|s3cret') return out({ data: { type: 'USER', is_valid: true, expires_at: 123, scopes: ['a'] } });
  if (p.startsWith('/z/')) {
    if (req.headers.authorization !== 'Bearer zk') return err(401, 'invalid_credentials', 'bad key');
    if (p === '/z/accounts') return out({ data: ig.zernio ? [{ id: 'A1', platform: 'instagram', username: 'bottega' }] : [] });
    if (p === '/z/profiles') return out({ data: [{ id: 'P1' }] });
    if (p === '/z/connections') return out({ id: 'C1', authUrl: 'https://login', status: 'awaiting_authorization' }, 201);
    if (p === '/z/connections/C1') return out({ id: 'C1', status: 'awaiting_authorization' });
    const who = p.match(/^\/z\/accounts\/A1\/relationships\/(IG_\w+)$/);
    if (who) return ig.down ? err(503, 'temporarily_unavailable', 'down') : out(who[1] in ig.follows ? { isFollower: ig.follows[who[1]] } : { isFollower: null, unavailableReason: 'consent_required' });
  }
  if (p === '/debug_token') { const t = u.searchParams.get('input_token'); return out({ data: { is_valid: !(t === 'first' && ig.dead), scopes: t === 'second' ? ig.scopes : ['a'] } }); }
  if (req.headers.authorization === 'Bearer second') ig.second = (ig.second ?? 0) + 1;
  else if (req.headers.authorization !== 'Bearer first' || ig.dead) return err(401, 190, 'bad token');
  if (p.endsWith('/insights')) return ig.noInsights ? err(400, 10, 'no permission') : out({ data: [] });
  if (p === '/me/assigned_instagram_accounts') return out({ data: ig.accounts });
  if (p === '/1/subscribed_apps') { ig.subscribed.push(body.subscribed_fields); return out({ success: true }); }
  if (p === '/1') return ig.noStats ? err(400, 100, 'refused') : out({ followers_count: 7, media_count: 2 });
  if (p === '/1/media') { ig.looks = (ig.looks ?? 0) + 1; if (ig.usage) res.setHeader('x-business-use-case-usage', JSON.stringify({ 1: [ig.usage] })); return ig.limited ? err(400, 80002, 'too many calls') : out({ data: ig.media }); }
  if (p === '/1/conversations' && ig.refused) return err(400, 10, 'App is missing the permission');
  if (p === '/1/conversations' && ig.noStory && u.searchParams.get('fields').includes('story')) return err(400, 100, 'Tried accessing nonexisting field (story)');
  if (p === '/1/conversations') return out({ data: ig.conversations });
  let m;
  if ((m = p.match(/^\/(\w+)\/comments$/))) return out({ data: ig.comments[m[1]] ?? [] });
  if ((m = p.match(/^\/(\w+)\/replies$/))) { ig.replies.push(m[1]); return out({ id: 'r' }); }
  if (p === '/1/messages') {
    const f = ig.fail.shift(); if (f) return err(f.status, f.code, 'forced');
    if (Buffer.byteLength(body.message.text) > 1000) return err(400, 100, 'too long');
    const { comment_id, id } = body.recipient;
    if (comment_id) {
      if (ig.replied.has(comment_id)) return err(400, 10900, 'already replied');
      ig.replied.add(comment_id);
      const to = user(comment_id.split('_')[0]); ig.sent.push({ to, text: body.message.text, private: true });
      return out({ recipient_id: to, message_id: 'x' });
    }
    if (!ig.consent.has(id)) return err(400, 10, 'outside window');
    ig.sent.push({ to: id, text: body.message.text, quick: body.message.quick_replies });
    return out({ recipient_id: id, message_id: 'x' });
  }
  if ((m = p.match(/^\/(IG_\w+)$/))) {
    if (!ig.consent.has(m[1])) return err(400, 230, 'User consent is required to access user profile');
    if (ig.mute) return err(403, 230, 'User consent is required to access user profile');
    return out({ username: m[1].slice(3), is_user_follow_business: !!ig.follows[m[1]] });
  }
  err(404, 100, `no route ${p}`);
});
await new Promise((r) => server.listen(0, '127.0.0.1', r));
const GRAPH = `http://127.0.0.1:${server.address().port}`;

let mf, db;
async function start(vars = {}) {
  await mf?.dispose(); reset();
  mf = new Miniflare(convertV4MiniflareOptions({
    modules: ['worker', 'match', 'messages'].map((n) => ({ type: 'ESModule', path: `src/${n}.js` })),
    compatibilityDate: '2026-09-01', d1Databases: ['DB'],
    bindings: { MODE: 'live', TEST_USERS: '', GRAPH, LINKS: 'https://dm.test', IG_TOKEN: 'first', IG_APP_SECRET: 's3cret', VERIFY_TOKEN: 'vt', APP_ID: '4242', LOOP_SECONDS: 0, ...vars },
  }));
  db = await mf.getD1Database('DB');
  for (const q of readFileSync('schema.sql', 'utf8').replace(/--.*$/gm, '').split(';').map((s) => s.trim().replace(/\s+/g, ' ')).filter(Boolean)) await db.exec(q);
  await db.exec(`INSERT INTO campaigns VALUES (1,'GHOST',NULL,'Ghost Studio','https://example.com/ghost',1,0)`);
}
const T = () => Math.floor(Date.now() / 1000);
const post = async (body, secret = 's3cret') => {
  const raw = JSON.stringify(body);
  return (await mf.dispatchFetch('http://x/webhook', { method: 'POST', body: raw, headers: { 'x-hub-signature-256': 'sha256=' + createHmac('sha256', secret).update(raw).digest('hex') } })).status;
};
const cron = async () => (await mf.getWorker()).scheduled({ cron: '* * * * *' });
const settle = async () => { for (let i = 0; i < 50; i++) { await new Promise((r) => setTimeout(r, 40)); if (!(await db.prepare('SELECT 1 FROM inbox WHERE done=0 AND next_at<=?').bind(T() + 121).first())) return; } };
const say = async (name, text, id = `${name}_${Math.random().toString(36).slice(2)}`) => {
  await post({ object: 'instagram', entry: [{ id: '1', time: T(), changes: [{ field: 'comments', value: { id, text, from: { id: 'z', username: name }, media: { id: 'M1' } } }] }] });
  await settle(); return id;
};
let clock = 0;
const dm = async (name, text) => {
  ig.consent.add(user(name));
  await post({ object: 'instagram', entry: [{ id: '1', time: T(), messaging: [{ sender: { id: user(name) }, recipient: { id: '1' }, timestamp: (T() - 3000 + ++clock) * 1000, message: { mid: 'm' + clock, text } }] }] });
  await settle();
};
const texts = (name) => ig.sent.filter((s) => s.to === user(name)).map((s) => s.text);

beforeEach(() => start());
after(async () => { await mf.dispose(); server.close(); });

test('webhook check and signatures', async () => {
  const get = (t) => mf.dispatchFetch(`http://x/webhook?hub.mode=subscribe&hub.verify_token=${t}&hub.challenge=42`);
  assert.equal(await (await get('vt')).text(), '42');
  assert.equal((await get('no')).status, 403);
  assert.equal(await post({ object: 'instagram' }, 'wrong'), 403);
  assert.equal(await post({ object: 'instagram' }), 200);
});

test('follower: comment, reply, gets the link', async () => {
  ig.follows[user('anna')] = true;
  await say('anna', 'ghost! 🔥');
  assert.equal(ig.sent.length, 1); assert.ok(ig.sent[0].private); assert.equal(ig.replies.length, 1);
  await dm('anna', 'sì');
  assert.match(texts('anna')[1], /dm\.test\/ghost\//);
  await dm('anna', 'grazie mille!');
  assert.equal(texts('anna').length, 2, 'normal chat is left alone');
});

test('non-follower: asked to follow, then delivered', async () => {
  await say('bruno', 'GHOST'); await dm('bruno', 'ok');
  assert.match(texts('bruno')[1], /segue @bottega/); assert.equal(ig.sent[1].quick[0].title, 'Ti seguo');
  await dm('bruno', 'Ti seguo'); assert.match(texts('bruno')[2], /Non vedo ancora/);
  ig.follows[user('bruno')] = true;
  await dm('bruno', 'Ti seguo'); assert.match(texts('bruno')[3], /dm\.test/);
});

test('follow noticed later without another message', async () => {
  await say('carla', 'ghost'); await dm('carla', 'si');
  ig.follows[user('carla')] = true;
  await db.exec('UPDATE contacts SET recheck_at=1'); await cron();
  assert.match(texts('carla')[2], /dm\.test/);
  await cron(); assert.equal(texts('carla').length, 3);
});

test('ignores other comments, duplicates and own comments', async () => {
  await say('dino', 'bellissimo'); await say('dino', 'ghostwriter'); await say('bottega', 'scrivi GHOST');
  assert.equal(ig.sent.length, 0);
  const id = await say('dino', 'ghost'); await say('dino', 'ghost', id); await say('dino', 'ghost ghost');
  assert.equal(ig.sent.length, 1);
});

test('keyword and replies are forgiving', async () => {
  const yes = ['Ghost', '#GHOST', 'ghòst', 'ghosttt!!', 'gost', 'ghots', 'ghoststudio', 'voglio la skill Ghost Studio grazie', '𝗚𝗛𝗢𝗦𝗧'];
  for (const [i, t] of yes.entries()) await say(`si${i}`, t);
  assert.equal(ig.sent.length, yes.length);
  for (const [i, t] of ['host', 'gesto', 'questo è giusto', 'most', 'costo'].entries()) await say(`no${i}`, t);
  assert.equal(ig.sent.length, yes.length);
  ig.follows[user('si0')] = true;
  await dm('si0', 'Siii dai 🙏'); assert.match(texts('si0')[1], /dm\.test/);
  await dm('si0', 'bello ghost davvero'); assert.equal(texts('si0').length, 2);
  await dm('si1', 'Cancella grazie'); assert.match(texts('si1')[1], /cancellato/);
  await dm('si2', 'stop!!'); assert.match(texts('si2')[1], /non riceverai/);
});

test('no link while Instagram will not say who follows', async () => {
  ig.mute = true; ig.follows[user('lia')] = true;
  await say('lia', 'ghost'); await dm('lia', 'si');
  assert.match(texts('lia')[1], /segue @bottega/); assert.ok(!texts('lia').some((t) => /dm\.test/.test(t)));
  ig.mute = false; await dm('lia', 'Ti seguo');
  assert.match(texts('lia')[2], /dm\.test/);
});

test('a keyword that is an everyday word: only a request counts, not a sentence', async () => {
  const all = { ANIMAZIONE: '5 stili di animazione', VINO: 'La carta dei vini', REGALO: 'Il metodo', MATERIA: 'Sei materiali', CHECKLIST: 'Checklist per la tua app' };
  let id = 10;
  for (const [k, t] of Object.entries(all)) await db.prepare('INSERT INTO campaigns VALUES (?,?,NULL,?,?,1,0)').bind(id++, k, t, 'https://example.com/x').run();
  const no = ["L'animazione è pazzesca, spero che non sia ia", 'Bella animazione', 'che ANIMAZIONE!', 'vorrei saper fare questa animazione', 'buono il vino', 'grazie per il regalo', 'materia grigia', 'manca una checklist', '@amico guarda che animazione'];
  for (const [i, t] of no.entries()) await say(`no${i}`, t);
  assert.deepEqual(ig.sent.map((x) => x.text), []); assert.equal(ig.replies.length, 0);
  const yes = ['Animazione', '#animazione 🔥', 'animazzione', 'Animazione grazie', '@bottega animazione', 'Vino', 'regalo per favore', 'Ciao, mi mandi MATERIA?', 'checklist'];
  for (const [i, t] of yes.entries()) await say(`si${i}`, t);
  assert.equal(ig.sent.length, yes.length);
  ig.consent.add(user('nn')); await dm('nn', 'bella animazione'); assert.equal(texts('nn').length, 0);
});

test('several keywords: each gets its own link, exact beats typo', async () => {
  await db.exec("INSERT INTO campaigns VALUES (2,'GHOSTY',NULL,'Design','https://example.com/two',1,0)");
  for (const n of ['uno', 'due', 'tre']) ig.follows[user(n)] = true;
  await say('uno', 'ghost'); await dm('uno', 'si'); assert.match(texts('uno')[1], /test\/ghost\//);
  await say('due', 'ghosty'); await dm('due', 'si'); assert.match(texts('due')[1], /test\/ghosty\//);
  await say('tre', 'bel design'); assert.equal(texts('tre').length, 0);
});

test('token expiry is recorded', async () => {
  await cron();
  assert.equal(JSON.parse((await db.prepare("SELECT v FROM kv WHERE k='token_info'").first()).v).expires_at, 123);
});

test('polling finds comments and replies the webhooks missed, once', async () => {
  ig.follows[user('elio')] = true;
  ig.media = [{ id: 'M1', comments_count: 1 }];
  ig.comments.M1 = [{ id: 'elio_1', text: 'Ghost', username: 'elio', timestamp: new Date().toISOString() }];
  await cron(); await cron(); assert.equal(ig.sent.length, 1);
  ig.consent.add(user('elio'));
  const at = T();
  ig.conversations = [{ messages: { data: [{ id: 'q', from: { id: user('elio'), username: 'elio' }, message: 'sì', created_time: new Date(at * 1000).toISOString() }] } }];
  await cron(); await cron();
  await post({ object: 'instagram', entry: [{ messaging: [{ sender: { id: user('elio') }, timestamp: at * 1000 + 300, message: { mid: 'other', text: 'sì' } }] }] }); await settle();
  assert.equal(texts('elio').length, 2);
});

test('one run keeps looking, so answers take seconds', async () => {
  await start({ LOOP_SECONDS: 45 }); ig.follows[user('eva')] = true;
  ig.media = [{ id: 'M1', comments_count: 0, timestamp: new Date().toISOString() }];
  const done = cron();
  await new Promise((r) => setTimeout(r, 1500));
  ig.media = [{ ...ig.media[0], comments_count: 1 }];
  ig.comments.M1 = [{ id: 'eva_1', text: 'ghost', username: 'eva', timestamp: new Date().toISOString() }];
  while (!ig.sent.length) await new Promise((r) => setTimeout(r, 100));
  ig.consent.add(user('eva'));
  const asked = Date.now();
  ig.conversations = [{ messages: { data: [{ from: { id: user('eva'), username: 'eva' }, message: 'si', created_time: new Date().toISOString() }] } }];
  while (ig.sent.length < 2) await new Promise((r) => setTimeout(r, 100));
  assert.ok(Date.now() - asked < 8000, `${Date.now() - asked} ms`);
  assert.match(texts('eva')[1], /dm\.test\/ghost\//);
  await done; assert.equal(ig.sent.length, 2);
});

test('follow check off: link in the first message, for everyone', async () => {
  await start({ FOLLOW_CHECK: 'off' }); ig.mute = true;
  await say('zoe', 'Ghost!'); assert.equal(texts('zoe').length, 1); assert.match(texts('zoe')[0], /dm\.test\/ghost\//);
  await dm('zoe', 'grazie'); assert.equal(texts('zoe').length, 1);
  await dm('ugo', 'ghost'); assert.match(texts('ugo')[0], /dm\.test\/ghost\//);
  await dm('zoe', 'stop'); assert.match(texts('zoe')[1], /non riceverai/);
});

test('off sends nothing, test reaches only test users', async () => {
  await start({ MODE: 'off' }); await say('fabio', 'ghost'); assert.equal(ig.sent.length, 0); assert.equal(ig.replies.length, 0);
  await start({ MODE: 'test', TEST_USERS: 'Gina' }); await say('fabio', 'ghost'); await say('gina', 'ghost');
  assert.deepEqual(ig.sent.map((s) => s.to), [user('gina')]);
});

test('STOP and CANCELLA', async () => {
  await say('hugo', 'ghost'); await dm('hugo', 'stop'); const n = ig.sent.length;
  await say('hugo', 'ghost'); await dm('hugo', 'sì'); assert.equal(ig.sent.length, n);
  const id = await say('ivo', 'ghost'); await dm('ivo', 'cancella');
  const dump = JSON.stringify([(await db.prepare('SELECT * FROM contacts').all()).results, (await db.prepare('SELECT payload FROM inbox').all()).results, (await db.prepare('SELECT * FROM sends').all()).results]);
  assert.ok(!/ivo_|IG_ivo|"ivo|:ivo/.test(dump), dump);
  const before = ig.sent.length; await say('ivo', 'ghost', id); assert.equal(ig.sent.length, before);
});

test('rate limit is retried, an uncertain send is not', async () => {
  ig.fail = [{ status: 400, code: 613 }]; await say('lia', 'ghost'); assert.equal(ig.sent.length, 0);
  await db.exec('UPDATE inbox SET next_at=0'); await cron(); assert.equal(ig.sent.length, 1);
  ig.fail = [{ status: 500, code: 2 }]; await say('mara', 'ghost');
  await db.exec('UPDATE inbox SET next_at=0'); await cron(); assert.equal(texts('mara').length, 0);
});

test('subscribes the account once', async () => {
  await cron(); await cron();
  assert.deepEqual(ig.subscribed, ['comments,messages,messaging_postbacks']);
});

test('uses only the named account when the token reaches several', async () => {
  ig.accounts = [{ id: '9', username: 'other' }, { id: '1', username: 'Bottega' }];
  await say('nico', 'ghost'); assert.equal(ig.sent.length, 0);
  await start({ IG_USERNAME: '@bottega' }); ig.accounts = [{ id: '9', username: 'other' }, { id: '1', username: 'Bottega' }];
  await say('olga', 'ghost'); assert.deepEqual(ig.sent.map((s) => s.to), [user('olga')]);
});

test('Zernio: login link, then the follow check, only for the listed keyword', async () => {
  await start({ FOLLOW_CHECK: 'off', CHECKED_KEYWORDS: 'prova', ZERNIO_KEY: 'zk', ZERNIO: `${GRAPH}/z` }); ig.mute = true;
  await db.exec(`INSERT INTO campaigns VALUES (2,'PROVA',NULL,'Prova','https://example.com/prova',1,0)`);
  const state = async () => JSON.parse((await db.prepare("SELECT v FROM kv WHERE k='zernio'").first()).v);
  await db.exec(`INSERT INTO kv (k,v) VALUES ('zernio','{"status":"start"}')`);
  await cron(); assert.equal((await state()).authUrl, 'https://login');
  await cron(); assert.equal((await state()).status, 'waiting');
  ig.zernio = true; await cron(); assert.deepEqual(await state(), { status: 'connected', accountId: 'A1' });

  const got = (n) => texts(n).some((t) => /dm.test\/prova\/\w{8}\n/.test(t));
  ig.follows = { IG_ada: true, IG_bob: false };
  await dm('ada', 'prova'); assert.ok(got('ada'));
  await dm('bob', 'prova'); assert.ok(!got('bob')); assert.match(texts('bob')[0], /Segui il profilo/);
  ig.follows.IG_bob = true; await dm('bob', 'Ti seguo'); assert.ok(got('bob'));
  await dm('cat', 'prova'); assert.ok(!got('cat')); // unknown is not a yes
  ig.follows.IG_dan = true; ig.down = true; await dm('dan', 'prova'); assert.ok(!got('dan')); // nor is an outage
  await say('eve', 'ghost'); assert.match(texts('eve')[0], /dm.test\/ghost\//); // other keywords stay open
});

test('quiet: one look a minute; near the limit too, even with a new post', async () => {
  await start({ LOOP_SECONDS: 45 });
  let t = Date.now(); await cron(); assert.ok(Date.now() - t < 4000); assert.equal(ig.looks, 1);
  ig.media = [{ id: 'M1', comments_count: 0, timestamp: new Date().toISOString() }]; ig.usage = { call_count: 80, total_time: 3 };
  t = Date.now(); await cron(); assert.ok(Date.now() - t < 4000); assert.equal(ig.looks, 2);
  assert.equal(JSON.parse((await db.prepare("SELECT v FROM kv WHERE k='usage'").first()).v).load, 80);
});

test('at the limit: stops calling, keeps waiting items, then goes on', async () => {
  const kv = async (k) => JSON.parse((await db.prepare('SELECT v FROM kv WHERE k=?').bind(k).first()).v);
  await db.exec(`INSERT INTO inbox (id,kind,payload,at) VALUES ('c:lea_1','comment','{"id":"lea_1","text":"ghost","username":"lea","mediaId":"M1"}',${T()})`);
  ig.limited = true; ig.usage = { call_count: 100, estimated_time_to_regain_access: 40 };
  await cron(); await cron(); assert.equal(ig.looks, 1); assert.equal(ig.sent.length, 0);
  assert.equal((await kv('alive')).ok, false); const w = (await kv('usage')).wait_until - T(); assert.ok(w > 500 && w <= 600);
  assert.equal((await db.prepare('SELECT attempts FROM inbox').first()).attempts, 0);
  ig.limited = false; await db.exec("DELETE FROM kv WHERE k='usage'"); await cron(); assert.equal(ig.sent.length, 1);
});

test('Meta refuses messages: comments and follow checks wait, nothing is given up', async () => {
  await db.exec(`INSERT INTO inbox (id,kind,payload,at) VALUES ('c:lea_1','comment','{"id":"lea_1","text":"ghost","username":"lea","mediaId":"M1"}',${T()})`);
  await db.exec(`INSERT INTO contacts (igsid,username,campaign_id,state,created_at) VALUES ('IG_x','x',1,'done',${T()})`);
  ig.refused = true; await cron(); await cron(); assert.equal(ig.sent.length, 0);
  const row = await db.prepare('SELECT done, attempts FROM inbox').first(); assert.deepEqual([row.done, row.attempts], [0, 0]);
  ig.refused = false; await cron(); assert.equal(ig.sent.length, 1);
});

test('story replies: keyword anywhere gets the link, other answers stay with you', async () => {
  const at = (s) => new Date((T() - s) * 1000).toISOString();
  const say = (who, message, s, story = [{ link: 'https://cdn', id: 'S1' }]) => ig.conversations.push({ messages: { data: [{ from: { id: user(who), username: who }, message, created_time: at(s), ...(story && { story }) }] } });
  const result = async (who) => (await db.prepare("SELECT result FROM inbox WHERE json_extract(payload,'$.from')=? ORDER BY at DESC").bind(user(who)).first()).result;
  await db.exec(`INSERT INTO contacts (igsid,username,campaign_id,state,created_at) VALUES ('IG_ugo','ugo',1,'await_reply',${T()})`);
  await db.exec(`INSERT INTO campaigns VALUES (2,'TEATRO','S1','Teatro','https://example.com/teatro',1,0)`);
  for (const w of ['ada', 'bea', 'ugo', 'ivo', 'leo']) ig.consent.add(user(w));
  ig.follows[user('ada')] = true; ig.follows[user('leo')] = true; ig.follows[user('ugo')] = true;
  say('ada', 'ciao mi mandi per favore il link di ghost?', 9); say('bea', 'Ghost!', 8); say('ugo', 'che bello 🔥', 7);
  say('ivo', 'ciao mi mandi per favore il link di ghost?', 6, null); say('leo', 'teatro', 5);
  await cron();
  assert.equal(await result('ada'), 'delivered'); assert.match(ig.sent.find((x) => x.to === user('ada')).text, /dm.test\/ghost\/\w{8}\n/);
  assert.equal(await result('bea'), 'asked to follow'); assert.equal(await result('ugo'), 'left to you');
  assert.equal(await result('ivo'), 'not ours'); assert.match(ig.sent.find((x) => x.to === user('leo')).text, /teatro/);
  assert.equal(ig.sent.length, 3); await cron(); assert.equal(ig.sent.length, 3);
  // Meta refusing the story field must not stop normal messages
  ig.noStory = true; ig.conversations = []; say('ivo', 'ghost', 1, null); await cron(); assert.equal(await result('ivo'), 'asked to follow');
});

test('link opens are counted without knowing who, robots and unknown codes still land', async () => {
  const visit = (path, ua = 'Mozilla/5.0 (iPhone) Instagram 400', method = 'GET') => mf.dispatchFetch(`http://x${path}`, { method, redirect: 'manual', headers: { 'user-agent': ua } });
  await start({ TEST_USERS: 'Prova_mia', IG_USERNAME: 'bottega' });
  const links = async () => (await db.prepare('SELECT * FROM links ORDER BY rowid').all()).results;
  for (const w of ['ada', 'prova_mia']) { ig.consent.add(user(w)); ig.follows[user(w)] = true; }
  await dm('ada', 'ghost'); await dm('prova_mia', 'ghost'); await cron();
  const [a, b] = await links(); assert.deepEqual([a.campaign_id, a.opens, a.test, b.test], [1, 0, 0, 1]);
  assert.equal(a.day % 86400, 0); assert.ok(!JSON.stringify(a).includes('ada'));
  assert.ok(ig.sent[0].text.includes(`https://dm.test/ghost/${a.code}\n`));
  const noted = (await db.prepare("SELECT text FROM sends WHERE username='ada'").first()).text; assert.ok(noted.includes('https://example.com/ghost') && !noted.includes(a.code));
  for (const [ua, method] of [['facebookexternalhit/1.1'], ['Mozilla/5.0', 'HEAD'], ['Mozilla/5.0'], ['Mozilla/5.0']]) {
    const x = await visit(`/ghost/${a.code}`, ua, method); assert.equal(x.status, 302); assert.equal(x.headers.get('location'), 'https://example.com/ghost');
  }
  assert.equal((await links())[0].opens, 2); assert.ok((await links())[0].opened_at);
  await db.exec("UPDATE campaigns SET active=0"); assert.equal((await visit(`/ghost/${a.code}`)).headers.get('location'), 'https://example.com/ghost');
  assert.equal((await visit('/ghost/aaaaaaaa')).headers.get('location'), 'https://example.com/ghost');
  assert.equal((await visit('/nulla/aaaaaaaa')).headers.get('location'), 'https://www.instagram.com/bottega');
  await db.exec('DROP TABLE links'); assert.equal((await visit(`/ghost/${a.code}`)).status, 302);
  ig.consent.add(user('zoe')); ig.follows[user('zoe')] = true; await db.exec("UPDATE campaigns SET active=1"); await dm('zoe', 'ghost'); await cron();
  assert.equal(ig.sent.at(-1).to, user('zoe')); // a broken counter never stops a link
});

test('without a webhook: the first keyword ever can arrive as a DM, and private chats are not kept', async () => {
  await start({ IG_APP_SECRET: '', VERIFY_TOKEN: '', APP_ID: '' });
  const say = (who, message) => { ig.consent.add(user(who)); ig.conversations.push({ messages: { data: [{ from: { id: user(who), username: who }, message, created_time: new Date().toISOString() }] } }); };
  ig.follows[user('ada')] = true; say('ada', 'Ghost'); say('zio', 'ci vediamo a cena alle otto?');
  await cron();
  assert.match(texts('ada')[0], /dm\.test\/ghost/); assert.equal(texts('zio').length, 0); assert.deepEqual(ig.subscribed, []);
  assert.ok(!JSON.stringify((await db.prepare('SELECT * FROM inbox').all()).results).includes('cena'));
  await cron(); assert.equal(ig.sent.length, 1);
  await start({ LINKS: '' }); ig.follows[user('ada')] = true; await dm('ada', 'ghost'); assert.match(texts('ada')[0], /example\.com\/ghost\n/); // no address, no counting
  await start({ IG_APP_SECRET: '' });
  assert.equal(await post({ object: 'instagram' }, 'x'), 403); // no secret, no way in
});
