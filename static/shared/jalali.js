/* Pure JS Gregorian-to-Jalali calendar converter & Persian digit helpers. */

(function (global) {
  "use strict";

  const FA_DIGITS = ["۰", "۱", "۲", "۳", "۴", "۵", "۶", "۷", "۸", "۹"];
  const FA_WEEKDAYS = ["یک‌شنبه", "دوشنبه", "سه‌شنبه", "چهارشنبه", "پنج‌شنبه", "جمعه", "شنبه"];
  const FA_MONTHS = [
    "", "فروردین", "اردیبهشت", "خرداد", "تیر", "مرداد", "شهریور",
    "مهر", "آبان", "آذر", "دی", "بهمن", "اسفند",
  ];
  const EN_WEEKDAYS = ["SUNDAY", "MONDAY", "TUESDAY", "WEDNESDAY", "THURSDAY", "FRIDAY", "SATURDAY"];

  function toFaDigits(input) {
    return String(input).replace(/\d/g, (d) => FA_DIGITS[Number(d)]);
  }

  function toJalali(gy, gm, gd) {
    const gdm = [0, 31, 59, 90, 120, 151, 181, 212, 243, 273, 304, 334];
    const gy2 = gm > 2 ? gy + 1 : gy;
    let days =
      355666 +
      365 * gy +
      Math.floor((gy2 + 3) / 4) -
      Math.floor((gy2 + 99) / 100) +
      Math.floor((gy2 + 399) / 400) +
      gd +
      gdm[gm - 1];
    let jy = -1595 + 33 * Math.floor(days / 12053);
    days %= 12053;
    jy += 4 * Math.floor(days / 1461);
    days %= 1461;
    if (days > 365) {
      jy += Math.floor((days - 1) / 365);
      days = (days - 1) % 365;
    }
    const jm = days < 186 ? 1 + Math.floor(days / 31) : 7 + Math.floor((days - 186) / 30);
    const jd = 1 + (days < 186 ? days % 31 : (days - 186) % 30);
    return { jy, jm, jd };
  }

  function pad2(n) {
    return n < 10 ? "0" + n : String(n);
  }

  function formatClock(date, opts) {
    const d = date || new Date();
    const h24 = d.getHours();
    const m = d.getMinutes();
    const s = d.getSeconds();
    const is24 = !opts || opts.clock_24h !== false;
    const h = is24 ? h24 : (h24 % 12 || 12);
    const base = pad2(h) + ":" + pad2(m);
    const time = opts && opts.show_seconds ? base + ":" + pad2(s) : base;
    const j = toJalali(d.getFullYear(), d.getMonth() + 1, d.getDate());
    return {
      time,
      jalaliHuman: FA_WEEKDAYS[d.getDay()] + " " + toFaDigits(j.jd) + " " + FA_MONTHS[j.jm] + " " + toFaDigits(j.jy),
      jalaliShort: toFaDigits(j.jy + "/" + pad2(j.jm) + "/" + pad2(j.jd)),
      gregorian: d.getFullYear() + "-" + pad2(d.getMonth() + 1) + "-" + pad2(d.getDate()),
      weekdayEn: EN_WEEKDAYS[d.getDay()],
      weekdayFa: FA_WEEKDAYS[d.getDay()],
    };
  }

  global.DeskJalali = { toFaDigits, toJalali, formatClock };
})(window);
