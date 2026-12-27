import * as M from './messages.js';
import { SHORT, words, says, match } from './match.js';

const now = () => Math.floor(Date.now() / 1000);
const DAY = 86400;
const RECHECKS = [600, 3600, 6 * 3600]; // after asking for a follow, look again at these delays
const MAX_NAGS = 3;
const BATCH = 12;
const CALLS = 45; // one run may make 50 outgoing requests on Cloudflare's free plan

export default {
  async fetch(req, env, ctx) {
    const url = new URL(req.url);
    if (url.pathname === '/privacy') {
      return new Response(M.privacy(env.IG_USERNAME ?? ''), { headers: { 'content-type': 'text/html; charset=utf-8' } });
    }
    const link = url.pathname.match(/^\/([a-z0-9]{2,30})\/([a-z0-9]{8})$/);
    if (link && (req.method === 'GET' || req.method === 'HEAD')) return openLink(env, req, link[1], link[2]);
    if (url.pathname !== '/webhook') return new Response('Not found', { status: 404 });

    if (req.method === 'GET') {
      const q = url.searchParams;
      const ok = env.VERIFY_TOKEN && q.get('hub.mode') === 'subscribe' && q.get('hub.verify_token') === env.VERIFY_TOKEN;
      return ok ? new Response(q.get('hub.challenge') ?? '') : new Response('Forbidden', { status: 403 });
    }
    if (req.method !== 'POST') return new Response('Method not allowed', { status: 405 });

    const body = await req.arrayBuffer();
    if (!(await validSignature(env.IG_APP_SECRET, body, req.headers.get('x-hub-signature-256')))) {
      return new Response('Forbidden', { status: 403 });
    }
    let data;
    try { data = JSON.parse(new TextDecoder().decode(body)); } catch { return new Response('Bad request', { status: 400 }); }
    await store(env, await fromWebhook(data)); // saved before answering, so a crash loses nothing
    ctx.waitUntil(processInbox(env));
    return new Response('ok');
  },

  async scheduled(_event, secrets) {
    if (!secrets.IG_TOKEN) return;
    const saved = JSON.parse((await getKv(secrets, 'usage')) ?? '{}');
    const env = { ...secrets, used: { calls: 0, load: saved.load ?? 0 } };
    const until = Date.now() + Number(env.LOOP_SECONDS ?? 50) * 1000;
    // Calls made while Meta refuses them only make the refusal last longer, so leave Instagram alone until wait_until.
    const waiting = saved.wait_until > now();
    const ok = !waiting && await run(env, [subscribe, connectZernio, pollComments, pollMessages, processInbox, recheckFollows, cleanup, checkToken]);
    await setKv(env, 'alive', JSON.stringify({ at: now(), ok })); // shown by `citofono stato`
    if (waiting) return;
    await keepLooking(env, until);
    await saveUsage(env);
  },
};

// Each step stands alone: a failing poll must not stop deliveries. Only Meta's rate limit stops them all.
async function run(env, steps) {
  let ok = true;
  for (const step of steps) {
    if (env.used.limited) return false;
    try { await step(env); } catch (e) {
      ok = false;
      await setKv(env, `error:${step.name}`, `${new Date().toISOString()} ${String(e.message).slice(0, 300)}`);
    }
  }
  return ok;
}

// Cloudflare starts a run once a minute at most. When nothing happens one look a minute is enough, because Meta
// limits the calls of the last 24 hours. Someone writing now, or a new post, makes the run keep looking.
const PAUSE = 5000;
const MAX_LOAD = 75; // percent of Meta's limit: above it, only the look at the start of each minute
async function keepLooking(env, until) {
  let comments = Date.now() + 20000, messages = 0;
  while (Date.now() + PAUSE < until && env.used.calls < CALLS - 9 && !(env.used.load >= MAX_LOAD)) {
    const last = (await env.DB.prepare('SELECT max(at) AS at FROM inbox').first())?.at ?? 0;
    const quiet = now() - last;
    const newest = await getKv(env, 'newest_post');
    if (quiet > 900 && !(Date.parse(newest) > Date.now() - 3 * 3600 * 1000)) return;
    await new Promise((r) => setTimeout(r, PAUSE));
    const steps = [];
    if (Date.now() >= comments) { steps.push(pollComments); comments = Date.now() + 20000; }
    if (quiet <= 900 && Date.now() >= messages) { steps.push(pollMessages); messages = Date.now() + (quiet <= 180 ? 0 : 20000); }
    // After an error, wait for the next run instead of insisting.
    if (steps.length && !(await run(env, [...steps, processInbox]))) return;
  }
}

