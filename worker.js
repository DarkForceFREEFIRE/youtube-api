export default {
  async fetch(request, env) {
    const corsHeaders = {
      "Access-Control-Allow-Origin": "*",
      "Access-Control-Allow-Methods": "GET, OPTIONS",
      "Access-Control-Allow-Headers": "Content-Type",
      "Content-Type": "application/json",
    };

    if (request.method === "OPTIONS") {
      return new Response(null, { headers: corsHeaders });
    }

    if (request.method !== "GET") {
      return new Response(JSON.stringify({ error: "Method Not Allowed" }), {
        status: 405,
        headers: corsHeaders,
      });
    }

    const url = new URL(request.url);
    const pathname = url.pathname.replace(/\/+$/, "") || "/";
    const apiKey = env.YOUTUBE_API_KEY;
    const pageToken = url.searchParams.get("pageToken") || null;

    try {
      // 1. Dedicated Subscriber-Count-Only Endpoints
      // Supports:
      //   /subscribers/UC0NFkbrL8PgchN6zmX96zlw
      //   /subscribers/@WalkerRegeditsFF
      //   /subscribers?id=UC...
      //   /badge/subscribers/UC... (returns Shields.io Endpoint JSON)
      //   /?subs=UC...
      if (
        pathname === "/subscribers" ||
        pathname.startsWith("/subscribers/") ||
        pathname === "/subs" ||
        pathname.startsWith("/subs/") ||
        pathname === "/badge/subscribers" ||
        pathname.startsWith("/badge/subscribers/") ||
        url.searchParams.has("subs")
      ) {
        if (!apiKey) throw new Error("Missing YOUTUBE_API_KEY for subscriber count.");

        const pathTarget = pathname
          .replace(/^\/(?:badge\/)?(?:subscribers|subs)\/?/, "")
          .trim();

        const channelTarget =
          (pathTarget ? decodeURIComponent(pathTarget) : null) ||
          url.searchParams.get("subs") ||
          url.searchParams.get("channel") ||
          url.searchParams.get("id") ||
          url.searchParams.get("url") ||
          url.searchParams.get("q");

        if (!channelTarget) {
          return new Response(
            JSON.stringify({
              error:
                "No channel provided. Example: /subscribers/UC0NFkbrL8PgchN6zmX96zlw or /badge/subscribers/@WalkerRegeditsFF",
            }),
            { status: 400, headers: corsHeaders }
          );
        }

        const isShieldsBadge =
          pathname.startsWith("/badge/subscribers") ||
          url.searchParams.get("format") === "shields";

        const subResult = await handleSubscriberCount(
          channelTarget,
          apiKey,
          isShieldsBadge ? "shields" : "json",
          url.searchParams
        );

        return new Response(JSON.stringify(subResult, null, 2), {
          status: 200,
          headers: {
            ...corsHeaders,
            "Cache-Control": "public, max-age=300",
          },
        });
      }

      // 2. Explicit Channel Endpoint (/channel/<id_or_handle> or ?channel=...)
      if (
        pathname === "/channel" ||
        pathname.startsWith("/channel/") ||
        url.searchParams.has("channel")
      ) {
        if (!apiKey) throw new Error("Missing YOUTUBE_API_KEY for channel details.");
        const pathTarget = pathname.replace(/^\/channel\/?/, "").trim();
        const channelTarget =
          (pathTarget ? decodeURIComponent(pathTarget) : null) ||
          url.searchParams.get("channel") ||
          url.searchParams.get("id") ||
          url.searchParams.get("url") ||
          url.searchParams.get("q");

        if (!channelTarget) {
          return new Response(
            JSON.stringify({ error: "No channel ID, handle, or URL provided." }),
            { status: 400, headers: corsHeaders }
          );
        }

        const result = await handleChannel(channelTarget, apiKey);
        return new Response(JSON.stringify(result, null, 2), {
          status: 200,
          headers: corsHeaders,
        });
      }

      // 3. Generic Auto-Detected Query (/?=..., ?url=..., ?q=..., ?id=...)
      let target =
        url.searchParams.get("") ||
        url.searchParams.get("url") ||
        url.searchParams.get("q") ||
        url.searchParams.get("id");

      if (!target && url.search) {
        target = decodeURIComponent(url.search.replace(/^\?[=]?/, "")).trim();
      }

      if (!target) {
        return new Response(
          JSON.stringify({
            error:
              "No input provided. Examples: /?=nomyn farewell, /?=https://www.youtube.com/watch?v=..., /?=@WalkerRegeditsFF, or /subscribers/UC0NFkbrL8PgchN6zmX96zlw",
          }),
          { status: 400, headers: corsHeaders }
        );
      }

      const isPlaylist =
        (target.includes("list=") && !target.includes("/watch?v=")) ||
        /^(PL|OLAK5uy_|UU|RD|LL|FL|WL)[a-zA-Z0-9_-]+$/.test(target);

      const videoMatch =
        target.match(
          /(?:v=|\/watch\?v=|\/embed\/|\/shorts\/|\/live\/|\/v\/|\.be\/)([a-zA-Z0-9_-]{11})/
        ) || (/^[a-zA-Z0-9_-]{11}$/.test(target) ? [, target] : null);

      const isChannel = isChannelInput(target);

      let result;

      if (isPlaylist) {
        if (!apiKey) throw new Error("Missing YOUTUBE_API_KEY for playlist extraction.");
        const playlistMatch = target.match(/[?&]list=([a-zA-Z0-9_-]+)/);
        const playlistId = playlistMatch ? playlistMatch[1] : target;
        result = await handlePlaylist(playlistId, apiKey, pageToken);
      } else if (videoMatch && videoMatch[1]) {
        if (!apiKey) throw new Error("Missing YOUTUBE_API_KEY for track/video details.");
        result = await handleSingleVideo(videoMatch[1], apiKey);
      } else if (isChannel) {
        if (!apiKey) throw new Error("Missing YOUTUBE_API_KEY for channel details.");
        result = await handleChannel(target, apiKey);
      } else {
        result = await handleMusicSearch(target, apiKey);
      }

      return new Response(JSON.stringify(result, null, 2), {
        status: 200,
        headers: corsHeaders,
      });
    } catch (err) {
      const status = err.status || 500;
      return new Response(JSON.stringify({ error: err.message }), {
        status,
        headers: corsHeaders,
      });
    }
  },
};

