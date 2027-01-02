// Minutes at which real pairs keep going the same way, see src/analysis/clock.js. Made by cli/study.js; the notes are written by hand.
// on: a weekday, 1 is Monday, or the 'paydays' of Japan, see calendar.js; without it the event comes on every trading day.
// pairs: symbol -> [side, wins, losses on all such days since May 2025, wins, losses on the last 60 of them], for an option
// opened five seconds late. The weaker events, see KNOWN in cli/clocks.js, count all days since 2021.
export const CLOCK = {
  until: 1798837200000,
  events: [
    {"zone":"America/New_York","at":"07:35","minutes":1,"note":"Так із 2021 року, причина невідома.","pairs":{"EURJPY":[1,868,653,39,21],"EURUSD":[1,871,626,33,27],"GBPCAD":[1,880,637,29,31],"GBPJPY":[1,865,668,32,28],"USDCHF":[-1,834,649,30,30]}},
    {"zone":"Europe/Berlin","on":2,"at":"07:44","minutes":2,"note":"Фунт у цей час падає щонайменше з 2022 року, причина невідома.","pairs":{"GBPCAD":[-1,73,10,53,7],"GBPUSD":[-1,73,10,50,10],"EURGBP":[1,67,11,50,10],"GBPJPY":[-1,65,19,47,13],"GBPCHF":[-1,63,19,44,16],"GBPAUD":[-1,55,29,40,20]}},
    {"zone":"America/New_York","at":"07:59","minutes":5,"note":"Так із 2021 року, причина невідома.","pairs":{"EURUSD":[1,879,586,33,27],"EURGBP":[1,803,640,38,22],"EURJPY":[1,828,647,33,27]}},
    {"zone":"Asia/Tokyo","on":"paydays","at":"09:54","minutes":1,"note":"О 9:55 за Токіо банки Японії встановлюють курс, за яким фірми платять за рахунками.","pairs":{"EURCHF":[-1,73,35,41,19],"CADCHF":[-1,67,34,41,19],"AUDCHF":[-1,72,38,40,20],"GBPCHF":[-1,67,37,37,23],"USDCHF":[-1,65,48,34,26],"GBPCAD":[1,63,48,34,26]}},
    {"zone":"Asia/Tokyo","on":"paydays","at":"09:55","minutes":1,"note":"О 9:55 за Токіо банки Японії встановлюють курс, за яким фірми платять за рахунками, і єна одразу дорожчає.","pairs":{"EURJPY":[-1,75,39,40,20],"AUDJPY":[-1,74,39,40,20],"USDJPY":[-1,73,41,38,22],"CHFJPY":[-1,74,40,35,25],"CADJPY":[-1,71,44,39,21],"GBPJPY":[-1,65,49,34,26]}},
    {"zone":"Europe/Berlin","at":"14:09","minutes":1,"note":"О 14:10 за Франкфуртом центральні банки Європи узгоджують курси, і перед цим долар дорожчає.","pairs":{"CADCHF":[1,327,77,45,15],"USDCHF":[1,329,79,43,17],"CHFJPY":[-1,323,95,45,15],"AUDCHF":[1,308,99,42,18],"EURCHF":[1,294,101,41,19],"GBPCHF":[1,307,102,38,22],"EURUSD":[-1,285,124,42,18],"GBPUSD":[-1,261,150,39,21],"EURJPY":[-1,262,153,38,22],"EURGBP":[-1,240,146,34,26],"USDJPY":[1,250,158,33,27]}},
    {"zone":"America/New_York","at":"15:57","minutes":3,"note":"О 16:00 закривається біржа в Нью-Йорку, і перед цим єна трохи дешевшає.","pairs":{"EURJPY":[1,670,455,35,25],"AUDJPY":[1,691,440,31,29],"USDJPY":[1,647,470,35,25],"GBPJPY":[1,663,470,31,29]}},
    {"zone":"Europe/Berlin","at":"16:55","minutes":5,"note":"О 17:00 за Франкфуртом рахують головний довідковий курс дня, і перед ним єна й долар трохи дешевшають.","pairs":{"AUDJPY":[1,910,633,35,25],"GBPJPY":[1,898,638,34,26],"EURJPY":[1,891,646,29,31],"AUDUSD":[1,872,661,27,33],"EURUSD":[1,853,683,27,33]}},
    {"zone":"Europe/Berlin","at":"17:57","minutes":1,"note":"Опівдні за Торонто рахують довідковий курс канадського долара, і за кілька хвилин до того його купують.","pairs":{"CADJPY":[1,294,110,45,15],"USDCAD":[-1,293,115,41,19],"AUDCAD":[-1,269,126,40,20],"CADCHF":[1,264,137,36,24],"GBPCAD":[-1,261,148,33,27]}},
    {"zone":"America/New_York","at":"20:31","minutes":1,"pairs":{"EURGBP":[-1,280,96,42,18],"GBPJPY":[1,270,136,46,14],"GBPUSD":[1,269,132,44,16]}},
  ],
};
