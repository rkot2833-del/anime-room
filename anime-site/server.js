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
    'User-Agent': 'AnimeSiteRoom/1.0',
    'Accept': 'application/json'
};

function fixPoster(url) {
    if (!url) return '';
    return url.startsWith('http') ? url : SHIKI_HOST + url;
}

app.get('/api/anime', async (req, res) => {
    const search = (req.query.q || '').trim();

    // 1. Основной запрос через Shikimori REST API
    try {
        const restUrl = SHIKI_HOST + ['/api', 'animes'].join('/') +
            '?limit=24&censored=true' +
            (search ? '&search=' + encodeURIComponent(search) : '&order=popularity');
        const r = await fetch(restUrl, { headers: SHIKI_HEADERS });
        if (r.ok) {
            const data = await r.json();
            if (Array.isArray(data) && data.length > 0) {
                return res.json(data.map(a => ({
                    id: a.id,
                    title: a.russian || a.name,
                    poster: fixPoster(a.image && (a.image.original || a.image.preview)),
                    score: a.score || '—',
                    episodes: a.episodes || a.episodes_aired || 12,
                    year: a.aired_on ? String(a.aired_on).slice(0, 4) : ''
                })));
            }
        }
    } catch (e) {}

    // 2. Запасной запрос через Shikimori GraphQL API
    try {
        const safe = search.replace(/"/g, '');
        const gqlQuery = safe
            ? `query { animes(search: "${safe}", limit: 24) { id name russian score episodes airedOn { year } poster { mainUrl } } }`
            : `query { animes(order: popularity, limit: 24) { id name russian score episodes airedOn { year } poster { mainUrl } } }`;
        const gqlUrl = SHIKI_HOST + ['/api', 'graphql'].join('/');
        const r2 = await fetch(gqlUrl, {
            method: 'POST',
            headers: {
                'Content-Type': 'application/json',
                'User-Agent': 'AnimeSiteRoom/1.0'
            },
            body: JSON.stringify({ query: gqlQuery })
        });
        if (r2.ok) {
            const json2 = await r2.json();
            const animes = (json2.data && json2.data.animes) || [];
            if (animes.length > 0) {
                return res.json(animes.map(a => ({
                    id: a.id,
                    title: a.russian || a.name,
                    poster: fixPoster(a.poster && a.poster.mainUrl),
                    score: a.score || '—',
                    episodes: a.episodes || 12,
                    year: a.airedOn && a.airedOn.year ? a.airedOn.year : ''
                })));
            }
        }
    } catch (e2) {}

    return res.json([]);
});

app.get('/api/anime/:id', async (req, res) => {
    const id = String(req.params.id).replace(/[^0-9]/g, '');
    try {
        const restUrl = SHIKI_HOST + ['/api', 'animes', id].join('/');
        const r = await fetch(restUrl, { headers: SHIKI_HEADERS });
        if (!r.ok) return res.status(r.status).json({ error: 'Shikimori вернул код ' + r.status });
        const a = await r.json();

        const titleRu = a.russian || a.name;
        const cleanDesc = (a.description || 'Описание отсутствует.').replace(/\[.*?\]/g, '');

        let episodesList = [];
        try {
            const libSearch = ['https://aniliberty.top', 'api', 'v1', 'app', 'search', 'releases'].join('/');
            const rLib = await fetch(libSearch + '?query=' + encodeURIComponent(titleRu));
            const libData = await rLib.json();
            if (Array.isArray(libData) && libData.length > 0) {
                const libRel = ['https://aniliberty.top', 'api', 'v1', 'anime', 'releases', libData[0].id].join('/');
                const relRes = await fetch(libRel);
                const relData = await relRes.json();
                episodesList = relData.episodes || [];
            }
        } catch (err) {}

        res.json({
            title: titleRu,
            poster: fixPoster(a.image && (a.image.original || a.image.preview)),
            score: a.score || '—',
            episodesCount: a.episodes || a.episodes_aired || 12,
            description: cleanDesc,
            streams: episodesList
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
server.listen(PORT, () => console.log('Сервер запущен на порту ' + PORT));
