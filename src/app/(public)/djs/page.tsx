import type { Metadata } from "next";
import { DjsClient } from "@/components/layout/public-pages";
import { getListDjsPublicQueryKey } from "@/lib/api/client";
import { requestTime, Seeded } from "@/lib/server-seed";
import { openGraphFor } from "@/lib/content/og";

export const metadata: Metadata = {
  title: "DJs",
  description: "The voices behind Wildcat Radio. Pick a DJ to see their shows.",
  openGraph: openGraphFor({
    title: "DJs · Wildcat Radio",
    description: "The voices behind Wildcat Radio. Pick a DJ to see their shows.",
  }),
};

// Per request, never from a shared cache: withdrawn content must disappear at once.
export default async function DjsPage() {
  const now = await requestTime();
  return (
    <Seeded now={now} queries={[{ queryKey: getListDjsPublicQueryKey(), revalidate: false }]}>
      <DjsClient />
    </Seeded>
  );
}
