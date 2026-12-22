const crypto = require('node:crypto');
const { GoogleGenAI } = require('@google/genai');
const Parser = require('rss-parser');
const { getFirebaseAdmin, getFirebaseAuth, parseJsonBody, setCors } = require('./_firebaseAdmin');

const SCHEDULE_TABLE = {
    0: { 8: 'Economia', 10: 'Investimentos', 12: 'Tecnologia', 14: 'Política', 16: 'Carreira', 18: 'Games', 20: 'Esportes' },
    1: { 8: 'Investimentos', 10: 'Tecnologia', 12: 'Política', 14: 'Carreira', 16: 'Games', 18: 'Economia', 20: 'Esportes' },
    2: { 8: 'Tecnologia', 10: 'Política', 12: 'Carreira', 14: 'Games', 16: 'Economia', 18: 'Investimentos', 20: 'Esportes' },
    3: { 8: 'Política', 10: 'Carreira', 12: 'Games', 14: 'Economia', 16: 'Investimentos', 18: 'Tecnologia', 20: 'Esportes' },
    4: { 8: 'Carreira', 10: 'Games', 12: 'Economia', 14: 'Investimentos', 16: 'Tecnologia', 18: 'Política', 20: 'Esportes' },
    5: { 8: 'Games', 10: 'Economia', 12: 'Investimentos', 14: 'Tecnologia', 16: 'Política', 18: 'Carreira', 20: 'Esportes' },
    6: { 8: 'Economia', 10: 'Investimentos', 12: 'Tecnologia', 14: 'Política', 16: 'Carreira', 18: 'Games', 20: 'Esportes' }
};

const VALID_CATEGORIES = new Set([
    'Economia',
    'Investimentos',
    'Tecnologia',
    'Política',
    'Carreira',
    'Games',
    'Esportes'
]);

const CATEGORY_COVERS = {
    economia: ['/imgs/covers/economia-1.jpg', '/imgs/covers/economia-2.jpg'],
    investimentos: ['/imgs/covers/investimentos-1.jpg', '/imgs/covers/investimentos-2.jpg'],
    tecnologia: ['/imgs/covers/tecnologia-1.jpg', '/imgs/covers/tecnologia-2.jpg'],
    politica: ['/imgs/covers/politica-1.jpg', '/imgs/covers/politica-2.jpg'],
    carreira: ['/imgs/covers/carreira-1.jpg', '/imgs/covers/carreira-2.jpg'],
    games: ['/imgs/covers/games-1.jpg', '/imgs/covers/games-2.jpg'],
    esportes: ['/imgs/covers/esportes-1.jpg']
};

const RSS_FEEDS = [
    { category: 'Economia', url: 'https://g1.globo.com/rss/g1/economia/', limit: 3 },
    { category: 'Investimentos', url: 'https://br.investing.com/rss/news_11.rss', limit: 3 },
    { category: 'Tecnologia', url: 'https://g1.globo.com/rss/g1/tecnologia/', limit: 3 },
    { category: 'Política', url: 'https://g1.globo.com/rss/g1/politica/', limit: 3 },
    { category: 'Games', url: 'https://www.polygon.com/rss/index.xml', limit: 3 },
    { category: 'Esportes', url: 'https://ge.globo.com/rss/ge/', limit: 4 }
];

const WEEKDAY_MAP = {
    Sun: 0,
    Mon: 1,
    Tue: 2,
    Wed: 3,
    Thu: 4,
    Fri: 5,
    Sat: 6
};

function normalizeText(value) {
    return String(value || '')
        .toLowerCase()
        .normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '')
        .trim();
}

function normalizeCategoryName(raw) {
    const target = normalizeText(raw);
    for (const valid of VALID_CATEGORIES) {
        if (normalizeText(valid) === target) return valid;
    }
    return null;
}

function getEditorialCoverUrl(category, slug) {
    const key = normalizeText(category);
    const variants = CATEGORY_COVERS[key] || CATEGORY_COVERS.economia;
    let sum = 0;
    const text = String(slug || '');
    for (let i = 0; i < text.length; i++) {
        sum = (sum + text.charCodeAt(i)) % 1000003;
    }
    return `https://www.trilhacomigo.com${variants[sum % variants.length]}`;
}