// ============================================================================
// SEPARATE API FUNCTION: Subscriber Count Only (JSON or Shields.io Endpoint)
// ============================================================================
async function handleSubscriberCount(channelInput, apiKey, format = "json", searchParams = null) {
  const channelItem = await fetchChannelResource(channelInput, apiKey, "statistics,snippet");

  const stats = channelItem.statistics || {};
  const hidden = Boolean(stats.hiddenSubscriberCount);
  const count = hidden || stats.subscriberCount == null ? null : Number(stats.subscriberCount);
  const formatted = hidden ? "Hidden" : formatCompactNumber(count);

  if (format === "shields") {
    return {
      schemaVersion: 1,
      label: searchParams?.get("label") || "Subscribers",
      message: formatted,
      color: searchParams?.get("color") || "7A1628",
      labelColor: searchParams?.get("labelColor") || "9E1B32",
      namedLogo: searchParams?.get("logo") || "youtube",
      logoColor: searchParams?.get("logoColor") || "FFD166",
      cacheSeconds: 300,
    };
  }

  return {
    channelId: channelItem.id,
    subscriberCount: count,
    formatted,
    hiddenSubscriberCount: hidden,
  };
}

// ============================================================================
// CHANNEL DETAILS (Every Public YouTube Data API v3 Field)
// ============================================================================
async function handleChannel(channelInput, apiKey) {
  const parts = [
    "snippet",
    "contentDetails",
    "statistics",
    "status",
    "topicDetails",
    "brandingSettings",
    "localizations",
  ].join(",");

  const item = await fetchChannelResource(channelInput, apiKey, parts);
  const formatted = formatChannelObject(item);

  // Also fetch recent uploads from the channel's uploads playlist (if present)
  let recentUploads = [];
  const uploadsPlaylistId = item.contentDetails?.relatedPlaylists?.uploads;
  if (uploadsPlaylistId) {
    try {
      const uploadsRes = await fetch(
        `https://www.googleapis.com/youtube/v3/playlistItems?part=snippet,contentDetails,status&maxResults=10&playlistId=${uploadsPlaylistId}&key=${apiKey}`
      );
      if (uploadsRes.ok) {
        const uploadsData = await uploadsRes.json();
        const videoIds = (uploadsData.items || [])
          .map((v) => v.contentDetails?.videoId || v.snippet?.resourceId?.videoId)
          .filter(Boolean);

        const videoMap = await batchFetchVideos(videoIds, apiKey);
        recentUploads = (uploadsData.items || []).map((pItem) => {
          const vid = pItem.contentDetails?.videoId || pItem.snippet?.resourceId?.videoId;
          if (vid && videoMap.has(vid)) {
            return formatVideoObject(videoMap.get(vid), null);
          }
          return {
            videoId: vid,
            title: pItem.snippet?.title,
            publishedAt: pItem.snippet?.publishedAt,
            youtube_url: `https://www.youtube.com/watch?v=${vid}`,
            artwork: formatArtwork(pItem.snippet?.thumbnails?.high?.url, vid),
          };
        });
      }
    } catch {
      // Non-fatal: return channel info even if recent uploads fail
    }
  }

  return {
    type: "channel",
    ...formatted,
    recentUploads,
  };
}

