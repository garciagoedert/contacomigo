const CHANNEL_ID = process.env.YOUTUBE_CHANNEL_ID || 'UCgb132mB7mGh18QaiziqE9w';
const CHANNEL_URL = 'https://www.youtube.com/@trilhanews-gg';
const YOUTUBE_FEED_URL = `https://www.youtube.com/feeds/videos.xml?channel_id=${CHANNEL_ID}`;

function decodeXmlEntities(text) {
    return String(text || '')
        .replace(/&amp;/g, '&')
        .replace(/&lt;/g, '<')
        .replace(/&gt;/g, '>')
        .replace(/&quot;/g, '"')
        .replace(/&#39;|&apos;/g, "'");
}

function extractTag(xml, tagName) {
    const escaped = tagName.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const regex = new RegExp(`<${escaped}(?:\\s[^>]*)?>([\\s\\S]*?)<\\/${escaped}>`, 'i');
    const match = xml.match(regex);
    return match ? decodeXmlEntities(match[1].trim()) : '';
}

function parseYouTubeFeed(xml, limit) {
    const entries = xml.match(/<entry>[\s\S]*?<\/entry>/gi) || [];
    const items = [];

    for (const entry of entries) {
        const videoId = extractTag(entry, 'yt:videoId');
        if (!videoId) continue;

        const title = extractTag(entry, 'title');
        const published = extractTag(entry, 'published');
        const description = extractTag(entry, 'media:description');
        const thumbMatch = entry.match(/<media:thumbnail[^>]*url="([^"]+)"/i);
        const thumbnail = thumbMatch
            ? decodeXmlEntities(thumbMatch[1])
            : `https://i.ytimg.com/vi/${videoId}/hqdefault.jpg`;

        items.push({
            videoId,
            title,
            pubDate: published,
            description,
            thumbnail,
            embedUrl: `https://www.youtube-nocookie.com/embed/${videoId}?rel=0`,
            link: `https://www.youtube.com/watch?v=${videoId}`
        });

        if (items.length >= limit) break;
    }

    return items;
}

/**
 * Fetch latest TrilhaCast videos from the official Trilha News YouTube RSS feed.
 */
module.exports = async function handler(req, res) {
    res.setHeader('Access-Control-Allow-Origin', '*');
    res.setHeader('Access-Control-Allow-Methods', 'GET, OPTIONS');
    res.setHeader('Cache-Control', 'public, s-maxage=300, stale-while-revalidate=600');

    if (req.method === 'OPTIONS') {
        return res.status(204).end();
    }

    if (req.method !== 'GET') {
        return res.status(405).json({ error: 'Method Not Allowed' });
    }

    const parsedLimit = parseInt(req.query?.limit, 10);
    const limit = Number.isFinite(parsedLimit) && parsedLimit > 0
        ? Math.min(parsedLimit, 15)
        : 12;

    try {
        const response = await fetch(YOUTUBE_FEED_URL, {
            headers: {
                'User-Agent': 'TrilhaNewsBot/1.0 (+https://www.trilhanews.com)'
            }
        });

        if (!response.ok) {
            throw new Error(`YouTube RSS returned status ${response.status}`);
        }

        const xml = await response.text();
        const episodes = parseYouTubeFeed(xml, limit);

        return res.status(200).json({
            channelId: CHANNEL_ID,
            channelUrl: CHANNEL_URL,
            episodes
        });
    } catch (error) {
        console.error('Error fetching YouTube podcast feed:', error);
        return res.status(502).json({
            error: 'Não foi possível carregar os episódios do YouTube.',
            details: error.message
        });
    }
};
