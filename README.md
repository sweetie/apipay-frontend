# ApiPay · Validador de pagos

Interfaz de pruebas con React 19, TypeScript estricto y Vite. El logotipo y los nombres de las tres sucursales de demostración son provisionales. El catálogo inicial de bancos sigue la interfaz PHP.

## Ver las pantallas

```sh
nvm use
npm ci
npm run dev -- --port 5180
```

Abre la dirección local que indique Vite. Pulsa **Explorar demo**, selecciona una sucursal y elige **Pago móvil** o **Transferencia**. Pulsa **Cargar ejemplo**, elige el escenario y pulsa **Validar pago**. La demo genera el resultado en memoria sin consultar servicios. La actividad se separa por sede y se pierde al recargar o salir.

## Probar la API local

Usa exclusivamente datos sintéticos. Ejecuta el backend en 127.0.0.1 con puerto 3000, en el entorno aislado de pruebas descrito en el repositorio hermano, docs/entorno-local.md. Para la simulación en memoria usa APIPAY_SIMULATOR=true y ACTIVO_VALIDATOR_QA=disabled, sin APIPAY_SIMULATION_TENANT ni proveedor bancario. El proxy de desarrollo reenvía /api/v1/ y conserva CORS apagado.

En MySQL 8.4 efímero, apipay_test en 127.0.0.1 puerto 3307, se necesita el esquema vigente con los siguientes datos de prueba.

- Una empresa activa en empresas.
- Una cuenta activa de esa empresa en usuarios con rol cajero, correo ficticio y contraseña efímera gestionada por el backend.
- Sucursales activas en sucursales y asignaciones del mismo tenant en usuarios_sucursales. Conviene dejar una sede sin asignar para verificar que no aparezca.
- El backend crea sesiones_usuario al iniciar sesión. La simulación local en memoria no requiere datos bancarios reales.

La API determina la empresa por la sesión. En QA, cada instancia del servidor local permite el acceso a la empresa configurada mediante `tenantId`. El frontend no envía un tenant ni filtra por un nombre de empresa.

| Acción | Ruta bajo /api/v1 |
| --- | --- |
| Iniciar sesión | POST /auth/login |
| Listar sedes asignadas | GET /me/sucursales |
| Simular | POST /pagos/validar |
| Salir | POST /auth/logout |

El token de acceso se conserva solo en memoria. Al caducar hay que volver a entrar. El resultado depende de estado, simulado y aplicado. Los escenarios admitidos son 00, 01, 02 y 503. Ninguna pantalla acredita pagos.

## Verificación local

```sh
npm run lint
npm run build
npm test
npm run test:e2e
```

Lint comprueba tipos y formato. Las pruebas E2E usan Playwright con Google Chrome instalado y respuestas HTTP interceptadas. Se verificaron localmente compilación, cuatro pruebas unitarias y ambos flujos en 1440 y 375 píxeles. Queda pendiente la integración con una instancia MySQL efímera y una cuenta de prueba. No se ejecutó CI.

## Publicar en pagos-qa.mascialab.com

Sigue la [guía de Ferozo Git y despliegue automático](ops/ferozo/README.md). El modo publicado usa HTTPS y conserva las credenciales técnicas en el VPS.

## DonWeb QA

El modo QA usa un servidor local independiente en 127.0.0.1, puerto 5181. Mantén el modo local de Vite en el puerto 5180. El servidor de QA solo llama al dominio HTTPS apipay-qa.mascialab.com y consulta el proveedor habilitado por el backend al iniciar sesión. La demo local y el simulador siguen disponibles para datos ficticios.

Una vez importados los datos sintéticos, configura APIPAY_QA_CONFIG con la ruta absoluta de un archivo JSON privado fuera del repositorio, propiedad del usuario actual y con permisos 0600. Necesita tenantId numérico confirmado por la carga. Para validar también necesita clientId y clientSecret de una integración BACKEND de esa misma empresa, registrada mediante integraciones/backend y activada mediante tecnica/activar. No usar variables VITE_ ni incluir esos datos en la compilación. Reinicia el servidor al cambiar credenciales.

Ejecuta npm run qa. Los tokens humanos y técnicos permanecen en el proceso Node. La interfaz recibe un identificador temporal. Se comprueban la empresa humana, la asignación de sucursal y la identidad de la integración antes de enviar una consulta. Las pruebas automatizadas de la interfaz usan respuestas ficticias. El acceso real depende del alta en QA y de la activación técnica.

### Prueba integrada en Chrome

Con el servidor de QA activo y la integración de la empresa aprovisionada, define APIPAY_QA_ACCESOS con la ruta absoluta del archivo privado de cuentas ficticias (un correo y su contraseña por línea, separados por espacios) fuera del repositorio. Ejecuta `node test/donweb.mjs`. La prueba inicia y cierra sesiones reales de QA, verifica las sedes del administrador y de cada cajero y envía cuatro escenarios al simulador. Solo se debe ejecutar con el proveedor simulator confirmado en DonWeb.

