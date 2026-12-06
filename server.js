const express = require('express');
const cors = require('cors');
const axios = require('axios');
const path = require('path');
const https = require('https');
const fs = require('fs');
const { spawn, execSync } = require('child_process');
const crypto = require('crypto');

const app = express();
const PORT = process.env.PORT || 3000;

// Enable CORS and JSON parsing
app.use(cors());
app.use(express.json());

// Serve static files from public directory
app.use(express.static(path.join(__dirname, 'public')));

/**
 * Helper: Follow short URL redirect (302) to get full Douyin URL
 * Uses maxRedirects: 0 to get Location header immediately without being blocked by 403 anti-bot pages
 */
async function expandUrl(shortUrl) {
  try {
    console.log("Expanding short URL:", shortUrl);
    const response = await axios.get(shortUrl, {
      headers: {
        'User-Agent': 'Mozilla/5.0 (iPhone; CPU iPhone OS 16_6 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/16.6 Mobile/15E148 Safari/604.1',
        'Accept': 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
        'Accept-Language': 'zh-CN,zh;q=0.9,en-US;q=0.8,en;q=0.7'
      },
      maxRedirects: 0,
      validateStatus: (status) => status >= 200 && status < 400,
      httpsAgent: new https.Agent({ rejectUnauthorized: false })
    });

    if (response.headers && response.headers.location) {
      console.log("Found redirect Location header:", response.headers.location);
      return response.headers.location;
    }
    return shortUrl;
  } catch (error) {
    if (error.response && error.response.headers && error.response.headers.location) {
      console.log("Caught redirect Location from error status:", error.response.headers.location);
      return error.response.headers.location;
    }
    console.warn("Failed to expand URL, using original:", error.message);
    return shortUrl;
  }
}

/**
 * Helper: Extract Douyin Video ID from various URL formats
 */
function extractVideoId(targetUrl) {
  if (!targetUrl) return null;
  const match = targetUrl.match(/(?:video|note)\/(\d+)/) ||
                targetUrl.match(/modal_id=(\d+)/) ||
                targetUrl.match(/item_ids=(\d+)/) ||
                targetUrl.match(/(\d{18,20})/);
  return match ? (match[1] || match[2] || match[3] || match[4]) : null;
}

/**
 * ============================================================================
 * Douyin Video Extraction & Parser Module (Multi-Tier Architecture)
 * ============================================================================
 */

let cachedTtwid = null;
let ttwidExpireTime = 0;

/**
 * Acquire and cache valid ttwid cookie required by Douyin's official web APIs
 */
async function getTtwidCookie() {
  if (cachedTtwid && Date.now() < ttwidExpireTime) {
    return cachedTtwid;
  }

  // Method A: Bytedance ttwid register service
  try {
    const postData = {
      region: "cn",
      aid: 1768,
      needFid: false,
      service: "www.ixigua.com",
      migrate_info: { ticket: "", source: "node" },
      cbUrlProtocol: "https",
      union: true
    };
    const response = await axios.post("https://ttwid.bytedance.com/ttwid/union/register/callback/", postData, {
      headers: {
        "Content-Type": "application/json",
        "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/122.0.0.0 Safari/537.36"
      },
      timeout: 5000,
      httpsAgent: new https.Agent({ rejectUnauthorized: false })
    });

    const setCookies = response.headers["set-cookie"];
    if (setCookies) {
      for (const cookieStr of setCookies) {
        const match = cookieStr.match(/ttwid=([^;]+)/);
        if (match) {
          cachedTtwid = match[1];
          ttwidExpireTime = Date.now() + 12 * 60 * 60 * 1000;
          console.log("Acquired fresh ttwid cookie successfully");
          return cachedTtwid;
        }
      }
    }
  } catch (err) {
    console.warn("Acquiring ttwid via register failed:", err.message);
  }

  // Method B: Douyin homepage fallback
  try {
    const res = await axios.get("https://www.douyin.com/?recommend=1", {
      headers: {
        "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/122.0.0.0 Safari/537.36"
      },
      timeout: 5000,
      httpsAgent: new https.Agent({ rejectUnauthorized: false })
    });

    const setCookies = res.headers["set-cookie"];
    if (setCookies) {
      for (const cookieStr of setCookies) {
        const match = cookieStr.match(/ttwid=([^;]+)/);
        if (match) {
          cachedTtwid = match[1];
          ttwidExpireTime = Date.now() + 12 * 60 * 60 * 1000;
          return cachedTtwid;
        }
      }
    }
  } catch (err) {
    console.warn("Acquiring ttwid via homepage failed:", err.message);
  }

  return "";
}

/**
 * METHOD 0 (Fastest & Most Official): Douyin Mobile App Feed API
 * Connects directly to aweme.snssdk.com without requiring cookies or signatures
 */
async function parseAwemeFeed(videoId) {
  if (!videoId) return null;
  try {
    console.log("Querying Aweme Mobile Feed API for ID:", videoId);
    const feedUrl = `https://aweme.snssdk.com/aweme/v1/feed/?aweme_id=${videoId}`;
    const response = await axios.get(feedUrl, {
      headers: {
        'User-Agent': 'com.ss.android.ugc.aweme/160101 (Linux; U; Android 10; zh_CN; Pixel 4; Build/QQ3A.200805.001; Cronet/TTNetVersion:b4d74d15 2020-04-23 QuicVersion:0144d358 2020-03-24)',
        'Accept': 'application/json'
      },
      timeout: 8000,
      httpsAgent: new https.Agent({ rejectUnauthorized: false })
    });

    if (response.data) {
      if (response.data.status_code === 2154 || (Array.isArray(response.data.aweme_list) && response.data.aweme_list.length === 0)) {
        console.warn("Aweme Feed returned status 2154: Video was deleted or set to private on Douyin");
        return { isDeletedOrPrivate: true };
      }

      if (response.data.aweme_list && response.data.aweme_list.length > 0) {
        const item = response.data.aweme_list[0];
        const desc = item.desc || "Video Douyin";
        const authorName = item.author ? item.author.nickname : "Douyin Creator";
        const authorAvatar = (item.author && item.author.avatar_thumb && item.author.avatar_thumb.url_list)
          ? item.author.avatar_thumb.url_list[0]
          : "https://lf1-cdn-tos.bytescm.com/obj/static/douyin/logo.png";
        const cover = (item.video && item.video.cover && item.video.cover.url_list)
          ? item.video.cover.url_list[0]
          : "";

        let videoUrl = "";
        if (item.video && item.video.play_addr && item.video.play_addr.uri) {
          videoUrl = `https://aweme.snssdk.com/aweme/v1/play/?video_id=${item.video.play_addr.uri}&ratio=1080p&line=0`;
        } else if (item.video && item.video.play_addr && item.video.play_addr.url_list && item.video.play_addr.url_list.length > 0) {
          videoUrl = item.video.play_addr.url_list[0].replace('playwm', 'play');
        }

        const images = [];
        if (item.images && item.images.length > 0) {
          item.images.forEach(img => {
            if (img.url_list && img.url_list.length > 0) images.push(img.url_list[0]);
          });
        }
        const isAlbum = images.length > 0;

        let musicUrl = "";
        let musicTitle = "Âm thanh gốc";
        if (item.music && item.music.play_url && item.music.play_url.url_list && item.music.play_url.url_list.length > 0) {
          musicUrl = item.music.play_url.url_list[0];
          musicTitle = item.music.title || "Âm thanh gốc";
        }

        if (videoUrl || isAlbum) {
          return {
            id: videoId,
            title: desc,
            author: { name: authorName, avatar: authorAvatar },
            cover,
            videoUrl,
            musicUrl,
            musicTitle,
            hasVideo: !isAlbum && !!videoUrl,
            images,
            isAlbum
          };
        }
      }
    }
  } catch (err) {
    console.warn("parseAwemeFeed error:", err.message);
  }
  return null;
}