// How close we are to Meta's limit, from the header it sends with every answer: kv `usage`.
function readUsage(env, res) {
  if (!env.used) return;
  try {
    const all = Object.values(JSON.parse(res.headers.get('x-business-use-case-usage'))).flat();
    if (!all.length) return;
    env.used.usage = all;
    env.used.load = Math.max(...all.map((u) => Math.max(u.call_count ?? 0, u.total_cputime ?? 0, u.total_time ?? 0)));
  } catch { /* no header on this answer */ }
}
async function saveUsage(env) {
  const { calls, load, limited, usage } = env.used;
  const minutes = Math.max(0, ...(usage ?? []).map((u) => u.estimated_time_to_regain_access ?? 0));
  await setKv(env, 'usage', JSON.stringify({ at: now(), calls, load, usage,
    ...(limited && { wait_until: now() + Math.min(600, Math.max(240, minutes * 60)) }) })); // looks again after 10 minutes at most
}

// ---------- links ----------

// Every link we send is its own short address, /keyword/code, so we can count how many are opened. Table `links` holds
// the campaign and the day, never the person, and `sends` keeps the plain address: nobody can look up who opened what.
// Without LINKS (the address of this Worker) the plain link goes out and nothing is counted.
async function sendLink(env, key, to, camp, write, who) {
  if (!env.LINKS) return send(env, key, to, write(camp), who);
  const code = [...crypto.getRandomValues(new Uint8Array(8))].map((n) => 'abcdefghijkmnpqrstuvwxyz23456789'[n % 32]).join('');
  const url = `${env.LINKS.replace(/\/+$/, '')}/${camp.keyword.toLowerCase()}/${code}`;
  const res = await send(env, key, to, write({ ...camp, url }), who, undefined, write(camp));
  if (res) await env.DB.prepare('INSERT INTO links (code, campaign_id, day, test) VALUES (?,?,?,?)')
    .bind(code, camp.id, Math.floor(now() / DAY) * DAY, allowed({ ...env, MODE: 'test' }, who.username) ? 1 : 0).run().catch(() => {});
  return res;
}
// Whatever goes wrong here, the person must still land on the page they were promised.
async function openLink(env, req, word, code) {
  let url;
  try {
    const row = await env.DB.prepare('SELECT c.url FROM links l JOIN campaigns c ON c.id=l.campaign_id WHERE l.code=?').bind(code).first();
    url = row?.url;
    // Instagram and others open a link by themselves to draw its preview: that is nobody reading it.
    const robot = req.method === 'HEAD' || /bot|crawl|spider|preview|externalhit|meta-external|whatsapp|curl|python/i.test(req.headers.get('user-agent') ?? 'bot')
      || /prefetch|preview/i.test(req.headers.get('sec-purpose') ?? '');
    if (row && !robot) await env.DB.prepare('UPDATE links SET opens=opens+1, opened_at=coalesce(opened_at,?) WHERE code=?').bind(now(), code).run();
    if (!url) url = (await env.DB.prepare('SELECT keyword, url FROM campaigns ORDER BY active DESC, id DESC').all()).results.find((c) => c.keyword.toLowerCase() === word)?.url;
  } catch { /* the redirect matters more than the count */ }
  return new Response(null, { status: 302, headers: { location: url ?? `https://www.instagram.com/${(env.IG_USERNAME ?? '').replace('@', '')}`, 'cache-control': 'no-store', 'x-robots-tag': 'noindex' } });
}

// ---------- incoming ----------

async function validSignature(secret, body, header) {
  if (!secret || !/^sha256=[0-9a-f]{64}$/.test(header ?? '')) return false;
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['verify']);
  const sig = Uint8Array.from(header.slice(7).match(/../g), (h) => parseInt(h, 16));
  return crypto.subtle.verify('HMAC', key, sig, body);
}

