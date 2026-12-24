# BUG TV Web — সেটআপ ও ডিপ্লয় গাইড

এই ফোল্ডারটি BUG TV-এর নতুন ওয়েব সাইট। এটি Vite + TypeScript দিয়ে বানানো,
কোনো ব্যাকএন্ড নেই, GitHub Pages-এ স্ট্যাটিক সাইট হিসেবে চলে।
সাইটের ঠিকানা: `https://zaman-topu.is-a.dev/Ip-tv-Collection/`

## ১. সাইট কীভাবে কাজ করে

1. `scripts/scan.mjs` রিপোজিটরির সব M3U ফাইল পড়ে চ্যানেল ও ব্যাকআপ লিংক এক করে।
2. প্রতিটি লিংকের HLS ম্যানিফেস্ট, ভ্যারিয়েন্ট এবং একটি সেগমেন্ট পরীক্ষা করে
   (টাইমআউট, CORS ও HTTPS সহ)। ফলাফল থাকে `public/status.json`-এ।
3. `scripts/split-status.mjs` সেই ফাইলকে ছোট টুকরোয় ভাগ করে:
   - `public/catalog.json` — গ্রিডের চ্যানেল তালিকা (লিংক ছাড়া)
   - `public/streams/<hex>.json` — প্লে করার সময় যে ফাইলটি আসে
   - `public/logos/<0-3>.json` — চ্যানেল লোগো, পেজ আঁকা শেষ হলে লোড হয়
   - `public/status.json` — পুরো ফাইল (পরের রান এটি লাইভ সাইট থেকে পড়ে)
4. `.github/workflows/deploy.yml` পরীক্ষা, স্ক্যান, টেস্ট, বিল্ড করে GitHub Pages-এ
   ডিপ্লয় করে।

`status.json` কখনো কমিট হয় না; এটি `.gitignore`-এ আছে।

### চ্যানেলের অবস্থা (status)

| অবস্থা | মানে |
| --- | --- |
| `live` | ম্যানিফেস্ট, ভ্যারিয়েন্ট ও সেগমেন্ট সব সফল, CORS আছে, তাই ব্রাউজারে চলে |
| `unverified` | টাইমআউট, 403, জিও-ব্লক, বা পরপর ১–২ বার ব্যর্থ। প্রমাণ নয় যে চ্যানেল বন্ধ |
| `incompatible` | লিংক আছে কিন্তু ব্রাউজারে চলবে না: `http://`, CORS নেই, DASH (`.mpd`), DRM, `.mkv`, `rtmp` ইত্যাদি |
| `dead` | টানা ৩ বার হার্ড ব্যর্থ (404, 5xx, নেটওয়ার্ক সমস্যা) |

কোনো সোর্স মুছে ফেলা হয় না। ডিফল্ট গ্রিডে শুধু `live` চ্যানেল দেখায়;
"Show unverified" টগল চালু করলে `unverified` চ্যানেলও আসে।
`incompatible` ও `dead` লুকানো থাকে, "Show all sources" চালু করলে দেখা যায়।

## ২. GitHub Pages চালু করা (একবারই)

1. GitHub-এ রিপোজিটরি খুলুন → **Settings → Pages**।
2. **Build and deployment → Source**-এ **GitHub Actions** বাছুন।
3. **Actions** ট্যাবে গিয়ে **Check, Build & Deploy Web** ওয়ার্কফ্লোটি **Run workflow**
   দিয়ে চালান (অথবা `main`-এ যেকোনো পুশ করুন)।
4. সবুজ হলে সাইট খুলুন: `https://zaman-topu.is-a.dev/Ip-tv-Collection/`

কাস্টম ডোমেইন (যেমন `zaman-topu.is-a.dev`) থাকলে সেটি **Settings → Pages → Custom domain**-এ
দেওয়া থাকতে হবে। ডোমেইন বদলালে `.github/workflows/deploy.yml`-এ আগের
`status.json` খোঁজার দুটি URL-ও বদলান।

