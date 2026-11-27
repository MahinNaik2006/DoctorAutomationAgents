import DemoPayment from "@/components/DemoPayment";

interface Props {
  searchParams: Promise<{ appointmentId?: string; clinicId?: string; token?: string }>;
}

export default async function DemoPaymentPage({ searchParams }: Props) {
  const params = await searchParams;
  return (
    <DemoPayment
      appointmentId={params.appointmentId || ""}
      clinicId={params.clinicId || "northstar-clinic"}
      token={params.token || ""}
    />
  );
}
