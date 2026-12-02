/* Jewish Music — Hebrew calendar (jm-v204).
   No external library: the Dershowitz & Reingold algorithm, straight
   from "Calendrical Calculations". Used for:
   - Sefirat HaOmer & Three Weeks mode (Acapella Only turns on by itself
     on those dates) and the holiday modes (Chanukah, Purim, Pesach,
     Sukkot) — the app shows those songs and mixes when the holiday comes.
   Months are numbered from Tishrei: 1 Tishrei, 2 Cheshvan, 3 Kislev,
   4 Tevet, 5 Shevat, 6 Adar (Adar I in a leap year), 7 Adar II (leap
   years only), 8 Nisan, 9 Iyar, 10 Sivan, 11 Tammuz, 12 Av, 13 Elul.
   Exposed as window.HebrewCal. Pure functions — safe to call anywhere. */
(function () {
  // Rata Die Number of 1 Tishrei 1 AM (Monday, 7 Sep 3761 BCE Julian).
  var HEBREW_EPOCH = -1373427;

  function isLeap(y) { return ((7 * y + 1) % 19) < 7; }
  function isGregLeap(y) { return (y % 4 === 0 && y % 100 !== 0) || y % 400 === 0; }

  // Gregorian date -> Rata Die Number (1 = 1 Jan 1 CE).
  function gregorianRDN(y, m, d) {
    return 365 * (y - 1) + Math.floor((y - 1) / 4) - Math.floor((y - 1) / 100) + Math.floor((y - 1) / 400) +
      Math.floor((367 * m - 362) / 12) + (m <= 2 ? 0 : (isGregLeap(y) ? -1 : -2)) + d;
  }

  // RDN of 1 Tishrei of the given Hebrew year (molad + the four dechiyot).
  function newYear(y) {
    var months = Math.floor((235 * (y - 1) + 1) / 19);
    var parts = 204 + 793 * months;
    var hours = 5 + 12 * months + Math.floor(parts / 1080);
    var day = 1 + 29 * months + Math.floor(hours / 24);
    var remParts = parts % 1080;
    var remHours = hours % 24;
    day += HEBREW_EPOCH - 1; // elapsed days are 1-based from the epoch day itself
    function dow(rdn) { return ((rdn % 7) + 7) % 7; } // 0 = Sunday
    // The molad's own day of week — GaTRaD and BeTU are about when the
    // MOLAD falls, not the day after the molad-zaken postponement.
    // (5786: molad Monday noon -> zaken moves it to Tuesday; GaTRaD is
    // a Tuesday-molad rule, so it must NOT fire there.)
    var moladDow = dow(day);
    // 1. Molad Zaken: molad at or after noon (18h after 18:00) -> +1 day.
    if (remHours >= 18) day += 1;
    // 2. Lo ADU Rosh: Rosh Hashana never on Sunday, Wednesday or Friday.
    if (dow(day) === 0 || dow(day) === 3 || dow(day) === 5) day += 1;
    // 3. GaTRaD: common year, molad Tuesday at/after 9h 204p -> Thursday.
    if (!isLeap(y) && moladDow === 2 && (remHours > 9 || (remHours === 9 && remParts >= 204))) day += 2;
    // 4. BeTU TaKPaT: year after a leap year, molad Monday at/after 15h 589p -> Tuesday.
    if (isLeap(y - 1) && moladDow === 1 && (remHours > 15 || (remHours === 15 && remParts >= 589))) day += 1;
    return day;
  }

  // Length of a Hebrew year in days (353/354/355, or 383/384/385 leap).
  function yearLength(y) { return newYear(y + 1) - newYear(y); }

  // Days in each month of year y, in Tishrei order. Index 0 = Tishrei.
  function monthLengths(y) {
    var leap = isLeap(y), len = yearLength(y);
    var cheshvan = (len === 355 || len === 385) ? 30 : 29;
    var kislev = (len === 353 || len === 383) ? 29 : 30;
    var m = [30, cheshvan, kislev, 29, 30];
    if (leap) m.push(30, 29); else m.push(29); // Adar I 30 + Adar II 29, or Adar 29
    return m.concat([30, 29, 30, 29, 30, 29]);
  }

  // Gregorian Date -> { year, month, day, leap } (month 1 = Tishrei).
  function hebrewDate(gd) {
    var rdn = gregorianRDN(gd.getFullYear(), gd.getMonth() + 1, gd.getDate());
    // Rough year, then adjust — newYear is monotonic, so this lands in
    // at most a couple of steps.
    var year = Math.floor((rdn - HEBREW_EPOCH) / 365.25) + 1;
    while (newYear(year + 1) <= rdn) year++;
    while (newYear(year) > rdn) year--;
    var dayOfYear = rdn - newYear(year) + 1;
    var lens = monthLengths(year), month = 1;
    while (dayOfYear > lens[month - 1]) { dayOfYear -= lens[month - 1]; month++; }
    // Month numbers are normalized so Nisan is always 8: in a common
    // year there is no Adar II, so months after Adar (array index 6+)
    // are numbered one higher (Nisan 8, Iyar 9, ..., Elul 13).
    var monthNo = month;
    if (!isLeap(year) && month >= 7) monthNo = month + 1;
    return { year: year, month: monthNo, day: dayOfYear, leap: isLeap(year) };
  }

  // Sefirat HaOmer: 16 Nisan through 5 Sivan.
  function inOmer(gd) {
    var h = hebrewDate(gd);
    return (h.month === 8 && h.day >= 16) || h.month === 9 || (h.month === 10 && h.day <= 5);
  }
  // The Three Weeks: 17 Tammuz through 9 Av.
  function inThreeWeeks(gd) {
    var h = hebrewDate(gd);
    return (h.month === 11 && h.day >= 17) || (h.month === 12 && h.day <= 9);
  }
  function inSefiraOrThreeWeeks(gd) { return inOmer(gd) || inThreeWeeks(gd); }
  // Which one is it now — for the Settings status line.
  function sefiraName(gd) {
    if (inOmer(gd)) return 'Sefirat HaOmer';
    if (inThreeWeeks(gd)) return 'the Three Weeks';
    return null;
  }

  // Holiday on this date, or null. Chanukah 25 Kislev–2/3 Tevet,
  // Purim 14 Adar (14 Adar II in a leap year), Pesach 15–21 Nisan,
  // Sukkot 15–21 Tishrei.
  var HOLIDAYS = {
    chanukah: { key: 'chanukah', name: 'Chanukah', title: 'Chanukah Mix', sub: 'Songs for Chanukah',
      kw: /chanukah|hanukkah|chanuka|hanuka|dreidel|dreidle|menorah|latke|maccab|sivivon|al hanissim/ },
    purim: { key: 'purim', name: 'Purim', title: 'Purim Mix', sub: 'Songs for Purim',
      kw: /purim|megillah|hamantaschen|mishloach|adloyada|shushan|haman|mordechai.*esther/ },
    pesach: { key: 'pesach', name: 'Pesach', title: 'Pesach Mix', sub: 'Songs for Pesach',
      kw: /pesach|passover|pesah|seder|matzah|matza|dayenu|haggadah|afikoman|chametz|exodus|let my people|mah nishtanah/ },
    sukkot: { key: 'sukkot', name: 'Sukkot', title: 'Sukkot Mix', sub: 'Songs for Sukkot',
      kw: /sukkot|sukkos|sukkah|lulav|esrog|etrog|hoshana|simchas torah|simchat torah|shemini|arba minim/ }
  };
  function holiday(gd) {
    var h = hebrewDate(gd);
    if ((h.month === 3 && h.day >= 25) || (h.month === 4 && h.day <= (monthLengths(h.year)[2] === 30 ? 2 : 3))) return HOLIDAYS.chanukah;
    if (h.month === (h.leap ? 7 : 6) && h.day === 14) return HOLIDAYS.purim;
    if (h.month === 8 && h.day >= 15 && h.day <= 21) return HOLIDAYS.pesach;
    if (h.month === 1 && h.day >= 15 && h.day <= 21) return HOLIDAYS.sukkot;
    return null;
  }

  window.HebrewCal = {
    hebrewDate: hebrewDate, isLeap: isLeap,
    inOmer: inOmer, inThreeWeeks: inThreeWeeks,
    inSefiraOrThreeWeeks: inSefiraOrThreeWeeks, sefiraName: sefiraName,
    holiday: holiday, HOLIDAYS: HOLIDAYS
  };
  // Node test hook (harmless in the browser).
  if (typeof module !== 'undefined') module.exports = window.HebrewCal;
})();
