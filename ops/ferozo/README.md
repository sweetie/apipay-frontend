# Publicación de pagos-qa.mascialab.com

La rama que Ferozo sigue en GitHub se actualiza mediante el webhook de GitHub. Ferozo solo tiene que copiar el árbol del proyecto. Un temporizador de systemd revisa el contenido cada minuto, compila una versión aislada y reinicia el servidor web de ApiPay si hubo cambios. El backend sigue en `https://apipay-qa.mascialab.com/api/v1/`. El webhook bancario es independiente.

## 1. GitHub y Ferozo

1. Publica `codex/ferozo-pagos-qa` e integra los cambios en `main`. Configura Ferozo para seguir **main**. Si prefieres probar solo la rama de trabajo, selecciónala explícitamente y vuelve a main después de integrarla. Limita quién puede escribir en la rama elegida. Quien pueda modificar el código desplegado podrá modificar el servicio que usa la credencial técnica.
2. En **Mi Sitio Web → Git → Crear nuevo** utiliza `https://github.com/sweetie/apipay-frontend.git` si es público. Para un repositorio privado usa `git@github.com:sweetie/apipay-frontend.git` y registra la clave pública de Ferozo en GitHub como *Deploy key* de solo lectura.
3. Selecciona una carpeta vacía exclusiva para las fuentes. Usa una ruta privada fuera de las raíces web. Si el panel solo permite subcarpetas de public_html, antes de clonar pide que se bloquee esa carpeta en todos los sitios que puedan servirla mediante un bloque Apache global `<Directory "/ruta/absoluta/del/checkout">` con `Require all denied` y `AllowOverride None`. Comprueba que no se puedan descargar `package.json`, `.git/config` ni `server/qa.mjs`. No uses la raíz del sitio como checkout. Anota la ruta absoluta del VPS.
4. Usa **Desplegar** para la primera copia. Comprueba que incluye `.nvmrc`, `server`, `src`, `test` y el lockfile. Copia la URL de implementación automática de Ferozo en **GitHub → Settings → Webhooks → Add webhook → Payload URL**, solo eventos *push*. Trata esa URL como privada. Comprueba la última entrega y la salida de Ferozo tras un push.