function getSaoPauloDateParts(date = new Date()) {
    const formatter = new Intl.DateTimeFormat('en-US', {
        timeZone: 'America/Sao_Paulo',
        weekday: 'short',
        hour: 'numeric',
        hourCycle: 'h23'
    });

    const parts = formatter.formatToParts(date);
    const weekdayLabel = parts.find(p => p.type === 'weekday')?.value || 'Sun';
    const hourValue = Number(parts.find(p => p.type === 'hour')?.value ?? '8');

    return {
        dayOfWeek: WEEKDAY_MAP[weekdayLabel] ?? 0,
        hour: Number.isFinite(hourValue) ? hourValue : 8
    };
}

function mapHourToSlot(hour) {
    if (hour < 9) return 8;
    if (hour < 11) return 10;
    if (hour < 13) return 12;
    if (hour < 15) return 14;
    if (hour < 17) return 16;
    if (hour < 19) return 18;
    return 20;
}

function getCategoryForSchedule() {
    const { dayOfWeek, hour } = getSaoPauloDateParts();
    const slot = mapHourToSlot(hour);
    return SCHEDULE_TABLE[dayOfWeek]?.[slot] || 'Economia';
}

function secretsMatch(candidate, expected) {
    if (!candidate || !expected) return false;
    const bufA = Buffer.from(String(candidate), 'utf8');
    const bufB = Buffer.from(String(expected), 'utf8');
    if (bufA.length !== bufB.length) return false;
    return crypto.timingSafeEqual(bufA, bufB);
}

/**
 * Authenticate via CRON_SECRET (Bearer, x-cron-secret, or ?secret) or Firebase Admin ID token.
 */
async function authenticateRequest(req, body) {
    const authHeader = String(req.headers?.authorization || '');
    const bearerToken = authHeader.startsWith('Bearer ')
        ? authHeader.slice('Bearer '.length).trim()
        : '';
    const headerSecret = typeof req.headers?.['x-cron-secret'] === 'string'
        ? req.headers['x-cron-secret'].trim()
        : '';
    const querySecret = typeof req.query?.secret === 'string'
        ? req.query.secret.trim()
        : '';
    const bodyToken = typeof body?.token === 'string' ? body.token.trim() : '';
    const bodySecret = typeof body?.secret === 'string' ? body.secret.trim() : '';

    const expectedSecret = process.env.CRON_SECRET ? String(process.env.CRON_SECRET).trim() : '';
    if (expectedSecret) {
        const candidates = [bearerToken, headerSecret, querySecret, bodySecret];
        if (candidates.some(candidate => secretsMatch(candidate, expectedSecret))) {
            return { ok: true, mode: 'cron' };
        }
    }

    const idToken = bearerToken || bodyToken;
    if (!idToken) {
        return { ok: false, status: 401, error: 'Unauthorized' };
    }

    const admin = getFirebaseAdmin();
    const db = admin.firestore();

    let decodedToken;
    try {
        const auth = await getFirebaseAuth();
        decodedToken = await auth.verifyIdToken(idToken);
    } catch {
        return { ok: false, status: 401, error: 'Invalid or expired token' };
    }

    const userDoc = await db.collection('users').doc(decodedToken.uid).get();
    if (!userDoc.exists || userDoc.data()?.role !== 'admin') {
        return { ok: false, status: 403, error: 'Permission Denied' };
    }

    return { ok: true, mode: 'admin', uid: decodedToken.uid, admin, db };
}

function extractImageUrl(item) {
    if (item?.enclosure?.url) {
        return item.enclosure.url;
    }

    const media = item?.['media:content'];
    if (Array.isArray(media)) {
        for (const entry of media) {
            if (entry?.$?.url) return entry.$.url;
        }
    } else if (media?.$?.url) {
        return media.$.url;
    }

    return null;
}

/**
 * Collect RSS headlines in parallel and keep category-matched unused image selection.
 */
