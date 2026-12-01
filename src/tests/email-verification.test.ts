import { describe, it, expect, vi, beforeEach } from 'vitest'

const tokens = vi.hoisted(() => ({
    createEmailVerificationToken: vi.fn(),
    consumeEmailVerificationToken: vi.fn(),
}))
const users = vi.hoisted(() => ({ getUserById: vi.fn(), markEmailVerified: vi.fn() }))
const mail = vi.hoisted(() => ({ sendVerificationEmail: vi.fn() }))

vi.mock('../repositories/email-verification-token.repository.js', () => tokens)
vi.mock('../repositories/user.repository.js', () => users)
vi.mock('../services/email.service.js', () => ({ getEmailService: () => mail }))

import { sendVerificationEmail, verifyEmailToken } from '../services/email-verification.service.js'

beforeEach(() => {
    vi.clearAllMocks()
    process.env.FRONTEND_URL = 'https://front.test'
})

describe('sendVerificationEmail', () => {
    it("génère un token, le stocke (24 h) et envoie un lien vers le front", async () => {
        const ok = await sendVerificationEmail({ id: 4, email: 'a@b.com' })

        expect(ok).toBe(true)
        const [userId, token, ttl] = tokens.createEmailVerificationToken.mock.calls[0]
        expect(userId).toBe(4)
        expect(ttl).toBe(86400)
        expect(mail.sendVerificationEmail).toHaveBeenCalledWith('a@b.com', `https://front.test/verify-email?token=${token}`)
    })

    it("ne lève pas si l'envoi échoue", async () => {
        mail.sendVerificationEmail.mockRejectedValueOnce(new Error('smtp down'))
        vi.spyOn(console, 'error').mockImplementation(() => {})

        await expect(sendVerificationEmail({ id: 4, email: 'a@b.com' })).resolves.toBe(false)
    })

    it('renvoie false sans FRONTEND_URL', async () => {
        delete process.env.FRONTEND_URL
        vi.spyOn(console, 'error').mockImplementation(() => {})

        await expect(sendVerificationEmail({ id: 4, email: 'a@b.com' })).resolves.toBe(false)
        expect(mail.sendVerificationEmail).not.toHaveBeenCalled()
    })
})

describe('verifyEmailToken', () => {
    it("marque l'email comme confirmé", async () => {
        tokens.consumeEmailVerificationToken.mockResolvedValue(4)
        users.getUserById.mockResolvedValue({ id: 4 })

        await expect(verifyEmailToken('tok')).resolves.toBe(true)
        expect(users.markEmailVerified).toHaveBeenCalledWith(4)
    })

    it('refuse un lien invalide, expiré ou déjà utilisé', async () => {
        tokens.consumeEmailVerificationToken.mockResolvedValue(undefined)

        await expect(verifyEmailToken('tok')).resolves.toBe(false)
        expect(users.markEmailVerified).not.toHaveBeenCalled()
    })
})