async function fromWebhook(data) {
  const items = [];
  if (data?.object !== 'instagram') return items;
  for (const entry of data.entry ?? []) {
    for (const ch of entry.changes ?? (entry.field ? [entry] : [])) {
      const v = ch.value;
      if (ch.field === 'comments' && v?.id) {
        items.push(comment(v.id, v.text, v.from?.username, v.media?.id, seconds(entry.time) || now()));
      }
    }
    for (const m of entry.messaging ?? []) {
      if (!m.message || m.message.is_echo || m.message.is_self || m.message.is_deleted || !m.sender?.id) continue;
      items.push(await message(m.sender.id, m.message.text, seconds(m.timestamp) || now(), m.message.reply_to?.story?.id));
    }
  }
  return items;
}

const seconds = (t) => { const n = Number(t); return n > 1e11 ? Math.floor(n / 1000) : n || 0; };
const comment = (id, text, username, mediaId, at) =>
  ({ id: `c:${id}`, kind: 'comment', at, payload: { id, text: text ?? '', username: username ?? '', mediaId: mediaId ?? '' } });
// The webhook and the poll can give one message different ids, so sender + second identifies it.
// Hashed, so the id says nothing about the person once their data is erased.
// `story` is set when the message answers one of your stories (or mentions you in theirs).
const message = async (from, text, at, story) => ({ id: `m:${await fingerprint(`${from}:${at}`)}`, kind: 'message', at, payload: { from, text: text ?? '', ...(story && { story: String(story) }) } });
// Meta calls `story` an array of { link, id }; accept a single object too.
const storyId = (s) => { const x = [s?.data ?? s].flat()[0]; return x && (x.id ?? x.reply_to?.id ?? x.mention?.id ?? (Object.keys(x).length ? 'yes' : undefined)); };

async function store(env, items) {
  if (!items.length) return;
  await env.DB.batch(items.map((i) => env.DB.prepare('INSERT OR IGNORE INTO inbox (id, kind, payload, at) VALUES (?,?,?,?)')
    .bind(i.id, i.kind, JSON.stringify(i.payload), i.at)));
}

// Polling backs up the webhooks: Meta's docs say comment notifications need Advanced Access,
// while reading comments on your own account does not.
async function pollComments(env) {
  const { results: active } = await env.DB.prepare('SELECT media_id FROM campaigns WHERE active=1').all();
  if (!active.length) return;
  const me = await whoAmI(env);
  const { data: media = [] } = await graph(env, 'GET', `/${me.id}/media`, { fields: 'id,comments_count,timestamp', limit: 15 });
  const newest = String(media[0]?.timestamp ?? '');
  if (newest !== ((await getKv(env, 'newest_post')) ?? '')) await setKv(env, 'newest_post', newest);
  const ids = new Map(media.map((m) => [m.id, m.comments_count]));
  // Comments on an ad made from a post are not in comments_count, so a pinned post is read once every run even when its count is unchanged.
  for (const { media_id } of active) if (media_id && (!ids.has(media_id) || !(env.used?.calls > 5))) ids.set(media_id, 'pinned');
  const seen = JSON.parse((await getKv(env, 'comment_counts')) ?? '{}');
  const full = new Date().getUTCMinutes() % 30 === 0 && !(env.used?.calls > 5); // a delete plus an add leaves the count unchanged
  const next = {};
  for (const [id, count] of ids) {
    next[id] = count;
    if (!full && seen[id] === count && count !== 'pinned') continue;
    if (count === 0) continue;
    let after;
    for (let page = 0; page < 2; page++) {
      const r = await graph(env, 'GET', `/${id}/comments`, { fields: 'id,text,username,timestamp', limit: 50, ...(after && { after }) });
      const found = (r.data ?? []).map((c) => comment(c.id, c.text, c.username, id, Math.floor(Date.parse(c.timestamp) / 1000) || now()));
      await store(env, found.filter((c) => c.at > now() - 7 * DAY));
      after = r.paging?.next && r.paging?.cursors?.after;
      if (!after) break;
    }
  }
  const text = JSON.stringify(next);
  if (text !== JSON.stringify(seen)) await setKv(env, 'comment_counts', text);
}

