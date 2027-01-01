const express = require('express');
const http = require('http');
const { Server } = require('socket.io');
const path = require('path');

const app = express();
app.set('trust proxy', 1); // Render стоит перед сервером
const server = http.createServer(app);
const io = new Server(server);

app.use(express.json({ limit: '10mb' }));
app.use(express.static(path.join(__dirname, 'public')));
app.use('/api/auth', require('./auth')());

const SHIKI_HOST = 'https://shikimori.one';
const SHIKI_HEADERS = {
    'User-Agent': 'AniromApp/1.0',
    'Accept': 'application/json'
};
const LIB_HOST = 'https://aniliberty.top';
const LIB_HEADERS = {
    'User-Agent': 'Mozilla/5.0 AniromApp/1.0',
    'Accept': 'application/json'
};

const STATUS_MAP = { released: 'Вышло', ongoing: 'Онгоинг', anons: 'Анонс' };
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

function norm(str) {
    return String(str || '')
        .toLowerCase()
        .replace(/ё/g, 'е')
        .replace(/[^a-zа-я0-9]+/gi, ' ')
        .trim();
}

function getItemKind(item) {
    const raw = (item.type && (item.type.value || item.type.string || item.type.full_string)) || '';
    const s = String(raw).toLowerCase();
    if (s.includes('movie') || s.includes('фильм')) return 'movie';
    if (s.includes('tv') || s.includes('тв')) return 'tv';
    if (s.includes('ova')) return 'ova';
    if (s.includes('ona')) return 'ona';
    if (s.includes('special') || s.includes('спешл')) return 'special';
    return '';
}

function getItemEpisodes(item) {
    if (typeof item.episodes_total === 'number' && item.episodes_total > 0) return item.episodes_total;
    if (item.type && typeof item.type.episodes === 'number' && item.type.episodes > 0) return item.type.episodes;
    if (Array.isArray(item.episodes) && item.episodes.length > 0) return item.episodes.length;
    return 0;
}

function pickBest(list, queries, meta) {
    const normQueries = queries.map(norm).filter(q => q.length >= 2);
    if (normQueries.length === 0) return null;
    const targetYear = meta && meta.year ? String(meta.year) : '';
    const targetKind = meta && meta.kind ? String(meta.kind) : '';
    const targetEps = Number((meta && meta.episodes) || 0);
    let best = null;
    let bestScore = 0;

    for (const item of list) {
        const itemKind = getItemKind(item);
        const itemEps = getItemEpisodes(item);

        if (targetKind === 'movie' && itemEps > 2) continue;
        if (targetKind && targetKind !== 'movie' && itemKind === 'movie') continue;
        if (targetEps >= 4 && itemEps === 1) continue;

        const names = [
            item.name && item.name.main,
            item.name && item.name.english,
            item.names && item.names.ru,
            item.names && item.names.en
        ].map(norm).filter(Boolean);

        let score = 0;
        for (const n of names) {
            const nWords = n.split(' ').filter(Boolean);
            for (const q of normQueries) {
                const qWords = q.split(' ').filter(Boolean);
                if (n === q) {
                    score = Math.max(score, 120);
                } else {
                    const matched = qWords.filter(w => nWords.includes(w)).length;
                    const ratio = matched / Math.max(qWords.length, nWords.length);
                    if (ratio >= 0.75) {
                        score = Math.max(score, Math.round(ratio * 100));
                    }
                }
            }
        }

        if (score >= 70) {
            const itemYear = String(item.year || (item.season && item.season.year) || '');
            if (targetYear && itemYear === targetYear) score += 20;
            else if (targetYear && itemYear && Math.abs(Number(itemYear) - Number(targetYear)) >= 2) score -= 25;
            if (targetKind && itemKind === targetKind) score += 15;
            if (score > bestScore) {
                bestScore = score;
                best = item;
            }
        }
    }
    return best;
}
async function fetchFromAnilibertyV1(queries, meta) {
    for (const q of queries) {
        if (!q) continue;
        try {
            const sUrl = LIB_HOST + ['/api', 'v1', 'app', 'search', 'releases'].join('/') +
                '?query=' + encodeURIComponent(q);
            const r = await fetch(sUrl, { headers: LIB_HEADERS });
            if (!r.ok) continue;
            const raw = await r.json();
            const list = Array.isArray(raw) ? raw : (Array.isArray(raw.data) ? raw.data : []);
            if (list.length === 0) continue;

            const chosen = pickBest(list.slice(0, 12), queries, meta);
            if (!chosen) continue;
            const key = chosen.alias || chosen.id;
            if (!key) continue;

            const relUrl = LIB_HOST + ['/api', 'v1', 'anime', 'releases', key].join('/');
            const relRes = await fetch(relUrl, { headers: LIB_HEADERS });
            if (!relRes.ok) continue;
            const relData = await relRes.json();
            const eps = Array.isArray(relData.episodes) ? relData.episodes : [];
            if (meta && meta.episodes >= 4 && eps.length <= 1) continue;
            if (eps.length > 0) {
                return eps.map((ep, i) => ({
                    number: ep.ordinal || (i + 1),
                    name: ep.name || '',
                    hls_1080: ep.hls_1080 || '',
                    hls_720: ep.hls_720 || '',
                    hls_480: ep.hls_480 || '',
                    opening: ep.opening || null,
                    ending: ep.ending || null
                }));
            }
        } catch (e) {}
    }
    return [];
}