/**
 * METHOD 1 (Primary): Official Douyin Web Detail API with ttwid cookie
 * Bypasses 403 anti-bot restrictions and directly returns 1080p stream
 */
async function parseDouyinWebDetail(videoId) {
  if (!videoId) return null;
  try {
    console.log("Querying Douyin Web Detail API for ID:", videoId);
    const ttwid = await getTtwidCookie();
    const apiUrl = `https://www.douyin.com/aweme/v1/web/aweme/detail/?aweme_id=${videoId}&device_platform=webapp&aid=6383&channel=channel_pc_web&pc_client_type=1&version_code=190500&version_name=19.5.0`;

    const headers = {
      'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/122.0.0.0 Safari/537.36',
      'Referer': `https://www.douyin.com/video/${videoId}`,
      'Accept': 'application/json, text/plain, */*',
      'Accept-Language': 'zh-CN,zh;q=0.9,en;q=0.8'
    };
    if (ttwid) {
      headers['Cookie'] = `ttwid=${ttwid}; passport_csrf_token=none`;
    }

    const response = await axios.get(apiUrl, {
      headers,
      timeout: 9000,
      httpsAgent: new https.Agent({ rejectUnauthorized: false })
    });

    if (response.data && response.data.aweme_detail) {
      const item = response.data.aweme_detail;
      const desc = item.desc || "Video Douyin";
      const authorName = item.author ? item.author.nickname : "Douyin Creator";
      const authorAvatar = (item.author && item.author.avatar_thumb && item.author.avatar_thumb.url_list)
        ? item.author.avatar_thumb.url_list[0]
        : "https://lf1-cdn-tos.bytescm.com/obj/static/douyin/logo.png";
      const cover = (item.video && item.video.cover && item.video.cover.url_list)
        ? item.video.cover.url_list[0]
        : "";

      let videoUrl = "";
      if (item.video && item.video.play_addr && item.video.play_addr.uri) {
        videoUrl = `https://aweme.snssdk.com/aweme/v1/play/?video_id=${item.video.play_addr.uri}&ratio=1080p&line=0`;
      } else if (item.video && item.video.play_addr && item.video.play_addr.url_list && item.video.play_addr.url_list.length > 0) {
        videoUrl = item.video.play_addr.url_list[0].replace('playwm', 'play');
      }

      const images = [];
      if (item.images && item.images.length > 0) {
        item.images.forEach(img => {
          if (img.url_list && img.url_list.length > 0) {
            images.push(img.url_list[0]);
          }
        });
      }
      const isAlbum = images.length > 0;

      let musicUrl = "";
      let musicTitle = "Âm thanh gốc";
      if (item.music && item.music.play_url && item.music.play_url.url_list && item.music.play_url.url_list.length > 0) {
        musicUrl = item.music.play_url.url_list[0];
        musicTitle = item.music.title || "Âm thanh gốc";
      }

      if (videoUrl || isAlbum) {
        return {
          id: videoId,
          title: desc,
          author: { name: authorName, avatar: authorAvatar },
          cover,
          videoUrl,
          musicUrl,
          musicTitle,
          hasVideo: !isAlbum && !!videoUrl,
          images,
          isAlbum
        };
      }
    }
  } catch (err) {
    console.warn("parseDouyinWebDetail error:", err.message);
  }
  return null;
}

/**
 * METHOD 2: Parse Douyin Desktop SSR HTML (Universal Data Rehydration)
 */
