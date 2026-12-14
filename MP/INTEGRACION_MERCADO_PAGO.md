# Integración de Mercado Pago — Cajero en línea CELTA

Documentación del proceso de integración de **Mercado Pago Checkout PRO (Orders API)** en el cajero en línea (`cajero-new`), como segunda plataforma de pago junto a SIRO.

- Documento de referencia de MP: `MP/Checkout_PRO_Orders_API_Reference_V1_ES.docx`
- Documentación de credenciales: https://www.mercadopago.com.ar/developers/es/docs/your-integrations/credentials
- Cuentas de prueba: https://www.mercadopago.com.ar/developers/es/docs/your-integrations/test/accounts
- Tarjetas de prueba: https://www.mercadopago.com.ar/developers/es/docs/your-integrations/test/cards

---

## 1. Contexto

El cajero en línea permite que un usuario ingrese su DNI, vea las facturas que adeuda y las pague. Hasta ahora el pago se hacía solo con **SIRO** (Banco Roela), mediante:

- **Botón "Pagar"**: crea una intención de pago en SIRO y redirige al botón de pagos de SIRO.
- **Botón "QR"**: genera un QR de SIRO y consulta el estado cada 5 segundos.

En ambos casos el pago confirmado se registra en la base, en la tabla `Virtual_cbtes`, mediante el endpoint `POST http://200.45.235.121:3000/payments` de la API `api-pay-celta`.

La empresa firmó un convenio con Mercado Pago. Se eligió **Checkout PRO con la Orders API**: el usuario es redirigido al sitio de Mercado Pago, paga ahí con cualquier medio que MP ofrezca y vuelve al cajero. El pago se registra en la misma tabla `Virtual_cbtes`, con `type = 'MP'`.

> El documento `MP/celta_batch_payments.pdf` corresponde a otro producto (Batch Payments, débitos automáticos por tarjeta) y **no** forma parte de esta integración.

---

## 2. Flujo general

```
Usuario                    Cajero (Next.js)                         Mercado Pago                 API celta / BD
  │  click "Mercado Pago"        │                                        │                              │
  │─────────────────────────────>│ GET /api/factura/pago/{id}             │                              │
  │                              │ (¿ya está pagada?)                     │                              │
  │                              │ /mp/{facturas}?doc=DNI                 │                              │
  │                              │ POST /v1/orders ──────────────────────>│                              │
  │                              │<──────────────── checkout_url ─────────│                              │
  │<──── redirección a checkout_url                                       │                              │
  │──────────────────────── paga en Mercado Pago ────────────────────────>│                              │
  │                              │<── webhook POST /api/mp/webhook ───────│ (aunque el usuario cierre)   │
  │                              │ GET /v1/orders/{id} ──────────────────>│                              │
  │                              │ si processed/accredited: POST /payments ──────────────────────────────>│ INSERT Virtual_cbtes
  │<─── redirección a /mp/estado?ref=... ─────────────────────────────────│                              │
  │                              │ busca la Order y registra si está paga (POST /payments) ─────────────>│ (no duplica)
  │  ve "¡Pago exitoso!"         │                                        │                              │
```

El pago se registra por **dos vías independientes**:

1. **Webhook** (servidor a servidor): MP avisa cuando la Order cambia de estado. Funciona aunque el usuario cierre el navegador.
2. **Página de regreso** `/mp/estado`: cuando MP devuelve al usuario, se consulta la Order y se registra si está paga.

Las dos pueden ejecutarse para el mismo pago sin problema. `POST /payments` de `api-pay-celta` no inserta si ya existe un registro con ese `IdCbte`.

---

## 3. Paso a paso: crear la aplicación en Mercado Pago

Resumen del capítulo 1 del documento de referencia de MP.

1. Ingresar a **Tus integraciones**: https://www.mercadopago.com.ar/developers/panel/app y hacer click en **Crear aplicación**.
2. Ponerle un nombre (hasta 50 caracteres).
3. Tipo de pago: **Pagos online**. En «¿Cómo creaste tu tienda?»: **Desarrollo propio**.
4. Elegir **Checkout Pro**.
5. Aceptar los términos, completar el reCAPTCHA y **Confirmar**.
6. **Activar las credenciales de producción**: completar el rubro y la URL del sitio (`https://cajeroenlinea.celtatsas.com.ar`).
7. Obtener las credenciales.

### 3.1 Credenciales

En el panel de la aplicación, sección **Credenciales**, con el selector de entorno en **Prueba** o en **Producción**:

