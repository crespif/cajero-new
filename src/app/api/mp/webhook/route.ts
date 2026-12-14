import { NextResponse } from "next/server";
import { getOrder, saveOrder, validSignature } from "@/app/lib/mercadopago";

// Webhook de Mercado Pago (topic order). Se configura en el panel de la aplicación de MP.
export async function POST(req: Request) {
  const { searchParams } = new URL(req.url);
  const body = await req.json().catch(() => ({}));
  console.log("Webhook Mercado Pago:", req.url, JSON.stringify(body));

  const id = searchParams.get("data.id") ?? body?.data?.id;
  if (!id) return NextResponse.json({ status: "ignored" });

  if (!validSignature(req.headers.get("x-signature"), req.headers.get("x-request-id"), id)) {
    console.error("Webhook Mercado Pago: firma inválida", id);
    return NextResponse.json({ error: "Firma inválida" }, { status: 401 });
  }

  try {
    // No confiar en el payload: se consulta el estado real de la Order
    const order = await getOrder(id);
    const pagado = await saveOrder(order);
    console.log("Webhook Mercado Pago:", id, order?.status, order?.status_detail, pagado ? "registrado" : "");
  } catch (error) {
    console.error("Webhook Mercado Pago: error procesando", id, error);
  }
  return NextResponse.json({ status: "ok" });
}