async function pollMessages(env) {
  const quick = env.used?.calls > 5; // later passes only read the newest chats
  // Also with no contacts yet: the first person may write the keyword straight in a DM or under a story.
  if (!(await env.DB.prepare('SELECT 1 FROM campaigns WHERE active=1 LIMIT 1').first())) return;
  const me = await whoAmI(env);
  const read = (extra) => graph(env, 'GET', `/${me.id}/conversations`, { platform: 'instagram', fields: `messages.limit(${quick ? 2 : 5}){from,message,created_time${extra}}`, limit: quick ? 8 : 20 });
  const r = await read(',story')
    .catch(async (e) => {
      if (!/code 100:/.test(e.message)) throw e;
      await setKv(env, 'error:story', `${new Date().toISOString()} ${String(e.message).slice(0, 300)}`);
      return read(''); // story replies are an extra: they must never stop the normal messages
    })
    .catch((e) => {
      // Meta refuses our access to messages (it happened to us for ten minutes): sending would fail too, so what came in waits instead of being given up.
      if (env.used && /code (10|190|200):/.test(e.message)) env.used.blocked = true;
      throw e;
    });
  const since = now() - DAY;
  const items = [];
  for (const conv of r.data ?? []) {
    for (const m of conv.messages?.data ?? []) {
      const at = Math.floor(Date.parse(m.created_time) / 1000);
      if (!m.from?.id || m.from.username === me.username || m.from.id === me.id || !(at > since)) continue;
      items.push(await message(m.from.id, m.message, at, storyId(m.story)));
    }
  }
  await store(env, items);
}

// ---------- processing ----------

async function processInbox(env) {
  if (env.used?.blocked) return;
  const { results } = await env.DB.prepare('SELECT * FROM inbox WHERE done=0 AND next_at<=? ORDER BY at LIMIT ?')
    .bind(now(), env.used ? Math.max(1, Math.min(BATCH, Math.floor((CALLS - env.used.calls) / 3))) : BATCH).all();
  for (const row of results) {
    // The claim stops the webhook run and the cron run from handling the same item.
    const claim = await env.DB.prepare('UPDATE inbox SET next_at=?, attempts=attempts+1 WHERE id=? AND done=0 AND attempts=?')
      .bind(now() + 120, row.id, row.attempts).run();
    if (!claim.meta.changes) continue;
    const p = JSON.parse(row.payload);
    let result;
    try {
      result = row.kind === 'comment' ? await onComment(env, p, row.at) : await onMessage(env, p, row.at);
    } catch (e) {
      if (e.retry && row.attempts < 5) {
        await env.DB.prepare('UPDATE inbox SET next_at=?, result=? WHERE id=?').bind(now() + 60 * 2 ** row.attempts, String(e.message).slice(0, 300), row.id).run();
        continue;
      }
      result = `error: ${String(e.message).slice(0, 300)}`;
    }
    // Private chats that have nothing to do with a keyword are not ours to keep: only the id stays, so they aren't read twice.
    const keep = !['not ours', 'left to you', 'no keyword'].includes(result);
    await env.DB.prepare(`UPDATE inbox SET done=1, result=?${keep ? '' : ", payload=json_remove(payload,'$.text')"} WHERE id=?`).bind(result, row.id).run();
  }
}

const activeCampaigns = async (env) => (await env.DB.prepare('SELECT * FROM campaigns WHERE active=1 ORDER BY id DESC').all()).results;

