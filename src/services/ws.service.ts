import type { WSContext } from "hono/ws"
import { getUserIdsByFeed } from '../repositories/user-feed.repository.js'
import { getUserById } from '../repositories/user.repository.js'
import { verifyToken } from './auth.service.js'

/** Un utilisateur peut avoir plusieurs connexions à la fois (web + mobile, plusieurs onglets). */
const connections = new Map<string, Set<WSContext>>()

export function registerConnection(username: string, ws: WSContext): void {
    const set = connections.get(username) ?? new Set<WSContext>()
    set.add(ws)
    connections.set(username, set)
    console.log(`[ws] @${username} connecté — ${countConnections()} connexion(s) active(s)`)
}

/** Retire une connexion précise : fermer un onglet ne doit pas couper les autres appareils. */
export function removeConnection(username: string, ws: WSContext): void {
    const set = connections.get(username)
    if (!set) return
    set.delete(ws)
    if (set.size === 0) connections.delete(username)
    console.log(`[ws] @${username} déconnecté — ${countConnections()} connexion(s) active(s)`)
}

export function countConnections(): number {
    let total = 0
    for (const set of connections.values()) total += set.size
    return total
}

export type WsAuthResult = { ok: true; userId: number } | { ok: false; reason: string }

/** Vérifie le token passé en query (`?token=`) : access token valide, au nom de l'utilisateur de l'URL. */
export async function authenticateWs(token: string | undefined, username: string): Promise<WsAuthResult> {
    if (!token) return { ok: false, reason: 'Authentication required: provide token as query parameter' }
    try {
        const payload = await verifyToken(token)
        if (payload.type !== 'access') return { ok: false, reason: 'Invalid token type' }
        if (payload.username !== username) return { ok: false, reason: 'Token username does not match URL username' }
        return { ok: true, userId: payload.userId }
    } catch {
        return { ok: false, reason: 'Invalid or expired token' }
    }
}

function send(ws: WSContext, message: unknown): void {
    try {
        ws.send(JSON.stringify(message))
    } catch (e) {
        console.error('[ws] envoi impossible', e)
    }
}

/** Répond au `{"type":"ping"}` des clients : il garde la connexion ouverte derrière un proxy et détecte une coupure. */
export function handleWsMessage(raw: unknown, ws: WSContext): void {
    if (typeof raw !== 'string' || raw.length > 256) return
    try {
        if (JSON.parse(raw)?.type === 'ping') send(ws, { type: 'pong' })
    } catch {
        // Message illisible : ignoré.
    }
}

/**
 * Notifie tous les users abonnés aux feeds mis à jour.
 * Appelé par le cron après chaque scraping.
 */
export async function notifyUpdatedFeeds(updatedFeedIds: number[]): Promise<void> {
    if (updatedFeedIds.length === 0) return
    if (connections.size === 0) return

    for (const feedId of updatedFeedIds) {
        const userIds = await getUserIdsByFeed(feedId)

        for (const userId of userIds) {
            const user = await getUserById(userId)
            if (!user) continue

            const sockets = connections.get(user.username)
            if (!sockets) continue
            for (const ws of sockets) send(ws, { type: 'new_articles', feedId })
            console.log(`[ws] Notification envoyée → @${user.username} (feed #${feedId})`)
        }
    }
}
