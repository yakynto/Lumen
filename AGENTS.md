# Разработка Lumen

Lumen — десктопное приложение для Windows 10/11. Используем TypeScript в строгом режиме, Electron, React, Vite, Tailwind CSS, Zustand, SQLite, music-metadata, Electron Builder и Vitest. Команды воспроизведения сборки и фактические результаты проверок приведены в [DEVELOPMENT.md](DEVELOPMENT.md).

## Границы модулей

| Каталог | Ответственность |
| --- | --- |
| `src/main` | Создание окна, жизненный цикл, безопасный протокол ресурсов, нативный диалог и проверка каждого запроса IPC. Здесь собираются зависимости приложения. |
| `src/preload` | Типизированный интерфейс `window.lumen`. Каждой операции соответствует отдельный метод. |
| `src/renderer`, `src/components` | Точка входа React, дизайн-токены, переиспользуемые компоненты, разделы медиатеки и экран плеера. Данные поступают через preload. |
| `src/themes` | Реестр тем, семантическая палитра и её применение к renderer и нативному окну. Добавление тем описано в [THEMES.md](THEMES.md). |
| `src/store` | Состояние интерфейса Zustand, занятость, сообщения и обновление снимка медиатеки. |
| `src/types` | Модель Track и передаваемые между процессами типы. Длительности измеряются в миллисекундах. Неизвестные поля хранятся как `null`. |
| `src/core` | Независимые контракты возможностей и ProviderManager. Ядро не импортирует конкретные провайдеры. |
| `src/providers` | Чтение тегов локального файла и интеграция с контрактом SoundCloud Widget API. |
| `src/playback` | PlaybackEngine, контракт PlaybackAdapter, очередь и восстановление сессии. Движок принимает фабрики адаптеров по providerId. Позиция в миллисекундах, громкость от 0 до 1. |
| `src/database`, `src/library` | Открытие базы, последовательные миграции и операции с медиатекой. Соединением владеет основной процесс. |
| `src/services` | Сбор сведений для стартового экрана, поиск по зарегистрированным источникам и кэш страниц. |

## Провайдеры и данные

- Идентичность трека задаёт пара `(providerId, trackId)`. Для строковых ключей используй `trackKey`, в SQL обращайся по обоим полям.
- Для нового сервиса реализуй `MusicProvider`, объяви все семь возможностей и зарегистрируй экземпляр в точке сборки основного процесса. Поиск, авторизация и управление воспроизведением получают собственные адаптеры.
- Возможности описывают реализованные операции. Отсутствующий адаптер оставляй необязательным. ProviderManager проверяет согласованность объявления с адаптерами.
- Поиск SoundCloud возвращает публичные Track через SearchService. При сетевой ошибке первая страница показывает сохранённые совпадения и сообщает о недоступности каталога. Воспроизведение получает проверенный публичный URL через SoundCloudProvider и использует официальный виджет.
- Расширяй схему добавлением следующей миграции. Сохраняй выпущенные миграции, пользовательские записи и исходные аудиофайлы. Проверяй откат при ошибке и открытие старой базы.
- Пользователь выбирает файлы и папки через системный диалог или перетаскивает их в область импорта. Для перетаскивания только изолированный preload извлекает путь из доверенного события ОС. Веб-страница получает запись, результат импорта и счётчик. Абсолютные пути доступны только изолированным слоям.

## Постоянные правила

1. Не переписывать работающие модули без необходимости.
2. Не удалять существующие функции.
3. Не изменять архитектуру без обоснованной причины. Записывать причину и последствия в DEVELOPMENT.md.
4. Не отключать механизмы безопасности. Сохранять sandbox, context isolation, отключённую интеграцию Node в renderer, строгую CSP и проверку отправителя, фрейма и аргументов IPC.
5. Не использовать фиктивные реализации вместо настоящих. Тестовые подстановки допустимы на границах автоматических тестов.
6. Не уничтожать пользовательские данные. Использовать транзакции для составных операций и временные профили для тестирования.
7. После каждого этапа запускать `pnpm typecheck` и `pnpm test`. После изменений в окне, IPC, сборке или preload запускать также `pnpm smoke`.
8. Сохранять оформление Lumen Default, локальные шрифты и читаемый русский интерфейс. Задавать новые цвета через семантические токены, проверять светлую и тёмные темы и сохранять исходные цвета музыкальных обложек.

## graphify

This project has a knowledge graph at graphify-out/ with god nodes, community structure, and cross-file relationships.

When the user types `/graphify`, use the installed graphify skill or instructions before doing anything else.

Rules:
- When graphify-out/graph.json exists, run `graphify query "<question>"` before your first grep, search or source-file read for a codebase question, and put this rule in every subagent prompt that explores code. Read raw files only for lines the graph or an earlier read already located. Use `graphify path "<A>" "<B>"` for relationships and `graphify explain "<concept>"` for focused concepts. When the answer is under a Markdown heading, `graphify section "<heading>"` prints that section's text, so the .md need not be opened. These return a scoped subgraph, usually much smaller than GRAPH_REPORT.md or raw grep output.
- Dirty graphify-out/ files are expected after hooks or incremental updates; dirty graph files are not a reason to skip graphify. Only skip graphify if the task is about stale or incorrect graph output, or the user explicitly says not to use it.
- If graphify-out/wiki/index.md exists, use it for broad navigation instead of raw source browsing.
- Read graphify-out/GRAPH_REPORT.md only for broad architecture review or when query/path/explain do not surface enough context.
- After modifying code, run `graphify update .` to keep the graph current (AST-only, no API cost).
- A committed graphify-out/graph.json is rewritten whole on every build, so a large diff to it in a pull request is expected. Do not flag it as churn or suggest skipping the graph rebuild or its hooks.
