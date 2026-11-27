import { NextResponse } from "next/server";
import { apiError } from "@/lib/api";
import { handleStripeWebhook } from "@/lib/payments";
import { AppError } from "@/lib/errors";

export const dynamic = "force-dynamic";

export async function POST(request: Request) {
  try {
    const signature = request.headers.get("stripe-signature");
    if (!signature) throw new AppError("Missing Stripe signature.", 400);
    const payload = await request.text();
    const result = await handleStripeWebhook(payload, signature);
    return NextResponse.json({ ...result });
  } catch (error) {
    return apiError(error);
  }
}
