const express = require('express');
const http = require('http');
const { Server } = require('socket.io');
const path = require('path');

const app = express();
const server = http.createServer(app);
const io = new Server(server);

app.use(express.json({ limit: '10mb' }));
app.use(express.static(path.join(__dirname, 'public')));

// Каталог популярных аниме и поиск (Jikan / MyAnimeList API — работает стабильно без блокировок)
app.get('/api/anime', async (req, res) => {
    const query = (req.query.q || '').trim();
    try {
        const url = query
            ? 'https://jikan.moe' + encodeURIComponent(query)
            : 'https://jikan.moe';
        const r = await fetch(url);
        const json = await r.json();
        const list = (json.data || []).map(a => ({
            id: a.mal_id,
            title: a.title_russian || a.title,
            origTitle: a.title,
            poster: a.images && a.images.jpg ? a.images.jpg.large_image_url : '',
            score: a.score || '—',
            episodes: a.episodes || 12,
            year: a.year || ''
        }));
        res.json(list);
    } catch (e) {
        res.status(500).json({ error: 'Ошибка загрузки каталога' });
    }
});

// Подробности аниме + автоматический поиск серий в базе AniLiberty
app.get('/api/anime/:id', async (req, res) => {
    try {
        const r = await fetch('https://jikan.moe' + req.params.id);
        const j = await r.json();
        const a = j.data;
        const titleRu = a.title_russian || a.title;

        // Ищем это аниме на AniLiberty для получения реальных видеосерий
        let episodesList = [];
        try {
            const searchQ = encodeURIComponent(titleRu);
            const rLib = await fetch('https://aniliberty.top' + searchQ);
            const libData = await rLib.json();
            if (Array.isArray(libData) && libData.length > 0) {
                const relRes = await fetch('https://aniliberty.top' + libData[0].id);
                const relData = await relRes.json();
                episodesList = relData.episodes || [];
            }
        } catch (err) {}

        res.json({
            title: titleRu,
            poster: a.images && a.images.jpg ? a.images.jpg.large_image_url : '',
            score: a.score || '—',
            episodesCount: a.episodes || 12,
            description: a.synopsis || 'Описание отсутствует.',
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
