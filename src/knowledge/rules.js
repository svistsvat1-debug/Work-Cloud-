// What the bot knows, in words: the setups it recognises and the principles it follows.
// The exact definition of every setup is its code in src/analysis/setups.js, under the same id.
// How often each of them really won on the quotes of Pocket Option is in measured.js.

export const FAMILIES = {
  smc: '🏦 Smart Money',
  levels: '🧱 Рівні',
  fibonacci: '🌀 Фібоначчі',
  trend: '📈 Тренд',
  oscillators: '🌊 Індикатори',
  candles: '🕯 Свічки',
  figures: '📐 Фігури',
  youtube: '▶️ Стратегії з YouTube',
};

export const SOURCES = {
  luxSmc: ['LuxAlgo: Smart Money Concepts', 'https://www.luxalgo.com/library/indicator/SRsr9SLs-smart-money-concepts'],
  luxFvg: ['LuxAlgo: Fair Value Gap', 'https://www.luxalgo.com/library/concept/fair-value-gap/'],
  luxBlock: ['LuxAlgo: Order Block', 'https://www.luxalgo.com/library/concept/bullish-bearish-order-block/'],
  luxOte: ['LuxAlgo: Optimal Trade Entry', 'https://www.luxalgo.com/library/concept/optimal-trade-entry/'],
  luxSilver: ['LuxAlgo: ICT Silver Bullet', 'https://www.luxalgo.com/blog/ict-silver-bullet-setup-trading-methods/'],
  smcCode: ['GitHub: smart-money-concepts', 'https://github.com/joshyattridge/smart-money-concepts'],
  ictFib: ['Inner Circle Trader: рівні Фібоначчі', 'https://innercircletrader.net/tutorials/ict-fibonacci-levels/'],
  mqlSmc: ['MQL5: The Complete Smart Money Concepts Guide', 'https://www.mql5.com/en/blogs/post/772364'],
  osler: ['К. Ослер, ФРБ Нью-Йорка: рівні підтримки й опору', 'https://www.newyorkfed.org/research/epr/00v06n2/0007osle.html'],
  oslerOrders: ['К. Ослер, ФРБ Нью-Йорка: де стоять стопи й тейк-профіти', 'https://www.newyorkfed.org/medialibrary/media/research/staff_reports/sr125.pdf'],
  neely: ['Нілі й Веллер, ФРБ Сент-Луїса: правила всередині дня', 'https://fraser.stlouisfed.org/files/docs/publications/frbsl_wp/1999-016.pdf'],
  minuteReversion: ['Повернення EUR/USD до середнього на хвилинах', 'https://doaj.org/article/2ede5372457f45d2bb37ea569a88fa7f'],
  elder: ['А. Елдер: три екрани', 'https://tradingstrategyguides.com/alexander-elder-trading-strategy-the-triple-screen/'],
  bulkowski: ['Т. Булковскі: свічкові моделі (Fidelity)', 'https://www.fidelity.com/bin-public/060_www_fidelity_com/documents/InvestmentCandles2.pdf'],
  expiries: ['DayTrading.com: строки бінарних опціонів', 'https://www.daytrading.com/binary-options-contract-lengths'],
  fixings: ['Крон, Мюллер, Велан (Journal of Finance, 2024): долар і щоденні фіксинги', 'https://www.bankofcanada.ca/2021/10/staff-working-paper-2021-48/'],
  fca: ['FCA, нагляд Великої Британії (2023): як банки розсувають ціни перед новинами', 'https://www.fca.org.uk/publications/occasional-papers/op-63-hfts-dealer-banks-liquidity-fx-trading'],
  ecb: ['ЄЦБ: довідкові курси', 'https://www.ecb.europa.eu/stats/policy_and_exchange_rates/euro_reference_exchange_rates/html/index.en.html'],
  noon: ['LSEG: довідковий курс канадського долара опівдні', 'https://www.lseg.com/content/dam/ftse-russell/en_us/documents/policy-documents/12pm-est-fix-configuration.pdf'],
  gotobi: ['Бессьо, Сугімото, Судзукі: долар і єна в дні розрахунків у Японії', 'https://arxiv.org/abs/2301.13204'],
  cftc: ['CFTC: попередження про бінарні опціони', 'https://www.cftc.gov/LearnAndProtect/AdvisoriesAndArticles/CFTCFraudAdvisories/fraudadv_binaryoptions.html'],
  own: ['Власна перевірка на котировках Pocket Option', null],
  classic: ['Класичний технічний аналіз', null],
  yt: id => ['YouTube', `https://youtu.be/${id}`],
};

