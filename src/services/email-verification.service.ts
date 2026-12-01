import { randomBytes } from 'node:crypto'
import {
    consumeEmailVerificationToken,
    createEmailVerificationToken,
} from '../repositories/email-verification-token.repository.js'
import { getUserById, markEmailVerified, type User } from '../repositories/user.repository.js'
import { getEmailService } from './email.service.js'

const TOKEN_TTL_SECONDS = 24 * 60 * 60

/**
 * Génère un lien de confirmation et l'envoie par email.
 * Ne lève jamais : un échec d'envoi est journalisé (l'utilisateur peut redemander un lien).
 * Retourne false si l'email n'a pas pu partir.
 */
export async function sendVerificationEmail(user: Pick<User, 'id' | 'email'>): Promise<boolean> {
    const frontendUrl = process.env.FRONTEND_URL
    if (!frontendUrl) {
        console.error('FRONTEND_URL not configured, cannot send verification email')
        return false
    }

    try {
        const token = randomBytes(32).toString('base64url')
        await createEmailVerificationToken(user.id, token, TOKEN_TTL_SECONDS)
        await getEmailService().sendVerificationEmail(user.email, `${frontendUrl}/verify-email?token=${token}`)
        return true
    } catch (e) {
        console.error('Failed to send verification email:', e)
        return false
    }
}

/** Valide le lien reçu par email. Retourne false si le lien est invalide, expiré ou déjà utilisé. */
export async function verifyEmailToken(token: string): Promise<boolean> {
    const userId = await consumeEmailVerificationToken(token)
    if (userId === undefined) return false

    const user = await getUserById(userId)
    if (!user) return false

    await markEmailVerified(user.id)
    return true
}