## ৩. সময়সূচি (schedule)

ওয়ার্কফ্লো এখন প্রতি ঘণ্টায় (incremental) আর প্রতি রবিবার একবার (full) চলে (রিপোজিটরি পাবলিক):

```yaml
on:
  schedule:
    - cron: '0 * * * *'      # প্রতি ঘণ্টায়: সবচেয়ে পুরনো চেক হওয়া সোর্স আগে
    - cron: '30 0 * * 0'     # প্রতি রবিবার 00:30 UTC: সব সোর্স ফুল স্ক্যান
```

- রিপোজিটরি প্রাইভেট হলে প্রথম cron বদলে দিন: `'0 */3 * * *'` (প্রতি ৩ ঘণ্টায়)।
- সময়সূচি বন্ধ করতে চাইলে `schedule:` অংশটি মুছে দিন।
- বন্ধ থাকা অবস্থায় আবার চালু করতে `schedule:` অংশটি আবার যোগ করে কমিট করুন।
- হাতে চালাতে: **Actions → Check, Build & Deploy Web → Run workflow**।
  ফুল স্ক্যান চাইলে `Full scan` টিক দিন।
- `main`-এ পুশ করলে ও ঘণ্টার শিডিউলে শুধু incremental স্ক্যান চলে;
  ফুল স্ক্যান শুধু সাপ্তাহিক শিডিউলে ও ম্যানুয়াল `Full scan`-এ চলে।
- ঘণ্টার রানে স্ক্যানার ৭ মিনিট (`--budget 420`) চলে; শেষ না হলে বাকি সোর্সের
  আগের অবস্থা রেখে দেয়, আর পরের রানে সবচেয়ে পুরনো (`checkedAt`) সোর্স আগে নেয়,
  তাই ধীরে ধীরে পুরো ক্যাটালগ কভার হয়।
- ফুল স্ক্যানে (`--budget 3600`, concurrency 100, timeout 12s) সব সোর্স চেক হয়;
  রান ৮৫ মিনিটের নিচে থাকে। কাজের স্ট্রিম যেন ভুয়া টাইমআউট না খায়, তাই
  timeout বড় আর concurrency মাঝারি রাখা হয়। বাজেট শেষ হয়ে গেলে বাকি সোর্সের
  আগের অবস্থা থেকে যায় এবং পরের রানে সেগুলো আগে চেক হয়।

## ৪. নতুন চ্যানেল যোগ করা

### সহজ উপায়: `custom_playlist.m3u`

রিপোজিটরির মূলে `custom_playlist.m3u`-এ একটি লাইন জুড়ে দিন:

```m3u
#EXTINF:-1 tvg-id="Channel.bd@SD" tvg-logo="https://example.com/logo.png" group-title="News",Channel Name (720p)
https://example.com/stream/index.m3u8
```

- `group-title` ইংরেজিতে দিন: News, Sports, Entertainment, Movies, Series, Kids,
  Music, Documentary, Religious, Lifestyle, Learning, General।
- `tvg-id`-এর শেষে `.bd`, `.in`, `.us` থাকলে কার্ডে দেশের কোড দেখাবে।
- `custom_playlist.m3u` অটো-আপডেট কখনো মুছে দেয় না।
- একটি চ্যানেলের একাধিক লিংক দিলে (যেমন `Channel Name (720p)` ও `Channel Name (Backup)`)
  সেগুলো একই চ্যানেলের ব্যাকআপ হিসেবে যুক্ত হয়। প্লে করতে না পারলে সাইট নিজেই
  পরের লিংক চেষ্টা করে।

### অন্য উপায়: `FINAL_IPTV_ACTIVE.m3u` / `FINAL_IPTV_GEO.m3u` / `FINAL_IPTV_COMPLETE.m3u`

অটো-আপডেট বট (`auto-updater.yml`) এই ফাইলগুলো নিজে বানায়, তাই হাতে সম্পাদনা করলে
পরের রানে হারাতে পারে। স্থায়ী চ্যানেলের জন্য `custom_playlist.m3u` ব্যবহার করুন।

