const crypto = require('node:crypto');
const { GoogleGenAI } = require('@google/genai');
const Parser = require('rss-parser');
const { getFirebaseAdmin, verifyFirebaseIdToken, parseJsonBody, setCors } = require('./_firebaseAdmin');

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
    'Esportes',
    'Cultura'
]);

const CATEGORY_COVERS = {
    economia: ['/imgs/covers/economia-1.jpg', '/imgs/covers/economia-2.jpg'],
    investimentos: ['/imgs/covers/investimentos-1.jpg', '/imgs/covers/investimentos-2.jpg'],
    tecnologia: ['/imgs/covers/tecnologia-1.jpg', '/imgs/covers/tecnologia-2.jpg'],
    politica: ['/imgs/covers/politica-1.jpg', '/imgs/covers/politica-2.jpg'],
    carreira: ['/imgs/covers/carreira-1.jpg', '/imgs/covers/carreira-2.jpg'],
    games: ['/imgs/covers/games-1.jpg', '/imgs/covers/games-2.jpg'],
    esportes: ['/imgs/covers/esportes-1.jpg'],
    cultura: ['/imgs/covers/cultura-1.jpg']
};

const RSS_FEEDS = [
    { category: 'Economia', url: 'https://g1.globo.com/rss/g1/economia/', limit: 8 },
    { category: 'Investimentos', url: 'https://br.investing.com/rss/news_11.rss', limit: 8 },
    { category: 'Tecnologia', url: 'https://g1.globo.com/rss/g1/tecnologia/', limit: 8 },
    { category: 'Política', url: 'https://g1.globo.com/rss/g1/politica/', limit: 8 },
    { category: 'Games', url: 'https://www.polygon.com/rss/index.xml', limit: 8 },
    { category: 'Esportes', url: 'https://ge.globo.com/rss/ge/', limit: 8 }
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

function getEditorialCoverUrl(category, slug, excludeImages = new Set()) {
    const key = normalizeText(category);
    const variants = CATEGORY_COVERS[key] || CATEGORY_COVERS.economia;
    const urls = variants.map(v => `https://www.trilhacomigo.com${v}`);
    const unused = urls.filter(u => !excludeImages.has(u));
    const pool = unused.length > 0 ? unused : urls;
    let sum = 0;
    const text = String(slug || '');
    for (let i = 0; i < text.length; i++) {
        sum = (sum + text.charCodeAt(i)) % 1000003;
    }
    return pool[sum % pool.length];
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

function getCategoryForSchedule(recentCategories = []) {
    const { dayOfWeek, hour } = getSaoPauloDateParts();
    const slot = mapHourToSlot(hour);
    const scheduled = SCHEDULE_TABLE[dayOfWeek]?.[slot] || 'Economia';
    const blocked = new Set(recentCategories.slice(0, 2).map(normalizeText).filter(Boolean));
    if (!blocked.has(normalizeText(scheduled))) {
        return scheduled;
    }
    const list = [...VALID_CATEGORIES];
    const startIdx = Math.max(0, list.indexOf(scheduled));
    for (let offset = 1; offset < list.length; offset++) {
        const candidate = list[(startIdx + offset) % list.length];
        if (!blocked.has(normalizeText(candidate))) {
            return candidate;
        }
    }
    return scheduled;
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
        decodedToken = await verifyFirebaseIdToken(idToken);
    } catch (authError) {
        console.error('Auth verification error in generateDailyPost:', authError);
        return {
            ok: false,
            status: 401,
            error: authError.message || 'Invalid or expired token'
        };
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
 * Collect RSS headlines in parallel, index them for source matching, and avoid previously used images.
 */
async function collectCategoryRssContext(targetCategory, excludeImages = new Set(), excludeSourceUrls = new Set()) {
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

    const rawItems = feedEntries.flatMap(entry =>
        entry.items.map(item => ({
            feedCategory: entry.feed.category,
            item
        }))
    );

    // Filter out RSS items whose exact URL was already used in a recent post
    const freshItems = rawItems.filter(({ item }) => {
        const link = String(item?.link || '').trim();
        return !link || !excludeSourceUrls.has(link);
    });
    const pool = freshItems.length > 0 ? freshItems : rawItems;

    const indexedItems = pool.map(({ feedCategory, item }, idx) => ({
        index: idx + 1,
        feedCategory,
        title: String(item?.title || '').trim(),
        link: String(item?.link || '').trim(),
        imageUrl: extractImageUrl(item),
        snippet: (item.contentSnippet || item.content || '').replace(/\s+/g, ' ').trim().slice(0, 350)
    }));

    let fallbackImageUrl = null;
    for (const entry of indexedItems) {
        if (entry.feedCategory !== targetCategory) continue;
        if (entry.imageUrl && !excludeImages.has(entry.imageUrl)) {
            fallbackImageUrl = entry.imageUrl;
            break;
        }
    }

    const articlesText = indexedItems
        .map(entry => `[${entry.index}] [${entry.feedCategory}] ${entry.title}: ${entry.snippet}`)
        .join('\n');

    return {
        newsContext: articlesText
            ? `ÚLTIMAS NOTÍCIAS (FONTE REAL — ESCOLHA UMA PELO NÚMERO [N]):\n${articlesText}`
            : 'Sem notícias recentes nos feeds. Escolha um tema evergreen relevante para a categoria.',
        indexedItems,
        fallbackImageUrl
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
    const invocationStartedAt = Date.now();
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
        const isAutoCategory = !categoryParam || categoryParam.toLowerCase() === 'auto';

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

        const recentSnapshot = await db.collection('newsletter_posts')
            .orderBy('sentAt', 'desc')
            .limit(30)
            .get()
            .catch(err => {
                console.warn('Erro ao buscar posts recentes no Firestore:', err.message);
                return null;
            });

        const avoidedSet = new Set(excludeTitles);
        const avoidedSourceUrls = new Set();
        const recentCategories = [];

        if (recentSnapshot && !recentSnapshot.empty) {
            recentSnapshot.docs.forEach(docItem => {
                const post = docItem.data() || {};
                if (post.title) avoidedSet.add(post.title);
                if (post.thumbnail) excludeImages.add(String(post.thumbnail).trim());
                if (post.sourceUrl) avoidedSourceUrls.add(String(post.sourceUrl).trim());
                if (post.category) recentCategories.push(String(post.category).trim());
            });
        }
        const recentTitlesList = [...avoidedSet].slice(0, 30).join('\n- ');

        let targetCategory;
        if (isAutoCategory) {
            targetCategory = getCategoryForSchedule(recentCategories);
        } else {
            targetCategory = normalizeCategoryName(categoryParam);
            if (!targetCategory) {
                return res.status(400).json({
                    error: `Categoria "${categoryParam}" inválida.`
                });
            }
        }

        const { newsContext, indexedItems, fallbackImageUrl } = await collectCategoryRssContext(
            targetCategory,
            excludeImages,
            avoidedSourceUrls
        );

        const articleJsonSchema = {
            type: 'object',
            properties: {
                title: { type: 'string', description: 'Título chamativo e jornalístico em português' },
                subject: { type: 'string', description: 'Slug curto em minúsculas separado por hífens sem acentos' },
                category: { type: 'string', description: `Deve ser exatamente: ${targetCategory}` },
                sourceIndex: { type: 'integer', description: 'Número [N] da notícia usada como base, ou 0 se for tema evergreen' },
                content: { type: 'string', description: 'Conteúdo HTML com tags h2, h3, p, ul, li, strong' },
                imagePrompt: { type: 'string', description: 'Descriptive English prompt for an editorial illustration representing the article' }
            },
            required: ['title', 'subject', 'category', 'sourceIndex', 'content', 'imagePrompt']
        };

        const prompt = `
CONTEXTO DE MUNDO REAL (USE ISSO):
${newsContext}

TÓPICOS A EVITAR (JÁ PUBLICADOS RECENTEMENTE — NÃO REPITA NEM FAÇA ASSUNTO PARECIDO):
${recentTitlesList ? `- ${recentTitlesList}` : 'Nenhum'}

CATEGORIA OBRIGATÓRIA: ${targetCategory}

Você é o Editor-Chefe do "Trilha News". Sua missão é criar um artigo profundo e atualizado sobre ${targetCategory}.

IMPORTANTE: Você DEVE criar um artigo sobre ${targetCategory}. Escolha a notícia mais relevante e DIFERENTE das listadas em TÓPICOS A EVITAR e retorne o número dela em "sourceIndex".
Se nenhuma notícia recente da lista for inédita para ${targetCategory}, crie um artigo evergreen relevante e atual sobre um tema novo desta categoria e retorne sourceIndex = 0.
NÃO repita assunto, personagem principal ou notícia já publicada em TÓPICOS A EVITAR.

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
        const pickedIndex = Number(articleData.sourceIndex);
        const matchedSource = Number.isInteger(pickedIndex) && pickedIndex > 0
            ? indexedItems.find(entry => entry.index === pickedIndex)
            : null;
        const matchedImage = matchedSource?.imageUrl && !excludeImages.has(matchedSource.imageUrl)
            ? matchedSource.imageUrl
            : null;
        const finalThumbnail = matchedImage
            || fallbackImageUrl
            || getEditorialCoverUrl(targetCategory, slug, excludeImages);

        if (!dryRun) {
            const nowTs = admin.firestore.FieldValue.serverTimestamp();
            const postData = {
                slug,
                title: articleData.title,
                category: targetCategory,
                content: articleData.content,
                thumbnail: finalThumbnail,
                sourceUrl: matchedSource?.link || null,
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

            // Reuse the already authenticated scheduler; Telegram failures must not
            // interrupt or roll back successful news generation.
            if (authResult.mode === 'cron') {
                const deadline = Math.min(invocationStartedAt + 55000, Date.now() + 15000);
                if (deadline - Date.now() >= 4500) {
                    try {
                        const { syncTelegram } = require('./publishTelegram');
                        const result = await syncTelegram({ db, limit: 2, includeVideos: deadline-Date.now()>=9500, deadline });
                        console.info('Telegram sync', { status: result.status, published: (result.results || []).filter(r => r.status === 'published').length, warnings: result.warnings || [] });
                    } catch {
                        console.warn('Telegram sync deferred; article publication preserved.');
                    }
                }
            }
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