// ============================================================================
// SINGLE VIDEO DETAILS (Video + Full Channel Details & Subscriber Count)
// ============================================================================
async function handleSingleVideo(videoId, apiKey) {
  const parts = [
    "snippet",
    "contentDetails",
    "statistics",
    "status",
    "topicDetails",
    "liveStreamingDetails",
    "recordingDetails",
    "player",
    "localizations",
    "paidProductPlacementDetails",
  ].join(",");

  const url = `https://www.googleapis.com/youtube/v3/videos?part=${parts}&maxWidth=1280&maxHeight=720&id=${videoId}&key=${apiKey}`;
  const res = await fetch(url);
  const data = await res.json();

  if (!res.ok) throw new Error(data.error?.message || "YouTube API Video Error");
  if (!data.items || data.items.length === 0) {
    const err = new Error("Video not found or is private.");
    err.status = 404;
    throw err;
  }

  const item = data.items[0];

  // Fetch full channel details (including subscriberCount)
  let channel = null;
  if (item.snippet?.channelId) {
    try {
      const channelParts =
        "snippet,contentDetails,statistics,status,topicDetails,brandingSettings,localizations";
      const channelItem = await fetchChannelResource(item.snippet.channelId, apiKey, channelParts);
      channel = formatChannelObject(channelItem);
    } catch {
      channel = null;
    }
  }

  return formatVideoObject(item, channel);
}

