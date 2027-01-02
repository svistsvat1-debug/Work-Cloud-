// Minutes of the day at which real pairs keep going the same way, see src/analysis/clock.js. Made by cli/study.js; the notes are written by hand.
// pairs: symbol -> [side, wins, losses on all days since May 2025, wins, losses on the last 60 of them], for an option opened five seconds late.
export const CLOCK = {
  until: 1798837200000,
  events: [
    {"zone":"America/New_York","at":"08:29","minutes":1,"note":"Рух стається в останні секунди перед новинами США о 8:30 за Нью-Йорком, тому входь рівно вчасно.","pairs":{"CADJPY":[-1,266,144,43,17],"EURJPY":[-1,255,152,43,17],"CHFJPY":[-1,270,146,40,20],"GBPJPY":[-1,258,155,43,17],"GBPAUD":[-1,271,142,37,23],"EURCHF":[-1,254,147,37,23],"CADCHF":[-1,254,153,37,23],"GBPCHF":[-1,259,151,36,24],"AUDJPY":[-1,251,160,37,23],"EURGBP":[-1,252,149,33,27],"AUDCHF":[-1,245,159,35,25],"GBPCAD":[-1,236,177,35,25],"AUDCAD":[-1,231,178,33,27]}},
    {"zone":"Europe/Berlin","at":"14:09","minutes":1,"note":"О 14:10 за Франкфуртом центральні банки Європи узгоджують курси, і перед цим долар дорожчає.","pairs":{"CADCHF":[1,326,78,45,15],"USDCHF":[1,327,80,44,16],"CHFJPY":[-1,320,93,46,14],"AUDCHF":[1,309,99,42,18],"EURCHF":[1,296,103,41,19],"GBPCHF":[1,303,104,37,23],"EURUSD":[-1,287,122,42,18],"GBPUSD":[-1,258,153,40,20],"EURJPY":[-1,258,153,38,22],"EURGBP":[-1,244,147,34,26],"USDJPY":[1,241,166,33,27]}},
    {"zone":"Europe/Berlin","at":"17:57","minutes":1,"pairs":{"CADJPY":[1,292,112,45,15],"USDCAD":[-1,289,119,40,20],"AUDCAD":[-1,266,128,40,20],"CADCHF":[1,258,134,35,25],"GBPCAD":[-1,263,146,33,27]}},
    {"zone":"America/New_York","at":"20:31","minutes":1,"pairs":{"EURGBP":[-1,280,95,42,18],"GBPCAD":[1,277,124,43,17],"GBPCHF":[1,271,123,43,17],"GBPJPY":[1,270,138,45,15],"GBPUSD":[1,267,136,44,16]}},
  ],
};