async function collectCategoryRssContext(targetCategory, excludeImages = new Set()) {
    const parser = new Parser({
        customFields: {
            item: ['media:content']
        }
    });

    const results = await Promise.allSettled(
        RSS_FEEDS.map(async feed => {
            const resp = await fetch(feed.url, {
                signal: AbortSignal.timeout(7000),
                headers: {
                    'User-Agent': 'TrilhaNewsBot/1.0 (+https://www.trilhacomigo.com)'
                }
            });
            if (!resp.ok) {
                throw new Error(`HTTP ${resp.status}`);
            }
            const xml = await resp.text();
            const parsed = await parser.parseString(xml);
            return {
                feed,
                items: (parsed.items || []).slice(0, feed.limit)
            };
        })
    );

    const feedEntries = results
        .filter(res => res.status === 'fulfilled')
        .map(res => res.value);

    feedEntries.sort((a, b) => {
        if (a.feed.category === targetCategory && b.feed.category !== targetCategory) return -1;
        if (b.feed.category === targetCategory && a.feed.category !== targetCategory) return 1;
        return 0;
    });

    const prioritizedItems = feedEntries.flatMap(entry =>
        entry.items.map(item => ({
            feedCategory: entry.feed.category,
            item
        }))
    );

    let realImageUrl = null;
    for (const entry of prioritizedItems) {
        if (entry.feedCategory !== targetCategory) continue;
        const img = extractImageUrl(entry.item);
        if (img && !excludeImages.has(img)) {
            realImageUrl = img;
            break;
        }
    }

    const articlesText = prioritizedItems
        .map(({ feedCategory, item }) => {
            const snippet = (item.contentSnippet || item.content || '').replace(/\s+/g, ' ').trim().slice(0, 350);
            return `- [${feedCategory}] ${item.title}: ${snippet}`;
        })
        .join('\n');

    return {
        newsContext: articlesText
            ? `ÚLTIMAS NOTÍCIAS (FONTE REAL):\n${articlesText}`
            : 'Sem notícias recentes nos feeds. Escolha um tema evergreen relevante para a categoria.',
        realImageUrl
    };
}

function buildSlug(subject) {
    const base = String(subject || 'trilha-news')
        .toLowerCase()
        .normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '')
        .replace(/[^a-z0-9]+/g, '-')
        .replace(/^-+|-+$/g, '')
        .slice(0, 80) || 'noticia';

    return `${base}-${Date.now()}`;
}

function parseAiJson(rawText) {
    let cleaned = String(rawText || '').trim();
    cleaned = cleaned.replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/i, '').trim();
    return JSON.parse(cleaned);
}

/**
 * Serverless endpoint to generate and publish 1 AI news article on demand or via scheduled cron.
 */
