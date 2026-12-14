const express = require('express');
const http = require('http');
const { Server } = require('socket.io');
const path = require('path');

const app = express();
const server = http.createServer(app);
const io = new Server(server);

app.use(express.static(path.join(__dirname, 'public')));

// Прокси-поиск через актуальное API AniLiberty (обходит блокировки браузера)
app.get('/api/search', async (req, res) => {
    try {
        const q = encodeURIComponent(req.query.q || '');
        const response = await fetch(`https://aniliberty.top{q}`);
        const data = await response.json();
        res.json(data);
    } catch (err) {
        res.status(500).json({ error: 'Ошибка запроса к базе' });
    }
});

// Получение списка серий выбранного аниме
app.get('/api/release/:id', async (req, res) => {
    try {
        const response = await fetch(`https://aniliberty.top{req.params.id}`);
        const data = await response.json();
        res.json(data);
    } catch (err) {
        res.status(500).json({ error: 'Ошибка загрузки серий' });
    }
});

io.on('connection', (socket) => {
    socket.on('join-room', (roomId) => socket.join(roomId));
    socket.on('video-action', (data) => socket.to(data.room).emit('video-action', data));
    socket.on('chat-message', (data) => io.to(data.room).emit('chat-message', data));
});

const PORT = process.env.PORT || 3000;
server.listen(PORT, () => console.log(`Сервер запущен на порту ${PORT}`));