// ============================================================================
// PLAYLIST DETAILS (Playlist Metadata + Channel Details + Enriched Tracks)
// ============================================================================
async function handlePlaylist(playlistId, apiKey, pageToken = null) {
  const playlistMetaUrl = `https://www.googleapis.com/youtube/v3/playlists?part=snippet,contentDetails,status,player,localizations&id=${playlistId}&key=${apiKey}`;
  const itemsUrl = `https://www.googleapis.com/youtube/v3/playlistItems?part=snippet,contentDetails,status&maxResults=50&playlistId=${playlistId}${
    pageToken ? `&pageToken=${encodeURIComponent(pageToken)}` : ""
  }&key=${apiKey}`;

  const [metaRes, itemsRes] = await Promise.all([fetch(playlistMetaUrl), fetch(itemsUrl)]);
  const [metaData, itemsData] = await Promise.all([metaRes.json(), itemsRes.json()]);

  if (!itemsRes.ok) throw new Error(itemsData.error?.message || "YouTube API Playlist Error");

  const playlistInfo = metaData.items?.[0] || null;
  let channel = null;

  if (playlistInfo?.snippet?.channelId) {
    try {
      const channelItem = await fetchChannelResource(
        playlistInfo.snippet.channelId,
        apiKey,
        "snippet,contentDetails,statistics,status,topicDetails,brandingSettings,localizations"
      );
      channel = formatChannelObject(channelItem);
    } catch {
      channel = null;
    }
  }

  const rawItems = itemsData.items || [];
  const videoIds = rawItems
    .map((item) => item.contentDetails?.videoId || item.snippet?.resourceId?.videoId)
    .filter(Boolean);

  // Batch fetch full video details (1 quota unit for up to 50 videos)
  const videoMap = await batchFetchVideos(videoIds, apiKey);

  const tracks = rawItems.map((item) => {
    const videoId = item.contentDetails?.videoId || item.snippet?.resourceId?.videoId;
    const fullVideo = videoId ? videoMap.get(videoId) : null;

    if (fullVideo) {
      return {
        position: item.snippet?.position ?? null,
        playlistItemId: item.id,
        videoPublishedAt: item.contentDetails?.videoPublishedAt || null,
        ...formatVideoObject(fullVideo, null),
      };
    }

    return {
      position: item.snippet?.position ?? null,
      playlistItemId: item.id,
      title: item.snippet?.title,
      description: item.snippet?.description || null,
      artist_or_channel: item.snippet?.videoOwnerChannelTitle || item.snippet?.channelTitle,
      channelId: item.snippet?.videoOwnerChannelId || item.snippet?.channelId || null,
      videoId,
      publishedAt: item.snippet?.publishedAt || null,
      videoPublishedAt: item.contentDetails?.videoPublishedAt || null,
      status: item.status || null,
      music_url: `https://music.youtube.com/watch?v=${videoId}`,
      youtube_url: `https://www.youtube.com/watch?v=${videoId}`,
      artwork: formatArtwork(item.snippet?.thumbnails?.high?.url, videoId),
      thumbnails: item.snippet?.thumbnails || null,
    };
  });

  return {
    type: "playlist",
    playlistId,
    title: playlistInfo?.snippet?.title || null,
    description: playlistInfo?.snippet?.description || null,
    publishedAt: playlistInfo?.snippet?.publishedAt || null,
    defaultLanguage: playlistInfo?.snippet?.defaultLanguage || null,
    localized: playlistInfo?.snippet?.localized || null,
    localizations: playlistInfo?.localizations || null,
    thumbnails: playlistInfo?.snippet?.thumbnails || null,
    status: playlistInfo?.status || null,
    player: playlistInfo?.player || null,
    itemCount: playlistInfo?.contentDetails?.itemCount ?? tracks.length,
    total_tracks_returned: tracks.length,
    nextPageToken: itemsData.nextPageToken || null,
    prevPageToken: itemsData.prevPageToken || null,
    playlist_url: `https://www.youtube.com/playlist?list=${playlistId}`,
    music_playlist_url: `https://music.youtube.com/playlist?list=${playlistId}`,
    channel,
    tracks,
  };
}

// ============================================================================
// YOUTUBE MUSIC SEARCH (InnerTube + Optional API Enrichment + Data API Fallback)
// ============================================================================
async function handleMusicSearch(query, apiKey) {
  try {
    const ytmResponse = await fetch("https://music.youtube.com/youtubei/v1/search", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "User-Agent":
          "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36",
        Referer: "https://music.youtube.com/",
        Origin: "https://music.youtube.com",
      },
      body: JSON.stringify({
        context: {
          client: {
            clientName: "WEB_REMIX",
            clientVersion: "1.20240101.01.00",
            hl: "en",
            gl: "US",
          },
        },
        query: query,
        params: "EgWKAQIIAWoKEAkQBRAKEAMQBA==",
      }),
    });

    if (ytmResponse.ok) {
      const data = await ytmResponse.json();
      let songs = parseInnerTubeMusicSongs(data).slice(0, 10);

      if (songs.length > 0) {
        // Enrich search results with full video & channel stats if API key exists
        if (apiKey) {
          songs = await enrichSearchTracks(songs, apiKey);
        }

        return {
          type: "search_results",
          source: "youtube_music_catalog",
          query,
          count: songs.length,
          results: songs,
        };
      }
    }
  } catch (e) {
    console.warn("YouTube Music catalog search failed, falling back to Data API", e);
  }

  if (apiKey) {
    return await fallbackDataApiSearch(query, apiKey);
  }

  throw new Error("Failed to find songs in YouTube Music catalog.");
}

