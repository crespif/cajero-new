import { getFacturaById } from "../../lib/data";
import { createOrder } from "../../lib/mercadopago";
import Error from "@/app/ui/error";
import Status from "@/app/pay/[fc]/status";

export default async function PayMP({ params, searchParams }: { params: { fc: string }, searchParams?: { [key: string]: string } }) {
  const doc = searchParams?.doc || "";
  const ids = decodeURIComponent(params.fc).split(",");
  const facts = await Promise.all(ids.map((id) => getFacturaById(doc, id)));

  if (facts.some((f) => !f)) {
    return <Error />;
  }

  const order = await createOrder(facts);
  if (!order.checkout_url) {
    return <Error />;
  }
  return <Status Url={order.checkout_url} />;
}
