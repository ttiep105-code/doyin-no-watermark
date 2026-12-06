# Douyin Saver - Trình Tải Video Douyin Không Logo

Ứng dụng web tải video Douyin không watermark (logo) với giao diện hiện đại, tối ưu cho cả máy tính và điện thoại.

## Tính năng nổi bật

1. **Tải video không logo**: Tải trực tiếp video Douyin chất lượng cao đã loại bỏ hoàn toàn logo và ID người dùng.
2. **Xóa / Làm mờ chữ trong video**: Bộ công cụ Studio tương tác trên web cho phép vẽ vùng chọn, làm mờ (Blur), xóa chữ nội suy (Delogo), hoặc che thanh đen (Blackout) bằng FFmpeg. Có sẵn các preset vị trí phụ đề chân video, tiêu đề, xem trước khung hình và xuất video trực tiếp.
3. **Tải nhạc nền (MP3)**: Hỗ trợ tách và tải nhạc nền của video.
4. **Tải album ảnh**: Tải ảnh chất lượng cao từ các bài viết dạng album hình ảnh.
5. **Proxy Download**: Streaming file qua backend giúp tải trực tiếp trên mọi thiết bị (bao gồm cả Safari trên iOS) thay vì mở tab mới phát video.
6. **Giao diện hiện đại**: Thiết kế Glassmorphism tối sang trọng, hiệu ứng neon, tương thích 100% responsive.

## Yêu cầu về FFmpeg (Cho tính năng Xóa/Làm mờ chữ)
Để sử dụng tính năng render video làm mờ chữ, máy tính cần cài đặt FFmpeg:
- **Windows (WinGet)**: `winget install Gyan.FFmpeg`
- **Windows (Scoop)**: `scoop install ffmpeg`
- **Windows (Chocolatey)**: `choco install ffmpeg`
- Hoặc tải bản static build từ [ffmpeg.org](https://ffmpeg.org/download.html) và copy file `ffmpeg.exe` vào thư mục `bin/` của dự án (hoặc thư mục gốc dự án).

## Hướng dẫn cài đặt và chạy ứng dụng

### Yêu cầu hệ thống
- Đã cài đặt **Node.js** (Phiên bản khuyến nghị: v18 trở lên).

### Các bước khởi chạy

1. Mở terminal tại thư mục chứa dự án (`d:/code1/a1`).
2. Cài đặt các gói thư viện cần thiết:
   ```bash
   npm install
   ```
3. Khởi chạy máy chủ:
   - Chạy ở chế độ production:
     ```bash
     npm start
     ```
   - Chạy ở chế độ phát triển (auto reload):
     ```bash
     npm run dev
     ```
4. Mở trình duyệt và truy cập: [http://localhost:3000](http://localhost:3000).