async function parseDouyinSSRHtml(videoId) {
  if (!videoId) return null;
  try {
    console.log("Fetching Douyin desktop SSR page for ID:", videoId);
    const ttwid = await getTtwidCookie();
    const pageUrl = `https://www.douyin.com/video/${videoId}`;
    const headers = {
      'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/122.0.0.0 Safari/537.36',
      'Referer': 'https://www.douyin.com/',
      'Accept': 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
      'Accept-Language': 'zh-CN,zh;q=0.9'
    };
    if (ttwid) headers['Cookie'] = `ttwid=${ttwid}`;

    const response = await axios.get(pageUrl, {
      headers,
      timeout: 10000,
      httpsAgent: new https.Agent({ rejectUnauthorized: false })
    });

    const html = response.data;
    if (!html || typeof html !== 'string') return null;

    // Check __UNIVERSAL_DATA_FOR_REHYDRATION__
    const univMatch = html.match(/<script id="__UNIVERSAL_DATA_FOR_REHYDRATION__" type="application\/json">([\s\S]*?)<\/script>/);
    if (univMatch) {
      try {
        const json = JSON.parse(univMatch[1]);
        const defaultScope = json.__DEFAULT_SCOPE__ || {};
        
        let itemStruct = null;
        for (const k in defaultScope) {
          if (defaultScope[k] && defaultScope[k].itemInfo && defaultScope[k].itemInfo.itemStruct) {
            itemStruct = defaultScope[k].itemInfo.itemStruct;
            break;
          }
          if (defaultScope[k] && defaultScope[k].awemeDetail) {
            itemStruct = defaultScope[k].awemeDetail;
            break;
          }
        }

        if (itemStruct) {
          const desc = itemStruct.desc || "Video Douyin";
          const authorName = itemStruct.author ? itemStruct.author.nickname : "Douyin Creator";
          const authorAvatar = (itemStruct.author && itemStruct.author.avatar_thumb && itemStruct.author.avatar_thumb.url_list)
            ? itemStruct.author.avatar_thumb.url_list[0]
            : "https://lf1-cdn-tos.bytescm.com/obj/static/douyin/logo.png";
          const cover = (itemStruct.video && itemStruct.video.cover && itemStruct.video.cover.url_list)
            ? itemStruct.video.cover.url_list[0]
            : "";

          let videoUrl = "";
          if (itemStruct.video && itemStruct.video.play_addr && itemStruct.video.play_addr.uri) {
            videoUrl = `https://aweme.snssdk.com/aweme/v1/play/?video_id=${itemStruct.video.play_addr.uri}&ratio=1080p&line=0`;
          } else if (itemStruct.video && itemStruct.video.play_addr && itemStruct.video.play_addr.url_list) {
            videoUrl = itemStruct.video.play_addr.url_list[0].replace('playwm', 'play');
          }

          const images = [];
          if (itemStruct.images && itemStruct.images.length > 0) {
            itemStruct.images.forEach(img => {
              if (img.url_list && img.url_list.length > 0) images.push(img.url_list[0]);
            });
          }
          const isAlbum = images.length > 0;

          if (videoUrl || isAlbum) {
            return {
              id: videoId,
              title: desc,
              author: { name: authorName, avatar: authorAvatar },
              cover,
              videoUrl,
              musicUrl: (itemStruct.music && itemStruct.music.play_url && itemStruct.music.play_url.url_list) ? itemStruct.music.play_url.url_list[0] : "",
              musicTitle: itemStruct.music ? (itemStruct.music.title || "Âm thanh gốc") : "Âm thanh gốc",
              hasVideo: !isAlbum && !!videoUrl,
              images,
              isAlbum
            };
          }
        }
      } catch (e) {
        console.warn("Parse universal data error:", e.message);
      }
    }

    // Fallback regex in HTML
    const uriMatch = html.match(/"play_addr":\s*\{\s*"uri":\s*"([^"]+)"/) ||
                     html.match(/"vid":\s*"([^"]+)"/) ||
                     html.match(/video_id=([a-zA-Z0-9_\-]+)/);
    const titleMatch = html.match(/<title>([^<]+)<\/title>/);
    if (uriMatch) {
      const uri = uriMatch[1];
      const videoUrl = `https://aweme.snssdk.com/aweme/v1/play/?video_id=${uri}&ratio=1080p&line=0`;
      let cleanTitle = titleMatch ? titleMatch[1].replace(/- 抖音.*/, '').trim() : "Video Douyin";
      return {
        id: videoId,
        title: cleanTitle,
        author: { name: "Douyin Creator", avatar: "https://lf1-cdn-tos.bytescm.com/obj/static/douyin/logo.png" },
        cover: "",
        videoUrl,
        musicUrl: "",
        musicTitle: "Âm thanh gốc",
        hasVideo: true,
        images: [],
        isAlbum: false
      };
    }
  } catch (err) {
    console.warn("parseDouyinSSRHtml error:", err.message);
  }
  return null;
}

/**
 * METHOD 3: Parse video using TikWM API
 */
async function parseTikWM(targetUrl) {
  try {
    console.log("Querying TikWM API for:", targetUrl);
    const response = await axios.post('https://www.tikwm.com/api/', new URLSearchParams({
      url: targetUrl,
      hd: '1'
    }), {
      headers: {
        'Content-Type': 'application/x-www-form-urlencoded',
        'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/122.0.0.0 Safari/537.36'
      },
      timeout: 10000,
      httpsAgent: new https.Agent({ rejectUnauthorized: false })
    });

    if (response.data && response.data.code === 0 && response.data.data) {
      const item = response.data.data;
      const isAlbum = item.images && item.images.length > 0;
      const videoUrl = item.hdplay || item.play;

      if (videoUrl || isAlbum) {
        let cleanVideoUrl = videoUrl ? (videoUrl.startsWith('//') ? 'https:' + videoUrl : videoUrl) : '';
        if (cleanVideoUrl.startsWith('/')) {
          cleanVideoUrl = 'https://www.tikwm.com' + cleanVideoUrl;
        }

        return {
          id: item.id || "douyin",
          title: item.title || "Video Douyin",
          author: {
            name: (item.author && item.author.nickname) ? item.author.nickname : "Douyin Creator",
            avatar: (item.author && item.author.avatar) ? item.author.avatar : "https://lf1-cdn-tos.bytescm.com/obj/static/douyin/logo.png"
          },
          cover: item.cover || "",
          videoUrl: cleanVideoUrl,
          musicUrl: item.music || "",
          musicTitle: item.music_info ? item.music_info.title : "Âm thanh gốc",
          hasVideo: !isAlbum && !!cleanVideoUrl,
          images: item.images || [],
          isAlbum: isAlbum
        };
      }
    }
  } catch (error) {
    console.warn("TikWM parsing error:", error.message);
  }
  return null;
}

/**
 * METHOD 4: Pearktrue Public Douyin API
 */
async function parsePearktrue(targetUrl) {
  try {
    console.log("Querying Pearktrue API for:", targetUrl);
    const response = await axios.get(`https://api.pearktrue.cn/api/douyin/?url=${encodeURIComponent(targetUrl)}`, {
      headers: {
        'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36'
      },
      timeout: 8000,
      httpsAgent: new https.Agent({ rejectUnauthorized: false })
    });

    if (response.data && response.data.code === 200 && response.data.data) {
      const item = response.data.data;
      const images = item.images || [];
      const isAlbum = images.length > 0;
      return {
        id: "douyin",
        title: item.title || "Video Douyin",
        author: {
          name: item.author || "Douyin Creator",
          avatar: item.avatar || "https://lf1-cdn-tos.bytescm.com/obj/static/douyin/logo.png"
        },
        cover: item.cover || "",
        videoUrl: item.url || "",
        musicUrl: item.music || "",
        musicTitle: "Âm thanh gốc",
        hasVideo: !isAlbum && !!item.url,
        images,
        isAlbum
      };
    }
  } catch (e) {
    console.warn("Pearktrue API error:", e.message);
  }
  return null;
}

