# 🎨 你畫我猜（LINE LIFF 版）

在 LINE 裡開房間、邀請好友，一個人畫、其他人猜，猜得越快分數越高。

## 檔案說明

| 檔案 | 用途 |
|---|---|
| `index.html` | 畫面 |
| `style.css` | 樣式 |
| `app.js` | 遊戲邏輯（房間、輪流、計分、畫布同步） |
| `store.js` | 即時資料層（Firebase，或單機測試用的 localStorage） |
| `words.js` | 題庫，想加題目改這裡 |
| `config.js` | **唯一需要修改的設定檔**（LIFF ID、Firebase 設定） |
| `database.rules.json` | Firebase 資料庫安全規則 |

## 遊戲規則

- 房主按「開始」後，大家輪流當畫家，每人畫的次數 = 輪數
- 畫家從 3 個題目中選 1 個（15 秒內沒選會自動選）
- 猜對的人得 **50～100 分**（越快越高），畫家每有一人猜對得 **25 分**
- 作畫時間剩 40% 時會提示一個字
- 全部人猜對或時間到就公布答案，接著換下一位畫家

---

## 步驟 0：先在電腦上試玩（不需要任何帳號）

`config.js` 保持空白時是**單機測試模式**：同一個瀏覽器開多個分頁，每個分頁就是一位玩家。

```powershell
cd draw-guess
python -m http.server 8080
```

打開 http://localhost:8080，建立房間後，用另一個分頁開啟相同網址（記下房間代碼加入）。

> 一定要透過 http 伺服器開啟，直接雙擊 index.html 無法載入 JS 模組。

---

## 步驟 1：建立 Firebase 即時資料庫（免費）

讓不同手機能即時同步畫面。

1. 到 https://console.firebase.google.com 建立專案（Google Analytics 可以關掉）
2. 左側「建構 → Realtime Database」→「建立資料庫」→ 地區選 **新加坡（asia-southeast1）** → 選「鎖定模式」
3. 切到「規則」分頁，貼上 `database.rules.json` 的內容 → 發布
4. 回到「專案設定（齒輪）→ 一般 → 你的應用程式」→ 點 `</>` 新增網頁應用程式
5. 把畫面上的 `firebaseConfig` 內容填進 `config.js` 的 `FIREBASE_CONFIG`
   （一定要包含 `databaseURL`）

> ⚠️ 這份規則讓任何知道網址的人都能讀寫 `rooms/`，適合朋友間玩樂。
> 若要公開大量使用，建議加上 Firebase Anonymous Auth 並收緊規則，也可以定期清掉舊房間。

## 步驟 2：把網頁放上網（GitHub Pages，免費）

1. 在 GitHub 建一個新的 repository，例如 `draw-guess`
2. 把這個資料夾裡的所有檔案上傳（Add file → Upload files）
3. Settings → Pages → Source 選 `main` 分支、`/ (root)` → Save
4. 等 1～2 分鐘，會得到網址：`https://你的帳號.github.io/draw-guess/`

（Netlify、Vercel、Firebase Hosting 也可以，只要是 HTTPS 就行）

## 步驟 3：建立 LIFF App

1. 到 https://developers.line.biz/console/ → 建立 Provider
2. 建立 **LINE Login** channel（App types 勾 Web app）
3. 進入 channel →「LIFF」分頁 →「Add」：
   - **LIFF app name**：你畫我猜
   - **Size**：`Full`
   - **Endpoint URL**：步驟 2 的 GitHub Pages 網址
   - **Scopes**：勾 `profile`、`openid`
   - **Bot link feature**：Off（之後想綁官方帳號再開）
   - **Scan QR**：Off
4. 建好後，在同一頁打開 **shareTargetPicker**（邀請好友功能需要）
5. 複製 **LIFF ID**（像 `2001234567-AbCdEfGh`）填進 `config.js` 的 `LIFF_ID`，重新上傳 `config.js`
6. Channel 預設是 **Developing**，只有你自己能開；要給朋友玩，記得點右上角改成 **Published**

## 步驟 4：開始玩！

把 `https://liff.line.me/你的LIFF_ID` 傳到 LINE 聊天室，點開 → 建立房間 → 按「📨 邀請 LINE 好友」選擇朋友或群組。
朋友點邀請卡片上的「加入遊戲」就會直接進入同一個房間。

---

## 常見問題

- **畫面一直顯示「載入中」**：檢查 `config.js` 的 LIFF ID 是否正確、Endpoint URL 是否和實際網址一致（包含結尾的 `/`）
- **朋友打不開**：channel 還是 Developing 狀態，改成 Published
- **邀請按鈕沒有跳出好友清單**：LIFF 設定裡的 shareTargetPicker 沒開，或是在 LINE 以外的瀏覽器開啟（會改成複製連結）
- **想在電腦上用假身分測試 LINE 版**：網址加上 `?test` 會略過 LINE 登入
