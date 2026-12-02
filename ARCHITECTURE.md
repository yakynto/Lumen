# Lumen — карта архитектуры

Карта описывает текущий поток данных и границы модулей. Это документация по исходному коду, а не новая архитектурная схема. Основные правила остаются в [AGENTS.md](AGENTS.md), этапы и ограничения — в [DEVELOPMENT.md](DEVELOPMENT.md).

## Процессы и данные

```mermaid
flowchart LR
  subgraph ElectronMain["Electron main — доверенная сторона"]
    Entry["main/index.ts\nсборка и IPC"]
    Security["main/security.ts\nCSP и проверка запросов"]
    Requests["main/*Requests.ts\nвалидация аргументов"]
    DB["database/database.ts\nSQLite и миграции"]
    Library["library/TrackLibrary.ts\nмедиатека"]
    Providers["core/ProviderManager.ts\nреестр возможностей"]
    Local["providers/LocalProvider.ts"]
    SC["providers/SoundCloudProvider.ts"]
    Search["services/SearchService.ts"]
    Import["services/importAudio.ts\nservices/librarySearch.ts"]
    AudioProto["main/audioProtocol.ts\nограниченные аудиопотоки"]
    Entry --> Security
    Entry --> Requests
    Entry --> DB --> Library
    Entry --> Providers
    Entry --> Search
    Entry --> AudioProto
    Providers --> Local
    Providers --> SC
    Search --> Providers
    Local --> Library
    SC --> Library
    Import --> Local
  end

  subgraph Boundary["Изолированная граница"]
    Preload["preload/index.ts\nузкий API window.lumen"]
  end

  subgraph Renderer["Renderer — React без Node.js"]
    App["renderer/main.tsx"]
    Launch["components/LaunchScreen.tsx\nстраницы и компоновка"]
    SearchUI["components/SearchPage.tsx\nSearchTrackList.tsx"]
    LibraryUI["components/LibraryPages.tsx\nTrackList.tsx"]
    PlayerUI["components/Player.tsx"]
    Store["store/useLibrary.ts\nstore/usePlayback.ts"]
    Playback["playback/PlaybackEngine.ts"]
    LocalAudio["playback/LocalAudio.ts"]
    Widget["providers/soundcloud/WidgetFrame.ts\nwidgetBridge.ts"]
    App --> Launch
    Launch --> SearchUI
    Launch --> LibraryUI
    Launch --> PlayerUI
    Launch --> Store
    PlayerUI --> Playback
    Playback --> LocalAudio
    Playback --> Widget
  end

  Renderer <-->|"типизированный invoke / ответы"| Preload
  Preload <-->|"проверенные IPC-каналы"| ElectronMain
  LibraryUI --> Store
  SearchUI --> Store
```

## Основные сценарии

```mermaid
sequenceDiagram
  participant UI as React UI
  participant P as Preload
  participant M as Main IPC
  participant S as SearchService
  participant PM as ProviderManager
  participant SC as Каталог SoundCloud
  participant DB as TrackLibrary / SQLite
  UI->>P: search(query, targets)
  P->>M: invoke(search)
  M->>M: проверить окно, frame и аргументы
  M->>S: search(query, targets, AbortSignal)
  S->>PM: получить адаптеры поиска
  PM-->>S: SearchProvider по providerId
  alt локальный источник или каталог SoundCloud недоступен
    S->>DB: адаптер запрашивает сохранённые записи
    DB-->>S: страницы Track
  else каталог SoundCloud
    S->>SC: адаптер запрашивает публичные треки
    SC-->>S: метаданные для преобразования в Track
  end
  S-->>M: SearchResult (tracks, next, failed)
  M-->>P: сериализуемый результат
  P-->>UI: обновление списка
```

```mermaid
sequenceDiagram
  participant UI as React UI
  participant E as PlaybackEngine
  participant A as PlaybackAdapter
  participant IPC as window.lumen.audio
  participant M as Main audio protocol
  UI->>E: play(queueEntry)
  E->>E: инвалидировать старую сессию и дождаться dispose
  E->>A: создать адаптер по providerId
  alt локальная запись
    A->>IPC: запрос безопасного URL по Track key
    IPC->>M: проверенный IPC audio
    M-->>A: lumen://app/audio/<trackId>
    A->>M: HTML media загружает поток
  else SoundCloud
    A->>A: управлять постоянным Widget API через мост
  end
  A-->>E: события состояния текущей сессии
  E-->>UI: единый снимок плеера
```

## Контракты и инварианты

- Track идентифицируется парой `providerId + trackId`; для ключей в renderer используется `trackKey`.
- ProviderManager — реестр возможностей. SearchService знает контракты поиска, но не импортирует классы конкретных провайдеров.
- PlaybackEngine зависит от `PlaybackAdapter`, хранит общую очередь смешанных источников и отбрасывает события устаревших сессий.
- SQLite, абсолютные пути и импорт принадлежат основному процессу. Renderer получает только типизированные результаты через preload.
- Поиск SoundCloud обращается к публичному каталогу через веб API и при сетевой ошибке показывает сохранённые совпадения. SoundCloud Widget API отвечает за воспроизведение.
- Renderer не имеет доступа к Node.js. Main проверяет IPC отправителя, основной frame и схему каждого аргумента; аудиопротокол обслуживает только записи медиатеки.

## Направление зависимостей

```mermaid
flowchart TD
  Types["types"]
  Contracts["core contracts"]
  Providers["providers"]
  Playback["playback"]
  Services["services"]
  Main["main composition root"]
  Preload["preload API"]
  UI["renderer / components / store"]
  Types --> Contracts
  Types --> Providers
  Types --> Playback
  Types --> Services
  Contracts --> Providers
  Contracts --> Services
  Playback --> Main
  Providers --> Main
  Services --> Main
  UI --> Preload
  Preload --> Main
```

Точка сборки `src/main/index.ts` связывает конкретные LocalProvider и SoundCloudProvider с реестром. Renderer не импортирует реализации провайдеров или модули SQLite.
