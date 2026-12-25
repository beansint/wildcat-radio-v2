import type { Metadata } from "next";
import { AnnouncementsClient } from "@/components/layout/public-pages";
import { getAnnouncementsPublicControllerListQueryKey } from "@/lib/api/client";
import { requestTime, Seeded } from "@/lib/server-seed";
import { openGraphFor } from "@/lib/content/og";

export const metadata: Metadata = {
  title: "Announcements",
  description: "Station updates and shoutouts from Wildcat Radio.",
  openGraph: openGraphFor({
    title: "Announcements · Wildcat Radio",
    description: "Station updates and shoutouts from Wildcat Radio.",
  }),
};

// Per request, never from a shared cache: withdrawn content must disappear at once.
export default async function AnnouncementsPage() {
  const now = await requestTime();
  return (
    <Seeded now={now} queries={[{ queryKey: getAnnouncementsPublicControllerListQueryKey({ page: 1, pageSize: 100 }), revalidate: false }]}>
      <AnnouncementsClient />
    </Seeded>
  );
}
