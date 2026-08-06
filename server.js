const express = require('express');
const cors = require('cors');
const axios = require('axios');
const path = require('path');
const https = require('https');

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
 * Helper: Parse video using TikWM API (Supports Douyin & TikTok)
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
        'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36'
      },
      timeout: 10000,
      httpsAgent: new https.Agent({ rejectUnauthorized: false })
    });

    if (response.data && response.data.code === 0 && response.data.data) {
      const item = response.data.data;
      const isAlbum = item.images && item.images.length > 0;
      const videoUrl = item.hdplay || item.play;

      if (videoUrl || isAlbum) {
        // Ensure play URL starts with https if protocol-relative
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
 * Helper: Scrape iesdouyin share HTML page to extract real video URI & data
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

    // 1. Try extracting RENDER_DATA or _ROUTER_DATA JSON embedded in HTML
    const renderDataMatch = html.match(/<script id="RENDER_DATA" type="application\/json">([\s\S]*?)<\/script>/) ||
                            html.match(/window\._ROUTER_DATA\s*=\s*([\s\S]*?);<\/script>/);

    if (renderDataMatch) {
      try {
        const decoded = decodeURIComponent(renderDataMatch[1]);
        const json = JSON.parse(decoded);

        // Traverse json to find itemStruct
        let item = null;
        if (json.itemInfo && json.itemInfo.itemStruct) {
          item = json.itemInfo.itemStruct;
        } else {
          // Find any object with video/desc property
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

    // 2. Regex fallback directly on HTML for play_addr uri
    const videoUriMatch = html.match(/"play_addr":\s*\{\s*"uri":\s*"([^"]+)"/) ||
                          html.match(/"vid":\s*"([^"]+)"/) ||
                          html.match(/video_id=([a-zA-Z0-9_\-]+)/);

    const descMatch = html.match(/"desc":\s*"([^"]+)"/) || html.match(/<title>(.*?)<\/title>/);
    const nicknameMatch = html.match(/"nickname":\s*"([^"]+)"/);

    if (videoUriMatch) {
      const uri = videoUriMatch[1];
      console.log("Extracted video stream URI via HTML regex:", uri);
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
 * Helper: Parse video using Douyin Aweme Detail API
 */
async function parseAwemeDetail(videoId) {
  if (!videoId) return null;
  try {
    console.log("Querying Douyin Aweme Detail API for ID:", videoId);
    const apiUrl = `https://www.iesdouyin.com/aweme/v1/web/aweme/detail/?aweme_id=${videoId}`;
    const response = await axios.get(apiUrl, {
      headers: {
        'User-Agent': 'Mozilla/5.0 (iPhone; CPU iPhone OS 16_6 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/16.6 Mobile/15E148 Safari/604.1',
        'Referer': 'https://www.douyin.com/',
        'Accept': 'application/json'
      },
      timeout: 8000,
      httpsAgent: new https.Agent({ rejectUnauthorized: false })
    });

    if (response.data && response.data.aweme_detail) {
      const item = response.data.aweme_detail;
      const desc = item.desc || "Video Douyin";
      const authorName = item.author ? item.author.nickname : "Douyin Creator";
      const authorAvatar = item.author && item.author.avatar_thumb && item.author.avatar_thumb.url_list 
        ? item.author.avatar_thumb.url_list[0] 
        : "https://lf1-cdn-tos.bytescm.com/obj/static/douyin/logo.png";
      
      const coverUrl = item.video && item.video.cover && item.video.cover.url_list 
        ? item.video.cover.url_list[0] 
        : "";

      // Extract album images if present
      const images = [];
      if (item.images && item.images.length > 0) {
        item.images.forEach(img => {
          if (img.url_list && img.url_list.length > 0) {
            images.push(img.url_list[0]);
          }
        });
      }

      const isAlbum = images.length > 0;
      let noWatermarkVideoUrl = '';

      if (item.video && item.video.play_addr && item.video.play_addr.uri) {
        noWatermarkVideoUrl = `https://aweme.snssdk.com/aweme/v1/play/?video_id=${item.video.play_addr.uri}&ratio=1080p&line=0`;
      } else if (item.video && item.video.play_addr && item.video.play_addr.url_list) {
        noWatermarkVideoUrl = item.video.play_addr.url_list[0].replace('playwm', 'play');
      }

      let musicUrl = '';
      let musicTitle = 'Âm thanh gốc';
      if (item.music && item.music.play_url && item.music.play_url.url_list) {
        musicUrl = item.music.play_url.url_list[0];
        musicTitle = item.music.title || "Âm thanh gốc";
      }

      if (noWatermarkVideoUrl || isAlbum) {
        return {
          id: videoId,
          title: desc,
          author: {
            name: authorName,
            avatar: authorAvatar
          },
          cover: coverUrl,
          videoUrl: noWatermarkVideoUrl,
          musicUrl: musicUrl,
          musicTitle: musicTitle,
          hasVideo: !isAlbum && !!noWatermarkVideoUrl,
          images: images,
          isAlbum: isAlbum
        };
      }
    }
  } catch (error) {
    console.warn("Aweme Detail API error:", error.message);
  }
  return null;
}

/**
 * Helper: Parse video using Vvhan Douyin API
 */
async function parseVvhan(targetUrl) {
  try {
    console.log("Querying Vvhan API for URL:", targetUrl);
    const apiUrl = `https://api.vvhan.com/api/douyin?url=${encodeURIComponent(targetUrl)}`;
    const response = await axios.get(apiUrl, {
      headers: {
        'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36'
      },
      timeout: 8000,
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
    console.warn("Vvhan API error:", error.message);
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

  // Clean and extract HTTP/HTTPS link from user input (stripping non-ASCII / Chinese share text)
  const urlRegex = /(https?:\/\/[^\s\u4e00-\u9fa5【】]+)/i;
  const matchUrl = url.match(urlRegex);
  if (!matchUrl) {
    return res.status(400).json({ success: false, error: "Không tìm thấy liên kết hợp lệ trong nội dung đã nhập." });
  }

  let targetUrl = matchUrl[0].trim();
  // Strip trailing punctuation if present
  targetUrl = targetUrl.replace(/[,\.\?!;\:\s]+$/, '');

  // Basic domain validation
  if (!targetUrl.includes('douyin.com') && !targetUrl.includes('tiktok.com') && !targetUrl.includes('iesdouyin.com')) {
    return res.status(400).json({ success: false, error: "Đường dẫn không hợp lệ. Vui lòng nhập link chia sẻ từ Douyin hoặc TikTok." });
  }

  try {
    // 1. Expand link if it is a short link (v.douyin.com)
    if (targetUrl.includes('v.douyin.com')) {
      const expanded = await expandUrl(targetUrl);
      if (expanded && expanded !== targetUrl) {
        targetUrl = expanded;
      }
    }

    console.log("Processing cleaned & expanded URL:", targetUrl);

    // Extract Video ID if possible
    let videoId = extractVideoId(targetUrl);
    console.log("Extracted Video ID:", videoId);

    // Standardize URL format for API calls
    const cleanDouyinUrl = videoId ? `https://www.douyin.com/video/${videoId}` : targetUrl;

    // --- METHOD 1: Try TikWM API with clean URL ---
    const tikwmResult = await parseTikWM(cleanDouyinUrl) || await parseTikWM(targetUrl);
    if (tikwmResult) {
      console.log("Successfully parsed with TikWM API!");
      return res.json({ success: true, data: tikwmResult });
    }

    // --- METHOD 2: Try HTML Scraper on iesdouyin share page (Extracts real video_id URI) ---
    if (videoId) {
      const shareResult = await parseIesdouyinShare(videoId);
      if (shareResult) {
        console.log("Successfully parsed via iesdouyin HTML scraper!");
        return res.json({ success: true, data: shareResult });
      }
    }

    // --- METHOD 3: Try Official Aweme Detail API ---
    if (videoId) {
      const awemeResult = await parseAwemeDetail(videoId);
      if (awemeResult) {
        console.log("Successfully parsed with Aweme Detail API!");
        return res.json({ success: true, data: awemeResult });
      }
    }

    // --- METHOD 4: Try Vvhan Public API ---
    const vvhanResult = await parseVvhan(cleanDouyinUrl);
    if (vvhanResult) {
      console.log("Successfully parsed with Vvhan API!");
      return res.json({ success: true, data: vvhanResult });
    }

    return res.status(404).json({
      success: false,
      error: "Không thể lấy dữ liệu video này. Video có thể đã bị xóa, để ở chế độ riêng tư hoặc đường dẫn không đúng dạng."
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
 * API Endpoint: Download file proxy
 * Streams the video/audio directly from CDN to client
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
    
    // Ensure safe ASCII-only string for legacy filename parameter (prevents Node.js HTTP header exception)
    const safeAsciiFileName = cleanFileName.replace(/[^\x20-\x7E]/g, "_").replace(/["\\]/g, "") || 'douyin-download';
    const encodedFileName = encodeURIComponent(cleanFileName) + `.${extension}`;

    // Request the video/audio stream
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

    // Set download headers (safeAsciiFileName for legacy fallback, filename*=UTF-8'' for full Unicode support)
    res.setHeader('Content-Disposition', `attachment; filename="${safeAsciiFileName}.${extension}"; filename*=UTF-8''${encodedFileName}`);
    res.setHeader('Content-Type', type === 'audio' ? 'audio/mpeg' : 'video/mp4');
    
    if (response.headers['content-length']) {
      res.setHeader('Content-Length', response.headers['content-length']);
    }

    // Pipe stream to client
    response.data.pipe(res);

  } catch (error) {
    console.error("Error streaming download file:", error.message);
    // If stream proxy fails, fallback to redirecting client directly to the media URL
    return res.redirect(fileUrl);
  }
});

// Fallback to serve index.html for UI
app.get('*', (req, res) => {
  res.sendFile(path.join(__dirname, 'public', 'index.html'));
});

app.listen(PORT, () => {
  console.log(`Server is running on http://localhost:${PORT}`);
});


