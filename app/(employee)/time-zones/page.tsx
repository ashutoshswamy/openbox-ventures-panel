import { logisticsPage } from "@/lib/me";
import { TimeZones } from "@/components/time-zones";

export const metadata = { title: "Time zones" };

export default async function Page() {
  await logisticsPage();
  return <TimeZones />;
}
