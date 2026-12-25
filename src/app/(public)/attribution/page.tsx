import type { Metadata } from "next";
import { AttributionClient } from "./attribution-client";
import { getGetMusicAttributionQueryKey } from "@/lib/api/client";
import { Seeded } from "@/lib/server-seed";
import { openGraphFor } from "@/lib/content/og";

export const metadata: Metadata = {
  title: "Music Credits",
  description:
    "Creative Commons music credits for tracks played on Wildcat Radio.",
  openGraph: openGraphFor({
    title: "Music Credits · Wildcat Radio",
    description:
      "Creative Commons music credits for tracks played on Wildcat Radio.",
  }),
};

export const revalidate = 60;

export default function AttributionPage() {
  return (
    <Seeded queries={[{ queryKey: getGetMusicAttributionQueryKey(), revalidate }]}>
      <AttributionClient />
    </Seeded>
  );
}
