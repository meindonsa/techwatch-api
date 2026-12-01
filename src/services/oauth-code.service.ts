import { randomBytes } from 'node:crypto'
import { putTempToken, takeTempToken } from '../repositories/oauth-temp-token.repository.js'

/**
 * Codes de connexion à usage unique.
 *
 * Après le callback OAuth, l'API redirige le navigateur vers le front avec un code
 * court (60 s, utilisable une seule fois) au lieu de mettre les JWT dans l'URL.
 * Le front échange ce code contre la session via POST /auth/oauth/exchange.
 *
 * Stockés en base (table oauth_temp_tokens) : fonctionne avec plusieurs instances de l'API.
 */
const CODE_TTL_SECONDS = 60

export async function createLoginCode(userId: number): Promise<string> {
    const code = randomBytes(32).toString('base64url')
    await putTempToken('login_code', code, { userId }, CODE_TTL_SECONDS)
    return code
}

/** Retourne l'id utilisateur et invalide le code (un second appel renvoie undefined). */
export async function consumeLoginCode(code: string): Promise<number | undefined> {
    const payload = await takeTempToken<{ userId: number }>('login_code', code)
    return payload?.userId
}
