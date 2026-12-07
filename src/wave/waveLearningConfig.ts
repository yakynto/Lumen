export const waveLearning = {
  weights: { like: 10, playlist: 8, repeat: 6, complete: 5, majority: 2, skip: -5, dislike: -20 },
  mix: { familiar: 0.55, similar: 0.30, experimental: 0.15 },
  shortHalfLife: 6 * 3_600_000,
  longHalfLife: 60 * 86_400_000,
  skipLimitMs: 12_000,
  skipFraction: 0.25,
  completeFraction: 0.85,
  contextMinimum: 6,
  contextDays: 3,
} as const

export type WaveSignal = keyof typeof waveLearning.weights
export type WaveCategory = keyof typeof waveLearning.mix
