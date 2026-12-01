export const openApiDoc = {
    openapi: '3.0.0',
    info: {
        title: 'RSS Reader API',
        version: '1.0.0',
        description: 'API légère de lecture de flux RSS/Atom',
    },
    components: {
        securitySchemes: {
            BearerAuth: { type: 'http', scheme: 'bearer' },
            AppToken: { type: 'apiKey', in: 'header', name: 'X-App-Token', description: 'Format : cs <API_SECRET_TOKEN>' },
        },
        schemas: {
            Error: {
                type: 'object',
                properties: { error: { type: 'string' }, code: { type: 'string' } },
            },
            Session: {
                type: 'object',
                properties: {
                    accessToken: { type: 'string' },
                    refreshToken: { type: 'string' },
                    user: {
                        type: 'object',
                        properties: {
                            id: { type: 'integer' },
                            username: { type: 'string' },
                            email: { type: 'string' },
                            full_name: { type: 'string' },
                            created_at: { type: 'string', format: 'date-time' },
                        },
                    },
                },
            },
            OAuthProviderStatus: {
                type: 'object',
                properties: {
                    provider: { type: 'string', enum: ['google', 'github'] },
                    configured: { type: 'boolean', description: 'Activé côté API (variables d\'environnement présentes)' },
                    linked: { type: 'boolean' },
                    email: { type: 'string', nullable: true, description: 'Email du compte Google/GitHub lié' },
                    linkedAt: { type: 'string', format: 'date-time', nullable: true },
                },
            },
        },
    },
    security: [{ BearerAuth: [] }],
    paths: {
        '/auth/{provider}': {
            get: {
                tags: ['OAuth'],
                summary: 'Démarrer la connexion Google / GitHub',
                description:
                    "Navigation complète du navigateur (pas un fetch) : l'API pose des cookies HttpOnly (state, PKCE pour Google) puis redirige vers la page de consentement du provider. Limité à 10 requêtes/minute.",
                security: [],
                parameters: [{ name: 'provider', in: 'path', required: true, schema: { type: 'string', enum: ['google', 'github'] } }],
                responses: {
                    302: { description: 'Redirection vers le provider (ou vers {FRONTEND_URL}/login?error=not_configured)' },
                    404: { description: 'Provider inconnu' },
                    429: { description: 'Trop de requêtes' },
                },
            },
        },
        '/auth/{provider}/callback': {
            get: {
                tags: ['OAuth'],
                summary: 'Retour du provider (appelé par Google / GitHub, pas par le front)',
                description:
                    "Succès : redirige vers {FRONTEND_URL}/oauth/callback?code=<code à usage unique, 60 s>. Échec : {FRONTEND_URL}/login?error=<email_exists | email_not_verified | access_denied | invalid_state | not_configured | provider_error>. Pour une liaison depuis le profil : {FRONTEND_URL}/profile?linked=<provider> ou ?link_error=<already_linked | provider_already_linked | access_denied | invalid_state | provider_error>.",
                security: [],
                parameters: [
                    { name: 'provider', in: 'path', required: true, schema: { type: 'string', enum: ['google', 'github'] } },
                    { name: 'code', in: 'query', schema: { type: 'string' } },
                    { name: 'state', in: 'query', schema: { type: 'string' } },
                ],
                responses: { 302: { description: 'Redirection vers le front' }, 404: { description: 'Provider inconnu' } },
            },
        },
        '/auth/oauth/exchange': {
            post: {
                tags: ['OAuth'],
                summary: 'Échanger le code à usage unique contre la session',
                description: "Retourne les mêmes tokens que POST /auth/login. Le code est valable 60 secondes et ne sert qu'une fois.",
                security: [],
                requestBody: {
                    required: true,
                    content: {
                        'application/json': {
                            schema: { type: 'object', required: ['code'], properties: { code: { type: 'string' } } },
                        },
                    },
                },
                responses: {
                    200: { description: 'Session', content: { 'application/json': { schema: { $ref: '#/components/schemas/Session' } } } },
                    400: { description: 'Code absent' },
                    401: { description: 'Code invalide, expiré ou déjà utilisé' },
                    429: { description: 'Trop de requêtes' },
                },
            },
        },
        '/auth/verify-email': {
            post: {
                tags: ['Email'],
                summary: "Confirmer son adresse email",
                description: "Valide le lien reçu par email (à la racine du front : /verify-email?token=...). Usage unique, valable 24 heures. Un compte non confirmé peut quand même se connecter ; la confirmation permet la fusion automatique avec un compte Google/GitHub du même email.",
                security: [],
                requestBody: {
                    required: true,
                    content: {
                        'application/json': {
                            schema: { type: 'object', required: ['token'], properties: { token: { type: 'string' } } },
                        },
                    },
                },
                responses: {
                    200: { description: 'Email confirmé' },
                    400: { description: 'Lien invalide, expiré ou déjà utilisé' },
                    429: { description: 'Trop de requêtes' },
                },
            },
        },
        '/users/me/email/verification': {
            post: {
                tags: ['Email'],
                summary: 'Renvoyer le lien de confirmation de l\'email',
                security: [{ BearerAuth: [], AppToken: [] }],
                responses: {
                    200: { description: 'Lien envoyé' },
                    401: { description: 'Token manquant ou invalide' },
                    409: { description: 'code: already_verified — email déjà confirmé' },
                    503: { description: "Envoi impossible pour le moment" },
                },
            },
        },
        '/users/me/oauth': {
            get: {
                tags: ['OAuth'],
                summary: 'Comptes Google / GitHub liés',
                security: [{ BearerAuth: [], AppToken: [] }],
                responses: {
                    200: {
                        description: 'État de chaque provider',
                        content: {
                            'application/json': {
                                schema: {
                                    type: 'object',
                                    properties: {
                                        hasPassword: { type: 'boolean' },
                                        providers: { type: 'array', items: { $ref: '#/components/schemas/OAuthProviderStatus' } },
                                    },
                                },
                            },
                        },
                    },
                    401: { description: 'Token manquant ou invalide' },
                },
            },
        },
        '/users/me/oauth/{provider}/start': {
            post: {
                tags: ['OAuth'],
                summary: 'Démarrer la liaison d\'un compte depuis le profil',
                description: "Retourne l'URL de consentement ; le front y navigue (window.location). Le retour se fait sur {FRONTEND_URL}/profile?linked=<provider> ou ?link_error=<code>.",
                security: [{ BearerAuth: [], AppToken: [] }],
                parameters: [{ name: 'provider', in: 'path', required: true, schema: { type: 'string', enum: ['google', 'github'] } }],
                responses: {
                    200: {
                        description: 'URL de consentement',
                        content: { 'application/json': { schema: { type: 'object', properties: { url: { type: 'string' } } } } },
                    },
                    400: { description: 'code: not_configured' },
                    401: { description: 'Token manquant ou invalide' },
                    404: { description: 'Provider inconnu' },
                    409: { description: 'code: provider_already_linked' },
                },
            },
        },
        '/users/me/oauth/{provider}': {
            delete: {
                tags: ['OAuth'],
                summary: 'Dissocier un compte Google / GitHub',
                description: "Refusé si c'est le dernier moyen de connexion (ni mot de passe, ni autre provider).",
                security: [{ BearerAuth: [], AppToken: [] }],
                parameters: [{ name: 'provider', in: 'path', required: true, schema: { type: 'string', enum: ['google', 'github'] } }],
                responses: {
                    200: { description: 'Compte dissocié' },
                    401: { description: 'Token manquant ou invalide' },
                    404: { description: 'code: not_linked — ce provider n\'est pas lié' },
                    409: { description: 'code: last_login_method — dernier moyen de connexion' },
                },
            },
        },
        '/detect': {
            post: {
                summary: "Détecter le flux RSS/Atom d'un site",
                description: "Vérifie si un site possède un flux RSS, Atom ou autre et retourne son URL.",
                requestBody: {
                    required: true,
                    content: { 'application/json': { schema: { type: 'string', example: 'dev.to' } } },
                },
                responses: {
                    200: {
                        description: 'Flux détecté',
                        content: {
                            'application/json': {
                                schema: {
                                    type: 'object',
                                    properties: {
                                        type: { type: 'string', enum: ['rss', 'atom', 'none'] },
                                        feedUrl: { type: 'string', nullable: true },
                                        detectionMethod: { type: 'string' },
                                        originalUrl: { type: 'string' },
                                        fromCache: { type: 'boolean' },
                                    },
                                },
                            },
                        },
                    },
                    401: { description: 'Token manquant ou invalide' },
                    404: { description: 'Aucun flux trouvé' },
                    429: { description: 'Trop de requêtes' },
                },
            },
        },
        '/article': {
            post: {
                summary: "Récupérer les articles d'un flux",
                description: "Retourne tous les articles d'un flux RSS ou Atom, triés par date décroissante.",
                requestBody: {
                    required: true,
                    content: { 'application/json': { schema: { type: 'string', example: 'https://dev.to/feed' } } },
                },
                responses: {
                    200: {
                        description: 'Articles récupérés',
                        content: {
                            'application/json': {
                                schema: {
                                    type: 'object',
                                    properties: {
                                        feedUrl: { type: 'string' },
                                        title: { type: 'string' },
                                        articles: {
                                            type: 'array',
                                            items: {
                                                type: 'object',
                                                properties: {
                                                    title: { type: 'string' },
                                                    link: { type: 'string' },
                                                    date: { type: 'string', nullable: true },
                                                    summary: { type: 'string', nullable: true },
                                                    author: { type: 'string', nullable: true },
                                                    image: { type: 'string', nullable: true },
                                                },
                                            },
                                        },
                                    },
                                },
                            },
                        },
                    },
                    401: { description: 'Token manquant ou invalide' },
                    422: { description: 'Flux invalide ou inaccessible' },
                    429: { description: 'Trop de requêtes' },
                },
            },
        },
        '/articles': {
            post: {
                summary: 'Récupérer les articles de plusieurs flux',
                description: 'Retourne les articles de plusieurs flux en une seule requête. Maximum 10 URLs.',
                requestBody: {
                    required: true,
                    content: {
                        'application/json': {
                            schema: {
                                type: 'array',
                                items: { type: 'string' },
                                example: ['https://dev.to/feed', 'https://blog.nasa.gov/feed/'],
                            },
                        },
                    },
                },
                responses: {
                    200: {
                        description: 'Articles récupérés',
                        content: {
                            'application/json': {
                                schema: {
                                    type: 'object',
                                    properties: {
                                        total: { type: 'number' },
                                        feeds: { type: 'array', items: { type: 'object' } },
                                        failed: {
                                            type: 'array',
                                            items: {
                                                type: 'object',
                                                properties: {
                                                    feedUrl: { type: 'string' },
                                                    error: { type: 'string' },
                                                    code: { type: 'string' },
                                                },
                                            },
                                        },
                                    },
                                },
                            },
                        },
                    },
                    400: { description: 'Body invalide' },
                    401: { description: 'Token manquant ou invalide' },
                    429: { description: 'Trop de requêtes' },
                },
            },
        },
    },
}