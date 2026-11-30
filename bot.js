// 🔌 Session manager - pairing, connect, reconnect, restore, message routing
import fs from 'fs';
import path from 'path';
import pino from 'pino';
import * as BaileysNS from 'chama-bailez-pro';
import config from './config.js';
import { handleCommand, handleStatus, startScheduler } from './commands.js';

const makeWASocket = BaileysNS.default?.default || BaileysNS.default || BaileysNS.makeWASocket;
const { useMultiFileAuthState, fetchLatestBaileysVersion, Browsers, DisconnectReason, jidNormalizedUser, delay } = BaileysNS;

const ROOT = path.resolve(config.SESSION_DIR);
fs.mkdirSync(ROOT, { recursive: true });

const sessions = new Map();                  // number -> session
const logger = pino({ level: 'silent' });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// ─────────────────────────── MongoDB (optional) ───────────────────────────
let Model = null;
export async function initMongo() {
    if (!config.MONGO_URI) return;
    try {
        const mongoose = (await import('mongoose')).default;
        await mongoose.connect(config.MONGO_URI, { serverSelectionTimeoutMS: 15000 });
        Model = mongoose.models.SautioSession || mongoose.model('SautioSession', new mongoose.Schema({ _id: String, creds: String }, { versionKey: false }));
        console.log('🍃 MongoDB connected (session backup ON)');
    } catch (e) {
        Model = null;
        console.error('🍃 MongoDB connect failed - files walin witharak:', e.message);
    }
}

async function restoreFromMongo() {
    if (!Model) return;
    try {
        for (const d of await Model.find({}).lean()) {
            const dir = path.join(ROOT, d._id);
            if (fs.existsSync(path.join(dir, 'creds.json'))) continue;     // local eka thiyenawa nam ewa use karanawa
            fs.mkdirSync(dir, { recursive: true });
            fs.writeFileSync(path.join(dir, 'creds.json'), d.creds);
            console.log(`♻️  restored ${d._id} from MongoDB`);
        }
    } catch (e) { console.error('restoreFromMongo:', e.message); }
}

const backupTimers = new Map();
function backupCreds(number, dir) {
    if (!Model || backupTimers.has(number)) return;
    backupTimers.set(number, setTimeout(async () => {
        backupTimers.delete(number);
        try {
            const creds = fs.readFileSync(path.join(dir, 'creds.json'), 'utf8');
            await Model.updateOne({ _id: number }, { $set: { creds } }, { upsert: true });
        } catch { /* best effort */ }
    }, 5000));
}

// ─────────────────────────── helpers ───────────────────────────
const isRegistered = (dir) => {
    try { return JSON.parse(fs.readFileSync(path.join(dir, 'creds.json'), 'utf8')).registered === true; } catch { return false; }
};

const readJson = (f, d) => { try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch { return d; } };

function destroy(number, { wipe = false } = {}) {
    const s = sessions.get(number);
    if (s) {
        s.closed = true;
        clearTimeout(s.pairTimer);
        clearTimeout(s.reconnectTimer);
        s.stopSched?.();
        try { s.sock?.ev.removeAllListeners(); s.sock?.end?.(undefined); } catch { }
        sessions.delete(number);
    }
    if (wipe) {
        fs.rmSync(path.join(ROOT, number), { recursive: true, force: true });
        Model?.deleteOne({ _id: number }).catch(() => { });
    }
}

