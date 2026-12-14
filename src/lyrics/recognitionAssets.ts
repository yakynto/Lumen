import type { RecognitionAsset } from '../types/lyricsRecognition'

const weights = 'https://huggingface.co/ggerganov/whisper.cpp/resolve/main/'
export const recognitionAssets: Record<RecognitionAsset, { file: string; url: string; bytes: number; sha256: string }> = {
  fast: { file: 'ggml-base-q5_1.bin', url: weights + 'ggml-base-q5_1.bin', bytes: 59707625,
    sha256: '422f1ae452ade6f30a004d7e5c6a43195e4433bc370bf23fac9cc591f01a8898' },
  standard: { file: 'ggml-small-q5_1.bin', url: weights + 'ggml-small-q5_1.bin', bytes: 190085487,
    sha256: 'ae85e4a935d7a567bd102fe55afc16bb595bdb618e11b2fc7591bc08120411bb' },
  accurate: { file: 'ggml-medium-q5_0.bin', url: weights + 'ggml-medium-q5_0.bin', bytes: 539212467,
    sha256: '19fea4b380c3a618ec4723c3eef2eb785ffba0d0538cf43f8f235e7b3b34220f' },
  vad: { file: 'ggml-silero-v6.2.0.bin', url: 'https://huggingface.co/ggml-org/whisper-vad/resolve/main/ggml-silero-v6.2.0.bin',
    bytes: 885098, sha256: '2aa269b785eeb53a82983a20501ddf7c1d9c48e33ab63a41391ac6c9f7fb6987' },
  cuda: { file: 'whisper-cuda-v1.8.6.zip',
    url: 'https://github.com/ggml-org/whisper.cpp/releases/download/v1.8.6/whisper-cublas-12.4.0-bin-x64.zip',
    bytes: 459828315, sha256: '63b70c91fe2fd7449865c45f6422ab628439eacc6985d8309c77bfb65cc68a19' },
}