module.exports = async function handler(req, res) {
    setCors(res, 'GET, POST, OPTIONS');
    res.setHeader('Cache-Control', 'no-store');

    if (req.method === 'OPTIONS') {
        return res.status(204).end();
    }

    if (req.method !== 'GET' && req.method !== 'POST') {
        return res.status(405).json({ error: 'Method Not Allowed' });
    }

    try {
        const body = req.method === 'POST' ? parseJsonBody(req) : {};
        const authResult = await authenticateRequest(req, body);
        if (!authResult.ok) {
            return res.status(authResult.status).json({ error: authResult.error });
        }

        const apiKey = process.env.GEMINI_API_KEY || process.env.GOOGLE_GENAI_API_KEY;
        if (!apiKey) {
            return res.status(500).json({
                error: 'GEMINI_API_KEY não configurada nas variáveis de ambiente da Vercel.'
            });
        }

        const rawCategory = body.category ?? req.query?.category ?? 'auto';
        const categoryParam = typeof rawCategory === 'string' ? rawCategory.trim() : 'auto';
        let targetCategory;
        if (!categoryParam || categoryParam.toLowerCase() === 'auto') {
            targetCategory = getCategoryForSchedule();
        } else {
            targetCategory = normalizeCategoryName(categoryParam);
            if (!targetCategory) {
                return res.status(400).json({
                    error: `Categoria "${categoryParam}" inválida.`
                });
            }
        }

        const dryRun = body.dryRun === true
            || body.dryRun === 'true'
            || req.query?.dryRun === 'true';

        const excludeImages = new Set(
            Array.isArray(body.excludeImages)
                ? body.excludeImages.filter(item => typeof item === 'string' && item.trim())
                : []
        );
        const excludeTitles = Array.isArray(body.excludeTitles)
            ? body.excludeTitles.filter(item => typeof item === 'string' && item.trim())
            : [];

        const admin = authResult.admin || getFirebaseAdmin();
        const db = authResult.db || admin.firestore();

        const [{ newsContext, realImageUrl }, recentSnapshot] = await Promise.all([
            collectCategoryRssContext(targetCategory, excludeImages),
            db.collection('newsletter_posts')
                .orderBy('sentAt', 'desc')
                .limit(15)
                .get()
                .catch(err => {
                    console.warn('Erro ao buscar títulos recentes no Firestore:', err.message);
                    return null;
                })
        ]);

        const avoidedSet = new Set(excludeTitles);
        if (recentSnapshot && !recentSnapshot.empty) {
            recentSnapshot.docs.forEach(docItem => {
                const title = docItem.data()?.title;
                if (title) avoidedSet.add(title);
            });
        }
        const recentTitlesList = [...avoidedSet].slice(0, 25).join(', ');

        const articleJsonSchema = {
            type: 'object',
            properties: {
                title: { type: 'string', description: 'Título chamativo e jornalístico em português' },
                subject: { type: 'string', description: 'Slug curto em minúsculas separado por hífens sem acentos' },
                category: { type: 'string', description: `Deve ser exatamente: ${targetCategory}` },
                content: { type: 'string', description: 'Conteúdo HTML com tags h2, h3, p, ul, li, strong' },
                imagePrompt: { type: 'string', description: 'Descriptive English prompt for an editorial illustration representing the article' }
            },
            required: ['title', 'subject', 'category', 'content', 'imagePrompt']
        };

        const prompt = `
CONTEXTO DE MUNDO REAL (USE ISSO):
${newsContext}

TÓPICOS A EVITAR (JÁ PUBLICADOS RECENTEMENTE):
${recentTitlesList || 'Nenhum'}

CATEGORIA OBRIGATÓRIA: ${targetCategory}

Você é o Editor-Chefe do "Trilha News". Sua missão é criar um artigo profundo e atualizado sobre ${targetCategory}.

IMPORTANTE: Você DEVE criar um artigo sobre ${targetCategory}. Escolha a notícia mais relevante relacionada a esta categoria na lista acima.
Se não houver notícias específicas sobre ${targetCategory}, crie um artigo evergreen relevante e atual sobre um tema importante desta categoria.
NÃO repita assunto já listado em TÓPICOS A EVITAR.

ESTILO E TOM:
- Visual: Limpo, arejado, uso estratégico de <strong>.
- Tom: Profissional, analítico, mas acessível ao leitor brasileiro.
- Estrutura:
  1. Título Impactante (no campo "title"): Curto e direto.
  2. Introdução (<p>): Contexto imediato.
  3. Desenvolvimento: 3 a 4 seções com subtítulos (<h2>) e parágrafos bem estruturados.
  4. Análise Trilha (<h2>Análise Trilha</h2>): Um parágrafo conectando a notícia ao bolso ou à realidade do leitor.
  5. Conclusão (<p>).

CONTEÚDO:
- O artigo deve ter entre 800 e 1200 palavras.
- Retorne exclusivamente JSON válido aderindo ao schema solicitado.
`;

        const model = process.env.GEMINI_MODEL || 'gemini-3.5-flash-lite';
        const ai = new GoogleGenAI({ apiKey });
        const interaction = await ai.interactions.create({
            model,
            input: prompt,
            store: false,
            generation_config: {
                max_output_tokens: 8192
            },
            response_format: {
                type: 'text',
                mime_type: 'application/json',
                schema: articleJsonSchema
            }
        });

        const rawOutput = interaction.output_text;
        if (!rawOutput) {
            throw new Error(`Modelo retornou resposta vazia (status=${interaction.status}).`);
        }

        const articleData = parseAiJson(rawOutput);
        if (!articleData.title || !articleData.subject || !articleData.content) {
            throw new Error('JSON retornado pelo modelo está incompleto (faltando title, subject ou content).');
        }

        const slug = buildSlug(articleData.subject);
        const finalThumbnail = realImageUrl || getEditorialCoverUrl(targetCategory, slug);

        if (!dryRun) {
            const nowTs = admin.firestore.FieldValue.serverTimestamp();
            const postData = {
                slug,
                title: articleData.title,
                category: targetCategory,
                content: articleData.content,
                thumbnail: finalThumbnail,
                status: 'sent',
                sentAt: nowTs,
                createdAt: nowTs,
                updatedAt: nowTs,
                sentCount: 0,
                emailStats: { successCount: 0, failureCount: 0 },
                generatedBy: authResult.mode === 'cron'
                    ? 'AI Agent (Vercel Cron)'
                    : 'AI Agent (Redação Admin)',
                tags: ['AI', 'Daily', targetCategory]
            };

            await db.collection('newsletter_posts').doc(slug).set(postData);
        }

        return res.status(200).json({
            success: true,
            dryRun,
            authMode: authResult.mode,
            post: {
                slug,
                title: articleData.title,
                category: targetCategory,
                thumbnail: finalThumbnail,
                url: `/artigos/${encodeURIComponent(slug)}`,
                contentLength: articleData.content.length
            }
        });
    } catch (error) {
        console.error('Erro em generateDailyPost:', error);
        return res.status(500).json({ error: error.message || 'Erro ao gerar matéria com IA.' });
    }
};
