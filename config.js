// ===== 設定檔：上線前只需要改這個檔案 =====

// 1) LINE LIFF ID（在 LINE Developers → LINE Login channel → LIFF 分頁取得）
//    留空字串 = 「單機測試模式」：不用 LINE，同一個瀏覽器開多個分頁就能測試。
export const LIFF_ID = '2012918524-eEf5FESh';

// 2) Firebase 設定（Firebase 主控台 → 專案設定 → 你的應用程式 → SDK 設定）
//    留空 = 使用瀏覽器本機儲存（只能同一台電腦、同一個瀏覽器的分頁互相連線）。
export const FIREBASE_CONFIG = {
  apiKey: 'AIzaSyAMyCHPcIJxHj1q4xUUoQzu_XzU-YF6Vs4',
  authDomain: 'draw-guess-656ef.firebaseapp.com',
  databaseURL: 'https://draw-guess-656ef-default-rtdb.asia-southeast1.firebasedatabase.app',
  projectId: 'draw-guess-656ef',
  storageBucket: 'draw-guess-656ef.firebasestorage.app',
  messagingSenderId: '345779532446',
  appId: '1:345779532446:web:1c711d194d646c777a018f',
};

// 3) 遊戲預設值（房主可以在大廳調整）
export const DEFAULTS = {
  rounds: 2,      // 每人輪流當畫家的次數
  drawTime: 80,   // 每回合作畫秒數
};
