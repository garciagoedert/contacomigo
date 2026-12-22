const { getFirebaseAdmin } = require('./_firebaseAdmin');

const SITE_URL = 'https://www.trilhacomigo.com';

function escapeXml(str) {
    return String(str || '')
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;')
        .replace(/'/g, '&apos;');
}

function toIsoDate(value) {
    if (!value) return null;
    if (typeof value.toDate === 'function') {
        const d = value.toDate();
        return Number.isNaN(d.getTime()) ? null : d.toISOString();
    }
    const d = new Date(value);
    return Number.isNaN(d.getTime()) ? null : d.toISOString();
}

/**
 * Dynamic XML sitemap listing static portal pages and all published newsletter_posts from Firestore.
 */
module.exports = async function handler(req, res) {
    res.setHeader('Content-Type', 'application/xml; charset=utf-8');
    res.setHeader('Cache-Control', 'public, s-maxage=3600, stale-while-revalidate=86400');

    const staticPages = [
        { loc: `${SITE_URL}/`, changefreq: 'daily', priority: '1.0' },
        { loc: `${SITE_URL}/artigos`, changefreq: 'hourly', priority: '0.9' },
        { loc: `${SITE_URL}/podcast`, changefreq: 'weekly', priority: '0.7' },
        { loc: `${SITE_URL}/newsletter`, changefreq: 'monthly', priority: '0.7' }
    ];

    const urlEntries = staticPages.map(page => `  <url>
    <loc>${escapeXml(page.loc)}</loc>
    <changefreq>${page.changefreq}</changefreq>
    <priority>${page.priority}</priority>
  </url>`);

    try {
        const admin = getFirebaseAdmin();
        const db = admin.firestore();

        const snapshot = await db.collection('newsletter_posts')
            .orderBy('sentAt', 'desc')
            .limit(500)
            .get();

        snapshot.docs.forEach(doc => {
            const data = doc.data() || {};
            if (data.status && data.status !== 'sent') return;
            const slug = String(data.slug || doc.id || '').trim();
            if (!slug) return;

            const lastmod = toIsoDate(data.updatedAt) || toIsoDate(data.sentAt) || toIsoDate(data.createdAt);
            const lastmodTag = lastmod ? `\n    <lastmod>${escapeXml(lastmod)}</lastmod>` : '';

            urlEntries.push(`  <url>
    <loc>${escapeXml(`${SITE_URL}/artigos/${encodeURIComponent(slug)}`)}</loc>${lastmodTag}
    <changefreq>weekly</changefreq>
    <priority>0.8</priority>
  </url>`);
        });
    } catch (err) {
        console.error('Erro ao gerar sitemap dinâmico:', err);
    }

    const xml = `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
${urlEntries.join('\n')}
</urlset>
`;

    return res.status(200).send(xml);
};
