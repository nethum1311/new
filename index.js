// 🌐 Web server (pair page + health check) + bot boot
import express from 'express';
import axios from 'axios';
import path from 'path';
import { fileURLToPath } from 'url';
import { EventEmitter } from 'events';
import config from './config.js';
import { bootAll, pairNumber, stats, shutdown } from './bot.js';

EventEmitter.defaultMaxListeners = 500;
const __dir = path.dirname(fileURLToPath(import.meta.url));
const app = express();

app.disable('x-powered-by');
app.set('trust proxy', 1);
app.use(express.json({ limit: '10kb' }));

// 💓 UptimeRobot / Render health check - me URL ekata ping karanna
app.get(['/health', '/ping'], (req, res) => res.json({ ok: true, bot: config.BOT_NAME, uptime: Math.floor(process.uptime()), ...stats() }));

app.get('/api/stats', (req, res) => res.json({ name: config.BOT_NAME, ...stats(), max: config.MAX_SESSIONS }));

// 🔗 Pair code - IP ekakata minute ekakata 5k
const hits = new Map();
app.post('/api/pair', async (req, res) => {
    const now = Date.now();
    const arr = (hits.get(req.ip) || []).filter((t) => now - t < 60000);
    if (arr.length >= 5) return res.status(429).json({ error: 'Godak requests. Poddak inna.' });
    arr.push(now);
    hits.set(req.ip, arr);

    try {
        const code = await pairNumber(req.body?.number);
        res.json({ code: String(code).replace(/(.{4})(.{4})/, '$1-$2') });
    } catch (e) {
        res.status(e.status || 500).json({ error: e.message || 'Pair karanna baha' });
    }
});
setInterval(() => { const now = Date.now(); for (const [ip, a] of hits) if (!a.some((t) => now - t < 60000)) hits.delete(ip); }, 300000).unref();

app.get(['/', '/pair'], (req, res) => res.sendFile(path.join(__dir, 'public', 'index.html')));
app.use((req, res) => res.status(404).json({ error: 'Not found' }));

const server = app.listen(config.PORT, () => {
    console.log(`🌐 ${config.BOT_NAME} web on :${config.PORT}`);
    bootAll().catch((e) => console.error('bootAll:', e));
});

// Render free eke sleep wenna epa - self ping (UptimeRobot ekath ekka)
if (config.SELF_URL) {
    setInterval(() => axios.get(`${config.SELF_URL.replace(/\/$/, '')}/health`, { timeout: 10000 }).catch(() => { }), 10 * 60 * 1000).unref();
}

// crash wenna epa
process.on('uncaughtException', (e) => console.error('uncaughtException:', e));
process.on('unhandledRejection', (e) => console.error('unhandledRejection:', e));
for (const sig of ['SIGTERM', 'SIGINT']) process.on(sig, () => { shutdown(); server.close(() => process.exit(0)); setTimeout(() => process.exit(0), 3000).unref(); });
