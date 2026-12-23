const { getFirebaseAdmin, escapeHtml } = require('./_firebaseAdmin');

const SITE_URL = 'https://www.trilhacomigo.com';
const SITE_NAME = 'Trilha News';
const DEFAULT_OG_IMAGE = `${SITE_URL}/imgs/covers/economia-1.jpg`;

function toIsoDate(value) {
    if (!value) return null;
    if (typeof value.toDate === 'function') {
        const d = value.toDate();
        return Number.isNaN(d.getTime()) ? null : d.toISOString();
    }
    const d = new Date(value);
    return Number.isNaN(d.getTime()) ? null : d.toISOString();
}

function formatDatePtBr(isoString) {
    if (!isoString) return '';
    const d = new Date(isoString);
    if (Number.isNaN(d.getTime())) return '';
    return d.toLocaleDateString('pt-BR', {
        timeZone: 'America/Sao_Paulo',
        day: 'numeric',
        month: 'long',
        year: 'numeric'
    });
}

function stripHtml(html) {
    return String(html || '')
        .replace(/<style[\s\S]*?<\/style>/gi, ' ')
        .replace(/<script[\s\S]*?<\/script>/gi, ' ')
        .replace(/<[^>]+>/g, ' ')
        .replace(/&nbsp;/gi, ' ')
        .replace(/\s+/g, ' ')
        .trim();
}

function sanitizeArticleHtml(html) {
    return String(html || '')
        .replace(/<script[\s\S]*?<\/script>/gi, '')
        .replace(/<style[\s\S]*?<\/style>/gi, '')
        .replace(/\son[a-z]+\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+)/gi, '');
}

function buildExcerpt(contentHtml, fallbackCategory) {
    const plain = stripHtml(contentHtml);
    if (!plain) {
        return `Leia a análise completa sobre ${fallbackCategory || 'economia, mercados e atualidades'} no ${SITE_NAME}.`;
    }
    if (plain.length <= 160) return plain;
    const cut = plain.slice(0, 157);
    const lastSpace = cut.lastIndexOf(' ');
    return `${(lastSpace > 100 ? cut.slice(0, lastSpace) : cut).trim()}...`;
}

function estimateReadingTime(contentHtml) {
    const words = stripHtml(contentHtml).split(/\s+/).filter(Boolean).length;
    return Math.max(1, Math.round(words / 220));
}

function absoluteImageUrl(rawUrl) {
    const url = String(rawUrl || '').trim();
    if (!url) return DEFAULT_OG_IMAGE;
    if (url.startsWith('http://') || url.startsWith('https://')) return url;
    if (url.startsWith('/')) return `${SITE_URL}${url}`;
    return `${SITE_URL}/${url}`;
}

function safeJsonLd(obj) {
    return JSON.stringify(obj).replace(/</g, '\\u003c');
}

function renderNotFoundHtml(slug) {
    return `<!DOCTYPE html>
<html lang="pt-BR">
<head>
    <meta charset="UTF-8">
    <meta name="viewport" content="width=device-width, initial-scale=1.0">
    <title>Artigo não encontrado — ${SITE_NAME}</title>
    <meta name="robots" content="noindex, follow">
    <script src="https://cdn.tailwindcss.com"></script>
    <link rel="stylesheet" href="/style.css">
    <link rel="icon" href="/imgs/favicon.png" type="image/png">
</head>
<body class="bg-[#FAFAF9] text-[#0A0A0B] min-h-screen flex flex-col">
    <header class="bg-white border-b-2 border-[#0A0A0B]">
        <div class="container mx-auto px-4 md:px-6 h-16 md:h-20 flex items-center justify-between">
            <a href="/" class="flex flex-col">
                <span class="text-2xl md:text-3xl font-black tracking-tighter text-[#0A0A0B] leading-none">
                    TRILHA<span class="text-[var(--cor-principal)]">NEWS</span>
                </span>
                <span class="text-[9px] tracking-[0.28em] text-zinc-500 uppercase font-bold mt-1">Intelligence</span>
            </a>
            <a href="/artigos" class="text-xs font-bold uppercase tracking-wider text-zinc-600 hover:text-[#0A0A0B]">Acervo →</a>
        </div>
    </header>
    <main class="flex-grow flex items-center justify-center px-6 py-20">
        <div class="max-w-md text-center bg-white border border-zinc-200 border-t-4 border-t-[#0A0A0B] p-10">
            <h1 class="text-2xl font-extrabold mb-3">Artigo não encontrado</h1>
            <p class="text-zinc-500 text-sm mb-8">A matéria <code>${escapeHtml(slug)}</code> pode ter sido removida ou o endereço está incorreto.</p>
            <a href="/artigos" class="inline-block px-6 py-3 bg-[#0A0A0B] hover:bg-[var(--cor-principal)] text-white text-xs font-black uppercase tracking-wider transition-colors">
                Voltar para o Acervo
            </a>
        </div>
    </main>
</body>
</html>`;
}