| Credencial | Para qué sirve | ¿La usamos? |
|---|---|---|
| **Access Token** | Clave privada que autentica las llamadas a la API desde el servidor (`Authorization: Bearer ...`). Nunca debe exponerse en el navegador. | **Sí**, en `MP_ACCESS_TOKEN` |
| Public Key | Clave pública para formularios de pago embebidos en el frontend (SDK MercadoPago.js). | No. Checkout PRO redirige al sitio de MP. |
| Client ID | Identificador de la app para flujos OAuth. | No |
| Client Secret | Clave privada para flujos OAuth. | No |

> **Atención:** según la documentación actual de MP, el Access Token de **prueba** también empieza con `APP_USR`, igual que el de producción. No se puede distinguir por el prefijo: hay que fijarse en qué entorno está el selector del panel al copiarlo.

### 3.2 Cuentas de prueba

En el panel: **Integraciones → Cuentas de prueba → Crear cuenta de prueba**. Se elige país (Argentina), tipo de cuenta (vendedor o comprador) y saldo ficticio. MP recomienda una cuenta vendedora y una compradora del mismo país.

Los datos de acceso de cada cuenta (usuario, contraseña y código de verificación de 6 dígitos) se ven en **Credenciales → Prueba → Cuenta de prueba**.

- Con la **cuenta compradora** se inicia sesión en el checkout para pagar.
- Con la **cuenta vendedora** se puede entrar a mercadopago.com.ar y ver los pagos recibidos ("Actividad").

> Hay una contradicción en la documentación. El documento de Orders dice que las credenciales `TEST-` no sirven y que hay que usar las de un usuario vendedor de prueba. La página actual de credenciales dice que alcanza con las credenciales de prueba de la app. Si al crear una Order aparece `401 invalid_credentials`, crear un usuario vendedor de prueba, iniciar sesión con él y usar sus credenciales.

### 3.3 Webhook

En el panel de la aplicación, sección **Webhooks → Configurar notificaciones**:

1. Cargar la URL en la pestaña **Modo de prueba** y en **Modo de producción**: `https://cajeroenlinea.celtatsas.com.ar/api/mp/webhook`.
2. En **Otros eventos**, marcar **Order (Mercado Pago)**.
3. **Guardar**. MP genera una **firma secreta** por entorno; se copia en `MP_WEBHOOK_SECRET`.

Requisitos de MP: la URL debe ser pública y con HTTPS (no acepta `localhost`), y el servidor debe responder HTTP 200 dentro de los 22 segundos.

---

## 4. Variables de entorno

Se definen en `.env.local` (desarrollo) y en el entorno de despliegue (producción). **Sin** el prefijo `NEXT_PUBLIC_`, para que nunca lleguen al navegador.

| Variable | Obligatoria | Descripción |
|---|---|---|
| `MP_ACCESS_TOKEN` | Sí | Access Token del entorno correspondiente (prueba o producción). |
| `MP_PAYER_EMAIL` | Sí | Email del pagador que se envía en la Order. MP lo exige y el cajero no tiene el email del cliente, así que se usa uno fijo de la empresa. **En prueba debe terminar en `@testuser.com`** (ej. `pagos@testuser.com`). |
| `MP_WEBHOOK_SECRET` | Recomendada | Firma secreta del webhook. Si no está definida, el webhook **no valida** la firma y acepta cualquier llamada. |
| `MP_SANDBOX` | No | `true` en pruebas: el pago aprobado solo se loguea y **no se graba en `Virtual_cbtes`**, para no ensuciar la base real. En producción no se define. |
| `MP_SITE_URL` | No | URL base a la que MP devuelve al usuario. Por defecto `https://cajeroenlinea.celtatsas.com.ar`. En desarrollo: `http://localhost:3000`. |

Ejemplo para **pruebas**:

```
MP_ACCESS_TOKEN=APP_USR-xxxxxxxx (de Credenciales → Prueba)
MP_PAYER_EMAIL=pagos@testuser.com
MP_SANDBOX=true
MP_SITE_URL=http://localhost:3000
```

Ejemplo para **producción**:

```
MP_ACCESS_TOKEN=APP_USR-xxxxxxxx (de Credenciales → Producción)
MP_PAYER_EMAIL=<email real de la empresa>
MP_WEBHOOK_SECRET=<firma secreta del webhook de producción>
```

---

## 5. Implementación en el código

### 5.1 Archivos

