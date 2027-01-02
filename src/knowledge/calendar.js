// Economic news whose minute is known in advance, written down by hand from the calendars of those who publish them.
//
// Right before such news real pairs sink, right after it they come back, see src/analysis/clock.js. The days that have
// passed are there to be measured (`npm run study -- news`), the days to come are for the bot. Every autumn the
// publishers show the days of the next year: add them here.
//
// Days and hours are local ones of `zone`. Groups that share an hour are in order of weight: a day belongs to the first.

const days = (year, list) => list.split(' ').map(day => `${year}-${day}`);

/** Claims come out on Thursdays, before a holiday on Wednesdays; while the government was closed there were none. */
function claims(from, to) {
  const moved = {
    '2025-06-19': '2025-06-18', '2025-11-27': '2025-11-26', '2025-12-25': '2025-12-24', '2026-01-01': '2025-12-31',
    '2026-11-26': '2026-11-25', '2027-11-11': '2027-11-10', '2027-11-25': '2027-11-24',
  };
  const found = [];
  for (let t = Date.parse(from); t <= Date.parse(to); t += 7 * 86_400_000) {
    const day = new Date(t).toISOString().slice(0, 10);
    if (day < '2025-10-02' || day > '2025-11-13') found.push(moved[day] ?? day);
  }
  return found;
}

/** Days from Monday to Friday when the banks of Japan are closed: https://www8.cao.go.jp/chosei/shukujitsu/gaiyou.html and the last day of a year with the first three. */
const JAPAN_CLOSED = new Set([
  ...days(2025, '05-05 05-06 07-21 08-11 09-15 09-23 10-13 11-03 11-24 12-31'),
  ...days(2026, '01-01 01-02 01-12 02-11 02-23 03-20 04-29 05-04 05-05 05-06 07-20 08-11 09-21 09-22 09-23 10-12 11-03 11-23 12-31'),
  ...days(2027, '01-01 01-11 02-11 02-23 03-22 04-29 05-03 05-04 05-05 07-19 08-11 09-20 09-23 10-11 11-03 11-23 12-31'),
]);

/** «Gotobi»: the firms of Japan pay on the 5th, 10th, 15th, 20th, 25th and on the last day of a month; when it is closed, on the last open day before. */
export const PAYDAYS = new Set(Array.from({ length: 32 }, (_, i) => 4 + i).flatMap(month => [5, 10, 15, 20, 25, new Date(Date.UTC(2025, month + 1, 0)).getUTCDate()].map(number => {
  let t = Date.UTC(2025, month, number);
  const name = () => new Date(t).toISOString().slice(0, 10);
  while (new Date(t).getUTCDay() % 6 === 0 || JAPAN_CLOSED.has(name())) t -= 86_400_000;
  return name();
})));

const BLS = 'https://www.bls.gov/schedule/2027/home.htm';

