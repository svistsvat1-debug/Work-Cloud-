# Запуск на Cloudflare

Бот складається з однієї програми (Worker) з пам'яттю (Durable Object). Щохвилини вона прокидається, забирає свіжі котировки й записує їх. Сторінка з цінами відкривається за адресою бота.

**Ще не запускали.** Бота перевірено в тому самому середовищі, що й на серверах Cloudflare (`workerd`), але на комп'ютері. Чи приймає Pocket Option з'єднання із серверів Cloudflare, покаже перший запуск. З інших дата-центрів приймає.

## 1. Два ключі

Ключі не пиши ні в чат, ні в репозиторій: він публічний. Їхнє місце – секрети Cloudflare, крок 3.

- **Telegram.** Відкрий [@BotFather](https://t.me/BotFather) → `/newbot` → ім'я «Торговий бот-сигнальщик» → адреса латиницею, що закінчується на `bot`. Він відповість довгим токеном.
- **Gemini.** Відкрий [Google AI Studio](https://aistudio.google.com/apikey) → **Create API key**. Безплатного ключа вистачає.

## 2. Підключити гілку, один раз

Назви кнопок Cloudflare часом змінює, тому орієнтуйся на зміст.

1. Відкрий [Workers & Pages](https://dash.cloudflare.com/?to=/:account/workers-and-pages) → **Create application**. Створи порожній Worker із шаблону Hello World з назвою точно `trading-signal-bot`.
2. Відкрий його → **Settings** → **Builds** → **Connect** → GitHub → репозиторій `Work-Cloud-`.
3. У налаштуваннях збірки:
   - гілка (production branch): `trading-signal-bot`;
   - Build command: порожньо;
   - Deploy command: `npx wrangler deploy`;
   - **Enable Preview Builds**: вимкнути.
4. Збережи будь-яку зміну в гілку `trading-signal-bot` (або попроси про це ШІ). Cloudflare збере й запустить бота.
5. Відкрий `https://trading-signal-bot.<твоя-назва>.workers.dev`. За кілька секунд має з'явитися жива ціна.

Не створюй застосунок одразу з репозиторію кнопкою імпорту: Cloudflare спершу візьме гілку `main`, де інші проєкти.

Далі кожне збереження в гілку `trading-signal-bot` саме оновлює бота. Архів і пам'ять при цьому не губляться.

З комп'ютера можна й без GitHub: `npm install`, `npx wrangler login`, `npm run deploy`.

### Те саме може зробити ШІ

Якщо в Claude під'єднати конектор **Cloudflare** (або дати іншій ШІ токен із правом Workers), крок 2 вона виконає сама. Їй потрібні такі запити до API Cloudflare, `{id}` – номер акаунта:

1. `PUT /accounts/{id}/workers/scripts/trading-signal-bot` – порожній Worker; його `tag` дає `GET /accounts/{id}/workers/scripts`.
2. `PUT /accounts/{id}/builds/repos/connections` – репозиторій на GitHub: власник `svistsvat1-debug` (289375547), репозиторій `Work-Cloud-` (1390885382).
3. `GET /accounts/{id}/builds/tokens` – токен збірки.
4. `POST /accounts/{id}/builds/triggers` – `external_script_id` це `tag` з першого кроку, `branch_includes: ["trading-signal-bot"]`, `deploy_command: "npx wrangler deploy"`, `build_command` порожня.
5. `POST /accounts/{id}/builds/triggers/{trigger}/builds` з `branch: "trading-signal-bot"` – перша збірка.

Точні поля – в [описі API](https://developers.cloudflare.com/api/resources/workers_builds/). Старі проєкти `edge-journal` і `work-cloud` не чіпати. Ключі власник вставляє сам, крок 3.

## 3. Вставити ключі

Worker → **Settings** → **Variables and Secrets** → **Add**, тип **Secret**:

| Назва | Що вставити |
|---|---|
| `TELEGRAM_BOT_TOKEN` | токен від @BotFather |
| `GEMINI_API_KEY` | ключ Gemini |
| `TELEGRAM_OWNER_ID` | необов'язково: твій числовий id у Telegram |

Натисни **Deploy**, відкрий свого бота в Telegram і **одразу натисни Start**: без `TELEGRAM_OWNER_ID` власником стає той, хто натиснув перший. Чого бракує, видно вгорі сторінки бота.

## Закрити сторінку від чужих

Адреса відкрита для всіх, хто її знає. Щоб пускала тільки тебе: Worker → **Settings** → **Domains & Routes** → біля `workers.dev` натисни **Enable Cloudflare Access**, потім у **Manage Cloudflare Access** залиш лише свою пошту.

## Чи вистачить безплатного плану

| Ліміт на добу | Скільки дозволено | Скільки бере бот |
|---|---|---|
| Запити Durable Object (20 вхідних повідомлень = 1 запит) | 100 000 | 10 000 – 15 000 |
| Час роботи | 13 000 ГБ·с | 11 059 – один об'єкт цілодобово |
| Записані рядки | 100 000 | до 25 000 |
| Прочитані рядки | 5 000 000 | близько 1 500 000 |
| Сховище, усього | 5 ГБ | 2–3 ГБ через місяць, далі майже не росте |
| Пам'ять | 128 МБ | близько 5 МБ постійно, до 50 МБ у піку |

- Кожна пара, відкрита на сторінці, додає близько 17% денного ліміту запитів, якщо тримати її цілодобово. Тому наживо йдуть щонайбільше 4 пари.
- Часу роботи вистачає рівно на один такий об'єкт. Другого, що живе цілодобово, безплатний план не витримає.
- Ліміти спільні для всіх програм акаунта й оновлюються о 00:00 UTC.

Джерела: [ціни Durable Objects](https://developers.cloudflare.com/durable-objects/platform/pricing/), [ліміти](https://developers.cloudflare.com/durable-objects/platform/limits/), [збірка з GitHub](https://developers.cloudflare.com/workers/ci-cd/builds/).

## Червоні хрестики біля комітів

Репозиторій уже під'єднано до двох старих проєктів Cloudflare: `edge-journal` і `work-cloud`. Вони намагаються збирати кожну гілку й падають, на гілці `workproces` так само. Нашого бота це не стосується. Щоб прибрати хрестики, у налаштуваннях цих проєктів вимкни збірку всіх гілок, крім основної.

## Якщо щось не так

- Рядок стану на сторінці показує причину, подробиці – у Worker → **Logs**.
- У Telegram тиша: поглянь угору сторінки. «немає секрету» – ключ не збережено, «Unauthorized» – токен скопійовано не повністю.
- «Сервер котировок не відкрив з'єднання, код …» означає, що брокер не пускає мережу Cloudflare. Тоді бота треба запускати в іншому місці: рушій котировок працює і в звичайному Node.js.
