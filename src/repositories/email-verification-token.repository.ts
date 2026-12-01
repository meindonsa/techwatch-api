import { createHash } from 'node:crypto'
import { db } from '../db/index.js'

/** Seule l'empreinte SHA-256 est stockée : une fuite de la table ne donne aucun lien utilisable. */
const hash = (token: string) => createHash('sha256').update(token).digest('hex')

/** Remplace le lien précédent de l'utilisateur (un seul lien valide à la fois). */
export async function createEmailVerificationToken(userId: number, token: string, ttlSeconds: number): Promise<void> {
    await db.query(`DELETE FROM email_verification_tokens WHERE user_id = $1 OR expires_at < NOW()`, [userId])
    await db.query(
        `INSERT INTO email_verification_tokens (token_hash, user_id, expires_at)
         VALUES ($1, $2, NOW() + make_interval(secs => $3))`,
        [hash(token), userId, ttlSeconds]
    )
}

/** Lit ET supprime le lien en une requête : usage unique. Retourne l'id utilisateur. */
export async function consumeEmailVerificationToken(token: string): Promise<number | undefined> {
    const result = await db.query(
        `DELETE FROM email_verification_tokens
         WHERE token_hash = $1 AND expires_at > NOW()
         RETURNING user_id`,
        [hash(token)]
    )
    return result.rows[0]?.user_id as number | undefined
}