/**
 * METHOD 5: Scrape iesdouyin share HTML page
 */
async function parseIesdouyinShare(videoId) {
  if (!videoId) return null;
  try {
    console.log("Scraping iesdouyin share HTML page for video ID:", videoId);
    const shareUrl = `https://www.iesdouyin.com/share/video/${videoId}/`;
    const response = await axios.get(shareUrl, {
      headers: {
        'User-Agent': 'Mozilla/5.0 (iPhone; CPU iPhone OS 16_6 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/16.6 Mobile/15E148 Safari/604.1',
        'Accept': 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
        'Accept-Language': 'zh-CN,zh;q=0.9,en-US;q=0.8,en;q=0.7'
      },
      timeout: 10000,
      httpsAgent: new https.Agent({ rejectUnauthorized: false })
    });

    const html = response.data;
    if (!html || typeof html !== 'string') return null;

    const renderDataMatch = html.match(/<script id="RENDER_DATA" type="application\/json">([\s\S]*?)<\/script>/) ||
                            html.match(/window\._ROUTER_DATA\s*=\s*([\s\S]*?);<\/script>/);

    if (renderDataMatch) {
      try {
        const decoded = decodeURIComponent(renderDataMatch[1]);
        const json = JSON.parse(decoded);

        let item = null;
        if (json.itemInfo && json.itemInfo.itemStruct) {
          item = json.itemInfo.itemStruct;
        } else {
          for (const key in json) {
            if (json[key] && json[key].itemStruct) {
              item = json[key].itemStruct;
              break;
            }
          }
        }

        if (item) {
          const desc = item.desc || "Video Douyin";
          const authorName = item.author ? item.author.nickname : "Douyin Creator";
          const authorAvatar = (item.author && item.author.avatar_thumb && item.author.avatar_thumb.url_list) 
            ? item.author.avatar_thumb.url_list[0] 
            : "https://lf1-cdn-tos.bytescm.com/obj/static/douyin/logo.png";
          const cover = (item.video && item.video.cover && item.video.cover.url_list) 
            ? item.video.cover.url_list[0] 
            : "";

          let videoUrl = "";
          if (item.video && item.video.play_addr && item.video.play_addr.uri) {
            videoUrl = `https://aweme.snssdk.com/aweme/v1/play/?video_id=${item.video.play_addr.uri}&ratio=1080p&line=0`;
          } else if (item.video && item.video.play_addr && item.video.play_addr.url_list) {
            videoUrl = item.video.play_addr.url_list[0].replace('playwm', 'play');
          }

          const images = [];
          if (item.images && item.images.length > 0) {
            item.images.forEach(img => {
              if (img.url_list && img.url_list.length > 0) {
                images.push(img.url_list[0]);
              }
            });
          }
          const isAlbum = images.length > 0;

          if (videoUrl || isAlbum) {
            return {
              id: videoId,
              title: desc,
              author: { name: authorName, avatar: authorAvatar },
              cover: cover,
              videoUrl: videoUrl,
              musicUrl: (item.music && item.music.play_url && item.music.play_url.url_list) ? item.music.play_url.url_list[0] : "",
              musicTitle: item.music ? (item.music.title || "Âm thanh gốc") : "Âm thanh gốc",
              hasVideo: !isAlbum && !!videoUrl,
              images: images,
              isAlbum: isAlbum
            };
          }
        }
      } catch (err) {
        console.warn("Error parsing RENDER_DATA JSON:", err.message);
      }
    }

    const videoUriMatch = html.match(/"play_addr":\s*\{\s*"uri":\s*"([^"]+)"/) ||
                          html.match(/"vid":\s*"([^"]+)"/) ||
                          html.match(/video_id=([a-zA-Z0-9_\-]+)/);

    const descMatch = html.match(/"desc":\s*"([^"]+)"/) || html.match(/<title>(.*?)<\/title>/);
    const nicknameMatch = html.match(/"nickname":\s*"([^"]+)"/);

    if (videoUriMatch) {
      const uri = videoUriMatch[1];
      const playUrl = `https://aweme.snssdk.com/aweme/v1/play/?video_id=${uri}&ratio=1080p&line=0`;
      
      let rawTitle = descMatch ? descMatch[1].replace(/ - 抖音.*/, '') : `Video Douyin #${videoId}`;
      try { rawTitle = decodeURIComponent(JSON.parse(`"${rawTitle}"`)); } catch(e){}

      return {
        id: videoId,
        title: rawTitle,
        author: {
          name: nicknameMatch ? nicknameMatch[1] : "Douyin Creator",
          avatar: "https://lf1-cdn-tos.bytescm.com/obj/static/douyin/logo.png"
        },
        cover: "",
        videoUrl: playUrl,
        musicUrl: "",
        musicTitle: "Âm thanh gốc",
        hasVideo: true,
        images: [],
        isAlbum: false
      };
    }

  } catch (error) {
    console.warn("parseIesdouyinShare failed:", error.message);
  }
  return null;
}

/**
 * METHOD 6: Parse video using Vvhan Douyin API (Safe fallback)
 */
async function parseVvhan(targetUrl) {
  try {
    console.log("Querying Vvhan API for URL:", targetUrl);
    const apiUrl = `https://api.vvhan.com/api/douyin?url=${encodeURIComponent(targetUrl)}`;
    const response = await axios.get(apiUrl, {
      headers: {
        'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36'
      },
      timeout: 5000,
      httpsAgent: new https.Agent({ rejectUnauthorized: false })
    });

    if (response.data && (response.data.success || response.data.url)) {
      const data = response.data;
      return {
        id: "douyin",
        title: data.title || "Video Douyin",
        author: {
          name: data.author || "Douyin Creator",
          avatar: data.avatar || "https://lf1-cdn-tos.bytescm.com/obj/static/douyin/logo.png"
        },
        cover: data.cover || "",
        videoUrl: data.url || "",
        musicUrl: (data.music && data.music.url) ? data.music.url : "",
        musicTitle: (data.music && data.music.title) ? data.music.title : "Âm thanh gốc",
        hasVideo: !!data.url,
        images: data.images || [],
        isAlbum: Array.isArray(data.images) && data.images.length > 0
      };
    }
  } catch (error) {
    // Gracefully ignore network/DNS error
  }
  return null;
}

