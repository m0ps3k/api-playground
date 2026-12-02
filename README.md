# API Playground

Курсовой проект для изучения HTTP API. Импортируйте OpenAPI, соберите запрос,
сравните результат с примером, скачайте клиентский код и сохраните запрос в коллекции.

## Запуск

В корне проекта выполните `docker compose up -d --build` и откройте
[http://localhost:8080](http://localhost:8080). Состояние контейнеров показывает
`docker compose ps`. Повторный запуск собранной версии — `docker compose up -d`.
Том `postgres-data` хранит данные трёх баз. Ключ подписи и открытый ключ лежат
в отдельных томах. Закрытый том монтируется только в Accounts.

Nginx обслуживает React и маршрутизирует три префикса `/api/accounts`,
`/api/specifications` и `/api/workspace`. Accounts, Specifications и Workspace
собираются как три отдельных проекта ASP.NET Core Web API с контроллерами,
применяют свои миграции EF Core и публикуют готовность на `/health` внутри
контейнеров. PostgreSQL создаёт три базы и три роли при первом запуске тома.

## Учебный API

[Demo API «Задачи»](demo-api/README.md) находится в отдельном дереве с OpenAPI,
четырьмя вариантами запуска и общим тестом. Опубликуйте это дерево в отдельном
репозитории, чтобы ссылка появилась в уроке. Скопируйте `.env.example` в
`.env` и задайте `DEMO_REPOSITORY_URL` реальным HTTPS-адресом GitHub.
Регистрация, импорт и коллекции доступны сразу после запуска платформы.

Браузер посылает пользовательские вызовы напрямую через Fetch. Для размещения
на сервере завершайте TLS на входном прокси, задайте публичный
`PLAYGROUND_ORIGIN`, включите `PLAYGROUND_SECURE_COOKIE=true` и задайте
индивидуальные пароли БД и `PLAYGROUND_INTERNAL_KEY`. Передайте тот же HTTPS-origin
локальному демосервису через `DEMO_ALLOWED_ORIGIN`. В Chrome при запросе разрешения
дайте сайту доступ к локальной сети. [Документация Chrome по Local Network Access](https://developer.chrome.com/blog/local-network-access)

## OpenAPI

После предпросмотра импорт создаёт коллекцию с готовыми запросами. Операции
группируются по первому тегу, если он задан. Снимки операций хранятся вместе
с запросами и используются для примеров и проверок ответов.
Ранее импортированные версии появятся как коллекции при открытии рабочего пространства.

Поддерживаются 3.0.x и базовые конструкции 3.1.x: HTTP-операции, серверы,
локальные ссылки, параметры path/query/header, JSON, строки, числа,
null, массивы, вложенные объекты, required, enum, базовые ограничения
и примеры. Для циклических ссылок и композиций схем доступен ручной JSON.
Размер исходника и число операций настраиваются через `OPENAPI_MAX_BYTES`
и `OPENAPI_MAX_OPERATIONS`.

## Проверки

```sh
npm --prefix frontend ci
npm --prefix frontend run typecheck
npm --prefix frontend run lint
npm --prefix frontend test
npm --prefix frontend run build
dotnet build platform/ApiPlayground.slnx
node --test platform/checks/accounts.test.mjs platform/checks/workflow.test.mjs
```

Два последних HTTP-теста используют работающую платформу. При другом адресе
укажите `PLAYGROUND_TEST_URL`. Для браузерного сценария запустите платформу
и любую реализацию Demo API, установите Chrome и Edge, выполните
`npm install --prefix .runtime playwright-core` и запустите
`node platform/checks/browser.mjs`. При необходимости задайте
`PLAYGROUND_BROWSER=chrome` или `PLAYGROUND_BROWSER=msedge`.

Для контрольного сравнения браузера и пяти генераторов запустите клиент
в dev-режиме Vite и выполните `node platform/checks/clients.mjs`.
Потребуются Bash, curl, Python с `requests`, Node.js, Go и .NET SDK.
Сценарий записывает сравниваемые поля в память и выводит только итоги.

Форматы экспорта сверяются с документацией [Postman Collection 2.1](https://learning.postman.com/api-docs/api-reference/collections/create-collection)
и [парсером Insomnia v5](https://github.com/Kong/insomnia/blob/develop/packages/insomnia/src/common/import-v5-parser.ts).
Примеры запускаются отдельно от платформы. Секреты передаются через переменные
среды. Проверьте перечень исключённых проверок перед скачиванием экспорта.

Лицензия MIT.
