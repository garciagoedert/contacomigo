const YOUTUBE_CHANNEL_URL = 'https://www.youtube.com/@trilhanews-gg';
const YOUTUBE_API_URL = '/api/getYouTubePodcast';

const FALLBACK_EPISODES = [
    {
        videoId: '6zVAAON1GvI',
        title: 'Calor, chips, ouro e mais: as notícias de 26/12 | TrilhaCast Diário #01',
        pubDate: new Date('2026-12-27T02:08:51+00:00'),
        description: 'Estreia do TrilhaCast Diário! Rafa e Alex conversam sobre cinco assuntos publicados no Trilha News em 26 de dezembro de 2026: o anúncio de Fátima Bezerra para o Ministério das Mulheres, a disputa tecnológica pelos chips, as oscilações do ouro, a compra coletiva de imóveis e a exposição ao calor no trabalho.',
        thumbnail: 'https://i.ytimg.com/vi/6zVAAON1GvI/hqdefault.jpg',
        embedUrl: 'https://www.youtube-nocookie.com/embed/6zVAAON1GvI?rel=0',
        link: 'https://www.youtube.com/watch?v=6zVAAON1GvI'
    }
];

function mapYouTubeEpisode(item) {
    const videoId = item.videoId;
    return {
        videoId,
        title: item.title || 'TrilhaCast',
        pubDate: item.pubDate ? new Date(item.pubDate) : new Date(),
        description: item.description || '',
        thumbnail: item.thumbnail || `https://i.ytimg.com/vi/${videoId}/hqdefault.jpg`,
        embedUrl: item.embedUrl || `https://www.youtube-nocookie.com/embed/${videoId}?rel=0`,
        link: item.link || `https://www.youtube.com/watch?v=${videoId}`
    };
}

/**
 * Fetches latest TrilhaCast episodes from the YouTube RSS proxy API, falling back to the launch episode if unavailable.
 */
async function fetchPodcastEpisodes(count = 12) {
    try {
        const response = await fetch(`${YOUTUBE_API_URL}?limit=${encodeURIComponent(count)}`);
        if (!response.ok) {
            throw new Error(`YouTube API status ${response.status}`);
        }

        const data = await response.json();
        if (data && Array.isArray(data.episodes) && data.episodes.length > 0) {
            return data.episodes.slice(0, count).map(mapYouTubeEpisode);
        }
    } catch (error) {
        console.warn('API do YouTube indisponível, usando episódio padrão:', error);
    }

    return FALLBACK_EPISODES.slice(0, count);
}