| Archivo | Función |
|---|---|
| `src/app/dashboard/list.tsx` | Botón **Mercado Pago** al lado de "Pagar" en cada factura. |
| `src/app/globals.css` | Estilo del botón (`.inv-btn-mp`). |
| `src/app/lib/mercadopago.ts` | Módulo de servidor: crear, consultar y buscar Orders, registrar el pago y validar la firma del webhook. |
| `src/app/mp/[fc]/page.tsx` | Crea la Order y redirige al checkout de MP. |
| `src/app/mp/estado/page.tsx` | Página de regreso desde MP: consulta la Order, la registra si está paga y muestra el resultado. |
| `src/app/api/mp/webhook/route.ts` | Recibe las notificaciones de MP y registra el pago. |

> `mercadopago.ts` usa `MP_ACCESS_TOKEN`: **no** debe importarse desde componentes `"use client"`.

### 5.2 Botón en la lista de facturas

En `list.tsx` se reutiliza `handlePayLoad`, la misma función del botón "Pagar" de SIRO, con un segundo parámetro `ruta`:

- `handlePayLoad(invoice)`: SIRO, va a `/pay/{facturas}?doc=DNI`.
- `handlePayLoad(invoice, "mp")`: Mercado Pago, va a `/mp/{facturas}?doc=DNI`.

Antes de redirigir, consulta `GET /api/factura/pago/{FacturaID}`. Si la factura ya tiene un pago registrado, muestra el diálogo de "ya pagada" y no redirige.

`{facturas}` es la lista de `FacturaID` separada por comas. Cuando hay facturas agrupadas (energía + servicios no energéticos del mismo período) se pagan todas juntas por el total.

El botón muestra el logo `public/medios_pagos/mercadopago.png`. A diferencia de "Pagar", no tiene el tope de $3.000.000.

### 5.3 Creación de la Order (`createOrder`)

`/mp/[fc]` obtiene las facturas con `getFacturaById(doc, id)` y llama a `createOrder(facturas)`, que hace:

```
POST https://api.mercadopago.com/v1/orders
Authorization: Bearer {MP_ACCESS_TOKEN}
Content-Type: application/json
X-Idempotency-Key: {UUID aleatorio por request}
```

```json
{
  "type": "online",
  "processing_mode": "manual",
  "total_amount": "15230.50",
  "external_reference": "0000003B022400101570",
  "description": "Factura CELTA Nro 0020-00647561",
  "payer": { "email": "{MP_PAYER_EMAIL}" },
  "config": {
    "statement_descriptor": "CELTA",
    "online": {
      "success_url": "{MP_SITE_URL}/mp/estado?ref=0000003B022400101570",
      "pending_url": "{MP_SITE_URL}/mp/estado?ref=0000003B022400101570",
      "failure_url": "{MP_SITE_URL}/mp/estado?ref=0000003B022400101570",
      "auto_return": "approved"
    }
  },
  "items": [
    { "title": "Factura CELTA Nro 0020-00647561", "quantity": 1, "unit_price": "15230.50" }
  ]
}
```

Detalles:

- **`external_reference`** es la clave de la conciliación. Se arma igual que el `nro_comprobante` de SIRO:
  - Se toma el `FacturaID` de la factura **no imprimible** (no energética) del grupo, si la hay. Si no, el de la factura imprimible. Usa los `puntosVentaNoImprimibles` / `puntosVentaImprimibles` de la configuración.
  - Se completa con ceros a la izquierda hasta 20 caracteres.
  - En el panel de MP aparece como **"Referencia adicional"** o **"Referencia externa"**.
- **`total_amount`** es la suma de `FacturaSal` de todas las facturas del grupo, como string con 2 decimales. MP exige que sea igual a la suma de los `items`, por eso se manda un solo item por el total.
- **`description`** y el título del item muestran el número de la factura imprimible (punto de venta y número).
- La respuesta (HTTP 201) trae `checkout_url`, adonde se redirige al usuario con el componente `Status` (el mismo que usa SIRO).
- Si MP responde con error, se loguea `Error al crear la Order de Mercado Pago` con el detalle y se muestra la pantalla de error.
- Una Order sin pagar (`status = created`) vence a las 24 hs en producción y a la hora en prueba.

### 5.4 Registro del pago (`saveOrder`)

Una Order se considera **pagada** cuando `status = "processed"` y `status_detail = "accredited"`. En ese caso se llama a:

```
POST http://200.45.235.121:3000/payments
```

Se envía lo siguiente, que se guarda en `Virtual_cbtes`:

