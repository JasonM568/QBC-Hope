/* 人生掃描儀．網站設定（安裝時只需要改這個檔案） */
window.SCANNER_CONFIG = {
  // 運作模式：'live' 連線結緣後台（正式上線用）｜'demo' 示範模式（資料只存在這台裝置）｜'open' 全部開放、不需結緣
  MODE: 'live',
  // 人生掃描儀的正式網址，會印在祈福卡與邀請文字上，例如 https://www.hope-academy.com.tw/scanner/
  SITE_URL: 'https://hope.huangxi.info/scanner',
  // 單位名稱與個資聯絡窗口（會顯示在個資告知事項）
  ORG: '希望學院',
  CONTACT: '',
  // 輔導長 LINE 連結（https:// 開頭），留空則顯示「連結建置中」
  MENTOR_LINE: '',
  // 個資告知版本：要和後台 scanner_settings 的 consentVersion 相同；改了告知內容就換一個版本號
  CONSENT_VERSION: '2026-11-v1'
};
