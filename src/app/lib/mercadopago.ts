// Solo servidor: usa MP_ACCESS_TOKEN, no importar desde componentes "use client"
import { createHmac, randomUUID } from "crypto";
import { Factura } from "./definitions";
import { buildComprobante, cbteNoEnergetico, pickComprobante } from "./comprobante";
import { getSettings } from "./settings";

// Checkout PRO — Orders API (ver MP/Checkout_PRO_Orders_API_Reference_V1_ES.docx)
const MP_API = "https://api.mercadopago.com/v1/orders";
const SITE_URL = process.env.MP_SITE_URL || "https://cajeroenlinea.celtatsas.com.ar";
// Con credenciales de prueba no se registran los pagos en la base (solo se loguean)
const SANDBOX = process.env.MP_SANDBOX === "true";

const headers = () => ({
  "Authorization": `Bearer ${process.env.MP_ACCESS_TOKEN}`,
  "Content-Type": "application/json",
});

/**
 * Crea la Order de Checkout PRO y devuelve la respuesta de MP (checkout_url para redirigir al pagador).
 * external_reference es el mismo nro_comprobante que se usa con SIRO, así se registra igual en Virtual_cbtes.
 */
export async function createOrder(facturas: Factura[]) {
  const settings = await getSettings();
  const representante = pickComprobante(facturas, settings.puntosVentaImprimibles);
  const comprobante = buildComprobante(cbteNoEnergetico(facturas, settings.puntosVentaNoImprimibles)[0] ?? representante).padStart(20, "0");
  const total = facturas.reduce((sum, f) => sum + f.FacturaSal, 0).toFixed(2);
  const concepto = `Factura CELTA Nro ${representante.FacturaID.slice(3, 7)}-${representante.FacturaID.slice(7, 15)}`;

  const res = await fetch(MP_API, {
    method: "POST",
    headers: { ...headers(), "X-Idempotency-Key": randomUUID() },
    body: JSON.stringify({
      type: "online",
      processing_mode: "manual",
      total_amount: total,
      external_reference: comprobante,
      description: concepto,
      payer: { email: process.env.MP_PAYER_EMAIL },
      config: {
        statement_descriptor: "CELTA",
        online: {
          success_url: `${SITE_URL}/mp/estado?ref=${comprobante}`,
          pending_url: `${SITE_URL}/mp/estado?ref=${comprobante}`,
          failure_url: `${SITE_URL}/mp/estado?ref=${comprobante}`,
          auto_return: "approved",
        },
        payment_method: {
          not_allowed_types: [
            "ticket",
            "credit_card"
          ],
          not_allowed_ids: [],
        },
      },
      items: [{ title: concepto, quantity: 1, unit_price: total }],
    }),
    cache: "no-store",
  });
  const order = await res.json();
  if (!res.ok) console.error("Error al crear la Order de Mercado Pago:", order);
  return order;
}

export async function getOrder(id: string) {
  const res = await fetch(`${MP_API}/${id}`, { headers: headers(), cache: "no-store" });
  return res.ok ? res.json() : null;
}

/** Busca las Orders de un comprobante (GET /v1/orders?external_reference=) */
export async function searchOrders(externalReference: string): Promise<any[]> {
  const res = await fetch(`${MP_API}?external_reference=${encodeURIComponent(externalReference)}`, { headers: headers(), cache: "no-store" });
  if (!res.ok) return [];
  const data = await res.json();
  return Array.isArray(data) ? data : data.data ?? data.results ?? data.elements ?? [];
}

export const isPaid = (order: any) => order?.status === "processed" && order?.status_detail === "accredited";

/** Registra en nuestra base la Order si está pagada. Devuelve true si está pagada. */
export async function saveOrder(order: any) {
  if (!isPaid(order)) return false;
  const pago = order.transactions?.payments?.[0];
  if (SANDBOX) {
    console.log("Mercado Pago (sandbox): pago aprobado, no se registra en la base", order.external_reference, order.id);
    return true;
  }
  await fetch(`http://200.45.235.121:3000/payments`, {
    method: "POST",
    headers: { "Accept": "application/json", "Content-Type": "application/json" },
    body: JSON.stringify({
      "idcbte": `${order.external_reference}`,
      "fecha_pago": `${order.last_updated_date}`,
      "idoperacion": `${order.id}`,
      "importe": parseFloat(order.total_paid_amount ?? order.total_amount),
      "hash": `${pago?.id ?? order.id}`,
      "type": "MP",
    }),
  });
  return true;
}

/**
 * Valida el header x-signature de los webhooks: "ts=...,v1=..." con HMAC-SHA256 del manifest
 * "id:{data.id};request-id:{x-request-id};ts:{ts};" usando la firma secreta del panel de MP.
 */
export function validSignature(xSignature: string | null, xRequestId: string | null, dataId: string) {
  const secret = process.env.MP_WEBHOOK_SECRET;
  if (!secret) return true;
  if (!xSignature) return false;
  const parts = Object.fromEntries(xSignature.split(",").map((p) => p.trim().split("=")));
  const id = /^[a-z0-9]+$/i.test(dataId) ? dataId.toLowerCase() : dataId;
  let manifest = `id:${id};`;
  if (xRequestId) manifest += `request-id:${xRequestId};`;
  manifest += `ts:${parts.ts};`;
  return createHmac("sha256", secret).update(manifest).digest("hex") === parts.v1;
}
