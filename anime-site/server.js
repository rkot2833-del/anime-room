const express = require('express');
const http = require('http');
const { Server } = require('socket.io');
const path = require('path');

const app = express();
const server = http.createServer(app);
const io = new Server(server);

app.use(express.json());
app.use(express.static(path.join(__dirname, 'public')));

const users = new Map();

app.post('/api/register', (req, res) => {
    const { username, password, avatar } = req.body;
    if (!username || !password) return res.status(400).json({ error: 'Заполните все поля' });
    if (users.has(username.toLowerCase())) return res.status(400).json({ error: 'Ник уже занят' });
    const user = { username, password, avatar: avatar || '😎' };
    users.set(username.toLowerCase(), user);
    res.json({ username: user.username, avatar: user.avatar });
});

app.post('/api/login', (req, res) => {
    const { username, password } = req.body;
    const user = users.get((username || '').toLowerCase());
    if (!user || user.password !== password) {
        return res.status(401).json({ error: 'Неверный логин или пароль' });
    }
    res.json({ username: user.username, avatar: user.avatar });
});

app.get('/api/anime', async (req, res) => {
    try {
        const base = 'https://shikimori.one';
        const q = req.query.q ? '&search=' + encodeURIComponent(req.query.q) : '&order=popularity';
        const response = await fetch(base + q, {
            headers: { 'User-Agent': 'AnimeSiteApp/1.0' }
        });
        const data = await response.json();
        res.json(data);
    } catch (err) {
        res.status(500).json({ error: 'Ошибка загрузки каталога' });
    }
});

app.get('/api/anime/:id', async (req, res) => {
    try {
        const url = 'https://shikimori.one' + req.params.id;
        const response = await fetch(url, {
            headers: { 'User-Agent': 'AnimeSiteApp/1.0' }
        });
        const data = await response.json();
        res.json(data);
    } catch (err) {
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