/**
 * API Endpoint: Analyze Douyin Link
 */
app.post('/api/analyze', async (req, res) => {
  const { url } = req.body;

  if (!url) {
    return res.status(400).json({ success: false, error: "Đường dẫn video không được để trống." });
  }

  let inputStr = url.trim();
  let targetUrl = '';

  const idOnlyMatch = inputStr.match(/\b(\d{18,20})\b/);
  const urlRegex = /(https?:\/\/[^\s\u4e00-\u9fa5【】]+)/i;
  const matchUrl = inputStr.match(urlRegex);

  if (matchUrl) {
    targetUrl = matchUrl[0].trim().replace(/[,\.\?!;\:\s]+$/, '');
  } else if (idOnlyMatch) {
    targetUrl = `https://www.douyin.com/video/${idOnlyMatch[1]}`;
  } else {
    return res.status(400).json({ success: false, error: "Không tìm thấy liên kết hoặc ID video hợp lệ trong nội dung đã nhập." });
  }

  if (!targetUrl.includes('douyin.com') && !targetUrl.includes('tiktok.com') && !targetUrl.includes('iesdouyin.com')) {
    return res.status(400).json({ success: false, error: "Đường dẫn không hợp lệ. Vui lòng nhập link chia sẻ từ Douyin hoặc TikTok." });
  }

  try {
    const rawShortUrl = targetUrl;
    if (targetUrl.includes('v.douyin.com')) {
      const expanded = await expandUrl(targetUrl);
      if (expanded && expanded !== targetUrl) {
        targetUrl = expanded;
      }
    }

    console.log("Processing cleaned & expanded URL:", targetUrl);

    let videoId = extractVideoId(targetUrl);
    console.log("Extracted Video ID:", videoId);

    const cleanDouyinUrl = videoId ? `https://www.douyin.com/video/${videoId}` : targetUrl;

    // --- PIPELINE 0: Official Aweme Mobile Feed API (Direct, fast, no signature required) ---
    if (videoId) {
      const feedResult = await parseAwemeFeed(videoId);
      if (feedResult) {
        if (feedResult.isDeletedOrPrivate) {
          return res.status(404).json({
            success: false,
            error: "Video này hiện không thể tải được do đã bị tác giả xóa, cài đặt chế độ riêng tư (chỉ bạn bè xem), hoặc là phiên livestream đã kết thúc."
          });
        }
        console.log("Successfully parsed via Aweme Mobile Feed API!");
        return res.json({ success: true, data: feedResult });
      }
    }

    // --- PIPELINE 1: Official Douyin Web Detail API (Bypasses 403 using dynamic ttwid cookie) ---
    if (videoId) {
      const webResult = await parseDouyinWebDetail(videoId);
      if (webResult) {
        console.log("Successfully parsed via Douyin Web Detail API!");
        return res.json({ success: true, data: webResult });
      }
    }

    // --- PIPELINE 2: Desktop SSR HTML Rehydration Parser ---
    if (videoId) {
      const ssrResult = await parseDouyinSSRHtml(videoId);
      if (ssrResult) {
        console.log("Successfully parsed via Douyin SSR Universal Data!");
        return res.json({ success: true, data: ssrResult });
      }
    }

    // --- PIPELINE 3: TikWM API ---
    const tikwmResult = await parseTikWM(cleanDouyinUrl) || 
                        await parseTikWM(targetUrl) || 
                        (rawShortUrl !== targetUrl ? await parseTikWM(rawShortUrl) : null);
    if (tikwmResult) {
      console.log("Successfully parsed with TikWM API!");
      return res.json({ success: true, data: tikwmResult });
    }

    // --- PIPELINE 4: Pearktrue Public API ---
    const pearkResult = await parsePearktrue(cleanDouyinUrl) || await parsePearktrue(targetUrl);
    if (pearkResult) {
      console.log("Successfully parsed with Pearktrue API!");
      return res.json({ success: true, data: pearkResult });
    }

    // --- PIPELINE 5: Legacy iesdouyin Share Page Scraper ---
    if (videoId) {
      const shareResult = await parseIesdouyinShare(videoId);
      if (shareResult) {
        console.log("Successfully parsed via iesdouyin HTML scraper!");
        return res.json({ success: true, data: shareResult });
      }
    }

    // --- PIPELINE 6: Vvhan Public API (Safe fallback) ---
    const vvhanResult = await parseVvhan(cleanDouyinUrl);
    if (vvhanResult) {
      console.log("Successfully parsed with Vvhan API!");
      return res.json({ success: true, data: vvhanResult });
    }

    return res.status(404).json({
      success: false,
      error: "Không thể lấy dữ liệu video này. Video có thể đã bị xóa, để ở chế độ riêng tư hoặc Douyin tạm thời giới hạn truy cập."
    });

  } catch (error) {
    console.error("Error analyzing video:", error.message);
    return res.status(500).json({ 
      success: false, 
      error: "Đã xảy ra lỗi trong quá trình phân tích liên kết. Vui lòng thử lại sau." 
    });
  }
});

/**
 * Proxy Video Stream for HTML5 <video> player
 * Supports Range requests (206 Partial Content) for smooth HTML5 video playback & seeking
 * Bypasses Douyin CDN anti-hotlinking referer restrictions
 */
app.get('/api/proxy-video', async (req, res) => {
  const videoUrl = req.query.url;
  if (!videoUrl) {
    return res.status(400).send("Missing video URL");
  }

  try {
    const headers = {
      'User-Agent': 'Mozilla/5.0 (iPhone; CPU iPhone OS 16_6 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/16.6 Mobile/15E148 Safari/604.1',
      'Referer': 'https://www.douyin.com/',
      'Accept': '*/*'
    };

    if (req.headers.range) {
      headers['Range'] = req.headers.range;
    }

    const response = await axios({
      method: 'get',
      url: videoUrl,
      headers: headers,
      responseType: 'stream',
      maxRedirects: 10,
      beforeRedirect: (options) => {
        options.headers['User-Agent'] = 'Mozilla/5.0 (iPhone; CPU iPhone OS 16_6 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/16.6 Mobile/15E148 Safari/604.1';
        options.headers['Referer'] = 'https://www.douyin.com/';
        if (req.headers.range) {
          options.headers['Range'] = req.headers.range;
        }
      },
      validateStatus: (status) => status >= 200 && status < 400,
      httpsAgent: new https.Agent({ rejectUnauthorized: false })
    });

    res.status(response.status);

    const headersToForward = [
      'content-type',
      'content-length',
      'content-range',
      'accept-ranges',
      'cache-control'
    ];

    headersToForward.forEach(header => {
      if (response.headers[header]) {
        res.setHeader(header, response.headers[header]);
      }
    });

    if (!res.getHeader('Content-Type')) {
      res.setHeader('Content-Type', 'video/mp4');
    }
    if (!res.getHeader('Accept-Ranges')) {
      res.setHeader('Accept-Ranges', 'bytes');
    }

    response.data.pipe(res);

    response.data.on('error', (err) => {
      console.warn("Stream error mid-transfer:", err.message);
      if (!res.headersSent) {
        res.status(500).send("Video stream interrupted");
      }
    });

  } catch (error) {
    console.error("Proxy video stream error:", error.message);
    if (!res.headersSent) {
      return res.redirect(videoUrl);
    }
  }
});