[Guía de Git de DonWeb](https://soporte.donweb.com/es/articles/15971370-web-hosting-y-wordpress-hosting-integrar-un-repositorio-git-con-tu-hosting)

## 2. Preparación única del VPS

Requiere acceso administrativo, systemd, sudo, Node 22.23.4 y npm 10. Usa una distribución verificada y propiedad de root en `/opt/pagos-node`, con `bin/node` y `bin/npm`. No uses como ejecutable de root una instalación de NVM modificable por otro usuario. Confirma que el puerto local 5181 está libre y que el VPS alcanza el backend QA y el registro npm por HTTPS.

Desde el Mac, en la raíz del frontend ya revisado, copia solo el instalador y las plantillas. Usa una carpeta administrativa privada en el VPS. No ejecutes el instalador como root directamente desde la carpeta modificable por Ferozo.

```bash
ssh -p 5098 root@149.34.225.134 'install -d -m 700 /root/pagos-instalacion'
scp -P 5098 -r ops/ferozo root@149.34.225.134:/root/pagos-instalacion/
ssh -p 5098 root@149.34.225.134
```

En el VPS sustituye la ruta por la de Ferozo. El instalador crea los usuarios dedicados `pagos-build` y `pagos-qa`, instala los archivos y solo permite al primero reiniciar `pagos-qa.service` mediante sudo. No toca el VirtualHost ni arranca el temporizador.

```bash
cd /root/pagos-instalacion/ferozo
ORIGEN=/ruta/absoluta/del/checkout
bash instalar.sh "$ORIGEN"
```

Si falla la lectura, usa `namei -l "$ORIGEN/package-lock.json"`. Concede a `pagos-build` solo paso en los directorios padres necesarios (`setfacl -m u:pagos-build:--x /ruta/padre`) y lectura de este checkout. Repite la instalación y comprueba que los permisos persisten tras una actualización de Ferozo.

```bash
setfacl -R -m u:pagos-build:rX "$ORIGEN"
find "$ORIGEN" -type d -exec setfacl -m d:u:pagos-build:rx {} +
bash instalar.sh "$ORIGEN"
```

## 3. Credencial y primer arranque

En el VPS crea `/etc/pagos-web/qa.json` con los campos `tenantId` (número de la empresa QA), `clientId` y `clientSecret` de una integración BACKEND activa de esa empresa. Usa la configuración privada del servidor local de QA o una integración dedicada. La API Key del banco y la del webhook se gestionan por separado en ApiPay. Nunca pongas secretos en Git, en la carpeta de Ferozo ni en variables VITE.

```bash
umask 077
nano /etc/pagos-web/qa.json
chown pagos-qa:pagos-qa /etc/pagos-web/qa.json
chmod 600 /etc/pagos-web/qa.json
systemctl start pagos-publicar.service &&
  curl -fsS -o /dev/null http://127.0.0.1:5181/ &&
  systemctl enable pagos-qa.service &&
  systemctl enable --now pagos-publicar.timer
```

Si solo cambias el archivo privado, reinicia `systemctl restart pagos-qa.service`. No compartas su contenido.

## 4. Apache de DonWeb

Verifica DNS y certificado para `pagos-qa.mascialab.com`. Durante la preparación HTTPS respondió con una redirección a `https://mascialab.com/`. Identifica y retira esa redirección solo para pagos QA. HTTP debe redirigir al mismo subdominio por HTTPS.

Usa `/opt/apache/bin/httpd -D SSL -S` para localizar el VirtualHost de pagos QA del puerto 443. Guarda una copia fuera del árbol de Apache antes de editar. En un include persistente de Ferozo dentro de **ese** VirtualHost, antes de otras reglas de proxy, agrega:

```apache
Include "/etc/pagos-web/apache.conf"
```

Mantén los módulos proxy, proxy_http y setenvif habilitados. El proxy transmite la cabecera Origin y usa Host local. El proceso Node solo escucha por loopback. La ruta ACME queda disponible para renovar el certificado. No cambies el VirtualHost de apipay-qa ni abras el puerto 5181 al exterior.

```bash
/opt/apache/bin/httpd -D SSL -t && /opt/apache/bin/httpd -D SSL -k graceful
curl -sSI https://pagos-qa.mascialab.com/
systemctl is-active pagos-qa.service pagos-publicar.timer
```

Espera HTTP 200 sin redirección, abre el sitio e inicia sesión con un usuario ficticio. Comprueba sedes, validación simulada e historial y que el flujo de webhooks en vivo siga abierto. Revisa el include tras regeneraciones de Ferozo. [Directivas del proxy Apache](https://httpd.apache.org/docs/2.4/mod/mod_proxy.html).

## 5. Actualizaciones y recuperación

Después de la instalación, basta un push a la rama configurada. El proceso calcula una huella de los archivos de aplicación y pruebas. En una carpeta temporal ejecuta `npm ci --ignore-scripts`, pruebas unitarias y `npm run build:qa`. Si la fuente cambia durante la compilación descarta ese intento. La activación cambia el enlace `current` y comprueba la portada local. Si falla intenta arrancar la versión anterior. Las sesiones viven en memoria y hay que iniciar sesión de nuevo tras el reinicio. La comprobación no llama al banco. Un cambio solo en la documentación no reinicia nada.

```bash
systemctl list-timers pagos-publicar.timer
journalctl -u pagos-publicar.service -u pagos-qa.service -n 30 --no-pager
readlink /var/lib/pagos-web/current
```

Si el código publicado presenta un fallo funcional, revierte el cambio en la rama seguida por Ferozo. Para pausar los intentos ejecuta `systemctl stop pagos-publicar.timer` y para reanudar `systemctl start pagos-publicar.timer`. Para cambios en las unidades, el publicador, Apache o Node revisa y reinstala las plantillas manualmente. El proceso automático nunca instala archivos de sistema desde Git.

Para ensayar localmente desde la raíz del frontend, usa `nvm use` y `node ops/ferozo/prueba.mjs`. El ensayo utiliza carpetas temporales, npm y puertos locales. Sustituye el reinicio de systemd por un arranque de prueba.