async function fetchFromAnilibriaV3(queries, meta) {
    for (const q of queries) {
        if (!q) continue;
        try {
            const sUrl = 'https://anilibria.tv' + ['/v3', 'title', 'search'].join('/') +
                '?limit=12&search=' + encodeURIComponent(q);
            const r = await fetch(sUrl, { headers: LIB_HEADERS });
            if (!r.ok) continue;
            const data = await r.json();
            const list = Array.isArray(data.list) ? data.list : [];
            if (list.length === 0) continue;

            const chosen = pickBest(list, queries, meta);
            if (!chosen) continue;
            const playerObj = chosen.player || {};
            const host = playerObj.host || 'cache.libria.fun';
            const epMap = playerObj.list || {};
            const keys = Object.keys(epMap).sort((a, b) => Number(a) - Number(b));
            if (meta && meta.episodes >= 4 && keys.length <= 1) continue;
            if (keys.length > 0) {
                return keys.map(k => {
                    const ep = epMap[k];
                    const hls = ep.hls || {};
                    const full = (p) => (p ? (p.startsWith('http') ? p : 'https://' + host + p) : '');
                    return {
                        number: ep.episode || Number(k),
                        name: ep.name || '',
                        hls_1080: full(hls.fhd),
                        hls_720: full(hls.hd),
                        hls_480: full(hls.sd),
                        opening: null,
                        ending: null
                    };
                });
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
                    if (Array.isArray(item.roles) && item.roles.includes('Main')) mainCharacters.push(ch);
                    else if (Array.isArray(item.roles) && item.roles.includes('Supporting')) supportingCharacters.push(ch);
                }
            }
        }

        const titleRu = a.russian || a.name;
        const year = a.aired_on ? String(a.aired_on).slice(0, 4) : '';
        const episodesCount = a.episodes || a.episodes_aired || 0;
        const meta = { year: year, kind: a.kind || '', episodes: episodesCount };
        const englishTitles = Array.isArray(a.english) ? a.english.filter(Boolean) : [];
        const queryList = [titleRu, a.name, ...englishTitles];
        const genres = Array.isArray(a.genres) ? a.genres.map(g => g.russian || g.name) : [];
        const cleanDesc = (a.description || 'Описание отсутствует.').replace(/\[.*?\]/g, '');
        let streams = await fetchFromAnilibertyV1(queryList, meta);
        if (streams.length === 0) streams = await fetchFromAnilibriaV3(queryList, meta);

        res.json({
            title: titleRu,
            origTitle: a.name || '',
            poster: fixUrl(SHIKI_HOST, a.image && (a.image.original || a.image.preview)),
            score: a.score || '—',
            status: STATUS_MAP[a.status] || 'Неизвестно',
            statusRaw: a.status || '',
            kind: KIND_MAP[a.kind] || '',
            year: year,
            episodesCount: episodesCount,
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

// Что сейчас смотрят в каждой комнате
const rooms = new Map();

function currentState(room) {
    const s = rooms.get(room);
    if (!s) return null;
    const passed = s.playing ? (Date.now() - s.updatedAt) / 1000 : 0;
    return { animeId: s.animeId, ep: s.ep, time: s.time + passed, playing: s.playing };
}

function saveState(data) {
    rooms.set(data.room, {
        animeId: data.animeId,
        ep: data.ep,
        time: Number(data.time) || 0,
        playing: !!data.playing,
        updatedAt: Date.now()
    });
}

io.on('connection', (socket) => {
    socket.on('join-room', (roomId) => {
        for (const r of socket.rooms) if (r !== socket.id && r !== roomId) socket.leave(r);
        socket.join(roomId);
        const state = currentState(roomId);
        if (state) socket.emit('room-state', state);
        else socket.emit('room-empty');
    });
    socket.on('request-state', (roomId) => {
        const state = currentState(roomId);
        if (state) socket.emit('room-state', state);
    });
    socket.on('video-select', (data) => {
        saveState(data);
        socket.to(data.room).emit('room-state', currentState(data.room));
    });
    socket.on('video-action', (data) => {
        saveState({ ...data, playing: data.type === 'seek' ? data.playing : data.type === 'play' });
        socket.to(data.room).emit('video-action', data);
    });
    socket.on('chat-message', (data) => socket.to(data.room).emit('chat-message', data));
});

// Забываем комнаты, из которых все вышли
io.of('/').adapter.on('delete-room', (room) => rooms.delete(room));

const PORT = process.env.PORT || 3000;
server.listen(PORT, () => console.log('anirom запущен на порту ' + PORT));