/**
 * Proxy Image for HTML5 <img> tags (Bypasses Douyin CDN anti-hotlinking referer restrictions)
 */
app.get('/api/proxy-image', async (req, res) => {
  const imageUrl = req.query.url;
  if (!imageUrl) {
    return res.status(400).send("Missing image URL");
  }

  if (imageUrl.startsWith('/') || imageUrl.includes('data:image')) {
    return res.redirect(imageUrl);
  }

  try {
    const response = await axios({
      method: 'get',
      url: imageUrl,
      headers: {
        'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36',
        'Referer': 'https://www.douyin.com/',
        'Accept': 'image/avif,image/webp,image/apng,image/svg+xml,image/*,*/*;q=0.8'
      },
      responseType: 'stream',
      maxRedirects: 5,
      timeout: 10000,
      httpsAgent: new https.Agent({ rejectUnauthorized: false })
    });

    if (response.headers['content-type']) {
      res.setHeader('Content-Type', response.headers['content-type']);
    } else {
      res.setHeader('Content-Type', 'image/jpeg');
    }
    res.setHeader('Cache-Control', 'public, max-age=86400');

    response.data.pipe(res);

    response.data.on('error', (err) => {
      console.warn("Image proxy stream error:", err.message);
    });

  } catch (error) {
    console.warn("Proxy image error:", error.message);
    if (!res.headersSent) {
      return res.redirect('https://lf1-cdn-tos.bytescm.com/obj/static/douyin/logo.png');
    }
  }
});

/**
 * API Endpoint: Download file proxy
 * Streams the video/audio directly from CDN to client as attachment
 */
app.get('/api/download-file', async (req, res) => {
  const fileUrl = req.query.url;
  const fileName = req.query.name || 'douyin-video';
  const type = req.query.type || 'video';

  if (!fileUrl) {
    return res.status(400).send("Yêu cầu đường dẫn tải file.");
  }

  try {
    const extension = type === 'audio' ? 'mp3' : 'mp4';
    const cleanFileName = fileName.replace(/[\\/*?:"<>|]/g, "").trim().substring(0, 80) || 'douyin-download';
    
    const safeAsciiFileName = cleanFileName.replace(/[^\x20-\x7E]/g, "_").replace(/["\\]/g, "") || 'douyin-download';
    const encodedFileName = encodeURIComponent(cleanFileName) + `.${extension}`;

    const response = await axios({
      method: 'get',
      url: fileUrl,
      headers: {
        'User-Agent': 'Mozilla/5.0 (iPhone; CPU iPhone OS 16_6 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/16.6 Mobile/15E148 Safari/604.1',
        'Referer': 'https://www.douyin.com/',
        'Accept': '*/*'
      },
      maxRedirects: 10,
      responseType: 'stream',
      httpsAgent: new https.Agent({ rejectUnauthorized: false })
    });

    if (response.status >= 400) {
      console.warn("CDN returned error status:", response.status, "redirecting client directly...");
      return res.redirect(fileUrl);
    }

    res.setHeader('Content-Disposition', `attachment; filename="${safeAsciiFileName}.${extension}"; filename*=UTF-8''${encodedFileName}`);
    res.setHeader('Content-Type', type === 'audio' ? 'audio/mpeg' : 'video/mp4');
    
    if (response.headers['content-length']) {
      res.setHeader('Content-Length', response.headers['content-length']);
    }

    response.data.pipe(res);

  } catch (error) {
    console.error("Error streaming download file:", error.message);
    return res.redirect(fileUrl);
  }
});

/**
 * ============================================================================
 * FFmpeg Text/Subtitle Blur & Removal Module
 * ============================================================================
 */

// Temporary storage for processing videos
const TEMP_DIR = path.join(__dirname, 'temp');
if (!fs.existsSync(TEMP_DIR)) {
  try {
    fs.mkdirSync(TEMP_DIR, { recursive: true });
  } catch (err) {
    console.warn("Could not create temp dir:", err.message);
  }
}

// Clean old files every 10 minutes (files older than 30 mins)
function cleanOldTempFiles() {
  try {
    if (!fs.existsSync(TEMP_DIR)) return;
    const now = Date.now();
    const files = fs.readdirSync(TEMP_DIR);
    for (const file of files) {
      const filePath = path.join(TEMP_DIR, file);
      try {
        const stat = fs.statSync(filePath);
        if (now - stat.mtimeMs > 30 * 60 * 1000) {
          fs.unlinkSync(filePath);
        }
      } catch (e) {}
    }
  } catch (err) {
    console.warn("Temp cleanup warning:", err.message);
  }
}
setInterval(cleanOldTempFiles, 10 * 60 * 1000);

/**
 * Detect FFmpeg executable in system PATH or common installation directories
 */
