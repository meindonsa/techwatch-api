import { describe, it, expect, vi, beforeEach } from 'vitest'
import { SignJWT } from 'jose'

vi.hoisted(() => {
    process.env.JWT_SECRET = 'test-secret-key-for-testing-only'
    process.env.DATABASE_URL = 'postgresql://test:test@localhost/test'
})

const repos = vi.hoisted(() => ({
    getUserIdsByFeed: vi.fn(),
    getUserById: vi.fn(),
}))
vi.mock('../repositories/user-feed.repository.js', () => ({ getUserIdsByFeed: repos.getUserIdsByFeed }))
vi.mock('../repositories/user.repository.js', () => ({ getUserById: repos.getUserById }))

import {
    authenticateWs,
    countConnections,
    handleWsMessage,
    notifyUpdatedFeeds,
    registerConnection,
    removeConnection,
} from '../services/ws.service.js'

const secret = new TextEncoder().encode('test-secret-key-for-testing-only')
const token = (claims: Record<string, unknown>, exp = '15m') =>
    new SignJWT(claims).setProtectedHeader({ alg: 'HS256' }).setIssuedAt().setExpirationTime(exp).sign(secret)

const fakeWs = () => ({ send: vi.fn(), close: vi.fn() }) as any

beforeEach(() => {
    vi.clearAllMocks()
})

describe('connexions', () => {
    it('garde plusieurs connexions par utilisateur et ne retire que celle qui se ferme', async () => {
        const web = fakeWs()
        const mobile = fakeWs()
        registerConnection('boris', web)
        registerConnection('boris', mobile)
        expect(countConnections()).toBe(2)

        removeConnection('boris', web)
        expect(countConnections()).toBe(1)

        repos.getUserIdsByFeed.mockResolvedValue([1])
        repos.getUserById.mockResolvedValue({ id: 1, username: 'boris' })
        await notifyUpdatedFeeds([7])

        expect(web.send).not.toHaveBeenCalled()
        expect(mobile.send).toHaveBeenCalledWith(JSON.stringify({ type: 'new_articles', feedId: 7 }))

        removeConnection('boris', mobile)
        expect(countConnections()).toBe(0)
    })

    it('notifie toutes les connexions de l utilisateur abonné, pas celles des autres', async () => {
        const a1 = fakeWs()
        const a2 = fakeWs()
        const other = fakeWs()
        registerConnection('alice', a1)
        registerConnection('alice', a2)
        registerConnection('bob', other)
        repos.getUserIdsByFeed.mockResolvedValue([1])
        repos.getUserById.mockResolvedValue({ id: 1, username: 'alice' })

        await notifyUpdatedFeeds([3])

        expect(a1.send).toHaveBeenCalledOnce()
        expect(a2.send).toHaveBeenCalledOnce()
        expect(other.send).not.toHaveBeenCalled()
        for (const [user, ws] of [['alice', a1], ['alice', a2], ['bob', other]] as const) removeConnection(user, ws)
    })

    it('une connexion qui échoue à l envoi ne bloque pas les suivantes', async () => {
        const broken = fakeWs()
        broken.send.mockImplementation(() => {
            throw new Error('closed')
        })
        const healthy = fakeWs()
        registerConnection('carol', broken)
        registerConnection('carol', healthy)
        repos.getUserIdsByFeed.mockResolvedValue([1])
        repos.getUserById.mockResolvedValue({ id: 1, username: 'carol' })
        vi.spyOn(console, 'error').mockImplementation(() => {})

        await notifyUpdatedFeeds([1])

        expect(healthy.send).toHaveBeenCalledOnce()
        removeConnection('carol', broken)
        removeConnection('carol', healthy)
    })

    it('ne fait aucune requête quand personne n est connecté', async () => {
        await notifyUpdatedFeeds([1, 2])
        expect(repos.getUserIdsByFeed).not.toHaveBeenCalled()
    })
})

describe('ping / pong', () => {
    it('répond pong à un ping', () => {
        const ws = fakeWs()
        handleWsMessage('{"type":"ping"}', ws)
        expect(ws.send).toHaveBeenCalledWith(JSON.stringify({ type: 'pong' }))
    })

    it('ignore tout le reste (texte libre, JSON invalide, message trop long, binaire)', () => {
        const ws = fakeWs()
        handleWsMessage('bonjour', ws)
        handleWsMessage('{"type":"autre"}', ws)
        handleWsMessage('x'.repeat(1000), ws)
        handleWsMessage(new ArrayBuffer(4), ws)
        expect(ws.send).not.toHaveBeenCalled()
    })
})

describe('authenticateWs', () => {
    it('accepte un access token au nom de l utilisateur de l URL', async () => {
        const t = await token({ userId: 5, username: 'boris', type: 'access' })
        expect(await authenticateWs(t, 'boris')).toEqual({ ok: true, userId: 5 })
    })

    it('refuse sans token', async () => {
        expect(await authenticateWs(undefined, 'boris')).toMatchObject({ ok: false })
    })

    it('refuse un refresh token', async () => {
        const t = await token({ userId: 5, username: 'boris', type: 'refresh' })
        expect(await authenticateWs(t, 'boris')).toEqual({ ok: false, reason: 'Invalid token type' })
    })

    it('refuse le token d un autre utilisateur (écoute des notifications d autrui)', async () => {
        const t = await token({ userId: 5, username: 'boris', type: 'access' })
        expect(await authenticateWs(t, 'alice')).toEqual({
            ok: false,
            reason: 'Token username does not match URL username',
        })
    })

    it('refuse un token expiré ou falsifié', async () => {
        const expired = await token({ userId: 5, username: 'boris', type: 'access' }, '-10s')
        expect(await authenticateWs(expired, 'boris')).toEqual({ ok: false, reason: 'Invalid or expired token' })
        expect(await authenticateWs('pas.un.jwt', 'boris')).toEqual({ ok: false, reason: 'Invalid or expired token' })
    })
})
