export const playbackRates = [0.5, 0.75, 0.85, 1, 1.15, 1.25, 1.5, 1.75, 2] as const
export type PlaybackRate = typeof playbackRates[number]
export const defaultPlaybackRate = 1
