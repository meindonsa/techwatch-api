import { createHash } from 'node:crypto'
import { db } from '../db/index.js'

export type TempTokenKind = 'login_code' | 'link_state'

/** On ne stocke que l'empreinte SHA-256 : une fuite de la table ne révèle aucun code utilisable. */
const hash = (value: string) => createHash('sha256').update(value).digest('hex')

export async function putTempToken(
    kind: TempTokenKind,
    value: string,
    payload: unknown,
    ttlSeconds: number
): Promise<void> {
    await db.query(
        `INSERT INTO oauth_temp_tokens (token_hash, kind, payload, expires_at)
         VALUES ($1, $2, $3, NOW() + make_interval(secs => $4))`,
        [hash(value), kind, JSON.stringify(payload), ttlSeconds]
    )
    // Nettoyage opportuniste des entrées expirées (table minuscule, durée de vie ≤ 10 min)
    db.query(`DELETE FROM oauth_temp_tokens WHERE expires_at < NOW()`).catch(() => {})
}

/**
 * Lit ET supprime en une seule requête : deux appels simultanés avec le même code
 * ne peuvent pas réussir tous les deux, quelle que soit l'instance de l'API.
 */
export async function takeTempToken<T>(kind: TempTokenKind, value: string): Promise<T | undefined> {
    const result = await db.query(
        `DELETE FROM oauth_temp_tokens
         WHERE token_hash = $1 AND kind = $2 AND expires_at > NOW()
         RETURNING payload`,
        [hash(value), kind]
    )
    return result.rows[0]?.payload as T | undefined
}
