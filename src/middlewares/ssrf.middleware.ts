import { createMiddleware } from 'hono/factory'
import { isUrlAllowed } from '../utils/url-guard.js'

/**
 * Valeurs à contrôler : corps JSON qui est une chaîne ou un tableau de chaînes (/detect, /articles),
 * ou champs d'un objet dont le nom contient "url" (ex. { url } sur POST /feeds/:username).
 * Les autres champs (mot de passe, nom…) ne sont jamais traités comme des URL.
 */
function collectUrls(body: unknown): string[] {
    if (typeof body === 'string') return [body]
    if (Array.isArray(body)) return body.filter((v): v is string => typeof v === 'string')
    if (body && typeof body === 'object') {
        return Object.entries(body).flatMap(([key, value]) =>
            /url/i.test(key) ? collectUrls(value) : []
        )
    }
    return []
}

/**
 * Premier filet : refuse tôt les corps JSON contenant une URL vers un hôte interne.
 * La vraie protection est dans fetchWithSizeLimit (chaque requête sortante et chaque
 * redirection y est revalidée) ; ce middleware donne simplement une réponse 403 claire.
 */
export const ssrfMiddleware = createMiddleware(async (c, next) => {
    let body: unknown
    try {
        body = await c.req.raw.clone().json()
    } catch {
        // Pas de corps JSON : rien à contrôler ici
        return next()
    }

    for (const value of collectUrls(body)) {
        if (!(await isUrlAllowed(value.trim()))) {
            return c.json({ error: 'URL non autorisée', code: 'BLOCKED_URL' }, 403)
        }
    }

    await next()
})
