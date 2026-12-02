// 🤖 Tech Arcade Sautio Bot - commands
// .menu .alive .ping .social .owner | .saudio | .vv | .dp | .schedule .schedlist .schedcancel | .autoview .autolike
import fs from 'fs';
import path from 'path';
import os from 'os';
import { spawn } from 'child_process';
import axios from 'axios';
import * as BaileysNS from 'chama-bailez-pro';
import config from './config.js';

const { downloadContentFromMessage, jidNormalizedUser } = BaileysNS;

// ─────────────────────────── helpers ───────────────────────────
export const unwrap = (m) => {
    let cur = m;
    for (let i = 0; i < 6 && cur; i++) {
        const next = cur.ephemeralMessage?.message || cur.viewOnceMessage?.message || cur.viewOnceMessageV2?.message ||
            cur.viewOnceMessageV2Extension?.message || cur.documentWithCaptionMessage?.message || cur.editedMessage?.message?.protocolMessage?.editedMessage;
        if (!next) break;
        cur = next;
    }
    return cur || {};
};

export const getText = (m) => {
    const x = unwrap(m);
    return x.conversation || x.extendedTextMessage?.text || x.imageMessage?.caption || x.videoMessage?.caption || '';
};

const MEDIA_KEYS = [['imageMessage', 'image'], ['videoMessage', 'video'], ['audioMessage', 'audio'], ['stickerMessage', 'sticker'], ['documentMessage', 'document']];
const findMedia = (m) => {
    const x = unwrap(m);
    for (const [k, t] of MEDIA_KEYS) if (x[k]) return { node: x[k], type: t };
    return null;
};

const download = async (node, type) => {
    const stream = await downloadContentFromMessage(node, type);
    const chunks = [];
    for await (const c of stream) chunks.push(c);
    const buf = Buffer.concat(chunks);
    if (!buf.length) throw new Error('Media eka download karanna baha (expire wela / already opened)');
    return buf;
};

const getQuoted = (m) => {
    const x = unwrap(m);
    const ctx = x.extendedTextMessage?.contextInfo || x.imageMessage?.contextInfo || x.videoMessage?.contextInfo || x.audioMessage?.contextInfo;
    return { ctx, msg: ctx?.quotedMessage ? unwrap(ctx.quotedMessage) : null };
};

const numOf = (jid) => String(jid || '').split('@')[0].split(':')[0];

// ffmpeg: @ffmpeg-installer -> nathnam system ffmpeg
let FFMPEG = 'ffmpeg';
try { FFMPEG = (await import('@ffmpeg-installer/ffmpeg')).default.path; } catch { /* system ffmpeg */ }

const runFfmpeg = (args) => new Promise((resolve, reject) => {
    const p = spawn(FFMPEG, ['-y', '-hide_banner', '-loglevel', 'error', ...args]);
    let err = '';
    p.stderr.on('data', (d) => { err += d; });
    p.on('error', reject);
    p.on('close', (c) => (c === 0 ? resolve() : reject(new Error(err.trim().split('\n').pop() || `ffmpeg exit ${c}`))));
});

const tmpFile = (ext) => path.join(os.tmpdir(), `sautio-${Date.now()}-${Math.random().toString(36).slice(2, 8)}.${ext}`);

// ─────────────────────────── schedule parser (Sri Lanka time, UTC+5:30) ───────────────────────────
const LK = 330;
const pad = (n) => String(n).padStart(2, '0');
const toLocal = (ms) => new Date(ms + LK * 60000);
const fromLocal = (y, mo, d, h, mi) => Date.UTC(y, mo - 1, d, h, mi, 0) - LK * 60000;
const MAX_AHEAD = 30 * 24 * 3600 * 1000;

export function formatWhen(ms) {
    const l = toLocal(ms), h = l.getUTCHours();
    return `${l.getUTCFullYear()}-${pad(l.getUTCMonth() + 1)}-${pad(l.getUTCDate())} ${pad(h % 12 || 12)}:${pad(l.getUTCMinutes())} ${h >= 12 ? 'PM' : 'AM'}`;
}

