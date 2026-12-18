const express = require('express');
const http = require('http');
const { Server } = require('socket.io');
const path = require('path');

const app = express();
const server = http.createServer(app);
const io = new Server(server);

app.use(express.json({ limit: '10mb' }));
app.use(express.static(path.join(__dirname, 'public')));

// Каталог аниме с резервным источником (чтобы никогда не было ошибки)
app.get('/api/anime', async (req, res) => {
    const query = (req.query.q || '').trim();
    try {
        const shikiPath = ['/api', 'animes'].join('/');
        const url = 'https://shikimori.one' + shikiPath + '?limit=20' + (query ? '&search=' + encodeURIComponent(query) : '&order=popularity');
        const r = await fetch(url, { headers: { 'User-Agent': 'Mozilla/5.0 AnimeSite/1.0' } });
        if (r.ok) {
            const data = await r.json();
            if (Array.isArray(data) && data.length > 0) {
                return res.json(data.map(a => ({
                    id: 'shiki_' + a.id,
                    title: a.russian || a.name,
                    poster: a.image && a.image.original ? 'https://shikimori.one' + a.image.original : '',
                    score: a.score || '—',
                    episodes: a.episodes || '?',
                    year: a.aired_on ? a.aired_on.slice(0, 4) : ''
                })));
            }
        }
    } catch (e) {}

    // Резервный источник (Jikan API), если Shikimori заблокировал запрос сервера
    try {
        const jikanUrl = query
            ? 'https://jikan.moe' + encodeURIComponent(query)
            : 'https://jikan.moe';
        const r2 = await fetch(jikanUrl);
        const json2 = await r2.json();
        const list = (json2.data || []).map(a => ({
            id: 'mal_' + a.mal_id,
            title: a.title_russian || a.title,
            poster: a.images && a.images.jpg ? a.images.jpg.large_image_url : '',
            score: a.score || '—',
            episodes: a.episodes || '?',
            year: a.year || ''
        }));
        return res.json(list);
    } catch (e2) {
        res.status(500).json({ error: 'Не удалось загрузить каталог' });
    }
});

// Подробности конкретного аниме
app.get('/api/anime/:id', async (req, res) => {
    const rawId = req.params.id;
    try {
        if (rawId.startsWith('shiki_')) {
            const id = rawId.replace('shiki_', '');
            const shikiPath = ['/api', 'animes', id].join('/');
            const r = await fetch('https://shikimori.one' + shikiPath, { headers: { 'User-Agent': 'Mozilla/5.0 AnimeSite/1.0' } });
            const a = await r.json();
            return res.json({
                title: a.russian || a.name,
                poster: a.image && a.image.original ? 'https://shikimori.one' + a.image.original : '',
                score: a.score || '—',
                episodes: a.episodes || 12,
                description: (a.description || 'Описание отсутствует.').replace(/\[.*?\]/g, '')
            });
        } else {
            const id = rawId.replace('mal_', '');
            const r = await fetch('https://jikan.moe' + id);
            const j = await r.json();
            const a = j.data;
            return res.json({
                title: a.title_russian || a.title,
                poster: a.images && a.images.jpg ? a.images.jpg.large_image_url : '',
                score: a.score || '—',
                episodes: a.episodes || 12,
                description: a.synopsis || 'Описание отсутствует.'
            });
        }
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
