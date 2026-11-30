# Tech Arcade Sautio Bot

Simple WhatsApp bot + pair web, Render ekata host karanna hadapu ekak.

## Files
| File | Wada |
|---|---|
| `index.js` | Web server, `/` pair page, `/health` (UptimeRobot), `/api/pair` |
| `bot.js` | Pairing, connect/reconnect, session restore, MongoDB backup |
| `commands.js` | Okkoma commands + status scheduler + auto view/like |
| `config.js` | Bot name, prefix, **social links**, defaults |
| `public/index.html` | Pair web page |

## Commands (prefix `.`)
`.menu` `.alive` `.ping` `.social` `.owner` · `.saudio` (`.saudio ptt`) · `.vv` (`.vv me`) · `.dp` ·
`.schedule` `.schedlist` `.schedcancel` · `.autoview on/off` `.autolike on/off`

## Render eke deploy
1. Me folder eka GitHub repo ekakata danna.
2. Render -> New -> Web Service -> repo eka. Build: `npm install`, Start: `node index.js` (render.yaml eken auto).
3. Environment: `OWNER_NUMBERS`, social links, (optional) `MONGO_URI`.
4. UptimeRobot -> HTTP monitor -> `https://<app>.onrender.com/health` (5 min).
5. `https://<app>.onrender.com` -> number eka dala pair code eka gannna.

> Render free eke disk eka redeploy / restart wedi clear wenawa. Session ekak nathi nowenna `MONGO_URI` (free MongoDB Atlas) danna.
