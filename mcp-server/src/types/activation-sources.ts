// Source notes and assumptions in docs/activation.md. This estimates one
// credited trigger. It does not roll races or use skill rarity as a proxy.
export const originalSources = [
  "https://umamusu.wiki/Game%3AMechanics",
  "https://github.com/mee1080/umasim/blob/c4a32d50ea0bb03dc75ff3ea93e81a80fd6f8956/race/src/commonMain/kotlin/io/github/mee1080/umasim/race/data2/SkillData.kt#L151-L313",
  "https://owadablog.com/team-arena-trend/",
  "https://owadablog.com/team-arena-trend-c6/",
  "https://owadablog.com/team-arena-summary/",
  "https://umamusumeschool.com/position_keep/",
  "https://kamigame.jp/umamusume/page/235690043149153771.html",
];
export const sources = [
  ...originalSources,
  "https://github.com/mee1080/umasim/blob/c4a32d50ea0bb03dc75ff3ea93e81a80fd6f8956/race/src/commonMain/kotlin/io/github/mee1080/umasim/race/calc2/SkillChecker.kt#L65-L316",
  "https://github.com/mee1080/umasim/blob/c4a32d50ea0bb03dc75ff3ea93e81a80fd6f8956/race/src/commonMain/kotlin/io/github/mee1080/umasim/race/calc2/RaceState.kt#L592-L645",
  "https://github.com/mee1080/umasim/blob/c4a32d50ea0bb03dc75ff3ea93e81a80fd6f8956/race/src/commonMain/kotlin/io/github/mee1080/umasim/race/calc2/RaceCalculator.kt#L310-L382",
  "https://github.com/mee1080/umasim/blob/c4a32d50ea0bb03dc75ff3ea93e81a80fd6f8956/race/src/commonMain/kotlin/io/github/mee1080/umasim/race/data/constants.kt#L102-L252",
  "https://umamusumeschool.com/lane_move/",
];
