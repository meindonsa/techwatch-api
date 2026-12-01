import { Hono } from 'hono'
import { z } from 'zod'
import { createUser, getUserByEmail, verifyPassword, updatePassword, markEmailVerified } from '../repositories/user.repository.js'
import { signAccessToken, verifyToken, signResetToken, verifyResetToken } from '../services/auth.service.js'
import { issueSession } from '../services/session.service.js'
import {
    findRefreshToken,
    deleteRefreshToken, 
    deleteUserRefreshTokens 
} from '../repositories/refresh-token.repository.js'
import { 
    createPasswordResetToken, 
    findPasswordResetToken, 
    deletePasswordResetToken,
    deleteUserPasswordResetTokens
} from '../repositories/password-reset-token.repository.js'
import { createUserSchema, loginSchema, forgotPasswordSchema, resetPasswordSchema } from "../validators/feed.validator.js";
import { getEmailService } from '../services/email.service.js'
import { sendVerificationEmail, verifyEmailToken } from '../services/email-verification.service.js'

const authRoute = new Hono()

const refreshSchema = z.object({
    refreshToken: z.string().min(1, 'Le refresh token est requis'),
})

// POST /auth/login
authRoute.post('/login', async (c) => {
    const body = await c.req.json()
    const parsed = loginSchema.safeParse(body)

    if (!parsed.success) {
        return c.json({ error: parsed.error.issues[0].message }, 400)
    }

    const user = await getUserByEmail(parsed.data.email)
    if (!user) {
        return c.json({ error: 'Identifiants invalides' }, 401)
    }

    // Compte créé via Google/GitHub : pas de mot de passe à comparer.
    if (user.password === null) {
        return c.json({
            error: 'Ce compte utilise la connexion Google ou GitHub',
            code: 'OAUTH_ONLY_ACCOUNT',
        }, 401)
    }

    const valid = await verifyPassword(user.password, parsed.data.password)
    if (!valid) {
        return c.json({ error: 'Identifiants invalides' }, 401)
    }

    return c.json(await issueSession(user))
})

// POST /auth/refresh
authRoute.post('/refresh', async (c) => {
    const body = await c.req.json()
    const parsed = refreshSchema.safeParse(body)

    if (!parsed.success) {
        return c.json({ error: parsed.error.issues[0].message }, 400)
    }

    const token = parsed.data.refreshToken

    try {
        const payload = await verifyToken(token)
        
        if (payload.type !== 'refresh') {
            return c.json({ error: 'Token invalide' }, 401)
        }

        const storedToken = await findRefreshToken(token)
        if (!storedToken || storedToken.expires_at < new Date()) {
            return c.json({ error: 'Session expirée ou invalide' }, 401)
        }

        const newAccessToken = await signAccessToken(payload.userId, payload.username, payload.email)
        return c.json({ accessToken: newAccessToken })
    } catch (e) {
        return c.json({ error: 'Session expirée' }, 401)
    }
})

// POST /auth/logout
authRoute.post('/logout', async (c) => {
    const body = await c.req.json()
    const refreshToken = body.refreshToken

    if (refreshToken) {
        await deleteRefreshToken(refreshToken)
    }
    
    return c.json({ message: 'Déconnecté avec succès' })
})

authRoute.post('/register', async (c) => {
    const body = await c.req.json()
    const parsed = createUserSchema.safeParse(body)

    if (!parsed.success)
        return c.json({ error: parsed.error.issues[0].message }, 400)

    // Check if email already exists
    const emailExistsResult = await getUserByEmail(parsed.data.email)
    if (emailExistsResult) {
        return c.json({ error: 'Cet email est déjà utilisé' }, 409)
    }

    try {
        const user = await createUser(parsed.data.email, parsed.data.full_name, parsed.data.password)
        // Lien de confirmation de l'email (best effort : l'inscription n'échoue pas si l'envoi échoue)
        await sendVerificationEmail(user)
        const { password: _, ...safeUser } = user
        return c.json(safeUser, 201)
    } catch (e: any) {
        if (e.message?.includes('UNIQUE'))
            return c.json({ error: 'Cet email est déjà utilisé' }, 409)
        return c.json({ error: 'Erreur inattendue' }, 500)
    }
})

