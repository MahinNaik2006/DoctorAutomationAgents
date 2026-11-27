import BookingWorkspace, { type ClinicOption } from "@/components/BookingWorkspace";
import { connectorHealth } from "@/lib/connectors";
import { listClinics } from "@/lib/db";
import { normalizeLang } from "@/lib/i18n";

export const dynamic = "force-dynamic";

export default async function WidgetPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const query = await searchParams;
  const clinicParam = typeof query.clinic === "string" ? query.clinic : typeof query.clinicId === "string" ? query.clinicId : "";
  const lang = normalizeLang(typeof query.lang === "string" ? query.lang : "");
  const clinics = listClinics().filter((item) => item.active);
  const options: ClinicOption[] = clinics.map((clinic) => {
    const health = connectorHealth(clinic);
    return {
      id: clinic.id,
      slug: clinic.slug,
      name: clinic.name,
      primaryColor: clinic.primaryColor,
      connector: health.label,
      mode: health.mode === "live" ? "live" : health.mode === "simulated" ? "simulated" : "local",
    };
  });
  const initial = clinics.find((clinic) => clinic.id === clinicParam || clinic.slug === clinicParam) || clinics[0];

  return (
    <main className="widget-page">
      <BookingWorkspace clinics={options} initialClinicId={initial?.id} initialLanguage={lang} embedded />
    </main>
  );
}