async function fallbackDataApiSearch(query, apiKey) {
  const url = `https://www.googleapis.com/youtube/v3/search?part=snippet&type=video&videoCategoryId=10&maxResults=10&q=${encodeURIComponent(
    query
  )}&key=${apiKey}`;
  const res = await fetch(url);
  const data = await res.json();

  if (!res.ok) throw new Error(data.error?.message || "YouTube API Search Error");

  const videoIds = (data.items || []).map((item) => item.id?.videoId).filter(Boolean);
  const videoMap = await batchFetchVideos(videoIds, apiKey);
  const channelIds = [
    ...new Set(
      Array.from(videoMap.values())
        .map((v) => v.snippet?.channelId)
        .filter(Boolean)
    ),
  ];
  const channelMap = await batchFetchChannels(channelIds, apiKey);

  const results = (data.items || []).map((item) => {
    const videoId = item.id.videoId;
    const fullVideo = videoMap.get(videoId);
    if (fullVideo) {
      const ch = channelMap.get(fullVideo.snippet?.channelId) || null;
      return formatVideoObject(fullVideo, ch ? formatChannelObject(ch) : null);
    }
    return {
      title: item.snippet.title,
      artist_or_channel: item.snippet.channelTitle,
      videoId,
      track_type: "video",
      music_url: `https://music.youtube.com/watch?v=${videoId}`,
      youtube_url: `https://www.youtube.com/watch?v=${videoId}`,
      artwork: formatArtwork(item.snippet.thumbnails?.high?.url, videoId),
    };
  });

  return {
    type: "search_results",
    source: "youtube_video_fallback",
    query,
    count: results.length,
    results,
  };
}

async function enrichSearchTracks(songs, apiKey) {
  try {
    const videoIds = songs.map((s) => s.videoId).filter(Boolean);
    const videoMap = await batchFetchVideos(videoIds, apiKey);

    const channelIds = [
      ...new Set(
        Array.from(videoMap.values())
          .map((v) => v.snippet?.channelId)
          .filter(Boolean)
      ),
    ];
    const channelMap = await batchFetchChannels(channelIds, apiKey);

    return songs.map((song) => {
      const v = videoMap.get(song.videoId);
      if (!v) return song;
      const ch = channelMap.get(v.snippet?.channelId);
      const formattedVideo = formatVideoObject(v, ch ? formatChannelObject(ch) : null);
      return {
        ...formattedVideo,
        // Preserve cleaner InnerTube song metadata where appropriate
        title: song.title || formattedVideo.title,
        artist_or_channel: song.artist_or_channel || formattedVideo.artist_or_channel,
        album: song.album || null,
        track_type: "official_song",
        artwork: song.artwork,
      };
    });
  } catch {
    return songs;
  }
}

// ============================================================================
// CHANNEL RESOLUTION & BATCH HELPERS
// ============================================================================
function isChannelInput(target) {
  return (
    /^UC[a-zA-Z0-9_-]{22}$/.test(target) ||
    /^@[a-zA-Z0-9_.-]+$/.test(target) ||
    /(?:youtube\.com|music\.youtube\.com)\/(?:channel\/UC[a-zA-Z0-9_-]{22}|@[a-zA-Z0-9_.-]+|(?:c|user)\/[a-zA-Z0-9_.-]+)/.test(
      target
    )
  );
}

async function fetchChannelResource(input, apiKey, parts) {
  const clean = input.trim();

  // 1. Direct Channel ID (UC...) or URL /channel/UC...
  const idMatch =
    clean.match(/\/channel\/(UC[a-zA-Z0-9_-]{22})/) ||
    (/^(UC[a-zA-Z0-9_-]{22})$/.test(clean) ? [, clean] : null);

  if (idMatch && idMatch[1]) {
    return await callChannelsApi(`id=${encodeURIComponent(idMatch[1])}`, parts, apiKey);
  }

  // 2. Handle (@name) or URL /@name
  const handleMatch =
    clean.match(/youtube\.com\/(@[a-zA-Z0-9_.-]+)/) ||
    (/^@[a-zA-Z0-9_.-]+$/.test(clean) ? [, clean] : null);

  if (handleMatch && handleMatch[1]) {
    return await callChannelsApi(`forHandle=${encodeURIComponent(handleMatch[1])}`, parts, apiKey);
  }

  // 3. Legacy /user/username
  const userMatch = clean.match(/youtube\.com\/user\/([a-zA-Z0-9_.-]+)/);
  if (userMatch && userMatch[1]) {
    try {
      return await callChannelsApi(`forUsername=${encodeURIComponent(userMatch[1])}`, parts, apiKey);
    } catch {
      return await callChannelsApi(`forHandle=${encodeURIComponent("@" + userMatch[1])}`, parts, apiKey);
    }
  }

  // 4. Legacy /c/customname or raw handle/name
  const customMatch = clean.match(/youtube\.com\/c\/([a-zA-Z0-9_.-]+)/);
  const nameCandidate = customMatch ? customMatch[1] : clean.replace(/^@/, "");

  try {
    return await callChannelsApi(`forHandle=${encodeURIComponent("@" + nameCandidate)}`, parts, apiKey);
  } catch {
    // Fallback to search.list (type=channel) if handle doesn't resolve
    const searchRes = await fetch(
      `https://www.googleapis.com/youtube/v3/search?part=snippet&type=channel&maxResults=1&q=${encodeURIComponent(
        nameCandidate
      )}&key=${apiKey}`
    );
    const searchData = await searchRes.json();
    const resolvedId = searchData.items?.[0]?.id?.channelId;
    if (!resolvedId) {
      const err = new Error("Channel not found.");
      err.status = 404;
      throw err;
    }
    return await callChannelsApi(`id=${encodeURIComponent(resolvedId)}`, parts, apiKey);
  }
}

