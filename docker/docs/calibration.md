# Отдельная UDP-диагностика

Основной пользовательский путь описан в [корневом README](../../README.md). Новая UDP-калибровка не является условием исследовательского браузерного сбора.

Если этот диагностический сбор назначен отдельно, запустите из корня репозитория `SERIES_TLS_DIR=/absolute/path/to/tls sh docker/commands/calibration.sh`. Требуются свободные измерительные подсети и сертификат среды. Сбор создаёт отдельный каталог results/verify/diagnostic/calibration.* и удерживает measurement lock; чужие контейнеры не удаляются.

В [benchmark.yaml](../../configs/benchmark.yaml) раздел `calibration` задаёт методику `observed-profile-check-v1`, число проб и допуски. Разделы `network`, `traffic`, `generator` и `monitoring` задают параметры сети, кадра, отправителя и контроля ресурсов. Проверяются исходные ID, времена, pcap, настройки сети, потери по направлениям, ресурсы и полоса. Сборщик фиксирует план до сети и сохраняет исходники/контекст до и после. Успех оболочки означает окончание сбора, а не passed научной проверки.

Для сбора и публикации используйте одну конфигурацию. Если выбрали свой файл, выполните `export CONFIG=configs/custom.yaml` до сбора и сохраните его без изменений. Задайте пути к каталогу сбора `RUN`, файлу проверки `REVIEW` и описанию среды `ENVIRONMENT` относительно корня репозитория.

Независимый проверяющий указывает в JSON поля `collection_id` (имя каталога сбора), `reviewer` и `rationale`. После проверки трасс за период наблюдения он подтверждает её полем `trace_review.observed_period_reviewed` со значением `true`.

```sh
. docker/lib/config.sh
docker run --rm --network none -e BENCH_CONFIG_DIR -v "$PWD:/bench" -w /bench wswt-bench-analyzer:dev python -B docker/diagnostics/calibration_report.py package "$RUN" "$REVIEW" "$ENVIRONMENT"
make calibrate ARGS="--kind real --input $RUN/publication/input.json --output $RUN/calibration-report.json --environment $ENVIRONMENT"
```

Отказы сохраняются без изменения порогов, коррекции RTT или повторов ради passed. Подробные прежние разборы доступны в истории Git.
