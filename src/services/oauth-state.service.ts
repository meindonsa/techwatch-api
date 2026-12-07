import { putTempToken, takeTempToken } from '../repositories/oauth-temp-token.repository.js'
import type { OAuthProvider } from '../utils/oauth.js'

/**
 * État d'un flux de LIAISON (utilisateur déjà connecté qui ajoute Google/GitHub).
 *
 * Contrairement au flux de connexion, le front appelle l'API en `fetch` (avec son Bearer),
 * puis navigue lui-même vers le provider : un cookie posé par cette réponse cross-site serait
 * ignoré par les navigateurs. On lie donc le `state` à l'utilisateur côté serveur.
 *
 * Le `state` est un secret aléatoire de 256 bits connu uniquement du navigateur authentifié
 * qui l'a demandé : un attaquant ne peut pas fabriquer un lien qui rattache SON compte
 * Google à la victime. Usage unique (`take`), expiration 10 minutes.
 *
 * Stocké en base (table oauth_temp_tokens) : fonctionne avec plusieurs instances de l'API.
 */
const STATE_TTL_SECONDS = 600

export interface LinkState {
    userId: number
    provider: OAuthProvider
    codeVerifier?: string
    /** `mobile` : le flux se termine sur l'app (voir oauth.route.ts) au lieu du front web. */
    client?: 'mobile'
}

export async function saveLinkState(state: string, data: LinkState): Promise<void> {
    await putTempToken('link_state', state, data, STATE_TTL_SECONDS)
}

/** Retourne l'état et l'invalide (un second appel renvoie undefined). */
export async function takeLinkState(state: string): Promise<LinkState | undefined> {
    return takeTempToken<LinkState>('link_state', state)
}