function parseWhen(str, now = Date.now()) {
    const s = String(str || '').trim().toLowerCase().replace(/\s+/g, ' ');
    if (!s) return { error: 'Time eka denna' };
    let m = s.match(/^\+(\d+)\s*(m|min|mins|h|hr|hrs|d)$/);
    if (m) {
        const ms = parseInt(m[1], 10) * (m[2][0] === 'm' ? 60000 : m[2][0] === 'h' ? 3600000 : 86400000);
        return ms > MAX_AHEAD ? { error: 'Dawas 30kata wada ihala schedule karanna baha' } : { runAt: now + ms };
    }
    m = s.match(/^(?:(\d{4})-(\d{2})-(\d{2})|(today|tomorrow|heta))?\s*(\d{1,2})(?:[:.](\d{2}))?\s*(am|pm)?$/);
    if (!m) return { error: 'time format eka therune na' };
    const [, yy, mo, dd, word, hStr, miStr, ap] = m;
    if (miStr === undefined && !ap) return { error: 'time format eka therune na (18:30 / 6pm wage denna)' };
    let h = parseInt(hStr, 10);
    const mi = miStr === undefined ? 0 : parseInt(miStr, 10);
    if (mi > 59) return { error: 'Minutes waradi' };
    if (ap) { if (h < 1 || h > 12) return { error: 'Hour eka waradi' }; h = (h % 12) + (ap === 'pm' ? 12 : 0); }
    else if (h > 23) return { error: 'Hour eka waradi' };

    const nl = toLocal(now);
    let y = nl.getUTCFullYear(), mon = nl.getUTCMonth() + 1, day = nl.getUTCDate(), explicit = false;
    if (yy) { y = +yy; mon = +mo; day = +dd; explicit = true; }
    else if (word === 'tomorrow' || word === 'heta') { const t = toLocal(now + 86400000); y = t.getUTCFullYear(); mon = t.getUTCMonth() + 1; day = t.getUTCDate(); explicit = true; }
    else if (word === 'today') explicit = true;

    let runAt = fromLocal(y, mon, day, h, mi);
    const chk = toLocal(runAt);
    if (chk.getUTCMonth() + 1 !== mon || chk.getUTCDate() !== day) return { error: 'Date eka waradi' };
    if (runAt <= now) {
        if (explicit) return { error: 'Me time eka ikmawila giya. Anagathayen ekak denna.' };
        runAt += 86400000;   // time witharak dunnoth ilaga eka
    }
    if (runAt - now > MAX_AHEAD) return { error: 'Dawas 30kata wada ihala schedule karanna baha' };
    return { runAt };
}

// "18:30 | caption" / "+30m caption" / "tomorrow 8am | text" / "2026-12-05 07:00 | text"
export function parseSchedInput(raw, now = Date.now()) {
    raw = String(raw || '').trim();
    if (!raw) return { error: 'Time eka denna' };
    const sep = raw.search(/[|,]/);
    if (sep !== -1) {
        const w = parseWhen(raw.slice(0, sep), now);
        return w.error ? w : { runAt: w.runAt, text: raw.slice(sep + 1).trim() };
    }
    const tokens = raw.split(/\s+/);
    let specific = null;
    for (let n = Math.min(3, tokens.length); n >= 1; n--) {
        const w = parseWhen(tokens.slice(0, n).join(' '), now);
        if (w.runAt) return { runAt: w.runAt, text: tokens.slice(n).join(' ').trim() };
        if (!specific && w.error && !/^time format/.test(w.error)) specific = w.error;
    }
    return { error: specific || 'Time format eka therune na (18:30 / 6pm / +30m / tomorrow 8am wage denna)' };
}

