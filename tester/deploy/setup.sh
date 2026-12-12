#!/usr/bin/env bash
# Sets up the A1 paper monitor on a fresh Ubuntu / Debian server (any VPS; works as root or as a user with sudo).  Run on the server:  bash ~/a1/tester/deploy/setup.sh
# Expects the project files in ~/a1 (tester/*.mts, tester/terminal-client.js, tester/data/daily.json.gz, optionally tester/data/paper.json).
# Installs Node.js 22 and tsx, adds 2 GB swap (useful on the 1 GB micro instance), installs a systemd service that starts the
# monitor at boot and restarts it on failure. The page listens only on 127.0.0.1:8792 - open it through an SSH tunnel.
# Only the BingX account is kept (a1-bingx). Binance is used for data only: daily volumes that pick the liquid coins.
set -euo pipefail
if [ "$(id -u)" = 0 ]; then SUDO=""; else SUDO="sudo"; fi
APP="$HOME/a1"
[ -f "$APP/tester/monitor.mts" ] || { echo "нет $APP/tester/monitor.mts — сначала скопируйте файлы"; exit 1; }

echo "== доступ к Binance (только данные: объёмы для выбора монет)"
curl -s --max-time 15 -o /dev/null -w "fapi.binance.com: %{http_code}
" https://fapi.binance.com/fapi/v1/ping || echo "fapi.binance.com недоступен — монитор не сможет обновлять объёмы"
echo "== пакеты"
$SUDO apt-get update -y
$SUDO apt-get install -y curl ca-certificates

if ! command -v node >/dev/null || [ "$(node -p 'process.versions.node.split(".")[0]')" -lt 22 ]; then
  echo "== Node.js 22"
  curl -fsSL https://deb.nodesource.com/setup_22.x | ${SUDO:+$SUDO -E} bash -
  $SUDO apt-get install -y nodejs
fi
node -v
echo "== tsx"
$SUDO npm install -g tsx@4

if ! swapon --show | grep -q /swapfile; then
  echo "== swap 2 ГБ"
  $SUDO fallocate -l 2G /swapfile && $SUDO chmod 600 /swapfile && $SUDO mkswap /swapfile && $SUDO swapon /swapfile
  echo '/swapfile none swap sw 0 0' | $SUDO tee -a /etc/fstab >/dev/null
fi

echo "== часовой пояс UTC (пересмотр портфеля в 00:00 UTC)"
$SUDO timedatectl set-timezone UTC || true

echo "== служба a1-bingx (данные, цены и фандинг BingX; нужен tester/data/daily-bingx.json.gz: EXCHANGE=bingx tsx tester/update.mts --build)"
$SUDO tee /etc/systemd/system/a1-bingx.service >/dev/null <<EOF
[Unit]
Description=A1 paper monitor on BingX (data, prices and funding from BingX)
After=network-online.target
Wants=network-online.target

[Service]
User=$USER
WorkingDirectory=$APP
Environment=EXCHANGE=bingx
Environment=ALGO=own
Environment=DEPOSIT=1000
Environment=PORT=8792
Environment=D20_EXIT=5
Environment=CARRY=0.2
Environment=HOST=127.0.0.1
ExecStart=$(command -v tsx) tester/monitor.mts
Restart=always
RestartSec=30

[Install]
WantedBy=multi-user.target
EOF
$SUDO systemctl daemon-reload
[ -f "$APP/tester/data/daily-bingx.json.gz" ] && $SUDO systemctl enable --now a1-bingx
sleep 5
$SUDO systemctl --no-pager status a1-bingx | head -30
echo
echo "Готово. Журнал: journalctl -u a1-bingx -f    Перезапуск: $SUDO systemctl restart a1-bingx"
echo "Страница: на своём компьютере выполните  ssh -i ~/.ssh/oracle_a1 -L 8792:127.0.0.1:8792 $USER@<IP>  и откройте http://localhost:8792"
echo "(A1 на Binance удалён 21.11.2026; данные Binance daily.json.gz остаются — по ним A1-BingX выбирает монеты по объёму)"