export const RELEASES = {
  usa: {
    zone: 'America/New_York', at: '08:30', sources: [BLS, 'https://www.census.gov/retail/release_schedule.html', 'https://www.bea.gov/news/schedule'],
    news: {
      'інфляція у США (CPI)': [
        ...days(2025, '05-13 06-11 07-15 08-12 09-11 10-24 12-18'), ...days(2026, '01-13 02-13 03-11 04-10 05-12 06-10 07-14 08-12 09-11 10-14 11-10 12-10'),
        ...days(2027, '01-13 02-11 03-10 04-13 05-12 06-10 07-14 08-11 09-14 10-14 11-10 12-10'),
      ],
      'зайнятість у США (NFP)': [
        ...days(2025, '06-06 07-03 08-01 09-05 11-20 12-16'), ...days(2026, '01-09 02-11 03-06 04-03 05-08 06-05 07-02 08-07 09-04 10-02 11-06 12-04'),
        ...days(2027, '01-08 02-05 03-05 04-02 05-07 06-04 07-02 08-06 09-03 10-08 11-05 12-03'),
      ],
      'ціни виробників у США (PPI)': [
        ...days(2025, '05-15 06-12 07-16 08-14 09-10 11-25'), ...days(2026, '01-14 01-30 02-27 03-18 04-14 05-13 06-11 07-15 08-13 09-10 10-15 11-13 12-15'),
        ...days(2027, '01-14 02-12 03-12 04-14 05-13 06-11 07-15 08-10 09-10 10-15 11-12 12-15'),
      ],
      'роздрібні продажі у США': [
        ...days(2025, '05-15 06-17 07-17 08-15 09-16 11-25 12-16'), ...days(2026, '01-14 02-10 03-06 04-01 04-21 05-14 06-17 07-16 08-14 09-16 10-15 11-17 12-15'),
        ...days(2027, '01-15 02-17 03-16 04-16 05-14 06-16 07-16 08-16 09-16 11-16 12-15'), // October was not in the calendar yet
      ],
      'ВВП або доходи й витрати у США': [
        ...days(2025, '05-29 05-30 06-26 06-27 07-30 07-31 08-28 08-29 09-25 09-26 12-23'), ...days(2026, '01-22 02-20 03-13 04-09 04-30 05-28 06-25 07-30 08-26 09-30 10-29 11-25 12-23'),
        ...days(2027, '01-28 02-25 03-31 04-29 05-27 06-25 07-29 08-25 09-30 10-28 11-24 12-22'),
      ],
    },
  },
  canada: {
    zone: 'America/New_York', at: '08:30', sources: ['https://www.statcan.gc.ca/o1/en/the-daily/upcoming-releases'],
    news: {
      'інфляція в Канаді': [
        ...days(2025, '05-20 06-24 08-19 10-21 11-17 12-15'), ...days(2026, '01-19 02-17 03-16 04-20 05-19 12-14'),
        ...days(2027, '01-18 02-16 03-15 04-19 05-17 06-21 07-19 08-16 09-20 10-18 12-20'),
      ],
      'зайнятість у Канаді': [...days(2025, '07-11 08-08 10-10 11-07 12-05'), ...days(2026, '02-06 07-10 10-09'), ...days(2027, '03-12 04-09 07-09 09-10')],
    },
  },
  claims: {
    zone: 'America/New_York', at: '08:30', sources: ['https://oui.doleta.gov/unemploy/archive.asp'],
    news: { 'заявки на допомогу з безробіття у США': claims('2025-05-15', '2027-12-30') },
  },
  adp: {
    zone: 'America/New_York', at: '08:15', sources: ['https://adpemploymentreport.com/'],
    news: {
      'зайнятість у приватному секторі США (ADP)': [
        ...days(2025, '06-04 07-02 07-30 09-04 10-01 11-05 12-03'), ...days(2026, '01-07 02-04 03-04 04-01 05-06 06-03 07-01 08-05 09-02 09-30 11-04 12-02'),
        ...days(2027, '01-06 02-03 03-03 03-31 05-05 06-03 06-30 08-04 09-01 10-06 11-03 12-01'),
      ],
    },
  },
  pmi: {
    zone: 'America/New_York', at: '09:45', sources: ['https://www.pmi.spglobal.com/Public/Release/ReleaseDates'],
    news: {
      'попередній індекс ділової активності США (PMI)': [
        ...days(2025, '05-22 06-23 07-24 08-21 09-23 10-24 11-21 12-16'), ...days(2026, '01-23 02-20 03-24 04-23 05-21 06-23 07-24 08-21 09-23 10-23 11-23 12-16'),
        ...days(2027, '01-22'), // the publisher shows only a few weeks ahead
      ],
    },
  },
  ism: {
    zone: 'America/New_York', at: '10:00', sources: ['https://www.ismworld.org/supply-management-news-and-reports/reports/rob-report-calendar/', BLS],
    news: {
      'активність у промисловості США (ISM)': [
        ...days(2025, '06-02 07-01 08-01 09-02 10-01 11-03 12-01'), ...days(2026, '01-05 02-02 03-02 04-01 05-01 06-01 07-01 08-03 09-01 10-01 11-02 12-01'),
        ...days(2027, '01-05 02-01 03-01 04-01 05-03 06-01 07-01 08-02 09-01 10-01 11-01 12-01'),
      ],
      'активність у сфері послуг США (ISM)': [
        ...days(2025, '06-04 07-03 08-05 09-04 10-03 11-05 12-03'), ...days(2026, '01-07 02-04 03-04 04-06 05-05 06-03 07-06 08-05 09-03 10-05 11-04 12-03'),
        ...days(2027, '01-07 02-03 03-03 04-05 05-05 06-03 07-06 08-04 09-03 10-05 11-03 12-03'),
      ],
      'кількість вакансій у США (JOLTS)': [
        ...days(2025, '06-03 07-01 07-29 09-03 09-30 12-09'), ...days(2026, '01-07 02-05 03-13 03-31 05-05 06-02 06-30 08-04 09-01 09-29 11-03 12-01'),
        ...days(2027, '01-05 02-02 03-09 03-30 05-04 06-02 06-29 08-03 08-31 10-05 11-02 12-01'),
      ],
    },
  },
  confidence: {
    zone: 'America/New_York', at: '10:00', sources: ['https://www.conference-board.org/topics/consumer-confidence/'],
    news: {
      'довіра споживачів США (Conference Board)': [ // the last Tuesday of a month, in December a week earlier
        ...days(2025, '05-27 06-24 07-29 08-26 09-30 10-28 11-25 12-23'), ...days(2026, '01-27 02-24 03-31 04-28 05-26 06-30 07-28 08-25 09-29 10-27 11-24 12-22'),
        ...days(2027, '01-26 02-23 03-30 04-27 05-25 06-29 07-27 08-31 09-28 10-26 11-30 12-21'),
      ],
    },
  },
  sentiment: {
    zone: 'America/New_York', at: '10:00', sources: ['https://data.sca.isr.umich.edu/survey-info.php'],
    news: {
      'настрої споживачів США (Мічиганський університет)': [
        ...days(2025, '05-16 05-30 06-13 06-27 07-18 08-01 08-15 08-29 09-12 09-26 10-10 10-24 11-07 11-21 12-05 12-19'),
        ...days(2026, '01-09 01-23 02-06 02-20 03-13 03-27 04-10 04-24 05-08 05-22 06-12 06-26 07-17 07-31 08-14 08-28 09-11 09-25 10-09 10-23 11-06 11-20 12-04 12-18'),
        ...days(2027, '01-08 01-22 02-12 02-26 03-12 03-25 04-09 04-23 05-07 05-21 06-11 06-25 07-16 07-30 08-13 08-27 09-10 09-24 10-08 10-22 11-05 11-19 12-03 12-17'),
      ],
    },
  },
  fomc: {
    zone: 'America/New_York', at: '14:00', sources: ['https://www.federalreserve.gov/monetarypolicy/fomccalendars.htm'],
    news: {
      'рішення ФРС США про ставку': [
        ...days(2025, '06-18 07-30 09-17 10-29 12-10'), ...days(2026, '01-28 03-18 04-29 06-17 07-29 09-16 10-28 12-09'), ...days(2027, '01-27 03-17 04-28 06-09 07-28 09-15 11-17'),
      ],
    },
  },
  minutes: {
    zone: 'America/New_York', at: '14:00', sources: ['https://www.federalreserve.gov/monetarypolicy/fomccalendars.htm'],
    news: {
      'протокол засідання ФРС США': [ // three weeks after every decision
        ...days(2025, '05-28 07-09 08-20 10-08 11-19 12-30'), ...days(2026, '02-18 04-08 05-20 07-08 08-19 10-07 11-18 12-30'), ...days(2027, '02-17 04-07 05-19 06-30 08-18 10-06 12-08'),
      ],
    },
  },
  boc: {
    zone: 'America/New_York', at: '09:45', sources: ['https://www.bankofcanada.ca/2026/07/bank-canada-publishes-2027-schedule-policy-interest-rate-announcements-other-major-publications/'],
    news: {
      'рішення Банку Канади про ставку': [
        ...days(2025, '06-04 07-30 09-17 10-29 12-10'), ...days(2026, '01-28 03-18 04-29 06-10 07-15 09-02 10-28 12-09'), ...days(2027, '01-27 03-03 04-28 06-02 07-21 09-08 10-27 12-08'),
      ],
    },
  },
  uk: {
    zone: 'Europe/London', at: '07:00', sources: ['https://www.ons.gov.uk/releasecalendar'],
    news: {
      'інфляція у Великій Британії': [
        ...days(2025, '05-21 06-18 07-16 08-20 09-17 10-22 11-19 12-17'), ...days(2026, '01-21 02-18 03-25 04-22 05-20 06-17 08-19 09-16 10-21 11-18 12-16'),
        ...days(2027, '01-20 02-17 03-24 04-21 05-19 06-16 07-21 08-18 09-15 10-20 11-17'),
      ],
      'зайнятість у Великій Британії': [
        ...days(2025, '06-10 07-17 08-12 09-16 10-14 11-11 12-16'), ...days(2026, '01-20 02-17 05-19 09-15 12-15'), ...days(2027, '01-19 02-16 03-16 04-20 05-18 06-15 07-20 11-16 12-14'),
      ],
      'ВВП Великої Британії': [...days(2025, '06-12 07-11 08-14 09-12 10-16 11-13 12-12'), ...days(2026, '01-15 02-12 03-13 04-16 05-14 06-12'), ...days(2027, '01-15 03-11')],
    },
  },
  boe: {
    zone: 'Europe/London', at: '12:00', sources: ['https://www.bankofengland.co.uk/monetary-policy/upcoming-mpc-dates'],
    news: {
      'рішення Банку Англії про ставку': [
        ...days(2025, '06-19 08-07 09-18 11-06 12-18'), ...days(2026, '02-05 03-19 04-30 06-18 07-30 09-17 11-05 12-17'), ...days(2027, '02-04 03-18 04-29 06-17 07-29 09-16 11-04 12-16'),
      ],
    },
  },
  ecb: {
    zone: 'Europe/Berlin', at: '14:15', sources: ['https://www.ecb.europa.eu/press/calendars/mgcgc/html/index.en.html'],
    news: {
      'рішення Європейського центробанку про ставку': [
        ...days(2025, '06-05 07-24 09-11 10-30 12-18'), ...days(2026, '02-05 03-19 04-30 06-11 07-23 09-10 10-29 12-17'), ...days(2027, '02-04 03-18 04-29 06-10 07-22 09-09 10-28 12-16'),
      ],
    },
  },
  rba: {
    zone: 'Australia/Sydney', at: '14:30', sources: ['https://www.rba.gov.au/schedules-events/board-meeting-schedules.html'],
    news: {
      'рішення Резервного банку Австралії про ставку': [
        ...days(2025, '05-20 07-08 08-12 09-30 11-04 12-09'), ...days(2026, '02-03 03-17 05-05 06-16 08-11 09-29 11-03 12-08'), ...days(2027, '02-09 03-23 05-04 06-22 08-10 09-28 11-02 12-14'),
      ],
    },
  },
};
