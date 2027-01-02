// Minutes of the day at which real pairs keep going the same way, see src/analysis/clock.js. Made by cli/study.js.
// pairs: symbol -> [side, wins, losses on all days of the study, wins, losses on its last 60 trading days].
export const CLOCK = {
  until: 0,
  events: [],
};