function renderArticleHtml({
    slug,
    title,
    category,
    excerpt,
    thumbnailUrl,
    contentHtml,
    publishedIso,
    modifiedIso,
    readingMinutes,
    tags
}) {
    const canonicalUrl = `${SITE_URL}/artigos/${encodeURIComponent(slug)}`;
    const dateLabel = formatDatePtBr(publishedIso);
    const safeTitle = escapeHtml(title);
    const safeCategory = escapeHtml(category);
    const safeExcerpt = escapeHtml(excerpt);
    const safeThumb = escapeHtml(thumbnailUrl);
    const safeCanonical = escapeHtml(canonicalUrl);

    const jsonLd = {
        '@context': 'https://schema.org',
        '@type': 'NewsArticle',
        headline: title,
        description: excerpt,
        image: [thumbnailUrl],
        datePublished: publishedIso || undefined,
        dateModified: modifiedIso || publishedIso || undefined,
        articleSection: category,
        keywords: Array.isArray(tags) && tags.length > 0 ? tags.join(', ') : category,
        inLanguage: 'pt-BR',
        mainEntityOfPage: {
            '@type': 'WebPage',
            '@id': canonicalUrl
        },
        author: {
            '@type': 'Organization',
            name: 'Redação Trilha News',
            url: SITE_URL
        },
        publisher: {
            '@type': 'Organization',
            name: SITE_NAME,
            url: SITE_URL,
            logo: {
                '@type': 'ImageObject',
                url: `${SITE_URL}/imgs/favicon.png`
            }
        }
    };

    return `<!DOCTYPE html>
<html lang="pt-BR">

<head>
    <meta charset="UTF-8">
    <meta name="viewport" content="width=device-width, initial-scale=1.0">
    <title>${safeTitle} — ${SITE_NAME}</title>
    <meta name="description" content="${safeExcerpt}">
    <meta name="robots" content="index, follow, max-image-preview:large">
    <link rel="canonical" href="${safeCanonical}">

    <!-- Open Graph / Social -->
    <meta property="og:type" content="article">
    <meta property="og:locale" content="pt_BR">
    <meta property="og:site_name" content="${SITE_NAME}">
    <meta property="og:title" content="${safeTitle}">
    <meta property="og:description" content="${safeExcerpt}">
    <meta property="og:url" content="${safeCanonical}">
    <meta property="og:image" content="${safeThumb}">
    ${publishedIso ? `<meta property="article:published_time" content="${escapeHtml(publishedIso)}">` : ''}
    ${modifiedIso ? `<meta property="article:modified_time" content="${escapeHtml(modifiedIso)}">` : ''}
    <meta property="article:section" content="${safeCategory}">

    <!-- Twitter Card -->
    <meta name="twitter:card" content="summary_large_image">
    <meta name="twitter:title" content="${safeTitle}">
    <meta name="twitter:description" content="${safeExcerpt}">
    <meta name="twitter:image" content="${safeThumb}">

    <!-- Structured Data (Google News / AI / Rich Results) -->
    <script type="application/ld+json">${safeJsonLd(jsonLd)}</script>

    <!-- Tailwind CSS -->
    <script src="https://cdn.tailwindcss.com"></script>

    <!-- Google Fonts: Newsreader + Inter -->
    <link rel="preconnect" href="https://fonts.googleapis.com">
    <link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
    <link
        href="https://fonts.googleapis.com/css2?family=Newsreader:ital,opsz,wght@0,6..72,600;0,6..72,700;0,6..72,800;1,6..72,400&family=Inter:wght@400;500;600;700;800;900&display=swap"
        rel="stylesheet">

    <link rel="stylesheet" href="/style.css">
    <link rel="icon" href="/imgs/favicon.png" type="image/png">

    <style>
        .article-body {
            font-family: 'Inter', -apple-system, BlinkMacSystemFont, sans-serif;
            font-size: 1.0625rem;
            line-height: 1.8;
            color: #27272a;
        }
        .article-body h2 {
            font-family: 'Newsreader', Georgia, serif;
            font-size: 1.65rem;
            font-weight: 800;
            line-height: 1.25;
            color: #0A0A0B;
            margin-top: 2.25rem;
            margin-bottom: 0.85rem;
        }
        .article-body h3 {
            font-size: 1.25rem;
            font-weight: 700;
            color: #0A0A0B;
            margin-top: 1.75rem;
            margin-bottom: 0.65rem;
        }
        .article-body p {
            margin-bottom: 1.25rem;
        }
        .article-body ul, .article-body ol {
            margin: 1rem 0 1.4rem 1.5rem;
        }
        .article-body ul { list-style-type: disc; }
        .article-body ol { list-style-type: decimal; }
        .article-body li {
            margin-bottom: 0.5rem;
        }
        .article-body strong {
            color: #0A0A0B;
            font-weight: 700;
        }
        .article-body a {
            color: var(--cor-principal);
            text-decoration: underline;
        }
        .article-body blockquote {
            border-left: 4px solid var(--cor-principal);
            padding-left: 1rem;
            color: #52525b;
            font-style: italic;
            margin: 1.5rem 0;
        }
    </style>

    <!-- Analytics -->
    <script async src="https://www.googletagmanager.com/gtag/js?id=G-KRNK2W5VPX"></script>
    <script>
        window.dataLayer = window.dataLayer || [];
        function gtag() { dataLayer.push(arguments); }
        gtag('js', new Date());
        gtag('config', 'G-KRNK2W5VPX');
    </script>
    <script src="/analytics.js"></script>
</head>

<body class="bg-[#FAFAF9] text-[#0A0A0B] flex flex-col min-h-screen">

    <!-- Level 1: Dark Utility Masthead -->
    <div class="bg-[#0A0A0B] text-zinc-300 text-xs border-b border-zinc-800">
        <div class="container mx-auto px-4 md:px-6 h-10 flex items-center justify-between gap-4">
            <div class="flex items-center gap-3 min-w-0">
                <span class="inline-flex items-center gap-1.5 font-black uppercase tracking-widest text-[10px] text-white shrink-0">
                    <span class="w-2 h-2 rounded-full bg-[var(--cor-principal)] animate-pulse" aria-hidden="true"></span>
                    Edição Diária
                </span>
            </div>
            <div class="flex items-center gap-4 shrink-0">
                <a href="/podcast.html"
                    class="hidden sm:inline-flex items-center gap-1.5 font-semibold text-zinc-300 hover:text-white transition-colors">
                    <span class="w-1.5 h-1.5 rounded-full bg-[#1DB954]" aria-hidden="true"></span>
                    TrilhaCast Podcast
                </a>
                <a href="/newsletter.html"
                    class="inline-flex items-center px-3 py-1 bg-[var(--cor-principal)] hover:brightness-110 text-white font-bold uppercase tracking-wider text-[10px] rounded-sm transition-all">
                    Assinar Newsletter
                </a>
            </div>
        </div>
    </div>

    <!-- Level 2: Main Masthead & Desk Navigation -->
    <header class="bg-white border-b-2 border-[#0A0A0B] sticky top-0 z-50">
        <div class="container mx-auto px-4 md:px-6">
            <div class="flex items-center justify-between h-16 md:h-20 gap-4">
                <a href="/index.html" class="flex flex-col shrink-0">
                    <span class="text-2xl md:text-3xl font-black tracking-tighter text-[#0A0A0B] leading-none">
                        TRILHA<span class="text-[var(--cor-principal)]">NEWS</span>
                    </span>
                    <span class="text-[9px] md:text-[10px] tracking-[0.28em] text-zinc-500 uppercase font-bold mt-1">
                        Intelligence
                    </span>
                </a>

                <nav aria-label="Editorias"
                    class="hidden lg:flex items-center gap-6 text-[13px] font-bold uppercase tracking-wide text-zinc-800">
                    <a href="/artigos.html?category=Economia" class="py-1 border-b-2 border-transparent hover:border-[var(--cor-principal)] hover:text-[var(--cor-principal)] transition-colors">Economia</a>
                    <a href="/artigos.html?category=Investimentos" class="py-1 border-b-2 border-transparent hover:border-[var(--cor-principal)] hover:text-[var(--cor-principal)] transition-colors">Investimentos</a>
                    <a href="/artigos.html?category=Tecnologia" class="py-1 border-b-2 border-transparent hover:border-[var(--cor-principal)] hover:text-[var(--cor-principal)] transition-colors">Tecnologia</a>
                    <a href="/artigos.html?category=Pol%C3%ADtica" class="py-1 border-b-2 border-transparent hover:border-[var(--cor-principal)] hover:text-[var(--cor-principal)] transition-colors">Política</a>
                    <a href="/artigos.html?category=Carreira" class="py-1 border-b-2 border-transparent hover:border-[var(--cor-principal)] hover:text-[var(--cor-principal)] transition-colors">Carreira</a>
                    <a href="/artigos.html?category=Games" class="py-1 border-b-2 border-transparent hover:border-[var(--cor-principal)] hover:text-[var(--cor-principal)] transition-colors">Games</a>
                    <a href="/artigos.html?category=Esportes" class="py-1 border-b-2 border-transparent hover:border-[var(--cor-principal)] hover:text-[var(--cor-principal)] transition-colors">Esportes</a>
                    <a href="/artigos.html?category=Cultura" class="py-1 border-b-2 border-transparent hover:border-[var(--cor-principal)] hover:text-[var(--cor-principal)] transition-colors">Cultura</a>
                    <a href="/artigos.html" class="py-1 border-b-2 border-transparent text-zinc-500 hover:border-[#0A0A0B] hover:text-[#0A0A0B] transition-colors">Acervo</a>
                </nav>
            </div>
        </div>
    </header>

    <!-- Main Content -->
    <main class="container mx-auto px-4 md:px-6 pt-8 pb-16 flex-grow max-w-4xl">
        <div class="mb-6 flex items-center justify-between text-xs font-bold uppercase tracking-wider text-zinc-500">
            <a href="/artigos.html?category=${encodeURIComponent(category)}"
                class="inline-flex items-center gap-1.5 hover:text-[var(--cor-principal)] transition-colors">
                <span aria-hidden="true">←</span>
                <span>Voltar para ${safeCategory}</span>
            </a>
            <a href="/index.html" class="hover:text-[#0A0A0B] transition-colors">Primeira Página</a>
        </div>

        <article class="bg-white border border-zinc-200 border-t-4 border-t-[#0A0A0B]">
            <header class="px-6 py-8 md:px-12 md:pt-12 md:pb-8 border-b border-zinc-200">
                <div class="flex flex-wrap items-center gap-3 text-xs font-black uppercase tracking-widest mb-4">
                    <span class="text-[var(--cor-principal)]">${safeCategory}</span>
                    ${dateLabel ? `<span class="text-zinc-300" aria-hidden="true">•</span>
                    <time datetime="${escapeHtml(publishedIso || '')}" class="text-zinc-500 font-semibold normal-case tracking-normal">${escapeHtml(dateLabel)}</time>` : ''}
                    <span class="text-zinc-300" aria-hidden="true">•</span>
                    <span class="text-zinc-500 font-semibold normal-case tracking-normal">${readingMinutes} min de leitura</span>
                </div>

                <h1 class="news-headline headline-article font-extrabold text-[#0A0A0B] mb-4">
                    ${safeTitle}
                </h1>

                <p class="feed-excerpt text-lg md:text-xl text-zinc-600 leading-relaxed max-w-3xl">
                    ${safeExcerpt}
                </p>

                <div class="mt-8">
                    <img src="${safeThumb}" alt="${safeTitle}" fetchpriority="high"
                        onerror="this.onerror=null;this.src='/imgs/covers/economia-1.jpg'"
                        class="w-full aspect-[16/9] max-h-[540px] object-cover rounded-sm">
                </div>
            </header>

            <div class="article-body px-6 py-8 md:px-12 md:py-12 max-w-3xl mx-auto">
                ${contentHtml}
            </div>
        </article>

        <!-- Podcast CTA -->
        <section class="mt-12 bg-[#0A0A0B] text-white border-t-4 border-[#1DB954] p-8 md:p-10">
            <div class="flex flex-col md:flex-row items-center justify-between gap-8">
                <div class="md:w-2/3">
                    <span class="inline-block text-[10px] font-black uppercase tracking-widest text-[#1DB954] mb-2">TrilhaCast</span>
                    <h2 class="text-2xl md:text-3xl font-bold news-headline mb-3 leading-tight">
                        Ouça nossas análises também em áudio
                    </h2>
                    <p class="feed-excerpt text-zinc-400 text-sm md:text-base mb-6">
                        Aprofunde-se nos temas de economia, mercados e tecnologia nos episódios do TrilhaCast.
                    </p>
                    <a href="/podcast.html"
                        class="inline-flex items-center gap-2 px-6 py-3 bg-[#1DB954] text-white text-xs font-black uppercase tracking-wider rounded-sm hover:brightness-110 transition-all">
                        Ouvir Episódios →
                    </a>
                </div>
            </div>
        </section>
    </main>

    <footer class="bg-[#0A0A0B] text-zinc-400 py-10 border-t border-zinc-800 text-xs">
        <div class="container mx-auto px-4 md:px-6 flex flex-col sm:flex-row items-center justify-between gap-4">
            <p>© 2026 Trilha News. Todos os direitos reservados.</p>
            <div class="flex items-center gap-5">
                <a href="/artigos.html" class="hover:text-white transition-colors">Acervo</a>
                <a href="/newsletter.html" class="hover:text-white transition-colors">Newsletter</a>
                <a href="/privacidade.html" class="hover:text-white transition-colors">Privacidade</a>
                <a href="/termos.html" class="hover:text-white transition-colors">Termos</a>
            </div>
        </div>
    </footer>
</body>
</html>`;
}

