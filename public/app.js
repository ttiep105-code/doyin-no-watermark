document.addEventListener('DOMContentLoaded', () => {
  // DOM Elements
  const downloadForm = document.getElementById('download-form');
  const urlInput = document.getElementById('video-url');
  const clearBtn = document.getElementById('clear-btn');
  const loadingContainer = document.getElementById('loading-container');
  const errorContainer = document.getElementById('error-container');
  const errorMessage = document.getElementById('error-message');
  const resultContainer = document.getElementById('result-container');
  const downloaderCard = document.querySelector('.downloader-card');
  const mobileMenuBtn = document.getElementById('mobile-menu-btn');
  const navLinks = document.getElementById('nav-links');
  
  // Result DOM Elements
  const videoPreview = document.getElementById('video-preview');
  const imagePreview = document.getElementById('image-preview');
  const albumContainer = document.getElementById('album-container');
  const authorAvatar = document.getElementById('author-avatar');
  const authorName = document.getElementById('author-name');
  const videoTitle = document.getElementById('video-title');
  const downloadVideoBtn = document.getElementById('download-video-btn');
  const downloadAudioBtn = document.getElementById('download-audio-btn');
  const resetBtn = document.getElementById('reset-btn');

  // Mobile Menu Toggle
  if (mobileMenuBtn && navLinks) {
    mobileMenuBtn.addEventListener('click', () => {
      navLinks.classList.toggle('active');
      const icon = mobileMenuBtn.querySelector('i');
      if (icon) {
        if (navLinks.classList.contains('active')) {
          icon.className = 'fas fa-times';
        } else {
          icon.className = 'fas fa-bars';
        }
      }
    });

    // Close mobile menu when clicking a link
    navLinks.querySelectorAll('a').forEach(link => {
      link.addEventListener('click', () => {
        navLinks.classList.remove('active');
        const icon = mobileMenuBtn.querySelector('i');
        if (icon) icon.className = 'fas fa-bars';
      });
    });
  }

  // Input Clear Button visibility
  urlInput.addEventListener('input', () => {
    if (urlInput.value.length > 0) {
      clearBtn.style.display = 'block';
    } else {
      clearBtn.style.display = 'none';
    }
  });

  clearBtn.addEventListener('click', () => {
    urlInput.value = '';
    clearBtn.style.display = 'none';
    urlInput.focus();
  });

  // Reset page to initial state
  const resetApp = () => {
    urlInput.value = '';
    clearBtn.style.display = 'none';
    resultContainer.style.display = 'none';
    errorContainer.style.display = 'none';
    loadingContainer.style.display = 'none';
    downloaderCard.style.display = 'block';
    
    // Stop video preview if playing
    videoPreview.pause();
    videoPreview.src = '';
    imagePreview.src = '';
  };

  resetBtn.addEventListener('click', resetApp);

  // Form Submit Handler (Analyze Link)
  downloadForm.addEventListener('submit', async (e) => {
    e.preventDefault();
    const url = urlInput.value.trim();

    if (!url) return;

    // Reset state
    errorContainer.style.display = 'none';
    loadingContainer.style.display = 'flex';
    resultContainer.style.display = 'none';

    try {
      const response = await fetch('/api/analyze', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json'
        },
        body: JSON.stringify({ url })
      });

      const result = await response.json();

      if (!response.ok || !result.success) {
        throw new Error(result.error || 'Không thể phân tích liên kết này. Vui lòng kiểm tra lại.');
      }

      const { data } = result;

      // Fill details
      authorName.textContent = data.author.name;
      
      // Proxy avatar image to bypass Douyin CDN anti-hotlinking
      if (data.author.avatar) {
        authorAvatar.src = `/api/proxy-image?url=${encodeURIComponent(data.author.avatar)}`;
      } else {
        authorAvatar.src = 'https://lf1-cdn-tos.bytescm.com/obj/static/douyin/logo.png';
      }
      
      authorAvatar.onerror = () => {
        authorAvatar.src = 'https://lf1-cdn-tos.bytescm.com/obj/static/douyin/logo.png';
      };

      videoTitle.textContent = data.title || 'Video từ Douyin';

      // Setup Video Preview / Image / Album Preview
      if (data.isAlbum && data.images.length > 0) {
        // Show Album
        videoPreview.style.display = 'none';
        imagePreview.style.display = 'none';
        albumContainer.style.display = 'grid';
        albumContainer.innerHTML = '';
        
        data.images.forEach(imgUrl => {
          const img = document.createElement('img');
          const proxiedImg = `/api/proxy-image?url=${encodeURIComponent(imgUrl)}`;
          img.src = proxiedImg;
          img.alt = 'Photo from album';
          img.className = 'album-photo';
          img.addEventListener('click', () => window.open(proxiedImg, '_blank'));
          albumContainer.appendChild(img);
        });

        downloadVideoBtn.style.display = 'none';
      } else {
        albumContainer.style.display = 'none';
        
        if (data.videoUrl) {
          // Proxy video stream so browser <video> player can play Douyin CDN content cleanly
          const proxiedVideo = `/api/proxy-video?url=${encodeURIComponent(data.videoUrl)}`;
          videoPreview.src = proxiedVideo;
          
          if (data.cover) {
            videoPreview.poster = `/api/proxy-image?url=${encodeURIComponent(data.cover)}`;
          }
          
          videoPreview.style.display = 'block';
          imagePreview.style.display = 'none';
          
          // Setup direct file download proxy link
          const downloadName = data.title || 'douyin-video';
          downloadVideoBtn.href = `/api/download-file?url=${encodeURIComponent(data.videoUrl)}&name=${encodeURIComponent(downloadName)}&type=video`;
          downloadVideoBtn.style.display = 'flex';
        } else {
          videoPreview.style.display = 'none';
          if (data.cover) {
            imagePreview.src = `/api/proxy-image?url=${encodeURIComponent(data.cover)}`;
            imagePreview.style.display = 'block';
          }
          downloadVideoBtn.style.display = 'none';
        }
      }

      // Audio Download Button setup
      if (data.musicUrl) {
        const audioName = `${data.musicTitle || 'douyin-music'}-${data.author.name}`;
        downloadAudioBtn.href = `/api/download-file?url=${encodeURIComponent(data.musicUrl)}&name=${encodeURIComponent(audioName)}&type=audio`;
        downloadAudioBtn.style.display = 'flex';
      } else {
        downloadAudioBtn.style.display = 'none';
      }

      // Show/Hide Blur Studio Button
      if (data.videoUrl && !data.isAlbum) {
        currentVideoData = data;
        openBlurStudioBtn.style.display = 'flex';
      } else {
        currentVideoData = null;
        openBlurStudioBtn.style.display = 'none';
      }

      // Toggle panels
      downloaderCard.style.display = 'none';
      resultContainer.style.display = 'block';

      // Scroll smoothly to result on mobile
      resultContainer.scrollIntoView({ behavior: 'smooth', block: 'start' });

    } catch (err) {
      errorMessage.textContent = err.message;
      errorContainer.style.display = 'flex';
    } finally {
      loadingContainer.style.display = 'none';
    }
  });

  // Reset page to initial state (update to close studio too)
  const originalReset = resetApp;
  resetBtn.addEventListener('click', () => {
    currentVideoData = null;
    if (blurStudioModal) blurStudioModal.style.display = 'none';
    if (openBlurStudioBtn) openBlurStudioBtn.style.display = 'none';
  });

  /* ==========================================================================
     Video Text Remover & Blur Studio Controller
     ========================================================================== */
  let currentVideoData = null;
  let activeBoxes = []; // [{ id, normX, normY, normW, normH }] (normalized 0..1 relative to video rect)
  let nextBoxId = 1;
  let isDraggingBox = false;
  let isResizingBox = false;
  let isDrawingNewBox = false;
  let activeBoxId = null;

  // Studio Elements
  const openBlurStudioBtn = document.getElementById('open-blur-studio-btn');
  const blurStudioModal = document.getElementById('blur-studio-modal');
  const closeStudioBtn = document.getElementById('close-studio-btn');
  const ffmpegWarning = document.getElementById('ffmpeg-warning');
  const ffmpegWarningMsg = document.getElementById('ffmpeg-warning-msg');
  const studioVideo = document.getElementById('studio-video');
  const boxOverlay = document.getElementById('box-overlay');
  const studioPlayBtn = document.getElementById('studio-play-btn');
  const studioTimeSlider = document.getElementById('studio-time-slider');
  const studioTimeDisplay = document.getElementById('studio-time-display');

  // Control Elements
  const presetBottomSub = document.getElementById('preset-bottom-sub');
  const presetTopTitle = document.getElementById('preset-top-title');
  const presetCustomBox = document.getElementById('preset-custom-box');
  const presetClearAll = document.getElementById('preset-clear-all');
  const modeCards = document.querySelectorAll('.mode-card');
  const blurStrengthSlider = document.getElementById('blur-strength-slider');
  const strengthValBadge = document.getElementById('strength-val-badge');
  const previewFrameBtn = document.getElementById('preview-frame-btn');
  const startProcessBtn = document.getElementById('start-process-btn');
  const processingIndicator = document.getElementById('processing-indicator');
  const studioError = document.getElementById('studio-error');
  const studioErrorMsg = document.getElementById('studio-error-msg');
  const studioResultCard = document.getElementById('studio-result-card');
  const processedVideoPreview = document.getElementById('processed-video-preview');
  const downloadProcessedBtn = document.getElementById('download-processed-btn');

  // Preview Frame Modal Elements
  const previewFrameModal = document.getElementById('preview-frame-modal');
  const closeFramePreviewBtn = document.getElementById('close-frame-preview-btn');
  const previewFrameImg = document.getElementById('preview-frame-img');
  const previewFrameLoading = document.getElementById('preview-frame-loading');
  const confirmFrameOkBtn = document.getElementById('confirm-frame-ok-btn');

  // Format time (seconds -> mm:ss)
  function formatTime(seconds) {
    if (isNaN(seconds) || seconds < 0) return '00:00';
    const mins = Math.floor(seconds / 60);
    const secs = Math.floor(seconds % 60);
    return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
  }

  // Calculate the real bounding box of the video rendered with object-fit: contain
  function getVideoRenderBox() {
    const cw = studioVideo.clientWidth;
    const ch = studioVideo.clientHeight;
    const vw = studioVideo.videoWidth || cw || 1;
    const vh = studioVideo.videoHeight || ch || 1;

    const vRatio = vw / vh;
    const cRatio = cw / ch;

    let rw, rh, ox, oy;
    if (cRatio > vRatio) {
      rh = ch;
      rw = ch * vRatio;
      ox = (cw - rw) / 2;
      oy = 0;
    } else {
      rw = cw;
      rh = cw / vRatio;
      ox = 0;
      oy = (ch - rh) / 2;
    }

    return { left: ox, top: oy, width: rw, height: rh };
  }

  // Render all bounding boxes on the overlay
  function renderBoxes() {
    boxOverlay.innerHTML = '';
    const rect = getVideoRenderBox();

    activeBoxes.forEach((box, idx) => {
      const boxEl = document.createElement('div');
      boxEl.className = `selection-box ${box.id === activeBoxId ? 'active' : ''}`;
      boxEl.dataset.id = box.id;

      // Calculate absolute pixel coordinates relative to boxOverlay
      const pxLeft = rect.left + box.normX * rect.width;
      const pxTop = rect.top + box.normY * rect.height;
      const pxWidth = box.normW * rect.width;
      const pxHeight = box.normH * rect.height;

      boxEl.style.left = `${pxLeft}px`;
      boxEl.style.top = `${pxTop}px`;
      boxEl.style.width = `${pxWidth}px`;
      boxEl.style.height = `${pxHeight}px`;

      // Badge label
      const badge = document.createElement('div');
      badge.className = 'box-badge';
      badge.innerHTML = `<i class="fas fa-border-all"></i> Vùng #${idx + 1}`;
      boxEl.appendChild(badge);

      // Delete button
      const delBtn = document.createElement('button');
      delBtn.className = 'box-delete-btn';
      delBtn.innerHTML = '&times;';
      delBtn.title = 'Xóa vùng này';
      delBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        activeBoxes = activeBoxes.filter(b => b.id !== box.id);
        if (activeBoxId === box.id) activeBoxId = null;
        renderBoxes();
      });
      boxEl.appendChild(delBtn);

      // Handles
      ['tl', 'tr', 'bl', 'br'].forEach(pos => {
        const handle = document.createElement('div');
        handle.className = `box-handle handle-${pos}`;
        handle.dataset.handle = pos;
        boxEl.appendChild(handle);
      });

      boxOverlay.appendChild(boxEl);
    });
  }

  // Check FFmpeg status
  async function checkServerFfmpeg() {
    try {
      const res = await fetch('/api/check-ffmpeg');
      const data = await res.json();
      if (!data.available) {
        ffmpegWarning.style.display = 'flex';
        ffmpegWarningMsg.textContent = 'Máy chủ chưa phát hiện FFmpeg. Bạn cần cài đặt FFmpeg trên máy tính để thực hiện render video.';
      } else {
        ffmpegWarning.style.display = 'none';
      }
    } catch (e) {
      console.warn("FFmpeg check failed:", e.message);
    }
  }

  // Open Blur Studio
  if (openBlurStudioBtn) {
    openBlurStudioBtn.addEventListener('click', () => {
      if (!currentVideoData || !currentVideoData.videoUrl) return;

      blurStudioModal.style.display = 'flex';
      studioError.style.display = 'none';
      studioResultCard.style.display = 'none';
      processingIndicator.style.display = 'none';
      startProcessBtn.disabled = false;

      checkServerFfmpeg();

      // Load video into studio
      studioVideo.src = `/api/proxy-video?url=${encodeURIComponent(currentVideoData.videoUrl)}`;
      studioVideo.load();

      studioVideo.onloadedmetadata = () => {
        studioTimeSlider.max = studioVideo.duration || 100;
        studioTimeDisplay.textContent = `00:00 / ${formatTime(studioVideo.duration)}`;
        
        // Add default bottom subtitle preset if empty
        if (activeBoxes.length === 0) {
          addPresetSubtitle();
        } else {
          renderBoxes();
        }
      };
    });
  }

  // Close Blur Studio
  if (closeStudioBtn) {
    closeStudioBtn.addEventListener('click', () => {
      studioVideo.pause();
      blurStudioModal.style.display = 'none';
    });
  }

  // Video Playback inside Studio
  studioPlayBtn.addEventListener('click', () => {
    if (studioVideo.paused) {
      studioVideo.play();
      studioPlayBtn.innerHTML = '<i class="fas fa-pause"></i>';
    } else {
      studioVideo.pause();
      studioPlayBtn.innerHTML = '<i class="fas fa-play"></i>';
    }
  });

  studioVideo.addEventListener('timeupdate', () => {
    studioTimeSlider.value = studioVideo.currentTime;
    studioTimeDisplay.textContent = `${formatTime(studioVideo.currentTime)} / ${formatTime(studioVideo.duration)}`;
  });

  studioVideo.addEventListener('ended', () => {
    studioPlayBtn.innerHTML = '<i class="fas fa-play"></i>';
  });

  studioTimeSlider.addEventListener('input', () => {
    studioVideo.currentTime = studioTimeSlider.value;
  });

  // Blur Strength Slider
  blurStrengthSlider.addEventListener('input', () => {
    strengthValBadge.textContent = `${blurStrengthSlider.value}px`;
  });

  // Mode Selection toggle
  modeCards.forEach(card => {
    card.addEventListener('click', () => {
      modeCards.forEach(c => c.classList.remove('active'));
      card.classList.add('active');
      const radio = card.querySelector('input[type="radio"]');
      if (radio) radio.checked = true;
    });
  });

  function getSelectedMode() {
    const checked = document.querySelector('input[name="blur-mode"]:checked');
    return checked ? checked.value : 'blur';
  }

  // Presets
  function addPresetSubtitle() {
    activeBoxes = [{
      id: nextBoxId++,
      normX: 0.06,
      normY: 0.81,
      normW: 0.88,
      normH: 0.14
    }];
    activeBoxId = activeBoxes[0].id;
    renderBoxes();
  }

  function addPresetTopTitle() {
    activeBoxes.push({
      id: nextBoxId++,
      normX: 0.08,
      normY: 0.04,
      normW: 0.84,
      normH: 0.12
    });
    activeBoxId = nextBoxId - 1;
    renderBoxes();
  }

  function addPresetCustom() {
    activeBoxes.push({
      id: nextBoxId++,
      normX: 0.18,
      normY: 0.44,
      normW: 0.64,
      normH: 0.13
    });
    activeBoxId = nextBoxId - 1;
    renderBoxes();
  }

  presetBottomSub.addEventListener('click', addPresetSubtitle);
  presetTopTitle.addEventListener('click', addPresetTopTitle);
  presetCustomBox.addEventListener('click', addPresetCustom);
  presetClearAll.addEventListener('click', () => {
    activeBoxes = [];
    activeBoxId = null;
    renderBoxes();
  });

  // Window resize re-renders boxes cleanly
  window.addEventListener('resize', () => {
    if (blurStudioModal.style.display !== 'none') {
      renderBoxes();
    }
  });

  /* --------------------------------------------------------------------------
     Mouse & Touch Interaction for Drawing, Moving & Resizing Boxes
     -------------------------------------------------------------------------- */
  let dragStartPos = { x: 0, y: 0 };
  let initialBoxState = null;
  let activeHandle = null;

  boxOverlay.addEventListener('mousedown', onPointerDown);
  boxOverlay.addEventListener('touchstart', onPointerDown, { passive: false });

  function getEventPos(e) {
    const rect = boxOverlay.getBoundingClientRect();
    const touch = e.touches ? e.touches[0] : e;
    return {
      x: touch.clientX - rect.left,
      y: touch.clientY - rect.top
    };
  }

  function onPointerDown(e) {
    const pos = getEventPos(e);
    const target = e.target;
    const vRect = getVideoRenderBox();

    // Check if clicked inside a handle
    if (target.classList.contains('box-handle')) {
      e.preventDefault();
      isResizingBox = true;
      activeHandle = target.dataset.handle;
      const boxEl = target.closest('.selection-box');
      activeBoxId = parseInt(boxEl.dataset.id, 10);
      const box = activeBoxes.find(b => b.id === activeBoxId);
      initialBoxState = { ...box };
      dragStartPos = pos;
      window.addEventListener('mousemove', onPointerMove);
      window.addEventListener('touchmove', onPointerMove, { passive: false });
      window.addEventListener('mouseup', onPointerUp);
      window.addEventListener('touchend', onPointerUp);
      renderBoxes();
      return;
    }

    // Check if clicked inside an existing box (to drag/move)
    const clickedBoxEl = target.closest('.selection-box');
    if (clickedBoxEl && !target.classList.contains('box-delete-btn')) {
      e.preventDefault();
      isDraggingBox = true;
      activeBoxId = parseInt(clickedBoxEl.dataset.id, 10);
      const box = activeBoxes.find(b => b.id === activeBoxId);
      initialBoxState = { ...box };
      dragStartPos = pos;
      window.addEventListener('mousemove', onPointerMove);
      window.addEventListener('touchmove', onPointerMove, { passive: false });
      window.addEventListener('mouseup', onPointerUp);
      window.addEventListener('touchend', onPointerUp);
      renderBoxes();
      return;
    }

    // Otherwise: Start drawing a new box
    // Verify point is inside video render area
    if (pos.x >= vRect.left && pos.x <= vRect.left + vRect.width &&
        pos.y >= vRect.top && pos.y <= vRect.top + vRect.height) {
      e.preventDefault();
      isDrawingNewBox = true;
      dragStartPos = pos;
      window.addEventListener('mousemove', onPointerMove);
      window.addEventListener('touchmove', onPointerMove, { passive: false });
      window.addEventListener('mouseup', onPointerUp);
      window.addEventListener('touchend', onPointerUp);
    }
  }

  function onPointerMove(e) {
    if (!isDraggingBox && !isResizingBox && !isDrawingNewBox) return;
    e.preventDefault();
    const pos = getEventPos(e);
    const vRect = getVideoRenderBox();

    if (isDraggingBox && initialBoxState) {
      const deltaX = (pos.x - dragStartPos.x) / vRect.width;
      const deltaY = (pos.y - dragStartPos.y) / vRect.height;
      const box = activeBoxes.find(b => b.id === activeBoxId);
      if (box) {
        box.normX = Math.max(0, Math.min(1 - box.normW, initialBoxState.normX + deltaX));
        box.normY = Math.max(0, Math.min(1 - box.normH, initialBoxState.normY + deltaY));
        renderBoxes();
      }
    } else if (isResizingBox && initialBoxState) {
      const deltaX = (pos.x - dragStartPos.x) / vRect.width;
      const deltaY = (pos.y - dragStartPos.y) / vRect.height;
      const box = activeBoxes.find(b => b.id === activeBoxId);
      if (!box) return;

      if (activeHandle === 'br') {
        box.normW = Math.max(0.04, Math.min(1 - box.normX, initialBoxState.normW + deltaX));
        box.normH = Math.max(0.03, Math.min(1 - box.normY, initialBoxState.normH + deltaY));
      } else if (activeHandle === 'bl') {
        const newW = Math.max(0.04, initialBoxState.normW - deltaX);
        const newX = initialBoxState.normX + (initialBoxState.normW - newW);
        if (newX >= 0) {
          box.normX = newX;
          box.normW = newW;
        }
        box.normH = Math.max(0.03, Math.min(1 - box.normY, initialBoxState.normH + deltaY));
      } else if (activeHandle === 'tr') {
        box.normW = Math.max(0.04, Math.min(1 - box.normX, initialBoxState.normW + deltaX));
        const newH = Math.max(0.03, initialBoxState.normH - deltaY);
        const newY = initialBoxState.normY + (initialBoxState.normH - newH);
        if (newY >= 0) {
          box.normY = newY;
          box.normH = newH;
        }
      } else if (activeHandle === 'tl') {
        const newW = Math.max(0.04, initialBoxState.normW - deltaX);
        const newX = initialBoxState.normX + (initialBoxState.normW - newW);
        const newH = Math.max(0.03, initialBoxState.normH - deltaY);
        const newY = initialBoxState.normY + (initialBoxState.normH - newH);
        if (newX >= 0) { box.normX = newX; box.normW = newW; }
        if (newY >= 0) { box.normY = newY; box.normH = newH; }
      }
      renderBoxes();
    } else if (isDrawingNewBox) {
      // Draw live bounding box
      let minX = Math.min(dragStartPos.x, pos.x);
      let maxX = Math.max(dragStartPos.x, pos.x);
      let minY = Math.min(dragStartPos.y, pos.y);
      let maxY = Math.max(dragStartPos.y, pos.y);

      // Clamp to video render box
      minX = Math.max(vRect.left, Math.min(vRect.left + vRect.width, minX));
      maxX = Math.max(vRect.left, Math.min(vRect.left + vRect.width, maxX));
      minY = Math.max(vRect.top, Math.min(vRect.top + vRect.height, minY));
      maxY = Math.max(vRect.top, Math.min(vRect.top + vRect.height, maxY));

      let tempBox = document.getElementById('temp-drawing-box');
      if (!tempBox) {
        tempBox = document.createElement('div');
        tempBox.id = 'temp-drawing-box';
        tempBox.className = 'selection-box active';
        boxOverlay.appendChild(tempBox);
      }
      tempBox.style.left = `${minX}px`;
      tempBox.style.top = `${minY}px`;
      tempBox.style.width = `${maxX - minX}px`;
      tempBox.style.height = `${maxY - minY}px`;
    }
  }

  function onPointerUp(e) {
    window.removeEventListener('mousemove', onPointerMove);
    window.removeEventListener('touchmove', onPointerMove);
    window.removeEventListener('mouseup', onPointerUp);
    window.removeEventListener('touchend', onPointerUp);

    if (isDrawingNewBox) {
      const tempBox = document.getElementById('temp-drawing-box');
      if (tempBox) {
        const vRect = getVideoRenderBox();
        const pos = getEventPos(e);
        let minX = Math.min(dragStartPos.x, pos.x);
        let maxX = Math.max(dragStartPos.x, pos.x);
        let minY = Math.min(dragStartPos.y, pos.y);
        let maxY = Math.max(dragStartPos.y, pos.y);

        const w = maxX - minX;
        const h = maxY - minY;

        if (w >= 16 && h >= 14) {
          const normX = Math.max(0, (minX - vRect.left) / vRect.width);
          const normY = Math.max(0, (minY - vRect.top) / vRect.height);
          const normW = Math.min(1 - normX, w / vRect.width);
          const normH = Math.min(1 - normY, h / vRect.height);

          activeBoxes.push({
            id: nextBoxId++,
            normX, normY, normW, normH
          });
          activeBoxId = nextBoxId - 1;
        }
        tempBox.remove();
      }
      renderBoxes();
    }

    isDraggingBox = false;
    isResizingBox = false;
    isDrawingNewBox = false;
    initialBoxState = null;
    activeHandle = null;
  }

  // Convert activeBoxes to real video pixel coordinates
  function getPixelBoxes() {
    const vw = studioVideo.videoWidth || 720;
    const vh = studioVideo.videoHeight || 1280;

    return activeBoxes.map(b => ({
      x: Math.round(b.normX * vw),
      y: Math.round(b.normY * vh),
      w: Math.round(b.normW * vw),
      h: Math.round(b.normH * vh)
    }));
  }

  // Preview Frame Button Handler
  previewFrameBtn.addEventListener('click', async () => {
    if (activeBoxes.length === 0) {
      alert("Vui lòng vẽ hoặc chọn ít nhất 1 vùng chữ để làm mờ.");
      return;
    }

    previewFrameModal.style.display = 'flex';
    previewFrameLoading.style.display = 'block';
    previewFrameImg.style.display = 'none';

    try {
      const response = await fetch('/api/preview-blur-frame', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          videoUrl: currentVideoData.videoUrl,
          boxes: getPixelBoxes(),
          mode: getSelectedMode(),
          blurStrength: parseInt(blurStrengthSlider.value, 10),
          time: studioVideo.currentTime || 1.0
        })
      });

      if (!response.ok) {
        const err = await response.json();
        throw new Error(err.error || 'Lỗi tạo khung hình xem trước.');
      }

      const blob = await response.blob();
      const imgUrl = URL.createObjectURL(blob);
      previewFrameImg.src = imgUrl;
      previewFrameImg.onload = () => {
        previewFrameLoading.style.display = 'none';
        previewFrameImg.style.display = 'block';
      };
    } catch (err) {
      previewFrameLoading.style.display = 'none';
      alert("Không thể tạo khung hình mẫu: " + err.message);
      previewFrameModal.style.display = 'none';
    }
  });

  closeFramePreviewBtn.addEventListener('click', () => {
    previewFrameModal.style.display = 'none';
  });

  confirmFrameOkBtn.addEventListener('click', () => {
    previewFrameModal.style.display = 'none';
    startProcessBtn.click();
  });

  // Start Full Video Processing Handler
  startProcessBtn.addEventListener('click', async () => {
    if (activeBoxes.length === 0) {
      alert("Vui lòng tạo ít nhất 1 vùng chọn chữ cần xóa.");
      return;
    }

    // UI Loading state
    startProcessBtn.disabled = true;
    previewFrameBtn.disabled = true;
    processingIndicator.style.display = 'flex';
    studioError.style.display = 'none';
    studioResultCard.style.display = 'none';

    try {
      const response = await fetch('/api/process-video-blur', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          videoUrl: currentVideoData.videoUrl,
          boxes: getPixelBoxes(),
          mode: getSelectedMode(),
          blurStrength: parseInt(blurStrengthSlider.value, 10),
          title: currentVideoData.title || 'douyin-video'
        })
      });

      const resData = await response.json();

      if (!response.ok || !resData.success) {
        throw new Error(resData.error || 'Đã xảy ra lỗi trong quá trình render video.');
      }

      // Display processed result
      processedVideoPreview.src = resData.previewUrl;
      downloadProcessedBtn.href = resData.downloadUrl;
      studioResultCard.style.display = 'flex';
      studioResultCard.scrollIntoView({ behavior: 'smooth', block: 'end' });

    } catch (err) {
      studioError.style.display = 'flex';
      studioErrorMsg.textContent = err.message;
    } finally {
      processingIndicator.style.display = 'none';
      startProcessBtn.disabled = false;
      previewFrameBtn.disabled = false;
    }
  });

  // Guide Section Tabs logic
  const tabButtons = document.querySelectorAll('.tab-btn');
  const tabContents = document.querySelectorAll('.tab-content');

  tabButtons.forEach(btn => {
    btn.addEventListener('click', () => {
      tabButtons.forEach(b => b.classList.remove('active'));
      tabContents.forEach(c => c.classList.remove('active'));

      btn.classList.add('active');
      const targetId = btn.getAttribute('data-target');
      const targetContent = document.getElementById(targetId);
      if (targetContent) targetContent.classList.add('active');
    });
  });

  // FAQ Accordion logic
  const faqQuestions = document.querySelectorAll('.faq-question');

  faqQuestions.forEach(q => {
    q.addEventListener('click', () => {
      const faqItem = q.parentElement;
      const isActive = faqItem.classList.contains('active');

      document.querySelectorAll('.faq-item').forEach(item => {
        item.classList.remove('active');
        item.querySelector('.faq-answer').style.maxHeight = null;
      });

      if (!isActive) {
        faqItem.classList.add('active');
        const answer = faqItem.querySelector('.faq-answer');
        answer.style.maxHeight = answer.scrollHeight + 'px';
      }
    });
  });
});