function getFfmpegPath() {
  if (process.env.FFMPEG_PATH && fs.existsSync(process.env.FFMPEG_PATH)) {
    return process.env.FFMPEG_PATH;
  }

  // Check PATH with 'where' (Windows) or 'which' (Unix)
  try {
    const testCmd = process.platform === 'win32' ? 'where ffmpeg' : 'which ffmpeg';
    const output = execSync(testCmd, { stdio: ['pipe', 'pipe', 'ignore'], encoding: 'utf-8' }).trim();
    if (output) {
      const firstLine = output.split(/\r?\n/)[0].trim();
      if (firstLine) return firstLine;
    }
  } catch (e) {}

  // Check common Windows installation paths
  if (process.platform === 'win32') {
    const candidates = [
      path.join(__dirname, 'bin', 'ffmpeg.exe'),
      path.join(__dirname, 'ffmpeg.exe'),
      'C:\\ffmpeg\\bin\\ffmpeg.exe',
      'C:\\Program Files\\ffmpeg\\bin\\ffmpeg.exe',
      'C:\\Program Files (x86)\\ffmpeg\\bin\\ffmpeg.exe',
      path.join(process.env.LOCALAPPDATA || '', 'Microsoft', 'WinGet', 'Links', 'ffmpeg.exe'),
      path.join(process.env.USERPROFILE || '', 'scoop', 'shims', 'ffmpeg.exe'),
      path.join(process.env.ProgramData || '', 'chocolatey', 'bin', 'ffmpeg.exe'),
    ];
    for (const cand of candidates) {
      if (cand && fs.existsSync(cand)) {
        return cand;
      }
    }
  }

  return 'ffmpeg';
}

/**
 * Test if FFmpeg is available and runnable
 */
function checkFfmpegAvailable() {
  const ffmpegCmd = getFfmpegPath();
  try {
    const res = execSync(`"${ffmpegCmd}" -version`, { stdio: ['pipe', 'pipe', 'ignore'], encoding: 'utf-8', timeout: 4000 });
    const firstLine = res.split('\n')[0] || '';
    return { available: true, path: ffmpegCmd, version: firstLine.trim() };
  } catch (err) {
    return { available: false, path: ffmpegCmd, error: err.message };
  }
}

/**
 * Download remote video file to local temporary disk cache
 */
async function getOrDownloadVideo(videoUrl) {
  const hash = crypto.createHash('md5').update(videoUrl).digest('hex');
  const cachedFile = path.join(TEMP_DIR, `cache_${hash}.mp4`);

  if (fs.existsSync(cachedFile)) {
    const stat = fs.statSync(cachedFile);
    if (stat.size > 20000) {
      return cachedFile;
    }
  }

  console.log("Downloading video for processing to cache:", cachedFile);
  const response = await axios({
    method: 'get',
    url: videoUrl,
    headers: {
      'User-Agent': 'Mozilla/5.0 (iPhone; CPU iPhone OS 16_6 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/16.6 Mobile/15E148 Safari/604.1',
      'Referer': 'https://www.douyin.com/',
      'Accept': '*/*'
    },
    responseType: 'stream',
    timeout: 45000,
    httpsAgent: new https.Agent({ rejectUnauthorized: false })
  });

  const writer = fs.createWriteStream(cachedFile);
  response.data.pipe(writer);

  return new Promise((resolve, reject) => {
    writer.on('finish', () => resolve(cachedFile));
    writer.on('error', (err) => {
      try { fs.unlinkSync(cachedFile); } catch (e) {}
      reject(err);
    });
  });
}

/**
 * Construct FFmpeg filter_complex string for specified boxes and mode
 */
function buildFfmpegFilter(boxes, mode = 'blur', strength = 18) {
  const validBoxes = boxes.map(b => ({
    x: Math.max(0, Math.round(b.x)),
    y: Math.max(0, Math.round(b.y)),
    w: Math.max(4, Math.round(b.w)),
    h: Math.max(4, Math.round(b.h))
  })).filter(b => b.w > 0 && b.h > 0);

  if (validBoxes.length === 0) return null;

  if (mode === 'delogo') {
    const delogos = validBoxes.map(b => `delogo=x=${b.x}:y=${b.y}:w=${b.w}:h=${b.h}`).join(',');
    return `[0:v]${delogos}[outv]`;
  }

  if (mode === 'blackout') {
    const boxesFilter = validBoxes.map(b => `drawbox=x=${b.x}:y=${b.y}:w=${b.w}:h=${b.h}:color=black@0.95:t=fill`).join(',');
    return `[0:v]${boxesFilter}[outv]`;
  }

  // Default: Gaussian / Box Blur
  const radius = Math.min(50, Math.max(4, parseInt(strength) || 18));
  let filterParts = [];
  let currentIn = '0:v';

  validBoxes.forEach((b, idx) => {
    const isLast = idx === validBoxes.length - 1;
    const nextOut = isLast ? 'outv' : `v_blur_${idx}`;
    filterParts.push(
      `[${currentIn}]split[base_${idx}][crop_${idx}];` +
      `[crop_${idx}]crop=${b.w}:${b.h}:${b.x}:${b.y},boxblur=luma_radius=${radius}:luma_power=2[blur_${idx}];` +
      `[base_${idx}][blur_${idx}]overlay=${b.x}:${b.y}[${nextOut}]`
    );
    currentIn = nextOut;
  });

  return filterParts.join(';');
}

/**
 * API: Check FFmpeg availability
 */
app.get('/api/check-ffmpeg', (req, res) => {
  const status = checkFfmpegAvailable();
  res.json({ success: true, ...status });
});

/**
 * API: Preview a single frame with blur applied (Super fast snapshot)
 */
app.post('/api/preview-blur-frame', async (req, res) => {
  const { videoUrl, boxes, mode = 'blur', blurStrength = 18, time = 1.0 } = req.body;

  if (!videoUrl || !boxes || !Array.isArray(boxes) || boxes.length === 0) {
    return res.status(400).json({ success: false, error: "Thiếu thông tin video hoặc vùng chọn." });
  }

  const ffmpegStatus = checkFfmpegAvailable();
  if (!ffmpegStatus.available) {
    return res.status(500).json({
      success: false,
      error: "Hệ thống chưa tìm thấy FFmpeg để xử lý. Vui lòng cài đặt FFmpeg.",
      details: ffmpegStatus.error
    });
  }

  try {
    const videoFile = await getOrDownloadVideo(videoUrl);
    const filterComplex = buildFfmpegFilter(boxes, mode, blurStrength);
    
    if (!filterComplex) {
      return res.status(400).json({ success: false, error: "Vùng chọn không hợp lệ." });
    }

    const seekTime = Math.max(0, parseFloat(time) || 1.0);
    const ffmpegPath = ffmpegStatus.path;

    const args = [
      '-ss', seekTime.toString(),
      '-i', videoFile,
      '-filter_complex', filterComplex,
      '-map', '[outv]',
      '-frames:v', '1',
      '-q:v', '2',
      '-f', 'image2',
      'pipe:1'
    ];

    res.setHeader('Content-Type', 'image/jpeg');
    res.setHeader('Cache-Control', 'no-cache');

    const proc = spawn(ffmpegPath, args);

    proc.stdout.pipe(res);

    proc.stderr.on('data', () => {}); // swallow logs

    proc.on('error', (err) => {
      console.error("Preview frame error:", err.message);
      if (!res.headersSent) {
        res.status(500).json({ success: false, error: "Lỗi tạo khung hình xem trước: " + err.message });
      }
    });

  } catch (error) {
    console.error("Preview blur error:", error.message);
    if (!res.headersSent) {
      res.status(500).json({ success: false, error: error.message });
    }
  }
});