async function onComment(env, c, at) {
  const camp = match(await activeCampaigns(env), c.text, c.mediaId);
  if (!camp) return 'no keyword';
  if (at < camp.starts_at) return 'before campaign';
  if (at < now() - 6.9 * DAY) return 'too old'; // Instagram allows 7 days
  if (!allowed(env, c.username)) return `held: MODE=${env.MODE}`;
  if (c.username === (await whoAmI(env)).username) return 'own comment';
  const out = await env.DB.prepare('SELECT 1 FROM contacts WHERE username=? AND opted_out=1').bind(c.username).first();
  if (out) return 'opted out';
  const recent = await env.DB.prepare("SELECT 1 FROM sends WHERE username=? AND campaign_id=? AND key LIKE 'pr:%' AND key<>? AND status='sent' AND at>?")
    .bind(c.username, camp.id, `pr:${c.id}`, now() - DAY).first();
  if (recent) return 'already messaged today';

  const me = (await whoAmI(env)).username;
  const msg = [`pr:${c.id}`, { comment_id: c.id }], person = { username: c.username, campaign: camp.id };
  const res = open(env, camp) ? await sendLink(env, ...msg, camp, (x) => M.direct(x, me), person) : await send(env, ...msg, M.first(camp), person);
  if (!res) return 'already sent';
  await env.DB.prepare(`INSERT INTO contacts (igsid, username, campaign_id, state, created_at) VALUES (?,?,?,?,?)
    ON CONFLICT(igsid) DO UPDATE SET username=excluded.username, campaign_id=excluded.campaign_id, state=excluded.state, nags=0, rechecks=0, recheck_at=NULL`)
    .bind(res.recipient_id, c.username, camp.id, open(env, camp) ? 'done' : 'await_reply', now()).run();
  try { await graph(env, 'POST', `/${c.id}/replies`, { message: M.publicReply(c.id, open(env, camp)) }); } catch { return 'sent, public reply failed'; }
  return 'sent';
}

async function onMessage(env, m, at) {
  if (at < now() - 0.95 * DAY) return 'outside 24h';
  let contact = await env.DB.prepare('SELECT * FROM contacts WHERE igsid=?').bind(m.from).first();
  // An answer to a story is read like a comment: the keyword counts anywhere in the text.
  const all = await activeCampaigns(env);
  const camp = m.story ? match(all, m.text, m.story)
    : match(all.filter((c) => !c.media_id), words(m.text).length <= (contact?.state === 'done' ? 1 : SHORT) ? m.text : '', '');

  // Someone can also ask by writing the keyword straight in the DMs.
  if (camp && !contact?.opted_out) {
    const { username } = await profile(env, m.from).catch((e) => { if (e.retry) throw e; return {}; });
    if (!allowed(env, username)) return `held: MODE=${env.MODE}`;
    await env.DB.prepare(`INSERT INTO contacts (igsid, username, campaign_id, state, last_in, created_at) VALUES (?,?,?,'await_reply',0,?)
      ON CONFLICT(igsid) DO UPDATE SET campaign_id=excluded.campaign_id, state='await_reply', nags=0, rechecks=0, recheck_at=NULL`)
      .bind(m.from, username ?? '', camp.id, now()).run();
    contact = await env.DB.prepare('SELECT * FROM contacts WHERE igsid=?').bind(m.from).first();
  }
  if (!contact) return 'not ours'; // normal conversations stay with you
  if (!allowed(env, contact.username)) return `held: MODE=${env.MODE}`;
  const key = (k) => `${k}:${m.from}:${at}`;
  const to = { id: m.from };
  const who = { username: contact.username, campaign: contact.campaign_id, igsid: m.from };

  if (says(m.text, 'cancella')) {
    await send(env, key('erase'), to, M.erased(), who);
    await env.DB.batch([
      env.DB.prepare('DELETE FROM sends WHERE igsid=? OR username=?').bind(m.from, contact.username),
      // Emptied, not deleted: the row stops the next poll from reading the same comment as new.
      env.DB.prepare("UPDATE inbox SET payload='{}', done=1 WHERE json_extract(payload,'$.from')=? OR json_extract(payload,'$.username')=?").bind(m.from, contact.username),
      env.DB.prepare('DELETE FROM contacts WHERE igsid=?').bind(m.from),
    ]);
    return 'erased';
  }
  if (says(m.text, 'stop')) {
    if (contact.opted_out) return 'opted out';
    await env.DB.prepare('UPDATE contacts SET opted_out=1, recheck_at=NULL WHERE igsid=?').bind(m.from).run();
    await send(env, key('stop'), to, M.stopped(), who);
    return 'stopped';
  }
  if (contact.opted_out) return 'opted out';
  if (contact.state === 'done' || (m.story && !camp)) return 'left to you'; // "bello!" under a story is not an answer to our DM
  await env.DB.prepare('UPDATE contacts SET last_in=max(last_in,?) WHERE igsid=?').bind(at, m.from).run();
  return gate(env, contact, key('gate'), true);
}

