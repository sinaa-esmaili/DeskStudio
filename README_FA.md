# راهنمای فارسی DeskStudio v2.0

**[English Documentation (README.md)](README.md)**

**DeskStudio v2.0** یک نمایشگر رومیزی، ویژوالایزر ۲۴ حالتهٔ صدا و استریم‌دک لمسی کاملاً محلی (آفلاین روی شبکهٔ Wi-Fi) برای گوشی‌های اندرویدی AMOLED است که در کنار استودیوی شخصی‌سازی ۵ تب روی ویندوز ۱۱ اجرا می‌شود.

## ویژگی‌های اصلی

- **۱۰ تم سخت‌افزاری (WCAG 2.1 Pure AMOLED):** شامل `Braun Amber`، `Nothing Dot`، `Porsche Cockpit`، `Phosphor Lab`، `Arctic Optitron`، `Stealth Mono`، `Midnight Crimson`، `TE Field`، `Hi-Fi Gold` و `VFD Cyan` + رنگ سفارشی و استخراج خودکار رنگ از کاور آهنگ.
- **ویژوالایزر ۲۴ حالتهٔ واقعی (WASAPI Loopback 32-Band DSP):** دریافت استریوی `L/R`، نرمال‌سازی AGC، تشخیص ضرب‌آهنگ (BPM) و خواب خودکار در سکوت برای محافظت از صفحهٔ OLED.
- **فضای کار ترکیبی (۱۰ تب داخلی، ۱۳ ویجت و ۴ الگوی صفحه):** نوار ناوبری پویا، پشتیبانی از تب‌های سفارشی `full` / `split_50_50` / `split_60_40` / `grid_3`، قفل تب (`PIN`)، مینی‌پلیر دائمی `34px` و اسلایدر لبهٔ راست (`VOL ↔ BRT`).
- **استریم‌دک و کنترل سخت‌افزار ویندوز ۱۱:** کنترل رسانه (GSMTC + Fallback خودکار کلیدهای سخت‌افزاری HID)، میکسر صدا، تغییر خروجی صوتی پیش‌فرض (`WASAPI`)، تنظیم روشنایی مانیتور (`DDC/CI` + `WMI`)، `Caffeine`، وضعیت `DND`، اسکرین‌شات و قفل سیستم.
- **ساعت شب ۴ حالته (StandBy Night):** `FLIP CLOCK`، `CHRONO ARC 60-TICK`، `DOT MATRIX 5×7` و `DIGITAL` با محافظ سوختگی AMOLED (جابه‌جایی پیکسل و کم‌نوری خودکار).
- **استودیوی زندهٔ ۵ تب (`/studio`):** پیش‌نمایش زندهٔ مقیاس‌شده، ویرایشگر دک، طراح چیدمان تب‌ها، مدیریت والپیپر و تایپوگرافی دوگانه با پشتیبانی کامل از زبان فارسی و تاریخ شمسی.

## اجرای سریع

```powershell
git clone https://github.com/sinaa-esmaili/DeskStudio.git
cd DeskStudio
python -m venv .venv
.\.venv\Scripts\python.exe -m pip install -r requirements.txt
.\.venv\Scripts\python.exe run.py
```

پس از اجرا، **QR Code** اتصال در ترمینال نمایش داده می‌شود:
- **نمایشگر گوشی روی Wi-Fi:** `http://<LAN-IP>:8765/`
- **استودیوی شخصی‌سازی روی کامپیوتر:** `http://127.0.0.1:8765/studio`

## والپیپرها و فونت‌های محلی

- والپیپرهای تصویری و ویدیویی خود را در پوشهٔ `~/Videos/DeskStudio` قرار دهید (یا متغیر محیطی `DESK_STUDIO_WALLPAPER_DIR` را تنظیم کنید). این پوشه کاملاً **فقط‌خواندنی** است.
- در مخزن عمومی تنها فونت‌های آزاد با مجوز **SIL OFL 1.1** قرار داده شده‌اند. برای استفاده از فونت‌های بیشتر، فایل‌های `.ttf`/`.otf`/`.woff2` را در پوشهٔ `~/Fonts/DeskStudio` بگذارید یا `DESK_STUDIO_FONT_DIR` را تنظیم کنید.

## نکات شبکه و فایروال

1. اگر فایروال ویندوز اتصال گوشی را مسدود کرد، یک بار در PowerShell (Run as Administrator) اجرا کنید:
   ```powershell
   netsh advfirewall firewall add rule name="DeskStudio 8765" dir=in action=allow protocol=TCP localport=8765
   ```
2. در حالت VPN TUN، گزینهٔ **Bypass LAN** را فعال کنید تا ترافیک شبکهٔ محلی مستقیم باشد.
3. در تنظیمات گوشی اندرویدی، از **Developer Options → Stay awake** استفاده کنید.

## مجوز

منتشرشده تحت مجوز [MIT](LICENSE) — © 2026 Sina Esmaeili.
