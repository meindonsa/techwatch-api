import { describe, it, expect } from 'vitest'
import { Hono } from 'hono'
import {ssrfMiddleware} from "../middlewares/ssrf.middleware.js";

const app = new Hono()
app.use('*', ssrfMiddleware)
app.post('/', (c) => c.json({ ok: true }))

describe('ssrfMiddleware', () => {
    it('bloque localhost', async () => {
        const res = await app.request('/', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify('http://localhost:8080'),
        })
        expect(res.status).toBe(403)
    })

    it('bloque une IP privée', async () => {
        const res = await app.request('/', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify('http://192.168.1.1'),
        })
        expect(res.status).toBe(403)
    })

    it('laisse passer une URL publique', async () => {
        const res = await app.request('/', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify('https://dev.to'),
        })
        expect(res.status).toBe(200)
    })
})
describe('ssrfMiddleware – corps objet et tableaux', () => {
    const post = (body: unknown) =>
        app.request('/', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(body),
        })

    it('bloque { url } vers localhost (POST /feeds/:username)', async () => {
        expect((await post({ url: 'http://localhost:3000/admin' })).status).toBe(403)
    })

    it('bloque une IP du service metadata cloud', async () => {
        expect((await post({ url: 'http://169.254.169.254/latest/meta-data' })).status).toBe(403)
    })

    it('bloque les IPv6 internes (compressées et IPv4-mapped)', async () => {
        for (const u of ['http://[::1]/', 'http://[fc00::1]/', 'http://[fe80::1]/', 'http://[::ffff:127.0.0.1]/', 'http://[::ffff:7f00:1]/']) {
            expect((await post({ url: u })).status, u).toBe(403)
        }
    })

    it('bloque les formes numériques de 127.0.0.1', async () => {
        for (const u of ['http://2130706433/', 'http://0x7f.0.0.1/', 'http://127.1/']) {
            expect((await post({ url: u })).status, u).toBe(403)
        }
    })

    it('bloque un tableau contenant une URL interne', async () => {
        expect((await post(['https://dev.to', 'http://10.0.0.5'])).status).toBe(403)
    })

    it('ne traite pas les autres champs comme des URL', async () => {
        expect((await post({ password: 'localhost', full_name: 'a.b' })).status).toBe(200)
    })

    it('laisse passer { url } publique', async () => {
        expect((await post({ url: 'https://dev.to' })).status).toBe(200)
    })
})