// FOLLOW_CHECK=off gives the link to everyone, except for keywords listed in CHECKED_KEYWORDS (used to test the check).
const open = (env, camp) => env.FOLLOW_CHECK === 'off' && !(env.CHECKED_KEYWORDS ?? '').toUpperCase().split(',').map((k) => k.trim()).includes(camp.keyword.toUpperCase());

// Meta answers this only to apps with Advanced Access. Without it, Zernio (a service that has it) is asked instead.
// true or false when Instagram says so, anything else means unknown.
async function isFollower(env, igsid) {
  const z = JSON.parse((await getKv(env, 'zernio')) ?? 'null');
  if (!env.ZERNIO_KEY || !z?.accountId) return (await profile(env, igsid)).is_user_follow_business;
  try {
    const r = await zernio(env, 'GET', `/accounts/${z.accountId}/relationships/${igsid}?refresh=true`);
    if (r.isFollower == null) throw new Error(`unknown: ${r.unavailableReason}`);
    return r.isFollower;
  } catch (e) { throw Object.assign(e, { retry: false }); } // ask and look again later rather than leave someone without an answer
}

// Deliver to followers; ask everyone else to follow.
async function gate(env, contact, key, mayAsk) {
  const camp = await env.DB.prepare('SELECT * FROM campaigns WHERE id=?').bind(contact.campaign_id).first();
  if (!camp) return 'campaign gone';
  const to = { id: contact.igsid };
  const who = { username: contact.username, campaign: camp.id, igsid: contact.igsid };
  let follows = open(env, camp);
  if (!follows) try { follows = await isFollower(env, contact.igsid); } catch (e) {
    if (e.retry) throw e;
    await setKv(env, 'error:follow', `${new Date().toISOString()} ${String(e.message).slice(0, 300)}`);
  }
  // Only a clear yes opens the door. If Instagram won't say, the link waits until it does.
  if (follows === true) {
    await sendLink(env, `deliver:${contact.igsid}:${camp.id}:${contact.last_in || key}`, to, camp, M.deliver, who);
    await env.DB.prepare("UPDATE contacts SET state='done', recheck_at=NULL WHERE igsid=?").bind(contact.igsid).run();
    return 'delivered';
  }
  if (!mayAsk || contact.nags >= MAX_NAGS) return follows === false ? 'not following' : 'follow unknown';
  const me = (await whoAmI(env)).username;
  await send(env, key, to, contact.nags ? M.stillNot(me) : M.askFollow(camp, me), who, [M.FOLLOW_BUTTON]);
  await env.DB.prepare("UPDATE contacts SET state='await_follow', nags=nags+1, rechecks=0, recheck_at=? WHERE igsid=?")
    .bind(now() + RECHECKS[0], contact.igsid).run();
  return follows === false ? 'asked to follow' : 'asked to follow, follow unknown';
}

async function recheckFollows(env) {
  if (env.used?.blocked) return;
  const { results } = await env.DB.prepare("SELECT * FROM contacts WHERE state='await_follow' AND opted_out=0 AND recheck_at<=? LIMIT 5").bind(now()).all();
  for (const c of results) {
    if (!allowed(env, c.username)) continue;
    const next = c.last_in > now() - 0.95 * DAY ? RECHECKS[c.rechecks + 1] : undefined;
    const claim = await env.DB.prepare('UPDATE contacts SET rechecks=rechecks+1, recheck_at=? WHERE igsid=? AND rechecks=?')
      .bind(next ? now() + next : null, c.igsid, c.rechecks).run();
    if (!claim.meta.changes || c.last_in <= now() - 0.95 * DAY) continue;
    try { await gate(env, c, '', false); } catch { /* the next recheck tries again */ }
  }
}

function allowed(env, username) {
  if (env.MODE === 'live') return true;
  if (env.MODE !== 'test') return false;
  return (env.TEST_USERS ?? '').split(',').map((s) => s.trim().toLowerCase()).filter(Boolean).includes((username ?? '').toLowerCase());
}

