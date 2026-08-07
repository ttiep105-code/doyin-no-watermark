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