| Campo enviado | Valor | Columna en `Virtual_cbtes` |
|---|---|---|
| `idcbte` | `order.external_reference` (ej. `0000003B022400101570`) | `IdCbte` |
| `fecha_pago` | `order.last_updated_date` | `FecPago` |
| `idoperacion` | `order.id` (ej. `ORD01K7S9...`) | `IdOper` |
| `importe` | `order.total_paid_amount` (o `total_amount`) | `ImpCbte` |
| `hash` | id del pago: `order.transactions.payments[0].id` | `Hash` |
| `type` | `"MP"` | `type` |

Como `IdCbte` tiene el mismo formato que en SIRO, el resto del sistema lo procesa igual. Por ejemplo, `GET /payments` de `api-pay-celta` lo cruza con `FACTUC` extrayendo formulario, letra, punto de venta y número de esa cadena. Con `type = 'MP'` se distingue de los pagos de SIRO (`btn` / `QR`).

Con `MP_SANDBOX=true` no se hace el POST: solo se loguea `Mercado Pago (sandbox): pago aprobado, no se registra en la base`.

### 5.5 Webhook (`/api/mp/webhook`)

Lo que hace, siguiendo las recomendaciones del capítulo 12 del documento de MP:

1. Loguea la notificación recibida (URL y body).
2. Toma el id de la Order de la query (`data.id`) o del body (`data.id`).
3. Valida la firma `x-signature` si `MP_WEBHOOK_SECRET` está definida:
   - El header viene con el formato `ts=...,v1=...`.
   - Se arma el texto `id:{data.id};request-id:{x-request-id};ts:{ts};`.
   - Se calcula su HMAC-SHA256 con la firma secreta y se compara con `v1`.
   - Si no coincide, responde 401.
4. **No confía en el payload**: consulta el estado real con `GET /v1/orders/{id}`.
5. Si está pagada, llama a `saveOrder`.
6. Responde 200.

Eventos que puede recibir (`action`): `order.processed` (pago aprobado), `order.failed`, `order.action_required`, `order.refunded` y `order.canceled`. La creación de la Order no genera notificación.

### 5.6 Página de regreso (`/mp/estado`)

MP redirige a `success_url`, `pending_url` o `failure_url`; las tres apuntan a `/mp/estado?ref={external_reference}`. La página:

1. Busca las Orders de ese comprobante con `GET /v1/orders?external_reference={ref}`. Si la URL trae `order_id`, usa `GET /v1/orders/{order_id}`.
2. Si alguna está pagada, la registra (`saveOrder`) y muestra **"¡Pago exitoso!"**.
3. Si está en `created`, `processing` o `action_required`, muestra **"Pago en proceso"**.
4. En otro caso muestra **"Error en el pago"**.

---

## 6. Estados de una Order

| status | status_detail | Significado | ¿Se registra? |
|---|---|---|---|
| created | created | Order creada, esperando que el comprador pague | No |
| processed | accredited | **Pago aprobado y acreditado** | **Sí** |
| processed | refunded / partially_refunded | Reembolsada total o parcialmente | No (ver pendientes) |
| action_required | waiting_payment | Pago en efectivo iniciado, falta pagar en el local | No (se registra cuando pase a accredited) |
| processing | in_process / pending_review_manual | En proceso o en revisión de MP | No (idem) |
| failed | rejected_by_issuer, card_insufficient_amount, etc. | Rechazado | No |
| canceled | canceled | Cancelada por el integrador | No |

Para pagos que no se acreditan en el momento, como efectivo o revisión manual, el registro llega por el **webhook** cuando la Order pasa a `processed/accredited`.

---

## 7. Pruebas (entorno sandbox)

1. Configurar `.env.local` con las variables de prueba (ver sección 4) y reiniciar `npm run dev`.
2. En el cajero, ingresar un DNI con facturas impagas y tocar el botón **Mercado Pago**.
3. En el checkout de MP, pagar de alguna de estas formas:
   - Iniciando sesión con la **cuenta compradora de prueba**.
   - Con una **tarjeta de prueba**:

| Tarjeta | Número | CVV | Vencimiento |
|---|---|---|---|
| Visa crédito | 4509 9535 6623 3704 | 123 | 11/30 |
| Mastercard crédito | 5031 7557 3453 0604 | 123 | 11/30 |
| American Express | 3711 803032 57522 | 1234 | 11/30 |
| Visa débito | 4002 7686 9439 5619 | 123 | 11/30 |
| Mastercard débito | 5287 3383 1025 3304 | 123 | 11/30 |

   El resultado depende del **nombre del titular**:
   - `APRO` + DNI `12345678`: aprobado.
   - `CONT`: pendiente.
   - `OTHE`: rechazo general.
   - `FUND`: fondos insuficientes.
   - `SECU`: código de seguridad inválido.
   - `EXPI`: vencimiento inválido.
   - `CALL`: requiere autorización.