async function callChannelsApi(filterParam, parts, apiKey) {
  const url = `https://www.googleapis.com/youtube/v3/channels?part=${parts}&${filterParam}&key=${apiKey}`;
  const res = await fetch(url);
  const data = await res.json();

  if (!res.ok) throw new Error(data.error?.message || "YouTube API Channel Error");
  if (!data.items || data.items.length === 0) {
    const err = new Error("Channel not found.");
    err.status = 404;
    throw err;
  }
  return data.items[0];
}

async function batchFetchVideos(videoIds, apiKey) {
  const map = new Map();
  if (!apiKey || !videoIds || videoIds.length === 0) return map;

  const uniqueIds = [...new Set(videoIds)].slice(0, 50);
  const parts =
    "snippet,contentDetails,statistics,status,topicDetails,liveStreamingDetails,recordingDetails,player,localizations,paidProductPlacementDetails";

  try {
    const res = await fetch(
      `https://www.googleapis.com/youtube/v3/videos?part=${parts}&maxWidth=1280&maxHeight=720&id=${uniqueIds.join(
        ","
      )}&key=${apiKey}`
    );
    if (!res.ok) return map;
    const data = await res.json();
    for (const item of data.items || []) {
      map.set(item.id, item);
    }
  } catch {
    // Ignore batch failures gracefully
  }
  return map;
}

async function batchFetchChannels(channelIds, apiKey) {
  const map = new Map();
  if (!apiKey || !channelIds || channelIds.length === 0) return map;

  const uniqueIds = [...new Set(channelIds)].slice(0, 50);
  const parts =
    "snippet,contentDetails,statistics,status,topicDetails,brandingSettings,localizations";

  try {
    const res = await fetch(
      `https://www.googleapis.com/youtube/v3/channels?part=${parts}&id=${uniqueIds.join(
        ","
      )}&key=${apiKey}`
    );
    if (!res.ok) return map;
    const data = await res.json();
    for (const item of data.items || []) {
      map.set(item.id, item);
    }
  } catch {
    // Ignore batch failures gracefully
  }
  return map;
}