নতুন চ্যানেল যোগ করার পর ওয়ার্কফ্লো হাতে চালালেই সাইটে দেখা যাবে।

## ৫. লোকালি চালানো

```bash
cd web
npm ci
npm run scan:offline        # ইন্টারনেট ছাড়া: পুরনো channel_status.json থেকে ক্যাটালগ
node scripts/split-status.mjs
npm run dev                 # http://localhost:5173/Ip-tv-Collection/
```

আসল স্ক্যান চালতে:

```bash
node scripts/scan.mjs --prev public/status.json --out public/status.json
node scripts/split-status.mjs
```

উপযোগী অপশন: `--limit 200` (শুধু প্রথম ২০০ সোর্স), `--concurrency 100`,
`--timeout 6000`, `--budget 300`, `--offline`।

চেক কমান্ড:

```bash
npm run typecheck
npm run lint
npm test
npm run build
```

## ৬. কোনো লিংক কাজ না করলে

- প্লেয়ারে "Try again" চাপুন; সাইট নিজেই একবার রিট্রাই করে, তারপর ব্যাকআপ লিংক চেষ্টা করে।
- চ্যানেলের কার্ডে "Unverified" মানে চেকার (GitHub সার্ভার, বাংলাদেশের বাইরে) যাচাই
  করতে পারেনি। জিও-ব্লকের কারণে এটা হতে পারে; ব্রাউজারে চ্যানেলটি তবু চলতে পারে।
- "Unsupported" মানে লিংকটি `http://`, DASH, DRM, `.mkv` বা এমন কিছু যা ব্রাউজারে চলে না।
- চ্যানেল মৃত হলে "Show all sources" চালু করে দেখুন; ৩ বার ব্যর্থ হলে সেটি `dead` হয়।

## ৭. ফাইল তালিকা

```text
web/
├── index.html
├── src/
│   ├── main.ts        অ্যাপ: ফিল্টার, URL 상태, ইভেন্ট
│   ├── player.ts      প্লেয়ার: hls.js (লেজি), ব্যাকআপ, কীবোর্ড/রিমোট
│   ├── grid.ts        ভার্চুয়ালাইজড গ্রিড
│   ├── data.ts        catalog / streams / logos লোডার
│   ├── store.ts       ফেভারিট, রিসেন্ট, ভলিউম, URL
│   ├── format.ts      লেবেল, সংখ্যা, তারিখ (Intl)
│   ├── dom.ts         DOM ও আইকন হেল্পার
│   ├── types.ts       ডেটা টাইপ
│   ├── style.css      স্টাইল
│   └── assets/fonts/  Archivo ও JetBrains Mono (সেলফ-হোস্টেড)
├── scripts/
│   ├── scan.mjs       লাইভ স্ক্যানার (CLI)
│   ├── split-status.mjs  status.json ভাগ করা
│   └── lib/           m3u, categories, check, catalog
├── tests/             Node টেস্ট (স্ক্যানার ও পার্সার)
└── public/            favicon, logo, জেনারেটেড ডেটা (gitignored)
```

## ৮. নিরাপত্তা

- সাইটে কোনো টোকেন, পাসওয়ার্ড বা সিক্রেট রাখা হয় না। প্লেলিস্টের লিংক যেগুলোতে
  টোকেন বা `user@host` আছে সেগুলো শুধু ডেটা হিসেবে দেখানো হয়, কপি বা লগ করা হয় না।
- সাইট কোনো স্ট্রিম প্রক্সি বা রি-স্ট্রিম করে না, DRM ভাঙে না।
- চ্যানেলের নাম ও অন্য সব লেখা `textContent` দিয়ে বসানো হয়, `innerHTML` ব্যবহার হয় না।
- শুধু `http://` ও `https://` লিংক প্লেয়ারে পাঠানো হয়।