Para comprobar únicamente las sesiones y el alcance por sede antes de activar la integración técnica, ejecuta `node test/donweb.mjs --solo-login` con el mismo archivo privado. La prueba espera que el administrador tenga Central, Norte y Sur y que cada cajero solo tenga su sede. Principal QA conserva sus asignaciones previas.

### Webhooks de QA

En el modo QA, el panel Webhooks mantiene una conexión SSE autenticada mediante el servidor local. Recibe actividad del backend directamente desde DonWeb y sustituye la lista completa al recibir una actualización. El POST desde Postman se dirige a DonWeb. No se envía al puerto 5181. El simulador público guarda los avisos de QA-FICTICIA para la empresa configurada en el backend y los muestra como pruebas públicas en todas sus sedes hasta la conciliación. La demo sigue en memoria.

Usar el administrador de la empresa para verificar avisos sin sucursal. Fuera de las pruebas públicas, los cajeros ven los movimientos conciliados o con aplicación confirmada de su sucursal. Un aviso procesado no equivale a un pago acreditado. El botón de actualización reabre la conexión. Ante un error de red el panel se vacía y reintenta con espera creciente. El cambio de sucursal y la salida cancelan la conexión.

La colección y el procedimiento están en ops/qa/actividad-webhook.md del backend. Ejecutar npm run test:webhooks para probar la entrega incremental, la actualización de un evento, el cambio de sede y el cierre en Chrome con datos sintéticos. Para desarrollo simultáneo, npm run build genera dist y npm run qa utiliza dist-qa.

### Historial de validaciones en QA

El panel Validaciones usa la sesión humana para recuperar las simulaciones de la sucursal seleccionada, en páginas de 20. Se actualiza al entrar, cambiar de sede o terminar una validación. El botón Actualizar historial vuelve a la primera página. El panel Webhooks mantiene la conexión en vivo por separado. Para consultar datos persistentes se necesita la versión del backend que incorpora GET /api/v1/me/sucursales/{id}/validaciones.

Al validar, el servidor local reenvía la sesión humana mediante Apipay-User-Authorization y la identidad técnica mediante Authorization. La API determina el usuario. El historial muestra su ID o indica que no se registró usuario. Se requiere el backend con la migración 0009.

### Conciliación en QA

Con el backend 0010, el webhook conciliado se limita a la sede de la validación y muestra el operador y el número de validación. El historial muestra el número de webhook. La conexión en vivo actualiza ambos paneles. Duplicado, Monto distinto y Revisar coincidencias identifican avisos que no se conciliaron automáticamente. Una simulación conciliada no acredita fondos.

### Duplicados entre sucursales

Con el backend actualizado y APIPAY_QA_ACCESOS configurado, ejecutar `node test/donweb.mjs --duplicados`. La prueba crea dos intentos de QA con una misma referencia nueva y el escenario 00. Central debe validar y Norte debe ver «Ya validado» con la sede, el cajero y la hora de Venezuela de la primera validación. Compara empresa, referencia exacta y monto normalizado. El ejemplo del formulario utiliza una referencia fija, por lo que conviene cambiarla al probar pagos nuevos.

### Banco Activo · Certificación

El servidor de QA conserva las credenciales de integración fuera de React. La API de DonWeb selecciona el proveedor y los tipos permitidos desde la empresa de la sesión. Al cambiar el proveedor hay que volver a iniciar sesión. El formulario de certificación oculta los escenarios y el ejemplo, omite escenario del POST y muestra la respuesta bancaria clasificada. Nunca introducir claves del banco en el front. El historial se limita al proveedor activo. Con resultados inciertos, consultar el historial y verificar el estado antes de cualquier nuevo envío.

La guía de configuración está en ops/qa-7g.md del backend. Con `npm run test:webhooks` se puede comprobar el modo de certificación localmente sin credenciales ni peticiones al banco.

## Administración bancaria de QA

Con `npm run qa`, entrar como administrador y abrir **Administración bancaria** en el validador. El servidor local revalida el rol y la empresa en cada operación. Los cambios requieren la contraseña personal de ApiPay.

- **Datos bancarios** guarda una única configuración para todas las sucursales. Banco Activo entrega la API Key del validador y el código de empresa. El administrador registra esos datos junto con el documento, el teléfono y la cuenta. Pago móvil usa el teléfono y transferencia usa la cuenta. Al cambiar la cuenta bancaria, dejar la API Key vacía para conservar la clave de ambos métodos. Para rotar la clave, completar únicamente la nueva API Key y la contraseña personal.
- **Webhook** permite generar, reemplazar o revocar la clave que ApiPay entrega al banco. Se muestra una sola vez. El banco debe reportar la cuenta registrada para ambos tipos de pago. Si se cambia de cuenta, revocar primero la clave del webhook y emitir otra tras guardar.

Aplicar el SQL 0012 tras 0011 y desplegar el backend compatible antes de usar esta pantalla. Ver ops/qa/banco-actions.md del backend. Ejecutar npm run test:admin para comprobar el formulario con datos ficticios.
