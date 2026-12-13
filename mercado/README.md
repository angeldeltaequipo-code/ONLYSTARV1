# Mercado de OnlyStar Pro (etapa 1)

Sección nueva en `onlystarpro.com/mercado` donde dropshippers, tiendas y startups compran y venden servicios digitales: diseño gráfico, clipping, edición de video y servicios e-commerce.

Es un Worker de Cloudflare aparte (`onlystarpro-mercado`). **No modifica nada de lo que ya existe**: no toca el Worker actual, ni `index.html`, ni las tablas actuales. Usa la misma base D1 `onlystarpro` con tablas nuevas que empiezan con `mk_`.

## Qué incluye

| Ruta | Qué hace |
|---|---|
| `/mercado` | Catálogo con categorías y buscador |
| `/mercado/s/:slug` | Página del servicio con 3 paquetes y formulario de pedido |
| `/mercado/v/:handle` | Perfil del vendedor |
| `/mercado/vender` | Formulario para publicar un servicio (queda en revisión) |
| `/mercado/pedido/:code` | Estado del pedido para el comprador |
| `/mercado/ipn` | Aviso de pago de NOWPayments (firma verificada) |
| `/mercado/api/admin/...` | Revisar y aprobar servicios, ver pedidos (con `ADMIN_TOKEN`) |

Comisiones (se cambian en `wrangler.toml`): 10 % al vendedor (`MARKET_FEE_PCT`) y 5 % de cargo al comprador (`BUYER_FEE_PCT`).

## Cobros en cripto (NOWPayments)

Usa la misma cuenta de NOWPayments del sitio. Cada pedido crea una factura con su propio `ipn_callback_url` apuntando a `/mercado/ipn`, así que **el aviso de pago que ya usa el sitio (VIP, PPV, etc.) no cambia**.

- `finished` con el monto completo en USD → pedido **pagado y retenido**.
- `refunded` → **reembolsado**. Pagos parciales, vencidos o fallidos no cambian el pedido.
- El dinero llega a tu wallet de NOWPayments; al vendedor se le paga en USDT cuando el comprador aprueba (etapa 1: manual desde el admin).

Sin `NOWPAYMENTS_API_KEY` el mercado funciona igual, pero los pedidos quedan como "pendiente de pago" y se coordina por correo.

## Probarlo en tu Mac

Necesitas Node 18 o más nuevo.

```bash
git clone https://github.com/angeldeltaequipo-code/ONLYSTARV1.git
cd ONLYSTARV1
git checkout mercado-etapa-1
cd mercado
npx wrangler d1 execute onlystarpro --local --file=schema.sql
npx wrangler d1 execute onlystarpro --local --file=seed.sql
npx wrangler dev
```

Abre http://localhost:8787/mercado. Todo queda en una base local de prueba; no toca tu base real. Los 4 vendedores de `seed.sql` son de ejemplo y **no se cargan en producción**.

## Publicarlo (cuando lo apruebes)

1. Pon el `database_id` real de tu D1 `onlystarpro` en `wrangler.toml`.
2. Crea las tablas nuevas en la base real (solo agrega tablas `mk_*`):
   `npx wrangler d1 execute onlystarpro --remote --file=schema.sql`
3. Guarda los secretos (los mismos valores que ya usa el sitio para NOWPayments):
   ```bash
   npx wrangler secret put NOWPAYMENTS_API_KEY
   npx wrangler secret put NOWPAYMENTS_IPN_SECRET
   npx wrangler secret put ADMIN_TOKEN
   ```
4. Descomenta las dos rutas `onlystarpro.com/mercado*` en `wrangler.toml` y ejecuta `npx wrangler deploy`.
5. Agrega un enlace "Mercado" en el menú del sitio actual que apunte a `/mercado`.

## Admin

```bash
curl -H "Authorization: Bearer $ADMIN_TOKEN" https://www.onlystarpro.com/mercado/api/admin/pendientes
curl -X POST -H "Authorization: Bearer $ADMIN_TOKEN" https://www.onlystarpro.com/mercado/api/admin/servicios/ID/aprobar
curl -H "Authorization: Bearer $ADMIN_TOKEN" https://www.onlystarpro.com/mercado/api/admin/pedidos
curl -X POST -H "Authorization: Bearer $ADMIN_TOKEN" -d '{"status":"liberado"}' https://www.onlystarpro.com/mercado/api/admin/pedidos/OSP-XXXX/estado
```

## Qué no se permite vender

Cuentas de redes sociales o de anuncios, desbloqueos o saltos de verificación, seguidores, likes, vistas o reseñas falsas, datos personales, contenido adulto y productos falsificados. Cada servicio se revisa antes de publicarse.

## Próximas etapas

Panel del vendedor con login, mensajes dentro del pedido, entrega de archivos, reseñas y pago a vendedores en USDT con un clic.