// ============================================================================
// FORMATTERS & PARSERS
// ============================================================================
function formatVideoObject(item, channel) {
  const snippet = item.snippet || {};
  const contentDetails = item.contentDetails || {};
  const stats = item.statistics || {};
  const status = item.status || {};
  const isTopic = (snippet.channelTitle || "").toLowerCase().includes("- topic");

  const viewCount = toNum(stats.viewCount);
  const likeCount = toNum(stats.likeCount);
  const favoriteCount = toNum(stats.favoriteCount);
  const commentCount = toNum(stats.commentCount);

  return {
    type: "track",
    track_type: isTopic ? "official_song" : "video",
    videoId: item.id,
    title: snippet.title,
    description: snippet.description || null,
    artist_or_channel: snippet.channelTitle,
    channelId: snippet.channelId,
    publishedAt: snippet.publishedAt,
    tags: snippet.tags || [],
    categoryId: snippet.categoryId || null,
    categoryName: YOUTUBE_CATEGORIES[snippet.categoryId] || null,
    liveBroadcastContent: snippet.liveBroadcastContent || "none",
    defaultLanguage: snippet.defaultLanguage || null,
    defaultAudioLanguage: snippet.defaultAudioLanguage || null,
    localized: snippet.localized || null,
    localizations: item.localizations || null,
    duration: parseDuration(contentDetails.duration),
    contentDetails: {
      dimension: contentDetails.dimension || null,
      definition: contentDetails.definition || null,
      caption: contentDetails.caption === "true",
      licensedContent: Boolean(contentDetails.licensedContent),
      contentRating: contentDetails.contentRating || {},
      projection: contentDetails.projection || null,
      regionRestriction: contentDetails.regionRestriction || null,
      hasCustomThumbnail: contentDetails.hasCustomThumbnail ?? null,
    },
    statistics: {
      viewCount,
      formattedViewCount: formatCompactNumber(viewCount),
      likeCount,
      formattedLikeCount: formatCompactNumber(likeCount),
      favoriteCount,
      commentCount,
      formattedCommentCount: formatCompactNumber(commentCount),
    },
    status: {
      uploadStatus: status.uploadStatus || null,
      privacyStatus: status.privacyStatus || null,
      publishAt: status.publishAt || null,
      license: status.license || null,
      embeddable: status.embeddable ?? null,
      publicStatsViewable: status.publicStatsViewable ?? null,
      madeForKids: status.madeForKids ?? null,
      selfDeclaredMadeForKids: status.selfDeclaredMadeForKids ?? null,
    },
    topicDetails: item.topicDetails || null,
    liveStreamingDetails: item.liveStreamingDetails
      ? {
          actualStartTime: item.liveStreamingDetails.actualStartTime || null,
          actualEndTime: item.liveStreamingDetails.actualEndTime || null,
          scheduledStartTime: item.liveStreamingDetails.scheduledStartTime || null,
          scheduledEndTime: item.liveStreamingDetails.scheduledEndTime || null,
          concurrentViewers: toNum(item.liveStreamingDetails.concurrentViewers),
          activeLiveChatId: item.liveStreamingDetails.activeLiveChatId || null,
        }
      : null,
    recordingDetails: item.recordingDetails || null,
    paidProductPlacementDetails: item.paidProductPlacementDetails || null,
    player: item.player || null,
    music_url: `https://music.youtube.com/watch?v=${item.id}`,
    youtube_url: `https://www.youtube.com/watch?v=${item.id}`,
    artwork: formatArtwork(snippet.thumbnails?.high?.url, item.id),
    thumbnails: snippet.thumbnails || null,
    channel: channel || undefined,
  };
}

function formatChannelObject(item) {
  const snippet = item.snippet || {};
  const stats = item.statistics || {};
  const branding = item.brandingSettings || {};
  const hiddenSubs = Boolean(stats.hiddenSubscriberCount);

  const subscriberCount = hiddenSubs ? null : toNum(stats.subscriberCount);
  const viewCount = toNum(stats.viewCount);
  const videoCount = toNum(stats.videoCount);

  return {
    channelId: item.id,
    title: snippet.title,
    description: snippet.description || null,
    customUrl: snippet.customUrl || null,
    publishedAt: snippet.publishedAt || null,
    country: snippet.country || branding.channel?.country || null,
    defaultLanguage: snippet.defaultLanguage || branding.channel?.defaultLanguage || null,
    localized: snippet.localized || null,
    localizations: item.localizations || null,
    channel_url: `https://www.youtube.com/channel/${item.id}`,
    handle_url: snippet.customUrl ? `https://www.youtube.com/${snippet.customUrl}` : null,
    music_channel_url: `https://music.youtube.com/channel/${item.id}`,
    statistics: {
      subscriberCount,
      formattedSubscriberCount: hiddenSubs ? "Hidden" : formatCompactNumber(subscriberCount),
      hiddenSubscriberCount: hiddenSubs,
      viewCount,
      formattedViewCount: formatCompactNumber(viewCount),
      videoCount,
      formattedVideoCount: formatCompactNumber(videoCount),
    },
    thumbnails: snippet.thumbnails || null,
    bannerExternalUrl: branding.image?.bannerExternalUrl || null,
    brandingSettings: branding.channel || null,
    relatedPlaylists: item.contentDetails?.relatedPlaylists || null,
    status: item.status || null,
    topicDetails: item.topicDetails || null,
  };
}

