// Аккаунты: регистрация, вход и профиль. Данные лежат в Postgres (переменная DATABASE_URL).
const express = require('express');
const crypto = require('crypto');
const bcrypt = require('bcryptjs');
const { Pool } = require('pg');

module.exports = function (pool) {
    if (!pool && process.env.DATABASE_URL) pool = new Pool({ connectionString: process.env.DATABASE_URL });
    if (pool && pool.on) pool.on('error', (e) => console.error('База данных:', e.message));
    const router = express.Router();

    let ready = null;
    function init() {
        if (!ready) ready = (async () => {
            await pool.query(`CREATE TABLE IF NOT EXISTS users (
                id SERIAL PRIMARY KEY,
                username TEXT NOT NULL,
                username_key TEXT NOT NULL UNIQUE,
                email TEXT NOT NULL UNIQUE,
                password_hash TEXT NOT NULL,
                avatar TEXT NOT NULL DEFAULT '',
                bio TEXT NOT NULL DEFAULT '',
                watch_seconds INTEGER NOT NULL DEFAULT 0,
                episodes_watched INTEGER NOT NULL DEFAULT 0)`);
            await pool.query(`CREATE TABLE IF NOT EXISTS sessions (
                token_hash TEXT PRIMARY KEY,
                user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
                expires_at TIMESTAMPTZ NOT NULL)`);
        })().catch((e) => { ready = null; throw e; });
        return ready;
    }

    const fail = (res, code, error) => res.status(code).json({ error });
    const sha = (t) => crypto.createHash('sha256').update(t).digest('hex');
    const text = (v) => (typeof v === 'string' ? v.trim() : '');
    const publicUser = (u) => ({
        username: u.username, email: u.email, avatar: u.avatar, bio: u.bio,
        watchSeconds: u.watch_seconds, episodesWatched: u.episodes_watched
    });
    const nameError = (n) => /^[\p{L}\p{N}_ .-]{2,30}$/u.test(n) ? '' : 'Ник: от 2 до 30 букв, цифр, пробелов или _ . -';
    const emailError = (e) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(e) && e.length <= 200 ? '' : 'Проверьте адрес почты';

    // Ловим ошибки базы, чтобы сайт не падал
    const safe = (fn) => async (req, res) => {
        if (!pool) return fail(res, 503, 'Аккаунты пока не настроены: нет DATABASE_URL');
        try { await init(); await fn(req, res); }
        catch (e) {
            if (e.code === '23505') return fail(res, 409, 'Такой ник или почта уже заняты');
            console.error(e.message);
            fail(res, 500, 'Ошибка базы данных');
        }
    };

    // Не больше 20 попыток входа за 10 минут с одного адреса
    const attempts = new Map();
    setInterval(() => attempts.clear(), 10 * 60 * 1000).unref();
    function limit(req, res, next) {
        const n = (attempts.get(req.ip) || 0) + 1;
        attempts.set(req.ip, n);
        if (n > 20) return fail(res, 429, 'Слишком много попыток, подождите 10 минут');
        next();
    }

    async function startSession(res, user) {
        const token = crypto.randomBytes(32).toString('hex');
        await pool.query("INSERT INTO sessions (token_hash, user_id, expires_at) VALUES ($1, $2, $3)",
            [sha(token), user.id, new Date(Date.now() + 30 * 24 * 3600 * 1000)]);
        res.json({ token, user: publicUser(user) });
    }

    const tokenOf = (req) => String(req.headers.authorization || '').replace(/^Bearer /, '');
    const withUser = (fn) => safe(async (req, res) => {
        const r = await pool.query(
            'SELECT u.* FROM sessions s JOIN users u ON u.id = s.user_id WHERE s.token_hash = $1 AND s.expires_at > $2',
            [sha(tokenOf(req)), new Date()]);
        if (!r.rows[0]) return fail(res, 401, 'Войдите в аккаунт заново');
        await fn(req, res, r.rows[0]);
    });

    router.post('/register', limit, safe(async (req, res) => {
        const username = text(req.body.username), email = text(req.body.email).toLowerCase();
        const password = typeof req.body.password === 'string' ? req.body.password : '';
        const error = nameError(username) || emailError(email) ||
            (password.length < 8 || Buffer.byteLength(password) > 72 ? 'Пароль: не меньше 8 символов и не слишком длинный' : '');
        if (error) return fail(res, 400, error);
        const hash = await bcrypt.hash(password, 10);
        const r = await pool.query(
            'INSERT INTO users (username, username_key, email, password_hash) VALUES ($1, $2, $3, $4) RETURNING *',
            [username, username.toLowerCase(), email, hash]);
        await startSession(res, r.rows[0]);
    }));

    router.post('/login', limit, safe(async (req, res) => {
        const login = text(req.body.login).toLowerCase();
        const password = typeof req.body.password === 'string' ? req.body.password : '';
        const r = await pool.query('SELECT * FROM users WHERE username_key = $1 OR email = $1', [login]);
        const user = r.rows[0];
        if (!user || !(await bcrypt.compare(password, user.password_hash))) return fail(res, 401, 'Неверный ник, почта или пароль');
        await startSession(res, user);
    }));

    router.post('/logout', safe(async (req, res) => {
        await pool.query('DELETE FROM sessions WHERE token_hash = $1', [sha(tokenOf(req))]);
        res.json({ ok: true });
    }));

    router.get('/me', withUser(async (req, res, user) => res.json({ user: publicUser(user) })));

    router.post('/profile', withUser(async (req, res, user) => {
        const has = (k) => typeof req.body[k] === 'string';
        const username = has('username') ? text(req.body.username) : user.username;
        const email = has('email') ? text(req.body.email).toLowerCase() : user.email;
        const bio = has('bio') ? text(req.body.bio).slice(0, 500) : user.bio;
        const avatar = has('avatar') ? req.body.avatar : user.avatar;
        const error = nameError(username) || emailError(email) ||
            (has('avatar') && !(avatar.length <= 200000 && /^data:image\/(jpeg|png);base64,[A-Za-z0-9+/=]+$/.test(avatar)) ? 'Не получилось сохранить картинку' : '');
        if (error) return fail(res, 400, error);
        const r = await pool.query(
            'UPDATE users SET username = $1, username_key = $2, email = $3, bio = $4, avatar = $5 WHERE id = $6 RETURNING *',
            [username, username.toLowerCase(), email, bio, avatar, user.id]);
        res.json({ user: publicUser(r.rows[0]) });
    }));

    router.post('/stats', withUser(async (req, res, user) => {
        const add = (v, max) => Math.min(max, Math.max(0, Math.floor(Number(v) || 0)));
        await pool.query('UPDATE users SET watch_seconds = watch_seconds + $1, episodes_watched = episodes_watched + $2 WHERE id = $3',
            [add(req.body.seconds, 30), add(req.body.episodes, 1), user.id]);
        res.json({ ok: true });
    }));

    return router;
};