4. Al volver al cajero (`/mp/estado`) debe verse "¡Pago exitoso!", y en la consola del servidor el log de sandbox.
5. Verificar el pago en mercadopago.com.ar con la **cuenta vendedora de prueba**. La "Referencia adicional" debe coincidir con el `external_reference` (20 caracteres).

**Limitación:** el webhook no se puede probar en `localhost`, porque MP exige una URL pública con HTTPS. Para probarlo:

1. Desplegar en un entorno accesible, por ejemplo un preview.
2. Cargar esa URL en la pestaña **Modo de prueba** del panel de Webhooks.
3. Configurar `MP_WEBHOOK_SECRET` con la firma de prueba.
4. Revisar los logs `Webhook Mercado Pago: ...`.

---

## 8. Puesta en producción (checklist)

- [ ] Credenciales de producción activadas en el panel de MP (sección 3, paso 6).
- [ ] `MP_ACCESS_TOKEN` de **producción** en el entorno de despliegue.
- [ ] `MP_PAYER_EMAIL` con un email real de la empresa (no `@testuser.com`).
- [ ] `MP_SANDBOX` y `MP_SITE_URL` **eliminadas** o no definidas.
- [ ] Webhook de **producción** configurado con la URL `https://cajeroenlinea.celtatsas.com.ar/api/mp/webhook` y el evento **Order**.
- [ ] `MP_WEBHOOK_SECRET` con la firma de **producción**.
- [ ] Primer pago real de monto bajo. Verificar:
  - el log del webhook;
  - el registro en `Virtual_cbtes` (`type = 'MP'`, `IdCbte` = referencia adicional de MP);
  - que la factura deje de figurar como adeudada.

---

## 9. Diagnóstico de problemas

| Síntoma | Causa probable / qué revisar |
|---|---|
| Pantalla de error al tocar el botón | Ver en el log `Error al crear la Order de Mercado Pago` con el detalle de MP (sección 11 del documento de MP). |
| `401 invalid_credentials` | Access Token incorrecto o de otro entorno. En prueba, ver la nota de la sección 3.2. |
| `400 invalid_email_for_sandbox` | En prueba, `MP_PAYER_EMAIL` debe terminar en `@testuser.com`. |
| `400 order_items_total_amount_mismatch` | El total no coincide con la suma de items (no debería pasar: se manda un único item por el total). |
| El pago figura en MP pero no en `Virtual_cbtes` | ¿`MP_SANDBOX=true`? ¿Llegó el webhook (log `Webhook Mercado Pago`)? ¿Está bien la URL en el panel? ¿Falla la firma (log `firma inválida`)? ¿Responde la API `200.45.235.121:3000`? |
| "Pago en proceso" al volver | El pago no se acreditó todavía (efectivo, revisión). Se registrará por webhook cuando se acredite. |

---

## 10. Pendientes y supuestos a confirmar

- **Formato de `GET /v1/orders?external_reference=`**: el documento de MP no muestra la respuesta. El código acepta un array o un objeto con `data`, `results` o `elements`. Confirmar en la primera prueba que `/mp/estado` encuentra la Order.
- **Parámetros que MP agrega a `success_url`**: no están documentados. Si MP agrega `order_id`, se usa. Si no, se busca por `ref`.
- **Validación de la firma del webhook**: se implementó el esquema estándar de webhooks de MP (`id`, `request-id`, `ts`). El documento de Orders no lo detalla. Si las notificaciones reales dan "firma inválida", revisar el formato del manifest.
- **Reembolsos y cancelaciones**: hoy no se tratan. Un pago reembolsado desde MP **no** se borra ni se marca en `Virtual_cbtes`.
- **Conciliación de respaldo**: el proceso periódico de `api-pay-celta` (`src/reconcile.js`) concilia solo pagos QR de SIRO. Para MP el respaldo es el webhook más la página de regreso. Si hiciera falta, se puede sumar MP a ese proceso con `GET /v1/orders?external_reference=`.
- **Doble pago**: si un usuario paga la misma factura por SIRO y por MP, `Virtual_cbtes` guarda solo el primero (mismo `IdCbte`) y el segundo cobro no queda registrado. El control previo de `/api/factura/pago/{id}` reduce este riesgo, pero no lo elimina si los dos pagos se hacen casi al mismo tiempo.
