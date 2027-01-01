# AI Trading Signal Bot

Telegram-бот, який 24/7 тримає свічки по парах, швидко фільтрує ринок кодом, підтягує фрагменти з локальної бази знань і формує один сигнал: пара, час входу, експірація, напрямок, поточна ціна, впевненість, коротке обґрунтування.

Це інструмент аналізу, а не гарантія прибутку. Ринок недетермінований.

## Що вже працює

1. Telegram: кнопка «Отримати сигнал», текст `сигнал`, `/signal`, історія, статистика, статус.
2. Live-котирування:
   - основне джерело: напряму Pocket Option, з виплатами; OTC-пари в пріоритеті;
   - якщо немає `POCKET_OPTION_SSID`, бот бере гостьові demo-котирування Pocket Option;
   - TradingView і Yahoo лишаються лише якщо явно змінити `QUOTE_SOURCE`;
   - синтетичний fallback лише для аварійних тестів, бойовий сигнал на ньому не видається.
3. Кодова фільтрація всіх пар: тренд 15m → 5m → 1m, RSI, MACD, ATR, рівні, свічкові патерни.
4. Гібридна RAG-база: понад 200 оригінальних нотаток, BM25 + локальні вектори.
5. Щоденне оновлення з `knowledge/inbox/` і `knowledge/sources.json` (RSS, YouTube id, публічні сторінки).
6. Gemini Flash-Lite для фінального вибору. Якщо ключа немає або ліміт вичерпано, працює кодовий відбір.
7. Журнал SQLite: після експірації фіксується win/loss, оновлюються ваги патернів, пишуться уроки.
8. Бектест на історії свічок без підглядання в майбутнє.
9. Бот **не відкриває угоди** і не надсилає ордери на біржу/брокера.

## Швидкий старт

```bash
cd trading-signal-bot
python3 -m venv .venv
source .venv/bin/activate
pip install -r requirements.txt
cp .env.example .env
```

Заповніть у `.env`:

- `TELEGRAM_BOT_TOKEN` — токен від [@BotFather](https://t.me/BotFather)
- `GEMINI_API_KEY` — ключ з [Google AI Studio](https://aistudio.google.com/apikey)
- за бажанням `POCKET_OPTION_SSID` — auth-кадр **вашої** сесії Pocket Option

Перевірка без Telegram:

```bash
python -m trading_bot signal
```

Запуск бота:

```bash
python -m trading_bot bot
# або з автоперезапуском, якщо процес завис після паузи середовища
bash scripts/run_bot.sh
```

Постійний безкоштовний запуск: сервер Oracle Always Free. Після створення Ubuntu-сервера і додавання SSH-ключа:

```bash
bash deploy/push-to-oracle.sh <server-ip>
```


Інші команди:

```bash
python -m trading_bot ingest
python -m trading_bot settle
python -m trading_bot backtest
python -m trading_bot review
pytest
```

## Команди Telegram

| Команда | Дія |
|---|---|
| `/start` | клавіатура |
| `/signal` або `сигнал` | новий сигнал |
| `/history` | останні сигнали |
| `/stats` | win/loss журналу |
| `/status` | джерело котирувань і RAG |
| `/ingest` | оновити базу знань (адмін) |
| `/learn текст` | додати нотатку в базу (адмін) |
| `/backtest` | прогнати фільтр по історії (адмін) |
| `/review` | тижневий огляд журналу (адмін) |
| `/knowledge` | скільки фрагментів у базі |

Якщо `ADMIN_IDS` порожній, адмін-команди доступні всім. Для продакшену вкажіть свій Telegram user id.

## Джерела котирувань

`QUOTE_SOURCE=pocket` (типово):

1. Напряму Pocket Option по звичайних парах, без OTC
2. Без `POCKET_OPTION_SSID` бот бере гостьове demo Pocket Option, а не TradingView
3. TradingView можна увімкнути окремо через `QUOTE_SOURCE=tradingview`

Офіційного публічного API в Pocket Option немає. Неофіційний WebSocket може зламатися після змін на стороні брокера. Використовуйте лише сесію власного акаунта. Модуль котирувань лише читає свічки.

## База знань

Стартовий набір — короткі робочі нотатки в `knowledge/`. Щоб додати матеріал:

1. Покладіть `.md` або `.txt` у `knowledge/inbox/`
2. Виконайте `python -m trading_bot ingest` або `/ingest`

Не заливайте все підряд. Спочатку якісні тексти, потім поступове поповнення.

## Обмеження

- Безкоштовний Gemini має денний ліміт запитів.
- Yahoo 1m для частини інструментів залежить від торгових годин.
- Короткі бінарні експірації особливо шумні; спочатку перевіряйте журнал на демо.
- Скрейпінг/неофіційний сокет брокера потребує моніторингу `/status`.

## Структура

```
trading-signal-bot/
  trading_bot/     код бота, фільтрів, RAG, Gemini, журналу
  knowledge/       база знань
  tests/           автотести
  data/            SQLite (створюється під час роботи)
```
