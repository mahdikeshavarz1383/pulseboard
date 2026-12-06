# PulseBoard 2.1.1

داشبورد فارسی و راست‌چین برای پایش قیمت رمزارز، خبرهای ایران و جهان، فناوری، امنیت و نتایج فوتبال. مناسب اجرا روی VPS لینوکسی با Docker Compose.

## امکانات
- رابط واکنش‌گرا و تاریک، جست‌وجوی خبر و فیلتر موضوعی
- قیمت ۶ رمزارز از CoinGecko؛ نمایش قیمت، تغییر ۲۴ ساعته و ارزش بازار
- خبرخوان RSS از BBC فارسی، BBC World، GitHub Blog، Docker Blog، Cloudflare Blog و TechCrunch
- نتایج مسابقات روز از API-Football با کلید رایگان؛ کلید فقط در backend نگهداری می‌شود
- کش سمت سرور، timeout برای درخواست‌های بیرونی، نمایش خطا و نگهداری آخرین دادهٔ موفق در صورت خطای موقت
- health check، اجرای container با کاربر غیر root، محدودیت لاگ Docker و اتصال فقط روی localhost

## اجرا با Docker
```bash
cp .env.example .env
# کلید رایگان API-Football را در API_FOOTBALL_KEY قرار بده
docker compose up -d --build
docker compose ps
curl -fsS http://127.0.0.1:4100/api/health
```
سپس Nginx را با فایل `nginx/pulseboard.conf` تنظیم کن. مقدار `YOUR_DOMAIN_OR_IP` را با دامنه یا IP خودت عوض کن:
```bash
sudo cp nginx/pulseboard.conf /etc/nginx/sites-available/pulseboard
sudo nano /etc/nginx/sites-available/pulseboard
sudo ln -s /etc/nginx/sites-available/pulseboard /etc/nginx/sites-enabled/pulseboard
sudo nginx -t && sudo systemctl reload nginx
```
اگر default site تداخل دارد، پس از بررسی آن را غیرفعال کن. برای HTTPS پس از تنظیم DNS می‌توانی از Certbot استفاده کنی.

## به‌روزرسانی
```bash
docker compose down
docker compose up -d --build
docker compose logs -f --tail=100 pulseboard
```

## فعال‌سازی فوتبال (رایگان)
1. در [صفحه ثبت‌نام API-Football](https://dashboard.api-football.com/register) حساب بساز و ایمیل را تأیید کن.
2. از بخش Account → My Access کلید API را کپی کن.
3. در VPS فایل `.env` را باز کن و مقدار `API_FOOTBALL_KEY` را وارد کن. کلید را در GitHub یا کد frontend قرار نده.
4. کانتینر را بازسازی کن: `docker compose up -d --build`

پلن رایگان طبق صفحه رسمی ۱۰۰ درخواست در روز دارد و کارت بانکی نمی‌خواهد. این پروژه یک درخواست برای مسابقات روز را هر ۱۵ دقیقه cache می‌کند (حدود ۹۶ درخواست در ۲۴ ساعت در حالت اجرای پیوسته). اگر کانتینر را مکرراً restart کنی یا endpoint را از چند instance اجرا کنی، مصرف واقعی ممکن است بیشتر شود.

## API
- `GET /api/health` وضعیت سلامت
- `GET /api/status` تنظیمات عمومی
- `GET /api/crypto` قیمت‌ها
- `GET /api/news` خبرها و وضعیت منابع
- `GET /api/football` نتایج فوتبال

## تنظیم سرعت
متغیرهای `.env`:
- `POLL_SECONDS`: فاصلهٔ بررسی مجدد مرورگر (پیش‌فرض ۲۰ ثانیه)
- `CRYPTO_CACHE_SECONDS`: کش قیمت (۲۰ ثانیه)
- `NEWS_CACHE_SECONDS`: کش RSS (۹۰ ثانیه)
- `FOOTBALL_CACHE_SECONDS`: کش فوتبال (۹۰۰ ثانیه؛ حداکثر حدود ۹۶ درخواست زمان‌بندی‌شده در روز)

کوتاه‌کردن فاصلهٔ polling لزوماً دادهٔ تازه‌تر تولید نمی‌کند و ممکن است محدودیت سرویس‌دهنده‌ها را فعال کند.

## نکتهٔ مهم دربارهٔ «آنلاین» و «آنی»
این نسخه داده‌ها را به‌صورت دوره‌ای دریافت می‌کند، نه tick-by-tick. قیمت رمزارز به محدودیت و دسترسی CoinGecko وابسته است. RSS فقط پس از انتشار یا به‌روزرسانی ناشر تغییر می‌کند؛ بنابراین تضمین خبر فوری ممکن نیست. API-Football در پلن رایگان ۱۰۰ درخواست در روز دارد؛ پروژه برای حفظ سهمیه، پاسخ مسابقات روز را ۱۵ دقیقه cache می‌کند. این یعنی نتایج ممکن است تا حدود ۱۵ دقیقه تأخیر داشته باشند و پس از restartهای مکرر سرور نیز سهمیه باید کنترل شود. دسترسی شبکهٔ VPS ایران به هر منبع باید از خود سرور آزمایش شود. اگر منبعی مسدود باشد، در بخش خبرها ناموفق نمایش داده می‌شود؛ این پروژه عمداً ادعا نمی‌کند همهٔ منابع همیشه در دسترس‌اند.

## عیب‌یابی اتصال منبع
```bash
curl -L -sS -o /dev/null -w 'HTTP %{http_code} | %{time_total}s\n' --max-time 12 https://api.coingecko.com/api/v3/ping
curl -L -sS -o /dev/null -w 'HTTP %{http_code} | %{time_total}s\n' --max-time 12 https://feeds.bbci.co.uk/persian/rss.xml
```
کد 200 معمولاً نشانهٔ دسترسی است؛ 403/429/5xx یا timeout می‌تواند از محدودیت شبکه یا خود سرویس‌دهنده باشد.