function parseInnerTubeMusicSongs(data) {
  const tracks = [];
  const seenIds = new Set();

  function walk(node) {
    if (!node || typeof node !== "object") return;

    if (node.musicResponsiveListItemRenderer) {
      const item = node.musicResponsiveListItemRenderer;
      const flex = item.flexColumns || [];

      const col0Runs = flex[0]?.musicResponsiveListItemFlexColumnRenderer?.text?.runs || [];
      const title = col0Runs.map((r) => r.text).join("").trim();

      const navEndpoint =
        col0Runs[0]?.navigationEndpoint ||
        item.navigationEndpoint ||
        item.overlay?.musicItemThumbnailOverlayRenderer?.content?.musicPlayButtonRenderer
          ?.playNavigationEndpoint;
      const videoId = navEndpoint?.watchEndpoint?.videoId || item.playlistItemData?.videoId;

      if (videoId && title && !seenIds.has(videoId)) {
        seenIds.add(videoId);

        const col1Runs = flex[1]?.musicResponsiveListItemFlexColumnRenderer?.text?.runs || [];
        const artist = col1Runs[0]?.text || "Unknown Artist";

        const durationRun = col1Runs.find((r) => /^\d+:\d+(:\d+)?$/.test(r.text?.trim()));
        const duration = durationRun ? durationRun.text.trim() : null;

        const albumRun =
          col1Runs.length >= 3 && col1Runs[1]?.text?.includes("•") ? col1Runs[2]?.text : null;

        const thumbs = item.thumbnail?.musicThumbnailRenderer?.thumbnail?.thumbnails || [];
        const rawThumb = thumbs[thumbs.length - 1]?.url || null;

        tracks.push({
          title,
          artist_or_channel: artist,
          album: albumRun || null,
          duration,
          videoId,
          track_type: "official_song",
          music_url: `https://music.youtube.com/watch?v=${videoId}`,
          youtube_url: `https://www.youtube.com/watch?v=${videoId}`,
          artwork: formatArtwork(rawThumb, videoId),
        });
      }
      return;
    }

    if (Array.isArray(node)) {
      for (const el of node) walk(el);
    } else {
      for (const k of Object.keys(node)) walk(node[k]);
    }
  }

  walk(data);
  return tracks;
}

function formatArtwork(rawUrl, videoId) {
  let highRes = rawUrl;
  if (rawUrl && rawUrl.includes("googleusercontent.com")) {
    highRes = rawUrl.replace(/=w\d+-h\d+.*$/, "=w1200-h1200-l90-rj");
  } else {
    highRes = `https://i.ytimg.com/vi/${videoId}/maxresdefault.jpg`;
  }

  return {
    maxres: highRes,
    high: rawUrl || `https://i.ytimg.com/vi/${videoId}/hqdefault.jpg`,
    default: `https://i.ytimg.com/vi/${videoId}/default.jpg`,
  };
}

function parseDuration(iso) {
  if (!iso) return null;
  const match = iso.match(/PT(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?/);
  if (!match) return { raw: iso, formatted: null, totalSeconds: 0 };

  const hours = parseInt(match[1] || 0, 10);
  const minutes = parseInt(match[2] || 0, 10);
  const seconds = parseInt(match[3] || 0, 10);
  const totalSeconds = hours * 3600 + minutes * 60 + seconds;

  const formatted =
    hours > 0
      ? `${hours}:${String(minutes).padStart(2, "0")}:${String(seconds).padStart(2, "0")}`
      : `${minutes}:${String(seconds).padStart(2, "0")}`;

  return { raw: iso, formatted, totalSeconds };
}

function toNum(val) {
  if (val === undefined || val === null || val === "") return null;
  const n = Number(val);
  return Number.isNaN(n) ? null : n;
}

function formatCompactNumber(num) {
  if (num === null || num === undefined) return null;
  if (num < 1000) return String(num);
  return new Intl.NumberFormat("en-US", {
    notation: "compact",
    maximumFractionDigits: 2,
  }).format(num);
}

const YOUTUBE_CATEGORIES = {
  1: "Film & Animation",
  2: "Autos & Vehicles",
  10: "Music",
  15: "Pets & Animals",
  17: "Sports",
  18: "Short Movies",
  19: "Travel & Events",
  20: "Gaming",
  21: "Videoblogging",
  22: "People & Blogs",
  23: "Comedy",
  24: "Entertainment",
  25: "News & Politics",
  26: "Howto & Style",
  27: "Education",
  28: "Science & Technology",
  29: "Nonprofits & Activism",
  30: "Movies",
  31: "Anime/Animation",
  32: "Action/Adventure",
  33: "Classics",
  34: "Comedy",
  35: "Documentary",
  36: "Drama",
  37: "Family",
  38: "Foreign",
  39: "Horror",
  40: "Sci-Fi/Fantasy",
  41: "Thriller",
  42: "Shorts",
  43: "Shows",
  44: "Trailers",
};