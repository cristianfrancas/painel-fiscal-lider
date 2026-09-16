import { makePublicData } from "@/lib/dashboard";
import { branches, getMergedRecords } from "@/lib/data-store";
import { PublicDashboard } from "./public-dashboard";

export const dynamic = "force-dynamic";

export default async function Home() {
  const { records, storageAvailable } = await getMergedRecords();
  const data = makePublicData(records, branches);
  return <PublicDashboard data={data} storageAvailable={storageAvailable} />;
}
