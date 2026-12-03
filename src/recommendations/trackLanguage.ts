import type { Track } from '../types/track'
import { normalized } from './recordings'

export interface TrackLanguage {
  code: string
  source: 'metadata' | 'tag' | 'title'
  confidence: number
}

const aliases = new Map(Object.entries({
  rus: 'ru', russian: 'ru', русский: 'ru', eng: 'en', english: 'en', английский: 'en',
  ukr: 'uk', ukrainian: 'uk', українська: 'uk', bel: 'be', belarusian: 'be', беларуская: 'be',
  kaz: 'kk', kazakh: 'kk', қазақша: 'kk', spa: 'es', spanish: 'es', español: 'es',
  por: 'pt', portuguese: 'pt', português: 'pt', fra: 'fr', fre: 'fr', french: 'fr', français: 'fr',
  deu: 'de', ger: 'de', german: 'de', deutsch: 'de', ita: 'it', italian: 'it',
  jpn: 'ja', japanese: 'ja', kor: 'ko', korean: 'ko', zho: 'zh', chi: 'zh', chinese: 'zh',
  ara: 'ar', arabic: 'ar', tur: 'tr', turkish: 'tr', uzb: 'uz', uzbek: 'uz',
  hye: 'hy', arm: 'hy', armenian: 'hy', aze: 'az', azerbaijani: 'az',
}))

function languageCode(value: string) {
  const name = value.trim().toLowerCase()
  return aliases.get(name) ?? /^([a-z]{2})(?:[-_][a-z0-9]{2,8})*$/.exec(name)?.[1] ?? null
}

function titleLanguage(title: string) {
  // Discard upload credits and version labels before using the title as weak evidence.
  const text = title.split(/\s+[-–—]\s+/, 2).at(-1)!
    .replace(/\s+(?:feat(?:uring)?\.?|ft\.?)\s+.+$/i, '').replace(/\([^)]*\)|\[[^\]]*\]/g, ' ')
  const scripts = [
    ['ko', /\p{Script=Hangul}/u], ['ja', /[\p{Script=Hiragana}\p{Script=Katakana}]/u],
    ['hy', /\p{Script=Armenian}/u],
  ] as const
  const script = scripts.find(([, pattern]) => pattern.test(text))
  if (script) return script[0]
  const words = normalized(text).split(' ')
  if (words.some(word => /^(?:қазақ|қазақша|сәлем|менің|жүрегім|сағындым)$/.test(word))) return 'kk'
  if (/[єїґ]/iu.test(text)) return 'uk'
  if (words.some(word => /^(?:дзякуй|каханне|будзь|калі|чаму)$/.test(word))) return 'be'
  const markers = [
    ['ru', /^(?:мне|меня|тебя|тобой|твой|тебе|себя|себе|только|теперь|почему|снова|если|когда|где|что|ночь|любовь|сердце|никогда|зачем|кто|всегда|ничего)$/],
    ['en', /^(?:the|you|your|my|me|and|with|for|from|when|yourself|myself|this|that|day|night|never|again|love|dont|cant|wont|tonight|dreams|under|want|know|feel)$/],
    ['es', /^(?:noche|cielo|quiero|contigo|corazon|ahora|siempre|nunca|donde|cuando|amor|bailar|vida)$/],
    ['pt', /^(?:nao|voce|minha|sonho|saudade|coracao|noite|hoje|sempre|quero|danca|baile)$/],
    ['fr', /^(?:avec|pour|moi|toi|dans|nuit|jour|amour|coeur|toujours|jamais|quand)$/],
  ] as const
  const plausible = markers.filter(([, pattern]) => new Set(words.filter(word => pattern.test(word))).size >= 2)
  if (plausible.length === 1) return plausible[0]![0]
  if (plausible.length > 1) return null
  if (words.some(word => /^(?:видел|ничего|почему|никогда|которые|который|здравствуй|одиночество|прощай|наступит|счастье|рассвет|пожалуйста|навсегда|сегодня|останься|скучаю)$/.test(word))) return 'ru'
  if (words.some(word => /^(?:nothing|something|everything|somewhere|anywhere|forever|heartbreak|hopeless|forgive|together|empty|missing|lonely|goodbye|without|ourselves)$/.test(word))) return 'en'
  return null
}

export function trackLanguage(track: Track): TrackLanguage | null {
  const label = track.metadata.language
  const explicit = typeof label === 'string' ? languageCode(label) : null
  if (explicit) return { code: explicit, source: 'metadata', confidence: 1 }
  const tags = typeof track.metadata.tags === 'string' ? track.metadata.tags : ''
  const codes = new Set([...tags.matchAll(/\b(?:lang|language)\s*[:=]\s*([\w-]+)|([\p{L}]+)\s+(?:language|lyrics)\b/giu)]
    .map(match => match[1] ? languageCode(match[1]) : aliases.get(match[2]!.toLowerCase()) ?? null).filter(code => code !== null))
  if (/(?:^|[\s"])(?:на русском|русскоязычный|русскоязычная)(?=$|[\s"])/iu.test(tags)) codes.add('ru')
  if (codes.size === 1) return { code: [...codes][0]!, source: 'tag', confidence: 0.9 }
  if (codes.size > 1) return null
  const inferred = titleLanguage(track.title)
  return inferred ? { code: inferred, source: 'title', confidence: 0.55 } : null
}