// ─────────────────────────── status scheduler (per session) ───────────────────────────
const schedFile = (s) => path.join(s.dir, 'schedule.json');
const loadSched = (s) => { try { return JSON.parse(fs.readFileSync(schedFile(s), 'utf8')); } catch { return []; } };
const saveSched = (s, list) => { try { fs.writeFileSync(schedFile(s), JSON.stringify(list)); } catch (e) { console.error('[sched] save:', e.message); } };

async function postStatus(session, item) {
    const sock = session.sock;
    const me = jidNormalizedUser(sock.user.id);
    const opts = { statusJidList: [...new Set([me, ...session.audience])] };
    if (item.type === 'text') {
        return sock.sendMessage('status@broadcast', { text: item.text, backgroundColor: '#0b3d2e', font: 2 }, opts);
    }
    const buf = fs.readFileSync(path.join(session.dir, item.file));
    return sock.sendMessage('status@broadcast', { [item.type]: buf, caption: item.text || '' }, opts);
}

export function startScheduler(session) {
    const tick = async () => {
        if (!session.sock?.user) return;                        // connect wela nathnam ilaga tick eka
        const list = loadSched(session);
        if (!list.length) return;
        const now = Date.now();
        const keep = [];
        for (const it of list) {
            if (it.runAt > now) { keep.push(it); continue; }
            if (now - it.runAt > 6 * 3600 * 1000) { try { if (it.file) fs.unlinkSync(path.join(session.dir, it.file)); } catch { } continue; }   // 6h kalin ikmila -> drop
            try {
                await postStatus(session, it);
                if (it.file) try { fs.unlinkSync(path.join(session.dir, it.file)); } catch { }
                await session.sock.sendMessage(session.selfJid(), { text: `✅ Scheduled status posted\n🆔 ${it.id}` });
            } catch (e) {
                console.error(`[sched ${session.number}]`, e.message);
                keep.push(it);                                     // retry ilaga tick eke
            }
        }
        saveSched(session, keep);
    };
    const t = setInterval(() => tick().catch(() => { }), 20000);
    t.unref?.();
    return () => clearInterval(t);
}

// ─────────────────────────── menu / socials ───────────────────────────
const menuText = (p, name) => `╭━━━〔 *${config.BOT_NAME}* 〕━━━╮
┃ 👋 Hi *${name}*
┃ 🔰 Prefix : ${p}
┃ 🌐 Mode   : ${config.MODE}
╰━━━━━━━━━━━━━━━━━━╯

🎧 *AUDIO*
 ➤ ${p}saudio  _(video ekata reply - sticker)_
 ➤ ${p}saudio gif  ·  ${p}saudio mp3  ·  ${p}saudio ptt

🔓 *VIEW ONCE*
 ➤ ${p}vv  _(view once ekata reply)_
 ➤ ${p}vv me  _(ape inbox ekata yawanna)_

🖼️ *PROFILE PIC*
 ➤ ${p}dp  _(reply / @mention / number)_

🕒 *STATUS*
 ➤ ${p}schedule 18:30 | caption
 ➤ ${p}schedlist  ·  ${p}schedcancel <id|all>
 ➤ ${p}autoview on/off
 ➤ ${p}autolike on/off

📱 *SOCIAL & INFO*
 ➤ ${p}social  ·  ${p}owner
 ➤ ${p}alive  ·  ${p}ping  ·  ${p}menu

> ${config.FOOTER}`;

const socialText = () => `📱 *${config.BOT_NAME} - Social Links*\n\n${config.SOCIALS.map((s) => `${s.icon} *${s.name}*\n${s.url}`).join('\n\n')}\n\n> ${config.FOOTER}`;

const uptimeStr = () => {
    const s = Math.floor(process.uptime());
    return `${Math.floor(s / 86400)}d ${Math.floor((s % 86400) / 3600)}h ${Math.floor((s % 3600) / 60)}m`;
};

