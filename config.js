import 'dotenv/config';

const nums = (s) => String(s || '').split(',').map((x) => x.replace(/\D/g, '')).filter(Boolean);
const flag = (v, d = 'true') => String(v ?? d).toLowerCase() !== 'false';

export default {
    BOT_NAME: process.env.BOT_NAME || 'Tech Arcade Sautio Bot',
    FOOTER: process.env.FOOTER || '© Tech Arcade Sautio Bot',
    PREFIX: process.env.PREFIX || '.',
    PORT: Number(process.env.PORT) || 8000,
    OWNER_NUMBERS: nums(process.env.OWNER_NUMBERS),
    MODE: (process.env.MODE || 'private').toLowerCase(),   // private | public
    MAX_SESSIONS: Number(process.env.MAX_SESSIONS) || 20,
    SESSION_DIR: process.env.SESSION_DIR || './data/sessions',
    MONGO_URI: process.env.MONGO_URI || '',
    SELF_URL: process.env.SELF_URL || process.env.RENDER_EXTERNAL_URL || '',
    LOGO_URL: process.env.LOGO_URL || '',

    // Status defaults (har number ekakatama .autoview / .autolike walin wenas karanna puluwan)
    AUTO_STATUS_VIEW: flag(process.env.AUTO_STATUS_VIEW),
    AUTO_STATUS_LIKE: flag(process.env.AUTO_STATUS_LIKE),
    LIKE_EMOJIS: ['❤️', '🔥', '😍', '👍', '😂', '💕', '🎉', '✨'],

    // 📱 Social links - .env eken ho methana wenas karanna. Nathi ewa menu eke penne na.
    SOCIALS: [
        { icon: '📢', name: 'WhatsApp Channel', url: process.env.CHANNEL_URL || 'https://whatsapp.com/channel/your-channel-id' },
        { icon: '👥', name: 'WhatsApp Group', url: process.env.GROUP_URL || 'https://chat.whatsapp.com/your-group-link' },
        { icon: '▶️', name: 'YouTube', url: process.env.YOUTUBE_URL || 'https://youtube.com/@your-channel' },
        { icon: '🎵', name: 'TikTok', url: process.env.TIKTOK_URL || 'https://tiktok.com/@your-account' },
        { icon: '📘', name: 'Facebook', url: process.env.FACEBOOK_URL || 'https://facebook.com/your-page' },
        { icon: '📸', name: 'Instagram', url: process.env.INSTAGRAM_URL || '' },
        { icon: '💻', name: 'GitHub', url: process.env.GITHUB_URL || '' }
    ].filter((s) => s.url)
};
