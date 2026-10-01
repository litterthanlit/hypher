import { verifyWebhook } from "@clerk/backend/webhooks";

export async function POST(req: Request) {
  try {
    await verifyWebhook(req);
    // New accounts start empty: the Overview says so, and nothing is pre-seeded.
    return new Response("ok", { status: 200 });
  } catch {
    return new Response("Invalid webhook", { status: 400 });
  }
}
