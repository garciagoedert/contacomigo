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
    tags,
    isSponsored,
    sponsorName
}) {
    const canonicalUrl = `${SITE_URL}/artigos/${encodeURIComponent(slug)}`;
    const dateLabel = formatDatePtBr(publishedIso);
    const safeTitle = escapeHtml(title);
    const safeCategory = escapeHtml(category);
    const safeSponsorName = sponsorName ? escapeHtml(sponsorName) : '';
    const sponsoredBanner = isSponsored
        ? `<div class="inline-flex items-center gap-2 px-3 py-1 mb-4 bg-amber-100 border border-amber-300 text-amber-900 text-[11px] font-black uppercase tracking-widest rounded-sm">
                <span class="w-1.5 h-1.5 rounded-full bg-amber-600" aria-hidden="true"></span>
                <span>Conteúdo Patrocinado${safeSponsorName ? ` • Oferecimento: ${safeSponsorName}` : ''}</span>
           </div>`
        : '';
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
                ${sponsoredBanner}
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
            <div class="flex items-center gap-3" aria-label="Redes sociais do Trilha News">
                <a href="https://t.me/trilhanews" target="_blank" rel="noopener noreferrer" aria-label="Telegram" title="Telegram" class="text-zinc-400 hover:text-[#229ED9] transition-colors">
                    <svg class="w-4 h-4 fill-current" viewBox="0 0 24 24" aria-hidden="true"><path d="M11.944 0A12 12 0 0 0 0 12a12 12 0 0 0 12 12 12 12 0 0 0 12-12A12 12 0 0 0 12 0a12 12 0 0 0-.056 0zm4.962 7.224c.1-.002.321.023.465.14a.506.506 0 0 1 .171.325c.016.093.036.306.02.472-.18 1.898-.962 6.502-1.36 8.627-.168.9-.499 1.201-.82 1.23-.696.065-1.225-.46-1.9-.902-1.056-.693-1.653-1.124-2.678-1.8-1.185-.78-.417-1.21.258-1.91.177-.184 3.247-2.977 3.307-3.23.007-.032.014-.15-.056-.212s-.174-.041-.249-.024c-.106.024-1.793 1.14-5.061 3.345-.48.33-.913.49-1.302.48-.428-.008-1.252-.241-1.865-.44-.752-.245-1.349-.374-1.297-.789.027-.216.325-.437.893-.663 3.498-1.524 5.83-2.529 6.998-3.014 3.332-1.386 4.025-1.627 4.476-1.635z"/></svg>
                </a>
                <a href="https://www.youtube.com/@trilhanews-gg" target="_blank" rel="noopener noreferrer" aria-label="YouTube" title="YouTube" class="text-zinc-400 hover:text-[#FF0000] transition-colors">
                    <svg class="w-4 h-4 fill-current" viewBox="0 0 24 24" aria-hidden="true"><path d="M23.498 6.186a3.016 3.016 0 0 0-2.122-2.136C19.505 3.545 12 3.545 12 3.545s-7.505 0-9.377.505A3.017 3.017 0 0 0 .502 6.186C0 8.07 0 12 0 12s0 3.93.502 5.814a3.016 3.016 0 0 0 2.122 2.136c1.871.505 9.376.505 9.376.505s7.505 0 9.377-.505a3.015 3.015 0 0 0 2.122-2.136C24 15.93 24 12 24 12s0-3.93-.502-5.814zM9.545 15.568V8.432L15.818 12l-6.273 3.568z"/></svg>
                </a>
                <a href="https://www.instagram.com/trilhanews.gg/" target="_blank" rel="noopener noreferrer" aria-label="Instagram" title="Instagram" class="text-zinc-400 hover:text-[#E4405F] transition-colors">
                    <svg class="w-4 h-4 fill-current" viewBox="0 0 24 24" aria-hidden="true"><path d="M12 2.163c3.204 0 3.584.012 4.85.07 3.252.148 4.771 1.691 4.919 4.919.058 1.265.069 1.645.069 4.849 0 3.205-.012 3.584-.069 4.849-.149 3.225-1.664 4.771-4.919 4.919-1.266.058-1.644.07-4.85.07-3.204 0-3.584-.012-4.849-.07-3.26-.149-4.771-1.699-4.919-4.92-.058-1.265-.07-1.644-.07-4.849 0-3.204.013-3.583.07-4.849.149-3.227 1.664-4.771 4.919-4.919 1.266-.057 1.645-.069 4.849-.069zm0-2.163c-3.259 0-3.667.014-4.947.072-4.358.2-6.78 2.618-6.98 6.98-.059 1.281-.073 1.689-.073 4.948 0 3.259.014 3.668.072 4.948.2 4.358 2.618 6.78 6.98 6.98 1.281.058 1.689.072 4.948.072 3.259 0 3.668-.014 4.948-.072 4.354-.2 6.782-2.618 6.979-6.98.059-1.28.073-1.689.073-4.948 0-3.259-.014-3.667-.072-4.947-.196-4.354-2.617-6.78-6.979-6.98-1.281-.059-1.69-.073-4.949-.073zm0 5.838a6.162 6.162 0 1 0 0 12.324 6.162 6.162 0 0 0 0-12.324zM12 16a4 4 0 1 1 0-8 4 4 0 0 1 0 8zm6.406-11.845a1.44 1.44 0 1 0 0 2.881 1.44 1.44 0 0 0 0-2.881z"/></svg>
                </a>
                <a href="https://www.threads.com/@trilhacomigo.cc" target="_blank" rel="noopener noreferrer" aria-label="Threads" title="Threads" class="text-zinc-400 hover:text-white transition-colors">
                    <svg class="w-4 h-4 fill-current" viewBox="0 0 24 24" aria-hidden="true"><path d="M12.186 24h-.007c-3.581-.024-6.334-1.205-8.184-3.509C2.35 18.44 1.5 15.586 1.472 12.01v-.017c.03-3.579.879-6.43 2.525-8.482C5.845 1.205 8.6.024 12.18 0h.014c2.746.02 5.043.725 6.826 2.098 1.677 1.29 2.858 3.13 3.509 5.467l-2.04.569c-1.104-3.96-3.898-5.984-8.304-6.015-2.91.022-5.11.936-6.54 2.717C4.307 6.504 3.616 8.914 3.589 12c.027 3.086.718 5.496 2.057 7.164 1.43 1.783 3.631 2.698 6.54 2.717 2.623-.02 4.358-.631 5.8-2.045 1.647-1.613 1.618-3.593 1.09-4.798-.31-.71-.873-1.3-1.634-1.75-.192 1.352-.622 2.446-1.284 3.272-.886 1.102-2.14 1.704-3.73 1.79-1.202.065-2.361-.218-3.259-.801-1.063-.689-1.685-1.74-1.752-2.964-.065-1.19.408-2.285 1.33-3.082.88-.76 2.119-1.207 3.583-1.291a13.853 13.853 0 0 1 3.02.142c-.126-.742-.375-1.332-.75-1.757-.513-.586-1.308-.883-2.359-.89h-.029c-.844 0-1.992.232-2.721 1.32L7.734 7.847c.98-1.454 2.568-2.256 4.478-2.256h.044c3.194.02 5.097 1.975 5.287 5.388.108.046.216.094.321.142 1.49.7 2.58 1.761 3.154 3.07.797 1.82.871 4.79-1.548 7.158-1.85 1.81-4.094 2.628-7.277 2.65Zm1.003-11.69c-.242 0-.487.007-.739.021-1.836.103-2.98.946-2.916 2.143.067 1.256 1.452 1.839 2.784 1.767 1.224-.065 2.818-.543 3.086-3.71a10.5 10.5 0 0 0-2.215-.221z"/></svg>
                </a>
            </div>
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

        res.setHeader('Cache-Control', 'public, s-maxage=3600, stale-while-revalidate=86400');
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
            tags: data.tags,
            isSponsored: Boolean(data.isSponsored),
            sponsorName: data.isSponsored && data.sponsorName ? String(data.sponsorName).trim() : null
        }));
    } catch (error) {
        console.error('Erro em renderArticle:', error);
        res.setHeader('Cache-Control', 'no-store');
        return res.status(500).send(renderNotFoundHtml(slug));
    }
};