const rule = (name, text, ...sources) => ({ name, text, sources });

/** id of a setup -> how traders explain it. «Угору» everywhere, for a fall it is the mirror image. */
export const SETUP_RULES = {
  bos: rule('Пробій структури (BOS)', 'Тренд угору, і свічка закрилась вище останнього свінг-максимуму. Тренд має продовжитись.', SOURCES.luxSmc, SOURCES.smcCode),
  choch: rule('Зміна характеру (CHoCH)', 'Перше закриття за останнім свінгом проти тренду. Тренд, можливо, розвертається; без зняття ліквідності перед цим сигнал слабкий.', SOURCES.luxSmc, SOURCES.smcCode),
  sweep: rule('Зняття ліквідності', 'Свічка проколола останній свінг-мінімум хвостом, зібрала стопи й закрилась вище нього. Чекаємо руху вгору. Якщо ж закрилась за рівнем – це вже пробій.', SOURCES.luxSmc, SOURCES.luxSilver),
  equalSweep: rule('Зняття рівних мінімумів', 'Два свінги на одному рівні (різниця до 15% ATR) – там найбільше стопів. Їх прокололи хвостом і повернулись.', SOURCES.luxSmc, SOURCES.smcCode),
  orderBlock: rule('Ордер-блок', 'Остання червона свічка перед імпульсом від 2 ATR, який зламав структуру. Угода – коли ціна вперше повертається в цю зону й закривається в бік імпульсу.', SOURCES.luxBlock, SOURCES.smcCode),
  breaker: rule('Брейкер-блок', 'Ордер-блок не втримав ціну: свічка закрилась за ним. Зона змінила роль, угода в бік пробою.', SOURCES.luxBlock),
  fvg: rule('Імбаланс (FVG)', 'Три свічки, у яких перша й третя не торкаються, проміжок від 25% ATR. Угода – на першому поверненні в проміжок, якщо він утримав ціну.', SOURCES.luxFvg, SOURCES.smcCode),
  inverseFvg: rule('Зворотний імбаланс', 'Ціна закрилась за імбалансом наскрізь: підтримка стала опором. Угода в бік закриття.', SOURCES.luxFvg),
  sweepChoch: rule('Зняття ліквідності + CHoCH', 'Повний вхід Smart Money: спершу зняли стопи під мінімумом, а не пізніше ніж за 15 свічок структура зламалась угору.', SOURCES.luxSilver, SOURCES.mqlSmc),
  discount: rule('Дисконт і преміум', 'У тренді вгору купуємо дешево: ціна в нижній третині останнього діапазону, і свічка вже повернула вгору.', SOURCES.luxOte, SOURCES.mqlSmc),

  levelBounce: rule('Відбій від рівня', 'Рівень, де за 300 свічок ціна розверталась щонайменше тричі. Свічка торкнулась його й закрилась назад.', SOURCES.osler),
  levelBreak: rule('Пробій рівня', 'Сильна свічка (рух понад 1 ATR) пройшла такий рівень і закрилась за ним.', SOURCES.osler, SOURCES.oslerOrders),
  levelRetest: rule('Ретест рівня', 'Після пробою ціна за 3–30 свічок повернулась до рівня, і він утримав її вже з іншого боку.', SOURCES.osler),
  roundNumber: rule('Кругле число', 'Відбій від круглої ціни. Дослідження ФРБ: тейк-профіти стоять на самих круглих числах, а стопи – одразу за ними.', SOURCES.oslerOrders),
  yesterday: rule('Вчорашній максимум і мінімум', 'Ціна торкнулась межі вчорашнього дня й закрилась назад.', SOURCES.luxSmc),
  pivotPoint: rule('Півот-рівні', 'Відбій від середнього (H+L+C)/3 вчорашнього дня або від рівнів R1 і S1.', SOURCES.classic),

  fib38: rule('Фібоначчі 38,2%', 'Після імпульсу від 2 ATR, який зламав структуру, ціна відкотилась на 38,2% і закрилась у бік імпульсу.', SOURCES.ictFib),
  fib50: rule('Фібоначчі 50%', 'Те саме на половині імпульсу – межі між преміумом і дисконтом.', SOURCES.luxOte, SOURCES.ictFib),
  fib62: rule('Фібоначчі 61,8%', 'Те саме на «золотому» рівні, початку зони оптимального входу (62–79%).', SOURCES.luxOte, SOURCES.ictFib),
  fib79: rule('Фібоначчі 78,6%', 'Те саме в кінці зони оптимального входу. Глибше – імпульс уже зламано.', SOURCES.luxOte, SOURCES.ictFib),
  fibTarget: rule('Ціль Фібоначчі 161,8%', 'Третя хвиля дійшла до 161,8% першої: рух вважають завершеним, чекаємо відкоту.', SOURCES.ictFib),

  emaPullback: rule('Відкат до EMA 20', 'EMA 20 вище EMA 50, а та – вище EMA 200. Ціна опустилась до EMA 20 і закрилась над нею зеленою свічкою.', SOURCES.elder),
  emaCross: rule('Перетин EMA 9 і 21', 'Швидка середня перетнула повільну знизу вгору.', SOURCES.neely),
  adxTrend: rule('Початок тренду за ADX', 'ADX піднявся вище 25, а +DI більша за −DI: тренд набрав сили.', SOURCES.classic),
  donchian: rule('Пробій 20 свічок', 'Закриття вище максимуму останніх 20 свічок (канал Дончіана).', SOURCES.neely),
  supertrend: rule('Supertrend', 'Лінія Supertrend (10, 3) перейшла під ціну.', SOURCES.classic),
  parabolic: rule('Parabolic SAR', 'Точки SAR (0,02; 0,2) перейшли під ціну.', SOURCES.classic),
  macdCross: rule('MACD', 'Лінія MACD (12, 26, 9) перетнула сигнальну вгору нижче нуля.', SOURCES.classic),
  ichimoku: rule('Ішимоку', 'Тенкан перетнула Кіджун угору, а ціна вища за хмару.', SOURCES.classic),

  rsiReturn: rule('Вихід RSI із зони', 'RSI 14 повернувся вище 30 після перепроданості.', SOURCES.classic),
  rsi2: rule('RSI 2', 'Дуже швидкий RSI 2 упав нижче 5: ціна надто різко впала, чекаємо відскоку.', SOURCES.minuteReversion),
  stochastic: rule('Стохастик', '%K перетнула %D угору нижче 20 (14, 3, 3).', SOURCES.classic),
  cci: rule('CCI', 'CCI 20 повернувся вище −100.', SOURCES.classic),
  bandReturn: rule('Повернення в смуги Боллінджера', 'Попередня свічка закрилась за нижньою смугою (20, 2), ця – знову всередині.', SOURCES.minuteReversion),
  bandBreak: rule('Вибух після стиснення', 'Смуги Боллінджера були найвужчими за 100 свічок, і ціна закрилась за верхньою.', SOURCES.classic),
  divergence: rule('Дивергенція RSI', 'Ціна зробила нижчий мінімум, а RSI – вищий: падіння слабшає.', SOURCES.classic),

  pinBar: rule('Пін-бар', 'Після падіння – свічка з нижнім хвостом понад 60% її розміру: продавців зупинили.', SOURCES.bulkowski),
  engulfing: rule('Поглинання', 'Після падіння зелена свічка повністю закрила тіло попередньої червоної.', SOURCES.bulkowski),
  star: rule('Ранкова зірка', 'Велика червона свічка, маленька, велика зелена із закриттям вище середини першої.', SOURCES.bulkowski),
  soldiers: rule('Три солдати', 'Три великі зелені свічки поспіль: рух має продовжитись.', SOURCES.bulkowski),
  insideBar: rule('Внутрішня свічка', 'Свічка всередині великої попередньої, а наступна закрилась вище їх обох.', SOURCES.classic),
  doji: rule('Доджі після руху', 'Три червоні свічки й доджі (тіло до 10% розміру): продавці втомились.', SOURCES.bulkowski),
  tweezer: rule('Пінцет', 'Дві свічки різного кольору з однаковим мінімумом після падіння.', SOURCES.bulkowski),
  impulse: rule('Імпульсна свічка', 'Тіло більше за 2 ATR: рух має продовжитись за інерцією.', SOURCES.neely),
  streak: rule('П’ять свічок поспіль', 'П’ять свічок одного кольору: чекаємо свічки у зворотний бік.', SOURCES.minuteReversion),

  doubleTop: rule('Подвійне дно', 'Два мінімуми на одному рівні й закриття вище максимуму між ними.', SOURCES.classic),
  headShoulders: rule('Перевернута голова й плечі', 'Три мінімуми, середній найнижчий, і закриття вище лінії шиї.', SOURCES.osler),
  triangle: rule('Трикутник', 'Максимуми знижуються, мінімуми підвищуються, ціна закрилась вище останнього максимуму.', SOURCES.classic),
  flag: rule('Прапор', 'Різкий рух від 3,5 ATR, пауза від 3 до 15 свічок і новий максимум.', SOURCES.classic),

  ytTwoCandles: rule('Пастка двох свічок', 'Хвилинки: найбільша за 5 свічок, потім свічка іншого кольору – вхід у її бік на 1 хвилину.', SOURCES.yt('m42DeNmBEHs')),
  ytEnvelopes: rule('Конверти + стохастик', 'Ціна вийшла за конверт (10; 0,05%), а стохастик (5, 3, 3) повертає із зони 20/80.', SOURCES.yt('zNazV4945Hk')),
  ytBandsRsi: rule('Боллінджер + RSI навпаки', 'Ціна за смугою (14, 2), а RSI 7 на краю: автор входить за рухом, а не проти нього.', SOURCES.yt('xDTelu9K2Mg')),
  ytCrossFractal: rule('Дві середні + фрактал + RSI 20', 'Перетин середніх, свіжий фрактал під ціною і RSI 20 вище 50. В описі відео – «6 із 6».', SOURCES.yt('LmWwQvBQMeU')),
  ytThreeAverages: rule('Три середні 7/9/14', 'Середні стали віялом у бік руху.', SOURCES.yt('UlHdxKaRdAE')),
  ytAlligator: rule('Алігатор + Momentum + DeMarker', 'Лінії Алігатора (15, 10, 5) розкрились, Momentum 12 і DeMarker 10 підтверджують.', SOURCES.yt('BvwItBnPr4A')),
  ytDirections: rule('Перетин ліній DI', '+DI перетнула −DI вгору (ADX 14), угода на 1 хвилину.', SOURCES.yt('HCUXpq-vW10')),
  ytMacdRsi: rule('MACD + RSI', 'MACD перетнув сигнальну, RSI по той самий бік від 50. У назві відео – «100% перемог».', SOURCES.yt('UnSWjCBcvq0')),
  ytBandsCci: rule('Хейкен Аші + Боллінджер 13/3 + CCI 23', 'Ціна торкнулась крайньої смуги, CCI за межею 100. Сам автор отримав 46% на 39 угодах.', SOURCES.yt('chG8fuXXav8')),
  ytVortex: rule('EMA 20 + Vortex', 'Лінії Vortex перетнулись, ціна по той самий бік від EMA 20.', SOURCES.yt('BSHnJokYI8o')),
  ytKeltner: rule('Канал Кельтнера', 'Ціна повернулась у канал (EMA 30, ATR 15 × 2) – угода на відкат.', SOURCES.yt('pkoGbcklwSk')),
};
