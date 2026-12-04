# Đoán Chữ Live – APK tự nhận bình luận TikTok (không cần server)

App nối thẳng tới Euler Stream bằng WebSocket (file `www/euler-socket.js`), không cần Node/Termux/máy tính.

## Build APK
Giải nén, tải nội dung thư mục lên một repo GitHub (nhớ cả thư mục `.github`), vào **Actions → Build APK → Run workflow**,
rồi tải `doan-chu-live-apk` ở mục Artifacts (giải nén ra `app-debug.apk`).
Hoặc trên Windows (Node 18+, JDK 17, Android SDK): `npm install` → `npx cap add android` → `npx cap sync android` → `cd android` → `.\gradlew.bat assembleDebug`

## Dùng
Mở app → bấm ⚙ → nhập **Tên TikTok** (ID sau dấu @) và **API key Euler Stream** (tạo miễn phí ở eulerstream.com) → Bắt đầu.
Phải đang LIVE thì mới nhận được. Dòng trạng thái trên cùng hiện số gói nhận được / đọc được.
Nếu "gói" tăng mà "đọc được" = 0, chụp dòng đó gửi lại để chỉnh.
