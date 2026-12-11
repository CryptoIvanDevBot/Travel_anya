# Our Next Adventure за действующим Caddy

Используйте один Caddy для обоих сайтов. Он принимает HTTPS-запросы на порту 443, выбирает сайт по доменному имени и отправляет запрос в соответствующий контейнер. Для приложения заведите отдельное имя, например `travel-example.dns.army`. Подойдёт ещё один адрес у вашего DNS-провайдера или поддомен собственного домена. Запись A должна указывать на публичный IPv4 этого VPS. Запись AAAA добавляйте, если VPS принимает соединения на указанном IPv6. Публичный DNS и доступность портов нужны Caddy для получения сертификата при его обычной автоматической настройке.

## 1. Проверьте, где работает Caddy

Все команды в этой инструкции выполняются на VPS.

```sh
sudo ss -ltnp '( sport = :80 or sport = :443 or sport = :18080 )'
docker ps --format 'table {{.Names}}\t{{.Image}}\t{{.Ports}}'
```

Если найден контейнер с Caddy, впишите его имя из первого столбца. Посмотрите режим сети и источники конфигурации.

```sh
CADDY_CONTAINER='caddy'
docker inspect -f '{{.HostConfig.NetworkMode}}' "$CADDY_CONTAINER"
docker inspect -f '{{range .Mounts}}{{println .Source "->" .Destination}}{{end}}' "$CADDY_CONTAINER"
```

Режим `host` использует сеть VPS. Значение `bridge` или имя обычной Docker-сети, например `project_default`, означает отдельную сеть контейнера. Если контейнера нет, проверьте `systemctl status caddy --no-pager`.

## 2. Задайте внешний адрес приложения

После клонирования репозитория запустите `./scripts/init.sh` и задайте в `.env` ваше фактическое имя:

```dotenv
APP_ORIGIN=https://travel-example.dns.army
```

Используйте ровно тот же адрес в Caddy, включая `https://` в значении `APP_ORIGIN`, без завершающего слеша. Выберите один из вариантов ниже.

### Caddy запущен в Docker в обычной сети

Из каталога Travel_anya выполните:

```sh
docker network inspect our-next-adventure-proxy >/dev/null 2>&1 ||
  docker network create our-next-adventure-proxy
EDITOR=${EDITOR:-vi}
"$EDITOR" .env
```

Добавьте в `.env` одну строку, чтобы команды Compose и скрипты обслуживания автоматически читали дополнительный файл:

```dotenv
COMPOSE_FILE=docker-compose.yml:deploy/reverse-proxy/compose.caddy.yml
```

Вариант требует Docker Compose 2.24.4 или новее. Дополнительный файл убирает привязку `18080` к хосту и подключает только веб-контейнер приложения к сети прокси.

```sh
docker compose up -d --build --wait
./scripts/status.sh
docker network connect our-next-adventure-proxy "$CADDY_CONTAINER"
```

Если Docker сообщает, что контейнер уже подключён к этой сети, переходите к настройке Caddy. В текущий Caddyfile добавьте новый блок и подставьте своё доменное имя. Пример доступен в [Caddyfile.docker](Caddyfile.docker).

```caddyfile
travel-example.dns.army {
    reverse_proxy our-next-adventure-web:80
}
```

Правьте файл на VPS, который монтируется в контейнер. В выводе `docker inspect` он указан как источник монтирования для `/etc/caddy/Caddyfile` или для содержащего его каталога. Если у сервиса свой путь к Caddyfile, используйте его в командах ниже. После проверки примените настройки без остановки контейнера:

```sh
docker exec "$CADDY_CONTAINER" caddy validate --config /etc/caddy/Caddyfile --adapter caddyfile &&
docker exec "$CADDY_CONTAINER" caddy reload --config /etc/caddy/Caddyfile --adapter caddyfile
```

Ручное подключение сети сохраняется при перезапуске этого контейнера. Чтобы оно сохранилось при пересоздании, в Compose-файле **существующего** Caddy добавьте к сервису Caddy сеть `adventure_proxy` в его текущий список сетей. Если у сервиса не задан список, укажите `default` и `adventure_proxy`. На верхнем уровне его Compose-файла добавьте к `networks`:

```yaml
networks:
  adventure_proxy:
    external: true
    name: our-next-adventure-proxy
```

При очередном обновлении Caddy Compose подключит заново созданный контейнер автоматически.

### Caddy работает на самом VPS или в Docker с режимом host

Оставьте обычную конфигурацию Travel_anya и запустите из его каталога:

```sh
docker compose up -d --build --wait
curl -fsS http://127.0.0.1:18080/health
```

Если `18080` уже занят, задайте свободный `APP_PORT` в `.env` и подставьте его везде в этом варианте. Добавьте к Caddyfile существующего Caddy отдельный блок:

```caddyfile
travel-example.dns.army {
    reverse_proxy 127.0.0.1:18080
}
```

Если Caddy установлен на VPS и управляется systemd:

```sh
sudo caddy validate --config /etc/caddy/Caddyfile --adapter caddyfile &&
sudo systemctl reload caddy
```

Если он в Docker с сетью `host`, используйте приведённые выше команды `docker exec … caddy validate` и `docker exec … caddy reload`.

## 3. Проверьте публичный адрес

```sh
TRAVEL_DOMAIN='travel-example.dns.army'
getent ahosts "$TRAVEL_DOMAIN"
curl -fsS "https://$TRAVEL_DOMAIN/health"
```

Ожидаемый ответ — `{"status":"ok"}`. Теперь откройте домен с телефона или другого компьютера. Если HTTPS не поднимается, проверьте DNS и журналы Caddy. Если HTTPS работает, но возвращается 502, проверьте состояние приложения и доступность указанного upstream из Caddy. В Docker-варианте уточните, что Caddy и контейнер `web` подключены к `our-next-adventure-proxy`. Если у Caddy задан исходящий HTTP-прокси, включите имя `our-next-adventure-web` в его `NO_PROXY`.

```sh
docker logs --tail=80 "$CADDY_CONTAINER"
docker network inspect our-next-adventure-proxy
```

Для Caddy на хосте используйте `sudo journalctl -u caddy -n 80 --no-pager`. Caddy сам проксирует WebSocket, отдельное правило для `/ws/` не требуется.