// ─────────────────────────── main handler ───────────────────────────
// session: { number, dir, sock, settings, saveSettings(), audience:Set, selfJid() }
export async function handleCommand(session, msg) {
    const sock = session.sock;
    const from = msg.key.remoteJid;
    const text = getText(msg.message).trim();
    const prefix = session.settings.prefix || config.PREFIX;
    if (!text.startsWith(prefix)) return;

    const [cmdRaw, ...args] = text.slice(prefix.length).trim().split(/\s+/);
    const cmd = (cmdRaw || '').toLowerCase();
    if (!cmd) return;

    const senderJid = msg.key.fromMe ? sock.user.id : (msg.key.participant || from);
    const alt = msg.key.participantAlt || msg.key.remoteJidAlt || '';
    const senderNum = numOf(alt || senderJid);
    const isOwner = msg.key.fromMe || session.number === senderNum || config.OWNER_NUMBERS.includes(senderNum);
    const allowed = isOwner || config.MODE === 'public';

    const reply = (t, extra = {}) => sock.sendMessage(from, { text: t, ...extra }, { quoted: msg });
    const react = (e) => sock.sendMessage(from, { react: { text: e, key: msg.key } }).catch(() => { });

    // public commands (private mode ekedath)
    switch (cmd) {
        case 'menu': case 'help': case 'list': {
            const body = menuText(prefix, msg.pushName || 'there');
            if (config.LOGO_URL) {
                try { await sock.sendMessage(from, { image: { url: config.LOGO_URL }, caption: body }, { quoted: msg }); return; } catch { /* text fallback */ }
            }
            return reply(body);
        }
        case 'alive': return reply(`✅ *${config.BOT_NAME}* is alive!\n⏱️ Uptime: ${uptimeStr()}\n\n> ${config.FOOTER}`);
        case 'ping': {
            const t0 = Date.now();
            const sent = await sock.sendMessage(from, { text: '🏓 Pinging...' }, { quoted: msg });
            return sock.sendMessage(from, { text: `🏓 *Pong!* ${Date.now() - t0} ms`, edit: sent.key }).catch(() => { });
        }
        case 'social': case 'socials': case 'links': return reply(socialText());
        case 'owner': {
            const o = config.OWNER_NUMBERS[0] || session.number;
            return sock.sendMessage(from, { contacts: { displayName: config.BOT_NAME + ' Owner', contacts: [{ vcard: `BEGIN:VCARD\nVERSION:3.0\nFN:${config.BOT_NAME} Owner\nTEL;type=CELL;waid=${o}:+${o}\nEND:VCARD` }] } }, { quoted: msg });
        }
    }

    const needsAllowed = ['saudio', 'audio', 'vv', 'dp', 'getdp', 'pp'];
    const ownerOnly = ['schedule', 'sched', 'schedstatus', 'schedlist', 'schedcancel', 'autoview', 'autolike'];
    if (ownerOnly.includes(cmd) && !isOwner) return reply('❌ *Owner witharai meka use karanna puluwan.*');
    if (needsAllowed.includes(cmd) && !allowed) return reply('❌ *Bot eka private mode eke thiyenne. Owner witharai.*');

    try {
        switch (cmd) {
            // 🎧 .saudio - video -> animated WebP sticker (WhatsApp sticker format, 512x512, max ~500KB)
            //    .saudio gif -> silent loop video | .saudio mp3 -> audio | .saudio ptt -> voice note
            case 'saudio': case 'audio': {
                const { msg: q } = getQuoted(msg.message);
                const own = unwrap(msg.message);
                const src = findMedia(q || {}) || findMedia(own);
                const mode = (args[0] || '').toLowerCase();
                const audioOnly = mode === 'mp3' || mode === 'ptt';
                const okTypes = audioOnly ? ['video', 'audio', 'document'] : ['video', 'document'];
                if (!src || !okTypes.includes(src.type)) return reply(`❌ Video ekakata *reply* karala ${prefix}saudio kiyala danna.\n_Sticker: ${prefix}saudio · Sound sticker: ${prefix}saudio sound · GIF: ${prefix}saudio gif · Audio: ${prefix}saudio mp3 · Voice note: ${prefix}saudio ptt_`);
                await react('🔄');
                const ptt = mode === 'ptt';
                const isGif = mode === 'gif';
                const isSound = mode === 'sound';   // ඔයාගේ WebM + Opus version (WhatsApp sticker ලෙස render වෙන්නේ නැති වෙන්න පුළුවන්)
                const input = tmpFile('in');
                const output = tmpFile(audioOnly ? (ptt ? 'ogg' : 'mp3') : isGif ? 'mp4' : isSound ? 'webm' : 'webp');
                try {
                    fs.writeFileSync(input, await download(src.node, src.type));
                    if (audioOnly) {
                        await runFfmpeg(ptt
                            ? ['-i', input, '-vn', '-c:a', 'libopus', '-b:a', '48k', '-ac', '1', '-ar', '48000', '-f', 'ogg', output]
                            : ['-i', input, '-vn', '-c:a', 'libmp3lame', '-b:a', '128k', output]);
                    } else if (isGif) {
                        await runFfmpeg(['-i', input, '-t', '60',
                            '-vf', "scale='if(gt(iw,ih),min(480,iw),-2)':'if(gt(iw,ih),-2,min(480,ih))',format=yuv420p",
                            '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '28', '-an', '-movflags', '+faststart', output]);
                    } else if (isSound) {
                        // ඔයාගේ අලුත් WebM + Opus version: තත්පර 7, mono audio, audio නැතත් error නැහැ, 1MB limit
                        await runFfmpeg(['-i', input, '-t', '7',
                            '-map', '0:v:0', '-map', '0:a:0?',
                            '-vf', 'scale=512:512:force_original_aspect_ratio=decrease,pad=512:512:(ow-iw)/2:(oh-ih)/2:color=black@0,fps=15',
                            '-c:v', 'libvpx-vp9', '-b:v', '200k',
                            '-c:a', 'libopus', '-b:a', '64k', '-ac', '1',
                            '-shortest', '-f', 'webm', output]);
                        if (fs.statSync(output).size / 1024 > 1000) throw new Error('Sticker eka 1MB ta wada wenawa. Keti video ekak try karanna.');
                    } else {
                        // WhatsApp sticker: animated WebP 512x512. Size 500KB wena wenakan quality walata kuda karanawa.
                        const vf = (fps) => `scale=512:512:force_original_aspect_ratio=decrease,fps=${fps},pad=512:512:(ow-iw)/2:(oh-ih)/2:color=0x00000000`;
                        let size = Infinity;
                        for (const [fps, q] of [[15, 60], [12, 45], [10, 30]]) {
                            await runFfmpeg(['-i', input, '-t', '6', '-vf', vf(fps), '-loop', '0', '-c:v', 'libwebp_anim', '-q:v', String(q), '-an', '-f', 'webp', output]);
                            size = fs.statSync(output).size;
                            if (size <= 500 * 1024) break;
                        }
                        if (size > 500 * 1024) throw new Error('Sticker eka 500KB ta wada wenawa. Keti video ekak try karanna.');
                    }
                    const out = fs.readFileSync(output);
                    if (!out.length) throw new Error('Hadanna bari una');
                    if (audioOnly) {
                        await sock.sendMessage(from, ptt
                            ? { audio: out, mimetype: 'audio/ogg; codecs=opus', ptt: true }
                            : { audio: out, mimetype: 'audio/mpeg', ptt: false }, { quoted: msg });
                    } else if (isGif) {
                        await sock.sendMessage(from, { video: out, mimetype: 'video/mp4', gifPlayback: true }, { quoted: msg });
                    } else {
                        await sock.sendMessage(from, { sticker: out }, { quoted: msg });   // webp (default) / webm (sound)
                    }
                    await react('✅');
                } finally {
                    for (const f of [input, output]) fs.rm(f, () => { });
                }
                return;
            }

            // 🔓 .vv - view once restore
            case 'vv': case '❤️': {
                const { msg: q } = getQuoted(msg.message);
                if (!q) return reply(`❌ View Once photo / video / audio ekakata *reply* karala ${prefix}vv kiyala danna.`);
                const src = findMedia(q);
                if (!src || !['image', 'video', 'audio'].includes(src.type)) return reply('❌ Meka view once photo / video / audio ekak newei.');
                await react('🔄');
                const buf = await download(src.node, src.type);
                const to = (args[0] || '').toLowerCase() === 'me' ? session.selfJid() : from;
                const cap = `🔓 *View Once Restored*${src.node.caption ? `\n\n${src.node.caption}` : ''}\n\n> ${config.FOOTER}`;
                const opt = to === from ? { quoted: msg } : {};
                if (src.type === 'image') await sock.sendMessage(to, { image: buf, caption: cap }, opt);
                else if (src.type === 'video') await sock.sendMessage(to, { video: buf, caption: cap, mimetype: src.node.mimetype || 'video/mp4' }, opt);
                else await sock.sendMessage(to, { audio: buf, mimetype: src.node.mimetype || 'audio/mp4', ptt: !!src.node.ptt }, opt);
                await react('✅');
                return;
            }

            // 🖼️ .dp - profile picture download
            case 'dp': case 'getdp': case 'pp': {
                const own = unwrap(msg.message);
                const { ctx } = getQuoted(msg.message);
                let target = ctx?.mentionedJid?.[0] || ctx?.participant;
                const given = (args[0] || '').replace(/\D/g, '');
                if (given.length >= 7) target = `${given}@s.whatsapp.net`;
                if (!target) target = from.endsWith('@g.us') ? from : from;    // group eke nam group dp, nathnam me chat eke kenage dp
                if (own.extendedTextMessage?.contextInfo?.mentionedJid?.[0]) target = own.extendedTextMessage.contextInfo.mentionedJid[0];
                await react('🔄');
                let url;
                try { url = await sock.profilePictureUrl(target, 'image'); } catch { /* private / no dp */ }
                if (!url) return reply('❌ DP eka hambune na (nathnam privacy eken hide karala).');
                const img = (await axios.get(url, { responseType: 'arraybuffer', timeout: 30000 })).data;
                await sock.sendMessage(from, { image: Buffer.from(img), caption: `🖼️ *Profile Picture*\n👤 @${numOf(target)}\n\n> ${config.FOOTER}`, mentions: target.endsWith('@g.us') ? [] : [target] }, { quoted: msg });
                await react('✅');
                return;
            }

            // 🕒 .schedule
            case 'schedule': case 'sched': case 'schedstatus': {
                const usage = `🕒 *Schedule Status*\n\n*Text:* \`${prefix}schedule 18:30 | Good evening!\`\n*Photo / Video:* photo/video ekakata reply karala \`${prefix}schedule 7pm | caption\`\n\n*Time formats (Sri Lanka time):*\n• \`18:30\` · \`6pm\` (ada, ikmila nam heta)\n• \`+30m\` · \`+2h\` · \`+1d\`\n• \`tomorrow 8am\` · \`heta 7:30\`\n• \`2026-12-05 07:00\`\n\n📋 \`${prefix}schedlist\`  ·  ❌ \`${prefix}schedcancel <id|all>\``;
                if (!args.length) return reply(usage);
                const parsed = parseSchedInput(args.join(' '));
                if (parsed.error) return reply(`❌ *${parsed.error}*\n\n${usage}`);

                const own = unwrap(msg.message);
                const { msg: q } = getQuoted(msg.message);
                const media = findMedia(own) || (q ? findMedia(q) : null);
                const id = Math.random().toString(36).slice(2, 7).toUpperCase();
                const item = { id, runAt: parsed.runAt, text: parsed.text };

                if (media && ['image', 'video'].includes(media.type)) {
                    item.type = media.type;
                    item.file = `sched-${id}.${media.type === 'image' ? 'jpg' : 'mp4'}`;
                    fs.writeFileSync(path.join(session.dir, item.file), await download(media.node, media.type));
                    if (!item.text) item.text = media.node.caption && !media.node.caption.startsWith(prefix) ? media.node.caption : '';
                } else {
                    item.type = 'text';
                    if (!item.text) item.text = q?.conversation || q?.extendedTextMessage?.text || '';
                    if (!item.text) return reply(`❌ Status text eka nathi.\n\n${usage}`);
                }
                const list = loadSched(session);
                if (list.length >= 30) return reply('❌ Schedule 30kata wada thiyaganna baha.');
                list.push(item);
                saveSched(session, list);
                return reply(`✅ *Status scheduled!*\n\n🆔 *${id}*\n🕒 ${formatWhen(item.runAt)} (Sri Lanka)\n📝 ${item.type}${item.text ? ` · ${item.text.slice(0, 60)}` : ''}`);
            }
            case 'schedlist': {
                const list = loadSched(session).sort((a, b) => a.runAt - b.runAt);
                if (!list.length) return reply('📋 Schedule karapu status ekak nathi.');
                return reply(`📋 *Scheduled Statuses*\n\n${list.map((i) => `🆔 *${i.id}* · ${formatWhen(i.runAt)}\n   ${i.type}${i.text ? ` · ${i.text.slice(0, 40)}` : ''}`).join('\n\n')}`);
            }
            case 'schedcancel': {
                const key = (args[0] || '').toUpperCase();
                if (!key) return reply(`❌ Use: ${prefix}schedcancel <id | all>`);
                const list = loadSched(session);
                const rm = key === 'ALL' ? list : list.filter((i) => i.id === key);
                if (!rm.length) return reply('❌ Me id eka hambune na.');
                for (const i of rm) if (i.file) try { fs.unlinkSync(path.join(session.dir, i.file)); } catch { }
                saveSched(session, list.filter((i) => !rm.includes(i)));
                return reply(`🗑️ Cancel kala: ${rm.length}`);
            }

            // 👁️ ❤️ status auto view / like
            case 'autoview': case 'autolike': {
                const k = cmd === 'autoview' ? 'autoView' : 'autoLike';
                const v = (args[0] || '').toLowerCase();
                if (!['on', 'off'].includes(v)) return reply(`Use: ${prefix}${cmd} on | off\n_Dan: ${session.settings[k] ? 'ON ✅' : 'OFF ❌'}_`);
                session.settings[k] = v === 'on';
                session.saveSettings();
                return reply(`✅ Status auto ${cmd === 'autoview' ? 'view' : 'like'} : *${v.toUpperCase()}*`);
            }
        }
    } catch (e) {
        console.error(`[cmd ${cmd}]`, e.message);
        await reply(`❌ Error: ${e.message}`).catch(() => { });
    }
}

// 👁️ ❤️ status update handler (auto view + like)
export async function handleStatus(session, msg) {
    const sock = session.sock;
    if (msg.key.fromMe || !msg.message) return;
    const poster = msg.key.participant;
    try {
        if (poster) session.addAudience(poster);
        if (session.settings.autoView) await sock.readMessages([msg.key]);
        if (session.settings.autoLike && poster) {
            const emoji = config.LIKE_EMOJIS[Math.floor(Math.random() * config.LIKE_EMOJIS.length)];
            await sock.sendMessage('status@broadcast', { react: { text: emoji, key: msg.key } }, { statusJidList: [poster, jidNormalizedUser(sock.user.id)] });
        }
    } catch (e) {
        console.error(`[status ${session.number}]`, e.message);
    }
}