// ─────────────────────────── start one session ───────────────────────────
// opts.pair = true -> pairing code return karanawa
async function connect(session, opts = {}) {
    const { state, saveCreds } = await useMultiFileAuthState(session.dir);
    const { version } = await fetchLatestBaileysVersion().catch(() => ({ version: undefined }));

    const sock = makeWASocket({
        auth: state,
        version,
        logger,
        printQRInTerminal: false,
        browser: Browsers.macOS('Safari'),
        markOnlineOnConnect: false,
        syncFullHistory: false
    });
    session.sock = sock;

    sock.ev.on('creds.update', async () => {
        await saveCreds();
        if (state.creds.registered) backupCreds(session.number, session.dir);
    });

    // contacts -> status audience
    const addAll = (list) => { for (const c of list || []) session.addAudience(c.phoneNumber || c.pn || c.id || c.jid); };
    sock.ev.on('contacts.upsert', addAll);
    sock.ev.on('chats.upsert', addAll);
    sock.ev.on('messaging-history.set', (h) => { addAll(h.contacts); addAll(h.chats); });

    sock.ev.on('connection.update', async ({ connection, lastDisconnect }) => {
        if (session.closed || session.sock !== sock) return;

        if (connection === 'open') {
            session.retries = 0;
            console.log(`✅ ${session.number} connected`);
            if (!session.stopSched) session.stopSched = startScheduler(session);
            if (session.justPaired) {
                session.justPaired = false;
                clearTimeout(session.pairTimer);
                await delay(2500);
                const p = session.settings.prefix || config.PREFIX;
                sock.sendMessage(session.selfJid(), {
                    text: `✅ *${config.BOT_NAME}* connected!\n\nType *${p}menu* to see all commands.\n\n> ${config.FOOTER}`
                }).catch(() => { });
            }
        }

        if (connection === 'close') {
            const code = lastDisconnect?.error?.output?.statusCode;
            if (code === DisconnectReason.loggedOut || code === 401 || code === 403) {
                console.log(`🚪 ${session.number} logged out - session deleted`);
                return destroy(session.number, { wipe: true });
            }
            if (!state.creds.registered && !session.waitingPair) {
                console.log(`⚠️  ${session.number} unpaired + closed`);
                return destroy(session.number, { wipe: true });
            }
            // 515 = restart required (pairing eken passe) -> kelinma reconnect
            session.retries = (session.retries || 0) + 1;
            if (session.retries > 15 && state.creds.registered === false) return destroy(session.number, { wipe: true });
            const wait = code === DisconnectReason.restartRequired ? 500 : Math.min(30000, 2000 * session.retries);
            console.log(`🔄 ${session.number} closed (${code}) - reconnect in ${wait}ms`);
            clearTimeout(session.reconnectTimer);
            session.reconnectTimer = setTimeout(() => {
                if (!session.closed) connect(session).catch((e) => console.error('reconnect:', e.message));
            }, wait);
        }
    });

    sock.ev.on('messages.upsert', async ({ messages }) => {
        for (const msg of messages) {
            try {
                if (!msg.message) continue;
                const jid = msg.key.remoteJid || '';
                if (jid === 'status@broadcast') { await handleStatus(session, msg); continue; }
                if (jid.endsWith('@newsletter') || jid.endsWith('@broadcast')) continue;
                if (jid.endsWith('@s.whatsapp.net')) session.addAudience(jid);

                if (session.seen.has(msg.key.id)) continue;
                session.seen.add(msg.key.id);
                if (session.seen.size > 500) session.seen.delete(session.seen.values().next().value);

                const ts = Number(msg.messageTimestamp?.low ?? msg.messageTimestamp) * 1000;
                if (ts && Date.now() - ts > 120000) continue;          // offline backlog eke palaya commands skip

                await handleCommand(session, msg);
            } catch (e) {
                console.error(`[msg ${session.number}]`, e.message);
            }
        }
    });

    // pairing code
    if (opts.pair && !state.creds.registered) {
        session.waitingPair = true;
        await delay(1500);
        let lastErr;
        for (let i = 0; i < 3; i++) {
            try {
                const code = await sock.requestPairingCode(session.number);
                session.justPaired = true;
                return code;
            } catch (e) { lastErr = e; await sleep(2000 * (i + 1)); }
        }
        throw lastErr || new Error('Pairing code eka ganna baha');
    }
    return null;
}

function newSession(number) {
    const dir = path.join(ROOT, number);
    fs.mkdirSync(dir, { recursive: true });

    const sf = path.join(dir, 'settings.json');
    const settings = { autoView: config.AUTO_STATUS_VIEW, autoLike: config.AUTO_STATUS_LIKE, ...readJson(sf, {}) };
    const audience = new Set(readJson(path.join(dir, 'contacts.json'), []));

    let audTimer = null;
    const session = {
        number, dir, sock: null, settings, audience,
        seen: new Set(), retries: 0, closed: false,
        saveSettings: () => fs.writeFileSync(sf, JSON.stringify(settings)),
        selfJid: () => jidNormalizedUser(session.sock.user.id),
        addAudience: (jid) => {
            jid = String(jid || '');
            if (!/^\d+(?::\d+)?@s\.whatsapp\.net$/.test(jid)) return;
            jid = jid.replace(/:\d+@/, '@');
            if (audience.has(jid) || audience.size >= 5000) return;
            audience.add(jid);
            if (!audTimer) audTimer = setTimeout(() => {
                audTimer = null;
                try { fs.writeFileSync(path.join(dir, 'contacts.json'), JSON.stringify([...audience])); } catch { }
            }, 20000);
        }
    };
    return session;
}

// ─────────────────────────── public API ───────────────────────────
export async function pairNumber(number) {
    number = String(number).replace(/\D/g, '');
    if (number.length < 9 || number.length > 15) throw Object.assign(new Error('Number eka waradi (country code ekka, + nathuwa)'), { status: 400 });

    const old = sessions.get(number);
    if (old && old.sock?.user && isRegistered(old.dir)) throw Object.assign(new Error('Me number eka already linked.'), { status: 409 });
    if (!old && sessions.size >= config.MAX_SESSIONS) throw Object.assign(new Error('Bot limit eka full. Passe try karanna.'), { status: 503 });

    destroy(number, { wipe: true });                // aluth pair ekak - palaya half session clear
    const session = newSession(number);
    sessions.set(number, session);
    try {
        const code = await connect(session, { pair: true });
        // 3 minutes wala link karanne nathnam clean up
        session.pairTimer = setTimeout(() => {
            if (!isRegistered(session.dir)) { console.log(`⌛ ${number} pairing timeout`); destroy(number, { wipe: true }); }
        }, 180000);
        return code;
    } catch (e) {
        destroy(number, { wipe: true });
        throw e;
    }
}

export const stats = () => ({
    total: sessions.size,
    online: [...sessions.values()].filter((s) => s.sock?.user).length
});

export async function bootAll() {
    await initMongo();
    await restoreFromMongo();
    const numbers = fs.readdirSync(ROOT).filter((n) => /^\d+$/.test(n) && isRegistered(path.join(ROOT, n)));
    console.log(`🚀 Restoring ${numbers.length} session(s)`);
    for (const n of numbers) {
        const session = newSession(n);
        sessions.set(n, session);
        connect(session).catch((e) => console.error(`boot ${n}:`, e.message));
        await sleep(2000);
    }
}

export const shutdown = () => { for (const n of [...sessions.keys()]) destroy(n); };
