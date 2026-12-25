import type { Metadata } from "next";
import { ChartsClient } from "./charts-client";
import { getChartsPublicControllerGetCurrentQueryKey } from "@/lib/api/client";
import { Seeded } from "@/lib/server-seed";
import { openGraphFor } from "@/lib/content/og";

export const metadata: Metadata = {
  title: "Charts",
  description:
    "This week's most-requested tracks on Wildcat Radio, auto-generated from listener requests.",
  openGraph: openGraphFor({
    title: "Charts · Wildcat Radio",
    description:
      "This week's most-requested tracks on Wildcat Radio, auto-generated from listener requests.",
  }),
};

export const revalidate = 60;

export default function ChartsPage() {
  return (
    <Seeded queries={[{ queryKey: getChartsPublicControllerGetCurrentQueryKey(), revalidate }]}>
      <ChartsClient />
    </Seeded>
  );
}