/**
 * API: Process entire video (Blur / Delogo / Blackout text regions)
 */
app.post('/api/process-video-blur', async (req, res) => {
  const { videoUrl, boxes, mode = 'blur', blurStrength = 18, title = 'video' } = req.body;

  if (!videoUrl || !boxes || !Array.isArray(boxes) || boxes.length === 0) {
    return res.status(400).json({ success: false, error: "Vui lòng chọn ít nhất một vùng chữ cần xóa/làm mờ." });
  }

  const ffmpegStatus = checkFfmpegAvailable();
  if (!ffmpegStatus.available) {
    return res.status(500).json({
      success: false,
      error: "Không tìm thấy công cụ FFmpeg trên máy chủ. Hãy đảm bảo đã cài đặt FFmpeg trên máy tính.",
      details: ffmpegStatus.error
    });
  }

  try {
    const videoFile = await getOrDownloadVideo(videoUrl);
    const filterComplex = buildFfmpegFilter(boxes, mode, blurStrength);

    if (!filterComplex) {
      return res.status(400).json({ success: false, error: "Tọa độ vùng chọn không hợp lệ." });
    }

    const outputId = crypto.randomBytes(8).toString('hex');
    const outputFile = path.join(TEMP_DIR, `processed_${outputId}.mp4`);
    const ffmpegPath = ffmpegStatus.path;

    const args = [
      '-i', videoFile,
      '-filter_complex', filterComplex,
      '-map', '[outv]',
      '-map', '0:a?',
      '-c:v', 'libx264',
      '-preset', 'veryfast',
      '-crf', '22',
      '-c:a', 'copy',
      '-movflags', '+faststart',
      '-y',
      outputFile
    ];

    console.log("Running FFmpeg text removal with output:", outputFile);

    const proc = spawn(ffmpegPath, args);

    let stderrOutput = '';
    proc.stderr.on('data', (data) => {
      stderrOutput += data.toString();
    });

    proc.on('close', (code) => {
      if (code === 0 && fs.existsSync(outputFile)) {
        console.log("FFmpeg video processing completed successfully:", outputFile);
        const cleanTitle = (title || 'douyin-video').replace(/[\\/*?:"<>|]/g, "").trim().substring(0, 70);
        return res.json({
          success: true,
          outputId,
          downloadUrl: `/api/download-processed/${outputId}?name=${encodeURIComponent(cleanTitle)}`,
          previewUrl: `/api/stream-processed/${outputId}`
        });
      } else {
        console.error("FFmpeg exited with error code:", code, stderrOutput);
        return res.status(500).json({
          success: false,
          error: "Quá trình xử lý video bằng FFmpeg gặp lỗi.",
          details: stderrOutput.slice(-500)
        });
      }
    });

    proc.on('error', (err) => {
      console.error("Failed to start FFmpeg process:", err.message);
      return res.status(500).json({
        success: false,
        error: "Không thể khởi chạy FFmpeg: " + err.message
      });
    });

  } catch (error) {
    console.error("Process video blur error:", error.message);
    return res.status(500).json({ success: false, error: error.message });
  }
});

/**
 * API: Stream processed video for browser playback
 */
app.get('/api/stream-processed/:id', (req, res) => {
  const { id } = req.params;
  const safeId = id.replace(/[^a-zA-Z0-9_-]/g, '');
  const filePath = path.join(TEMP_DIR, `processed_${safeId}.mp4`);

  if (!fs.existsSync(filePath)) {
    return res.status(404).send("Video đã hết hạn hoặc không tồn tại.");
  }

  const stat = fs.statSync(filePath);
  const fileSize = stat.size;
  const range = req.headers.range;

  if (range) {
    const parts = range.replace(/bytes=/, "").split("-");
    const start = parseInt(parts[0], 10);
    const end = parts[1] ? parseInt(parts[1], 10) : fileSize - 1;
    const chunksize = (end - start) + 1;
    const file = fs.createReadStream(filePath, { start, end });
    const head = {
      'Content-Range': `bytes ${start}-${end}/${fileSize}`,
      'Accept-Ranges': 'bytes',
      'Content-Length': chunksize,
      'Content-Type': 'video/mp4',
    };
    res.writeHead(206, head);
    file.pipe(res);
  } else {
    const head = {
      'Content-Length': fileSize,
      'Content-Type': 'video/mp4',
      'Accept-Ranges': 'bytes'
    };
    res.writeHead(200, head);
    fs.createReadStream(filePath).pipe(res);
  }
});

/**
 * API: Download processed video file as attachment
 */
app.get('/api/download-processed/:id', (req, res) => {
  const { id } = req.params;
  const fileName = req.query.name || 'douyin-notext';
  const safeId = id.replace(/[^a-zA-Z0-9_-]/g, '');
  const filePath = path.join(TEMP_DIR, `processed_${safeId}.mp4`);

  if (!fs.existsSync(filePath)) {
    return res.status(404).send("Tệp video đã hết hạn hoặc không tồn tại trên máy chủ.");
  }

  const cleanName = fileName.replace(/[\\/*?:"<>|]/g, "").trim().substring(0, 80) || 'douyin-notext';
  const finalFileName = `[NoText]_${cleanName}.mp4`;
  const encodedName = encodeURIComponent(finalFileName);

  res.setHeader('Content-Disposition', `attachment; filename="${finalFileName}"; filename*=UTF-8''${encodedName}`);
  res.setHeader('Content-Type', 'video/mp4');

  const stream = fs.createReadStream(filePath);
  stream.pipe(res);
});


// Fallback to serve index.html for UI
app.get('*', (req, res) => {
  res.sendFile(path.join(__dirname, 'public', 'index.html'));
});

app.listen(PORT, () => {
  console.log(`Server is running on http://localhost:${PORT}`);
});
