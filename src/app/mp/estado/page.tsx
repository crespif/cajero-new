import Link from "next/link";
import { getOrder, isPaid, saveOrder, searchOrders } from "../../lib/mercadopago";

// Página de regreso desde Checkout PRO (success_url / pending_url / failure_url)
export default async function EstadoMP({ searchParams }: { searchParams?: { [key: string]: string } }) {
  const ref = searchParams?.ref || "";
  const orderId = searchParams?.order_id;

  const orders = orderId ? [await getOrder(orderId)] : ref ? await searchOrders(ref) : [];
  const order = orders.find(isPaid) ?? orders[0];
  const pagado = order ? await saveOrder(order) : false;
  const pendiente = !pagado && ["created", "processing", "action_required"].includes(order?.status);

  return (
    <div className="container flex items-center justify-center min-h-[80vh] py-8">
      <div className="w-full max-w-md text-center">
        <div className="text-2xl font-bold mb-4">
          {pagado ? "¡Pago exitoso!" : pendiente ? "Pago en proceso" : "Error en el pago"}
        </div>
        <p>
          {pagado
            ? "Pago realizado con éxito, recuerde que se verá reflejado en su cuenta corriente dentro de las 24 horas."
            : pendiente
              ? "Mercado Pago todavía no confirmó el pago. Se verá reflejado en su cuenta corriente cuando se acredite."
              : "Ha ocurrido un problema con tu pago o fue cancelado. Por favor, intenta nuevamente."}
        </p>
        <div className="flex justify-center gap-4 mt-6">
          <button className="bg-gray-200 text-gray-700 py-2 px-4 rounded">
            <Link href="/">Volver al inicio</Link>
          </button>
        </div>
      </div>
    </div>
  );
}
