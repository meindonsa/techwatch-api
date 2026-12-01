import { describe, it, expect } from 'vitest'
import { isPublicIp, assertPublicUrl, BlockedUrlError } from '../utils/url-guard.js'

describe('isPublicIp', () => {
    it.each(['8.8.8.8', '1.1.1.1', '93.184.216.34', '2606:4700:4700::1111'])('%s est publique', (ip) => {
        expect(isPublicIp(ip)).toBe(true)
    })

    it.each([
        '0.0.0.0', '10.1.2.3', '127.0.0.1', '169.254.169.254', '172.16.0.1', '172.31.255.255',
        '192.168.0.1', '100.64.0.1', '224.0.0.1', '255.255.255.255',
        '::', '::1', 'fc00::1', 'fd12:3456::1', 'fe80::1', 'ff02::1',
        '::ffff:127.0.0.1', '::ffff:7f00:1', '::ffff:10.0.0.1', '64:ff9b::a00:1',
        'not-an-ip',
    ])('%s est refusée', (ip) => {
        expect(isPublicIp(ip)).toBe(false)
    })

    it('autorise 172.32.0.1 (hors plage privée)', () => {
        expect(isPublicIp('172.32.0.1')).toBe(true)
    })
})

describe('assertPublicUrl', () => {
    it.each([
        'http://localhost/', 'http://foo.localhost/', 'http://service.internal/', 'ftp://example.com/',
        'file:///etc/passwd', 'http://user:pass@example.com/', 'http://[::1]:8080/', 'http://127.0.0.1/',
    ])('refuse %s', async (u) => {
        await expect(assertPublicUrl(u)).rejects.toBeInstanceOf(BlockedUrlError)
    })

    it('accepte une IP publique littérale', async () => {
        await expect(assertPublicUrl('http://8.8.8.8/')).resolves.toBeInstanceOf(URL)
    })
})
