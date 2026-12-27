#!/usr/bin/env bash
# Ejecutar una vez como root desde una copia administrativa revisada.
set -euo pipefail
cd "$(dirname "$0")"
[[ $EUID == 0 && $# == 1 ]] || { echo 'Uso como root: bash instalar.sh /ruta/privada/del/checkout'; exit 1; }
source_dir=$(realpath -e "$1")
[[ $source_dir =~ ^/[a-zA-Z0-9_./-]+$ && -f $source_dir/server/qa.mjs && -f $source_dir/package-lock.json ]] || { echo 'Verifica la ruta del repositorio del frontend.'; exit 1; }
export PATH=/opt/pagos-node/bin:/usr/sbin:/usr/bin:/bin
[[ -x /opt/pagos-node/bin/node && -x /opt/pagos-node/bin/npm ]] || { echo 'Falta Node con npm en /opt/pagos-node'; exit 1; }
[[ $(node -p process.versions.node) == "22.23.4" ]] || { echo 'Node debe coincidir con .nvmrc'; exit 1; }
for tool in runuser systemctl visudo sudo; do command -v "$tool" >/dev/null; done

getent group pagos-qa >/dev/null || groupadd --system pagos-qa
for user in pagos-build pagos-qa; do
  if ! id "$user" >/dev/null 2>&1; then
    useradd --system -g pagos-qa --no-create-home --home-dir "/var/lib/$user" --shell /sbin/nologin "$user"
  fi
  [[ $(id -gn "$user") == pagos-qa && $(id -u "$user") != 0 ]] || exit 1
done
install -d -o pagos-build -g pagos-qa -m 0700 /var/lib/pagos-build
install -d -o pagos-build -g pagos-qa -m 0750 /var/lib/pagos-web
install -d -m 0755 /etc/pagos-web
if ! runuser -u pagos-build -- test -r "$source_dir/package-lock.json"; then
  echo 'Falta acceso de lectura para pagos-build. Ver ACL en la guía.'
  exit 1
fi
(cd /var/lib/pagos-build && runuser -u pagos-build -- /opt/pagos-node/bin/npm --version)
(cd / && runuser -u pagos-qa -- /opt/pagos-node/bin/node --version)
printf 'FEROZO_SOURCE=%s\n' "$source_dir" > /etc/pagos-web/source.env
install -m 0644 publicar.mjs apache.conf /etc/pagos-web/
visudo -cf sudoers
install -m 0440 sudoers /etc/sudoers.d/pagos-publicar
install -m 0644 pagos-qa.service pagos-publicar.service pagos-publicar.timer /etc/systemd/system/
systemctl daemon-reload
systemd-analyze verify /etc/systemd/system/{pagos-qa.service,pagos-publicar.service,pagos-publicar.timer}
echo 'Unidades instaladas. Falta configurar qa.json, iniciar el publicador y conectar Apache.'
