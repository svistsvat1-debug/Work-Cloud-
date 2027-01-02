// How real pairs went right before and right after the news of calendar.js, see src/analysis/clock.js. Made by cli/study.js.
// usual: share of wins of all pairs together; pairs: symbol -> wins and losses of an option for a minute that was opened five seconds early, in time, five seconds late.
export const NEWS = {
  until: 1798848000000,
  groups: {
    usa: {
      before: {"usual":0.788,"pairs":{"EURCHF":[75,13,89,1,76,15],"AUDCHF":[82,6,87,2,68,21],"CADCHF":[75,11,88,2,70,20],"EURGBP":[73,14,85,6,78,13],"EURJPY":[75,16,87,4,73,18],"CHFJPY":[72,19,85,6,77,14],"GBPAUD":[75,16,80,10,75,15],"GBPJPY":[67,24,85,5,70,21],"GBPCHF":[76,15,79,11,72,18],"CADJPY":[69,22,81,10,69,22]}},
      after: {"usual":0.623,"pairs":{"AUDCHF":[70,20,76,14,70,21],"EURGBP":[62,26,71,18,70,18],"EURCHF":[61,29,68,21,70,21],"CHFJPY":[54,37,68,21,70,21],"GBPCAD":[59,32,68,22,60,31],"AUDCAD":[56,34,66,25,61,29],"EURJPY":[49,42,65,26,67,23]}},
    },
    canada: {
      before: {"usual":0.617,"pairs":{"CADJPY":[16,3,17,2,11,9],"CADCHF":[15,3,16,4,12,8]}},
    },
    claims: {
      before: {"usual":0.755,"pairs":{"CADCHF":[46,4,47,1,36,12],"AUDCHF":[43,4,49,1,37,13],"EURCHF":[42,6,46,4,42,7],"GBPCHF":[43,5,45,5,37,10],"CADJPY":[38,12,43,4,39,8],"EURGBP":[39,10,40,8,42,6],"AUDJPY":[35,15,44,5,39,10],"EURJPY":[41,9,42,7,37,12],"CHFJPY":[35,13,39,7,39,9],"GBPJPY":[37,12,39,9,39,10]}},
      after: {"usual":0.64,"pairs":{"CADCHF":[38,11,45,5,37,12],"AUDCHF":[36,12,45,5,36,13],"EURCHF":[32,14,44,6,38,10],"EURGBP":[34,15,42,8,39,10],"CHFJPY":[35,15,40,8,37,13],"CADJPY":[33,15,36,10,38,12],"EURJPY":[33,15,36,13,36,14],"AUDJPY":[31,17,38,12,33,15],"USDJPY":[37,13,35,15,33,17],"GBPCHF":[31,17,35,15,32,15]}},
    },
    adp: {
      before: {"usual":0.719,"pairs":{"CADCHF":[15,2,19,0,13,6],"GBPCAD":[17,2,17,2,15,4],"GBPJPY":[16,3,16,3,14,5],"CHFJPY":[16,3,17,2,11,7],"GBPCHF":[15,3,16,3,13,6],"EURCHF":[14,4,16,3,13,5],"EURJPY":[15,4,17,2,10,8],"GBPAUD":[15,4,15,3,13,6],"AUDCHF":[15,4,15,4,14,5],"CADJPY":[11,8,16,3,12,6]}},
      after: {"usual":0.597,"pairs":{"CADCHF":[14,5,15,4,15,4],"EURCHF":[13,6,15,3,14,5],"EURGBP":[12,6,14,5,15,3]}},
    },
    pmi: {
      before: {"usual":0.723,"pairs":{"GBPAUD":[18,2,19,1,17,3],"GBPCAD":[17,3,19,1,17,3],"AUDCAD":[16,4,17,2,16,3],"CHFJPY":[16,4,18,2,16,4],"GBPUSD":[16,3,17,3,16,4],"GBPJPY":[17,3,18,2,13,6],"EURJPY":[18,2,16,4,12,8],"EURUSD":[15,2,14,5,15,5],"USDCAD":[15,5,17,3,10,9],"GBPCHF":[14,5,14,4,12,6]}},
      after: {"usual":0.612,"pairs":{"CHFJPY":[14,6,17,3,17,3],"AUDJPY":[14,6,17,3,16,4],"AUDCHF":[16,3,17,3,13,7],"GBPJPY":[13,7,16,4,15,5],"CADCHF":[15,5,15,5,14,5],"AUDCAD":[12,7,13,6,17,3],"EURJPY":[12,7,14,6,16,4]}},
    },
    ism: {
      before: {"usual":0.727,"pairs":{"CHFJPY":[37,13,48,3,45,6],"AUDCHF":[43,6,47,3,36,14],"CADJPY":[45,5,47,4,33,18],"GBPJPY":[38,11,46,5,37,14],"CADCHF":[43,8,48,3,28,23],"EURCHF":[41,10,45,6,34,16],"EURGBP":[38,9,41,8,37,12],"EURJPY":[38,12,44,7,37,14],"GBPCHF":[41,9,43,6,32,19],"AUDJPY":[37,12,44,7,34,16]}},
      after: {"usual":0.618,"pairs":{"AUDCHF":[38,12,45,6,39,12],"EURCHF":[33,18,41,9,38,11],"EURGBP":[35,14,37,13,37,13],"CADCHF":[33,18,39,12,35,14],"CHFJPY":[30,21,37,14,36,15]}},
    },
    confidence: {
      before: {"usual":0.645,"pairs":{"GBPAUD":[12,3,13,2,12,3],"USDCAD":[11,3,12,3,12,2],"EURGBP":[8,5,13,2,11,3],"EURCHF":[9,4,13,2,9,6],"GBPCHF":[11,4,11,4,9,6]}},
    },
    sentiment: {
      before: {"usual":0.642,"pairs":{"EURGBP":[26,11,29,7,29,7],"CADCHF":[22,14,30,4,22,13],"EURCHF":[23,11,28,7,26,10],"AUDCHF":[23,12,28,8,22,13],"USDCAD":[25,12,27,10,24,11],"USDCHF":[23,13,26,10,23,12],"AUDCAD":[23,13,27,10,20,14],"GBPAUD":[21,15,25,12,25,10],"CADJPY":[21,16,28,8,18,17]}},
      after: {"usual":0.603,"pairs":{"GBPCHF":[23,13,30,6,26,9],"CADCHF":[22,15,29,8,25,11],"EURCHF":[23,13,28,8,23,12]}},
    },
    fomc: {
      before: {"usual":0.783,"pairs":{"CADCHF":[12,1,13,0,13,0],"EURCHF":[12,1,13,0,13,0],"EURJPY":[12,1,13,0,12,1],"GBPCAD":[12,1,13,0,12,1],"GBPCHF":[13,0,12,0,11,2],"AUDCHF":[12,1,13,0,11,2],"CHFJPY":[12,1,12,1,12,1],"GBPAUD":[11,2,13,0,11,2],"USDCAD":[11,2,13,0,11,2],"EURGBP":[12,1,12,1,11,1]}},
      after: {"usual":0.597,"pairs":{"AUDCHF":[9,3,12,1,12,1],"EURCHF":[9,4,11,2,13,0],"EURGBP":[9,4,11,2,11,2],"GBPCAD":[9,4,11,2,11,2],"GBPCHF":[8,5,11,2,12,1]}},
    },
    minutes: {
      before: {"usual":0.724,"pairs":{"USDCAD":[12,1,13,1,10,4],"AUDCHF":[10,3,12,2,14,0],"EURJPY":[10,3,13,1,12,2],"GBPCHF":[9,4,12,2,14,0],"EURCHF":[8,4,13,1,12,2],"AUDCAD":[11,3,11,2,12,2],"AUDJPY":[10,4,10,3,14,0],"AUDUSD":[11,1,10,3,10,4],"GBPJPY":[10,4,11,3,12,2],"EURGBP":[10,4,11,3,10,3]}},
      after: {"usual":0.602,"pairs":{"GBPCHF":[11,3,12,2,13,1],"CADCHF":[12,2,12,2,11,2],"CADJPY":[10,4,12,2,11,3],"AUDCHF":[10,3,11,3,12,2]}},
    },
    boc: {
      before: {"usual":0.633,"pairs":{"CADCHF":[11,2,11,1,10,3],"GBPCAD":[10,3,11,2,10,3],"USDCAD":[11,2,10,3,10,3],"USDCHF":[10,3,11,2,9,4],"CADJPY":[9,3,10,3,8,4],"AUDCAD":[9,3,10,3,8,5],"USDJPY":[10,3,9,4,9,3]}},
    },
    uk: {
      before: {"usual":0.626,"pairs":{"EURGBP":[34,8,40,4,24,19],"GBPCAD":[30,13,37,7,29,15],"GBPCHF":[28,14,34,9,30,14],"GBPJPY":[28,14,35,9,28,15],"GBPUSD":[29,13,32,11,28,16],"GBPAUD":[28,16,34,9,26,18]}},
    },
    boe: {
      before: {"usual":0.636,"pairs":{"CADCHF":[9,3,11,1,7,4],"USDCHF":[10,2,10,2,9,4],"EURGBP":[8,5,12,1,8,5],"GBPAUD":[9,4,9,3,11,2],"GBPCHF":[10,3,9,3,10,3],"GBPJPY":[10,3,9,3,10,3]}},
    },
    ecb: {
      before: {"usual":0.681,"pairs":{"EURGBP":[11,2,10,2,10,2],"AUDCHF":[10,2,10,2,9,2],"CHFJPY":[11,2,11,2,9,4],"AUDJPY":[10,2,10,2,9,3],"AUDCAD":[10,2,11,2,9,4],"GBPCAD":[10,3,11,2,8,5],"EURCHF":[7,4,11,2,9,4],"EURJPY":[10,3,9,4,10,3],"AUDUSD":[8,4,9,3,8,3],"GBPUSD":[8,5,10,3,8,5]}},
    },
    rba: {
      before: {"usual":0.606,"pairs":{"GBPAUD":[11,3,12,2,12,2],"AUDCHF":[11,2,11,2,7,7]}},
    },
  },
};