async function cleanup(env) {
  if (new Date().getUTCHours() !== 3 || new Date().getUTCMinutes() !== 0) return;
  const old = now() - 30 * DAY;
  await env.DB.batch([
    env.DB.prepare('DELETE FROM inbox WHERE at<? AND done=1').bind(old),
    env.DB.prepare('DELETE FROM sends WHERE at<?').bind(old),
  ]);
}

// ---------- Instagram ----------

// Each key is sent at most once. A send that may have gone through is never repeated.
async function send(env, key, recipient, text, who, quick, noted = text) {
  const claim = await env.DB.prepare(`INSERT INTO sends (key, igsid, username, campaign_id, text, status, at) VALUES (?,?,?,?,?,'sending',?)
    ON CONFLICT(key) DO UPDATE SET status='sending', at=excluded.at WHERE sends.status='failed'`)
    .bind(key, who.igsid ?? null, who.username ?? '', who.campaign ?? null, noted, now()).run();
  if (!claim.meta.changes) return null;
  const msg = { text, ...(quick && { quick_replies: quick.map((title) => ({ content_type: 'text', title, payload: title })) }) };
  try {
    const me = await whoAmI(env);
    const r = await graph(env, 'POST', `/${me.id}/messages`, { recipient, message: msg });
    await env.DB.prepare("UPDATE sends SET status='sent', igsid=? WHERE key=?").bind(r.recipient_id ?? who.igsid ?? null, key).run();
    return r;
  } catch (e) {
    await env.DB.prepare('UPDATE sends SET status=?, error=? WHERE key=?').bind(e.uncertain ? 'unknown' : 'failed', String(e.message).slice(0, 300), key).run();
    if (e.uncertain) e.retry = false;
    throw e;
  }
}

const profile = (env, igsid) => graph(env, 'GET', `/${igsid}`, { fields: 'username,is_user_follow_business' });

// The token can reach every Instagram account assigned to it. IG_USERNAME names the right one.
async function whoAmI(env) {
  const token = await fingerprint(env.IG_TOKEN);
  const saved = JSON.parse((await getKv(env, 'me')) ?? 'null');
  if (saved?.token === token) return saved;
  const { data = [] } = await graph(env, 'GET', '/me/assigned_instagram_accounts', { fields: 'id,username' });
  const want = env.IG_USERNAME?.trim().replace('@', '').toLowerCase();
  const hit = want ? data.find((a) => a.username?.toLowerCase() === want) : data.length === 1 && data[0];
  if (!hit) throw new Error(`cannot pick the account: want ${want ?? 'any'}, token has [${data.map((a) => a.username)}]`);
  const me = { id: String(hit.id), username: hit.username, token };
  await setKv(env, 'me', JSON.stringify(me));
  return me;
}

async function graph(env, method, path, params = {}) {
  const url = new URL(`${env.GRAPH ?? 'https://graph.facebook.com/v25.0'}${path}`);
  const init = { method, headers: { authorization: `Bearer ${env.IG_TOKEN}` } };
  if (method === 'GET') for (const [k, v] of Object.entries(params)) url.searchParams.set(k, v);
  else { init.headers['content-type'] = 'application/json'; init.body = JSON.stringify(params); }
  if (env.used) env.used.calls++;
  let res, data;
  try { res = await fetch(url, init); readUsage(env, res); data = await res.json(); } catch (e) {
    throw Object.assign(new Error(`network: ${e.message}`), { retry: true, uncertain: method === 'POST' });
  }
  if (res.ok && !data.error) return data;
  const err = data.error ?? {};
  const limited = res.status === 429 || [4, 17, 32, 341, 613, 80002, 80005].includes(err.code);
  if (limited && env.used) env.used.limited = true;
  throw Object.assign(new Error(`${res.status} code ${err.code ?? '?'}: ${err.message ?? 'no message'}`),
    { retry: limited || res.status >= 500, uncertain: method === 'POST' && res.status >= 500 && !limited });
}

