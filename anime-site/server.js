const express = require('express');
const http = require('http');
const { Server } = require('socket.io');
const path = require('path');

const app = express();
const server = http.createServer(app);
const io = new Server(server);

app.use(express.json({ limit: '10mb' }));
app.use(express.static(path.join(__dirname, 'public')));

const SHIKI_HOST = 'https://shikimori.one';
const SHIKI_HEADERS = {
    'User-Agent': 'AniromApp/1.0',
    'Accept': 'application/json'
};
const LIB_HOST = 'https://aniliberty.top';

const STATUS_MAP = {
    released: 'Вышло',
    ongoing: 'Онгоинг',
    anons: 'Анонс'
};

const KIND_MAP = {
    tv: 'ТВ-сериал',
    movie: 'Фильм',
    ova: 'OVA',
    ona: 'ONA',
    special: 'Спешл',
    tv_special: 'ТВ-спешл'
};

function fixUrl(host, url) {
    if (!url) return '';
    return url.startsWith('http') ? url : host + url;
}

async function fetchLibEpisodes(queries) {
    for (const q of queries) {
        if (!q) continue;
        try {
            const sUrl = LIB_HOST + ['/api', 'v1', 'app', 'search', 'releases'].join('/') + '?query=' + encodeURIComponent(q);
            const r = await fetch(sUrl, { headers: { 'Accept': 'application/json' } });
            if (!r.ok) continue;
            const list = await r.json();
            if (!Array.isArray(list) || list.length === 0) continue;

            const first = list[0];
            const key = first.alias || first.id;
            const relUrl = LIB_HOST + ['/api', 'v1', 'anime', 'releases', key].join('/');
            const relRes = await fetch(relUrl, { headers: { 'Accept': 'application/json' } });
            if (!relRes.ok) continue;
            const relData = await relRes.json();
            const eps = Array.isArray(relData.episodes) ? relData.episodes : [];
            if (eps.length > 0) {
                return eps.map((ep, i) => ({
                    number: ep.ordinal || (i + 1),
                    name: ep.name || '',
                    hls_1080: ep.hls_1080 || '',
                    hls_720: ep.hls_720 || '',
                    hls_480: ep.hls_480 || ''
                }));
            }
        } catch (e) {}
    }
    return [];
}

app.get('/api/anime', async (req, res) => {
    const search = (req.query.q || '').trim();
    try {
        const restUrl = SHIKI_HOST + ['/api', 'animes'].join('/') +
            '?limit=24&censored=true' +
            (search ? '&search=' + encodeURIComponent(search) : '&order=popularity');
        const r = await fetch(restUrl, { headers: SHIKI_HEADERS });
        if (!r.ok) return res.json([]);
        const data = await r.json();
        if (!Array.isArray(data)) return res.json([]);

        res.json(data.map(a => ({
            id: a.id,
            title: a.russian || a.name,
            poster: fixUrl(SHIKI_HOST, a.image && (a.image.original || a.image.preview)),
            score: a.score || '—',
            status: STATUS_MAP[a.status] || 'Неизвестно',
            statusRaw: a.status || '',
            episodes: a.episodes || a.episodes_aired || '?',
            year: a.aired_on ? String(a.aired_on).slice(0, 4) : ''
        })));
    } catch (e) {
        res.status(500).json({ error: 'Ошибка загрузки каталога' });
    }
});

app.get('/api/anime/:id', async (req, res) => {
    const id = String(req.params.id).replace(/[^0-9]/g, '');
    try {
        const animeUrl = SHIKI_HOST + ['/api', 'animes', id].join('/');
        const rolesUrl = SHIKI_HOST + ['/api', 'animes', id, 'roles'].join('/');

        const [rAnime, rRoles] = await Promise.all([
            fetch(animeUrl, { headers: SHIKI_HEADERS }),
            fetch(rolesUrl, { headers: SHIKI_HEADERS }).catch(() => null)
        ]);

        if (!rAnime.ok) return res.status(rAnime.status).json({ error: 'Тайтл не найден' });
        const a = await rAnime.json();

        const mainCharacters = [];
        const supportingCharacters = [];
        if (rRoles && rRoles.ok) {
            const roles = await rRoles.json();
            if (Array.isArray(roles)) {
                for (const item of roles) {
                    if (!item.character) continue;
                    const ch = {
                        name: item.character.russian || item.character.name,
                        image: fixUrl(SHIKI_HOST, item.character.image && (item.character.image.original || item.character.image.preview))
                    };
                    if (Array.isArray(item.roles) && item.roles.includes('Main')) {
                        mainCharacters.push(ch);
                    } else if (Array.isArray(item.roles) && item.roles.includes('Supporting')) {
                        supportingCharacters.push(ch);
                    }
                }
            }
        }

        const titleRu = a.russian || a.name;
        const genres = Array.isArray(a.genres) ? a.genres.map(g => g.russian || g.name) : [];
        const cleanDesc = (a.description || 'Описание отсутствует.').replace(/\[.*?\]/g, '');
        const streams = await fetchLibEpisodes([titleRu, a.name]);

        res.json({
            title: titleRu,
            origTitle: a.name || '',
            poster: fixUrl(SHIKI_HOST, a.image && (a.image.original || a.image.preview)),
            score: a.score || '—',
            status: STATUS_MAP[a.status] || 'Неизвестно',
            statusRaw: a.status || '',
            kind: KIND_MAP[a.kind] || '',
            year: a.aired_on ? String(a.aired_on).slice(0, 4) : '',
            episodesCount: a.episodes || a.episodes_aired || 0,
            genres: genres,
            description: cleanDesc,
            mainCharacters: mainCharacters.slice(0, 12),
            supportingCharacters: supportingCharacters.slice(0, 16),
            streams: streams
        });
    } catch (e) {
        res.status(500).json({ error: 'Ошибка загрузки тайтла' });
    }
});

io.on('connection', (socket) => {
    socket.on('join-room', (roomId) => socket.join(roomId));
    socket.on('video-action', (data) => socket.to(data.room).emit('video-action', data));
    socket.on('chat-message', (data) => io.to(data.room).emit('chat-message', data));
});

const PORT = process.env.PORT || 3000;
server.listen(PORT, () => console.log('anirom запущен на порту ' + PORT));
