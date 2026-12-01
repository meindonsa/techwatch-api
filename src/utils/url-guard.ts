import dns from 'node:dns/promises'
import net from 'node:net'

export class BlockedUrlError extends Error {
    code = 'BLOCKED_URL' as const
    constructor(message = 'URL non autorisée') {
        super(message)
        this.name = 'BlockedUrlError'
    }
}

const BLOCKED_HOSTNAMES = new Set(['localhost', 'localhost.localdomain', 'ip6-localhost', 'ip6-loopback'])
const BLOCKED_SUFFIXES = ['.localhost', '.local', '.internal', '.localdomain']

function ipv4ToInt(ip: string): number {
    return ip.split('.').reduce((acc, o) => acc * 256 + Number(o), 0)
}

const IPV4_BLOCKED: Array<[string, number]> = [
    ['0.0.0.0', 8],
    ['10.0.0.0', 8],
    ['100.64.0.0', 10],
    ['127.0.0.0', 8],
    ['169.254.0.0', 16],
    ['172.16.0.0', 12],
    ['192.0.0.0', 24],
    ['192.168.0.0', 16],
    ['198.18.0.0', 15],
    ['224.0.0.0', 4], // multicast
    ['240.0.0.0', 4], // réservé + broadcast
]

function isPrivateIPv4(ip: string): boolean {
    const n = ipv4ToInt(ip)
    return IPV4_BLOCKED.some(([base, bits]) => {
        const size = 2 ** (32 - bits)
        const start = ipv4ToInt(base)
        return n >= start && n < start + size
    })
}

/** Convertit une IPv6 (compressée ou non, éventuellement avec suffixe IPv4) en 8 groupes de 16 bits. */
function parseIPv6(ip: string): number[] | null {
    let addr = ip.split('%')[0] // zone id
    const lastColon = addr.lastIndexOf(':')
    const tail = addr.slice(lastColon + 1)
    if (tail.includes('.')) {
        if (net.isIPv4(tail) === false) return null
        const v = ipv4ToInt(tail)
        addr = `${addr.slice(0, lastColon + 1)}${(v >>> 16).toString(16)}:${(v & 0xffff).toString(16)}`
    }
    const halves = addr.split('::')
    if (halves.length > 2) return null
    const head = halves[0] ? halves[0].split(':') : []
    const rest = halves.length === 2 && halves[1] ? halves[1].split(':') : []
    const missing = 8 - head.length - rest.length
    if (halves.length === 1 ? head.length !== 8 : missing < 1) return null
    const groups = [...head, ...Array(halves.length === 2 ? missing : 0).fill('0'), ...rest]
    if (groups.length !== 8) return null
    const out = groups.map((g) => parseInt(g, 16))
    return out.some((g) => Number.isNaN(g) || g < 0 || g > 0xffff) ? null : out
}

function isPrivateIPv6(ip: string): boolean {
    const g = parseIPv6(ip)
    if (!g) return true // illisible → bloqué
    const allZeroPrefix = g.slice(0, 5).every((x) => x === 0)
    if (allZeroPrefix && g[5] === 0 && g[6] === 0 && (g[7] === 0 || g[7] === 1)) return true // :: et ::1
    // IPv4-mapped (::ffff:a.b.c.d) et IPv4-compatible (::a.b.c.d)
    if (allZeroPrefix && (g[5] === 0xffff || g[5] === 0)) {
        return isPrivateIPv4(`${g[6] >> 8}.${g[6] & 255}.${g[7] >> 8}.${g[7] & 255}`)
    }
    // NAT64 (64:ff9b::/96)
    if (g[0] === 0x64 && g[1] === 0xff9b && g.slice(2, 6).every((x) => x === 0)) {
        return isPrivateIPv4(`${g[6] >> 8}.${g[6] & 255}.${g[7] >> 8}.${g[7] & 255}`)
    }
    if ((g[0] & 0xfe00) === 0xfc00) return true // fc00::/7 unique local
    if ((g[0] & 0xffc0) === 0xfe80) return true // fe80::/10 link-local
    if ((g[0] & 0xffc0) === 0xfec0) return true // fec0::/10 site-local
    if ((g[0] & 0xff00) === 0xff00) return true // multicast
    return false
}

/** true si l'adresse IP est publique (donc autorisée). Toute valeur illisible est refusée. */
export function isPublicIp(ip: string): boolean {
    const clean = ip.replace(/^\[/, '').replace(/\]$/, '')
    if (net.isIPv4(clean)) return !isPrivateIPv4(clean)
    if (net.isIPv6(clean)) return !isPrivateIPv6(clean)
    return false
}

/**
 * Vérifie qu'une URL pointe vers un hôte public : protocole http(s), pas d'identifiants,
 * pas de nom interne, et toutes les adresses résolues sont publiques.
 * Lève BlockedUrlError sinon.
 */
export async function assertPublicUrl(urlString: string): Promise<URL> {
    let parsed: URL
    try {
        parsed = new URL(/^[a-z][a-z0-9+.-]*:\/\//i.test(urlString) ? urlString : `https://${urlString}`)
    } catch {
        throw new BlockedUrlError()
    }
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') throw new BlockedUrlError()
    if (parsed.username || parsed.password) throw new BlockedUrlError()

    const host = parsed.hostname.toLowerCase().replace(/^\[/, '').replace(/\]$/, '').replace(/\.$/, '')
    if (!host || BLOCKED_HOSTNAMES.has(host) || BLOCKED_SUFFIXES.some((s) => host.endsWith(s))) {
        throw new BlockedUrlError()
    }

    // `new URL` normalise déjà les formes exotiques (0x7f.1, 2130706433…) en IPv4 décimale pointée.
    if (net.isIP(host)) {
        if (!isPublicIp(host)) throw new BlockedUrlError()
        return parsed
    }

    let records: Array<{ address: string }>
    try {
        records = await dns.lookup(host, { all: true, verbatim: true })
    } catch {
        // Hôte inexistant : on laisse l'appelant gérer l'erreur réseau (ENOTFOUND) habituelle.
        return parsed
    }
    if (records.length === 0 || records.some((r) => !isPublicIp(r.address))) throw new BlockedUrlError()
    return parsed
}

export async function isUrlAllowed(urlString: string): Promise<boolean> {
    try {
        await assertPublicUrl(urlString)
        return true
    } catch {
        return false
    }
}