// POST /auth/verify-email — confirme l'adresse email avec le lien reçu (usage unique, 24 h)
authRoute.post('/verify-email', async (c) => {
    const body = await c.req.json().catch(() => null)
    const parsed = z.object({ token: z.string().min(1, 'Le token est requis') }).safeParse(body)
    if (!parsed.success) {
        return c.json({ error: parsed.error.issues[0].message }, 400)
    }

    if (!(await verifyEmailToken(parsed.data.token))) {
        return c.json({ error: 'Lien invalide ou expiré' }, 400)
    }
    return c.json({ message: 'Email confirmé' })
})

// POST /auth/forgot-password
authRoute.post('/forgot-password', async (c) => {
    const body = await c.req.json()
    const parsed = forgotPasswordSchema.safeParse(body)

    if (!parsed.success) {
        return c.json({ error: parsed.error.issues[0].message }, 400)
    }

    const user = await getUserByEmail(parsed.data.email)
    if (!user) {
        // On répond toujours 200 pour ne pas révéler si l'email existe
        return c.json({ message: 'Si un compte existe, un lien a été envoyé' })
    }

    // Invalider les anciens tokens de reset pour cet utilisateur
    await deleteUserPasswordResetTokens(user.id)

    // Générer un nouveau token de reset (JWT)
    const resetToken = await signResetToken(user.id, user.email)

    // Stocker le token en DB avec expiration (1h)
    const expiresAt = new Date()
    const expirationHours = parseInt(process.env.JWT_RESET_EXPIRATION?.replace('h', '') || '1')
    expiresAt.setHours(expiresAt.getHours() + expirationHours)
    
    await createPasswordResetToken(user.id, resetToken, expiresAt)

    // Envoyer l'email avec le lien de reset via notisend
    const frontendUrl = process.env.FRONTEND_URL
    if (!frontendUrl) {
        console.error('FRONTEND_URL not configured, cannot send reset email')
    } else {
        const resetLink = `${frontendUrl}/reset-password?token=${resetToken}`
        try {
            const emailService = getEmailService()
            await emailService.sendPasswordResetEmail(user.email, resetLink)
        } catch (e) {
            console.error('Failed to send password reset email:', e)
            // On ne bloque pas la requête, l'utilisateur peut réessayer
        }
    }

    return c.json({ message: 'Si un compte existe, un lien a été envoyé' })
})

// POST /auth/reset-password
authRoute.post('/reset-password', async (c) => {
    const body = await c.req.json()
    const parsed = resetPasswordSchema.safeParse(body)

    if (!parsed.success) {
        return c.json({ error: parsed.error.issues[0].message }, 400)
    }

    let payload
    try {
        payload = await verifyResetToken(parsed.data.token)
    } catch (e) {
        return c.json({ error: 'Lien invalide ou expiré' }, 400)
    }

    // Vérifier que le token existe en DB et n'a pas été utilisé
    const storedToken = await findPasswordResetToken(parsed.data.token)
    if (!storedToken || storedToken.expires_at < new Date()) {
        return c.json({ error: 'Lien invalide ou expiré' }, 400)
    }

    // Vérifier que le token correspond à l'utilisateur
    const user = await getUserByEmail(payload.email)
    if (!user || user.id !== payload.userId) {
        return c.json({ error: 'Lien invalide ou expiré' }, 400)
    }

    // Mettre à jour le mot de passe
    await updatePassword(user.id, parsed.data.password)
    // Le lien de réinitialisation n'a pu être reçu que par le propriétaire de l'adresse
    await markEmailVerified(user.id)

    // Invalider le token utilisé
    await deletePasswordResetToken(parsed.data.token)

    // Invalider tous les refresh tokens de l'utilisateur (forcer reconnexion)
    await deleteUserRefreshTokens(user.id)

    return c.json({ message: 'Mot de passe mis à jour avec succès' })
})

export default authRoute