// Meta only sends an account's webhooks after the account itself is subscribed to the app.
async function subscribe(env) {
  if (!env.IG_APP_SECRET) return; // no webhook: polling does all the work
  const me = await whoAmI(env);
  if ((await getKv(env, 'subscribed')) === me.token) return;
  await graph(env, 'POST', `/${me.id}/subscribed_apps`, { subscribed_fields: 'comments,messages,messaging_postbacks' });
  await setKv(env, 'subscribed', me.token);
}

// ---------- Zernio: only asked whether someone follows ----------

async function zernio(env, method, path, body) {
  if (env.used) env.used.calls++;
  let res, data;
  try {
    res = await fetch(`${env.ZERNIO ?? 'https://api.zernio.com/v2'}${path}`, {
      method,
      headers: { authorization: `Bearer ${env.ZERNIO_KEY}`, ...(body && { 'content-type': 'application/json', 'idempotency-key': crypto.randomUUID() }) },
      ...(body && { body: JSON.stringify(body) }),
    });
    data = await res.json();
  } catch (e) { throw Object.assign(new Error(`zernio network: ${e.message}`), { retry: true }); }
  if (res.ok) return data;
  throw Object.assign(new Error(`zernio ${res.status} ${data.error?.code ?? ''}: ${data.error?.message ?? ''}`), { retry: res.status === 429 || res.status >= 500 });
}

// Set kv `zernio` to {"status":"start"} to connect the account. The login link you open then
// appears there as authUrl, and accountId once the login is done.
async function connectZernio(env) {
  const z = JSON.parse((await getKv(env, 'zernio')) ?? 'null');
  if (!env.ZERNIO_KEY || !z || !['start', 'waiting'].includes(z.status)) return;
  const save = (v) => setKv(env, 'zernio', JSON.stringify(v));
  const me = await whoAmI(env);
  const list = (r) => r.data ?? r.items ?? [];
  const account = list(await zernio(env, 'GET', '/accounts')).find((a) => a.platform === 'instagram' && a.username?.replace('@', '').toLowerCase() === me.username.toLowerCase());
  if (account) return save({ status: 'connected', accountId: account.id });
  if (z.status === 'waiting') {
    const c = await zernio(env, 'GET', `/connections/${z.connectionId}`);
    if (c.status !== 'awaiting_authorization') await save({ ...z, status: c.status, accountIds: c.accountIds, error: c.error });
    return;
  }
  const profile = list(await zernio(env, 'GET', '/profiles'))[0] ?? await zernio(env, 'POST', '/profiles', { name: me.username });
  const c = await zernio(env, 'POST', '/connections', { platform: 'instagram', profileId: profile.id });
  await save({ status: 'waiting', connectionId: c.id, authUrl: c.authUrl, expiresAt: c.expiresAt });
}

// Keeps the token's expiry date and permissions in kv `token_info`, read again once a day.
async function checkToken(env) {
  if (!env.APP_ID || !env.IG_APP_SECRET) return;
  const { token } = await whoAmI(env);
  const saved = JSON.parse((await getKv(env, 'token_info')) ?? 'null');
  if (saved?.token === token && saved.at > now() - DAY) return;
  // Meta only answers this call to the app itself, signed in with its own id and secret.
  const asApp = { ...env, IG_TOKEN: `${env.APP_ID}|${env.IG_APP_SECRET}` };
  const { data = {} } = await graph(asApp, 'GET', '/debug_token', { input_token: env.IG_TOKEN });
  const { type, is_valid, expires_at, data_access_expires_at, scopes } = data;
  await setKv(env, 'token_info', JSON.stringify({ token, at: now(), type, is_valid, expires_at, data_access_expires_at, scopes }));
}

const sha = async (s) => new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(s)));
const fingerprint = async (s) => b64((await sha(`fp:${s}`)).slice(0, 9));
const b64 = (u) => btoa(String.fromCharCode(...u));

const getKv = async (env, k) => (await env.DB.prepare('SELECT v FROM kv WHERE k=?').bind(k).first())?.v;
const setKv = (env, k, v) => env.DB.prepare('INSERT INTO kv (k,v) VALUES (?,?) ON CONFLICT(k) DO UPDATE SET v=excluded.v').bind(k, String(v)).run();