/**
 * Server-side renders /artigos/:slug with full HTML content, Open Graph, canonical URL, and JSON-LD NewsArticle.
 */
module.exports = async function handler(req, res) {
    let rawSlug = req.query?.slug;
    if (Array.isArray(rawSlug)) rawSlug = rawSlug[0];
    const slug = String(rawSlug || '').trim().replace(/\.html$/i, '');

    if (!slug) {
        res.setHeader('Location', '/artigos');
        return res.status(302).end();
    }

    res.setHeader('Content-Type', 'text/html; charset=utf-8');

    try {
        const admin = getFirebaseAdmin();
        const db = admin.firestore();

        const doc = await db.collection('newsletter_posts').doc(slug).get();
        if (!doc.exists) {
            res.setHeader('Cache-Control', 'public, s-maxage=60');
            return res.status(404).send(renderNotFoundHtml(slug));
        }

        const data = doc.data() || {};
        if (data.status && data.status !== 'sent') {
            res.setHeader('Cache-Control', 'no-store');
            return res.status(404).send(renderNotFoundHtml(slug));
        }

        const title = String(data.title || 'Matéria').trim();
        const category = String(data.category || 'Geral').trim();
        const contentHtml = sanitizeArticleHtml(data.content || '');
        const excerpt = buildExcerpt(contentHtml, category);
        const thumbnailUrl = absoluteImageUrl(data.thumbnail);
        const publishedIso = toIsoDate(data.sentAt) || toIsoDate(data.createdAt);
        const modifiedIso = toIsoDate(data.updatedAt) || publishedIso;
        const readingMinutes = estimateReadingTime(contentHtml);

        res.setHeader('Cache-Control', 'public, s-maxage=300, stale-while-revalidate=86400');
        return res.status(200).send(renderArticleHtml({
            slug,
            title,
            category,
            excerpt,
            thumbnailUrl,
            contentHtml,
            publishedIso,
            modifiedIso,
            readingMinutes,
            tags: data.tags
        }));
    } catch (error) {
        console.error('Erro em renderArticle:', error);
        res.setHeader('Cache-Control', 'no-store');
        return res.status(500).send(renderNotFoundHtml(slug));
    }
};
